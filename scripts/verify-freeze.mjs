// FREEZE GATE (đợt 1, 2026-11-30) — Golden Fingerprint lock
// for modules that already passed Stage 3 against the source
// page, plus a cross-surface Parity Lock at mid widths.
//
// Why this gate exists: the layout defects of 2026-11-30
// (eBook off on the standalone page, "Dùng cho ai" carousel
// collapsed on the canvas) recurred while verify:layout was
// green, because that gate renders ONE fixture on ONE surface
// class at desktop-class widths. This gate fingerprints EVERY
// module of the real production draft 91 on BOTH renderers
// (standalone HTML + the real editor canvas) at canonical
// widths and FAILS if a frozen module's order, geometry,
// media, text or price rendering drifts — even when every
// other gate is green (the user's golden-freeze rule,
// 2026-11-30 09:10).
//
// Scenarios:
//   html1280 / html880 / html390 — standalone package (real
//     viewports), modules = [data-csp-module].
//   canvasDesktop — editor in a 1440px window, Desktop toggle.
//   canvasMobile  — editor, Mobile toggle (375px container).
//   canvasMid     — editor in a 900px window, Desktop toggle:
//     the canvas container lands ~560px while the toggle still
//     claims "desktop". Parity Lock (self-parity): at that box
//     width each surface must be in the layout MODE it uses at
//     its canonical mobile width — never its desktop mode. On
//     pre-fix code the canvas FAILS both parity checks (its
//     layout mode followed the toggle, not the box) while the
//     standalone page passes — that failure is the gate's
//     teeth.
//
// Fingerprint per module: order index, width ratio vs the
// surface container, height px, rendered img count + aspect
// ratios, normalized-text FNV hash (countdown digits masked),
// rendered price strings in order, module extras (carousel
// axis/slide ratio, eBook two-column + cover ratio).
// Tolerances: height ±max(6px, 3%), width ratio ±0.02,
// aspects ±0.03, extras ratios ±0.03 (frozen) / ±0.07
// (parity); order, hashes, prices, axis, mode: exact.
//
// Modes: default = check against
// tests/fixtures/frozen-modules.json; --capture rewrites the
// golden file from the current code (capture ONLY from a
// state whose canonical rendering is verified correct).

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { extname, join } from "node:path";
import { chromium } from "playwright";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
} from "../client/src/clone-shared.ts";
import { buildLocalPreviewFiles } from "../client/src/shopify-export.ts";

const root = join(import.meta.dir, "..");
const CAPTURE = process.argv.includes("--capture");
const GOLDEN_PATH = join(root, "tests", "fixtures", "frozen-modules.json");
const draft = JSON.parse(
  readFileSync(join(root, "tests", "fixtures", "stepprs-draft-91.json"), "utf8"),
);
const SOURCE_URL = "https://stepprs.com/products/massage";
const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
}

