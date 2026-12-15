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
    const built = await buildLocalPreviewFiles(form, modules, opts, { sourceUrl }, fetchMedia, { attempts: 1 });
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

export function startPreviewBridge(port = 4173) {
  let files = new Map();
  return Bun.serve({
    hostname: "127.0.0.1", port, maxRequestBodySize: 256 * 1024 ** 2,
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
      const bytes = files.get(path);
      if (!bytes) return new Response(null, { status: 404 });
      return new Response(bytes, { headers: {
        "Content-Type": Bun.file(path).type || "application/octet-stream",
        "Cache-Control": "no-store",
      } });
    },
  });
}

function compareScreenshot(name, bytes) {
  const baseline = join(OUTPUT_DIR, "baseline", name);
  if (!existsSync(baseline)) return "NO_BASELINE";
  const a = PNG.sync.read(readFileSync(baseline));
  const b = PNG.sync.read(bytes);
  if (a.width !== b.width || a.height !== b.height) return "SIZE_CHANGED";
  const diff = new PNG(a);
  const count = pixelmatch(a.data, b.data, diff.data, a.width, a.height);
  if (count) writeFileSync(join(SCREENSHOTS_DIR, "diff-" + name), PNG.sync.write(diff));
  return count;
}

async function capture(browser, url, viewport, name) {
  const page = await browser.newPage({ viewport });
  const errors = new Set();
  try {
    page.on("console", msg => { if (msg.type() === "error") errors.add(msg.text()); });
    page.on("pageerror", err => errors.add(err.message));
    await page.route("**/*", route => new URL(route.request().url()).origin === new URL(url).origin
      ? route.continue() : route.abort());
    const response = await page.goto(url, { waitUntil: "domcontentloaded" });
    if (!response?.ok()) throw Error("Preview HTTP " + response?.status());
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += innerHeight) {
        scrollTo(0, y);
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      scrollTo(0, 0);
      await document.fonts.ready;
      await Promise.all([...document.images].map(img => {
        img.loading = "eager";
        return img.decode().catch(() => {});
      }));
    });
    const bytes = await page.screenshot({ path: join(SCREENSHOTS_DIR, name), fullPage: true });
    const stats = await page.evaluate(() => ({
      broken: [...document.images].filter(img => !img.complete || !img.naturalWidth).length,
      leak: /\[\[csp-|\{\{|\{%|\bundefined\b|\bNaN\b|\[object Object\]/.test(document.body.innerText),
      empty: !document.body.innerText.trim() && !document.images.length,
    }));
    return { ...stats, errors: [...errors], diff: compareScreenshot(name, bytes) };
  } finally {
    await page.close();
  }
}

async function main() {
  mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  const release = await acquireVerifyLock("overnight");
  let bridge, browser;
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
      try {
        const pkg = await buildFixturePreviewPackage(fixture, { preview: true });
        const pushed = await pushPreviewToBridge(pkg.files, bridge.url.origin);
        if (!pushed.ok) throw Error(pushed.error);
        blocked = pkg.partial || pkg.missing > 0;
        rows.push("Draft " + (pkg.draftId ?? "in-memory") + ", missing media " + pkg.missing);
        for (const [device, width, height] of [["desktop",1280,900],["mobile",375,800]]) {
          const name = fixture.id + "-" + device + ".png";
          const s = await capture(browser, pushed.url, { width, height }, name);
          blocked ||= Boolean(s.broken || s.leak || s.empty || s.errors.length);
          rows.push("[" + device + "](screenshots/" + name + ") " + JSON.stringify(s));
        }
      } catch (err) {
        blocked = true;
        rows.push(err.message);
      }
      if (blocked) process.exitCode = 1;
      const heading = "## " + fixture.name + " — SHIP_STATUS " + (blocked ? "BLOCKED" : "IN_PROGRESS");
      console.log(heading, rows[0]);
      report.push(heading, ...rows);
      writeFileSync(join(OUTPUT_DIR, "OVERNIGHT_TEST_RESULTS.md"), report.join("\n\n") + "\n");
    }
  } finally {
    try { await browser?.close(); }
    finally { bridge?.stop(true); release(); }
  }
}

if (import.meta.main) await main();
