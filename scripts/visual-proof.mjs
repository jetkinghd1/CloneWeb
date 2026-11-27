// Visual Proof Pack — renderer side (2026-11-28, §8 handoff).
//
// Why this script exists: the app's action runtime has no headless
// browser, so the server action `getVisualProofPack` returns the
// render pack (full draft + gate summary, authenticated, no public
// URL) and THIS script — run on a machine that has Playwright (the
// project VM qualifies: playwright is a devDependency and its
// Chromium is cached) — turns a saved draft into eyeball-able
// proof: viewport slices (PNG) + a telemetry JSON.
//
// Usage:
//   bun scripts/visual-proof.mjs --id 64 [--out proof] [--db app.db]
//   bun scripts/visual-proof.mjs --pack proof-pack.json [--out proof]
//
// Output (overwritten per draft id, never kept forever):
//   <out>/<id>/index.html          the exact rendered preview
//   <out>/<id>/desktop-01.png …    1280×800 slices, ~100px overlap
//   <out>/<id>/mobile-01.png …     390×844 slices, ~100px overlap
//   <out>/<id>/focus-*.png         buy box / bundle / countdown crops when found
//   <out>/<id>/telemetry.json      brokenImages, videoChecks,
//                                  countdownTick, computedTypography,
//                                  consoleErrors, failedNetworkRequests

import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { applyDraft, blankForm, modulesFromDetected } from "../client/src/clone-shared.ts";
import { buildPreviewHtml } from "../client/src/export.ts";

const root = join(import.meta.dir, "..");

/** Slice start offsets for a page: step = viewport − overlap, last
 * slice clamped so it never scrolls past the end. Pure + exported
 * for the unit tests. */