// ---------- standalone package (draft 91, real blob store) ----------
function blobBytes(token) {
  let key;
  try {
    key = Buffer.from(token, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const oid = createHash("sha256").update(key).digest("hex");
  const f = join(root, "blobs", "objects", oid.slice(0, 2), oid);
  return existsSync(f) ? readFileSync(f) : null;
}
async function mediaFetcher(url) {
  if (url.startsWith("./blobs/")) {
    const b = blobBytes(url.slice("./blobs/".length));
    if (b) return new Uint8Array(b);
    throw new Error("blob not in local storage");
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
const form = applyDraft(blankForm(), draft, SOURCE_URL);
const modules = modulesFromDetected(draft.detectedSections);
const built = await buildLocalPreviewFiles(
  form,
  modules,
  { showImageFrames: false, showVideoFrame: false },
  { sourceUrl: SOURCE_URL },
  mediaFetcher,
);
if (!built.ok) {
  console.error("package build failed:", built.errors.join("; "));
  process.exit(1);
}
const byPath = new Map(built.files.map((f) => [f.path, f.data]));
const TYPES = { ".html": "text/html", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".mp4": "video/mp4", ".txt": "text/plain" };
const PORT = 4550 + (process.pid % 400);
const serverA = createServer((req, res) => {
  const path = decodeURIComponent((req.url ?? "/").split("?")[0]);
  const rel = path === "/" ? "index.html" : path.replace(/^\//, "");
  const data = byPath.get(rel);
  if (!data) {
    res.writeHead(404).end("not found");
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(rel)] ?? "application/octet-stream" });
  res.end(data);
});
await new Promise((r) => serverA.listen(PORT, r));

// ---------- in-page fingerprint ----------
// Runs in both surfaces. `kind` is "html" ([data-csp-module])
// or "canvas" ([data-editor-unit]). Returns the surface's
// container width + one record per module in DOM order.
// Passed to page.evaluate as a real function (Playwright
// serializes it); it must stay self-contained.
function fingerprintPage(kind) {
  const sel = kind === "html" ? "[data-csp-module]" : "[data-editor-unit]";
  const idOf = (el) => (kind === "html" ? el.getAttribute("data-csp-module") : el.getAttribute("data-editor-unit"));
  const els = [...document.querySelectorAll(sel)].filter((el) => idOf(el) && idOf(el) !== "__header");
  const containerW = kind === "html"
    ? document.documentElement.clientWidth
    : (els[0]?.parentElement?.getBoundingClientRect().width ?? 0);
  const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16); };
  const modules = els.map((el, order) => {
    const r = el.getBoundingClientRect();
    const id = idOf(el);
    let text = (el.innerText || "").replace(/\s+/g, " ").trim();
    if (id === "countdown") text = text.replace(/\d/g, "#");
    const imgEls = [...el.querySelectorAll("img")];
    const imgs = imgEls.map((i) => {
      const ir = i.getBoundingClientRect();
      return ir.height > 0 ? Math.round((ir.width / ir.height) * 100) / 100 : 0;
    });
    const imgMax = imgEls.map((i) => {
      const ir = i.getBoundingClientRect();
      return Math.round(Math.max(ir.width, ir.height));
    });
    const prices = [...text.matchAll(/\$\s?\d[\d,]*\.?\d*/g)].map((m) => m[0].replace(/\s/g, ""));
    const rec = {
      id, order,
      wRatio: containerW ? Math.round((r.width / containerW) * 1000) / 1000 : 0,
      h: Math.round(r.height),
      imgCount: imgs.length,
      aspects: imgs,
      imgMax,
      textHash: fnv(text),
      textLen: text.length,
      prices,
    };
    if (id === "use_cases") {
      const track = kind === "html" ? el.querySelector(".cspuc-track, [data-uc-track]") : el.querySelector("[data-uc-track]");
      const cards = kind === "html"
        ? [...el.querySelectorAll(".cspuc-card")]
        : (track ? [...track.children] : []);
      if (cards.length >= 2) {
        const a = cards[0].getBoundingClientRect();
        const b = cards[1].getBoundingClientRect();
        rec.ucAxis = b.left >= a.right - 4 ? "h" : b.top >= a.bottom - 4 ? "v" : "other";
        rec.ucSlideRatio = containerW ? Math.round((a.width / containerW) * 1000) / 1000 : 0;
      }
    }
    if (id === "ebook") {
      const img = kind === "html" ? el.querySelector(".cspebook-cover img") : el.querySelector('img[data-replace-image="ebook"]');
      const head = el.querySelector("h2, h3");
      if (img && head) {
        const ir = img.getBoundingClientRect();
        const hr = head.getBoundingClientRect();
        rec.ebTwoCol = Math.abs(ir.top - hr.top) < 60 && hr.left > ir.left;
        const wrap = kind === "html" ? el.querySelector(".cspebook") : img.closest("div");
        const ww = kind === "html" ? (wrap?.getBoundingClientRect().width ?? 0) : containerW;
        rec.ebCoverRatio = ww ? Math.round((ir.width / ww) * 1000) / 1000 : 0;
      }
    }
    return rec;
  });
  return { containerW: Math.round(containerW), modules };
}

async function settlePage(page) {
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.evaluate(async () => {
    const H = document.documentElement.scrollHeight;
    for (let y = 0; y < H; y += 400) {
      window.scrollTo({ top: y, behavior: "instant" });
      await new Promise((r) => setTimeout(r, 60));
    }
    window.scrollTo({ top: 0, behavior: "instant" });
  });
  await page.waitForTimeout(350);
}

const browser = await chromium.launch();
const live = {};

// ---------- standalone scenarios ----------
for (const width of [1280, 880, 390]) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await settlePage(page);
  live[`html${width}`] = await page.evaluate(fingerprintPage, "html");
  const broken = await page.evaluate(async () => {
    // Visible images only (the verify:layout convention): images
    // in inactive colour sets / hidden slides are display:none
    // and legitimately unloaded until activated — they are not
    // broken. A visible image counts as broken when it finished
    // loading with no data, or is still not complete after the
    // decode settle.
    const imgs = [...document.querySelectorAll("img")].filter((i) => i.checkVisibility());
    // Bring each still-unloaded image into view once, exactly
    // as verify:layout does — a lazy image that loads only when
    // looked at is fine; one that never loads is broken.
    for (const i of imgs) {
      if (i.naturalWidth || i.complete) continue;
      i.scrollIntoView({ block: "center", behavior: "instant" });
      await new Promise((r) => setTimeout(r, 300));
    }
    window.scrollTo({ top: 0, behavior: "instant" });
    await Promise.race([
      Promise.all(imgs.map((i) => i.decode().catch(() => {}))),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
    const bad = imgs.filter((i) => i.naturalWidth === 0 || !i.complete);
    return { n: bad.length, srcs: bad.map((i) => `${i.currentSrc || i.src} [complete=${i.complete} nat=${i.naturalWidth}] module=${i.closest("[data-csp-module]")?.getAttribute("data-csp-module")}`) };
  });
  check(`freeze html${width}: no broken images`, broken.n === 0, `${broken.n} broken: ${broken.srcs.join(" | ")}`);
  await page.close();
}

// ---------- behavior probes on the standalone page ----------
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await settlePage(page);
  const faq = await page.evaluate(async () => {
    // On the standalone surface the FAQ rows live inside the
    // buy column (product_details) as native <details> rows —
    // there is no separate faq module. Toggle the first row
    // and assert its open state flips.
    const det = document.querySelector('[data-csp-module="product_details"] details, details');
    if (!det) return { found: false };
    const before = det.open;
    det.querySelector("summary")?.click();
    await new Promise((r) => setTimeout(r, 350));
    return { found: true, flipped: det.open !== before };
  });
  check("probe html: faq accordion toggles on click", faq.found && faq.flipped === true, JSON.stringify(faq));
  const cd = await page.evaluate(async () => {
    const sec = document.querySelector('[data-csp-module="countdown"]');
    if (!sec) return { found: false };
    const t1 = sec.innerText;
    await new Promise((r) => setTimeout(r, 1400));
    return { found: true, ticks: sec.innerText !== t1 };
  });
  check("probe html: countdown ticks", cd.found && cd.ticks === true, JSON.stringify(cd));
  const gal = await page.evaluate(async () => {
    const sec = document.querySelector('[data-csp-module="product_details"]') || document.querySelector("[data-csp-module]");
    const dots = document.querySelectorAll("[data-gallery-dot]");
    if (!dots.length) return { found: false };
    const track = document.querySelector("[data-gallery-track]");
    const before = track ? track.style.transform : "";
    dots[Math.min(2, dots.length - 1)].click();
    await new Promise((r) => setTimeout(r, 500));
    const after = track ? track.style.transform : "";
    return { found: true, changed: before !== after, before, after };
  });
  check("probe html: gallery dot changes slide", gal.found && gal.changed === true, JSON.stringify(gal));
  await page.close();
}

// ---------- fixed-layer placement (Gemini cross-check, 2026-11-30) ----------
// A position:fixed layer inside a container-type section wrapper
// is positioned against that section, not the viewport (CSS
// containment makes the wrapper a containing block for fixed
// descendants). Assert structurally (no container-type ancestor)
// and behaviourally (the sticky bar tracks the viewport bottom
// while the document scrolls under it).
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await settlePage(page);
  const layers = await page.evaluate(() => {
    const out = {};
    for (const [name, sel] of [["stickyBar", "[data-sticky-atc]"], ["sizeChartModal", "[data-size-chart-modal]"], ["galleryLightbox", "[data-gallery-lightbox]"]]) {
      const el = document.querySelector(sel);
      if (!el) { out[name] = { present: false }; continue; }
      let trapped = false;
      for (let a = el.parentElement; a; a = a.parentElement) {
        if (getComputedStyle(a).containerType !== "normal") { trapped = true; break; }
      }
      out[name] = { present: true, trapped };
    }
    return out;
  });
  console.log("fixed layers:", JSON.stringify(layers));
  for (const [name, r] of Object.entries(layers)) {
    if (r.present) check(`fixed layer ${name}: outside any container`, r.trapped === false, JSON.stringify(r));
  }
  const bar = await page.evaluate(async () => {
    const el = document.querySelector("[data-sticky-atc]");
    if (!el) return { present: false };
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    await new Promise((r) => setTimeout(r, 800));
    const r1 = el.getBoundingClientRect();
    const vh = window.innerHeight;
    window.scrollTo({ top: Math.max(0, document.documentElement.scrollHeight - 700), behavior: "instant" });
    await new Promise((r) => setTimeout(r, 250));
    const r2 = el.getBoundingClientRect();
    return { present: true, vh, bottom1: Math.round(r1.bottom), top1: Math.round(r1.top), top2: Math.round(r2.top) };
  });
  if (bar.present) {
    check("fixed layer stickyBar: pins to viewport bottom", Math.abs(bar.bottom1 - bar.vh) <= 3, JSON.stringify(bar));
    check("fixed layer stickyBar: stays put while page scrolls", Math.abs(bar.top2 - bar.top1) <= 2, JSON.stringify(bar));
  }
  await page.close();
}

