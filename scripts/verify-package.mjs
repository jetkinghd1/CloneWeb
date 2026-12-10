// verify:package — Build 59 (WS1, Gemini Q1+Q5 ruling).
// Two hard assertions on the REAL built packages of the
// four benchmark captures (production manifest path, no
// mocks):
//   NO-SRC (Q5): the assembler is the choke point — a built
//     package must contain ZERO images without a resolved
//     src: document.querySelectorAll('img:not([src]),
//     img[src=""]').length === 0 on every page. (Report 190's
//     four src="" images are the scar this gate locks.)
//   CONTAINER (Q1/Q2): at 1920px desktop, every non-prose
//     multi-column/media Tier-B section's widest inner
//     container spans >= 80% of the page's primary container
//     width (the widest .page-width on the page) — the
//     intrinsic formation sanity check that stands guard
//     over the narrow-column class independently of the
//     role-box diff (which is basis-locked, not a 1:1 diff
//     at 1920).
// Exit 0 only when every assertion holds on every page.
import { Database } from "bun:sqlite";
import { chromium } from "playwright";
import { vaultArgsFromManifest } from "../client/src/vault-contract.ts";
import { parseVaultPayload, draftFromVaultPayload, deriveBuyBoxSlide, deriveFooterNewsPads } from "../server/src/actions.ts";
import { blankForm, applyDraft, modulesFromDetected } from "../client/src/clone-shared.ts";
import { buildLocalPreviewFiles } from "../client/src/shopify-export.ts";
import { ligatureCandidatesFromHtml } from "../client/src/icon-ligature.ts";

const pages = [
  ["%stepprs%", "https://stepprs.com/products/massage"],
  ["%feetyfirst%", "https://feetyfirst.com/products/cloud-insoles"],
  ["%cloudsole%", "https://shopcloudsole.com/products/cloudsole-insoles"],
  ["%steppillow%", "https://steppillow.com/products/steppillow-insoles"],
];
const db = new Database("app.db", { readonly: true });
let failures = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"} · ${name} · ${detail}`);
  if (!ok) failures++;
};
const manifestOf = (pat) =>
  JSON.parse(db.query("SELECT manifest_json FROM source_manifests WHERE url LIKE ?").get(pat).manifest_json);
const draftOf = (man, url) => {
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
  return draft;
};
const fetcher = async (u) => {
  const r = await fetch(u);
  if (!r.ok) throw new Error("http " + r.status);
  return new Uint8Array(await r.arrayBuffer());
};

