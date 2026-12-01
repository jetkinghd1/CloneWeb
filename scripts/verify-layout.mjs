// Layout matrix gate (2026-11-29) — render-surface × width.
//
// The defect class this gate exists for: bản 87's standalone
// page (Local Preview / verification package) rendered sliced
// media — the media-policy enrichment stamped width/height
// attributes on imgs whose CSS sizes them by aspect-ratio; the
// height attribute survived as the used height, defeated the
// ratio, and object-fit:cover showed only a centre slice (eBook
// cover 165×1000 instead of 165×264, Kids card, use-case
// cards). The editor canvas (no attributes) rendered correctly,
// and every existing gate verified models or single surfaces —
// none rendered the standalone page and measured its boxes.
// This gate builds the REAL Local Preview package from the
// locked draft-87 fixture (the draft that exhibited the
// defect), serves it, and at 1482 / 880 / 390 px asserts the
// checks below. Thresholds fold in the Gemini cross-check of
// 2026-11-29 (DOM geometry as the fail-closed primary signal),
// adjusted where this page's MEASURED source constructs
// disagree — each adjustment is noted inline:
//   (a) sliced/distorted media — PRIMARY: an img with a CSS
//       aspect-ratio must display at that ratio (±3%); an img
//       without one and without object-fit:cover must display
//       at its natural ratio (±5%). SECONDARY (Gemini): for
//       object-fit:cover, crop ratio max(natAR/renAR,
//       renAR/natAR) FAILs above 2.8 (WARN 2.2–2.8), and a
//       displayed strip < 60px from a >= 300px source FAILs;
//       for fill, ratio vs natural FAILs above 1.25.
//   (b) no horizontal overflow (scrollWidth <= innerWidth + 1);
//       no element sticking out of the viewport sideways
//       outside an intentional horizontal track/scroller.
//   (c) no intrinsically clipped leaf text; no CTA / heading /
//       carousel caption occluded at its centre by an opaque
//       non-descendant element.
//   (d) no duplicated media dumped in the page tail.
//   (e) two-column collapse (>= 768px): a content-bearing
//       two-child flex row >= 640px wide FAILs when a column
//       is squashed below 32px height against a tall sibling,
//       when the children span < 55% of the container hugging
//       one side (one-sided gap > 40%), or when a column
//       carrying >= 2 content elements is squeezed < 12%.
//       (Gemini's flat 22% floor is NOT used: the measured
//       eBook construct's cover column is 165/925 = 17.8% by
//       design and the upsell thumbnail column is 96px — a
//       22% floor false-fails both on the locked fixture.)
//   (f) carousel collapse: consecutive slides stacked
//       vertically while each is < 45% of the track width, or
//       a first slide narrower than min(200px, 42% viewport).
// Measurement hygiene (Gemini): networkidle (bounded) +
// document.fonts.ready + img.decode() before boxes are read;
// hidden subtrees (display:none colour-set slides) excluded
// via checkVisibility; icons <= 32px exempt from ratio rules.
// Failures name their module via the data-csp-module stamp
// sectionWrap emits. Any FAIL exits 1; WARNs print only.
//
// NEXT HARDENING (Gemini diagnosis via main, 2026-11-30 —
// fold in the next time this gate is touched; the two failed
// main-side runs that night were RAM/cgroup OOM + the 64MB
// /dev/shm default, not gate logic): (1) launch Chromium
// with --disable-dev-shm-usage and --disable-gpu; (2) no
// full-page screenshots on PASS — on FAIL, screenshot only
// the failing module's locator (data-csp-module); (3)
// single-instance lockfile + try/finally that always closes
// browser and server (no orphan Chromium holding RAM);
// (4) page.route-abort video payloads (mp4/webm/mov) — a
// layout gate never needs the bytes — and log each phase
// unbuffered with RSS so the next failure self-diagnoses.

import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { chromium } from "playwright";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
} from "../client/src/clone-shared.ts";
import { buildLocalPreviewFiles } from "../client/src/shopify-export.ts";

const root = join(import.meta.dir, "..");
const draft = JSON.parse(
  readFileSync(join(root, "tests", "fixtures", "stepprs-draft-87.json"), "utf8"),
);
const SOURCE_URL = "https://stepprs.com/products/massage";
// Randomised per run: a crashed earlier run's server must
// never block the next run with EADDRINUSE.
const PORT = 4400 + (process.pid % 500);
const BASE = `http://127.0.0.1:${PORT}`;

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

