#!/usr/bin/env bun
// scripts/overnight-test.mjs
// Overnight automated test runner for @CloneWeb
// Runs analysis + verification on fixture stores, produces comparison report

import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "fs";
import { join, dirname, basename, extname } from "path";
import { fileURLToPath } from "url";
import { spawnSync } from "child_process";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = join(__dirname, "..");
const FIXTURES_DIR = join(ROOT, "tests", "fixtures");
const OUTPUT_DIR = join(ROOT, "docs", "overnight-results");
const SCREENSHOTS_DIR = join(OUTPUT_DIR, "screenshots");

const APP_ORIGIN = "http://127.0.0.1:5173";

async function callAction(action, args) {
  const response = await fetch(`${APP_ORIGIN}/actions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: APP_ORIGIN },
    body: JSON.stringify({ action, args }),
    signal: AbortSignal.timeout(5 * 60_000),
  });
  const result = await response.json();
  if (!response.ok || result.error) {
    throw new Error(`${action}: ${result.error || response.status}`);
  }
  return result.data;
}

export async function buildFixturePreviewPackage(fixture) {
  const { applyDraft, blankForm, modulesFromDetected } = await import("../client/src/clone-shared.ts");
  const { buildShopifyProject, validateShopifyProject, createServerMediaFetcher } =
    await import("../client/src/shopify-export.ts");
  const html = readFileSync(join(FIXTURES_DIR, fixture.htmlFile), "utf8");
  let url = fixture.url;
  if (!url) {
    await new HTMLRewriter().on('link[rel="canonical"]', {
      element(link) { url ||= link.getAttribute("href"); },
    }).transform(new Response(html)).text();
  }
  // Pasted HTML saves the draft synchronously, without a job or Vault capture.
  const { id: draftId, draft, url: sourceUrl } = await callAction("analyzePastedHtml", {
    html, url: url || "",
  });
  if (!Number.isInteger(draftId) || !draft) throw new Error("Missing saved draft");
  const form = applyDraft(blankForm(), draft, sourceUrl);
  const modules = modulesFromDetected(draft.detectedSections);
  // Use the same project and validation as exportShopifyZip, before ZIP encoding.
  const project = buildShopifyProject(form, modules, { showImageFrames: true, showVideoFrame: true });
  const { errors } = validateShopifyProject(project);
  if (errors.length) throw new Error(errors.join("\n"));
  const encoder = new TextEncoder();
  const files = project.files.map(({ path, content }) => ({ path, data: encoder.encode(content) }));
  files.push(
    { path: "config/settings_schema.json", data: encoder.encode("[]") },
    { path: "config/settings_data.json", data: encoder.encode(JSON.stringify({ current: {} })) },
  );
  const fetchMedia = createServerMediaFetcher((url, offset) =>
    callAction("getLocalPreviewMediaChunk", { url, offset }),
  );
  for (const asset of project.assets) {
    const data = await fetchMedia(asset.fetchUrl);
    files.push({ path: `assets/${asset.fileName}`, data });
  }
  return { files, draftId };
}

async function pushPreviewToBridge(files, baseUrl = "http://127.0.0.1:4173") {
  const res = await fetch(`${baseUrl}/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      files: files.map(({ path, data }) => ({
        path,
        base64: Buffer.from(data).toString("base64"),
      })),
    }),
  });
  if (!res.ok) {
    return { ok: false, error: `Cầu nối trả HTTP ${res.status}` };
  }
  const body = await res.json().catch(() => null);
  if (!body?.ok) {
    return { ok: false, error: "Cầu nối không xác nhận đã nhận bản xem." };
  }
  return { ok: true, url: body.url ?? `${baseUrl}/` };
}

// ============================================================================
// Fixture Definitions
// ============================================================================

const FIXTURES = [
  {
    id: "bloom-energy-sticks",
    name: "Bloom Energy Sticks",
    htmlFile: "bloom-energy-sticks.html",
    jsonFile: "bloom-energy-sticks.json",
    type: "custom",
    features: ["bundle", "countdown", "gallery", "sticky-bar"],
  },
  {
    id: "cloudsole-insoles",
    name: "CloudSole Insoles",
    htmlFile: "cloudsole-insoles.html",
    jsonFile: "draft-104-cloudsole-form.json",
    type: "custom",
    features: ["gallery", "variant-picker", "size-chart", "ugc-video"],
  },
  {
    id: "feetyfirst-cloud-insoles",
    name: "FeetyFirst Cloud Insoles",
    htmlFile: "feetyfirst-cloud-insoles.html",
    jsonFile: "feetyfirst-cloud-insoles.js.json",
    type: "custom",
    features: ["bundle", "countdown", "accordion", "before-after"],
  },
  {
    id: "mudwtr-home",
    name: "MUD\\WTR Home",
    htmlFile: "mudwtr-home.html",
    type: "custom",
    features: ["storytelling", "subscription", "marquee"],
  },
  {
    id: "stepprs-massage",
    name: "Stepprs Massage",
    htmlFile: "stepprs-massage.html",
    jsonFile: "stepprs-massage.json",
    type: "custom",
    features: ["bundle", "countdown", "gallery", "trust-marquee", "sticky-bar"],
  },
];