// ---------- canvas scenarios (real app, stub server) ----------
const build = spawnSync("bun", ["./client/build.mjs"], {
  cwd: root,
  stdio: "pipe",
  env: { ...process.env, HATCH_SPACES_BUILD_DRIVER: "1" },
});
if (build.status !== 0) {
  console.error("client build failed");
  process.exit(1);
}
const dist = join(root, "client", "dist");
const summary = { id: 91, url: SOURCE_URL, pageTitle: draft.productName || "Massage Insoles", source: "shopify-json", partial: false, createdAt: "2026-11-20T08:00:00.000Z", previewImage: "", gateScore: 96 };
const PORTB = PORT + 1;
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
const png1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const serverB = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname.endsWith("/actions") && req.method === "POST") {
    let body = "";
    for await (const c of req) body += c;
    const { action } = JSON.parse(body || "{}");
    let data = null;
    if (action === "listAnalyses") data = { analyses: [summary] };
    else if (action === "getAnalysis") data = { id: 91, url: SOURCE_URL, pageTitle: summary.pageTitle, source: "shopify-json", draft };
    else if (action === "listSnapshots") data = { snapshots: [] };
    else if (action === "claimVerificationJobFromPage") data = { job: null, error: "not_paired" };
    else if (action === "listVerificationJobs") data = { jobs: [] };
    if (data === null) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data }));
    return;
  }
  if (url.pathname.includes("/blobs/")) {
    res.writeHead(200, { "content-type": "image/png" }).end(png1);
    return;
  }
  const p = url.pathname === "/" ? "/index.html" : url.pathname;
  const f = Bun.file(join(dist, p));
  if (await f.exists()) {
    res.writeHead(200, { "content-type": MIME[extname(p)] ?? "application/octet-stream" }).end(Buffer.from(await f.arrayBuffer()));
    return;
  }
  res.writeHead(200, { "content-type": "text/html" }).end(await Bun.file(join(dist, "index.html")).text());
});
await new Promise((r) => serverB.listen(PORTB, r));

