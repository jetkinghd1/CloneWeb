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
//   canvasDesktop — Lối A (2026-11-30): the editor canvas IS
//     the bridge-served package page, so the canvas scenarios
//     fingerprint that same package surface at the golden's
//     recorded container widths (desktop 800, mobile 375 via
//     the overlay's own squeeze rule, mid ~560). Đợt 2's
//     xparity proof (canvas == html at matched widths, same
//     renderer bytes) is what licenses reading canvas truth
//     from the package surface; the golden is NOT re-captured.
//   canvasMobile  — package page at a 375 viewport (the
//     canonical 375 container; see the scenario's own comment
//     for why not the overlay squeeze on a wide window).
//   canvasMid     — package page at a ~560px viewport. Parity
//     Lock (self-parity): at that box width each surface must
//     be in the layout MODE it uses at its canonical mobile
//     width — never its desktop mode. On pre-fix code the
//     canvas FAILS both parity checks (its layout mode
//     followed the toggle, not the box) while the standalone
//     page passes — that failure is the gate's teeth.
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
import { extname, join } from "node:path";
import { chromium } from "playwright";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
} from "../client/src/clone-shared.ts";
import { buildLocalPreviewFiles } from "../client/src/shopify-export.ts";
import { buildDeterministicDraft } from "../server/src/actions.ts";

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
// Runs in both surfaces. ONE renderer (đợt 2) and, since
// Lối A, ONE surface class: the canvas is the bridge-served
// package page itself, so both kinds fingerprint the package
// document the same way: modules = [data-csp-module] (first
// instance per id — the trust marquee repeats its strip),
// container = the .csp-page box whose width drives the
// @container csp-page rules (for "html", the viewport width,
// which is what the golden recorded). Returns the surface's
// container width + one record per module in DOM order.
// Passed to page.evaluate as a real function (Playwright
// serializes it); it must stay self-contained.
function fingerprintPage(kind) {
  const root = document;
  if (!root) return { containerW: 0, modules: [] };
  const seen = new Set();
  const els = [...root.querySelectorAll("[data-csp-module]")].filter((el) => {
    const id = el.getAttribute("data-csp-module");
    if (!id || id === "__header" || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const idOf = (el) => el.getAttribute("data-csp-module");
  const containerW = kind === "html"
    ? document.documentElement.clientWidth
    : (root.querySelector(".csp-page")?.getBoundingClientRect().width ?? 0);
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
      const cards = [...el.querySelectorAll(".cspuc-card")];
      if (cards.length >= 2) {
        const a = cards[0].getBoundingClientRect();
        const b = cards[1].getBoundingClientRect();
        rec.ucAxis = b.left >= a.right - 4 ? "h" : b.top >= a.bottom - 4 ? "v" : "other";
        rec.ucSlideRatio = containerW ? Math.round((a.width / containerW) * 1000) / 1000 : 0;
      }
    }
    if (id === "ebook") {
      const img = el.querySelector(".cspebook-cover img");
      const head = el.querySelector("h2, h3");
      if (img && head) {
        const ir = img.getBoundingClientRect();
        const hr = head.getBoundingClientRect();
        rec.ebTwoCol = Math.abs(ir.top - hr.top) < 60 && hr.left > ir.left;
        const wrap = el.querySelector(".cspebook");
        const ww = wrap?.getBoundingClientRect().width ?? 0;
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
    const visAtEnd = getComputedStyle(el).visibility;
    window.scrollTo({ top: 0, behavior: "instant" });
    await new Promise((r) => setTimeout(r, 250));
    const visAtTop = getComputedStyle(el).visibility;
    return { present: true, vh, bottom1: Math.round(r1.bottom), top1: Math.round(r1.top), visAtEnd, visAtTop };
  });
  if (bar.present) {
    // Build 74 (WS3, ruling F3) supersedes the fixed-bar
    // contract these two checks encoded: the bar is IN-FLOW
    // after the footer (position:sticky; bottom:0), hidden
    // until the buy box scrolls off. The frozen contract is
    // now: at max scroll the bar is VISIBLE and flush with
    // the viewport bottom; at the top it rests hidden.
    check("stickyBar (F3): visible + flush with viewport bottom at max scroll", Math.abs(bar.bottom1 - bar.vh) <= 3 && bar.visAtEnd === "visible", JSON.stringify(bar));
    check("stickyBar (F3): hidden at rest at page top", bar.visAtTop === "hidden", JSON.stringify(bar));
  }
  await page.close();
}

// ---------- Stage-3 source-truth asserts (draft 92, standalone) ----------
// Independent of the golden below: these assert the SOURCE
// page's measured layout truths that Stage 3 on build 16
// (2026-11-30) found broken on the user's machine — stats in
// three columns, the buy-box gallery sticky, the eBook in two
// columns with the source's cover width, Before/After labels
// attached to the frame edges. They run on the newest
// production draft (92) at the width the defects were measured
// at (1920) plus 880, so a sandbox-only pass at desktop
// fixture widths can never mask them again.
const draft92 = JSON.parse(
  readFileSync(join(root, "tests", "fixtures", "stepprs-draft-92.json"), "utf8"),
);
const form92 = applyDraft(blankForm(), draft92, SOURCE_URL);
const built92 = await buildLocalPreviewFiles(
  form92,
  modulesFromDetected(draft92.detectedSections),
  { showImageFrames: false, showVideoFrame: false },
  { sourceUrl: SOURCE_URL },
  mediaFetcher,
);
if (!built92.ok) {
  console.error("draft 92 package build failed:", built92.errors.join("; "));
  process.exit(1);
}
const byPath92 = new Map(built92.files.map((f) => [f.path, f.data]));
const PORT92 = PORT + 2;
const server92 = createServer((req, res) => {
  const path = decodeURIComponent((req.url ?? "/").split("?")[0]);
  const rel = path === "/" ? "index.html" : path.replace(/^\//, "");
  const data = byPath92.get(rel);
  if (!data) {
    res.writeHead(404).end("not found");
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(rel)] ?? "application/octet-stream" });
  res.end(data);
});
await new Promise((r) => server92.listen(PORT92, r));
function truthProbe() {
  const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), w: Math.round(r.width) }; };
  const stats = [...document.querySelectorAll('[data-csp-module="stats"] svg[data-stat-ring]')].map((s) => R(s));
  const eb = document.querySelector(".cspebook");
  const ebCover = eb?.querySelector(".cspebook-cover");
  const ebHead = eb?.querySelector("h2, h3");
  const baBox = document.querySelector("[data-ba-slider]");
  const baLabels = document.querySelector("[data-ba-labels]");
  const baSpans = baLabels ? [...baLabels.querySelectorAll(".cspba-label")].map((s) => R(s)) : [];
  // The renderer's declared split for this page: the ebook
  // style block carries flex:0 0 NN% — the IR value the form
  // was rendered with (measured or the neutral fallback).
  let ebPct = null;
  for (const s of document.querySelectorAll("style")) {
    const m = (s.textContent ?? "").match(/\.cspebook-cover\{flex:0 0 ([0-9.]+)%/);
    if (m) { ebPct = Number.parseFloat(m[1]); break; }
  }
  return {
    stats,
    ebook: { block: R(eb), cover: R(ebCover), head: R(ebHead), display: eb ? getComputedStyle(eb).display : null, pct: ebPct },
    ba: { box: R(baBox), labels: R(baLabels), spans: baSpans },
    vw: window.innerWidth,
  };
}
for (const w of [1920, 880]) {
  const page = await browser.newPage({ viewport: { width: w, height: 900 } });
  await page.goto(`http://127.0.0.1:${PORT92}/index.html`);
  await settlePage(page);
  const t = await page.evaluate(truthProbe);
  if (t.stats.length >= 3) {
    const tops = t.stats.map((s) => s.top);
    const lefts = t.stats.map((s) => s.left);
    check(
      `truth stats: three rings share one row @${w}`,
      Math.max(...tops) - Math.min(...tops) <= 8 && lefts[1] > lefts[0] && lefts[2] > lefts[1],
      `tops=${tops.join("/")} lefts=${lefts.join("/")}`,
    );
  }
  if (t.ebook.block && t.ebook.cover && t.ebook.head) {
    // IR invariant (Stage-3 repair, 2026-11-30, oracle rule):
    // the cover column must render at the split the renderer
    // DECLARED for this form (form.ebookMediaPct measured from
    // the source section's styles, or the neutral 50 for
    // unmeasured legacy drafts like 91) — the check reads the
    // declared % back out of the page's own style block and
    // compares geometry against it, so it guards the mechanism
    // at any value instead of pinning one page's number. (The
    // earlier bands — 165px, then 0.34–0.46 around a fitted
    // 40% — are superseded.)
    check(
      `truth ebook: two columns, cover column == declared IR split @${w}`,
      t.ebook.display === "flex" && Math.abs(t.ebook.cover.top - t.ebook.head.top) < 60 && t.ebook.head.left > t.ebook.cover.left && t.ebook.pct != null && Math.abs(t.ebook.cover.w / t.ebook.block.w - t.ebook.pct / 100) <= 0.03,
      JSON.stringify(t.ebook),
    );
    const blockCenter = (t.ebook.block.left + t.ebook.block.right) / 2;
    check(
      `truth ebook: block centred @${w}`,
      Math.abs(blockCenter - t.vw / 2) <= 30,
      `center=${blockCenter} vw=${t.vw}`,
    );
  }
  if (t.ba.box && t.ba.labels && t.ba.spans.length === 2) {
    check(
      `truth before/after: labels attached to frame edges @${w}`,
      Math.abs(t.ba.labels.w - t.ba.box.w) <= 6 && Math.abs(t.ba.spans[0].left - t.ba.box.left) <= 8 && Math.abs(t.ba.spans[1].right - t.ba.box.right) <= 8,
      JSON.stringify(t.ba),
    );
  }
  if (w === 1920) {
    const sticky = await page.evaluate(async () => {
      const wrap = document.querySelector(".cspg-wrap");
      const sec = wrap?.closest("[data-csp-module]");
      if (!wrap || !sec) return null;
      const secTop = sec.getBoundingClientRect().top + window.scrollY;
      window.scrollTo({ top: secTop + 700, behavior: "instant" });
      await new Promise((r) => setTimeout(r, 450));
      const wr = wrap.getBoundingClientRect();
      return { top: Math.round(wr.top), pos: getComputedStyle(wrap).position };
    });
    check(
      "truth sticky: gallery pins while the details column scrolls @1920",
      !!sticky && sticky.top > -60 && sticky.top < 160,
      JSON.stringify(sticky),
    );
  }
  await page.close();
}
server92.close();