export function planSlices(pageHeight, viewportHeight, overlap = 100) {
  if (pageHeight <= viewportHeight) return [0];
  const step = Math.max(1, viewportHeight - overlap);
  const starts = [];
  for (let y = 0; y + viewportHeight < pageHeight; y += step) starts.push(y);
  const last = pageHeight - viewportHeight;
  if (starts[starts.length - 1] !== last) starts.push(last);
  return starts;
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function loadPack() {
  const packPath = arg("pack", null);
  if (packPath) {
    const raw = JSON.parse(readFileSync(packPath, "utf8"));
    // Accept either a getVisualProofPack response or a bare draft.
    return raw.draft
      ? { id: raw.id ?? 0, url: raw.url ?? "", draft: raw.draft, gateReport: raw.gateReport ?? null }
      : { id: raw.id ?? 0, url: raw.url ?? "", draft: raw, gateReport: null };
  }
  const id = Number(arg("id", "0"));
  if (!id) throw new Error("Cần --id <draftId> hoặc --pack <file.json>");
  const db = new Database(arg("db", join(root, "app.db")), { readonly: true });
  const row = db.query("select id, url, form_json from analyses where id = ?").get(id);
  if (!row) throw new Error(`Không thấy draft id ${id} trong app.db`);
  return { id: row.id, url: row.url, draft: JSON.parse(row.form_json), gateReport: null };
}

function resolveBlobToFile(token) {
  // "./blobs/<base64url(key)>" → blobs/objects/<xx>/<object_id>
  let key;
  try {
    key = Buffer.from(token, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const idx = new Database(join(root, "blobs", "index.sqlite"), { readonly: true });
  const row = idx.query("select object_id, content_type from blobs where key = ?").get(key);
  idx.close();
  if (!row?.object_id) return null;
  const file = join(root, "blobs", "objects", row.object_id.slice(0, 2), row.object_id);
  return existsSync(file) ? { file, contentType: row.content_type } : null;
}

async function capturePage(browser, url, label, viewport, outDir, files) {
  const page = await browser.newPage({ viewport });
  const consoleErrors = [];
  const failedNetworkRequests = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text().slice(0, 300));
  });
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${String(e).slice(0, 300)}`));
  page.on("requestfailed", (r) =>
    failedNetworkRequests.push(`${r.url().slice(0, 200)} :: ${r.failure()?.errorText ?? "failed"}`),
  );
  page.on("response", (r) => {
    if (r.status() >= 400) failedNetworkRequests.push(`${r.url().slice(0, 200)} :: HTTP ${r.status()}`);
  });
  await page.goto(url, { waitUntil: "load", timeout: 30000 });
  await page.waitForTimeout(600);

  const pageHeight = await page.evaluate(() =>
    Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0),
  );
  const slices = [];
  for (const [i, y] of planSlices(pageHeight, viewport.height).entries()) {
    const name = `${label}-${String(i + 1).padStart(2, "0")}.png`;
    await page.evaluate((top) => window.scrollTo(0, top), y);
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(outDir, name) });
    slices.push(name);
    files.push(name);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);

  // Force-load lazy images before judging them: carousel slides
  // sit off-canvas horizontally, so Chromium never fetches their
  // loading="lazy" images during vertical scrolling — without this
  // step they would be false "broken" positives.
  await page.evaluate(async () => {
    for (const img of document.images) {
      if (!img.complete) img.loading = "eager";
    }
    await Promise.race([
      Promise.allSettled(
        [...document.images].map((img) =>
          img.complete ? Promise.resolve() : img.decode().catch(() => {}),
        ),
      ),
      new Promise((r) => setTimeout(r, 4000)),
    ]);
  });
  await page.waitForTimeout(300);
  const brokenImages = await page.evaluate(() =>
    [...document.images]
      .filter((img) => !img.complete || img.naturalWidth === 0)
      .map((img) => ({
        src: (img.getAttribute("src") ?? "").slice(0, 200),
        alt: (img.getAttribute("alt") ?? "").slice(0, 80),
      })),
  );

  // Video proof: sample currentTime twice ~1500ms apart.
  const videoT0 = await page.evaluate(() =>
    [...document.querySelectorAll("video")].map((v, i) => {
      v.setAttribute("data-proof-video", String(i));
      return {
        index: i,
        src: (v.getAttribute("src") ?? v.currentSrc ?? "").slice(0, 200),
        muted: v.muted,
        playsInline: v.playsInline,
        readyState: v.readyState,
        paused: v.paused,
        t0: Number(v.currentTime.toFixed(2)),
      };
    }),
  );
  await page.waitForTimeout(1500);
  const videoChecks = await page.evaluate((t0s) =>
    t0s.map((t0) => {
      const v = document.querySelector(`video[data-proof-video="${t0.index}"]`);
      const t1 = v ? Number(v.currentTime.toFixed(2)) : t0.t0;
      const paused1 = v ? v.paused : true;
      const readyState1 = v ? v.readyState : 0;
      // A short looping video can wrap past its end between the two
      // samples (t1 < t0, even t1 === 0 at the exact wrap) — that is
      // still playing, not paused.
      const advanced = t1 > t0.t0;
      const wrapped = !paused1 && t0.t0 > 0.5 && t1 < t0.t0;
      return {
        ...t0,
        t1,
        paused1,
        readyState1,
        isPlaying: !paused1 && readyState1 >= 2 && (advanced || wrapped),
      };
    }),
    videoT0,
  );

  // Countdown proof: tag the first timer-looking element, re-read
  // it ~1200ms later. Two shapes: a single leaf whose whole text is
  // HH:MM:SS, or a countdown container whose units live in separate
  // spans (read the container's full text instead).
  const cdT0 = await page.evaluate(() => {
    const re = /^\s*(\d{1,2}:)?\d{2}:\d{2}\s*$/;
    const leaf = [...document.querySelectorAll("body *")].find(
      (e) => e.children.length === 0 && re.test(e.textContent ?? ""),
    );
    const container =
      document.querySelector(
        "[data-countdown], [id*='countdown' i], [class*='countdown' i]",
      ) ??
      // Smallest element whose text carries a timer pattern with
      // unit labels around it ("18 HRS : 14 MIN : …" style).
      [...document.querySelectorAll("body *")]
        .filter(
          (e) =>
            /\d{1,2}:\d{2}/.test(e.textContent ?? "") &&
            (e.textContent ?? "").trim().length < 120,
        )
        .sort(
          (a, b) =>
            (a.textContent ?? "").length - (b.textContent ?? "").length,
        )[0];
    const el = leaf ?? container;
    if (!el) return null;
    el.setAttribute("data-proof-countdown", "1");
    return (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  });
  await page.waitForTimeout(1200);
  const cdT1 = await page.evaluate(
    () => document.querySelector('[data-proof-countdown="1"]')?.textContent?.trim() ?? null,
  );
  // Drafts saved before the real Countdown module carry an
  // app-block SLOT placeholder instead of a ticking timer — report
  // that explicitly instead of a bare "no countdown found".
  const countdownSlotOnly = await page.evaluate(
    () => !!document.querySelector("[data-countdown-slot]"),
  );

  const computedTypography = await page.evaluate(() =>
    [...document.querySelectorAll("h1, h2, h3")].slice(0, 12).map((h) => {
      const cs = getComputedStyle(h);
      return {
        tag: h.tagName,
        text: (h.textContent ?? "").trim().slice(0, 60),
        fontSize: cs.fontSize,
        fontWeight: cs.fontWeight,
        color: cs.color,
        fontFamily: cs.fontFamily.slice(0, 60),
      };
    }),
  );

  // Focus crops: buy box form, bundle, countdown — best effort.
  const focus = [];
  if (label === "desktop") {
    const targets = [
      ["focus-buybox.png", "form[action*='/cart'], form[action*='cart']"],
      ["focus-bundle.png", "[id*='bundle'], [class*='bundle']"],
      ["focus-countdown.png", "[data-proof-countdown='1']"],
    ];
    for (const [name, sel] of targets) {
      const el = page.locator(sel).first();
      if ((await el.count()) > 0) {
        try {
          await el.scrollIntoViewIfNeeded({ timeout: 2000 });
          await page.waitForTimeout(200);
          await el.screenshot({ path: join(outDir, name), timeout: 4000 });
          focus.push(name);
          files.push(name);
        } catch {
          // Element present but not screenshot-able: telemetry only.
        }
      }
    }
  }

  await page.close();
  return {
    viewport,
    pageHeight,
    slices,
    focus,
    brokenImages,
    videoChecks,
    countdownTick: {
      t0: cdT0,
      t1: cdT1,
      ticking: !!cdT0 && !!cdT1 && cdT0 !== cdT1,
      slotOnly: countdownSlotOnly,
    },
    computedTypography,
    consoleErrors,
    failedNetworkRequests,
  };
}

async function main() {
  const pack = loadPack();
  const outRoot = arg("out", join(root, "proof"));
  const outDir = join(outRoot, String(pack.id));
  rmSync(outDir, { recursive: true, force: true });
  const siteDir = join(outDir, "site");
  mkdirSync(join(siteDir, "blobs"), { recursive: true });

  const form = applyDraft(blankForm(), pack.draft, pack.url);
  const modules = modulesFromDetected(form.detectedSections ?? pack.draft.detectedSections ?? []);
  const html = buildPreviewHtml(form, modules, { showImageFrames: true, showVideoFrame: true });
  writeFileSync(join(siteDir, "index.html"), html);
  writeFileSync(join(outDir, "index.html"), html);

  // Materialize stored media next to index.html at the exact
  // relative paths the HTML references.
  const tokens = new Set([...html.matchAll(/\.\/blobs\/([A-Za-z0-9_-]+)/g)].map((m) => m[1]));
  let resolved = 0;
  const unresolved = [];
  for (const token of tokens) {
    const hit = resolveBlobToFile(token);
    if (hit) {
      copyFileSync(hit.file, join(siteDir, "blobs", token));
      resolved++;
    } else {
      unresolved.push(token.slice(0, 24) + "…");
    }
  }

  // Stored-media tokens are extensionless, so Bun's by-extension
  // MIME guessing would serve them as octet-stream and the browser
  // would refuse to render them as images/video — serve blobs with
  // the content type recorded in the blobs index instead.
  const blobTypes = new Map();
  for (const token of tokens) {
    const hit = resolveBlobToFile(token);
    if (hit?.contentType) blobTypes.set(token, hit.contentType);
  }
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      const rel = path === "/" ? "index.html" : decodeURIComponent(path.slice(1));
      const file = Bun.file(join(siteDir, rel));
      if (file.size === 0 && rel !== "index.html") {
        return new Response("not found", { status: 404 });
      }
      const token = rel.startsWith("blobs/") ? rel.slice("blobs/".length) : null;
      const type = token ? blobTypes.get(token) : undefined;
      return type
        ? new Response(file, { headers: { "Content-Type": type } })
        : new Response(file);
    },
  });
  const url = `http://127.0.0.1:${server.port}/`;
  const files = ["index.html", "telemetry.json"];
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const desktop = await capturePage(browser, url, "desktop", { width: 1280, height: 800 }, outDir, files);
    const mobile = await capturePage(browser, url, "mobile", { width: 390, height: 844 }, outDir, files);
    const telemetry = {
      draftId: pack.id,
      sourceUrl: pack.url,
      generatedAt: new Date().toISOString(),
      gateReport: pack.gateReport ?? pack.draft.analysisDiff ?? null,
      media: { storedTokens: tokens.size, resolved, unresolved },
      desktop,
      mobile,
    };
    writeFileSync(join(outDir, "telemetry.json"), JSON.stringify(telemetry, null, 2));
    console.log(
      JSON.stringify(
        {
          ok: true,
          outDir,
          files,
          brokenImages: desktop.brokenImages.length + mobile.brokenImages.length,
          videos: desktop.videoChecks.map((v) => ({ playing: v.isPlaying, readyState: v.readyState })),
          countdownTicking: desktop.countdownTick.ticking,
          consoleErrors: desktop.consoleErrors.length + mobile.consoleErrors.length,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser?.close();
    server.stop(true);
  }
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(`visual-proof failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