async function openEditor(winW) {
  const page = await browser.newPage({ viewport: { width: winW, height: 950 } });
  await page.goto(`http://127.0.0.1:${PORTB}/`);
  await page.getByRole("button", { name: /Mở bản clone .* trong editor/ }).first().click();
  await page.waitForSelector("[data-rail-node]", { timeout: 20000 });
  await page.waitForTimeout(1100);
  return page;
}
{
  const page = await openEditor(1440);
  live.canvasDesktop = await page.evaluate(fingerprintPage, "canvas");
  await page.getByRole("button", { name: "Xem ở bề rộng Mobile" }).click();
  await page.waitForTimeout(900);
  live.canvasMobile = await page.evaluate(fingerprintPage, "canvas");
  await page.close();
}
let midContainerW = 0;
{
  const page = await openEditor(900);
  const fp = await page.evaluate(fingerprintPage, "canvas");
  live.canvasMid = fp;
  midContainerW = fp.containerW;
  await page.close();
}
// Standalone reference at the canvas-mid container width.
if (midContainerW > 0) {
  const page = await browser.newPage({ viewport: { width: midContainerW, height: 900 } });
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await settlePage(page);
  live.htmlMid = await page.evaluate(fingerprintPage, "html");
  await page.close();
}

await browser.close();
serverA.close();
serverB.close();