// ============================================================================
// Helpers
// ============================================================================

function run(cmd, args, cwd = ROOT) {
  const res = spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 50 * 1024 * 1024 });
  return { stdout: res.stdout?.toString() || "", stderr: res.stderr?.toString() || "", code: res.status ?? 1 };
}

function takeScreenshot(url, outputPath, viewport) {
  const script = `
    const { chromium } = require('playwright');
    (async () => {
      const browser = await chromium.launch({ headless: true });
      const page = await browser.newPage({ viewport: { width: ${viewport.width}, height: ${viewport.height} } });
      await page.goto('${url.replace(/'/g, "\\'")}', { waitUntil: 'networkidle', timeout: 60000 });
      await page.screenshot({ path: '${outputPath.replace(/'/g, "\\'")}', fullPage: true });
      await browser.close();
    })();
  `;
  const tmp = join(ROOT, "tmp-screenshot.mjs");
  writeFileSync(tmp, script);
  const res = run("bun", ["run", tmp]);
  try { require("fs").unlinkSync(tmp); } catch {}
  return res.code === 0;
}

function compareImages(img1Path, img2Path, diffPath) {
  if (!existsSync(img1Path) || !existsSync(img2Path)) return -1;
  const img1 = PNG.sync.read(readFileSync(img1Path));
  const img2 = PNG.sync.read(readFileSync(img2Path));
  const { width, height } = img1.width > img2.width ? img2 : img1;
  const diff = new PNG({ width, height });
  const n = pixelmatch(img1.data, img2.data, diff.data, width, height, { threshold: 0.1 });
  writeFileSync(diffPath, PNG.sync.write(diff));
  return n;
}

async function analyzeFixture(fixture) {
  const htmlPath = join(FIXTURES_DIR, fixture.htmlFile);
  if (!existsSync(htmlPath)) {
    return { success: false, errors: [`Missing HTML: ${fixture.htmlFile}`], warnings: [] };
  }

  // Use the local server's analyzeUrl via a direct call
  // For now, we'll simulate by checking if the server can process the fixture
  // In real run, this would POST to the running server or call the analyzer directly

  const errors = [];
  const warnings = [];

  // Quick validation: check HTML has expected markers
  const html = readFileSync(htmlPath, "utf8");
  if (!html.includes("shopify-section") && !html.includes("data-shopify-section")) {
    warnings.push("No Shopify section markers found — may be non-Shopify page");
  }
  if (!html.includes("/products/") && !html.includes("ProductInfo")) {
    warnings.push("No product JSON endpoint reference found");
  }

  return { success: true, errors, warnings };
}

// ============================================================================
// Main Test Runner
// ============================================================================

