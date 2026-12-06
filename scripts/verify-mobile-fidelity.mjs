// verify:mobile-fidelity — Build 58 (D1, Gemini mobile
// ruling 2026-12-06 + user override merging all mobile work
// into Build 58). A DEDICATED mobile gate: the role-box
// witness measures at rest (scrollY=0, lazy media undecoded)
// and is blind to opacity-0.01 sections, sticky lifecycle
// and scroll-dependent formation collapse — the whole C1–C7
// class shipped green on desktop while the 380px rendering
// was broken. This gate renders each benchmark package at
// 380×768 (deliberately 10px under the 390px bake width),
// scrolls it step by step to the bottom and back, and
// asserts, per page:
//   PAINT   — every section paints >=80% of its leaves
//             (production measureEffectivePaint, sampled at
//             rest AND after the scroll pass; archetype
//             modules are stamped as paint roots so the ONE
//             production measure covers them too); no
//             content-bearing white run > 575px while
//             scrolling (0.75 x viewport height).
//   TEXT    — no text leaf squeezed under 45px wide; no
//             spaceless heading word (<14 chars) split
//             across lines; comparison rows carrying a
//             check/cross cell have a painted label cell
//             >= 50px wide with text.
//   CONTAIN — document scrollWidth <= 388 at every sampled
//             step; no text leaf clipped outside [-1, 381]
//             at rest; the Before/After divider never
//             extends > 4px below its media frame.
// Three sabotages (squeezed text, opacity-0.01 section,
// sticky text pushed off-canvas) must each ADD violations
// of their own category over the unmutated baseline — an
// assertion that cannot go red is not a gate.
// Gate 4 Condition 4 (ruling Q3): all four pages PASS here.
import { Database } from "bun:sqlite";
import { chromium } from "playwright";
import { vaultArgsFromManifest } from "../client/src/vault-contract.ts";
import { parseVaultPayload, draftFromVaultPayload, deriveBuyBoxSlide, deriveFooterNewsPads } from "../server/src/actions.ts";
import { blankForm, applyDraft, modulesFromDetected } from "../client/src/clone-shared.ts";
import { buildLocalPreviewFiles } from "../client/src/shopify-export.ts";
import { bakePreservedSections } from "../server/src/baking.ts";
import { measureEffectivePaint } from "../client/src/effective-paint.ts";

const db = new Database("app.db", { readonly: true });
const manifestOf = (pat) =>
  JSON.parse(db.query("SELECT manifest_json FROM source_manifests WHERE url LIKE ?").get(pat).manifest_json);

async function buildPackage(pat, url) {
  const man = manifestOf(pat);
  const conv = vaultArgsFromManifest(man);
  if ("violation" in conv) throw new Error("vault conversion refused for " + url);
  const payload = parseVaultPayload(JSON.stringify(conv.args));
  if (!payload) throw new Error("payload parse failed for " + url);
  const { draft } = draftFromVaultPayload(payload, url);
  if (!draft.buyBoxSlide) {
    try { draft.buyBoxSlide = deriveBuyBoxSlide(payload.elementGeometryMap ?? []); } catch { draft.buyBoxSlide = null; }
  }
  if (draft.footerSplitSections && !draft.footerNewsPads) {
    try { draft.footerNewsPads = deriveFooterNewsPads(payload.elementGeometryMap ?? [], draft.footerNewsletter ?? ""); } catch { draft.footerNewsPads = null; }
  }
  // Production applies the dual-viewport bake inside
  // buildDraftFromVault; the gate measures what ships.
  const baked = await bakePreservedSections({
    renderedHtml: payload.renderedHtml,
    cssBundle: payload.cssBundle,
    sections: (draft.preservedSections ?? []).map((p) => ({ id: p.id, sourceSectionId: p.sourceSectionId, html: p.html })),
    geometryMap: payload.elementGeometryMap ?? [],
  });
  const byId = new Map(baked.map((b) => [b.sectionId, b]));
  for (const p of draft.preservedSections ?? []) {
    const b = byId.get(p.id);
    if (!b) continue;
    p.bakedCss = b.bakedCss;
    p.bakeHits = b.bakeHits;
    p.neutralizedCount = b.neutralizedCount;
  }
  const form = applyDraft(blankForm(), draft, url);
  const modules = modulesFromDetected(draft.detectedSections);
  const fetcher = async (u) => {
    const r = await fetch(u);
    if (!r.ok) throw new Error("http " + r.status);
    return new Uint8Array(await r.arrayBuffer());
  };
  const built = await buildLocalPreviewFiles(form, modules, { showImageFrames: true, showVideoFrame: true }, { sourceUrl: url }, fetcher);
  if (!built.ok) throw new Error("package build failed: " + (built.errors ?? []).join("; ").slice(0, 200));
  return built.files;
}