// ---------- capture or compare ----------
if (CAPTURE) {
  const golden = {
    version: 1,
    draft: "stepprs-draft-91",
    capturedAt: new Date().toISOString(),
    scenarios: {
      html1280: live.html1280,
      html880: live.html880,
      html390: live.html390,
      canvasDesktop: live.canvasDesktop,
      canvasMobile: live.canvasMobile,
    },
  };
  writeFileSync(GOLDEN_PATH, JSON.stringify(golden, null, 1));
  console.log(`captured golden fingerprints: ${Object.keys(golden.scenarios).map((k) => `${k}(${golden.scenarios[k].modules.length} modules)`).join(", ")}`);
  process.exit(0);
}

const golden = JSON.parse(readFileSync(GOLDEN_PATH, "utf8"));
function near(a, b, tol) {
  return Math.abs(a - b) <= tol;
}
function compareScenario(name, gold, cur) {
  if (!cur) {
    check(`freeze ${name}: scenario renders`, false, "missing");
    return;
  }
  const goldById = new Map(gold.modules.map((m) => [m.id, m]));
  const curById = new Map(cur.modules.map((m) => [m.id, m]));
  for (const g of gold.modules) {
    const c = curById.get(g.id);
    if (!c) {
      check(`freeze ${name}/${g.id}: present`, false, "module missing");
      continue;
    }
    const problems = [];
    if (c.order !== g.order) problems.push(`order ${c.order}!=${g.order}`);
    if (!near(c.wRatio, g.wRatio, 0.02)) problems.push(`wRatio ${c.wRatio}!=${g.wRatio}`);
    if (!near(c.h, g.h, Math.min(28, Math.max(6, g.h * 0.03)))) problems.push(`h ${c.h}!=${g.h}`);
    if (c.imgCount !== g.imgCount) problems.push(`imgCount ${c.imgCount}!=${g.imgCount}`);
    if (c.aspects.length === g.aspects.length && c.aspects.some((a, i) => !(g.imgMax && g.imgMax[i] < 40) && !near(a, g.aspects[i], 0.03))) problems.push("aspects drift");
    if (c.textHash !== g.textHash) problems.push(`textHash drift (len ${c.textLen} vs ${g.textLen})`);
    if (JSON.stringify(c.prices) !== JSON.stringify(g.prices)) problems.push(`prices ${JSON.stringify(c.prices)}!=${JSON.stringify(g.prices)}`);
    if (g.ucAxis !== undefined && c.ucAxis !== g.ucAxis) problems.push(`ucAxis ${c.ucAxis}!=${g.ucAxis}`);
    if (g.ucSlideRatio !== undefined && !near(c.ucSlideRatio ?? 0, g.ucSlideRatio, 0.03)) problems.push(`ucSlideRatio ${c.ucSlideRatio}!=${g.ucSlideRatio}`);
    if (g.ebTwoCol !== undefined && c.ebTwoCol !== g.ebTwoCol) problems.push(`ebTwoCol ${c.ebTwoCol}!=${g.ebTwoCol}`);
    if (g.ebCoverRatio !== undefined && !near(c.ebCoverRatio ?? 0, g.ebCoverRatio, 0.03)) problems.push(`ebCoverRatio ${c.ebCoverRatio}!=${g.ebCoverRatio}`);
    check(`freeze ${name}/${g.id}`, problems.length === 0, problems.join("; "));
  }
  for (const c of cur.modules) {
    if (!goldById.has(c.id)) check(`freeze ${name}/${c.id}: no new module`, false, "appeared since capture");
  }
}
for (const name of ["html1280", "html880", "html390", "canvasDesktop", "canvasMobile"]) {
  compareScenario(name, golden.scenarios[name], live[name]);
}