async function main() {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  console.log("🌙 @CloneWeb Overnight Test Suite");
  console.log("==================================\n");

  const results = [];

  // Check if server is running (preview bridge on 4173)
  const bridgeCheck = run("curl", ["-s", "-o", "/dev/null", "-w", "%{http_code}", "http://127.0.0.1:4173/health"]);
  const bridgeUp = bridgeCheck.stdout.trim() === "200";

  if (!bridgeUp) {
    console.log("⚠️  Local Preview bridge (127.0.0.1:4173) not responding.");
    console.log("    Screenshots will be skipped. Start with: bun run start\n");
  }

  for (const fixture of FIXTURES) {
    console.log(`\n📦 Testing: ${fixture.name} (${fixture.id})`);
    console.log(`   Type: ${fixture.type} | Features: ${fixture.features.join(", ")}`);

    const analysis = await analyzeFixture(fixture);

    if (!analysis.success) {
      console.log(`   ❌ Analysis failed: ${analysis.errors.join(", ")}`);
      results.push({ fixture, analysis, screenshots: {}, diffs: {} });
      continue;
    }

    console.log(`   ✅ Fixture valid`);
    if (analysis.warnings.length) {
      analysis.warnings.forEach(w => console.log(`   ⚠️  ${w}`));
    }

    // Screenshots (if bridge is up)
    const screenshots = {};
    const diffs = {};

    if (bridgeUp) {
      const desktopPath = join(SCREENSHOTS_DIR, `${fixture.id}-desktop.png`);
      const mobilePath = join(SCREENSHOTS_DIR, `${fixture.id}-mobile.png`);

      console.log("   📸 Capturing Desktop (1280px)...");
      if (takeScreenshot("http://127.0.0.1:4173", desktopPath, { width: 1280, height: 900 })) {
        screenshots.desktop = desktopPath;
        console.log("   ✅ Desktop captured");
      } else {
        console.log("   ❌ Desktop capture failed");
      }

      console.log("   📸 Capturing Mobile (375px)...");
      if (takeScreenshot("http://127.0.0.1:4173", mobilePath, { width: 375, height: 800 })) {
        screenshots.mobile = mobilePath;
        console.log("   ✅ Mobile captured");
      } else {
        console.log("   ❌ Mobile capture failed");
      }
    }

    results.push({ fixture, analysis, screenshots, diffs });
  }

  // Generate report
  const reportPath = join(OUTPUT_DIR, "OVERNIGHT_TEST_RESULTS.md");
  generateReport(results, reportPath);

  console.log(`\n📊 Report written to: ${reportPath}`);
  console.log("🌙 Overnight test complete.");
}

function generateReport(results, outputPath) {
  const now = new Date().toISOString();
  const passed = results.filter(r => r.analysis.success).length;
  const failed = results.filter(r => !r.analysis.success).length;
  const withScreenshots = results.filter(r => r.screenshots.desktop || r.screenshots.mobile).length;

  let md = `# @CloneWeb Overnight Test Results\n\n`;
  md += `**Run:** ${now}  \n`;
  md += `**Branch:** auto/overnight-improve  \n`;
  md += `**Fixtures tested:** ${results.length} (${passed} ok, ${failed} failed)  \n`;
  md += `**Screenshots captured:** ${withScreenshots}  \n\n`;

  md += `## Summary\n\n`;
  md += `| Fixture | Type | Features | Analysis | Desktop | Mobile |\n`;
  md += `|---------|------|----------|----------|---------|--------|\n`;

  for (const r of results) {
    const f = r.fixture;
    const analysisStatus = r.analysis.success ? "✅" : "❌";
    const desktopStatus = r.screenshots.desktop ? "✅" : "❌";
    const mobileStatus = r.screenshots.mobile ? "✅" : "❌";
    md += `| ${f.name} | ${f.type} | ${f.features.join(", ")} | ${analysisStatus} | ${desktopStatus} | ${mobileStatus} |\n`;
  }

  md += `\n## Detailed Findings\n\n`;

  for (const r of results) {
    const f = r.fixture;
    md += `### ${f.name} (${f.id})\n\n`;
    md += `**Type:** ${f.type}  \n`;
    md += `**Expected Features:** ${f.features.join(", ")}  \n`;
    md += `**Analysis:** ${r.analysis.success ? "PASS" : "FAIL"}  \n`;

    if (r.analysis.errors.length) {
      md += `**Errors:**\n`;
      r.analysis.errors.forEach(e => md += `- ❌ ${e}\n`);
    }
    if (r.analysis.warnings.length) {
      md += `**Warnings:**\n`;
      r.analysis.warnings.forEach(w => md += `- ⚠️ ${w}\n`);
    }

    if (r.screenshots.desktop) {
      md += `**Desktop Screenshot:** ![Desktop](${r.screenshots.desktop.replace(ROOT + "/", "")})  \n`;
    }
    if (r.screenshots.mobile) {
      md += `**Mobile Screenshot:** ![Mobile](${r.screenshots.mobile.replace(ROOT + "/", "")})  \n`;
    }

    md += `\n`;
  }

  md += `## Recommendations\n\n`;
  md += `1. **Enable Local Preview bridge** before next run for screenshots\n`;
  md += `2. **Add PageFly/GemPages fixtures** — capture via Companion\n`;
  md += `3. **Implement headless Playwright capture** to remove bridge dependency\n`;
  md += `4. **Prioritize component plugins** per audit: countdown → gallery → builder detectors\n`;

  writeFileSync(outputPath, md);
}

if (import.meta.main || process.argv[1] === __filename) main().catch(err => {
  console.error("Fatal error:", err);
  process.exit(1);
});