const VW = 380;
const VH = 768;

// In-page helpers. Paint comes from the production
// measureEffectivePaint (injected by the driver); the
// helpers here only stamp archetype modules as extra
// paint roots, watch the scroll band for white runs, and
// take the end-state text/containment measurements.
const HELPERS = `
window.__mob = { whiteRun: 0, whiteCur: 0, maxScrollW: 0 };
window.__mobStamp = function () {
  const mods = document.querySelectorAll("[data-csp-module]");
  mods.forEach((el, i) => {
    if (!el.getAttribute("data-preserved-section") && !el.getAttribute("data-source-section-id")) {
      el.setAttribute("data-preserved-section", "mob-" + i + "-" + (el.getAttribute("data-csp-module") || "mod"));
    }
  });
};
window.__mobPaint = function () {
  const secs = window.__measureEP();
  const byId = {};
  for (const s of secs) {
    const el = document.querySelector('[data-preserved-section="' + s.id + '"], [data-source-section-id="' + s.id + '"]');
    const mod = el ? (el.closest("[data-csp-module]") || el).getAttribute("data-csp-module") || s.id : s.id;
    byId[s.id] = { id: s.id, module: mod, total: s.totalLeaves, painted: s.paintedLeaves, ratio: s.ratio };
  }
  return byId;
};
function __mobOpacity(el) {
  let o = 1, n = el;
  while (n && n !== document.body) {
    const cs = getComputedStyle(n);
    if (cs.display === "none" || cs.visibility === "hidden") return 0;
    o *= parseFloat(cs.opacity || "1");
    if (o < 0.05) return o;
    n = n.parentElement;
  }
  return o;
}
function __mobLeaves(sec) {
  const out = [];
  const walk = (node) => {
    for (const k of node.children || []) {
      const tag = k.tagName;
      if (tag === "STYLE" || tag === "SCRIPT" || tag === "NOSCRIPT" || tag === "TEMPLATE") continue;
      const isMedia = tag === "IMG" || tag === "VIDEO" || tag === "PICTURE";
      const text = (k.textContent || "").replace(/\\s+/g, " ").trim();
      if (isMedia || (k.children.length === 0 && text.length >= 4)) out.push(k);
      else walk(k);
    }
  };
  walk(sec);
  return out;
}
window.__mobBand = function () {
  let anyContent = false, anyPainted = false;
  for (const sec of document.querySelectorAll("[data-csp-module]")) {
    const r = sec.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) continue;
    for (const leaf of __mobLeaves(sec)) {
      const lr = leaf.getBoundingClientRect();
      if (lr.bottom < 0 || lr.top > innerHeight || lr.width < 8 || lr.height < 8) continue;
      anyContent = true;
      if (__mobOpacity(leaf) >= 0.15) { anyPainted = true; break; }
    }
    if (anyPainted) break;
  }
  const step = Math.round(innerHeight * 0.5);
  if (anyContent && !anyPainted) {
    window.__mob.whiteCur += step;
    window.__mob.whiteRun = Math.max(window.__mob.whiteRun, window.__mob.whiteCur);
  } else {
    window.__mob.whiteCur = 0;
  }
  window.__mob.maxScrollW = Math.max(window.__mob.maxScrollW, document.documentElement.scrollWidth);
};
window.__mobFinal = function () {
  const out = { squeezed: [], splitWords: [], labelRows: [], clip: [], dividers: [], scrollW: document.documentElement.scrollWidth };
  const textLeaves = [];
  const walkText = (node) => {
    for (const k of node.children || []) {
      const tag = k.tagName;
      if (tag === "STYLE" || tag === "SCRIPT" || tag === "NOSCRIPT" || tag === "TEMPLATE") continue;
      const ownText = [...k.childNodes].some((c) => c.nodeType === 3 && (c.textContent || "").trim().length >= 12);
      if (k.children.length === 0 && ownText) textLeaves.push(k);
      else walkText(k);
    }
  };
  walkText(document.body);
  for (const leaf of textLeaves) {
    const r = leaf.getBoundingClientRect();
    if (r.height === 0) continue;
    if (r.width < 45) out.squeezed.push({ w: Math.round(r.width), text: (leaf.textContent || "").trim().slice(0, 30) });
    if (r.left < -1 || r.right > 381) {
      // Off-window BY DESIGN is not clipping: a leaf inside
      // an overflow-clipping ancestor (a carousel track)
      // that sits outside that ancestor's clip box is the
      // next slide, not an overflow (the effective-paint
      // carousel exemption, same family). An excursion no
      // clipping ancestor explains is a real cut.
      let explained = false;
      let anc = leaf.parentElement;
      while (anc && anc !== document.body) {
        const cs = getComputedStyle(anc);
        if (cs.overflowX === "hidden" || cs.overflowX === "clip") {
          const ar = anc.getBoundingClientRect();
          // Outside the clip box (next slide) or wider
          // than it (the moving ticker track itself) —
          // both are the clipping design working. Keep
          // walking: the first clipping ancestor may be
          // the wide track itself (which contains the
          // leaf); the viewport-level clipper above it is
          // the one that explains the excursion.
          if (r.right <= ar.left || r.left >= ar.right || r.width > ar.width) { explained = true; break; }
        }
        anc = anc.parentElement;
      }
      if (!explained) out.clip.push({ l: Math.round(r.left), r: Math.round(r.right), text: (leaf.textContent || "").trim().slice(0, 24) });
    }
  }
  for (const h of document.querySelectorAll("h1,h2,h3,h4")) {
    const t = (h.textContent || "").trim();
    if (!t || /\\s/.test(t) || t.length >= 14) continue;
    const node = [...h.childNodes].find((c) => c.nodeType === 3 && (c.textContent || "").trim());
    if (!node) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    if (range.getClientRects().length >= 2) out.splitWords.push({ text: t, lines: range.getClientRects().length });
  }
  for (const tr of document.querySelectorAll("tr")) {
    const cells = [...tr.children];
    if (cells.length < 2) continue;
    // Header rows are not label rows: the corner cell is
    // empty BY DESIGN on the source too (its brand columns
    // carry a logo img / the rival name). TH cells or a
    // thead ancestor mark the header.
    if (tr.closest("thead") || cells[0].tagName === "TH") continue;
    const mark = cells.slice(1).some((c) => {
      const t = (c.textContent || "").trim();
      return /^[✓✗✔✘×—-]$/.test(t) || (t === "" && c.querySelector("svg,img"));
    });
    if (!mark) continue;
    const first = cells[0];
    const r = first.getBoundingClientRect();
    if ((first.textContent || "").trim().length === 0 || r.width < 50)
      out.labelRows.push({ w: Math.round(r.width), text: (first.textContent || "").trim().slice(0, 24) });
  }
  for (const d of document.querySelectorAll("[data-ba-divider]")) {
    let frame = d.parentElement;
    while (frame && getComputedStyle(frame).position !== "relative") frame = frame.parentElement;
    if (!frame) frame = d.parentElement;
    const dr = d.getBoundingClientRect(), fr = frame.getBoundingClientRect();
    const over = Math.round(dr.bottom - fr.bottom);
    if (over > 4) out.dividers.push({ over });
  }
  return out;
};
`;