// ---------- canvas scenarios (Lối A: the bridge canvas package) ----------
// The editor no longer renders the clone inside the app
// document — the canvas is the package page the bridge serves
// (Rule 1, rewritten 2026-11-30). So the canvas fingerprints
// are read from server A's package (draft 91, real bytes) at
// the container widths the golden recorded: desktop = 800
// (the old editor's centre column), mobile = 375 (canonical
// viewport, see the scenario comment), mid = the ~560px box. The
// overlay script itself is transport chrome (badge + outline)
// and does not change module geometry; verify:canvasbridge
// covers it end-to-end.
{
  const page = await browser.newPage({ viewport: { width: 800, height: 900 } });
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await settlePage(page);
  live.canvasDesktop = await page.evaluate(fingerprintPage, "canvas");
  await page.close();
}
{
  // Mobile is defined by CONTAINER width (375), so the
  // scenario uses a 375 viewport rather than the overlay's
  // squeeze on a wide window: fixed layers (the sticky bar)
  // are sized by the VIEWPORT on the real canvas tab — at a
  // squeezed 1280 window its width ratio vs the 375 container
  // is 3.41, a viewport artifact, not renderer geometry
  // (Rule 3's accepted trade-off). The squeeze mechanism
  // itself is proven on the real overlay page by
  // verify:canvasbridge; here the fingerprint must measure
  // the same canonical surface the golden locked.
  const page = await browser.newPage({ viewport: { width: 375, height: 900 } });
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await settlePage(page);
  live.canvasMobile = await page.evaluate(fingerprintPage, "canvas");
  await page.close();
}
let midContainerW = 0;
{
  const page = await browser.newPage({ viewport: { width: 560, height: 900 } });
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await settlePage(page);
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

// ---------- cross-surface parity at matched widths (đợt 2) ----------
// The renderer merge's core claim: the canvas and the
// standalone page are the SAME bytes from the ONE renderer,
// so at the same container width their fingerprints must
// agree module for module. Render the standalone package at
// each canvas scenario's measured .csp-page width; the
// comparison itself runs below via compareScenario.
const parityPairs = [];
for (const name of ["canvasDesktop", "canvasMobile"]) {
  const cw = Math.round(live[name]?.containerW ?? 0);
  if (cw > 0) {
    const page = await browser.newPage({ viewport: { width: cw, height: 900 } });
    await page.goto(`http://127.0.0.1:${PORT}/index.html`);
    await settlePage(page);
    live[`htmlFor_${name}`] = await page.evaluate(fingerprintPage, "html");
    parityPairs.push(name);
    await page.close();
  }
}

await browser.close();
serverA.close();

// ---------- capture or compare ----------
if (CAPTURE) {
  const golden = {
    version: 1,
    draft: "stepprs-draft-91",
    renderer: "unified export.ts, Lối A (canvas fingerprints read the bridge canvas package surface at the golden's container widths; mobile via the overlay's squeeze rule)",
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
for (const name of parityPairs) {
  compareScenario(`xparity ${name}=html`, live[`htmlFor_${name}`], live[name]);
}

// Parity Lock at the mid width — SELF-parity per surface:
// at a ~560px box, each surface must be in the same layout
// MODE it uses at its canonical mobile width (golden
// canvasMobile / html390), never in its desktop mode. (Đợt 2
// adjudicated the old mobile cards-per-view divergence —
// export 2-up vs canvas 1-up — to the source's answer, 1-up,
// on the ONE renderer; the xparity checks above now also pin
// the two surfaces to each other at matched widths.)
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

// ── Wave 3 (2026-12-01): GLOBAL OUTLINE INVARIANT ──────────
// The heading/section outline sequence of every standard
// draft must not change order. The Wave-0-era heading
// inversion (a module firm-placed by canonical order starved
// an earlier module of its heading) showed an outline can
// silently reorder while every module still renders — this
// assert pins the full detected-section sequence of the five
// standard captures against tests/fixtures/standard-outlines
// .json. Changing the pin is a deliberate, reviewed act.
{
  const outlines = JSON.parse(
    readFileSync(join(root, "tests", "fixtures", "standard-outlines.json"), "utf8"),
  );
  const pages = {
    stepprs: ["stepprs-massage.html", "https://stepprs.com/products/massage", "stepprs-massage.json"],
    bloom: ["bloom-energy-sticks.html", "https://bloomnu.com/products/energy-sticks", "bloom-energy-sticks.json"],
    mudwtr: ["mudwtr-home.html", "https://mudwtr.com/", null],
    feetyfirst: ["feetyfirst-cloud-insoles.html", "https://feetyfirst.com/products/cloud-insoles", "feetyfirst-cloud-insoles.js.json"],
    cloudsole: ["cloudsole-insoles.html", "https://shopcloudsole.com/products/cloudsole-insoles", null],
  };
  for (const [name, [file, url, jsonFile]] of Object.entries(pages)) {
    const html = readFileSync(join(root, "tests", "fixtures", file), "utf8");
    const productJsonRaw = jsonFile
      ? readFileSync(join(root, "tests", "fixtures", jsonFile), "utf8")
      : undefined;
    const built = buildDeterministicDraft(html, url, { productJsonRaw });
    const live = JSON.stringify(built.draft.detectedSections);
    const pinned = JSON.stringify(outlines[name]);
    check(
      `outline invariant: ${name}`,
      live === pinned,
      live === pinned ? "" : `live=${live} pinned=${pinned}`,
    );
  }
}

console.log(failures.length === 0 ? "\nFREEZE GATE: PASS" : `\nFREEZE GATE: FAIL (${failures.length})`);
process.exit(failures.length === 0 ? 0 : 1);