// Parity Lock at the mid width — SELF-parity per surface:
// at a ~560px box, each surface must be in the same layout
// MODE it uses at its canonical mobile width (golden
// canvasMobile / html390), never in its desktop mode. (The
// two renderers legitimately differ in mobile cards-per-view
// — export 2-up vs canvas 1-up — so the lock compares each
// surface against its own mobile truth, not against the
// other surface's ratio. The cards-per-view divergence
// itself is reported to main for a source check at Stage 3.)
{
  const gMobC = golden.scenarios.canvasMobile.modules.find((m) => m.id === "use_cases");
  const gMobH = golden.scenarios.html390.modules.find((m) => m.id === "use_cases");
  const cm = live.canvasMid?.modules.find((m) => m.id === "use_cases");
  const hm = live.htmlMid?.modules.find((m) => m.id === "use_cases");
  check(
    "parity mid: canvas use_cases in mobile mode",
    !!cm && !!gMobC && cm.ucAxis === gMobC.ucAxis && near(cm.ucSlideRatio ?? 0, gMobC.ucSlideRatio ?? 0, 0.07),
    `canvas@${midContainerW} ratio=${cm?.ucSlideRatio} axis=${cm?.ucAxis} vs canvasMobile ratio=${gMobC?.ucSlideRatio} axis=${gMobC?.ucAxis}`,
  );
  check(
    "parity mid: html use_cases in mobile mode",
    !!hm && !!gMobH && hm.ucAxis === gMobH.ucAxis && near(hm.ucSlideRatio ?? 0, gMobH.ucSlideRatio ?? 0, 0.07),
    `html@${midContainerW} ratio=${hm?.ucSlideRatio} vs html390 ratio=${gMobH?.ucSlideRatio}`,
  );
  const gEbC = golden.scenarios.canvasMobile.modules.find((m) => m.id === "ebook");
  const ce = live.canvasMid?.modules.find((m) => m.id === "ebook");
  const he = live.htmlMid?.modules.find((m) => m.id === "ebook");
  check(
    "parity mid: canvas ebook in mobile mode",
    !!ce && !!gEbC && ce.ebTwoCol === gEbC.ebTwoCol,
    `canvas@${midContainerW} twoCol=${ce?.ebTwoCol} vs canvasMobile twoCol=${gEbC?.ebTwoCol}`,
  );
  check(
    "parity mid: html ebook in mobile mode",
    !!he && he.ebTwoCol === false,
    `html@${midContainerW} twoCol=${he?.ebTwoCol}`,
  );
}

console.log(failures.length === 0 ? "\nFREEZE GATE: PASS" : `\nFREEZE GATE: FAIL (${failures.length})`);
process.exit(failures.length === 0 ? 0 : 1);