async function measurePage(page) {
  await page.addScriptTag({ content: `window.__measureEP = ${measureEffectivePaint.toString()};` });
  await page.evaluate(HELPERS);
  await page.evaluate(() => window.__mobStamp());
  const rest = await page.evaluate(() => window.__mobPaint());
  const maxY = await page.evaluate(() => Math.max(0, document.documentElement.scrollHeight - innerHeight));
  const step = Math.round(VH * 0.5);
  for (let y = 0; y <= maxY; y += step) {
    await page.evaluate((yy) => { scrollTo(0, yy); }, y);
    await page.waitForTimeout(130);
    await page.evaluate(() => window.__mobBand());
  }
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(250);
  const after = await page.evaluate(() => window.__mobPaint());
  // Merge: a section passes paint if it EVER painted at
  // ratio while the pass crossed it (rest or end state);
  // the denominator is the larger leaf count observed.
  const merged = {};
  for (const src of [rest, after]) {
    for (const [id, s] of Object.entries(src)) {
      const cur = merged[id];
      if (!cur) { merged[id] = { ...s }; continue; }
      cur.total = Math.max(cur.total, s.total);
      cur.painted = Math.max(cur.painted, s.painted);
      cur.ratio = cur.total ? cur.painted / cur.total : 1;
    }
  }
  const band = await page.evaluate(() => ({ whiteRun: window.__mob.whiteRun, maxScrollW: window.__mob.maxScrollW }));
  const fin = await page.evaluate(() => window.__mobFinal());
  return { sections: Object.values(merged), band, fin };
}

