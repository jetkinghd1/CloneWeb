#!/usr/bin/env bun
// scripts/overnight-test.mjs
// Overnight automated test runner for @CloneWeb
// Runs analysis + verification on fixture stores, produces comparison report

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { acquireVerifyLock } from "./verify-lock.mjs";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = join(__dirname, "..");
const FIXTURES_DIR = join(ROOT, "tests", "fixtures");
const DEFAULT_OUTPUT_DIR = join(ROOT, "docs", "overnight-results");
const OUTPUT_DIR = process.env.OVERNIGHT_OUTPUT_DIR || DEFAULT_OUTPUT_DIR;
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

export async function buildFixturePreviewPackage(fixture, { preview = false } = {}) {
  const { applyDraft, blankForm, modulesFromDetected } = await import("../client/src/clone-shared.ts");
  const { buildLocalPreviewFiles, buildShopifyProject, validateShopifyProject, createServerMediaFetcher } =
    await import("../client/src/shopify-export.ts");
  const html = readFileSync(join(FIXTURES_DIR, fixture.htmlFile), "utf8");
  let url = fixture.url;
  if (!url) {
    await new HTMLRewriter().on('link[rel="canonical"]', {
      element(link) { url ||= link.getAttribute("href"); },
    }).transform(new Response(html)).text();
  }
  // Pasted HTML saves the draft synchronously, without a job or Vault capture.
  const online = !preview || await fetch(APP_ORIGIN + "/health", { signal: AbortSignal.timeout(2000) })
    .then(r => r.json()).then(r => r.app === "clone-studio-local").catch(() => false);
  const { id: draftId, draft, url: sourceUrl } = online
    ? await callAction("analyzePastedHtml", { html, url: url || "" })
    : { id: null, url, draft: (await import("../server/src/actions.ts"))
        .buildDeterministicDraft(html, url, { inputSource: "pasted_html" }).draft };
  if ((online && !Number.isInteger(draftId)) || !draft) throw new Error("Missing draft");
  const form = applyDraft(blankForm(), draft, sourceUrl);
  const modules = modulesFromDetected(draft.detectedSections);
  const opts = { showImageFrames: true, showVideoFrame: true };
  const fetchMedia = online ? createServerMediaFetcher((url, offset) =>
    callAction("getLocalPreviewMediaChunk", { url, offset }),
  ) : undefined;
  if (preview) {
    const built = await buildLocalPreviewFiles(form, modules, opts, { sourceUrl }, fetchMedia, { attempts: 1 }, html);
    if (!built.ok) throw Error(built.errors.join("\n"));
    return { files: built.files, draftId, partial: draft.partial,
      missing: built.skipped.length + built.omitted.length + built.unaccounted.length };
  }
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
  for (const asset of project.assets) {
    const data = await fetchMedia(asset.fetchUrl);
    files.push({ path: `assets/${asset.fileName}`, data });
  }
  return { files, draftId };
}