let port = 5310;
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
for (const [pat, url] of pages) {
  const man = manifestOf(pat);
  const draft = draftOf(man, url);
  const form = applyDraft(blankForm(), draft, url);
  const modules = modulesFromDetected(draft.detectedSections);
  const built = await buildLocalPreviewFiles(form, modules, { showImageFrames: true, showVideoFrame: true }, { sourceUrl: url }, fetcher);
  if (!built.ok) {
    check(`package ${pat}`, false, "build failed: " + (built.errors ?? []).join("; ").slice(0, 160));
    continue;
  }
  const byPath = new Map(built.files.map((f) => [f.path, f.data]));
  const myPort = port++;
  const server = Bun.serve({
    port: myPort,
    fetch(req) {
      const u = new URL(req.url);
      let p = decodeURIComponent(u.pathname).replace(/^\//, "");
      if (p === "") p = "index.html";
      const data = byPath.get(p);
      if (!data) return new Response("nf", { status: 404 });
      const type = p.endsWith(".html") ? "text/html" : p.endsWith(".webp") ? "image/webp" : p.endsWith(".jpg") || p.endsWith(".jpeg") ? "image/jpeg" : p.endsWith(".png") ? "image/png" : p.endsWith(".gif") ? "image/gif" : p.endsWith(".mp4") ? "video/mp4" : "application/octet-stream";
      return new Response(data, { headers: { "Content-Type": type } });
    },
  });
  try {
    // NO-SRC at the capture basis.
    const capW = man.viewport?.w ?? man.rawV2?.viewport?.w ?? 1440;
    const capH = man.viewport?.h ?? man.rawV2?.viewport?.h ?? 975;
    const pg = await browser.newPage({ viewport: { width: capW, height: capH } });
    await pg.goto(`http://127.0.0.1:${myPort}/index.html`, { waitUntil: "load", timeout: 120000 }).catch(() => {});
    await pg.waitForTimeout(2000);
    const noSrc = await pg.evaluate(
      () => document.querySelectorAll('img:not([src]), img[src=""]').length,
    );
    check(`no-src images ${pat}`, noSrc === 0, `${noSrc} image(s) without a resolved src`);
    // D1 (Gemini Q3): a square-captured icon node must not
    // render as clone TEXT wider than 1.6x its source box —
    // the ligature-as-word failure (draft 207's benefit bar).
    const iconCands = (man.rawV2?.elementGeometryMap ?? [])
      .filter((e) => {
        const t = String(e.text ?? "").trim();
        if (!/^[a-z][a-z0-9_]{3,40}$/.test(t)) return false;
        const w = e.rect?.[2] ?? 0;
        const h = e.rect?.[3] ?? 0;
        if (!(w > 0) || !(h > 0) || w > 64) return false;
        const r = w / h;
        return r >= 0.75 && r <= 1.35;
      })
      .map((e) => ({ sec: String(e.sec ?? ""), text: String(e.text).trim(), w: e.rect[2] }));
    const iconBad = await pg.evaluate((cands) => {
      const bad = [];
      for (const c of cands) {
        const secId = c.sec.replace(/^shopify-section-/, "");
        const secEl = document.querySelector(`[data-source-section-id="${secId}"]`);
        if (!secEl) continue;
        for (const el of secEl.querySelectorAll("*")) {
          if ((el.textContent ?? "").trim() !== c.text) continue;
          if (el.querySelector("svg")) continue;
          const w = el.getBoundingClientRect().width;
          if (w > 1.6 * c.w) bad.push(`${c.text}@${Math.round(w)}px vs src ${c.w}px`);
        }
      }
      return bad;
    }, iconCands);
    check(
      `icon ligatures render as glyphs ${pat}`,
      iconBad.length === 0,
      iconBad.length ? iconBad.slice(0, 3).join(", ") : `${iconCands.length} square icon node(s) checked`,
    );
    // Build 61 (WS2/Q2): visual.no_unrendered_icon_ligature —
    // the D1 assertion derives candidates from SQUARE
    // geometry boxes only; the Stepprs Difference icons sit
    // in a 245px-wide wrapper (the span's own box never
    // reaches the candidate filter), so the class escaped.
    // This twin derives candidates from the CAPTURED HTML
    // (icon-font class evidence + glyph-map name) and fails
    // when the name still renders as WIDE RAW TEXT in the
    // package (width > 2.2x its font size, no svg).
    const ligCands = ligatureCandidatesFromHtml(man.rawV2?.renderedHtml ?? "");
    const ligBad = await pg.evaluate((names) => {
      const bad = [];
      for (const name of names) {
        for (const el of document.querySelectorAll("span, i, em, div, p")) {
          if ((el.textContent ?? "").trim().toLowerCase() !== name) continue;
          if (el.querySelector("svg")) continue;
          if (el.children.length > 0) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0) continue;
          const fs = parseFloat(getComputedStyle(el).fontSize || "16");
          if (fs > 0 && r.width > 2.2 * fs) bad.push(`${name}@${Math.round(r.width)}px vs font ${Math.round(fs)}px`);
        }
      }
      return bad;
    }, [...new Set(ligCands.map((c) => c.name))]);
    check(
      `no unrendered icon ligature ${pat}`,
      ligBad.length === 0,
      ligBad.length ? ligBad.slice(0, 3).join(", ") : `${ligCands.length} ligature candidate(s) checked`,
    );
    // D4b (Gemini Q9): Bottom Flow-Clearance — no visible
    // descendant may escape its preserved section's bottom
    // box by more than 4px (the CLAIM OFFER overlap class:
    // a baked fixed height or lost padding-bottom letting a
    // CTA spill into the next section). Measured after a
    // full scroll-through so lazy/reveal content settles.
    await pg.evaluate(async () => {
      const H = document.documentElement.scrollHeight;
      for (let y = 0; y < H; y += 600) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 60));
      }
      window.scrollTo(0, 0);
      await new Promise((r) => setTimeout(r, 300));
    });
    const flowBad = await pg.evaluate(() => {
      const bad = [];
      for (const sec of document.querySelectorAll("[data-preserved-section]")) {
        const sr = sec.getBoundingClientRect();
        if (sr.height === 0) continue;
        let maxBottom = sr.bottom;
        for (const d of sec.querySelectorAll("*")) {
          const cs = getComputedStyle(d);
          if (cs.display === "none" || cs.visibility === "hidden") continue;
          if (cs.position === "absolute" || cs.position === "fixed") continue;
          const r = d.getBoundingClientRect();
          if (r.height === 0) continue;
          // Build 76 (EXIT adjudication): PAINT bounds,
          // not raw geometry. A descendant inside an
          // <svg> paints only within the svg's own box
          // (the svg element is itself measured as a
          // descendant), and a descendant under an
          // overflow-clipping ancestor paints only
          // within that ancestor's box — the same clip
          // principle as the WS-B span measurement.
          // Steppillow's wave divider (real SVG since
          // WS-C) has <g> geometry 97px past its 60px
          // section while painting nothing outside it;
          // the un-clipped rule flagged the geometry,
          // not a spill.
          let bound = Infinity;
          if (d.ownerSVGElement) bound = Math.min(bound, d.ownerSVGElement.getBoundingClientRect().bottom);
          let anc = d.parentElement;
          while (anc && anc !== sec) {
            const acs = getComputedStyle(anc);
            if (acs.overflowY === "hidden" || acs.overflowY === "clip") {
              bound = Math.min(bound, anc.getBoundingClientRect().bottom);
              break;
            }
            anc = anc.parentElement;
          }
          const effBottom = Math.min(r.bottom, bound);
          if (effBottom > maxBottom) maxBottom = effBottom;
        }
        const over = maxBottom - sr.bottom;
        if (over > 4) bad.push(`${sec.id || "?"}+${Math.round(over)}px`);
      }
      return bad;
    });
    check(
      `flow clearance ${pat}`,
      flowBad.length === 0,
      flowBad.length ? flowBad.slice(0, 3).join(", ") : "no descendant escapes its section's bottom box",
    );
    await pg.close();
    // CONTAINER sanity at 1920.
    const pg2 = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await pg2.goto(`http://127.0.0.1:${myPort}/index.html`, { waitUntil: "load", timeout: 120000 }).catch(() => {});
    await pg2.waitForTimeout(2000);
    const spans = await pg2.evaluate(() => {
      let primary = 0;
      for (const el of document.querySelectorAll(".page-width")) {
        primary = Math.max(primary, el.getBoundingClientRect().width);
      }
      if (primary === 0) primary = window.innerWidth;
      const out = [];
      // Tier-B preserved sections only — the ruling's check
      // targets the baked/preserved formation; Tier-A module
      // renders (buy box, intro, difference) carry their own
      // container contracts and are out of this check's scope.
      for (const sec of document.querySelectorAll("[data-preserved-section]")) {
        const id = sec.getAttribute("data-source-section-id") ?? "";
        const hasMedia = !!sec.querySelector("img, video");
        // A genuine content column is >= 200px wide at 1920;
        // a bar/strip (announcement) or a text-only section
        // never qualifies. Bars are also excluded by height:
        // this check guards CONTENT formation, not strips.
        if (sec.getBoundingClientRect().height < 80) continue;
        let cols = 0;
        for (const c of sec.querySelectorAll("*")) {
          const d = getComputedStyle(c).display;
          if (d === "grid" || d === "flex") {
            const kids = [...c.children].filter((k) => k.getBoundingClientRect().width >= 200);
            if (kids.length >= 2) { cols = kids.length; break; }
          }
        }
        const prose = /rich_text|rich-text/.test(id) || (!hasMedia && cols === 0);
        if (prose) continue;
        let widest = 0;
        const walk = (el, depth) => {
          if (depth > 3) return;
          for (const c of el.children) {
            const w = c.getBoundingClientRect().width;
            if (w > widest && w <= primary * 1.02) widest = w;
            walk(c, depth + 1);
          }
        };
        walk(sec, 0);
        out.push({ id: id.slice(-28), ratio: primary ? widest / primary : 1 });
      }
      return { primary, out };
    });
    const bad = spans.out.filter((s) => s.ratio < 0.8);
    check(
      `container width @1920 ${pat}`,
      bad.length === 0,
      bad.length
        ? bad.map((s) => `${s.id}@${s.ratio.toFixed(2)}`).join(", ")
        : `${spans.out.length} qualifying sections >= 80% of primary ${Math.round(spans.primary)}px`,
    );
    await pg2.close();
  } finally {
    server.stop();
  }
}
await browser.close();
console.log(failures === 0 ? "PACKAGE: ALL PASS" : `PACKAGE: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