function violations(m) {
  const v = { paint: [], squeezed: [], splitWords: [], labelRows: [], contain: [], dividers: [] };
  for (const s of m.sections) {
    if (s.total >= 3 && s.ratio < 0.8) v.paint.push(`PAINT ${s.module} (${s.id}): ${s.painted}/${s.total} leaves (${Math.round(s.ratio * 100)}%)`);
  }
  if (m.band.whiteRun > 575) v.paint.push(`PAINT white run ${m.band.whiteRun}px > 575px`);
  for (const s of m.fin.squeezed) v.squeezed.push(`TEXT squeezed ${s.w}px "${s.text}"`);
  for (const s of m.fin.splitWords) v.splitWords.push(`TEXT split word "${s.text}" over ${s.lines} lines`);
  for (const s of m.fin.labelRows) v.labelRows.push(`TEXT comparison label row missing/thin (${s.w}px)`);
  const sw = Math.max(m.band.maxScrollW, m.fin.scrollW);
  if (sw > 388) v.contain.push(`CONTAIN scrollWidth ${sw} > 388`);
  for (const c of m.fin.clip) v.contain.push(`CONTAIN text clipped [${c.l},${c.r}] "${c.text}"`);
  for (const d of m.fin.dividers) v.dividers.push(`CONTAIN B/A divider overhangs frame by ${d.over}px`);
  return v;
}
const allBad = (v) => [...v.paint, ...v.squeezed, ...v.splitWords, ...v.labelRows, ...v.contain, ...v.dividers];

const MIME = (p) => p.endsWith(".html") ? "text/html" : p.endsWith(".webp") ? "image/webp" : p.endsWith(".jpg") || p.endsWith(".jpeg") ? "image/jpeg" : p.endsWith(".png") ? "image/png" : p.endsWith(".gif") ? "image/gif" : p.endsWith(".mp4") ? "video/mp4" : "application/octet-stream";

async function serveAndMeasure(files, mutate) {
  const byPath = new Map(files.map((f) => [f.path, f.data]));
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      const u = new URL(req.url);
      let p = decodeURIComponent(u.pathname).replace(/^\//, "");
      if (p === "") p = "index.html";
      const data = byPath.get(p);
      if (!data) return new Response("nf", { status: 404 });
      return new Response(data, { headers: { "Content-Type": MIME(p) } });
    },
  });
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: VW, height: VH } });
    await page.goto(`http://127.0.0.1:${server.port}/index.html`, { waitUntil: "load", timeout: 120000 }).catch(() => {});
    await page.waitForTimeout(2000);
    if (mutate) await page.evaluate(mutate);
    return await measurePage(page);
  } finally {
    await browser.close();
    server.stop();
  }
}

const PAGES = [
  ["%stepprs%", "https://stepprs.com/products/massage", "Stepprs"],
  ["%feetyfirst%", "https://feetyfirst.com/products/cloud-insoles", "FeetyFirst"],
  ["%cloudsole%", "https://shopcloudsole.com/products/cloudsole-insoles", "CloudSole"],
  ["%steppillow%", "https://steppillow.com/products/steppillow-insoles", "Steppillow"],
];

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} · ${name}${detail ? " · " + detail : ""}`);
  if (!ok) failures++;
};

const built = {};
for (const [pat, url, name] of PAGES) {
  try {
    built[name] = await buildPackage(pat, url);
  } catch (e) {
    check(`mobile package ${name}`, false, String(e).slice(0, 160));
  }
}
const baselines = {};
for (const [, , name] of PAGES) {
  if (!built[name]) continue;
  const m = await serveAndMeasure(built[name], null);
  baselines[name] = violations(m);
  const bad = allBad(baselines[name]);
  check(`mobile-fidelity ${name}`, bad.length === 0, bad.slice(0, 6).join(" | ") || `${m.sections.length} sections sampled`);
}

// Sabotages: each mutation must ADD violations of its own
// category over the Stepprs baseline.
const SABOTAGES = [
  ["squeeze a text element to 15px", "squeezed", `(() => { const s = document.querySelector("[data-csp-module] p, [data-csp-module] li"); if (s) s.style.width = "15px"; })()`],
  ["opacity 0.01 on a content section", "paint", `(() => { const secs = document.querySelectorAll("[data-csp-module]"); const s = secs[Math.min(2, secs.length - 1)]; if (s) s.style.opacity = "0.01"; })()`],
  ["push sticky text off-canvas", "contain", `(() => { const bar = document.querySelector("[data-csp-module='sticky_bar']"); if (bar) bar.style.transform = "translateX(-120px)"; })()`],
];
if (built.Stepprs && baselines.Stepprs) {
  for (const [label, category, mutate] of SABOTAGES) {
    const m = await serveAndMeasure(built.Stepprs, mutate);
    const v = violations(m);
    const added = v[category].length - baselines.Stepprs[category].length;
    check(`sabotage detected: ${label}`, added > 0, added > 0 ? `+${added} ${category} violation(s)` : `${category} count unchanged (${v[category].length}) — VACUOUS`);
  }
}

console.log(failures === 0 ? "MOBILE-FIDELITY: ALL PASS" : `MOBILE-FIDELITY: ${failures} FAILING`);
process.exit(failures === 0 ? 0 : 1);