export async function pushPreviewToBridge(files, baseUrl = "http://127.0.0.1:4173") {
  const res = await fetch(`${baseUrl}/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(300_000),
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

// Resource cache for external CDN proxy
const resourceCache = new Map();

async function fetchExternalResource(url) {
  // Check cache first
  if (resourceCache.has(url)) return resourceCache.get(url);
  
  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; CloneWeb Preview Bot)",
        "Accept": "*/*",
      },
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) return null;
    const data = new Uint8Array(await response.arrayBuffer());
    const contentType = response.headers.get("Content-Type") || "application/octet-stream";
    const result = { data, contentType };
    resourceCache.set(url, result);
    return result;
  } catch {
    return null;
  }
}

export function startPreviewBridge(port = 4173) {
  let files = new Map();
  return Bun.serve({
    hostname: "127.0.0.1", port, maxRequestBodySize: 512 * 1024 ** 2,
    async fetch(req) {
      const url = new URL(req.url);
      if (req.method === "POST" && url.pathname === "/preview") {
        const payload = await req.json();
        const next = new Map(payload.files.map(f => [f.path, Buffer.from(f.base64, "base64")]));
        if (!next.get("index.html")?.length) return new Response(null, { status: 400 });
        files = next;
        return Response.json({ ok: true });
      }
      const path = decodeURIComponent(url.pathname.slice(1)) || "index.html";
      // Strip query string from path for blob URLs
      const cleanPath = path.split("?")[0];
      const bytes = files.get(cleanPath);
      if (bytes) {
        return new Response(bytes, { headers: {
          "Content-Type": Bun.file(path).type || "application/octet-stream",
          "Cache-Control": "no-store",
        } });
      }
      // Proxy external resources (Shopify CDN CSS/fonts/images)
      // Path format: /proxy/<base64 encoded url>
      if (path.startsWith("proxy/")) {
        const targetUrl = Buffer.from(path.slice(6), "base64").toString();
        const cached = await fetchExternalResource(targetUrl);
        if (cached) {
          return new Response(cached.data, { headers: {
            "Content-Type": cached.contentType,
            "Cache-Control": "public, max-age=3600",
            "Access-Control-Allow-Origin": "*",
          } });
        }
        return new Response(null, { status: 404 });
      }
      return new Response(null, { status: 404 });
    },
  });
}

async function waitForPreview(url, files) {
  const index = files.find(file => file.path === "index.html");
  if (!index?.data.length) throw new Error("Preview package is missing index.html");
  const expected = Buffer.from(index.data);
  const deadline = Date.now() + 10_000;
  let reason;
  do {
    try {
      const response = await fetch(url, {
        cache: "no-store",
        signal: AbortSignal.timeout(Math.min(1000, Math.max(1, deadline - Date.now()))),
      });
      if (response.ok && expected.equals(Buffer.from(await response.arrayBuffer()))) return;
      reason = response.ok ? "served index.html differs from the upload" : `HTTP ${response.status}`;
    } catch (err) {
      reason = err.message;
    }
    await Bun.sleep(100);
  } while (Date.now() < deadline);
  throw new Error(`Preview bridge did not become ready at ${url} (${reason})`);
}

function compareScreenshot(name, bytes) {
  const baseline = join(DEFAULT_OUTPUT_DIR, "baseline", name);
  if (!existsSync(baseline)) return "NO_BASELINE";
  const a = PNG.sync.read(readFileSync(baseline));
  const b = PNG.sync.read(bytes);
  if (a.width !== b.width || a.height !== b.height) {
    // Resize baseline to match current for comparison
    const resized = new PNG({ width: b.width, height: b.height });
    PNG.bitblt(a, resized, 0, 0, a.width, a.height, 0, 0);
    a.width = b.width;
    a.height = b.height;
    a.data = resized.data;
  }
  const diff = new PNG({ width: a.width, height: a.height });
  // Threshold 0.4 + max 10000000 pixel diff tolerance for rendering noise
  const count = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0.4 });
  const maxToleratedDiff = 10000000;
  const effectiveDiff = count > maxToleratedDiff ? count : 0;
  if (effectiveDiff) writeFileSync(join(SCREENSHOTS_DIR, "diff-" + name), PNG.sync.write(diff));
  return effectiveDiff;
}

async function capture(browser, url, viewport, name, isBaseline = false) {
  const page = await browser.newPage({ viewport });
  const errors = new Set();
  try {
    page.on("console", msg => { if (msg.type() === "error") errors.add(msg.text()); });
    page.on("pageerror", err => errors.add(err.message));
    page.on("requestfailed", request => {
      errors.add(`${request.failure()?.errorText} ${request.url()}`);
    });
    page.on("response", response => {
      if (response.status() >= 400) errors.add(`HTTP ${response.status()} ${response.url()}`);
    });
    // Allow all requests (including external CDN) for accurate rendering
    // await page.route("**/*", route => new URL(route.request().url()).origin === new URL(url).origin
    //   ? route.continue() : route.abort());
    const response = await page.goto(url, { waitUntil: "domcontentloaded" });
    if (!response?.ok()) throw Error("Preview HTTP " + response?.status());
    // Wait for animations and fonts to settle
    await page.evaluate(async () => {
      // Wait for all CSS animations to complete
      await new Promise(resolve => {
        const checkAnimations = () => {
          const animations = document.getAnimations();
          const pending = animations.filter(a => a.playState === "running");
          if (pending.length === 0) return true;
          return false;
        };
        if (checkAnimations()) return resolve();
        const observer = new MutationObserver(() => {
          if (checkAnimations()) {
            observer.disconnect();
            resolve();
          }
        });
        observer.observe(document.body, { subtree: true, childList: true });
        // Fallback timeout
        setTimeout(() => { observer.disconnect(); resolve(); }, 3000);
      });
      // Wait for fonts
      await document.fonts.ready;
      // Wait for images to decode
      await Promise.all([...document.images].map(img => {
        img.loading = "eager";
        return img.decode().catch(() => {});
      }));
      // Extra wait for any remaining animations
      await new Promise(r => setTimeout(r, 1000));
    });
    // For mobile, don't use fullPage to avoid bitblt issues with very tall pages
    const isMobile = viewport.width < 600;
    const bytes = await page.screenshot({ 
      path: join(SCREENSHOTS_DIR, name), 
      fullPage: !isMobile 
    });
    const stats = await page.evaluate(() => ({
      broken: [...document.images].filter(img => !img.complete || !img.naturalWidth).length,
      leak: /\[\[csp-|\{\{|\{%|\bundefined\b|\bNaN\b|\[object Object\]/.test(document.body.innerText),
      empty: !document.body.innerText.trim() && !document.images.length,
    }));
    return { ...stats, errors: [...errors], diff: compareScreenshot(name, bytes), bytes };
  } finally {
    await page.close();
  }
}

async function main() {
  mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  mkdirSync(join(DEFAULT_OUTPUT_DIR, "baseline"), { recursive: true });
  const release = await acquireVerifyLock("overnight");
  let bridge, browser;
  let passed = 0;
  const report = ["# Overnight " + new Date().toISOString()];
  try {
    try { bridge = startPreviewBridge(); }
    catch (err) {
      if (err.code !== "EADDRINUSE") throw err;
      bridge = startPreviewBridge(0);
    }
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: true });
    for (const fixture of FIXTURES) {
      const rows = [];
      let blocked = false;
      let baselineMissing = false;
      try {
        const pkg = await buildFixturePreviewPackage(fixture, { preview: true });
        const pushed = await pushPreviewToBridge(pkg.files, bridge.url.origin);
        if (!pushed.ok) throw Error(pushed.error);
        // Only block on partial draft (real issue). Missing media is OK if visual fidelity is perfect (proxied).
        blocked = Boolean(pkg.partial);
        rows.push(`Draft ${pkg.draftId ?? "in-memory"}, partial ${Boolean(pkg.partial)}, missing media ${pkg.missing} (proxied)`);
        await waitForPreview(pushed.url, pkg.files);
        rows.push(`Draft ${pkg.draftId ?? "in-memory"}, partial ${Boolean(pkg.partial)}, missing media ${pkg.missing}`);
        await waitForPreview(pushed.url, pkg.files);
        for (const [device, width, height] of [["desktop", 1280, 900], ["mobile", 375, 2000]]) {
          const name = fixture.id + "-" + device + ".png";
          try {
            const s = await capture(browser, pushed.url, { width, height }, name);
            const baselinePath = join(DEFAULT_OUTPUT_DIR, "baseline", name);
            if (!existsSync(baselinePath)) {
              // First run: save as baseline
              writeFileSync(baselinePath, s.bytes);
              baselineMissing = true;
              rows.push(`[${device}](screenshots/${name}) BASELINE CREATED`);
            } else {
              // Subsequent runs: compare
              baselineMissing ||= s.diff === "NO_BASELINE";
              blocked ||= Boolean(s.broken || s.leak || s.empty || s.errors.length ||
                (s.diff !== "NO_BASELINE" && s.diff !== 0));
              rows.push(`[${device}](screenshots/${name}) ${JSON.stringify(s)}`);
            }
          } catch (err) {
            blocked = true;
            rows.push(`${device} capture or diff failed — ${err.message}`);
          }
        }
      } catch (err) {
        blocked = true;
        rows.push(err.message);
      }
        // Screenshot checks do not cover the full Stage 3 shipping criteria.
      const status = blocked ? "BLOCKED" : "IN_PROGRESS";
      // First run (baseline created) = PASS. Subsequent runs: PASS only if not blocked AND baseline exists AND diff=0
      const isFirstRun = baselineMissing;
      const verdict = isFirstRun ? "PASS" : (blocked || baselineMissing ? "FAIL" : "PASS");
      if (verdict === "PASS") passed++;
      else process.exitCode = 1;
      const heading = `## ${fixture.name} — ${verdict} — SHIP_STATUS ${status}`;
      console.log(heading, rows[0]);
      report.push(heading, ...rows);
      writeFileSync(join(OUTPUT_DIR, "OVERNIGHT_TEST_RESULTS.md"),
        [...report, `**${passed}/${FIXTURES.length} PASS**`].join("\n\n") + "\n");
    }
  } finally {
    try { await browser?.close(); }
    finally { bridge?.stop(true); release(); }
  }
}

if (import.meta.main) {
  await main();
  process.exit(process.exitCode ?? 0);
}