const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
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
check("package builds from draft-87 fixture", true, `${built.fileCount} media files, ${built.skipped.length} skipped`);

const byPath = new Map(built.files.map((f) => [f.path, f.data]));
const TYPES = { ".html": "text/html", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".mp4": "video/mp4", ".txt": "text/plain" };
const server = createServer((req, res) => {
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
await new Promise((r) => server.listen(PORT, r));

const WIDTHS = [1482, 880, 390];
const browser = await chromium.launch();
// NEXT HARDENING item (3) applied (G3, 2026-12-01): the whole
// measurement body runs under try/finally so the browser and
// server close on EVERY exit path — no orphan Chromium.
try {
for (const width of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.goto(`${BASE}/index.html`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  // Walk the page so lazy media loads, exactly as a reader (or
  // the verification probe) would bring every frame into view;
  // then bring any still-unloaded rendered img into view once
  // directly — an img that loads only when looked at is fine,
  // an img that never loads is a defect.
  // NOTE on speed: the exported page ships scroll-behavior:
  // smooth (SMOOTH_SCROLL_STYLE), so every scroll in this gate
  // must demand behavior:"instant" — the first upgraded run
  // spent ~20 minutes animating scrollIntoView calls.
  await page.evaluate(async () => {
    const H = document.documentElement.scrollHeight;
    for (let y = 0; y < H; y += 400) {
      window.scrollTo({ top: y, behavior: "instant" });
      await new Promise((r) => setTimeout(r, 120));
    }
    window.scrollTo({ top: 0, behavior: "instant" });
    await new Promise((r) => setTimeout(r, 300));
  });
  await page.waitForTimeout(600);
  await page.evaluate(async () => {
    for (const img of document.querySelectorAll("img")) {
      if (img.naturalWidth || !img.checkVisibility()) continue;
      img.scrollIntoView({ block: "center", behavior: "instant" });
      await new Promise((r) => setTimeout(r, 300));
    }
    window.scrollTo({ top: 0, behavior: "instant" });
    // Settle fonts + decode before any box is read (decode is
    // raced against a timeout so one stubborn file cannot
    // hang the gate).
    try { await document.fonts.ready; } catch {}
    const dec = (i) =>
      Promise.race([
        i.decode ? i.decode().catch(() => {}) : Promise.resolve(),
        new Promise((r) => setTimeout(r, 3000)),
      ]);
    await Promise.all([...document.querySelectorAll("img")].map(dec));
  });
  await page.waitForTimeout(600);
  const m = await page.evaluate(() => {
    const out = {
      sliced: [], distorted: [], cropFail: [], cropWarn: [], unloaded: [],
      clipped: [], stickingOut: [], occluded: [], colCollapse: [],
      carouselCollapse: [], tailDupes: [],
      scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth,
    };
    const mod = (el) => el.closest("[data-csp-module]")?.getAttribute("data-csp-module") ?? "page";
    const parseRatio = (s) => {
      if (!s || s === "auto") return null;
      const mm = /^([\d.]+)\s*\/\s*([\d.]+)$/.exec(s.trim());
      if (mm) return parseFloat(mm[1]) / parseFloat(mm[2]);
      const n = parseFloat(s);
      return Number.isFinite(n) ? n : null;
    };
    const inScroller = (el) => {
      for (let a = el.parentElement; a; a = a.parentElement) {
        if (a.hasAttribute("data-uc-track") || a.hasAttribute("data-gallery-track") || a.hasAttribute("data-tm-strip")) return true;
        const ox = getComputedStyle(a).overflowX;
        if (ox === "hidden" || ox === "auto" || ox === "scroll" || ox === "clip") return true;
      }
      return false;
    };
    const imgs = [...document.querySelectorAll("img")];
    const H = document.documentElement.scrollHeight;
    const seenAbove = new Map();
    const tailCount = new Map();
    for (const img of imgs) {
      if (!img.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const r = img.getBoundingClientRect();
      const top = r.top + window.scrollY;
      const key = (img.getAttribute("src") || "").split("?")[0];
      if (top >= H * 0.7) tailCount.set(key, (tailCount.get(key) ?? 0) + 1);
      else seenAbove.set(key, (seenAbove.get(key) ?? 0) + 1);
      if (r.width < 8 || r.height < 8) continue;
      if (!img.naturalWidth) {
        out.unloaded.push(`${mod(img)}:${key.slice(-28)}`);
        continue;
      }
      if (r.width <= 32 && r.height <= 32) continue; // icons exempt
      const cs = getComputedStyle(img);
      const cssRatio = parseRatio(cs.aspectRatio);
      const disp = r.width / r.height;
      const nat = img.naturalWidth / img.naturalHeight;
      const tag = `${mod(img)}:${key.slice(-24)}`;
      if (cssRatio && Math.abs(disp - cssRatio) / cssRatio > 0.03)
        out.sliced.push(`${tag} disp=${disp.toFixed(2)} css=${cssRatio.toFixed(2)} box=${Math.round(r.width)}x${Math.round(r.height)}`);
      if (cs.objectFit === "cover") {
        const crop = Math.max(nat / disp, disp / nat);
        // Thin-strip: thin in ONE axis, long in the other.
        // (Gemini's raw "< 60px from a >= 300px source" also
        // fires on legitimate 44x44 square avatars rendered
        // from square 500x500 sources at crop ratio 1.0 —
        // measured on this fixture — so the strip must be a
        // strip: one axis < 60 while the other stays >= 60.)
        if ((r.width < 60 && r.height >= 60 && img.naturalWidth >= 300) || (r.height < 60 && r.width >= 60 && img.naturalHeight >= 300))
          out.cropFail.push(`${tag} thin strip ${Math.round(r.width)}x${Math.round(r.height)} from ${img.naturalWidth}x${img.naturalHeight}`);
        else if (crop > 2.8) out.cropFail.push(`${tag} crop=${crop.toFixed(2)}`);
        else if (crop > 2.2) out.cropWarn.push(`${tag} crop=${crop.toFixed(2)}`);
      } else if (cs.objectFit === "fill" || cs.objectFit === "none") {
        const ratio = Math.max(nat / disp, disp / nat);
        if (ratio > 1.25) out.distorted.push(`${tag} fit=${cs.objectFit} ratio=${ratio.toFixed(2)}`);
      } else if (!cssRatio) {
        if (Math.abs(disp - nat) / nat > 0.05)
          out.distorted.push(`${tag} disp=${disp.toFixed(2)} nat=${nat.toFixed(2)}`);
      }
      // Sideways escape from the viewport (outside scrollers).
      if (!inScroller(img) && (r.right > window.innerWidth + 1 || r.left < -1))
        out.stickingOut.push(`${tag} left=${Math.round(r.left)} right=${Math.round(r.right)}`);
    }
    for (const [key, n] of tailCount) {
      if (n >= 3 || (n >= 2 && seenAbove.has(key))) out.tailDupes.push(`${key.slice(-28)} x${n}`);
    }
    // Intrinsically clipped leaf text.
    for (const el of document.querySelectorAll("body *")) {
      if (el.children.length > 0) continue;
      const text = (el.textContent || "").trim();
      if (!text) continue;
      if (el.closest("[data-tm-strip],[data-marquee],.csp-marquee")) continue;
      if (!el.checkVisibility || !el.checkVisibility()) continue;
      if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 3) {
        const cs = getComputedStyle(el);
        if ((cs.overflowX === "hidden" || cs.overflowX === "clip") && cs.textOverflow !== "ellipsis")
          out.clipped.push(`${mod(el)}:${el.tagName}:${text.slice(0, 24)}`);
      }
    }
    // Two-column collapse (desktop widths only).
    if (window.innerWidth >= 768) {
      for (const row of document.querySelectorAll("body *")) {
        if (row.children.length !== 2) continue;
        const cs = getComputedStyle(row);
        if (cs.display !== "flex" || cs.flexDirection !== "row") continue;
        if (row.clientWidth < 640) continue;
        const kids = [...row.children].filter((k) => k.checkVisibility && k.checkVisibility());
        if (kids.length !== 2) continue;
        const [a, b] = kids.map((k) => k.getBoundingClientRect());
        const W = row.clientWidth;
        const contentCount = (el) => el.querySelectorAll("img,video,h1,h2,h3,h4,p,li,button,a").length;
        const tall = Math.max(a.height, b.height);
        const flat = Math.min(a.height, b.height);
        if (flat < 32 && tall > 120)
          out.colCollapse.push(`${mod(row)} flat column ${Math.round(flat)}px vs ${Math.round(tall)}px`);
        const span = a.width + b.width;
        const gapL = Math.min(a.left, b.left) - row.getBoundingClientRect().left;
        const gapR = row.getBoundingClientRect().right - Math.max(a.right, b.right);
        if (span < 0.55 * W && (gapL > 0.4 * W || gapR > 0.4 * W))
          out.colCollapse.push(`${mod(row)} asymmetric span=${Math.round(span)}/${W}`);
        const small = a.width < b.width ? { r: a, el: kids[0] } : { r: b, el: kids[1] };
        if (small.r.width < 0.12 * W && contentCount(small.el) >= 2)
          out.colCollapse.push(`${mod(row)} column squeezed ${Math.round(small.r.width)}/${W} with content`);
      }
    }
    // UGC carousel control PLACEMENT (2026-12-01, recurring
    // defect): the prev/next arrows belong to the carousel
    // FRAME — centres ~22px from the stage's left/right
    // edges, vertically centred — never anchored to a card
    // (a desktop rule once pulled the next arrow to the
    // first card's right edge, and every behaviour-only gate
    // passed it). Play buttons must sit at their own card's
    // centre. A missing stage is itself a violation: this
    // fixture carries a 4-item UGC carousel.
    out.ugcPlacement = [];
    const ugcStage = document.querySelector(".cspugc-stage");
    if (!ugcStage) {
      out.ugcPlacement.push("ugc stage not rendered");
    } else {
      const sr = ugcStage.getBoundingClientRect();
      const ctr = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      const stageCy = sr.top + sr.height / 2;
      const prevA = ugcStage.querySelector("[data-ugc-prev]");
      const nextA = ugcStage.querySelector("[data-ugc-next]");
      if (prevA) {
        const c = ctr(prevA.getBoundingClientRect());
        if (Math.abs(c.x - (sr.left + 22)) > 8)
          out.ugcPlacement.push(`prev arrow centre ${Math.round(c.x - sr.left)}px from stage left (want ~22)`);
        if (Math.abs(c.y - stageCy) > 8)
          out.ugcPlacement.push(`prev arrow off vertical centre by ${Math.round(c.y - stageCy)}px`);
      }
      if (nextA) {
        const c = ctr(nextA.getBoundingClientRect());
        if (Math.abs(c.x - (sr.right - 22)) > 8)
          out.ugcPlacement.push(`next arrow centre ${Math.round(sr.right - c.x)}px from stage right (want ~22)`);
        if (Math.abs(c.y - stageCy) > 8)
          out.ugcPlacement.push(`next arrow off vertical centre by ${Math.round(c.y - stageCy)}px`);
      }
      for (const b of ugcStage.querySelectorAll("[data-ugc-play]")) {
        const f = b.closest("[data-ugc-frame]");
        if (!f) continue;
        const bc = ctr(b.getBoundingClientRect());
        const fc = ctr(f.getBoundingClientRect());
        if (Math.abs(bc.x - fc.x) > 5 || Math.abs(bc.y - fc.y) > 5)
          out.ugcPlacement.push(`play button off card centre by ${Math.round(bc.x - fc.x)},${Math.round(bc.y - fc.y)}px`);
      }
    }
    // eBook media frame (2026-12-01, draft 110 Stage 3): the
    // media column must HUG its image — a column stretched
    // to the text column's height leaves the cover floating
    // in a void frame (595px row vs the square 385×385
    // cover). The displayed cover ratio must also stay at
    // the image's natural ratio.
    out.ebookFrame = [];
    const ebCover = document.querySelector(".cspebook-cover");
    if (ebCover) {
      const ebImg = ebCover.querySelector("img");
      if (ebImg && ebImg.naturalWidth > 0) {
        const cr = ebCover.getBoundingClientRect();
        const ir = ebImg.getBoundingClientRect();
        if (cr.height > ir.height + 26)
          out.ebookFrame.push(`ebook media column ${Math.round(cr.height)}px tall vs image ${Math.round(ir.height)}px — frame stretched, image floats`);
        const disp = ir.width / Math.max(1, ir.height);
        const nat = ebImg.naturalWidth / ebImg.naturalHeight;
        if (Math.abs(disp - nat) / nat > 0.05)
          out.ebookFrame.push(`ebook cover displayed ratio ${disp.toFixed(2)} vs natural ${nat.toFixed(2)}`);
      }
    }
    // Carousel collapse.
    for (const track of document.querySelectorAll("[data-uc-track],[data-gallery-track]")) {
      const slides = [...track.children].filter((s) => s.checkVisibility && s.checkVisibility());
      if (slides.length < 2) continue;
      const s0 = slides[0].getBoundingClientRect();
      const s1 = slides[1].getBoundingClientRect();
      const viewW = track.parentElement?.clientWidth ?? window.innerWidth;
      if (s1.top >= s0.bottom - 4 && s0.width < 0.45 * viewW)
        out.carouselCollapse.push(`${mod(track)} slides stacked, slide w=${Math.round(s0.width)}`);
      if (s0.width < Math.min(200, 0.42 * window.innerWidth))
        out.carouselCollapse.push(`${mod(track)} first slide too narrow ${Math.round(s0.width)}px`);
    }
    return out;
  });
  // Occlusion: centre-point hit test on CTAs, headings,
  // carousel captions — done in a second pass because it
  // scrolls elements into view.
  const occ = await page.evaluate(() => {
    const bad = [];
    const targets = [...document.querySelectorAll("[data-atc-button],h1,h2,.cspuc-card p")].filter(
      (el) => el.checkVisibility && el.checkVisibility(),
    );
    for (const el of targets.slice(0, 40)) {
      el.scrollIntoView({ block: "center", behavior: "instant" });
      const r = el.getBoundingClientRect();
      if (r.width < 10 || r.height < 6) continue;
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) continue;
      const hit = document.elementsFromPoint(x, y)[0];
      if (!hit || hit === el || el.contains(hit) || hit.contains(el)) continue;
      const cs = getComputedStyle(hit);
      const opaque =
        hit.tagName === "IMG" || hit.tagName === "VIDEO" || hit.tagName === "CANVAS" ||
        (cs.backgroundColor && !/rgba?\([^)]*,\s*0\s*\)/.test(cs.backgroundColor) && cs.backgroundColor !== "transparent");
      if (opaque) bad.push(`${el.tagName}:${(el.textContent || "").trim().slice(0, 24)} covered by ${hit.tagName}.${(hit.className || "").toString().slice(0, 20)}`);
    }
    window.scrollTo({ top: 0, behavior: "instant" });
    return bad;
  });
  check(`[${width}px] no sliced media (CSS aspect-ratio honoured)`, m.sliced.length === 0, m.sliced.slice(0, 3).join(" | "));
  check(`[${width}px] no distorted / over-cropped media`, m.distorted.length === 0 && m.cropFail.length === 0, [...m.distorted, ...m.cropFail].slice(0, 3).join(" | "));
  if (m.cropWarn.length) console.log(`WARN  [${width}px] heavy cover crops (2.2–2.8): ${m.cropWarn.slice(0, 3).join(" | ")}`);
  check(`[${width}px] every rendered image loaded`, m.unloaded.length === 0, m.unloaded.slice(0, 3).join(" | "));
  check(`[${width}px] no horizontal overflow`, m.scrollW <= m.innerW + 1, `scrollW=${m.scrollW} inner=${m.innerW}`);
  check(`[${width}px] nothing sticks out of the viewport`, m.stickingOut.length === 0, m.stickingOut.slice(0, 3).join(" | "));
  check(`[${width}px] no clipped leaf text`, m.clipped.length === 0, m.clipped.slice(0, 3).join(" | "));
  check(`[${width}px] no occluded CTA/heading/caption`, occ.length === 0, occ.slice(0, 3).join(" | "));
  check(`[${width}px] no two-column collapse`, m.colCollapse.length === 0, m.colCollapse.slice(0, 3).join(" | "));
  check(`[${width}px] no carousel collapse`, m.carouselCollapse.length === 0, m.carouselCollapse.slice(0, 3).join(" | "));
  check(`[${width}px] UGC arrows hug the carousel frame, play centred per card`, (m.ugcPlacement ?? []).length === 0, (m.ugcPlacement ?? []).slice(0, 3).join(" | "));
  check(`[${width}px] eBook media frame hugs its image (no stretched void frame)`, (m.ebookFrame ?? []).length === 0, (m.ebookFrame ?? []).slice(0, 3).join(" | "));
  check(`[${width}px] no duplicated media in page tail`, m.tailDupes.length === 0, m.tailDupes.slice(0, 3).join(" | "));
  await page.close();
}
} finally {
  await browser.close().catch(() => {});
  server.close();
}

if (failures.length > 0) {
  console.log(`LAYOUT GATE: FAIL (${failures.length} checks)`);
  process.exit(1);
}
console.log("LAYOUT GATE: PASS");
