/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// Build 55 — Dual-Viewport Structural Baking + build-time
// reveal neutralization (Gemini consult 2026-12-05, Q2/Q3).
//
// The stylesheet-trimming rounds (Builds 52/53/54) left
// static geometry flat: the layout truth lives in the
// CASCADE (body line-height, #shopify-section padding,
// .media padding-bottom hacks), not in any single rule a
// distiller can keep. So the layout is MEASURED instead:
// the EXISTING Vault capture (renderedHtml + cssBundle —
// never a recapture) is replayed in Chromium at 1440px
// and 390px, reveal states are neutralized first (below),
// and the computed layout of each preserved section's
// structural elements is baked into section-scoped CSS
// under structural constraints:
//   - grid/flex column tracks: computed px -> fr ratios
//     (minmax(0, Nfr)) so the grid re-flows at any width;
//   - keep display, flex-direction/wrap, justify/align,
//     gap, padding, margin, max-width;
//   - NEVER a fixed height on text blocks, cards or
//     section shells (height stays auto);
//   - media boxes via aspect-ratio + width:100% +
//     height:auto + computed object-fit (replacing
//     Dawn's padding-bottom hack);
//   - the @media (max-width:767px) layer carries ONLY
//     properties whose 390px computed value differs from
//     the 1440px value.
// Baked output is identical in preview and Liquid export
// (both renderers emit the same bakedCss verbatim).
//
// Reveal neutralization (item 3) runs IN THE REPLAY
// before measuring, on COMPUTED styles — never class
// names. An element is forced to its final state
// (opacity 1 / visibility visible / transform none /
// animation none) when ALL four hold:
//   (1) it occupies real layout space (rect > 8x8) and
//       is NOT visually-hidden (the <=2px clipped pattern
//       — Dawn's "Variant sold out or unavailable" label
//       keeps its hiding technique);
//   (2) effective opacity (chain product inside the
//       section) < 0.15, OR visibility hidden, OR a
//       one-shot transform/transition (animation
//       iteration-count != infinite, or a transition
//       covering transform/opacity);
//   (3) it is NOT inside a deliberately-closed semantic
//       widget (unopened dialog, [aria-hidden=true],
//       closed <details> outside its summary,
//       [aria-expanded=false] region, inactive slide) and
//       is not itself a scroll-waiting sticky/fixed
//       element;
//   (4) its subtree carries real content (readable text
//       >= 4 chars or a media element).
// The mechanism this kills: Dawn/Shrine
// .scroll-trigger--offscreen sets opacity 0.01 (not 0) +
// translateY, and the source's own IntersectionObserver
// re-applies it to below-fold sections — a static clone
// must render the FINAL state, not wait for an observer
// that never ships.

export interface BakedSectionResult {
  sectionId: string;
  bakedCss: string;
  bakeHits: number;
  neutralizedCount: number;
}

interface ReplaySectionInput {
  id: string;
  sourceSectionId?: string;
  html: string;
}

// ---- pure helpers (unit-tested) -------------------------

// Computed grid-template-columns ("550px 550px") -> fr
// track list ("minmax(0, 1fr) minmax(0, 1fr)"). Returns
// null when the value is not a plain px track list
// (fr/%/auto tracks are already fluid — nothing to bake).
export function gridTracksToFr(computed: string): string | null {
  const parts = computed.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  if (!parts.every((p) => /^\d+(\.\d+)?px$/.test(p))) return null;
  const widths = parts.map((p) => parseFloat(p));
  const total = widths.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  return widths
    .map((w) => `minmax(0, ${(Math.round((w / total) * 1000) / 1000).toString()}fr)`)
    .join(" ");
}

// Aspect ratio from a measured box, reduced to a compact
// W/H pair (tolerance-rounded so 550x412 -> "4/3"-ish
// values stay readable: we keep two-decimal precision
// instead of integer reduction — layout fidelity beats
// prettiness).
export function aspectRatioOf(w: number, h: number): string | null {
  if (w < 8 || h < 8) return null;
  return `${Math.round(w * 100) / 100}/${Math.round(h * 100) / 100}`;
}

// ---- replay-side functions (serialized into the page) ---

// In-page: neutralize + measure one section subtree.
// Returns per-element records keyed by an element path
// (tag:nth-of-type chain from the section root).
export function replayMeasureSection(rootId: string): {
  found: boolean;
  elements: {
    path: string;
    tag: string;
    props: Record<string, string>;
    neutralized: string[];
    rect: { w: number; h: number };
  }[];
} {
  const doc = document;
  const win = window;
  const root = doc.getElementById(rootId);
  if (!root) return { found: false, elements: [] };

  const pathOf = (el: Element): string => {
    const steps: string[] = [];
    let cur: Element | null = el;
    while (cur && cur !== root.parentElement) {
      const tag = cur.tagName.toLowerCase();
      if (cur === root) {
        // The fragment root is the wrapper's only
        // non-style/script element child in both
        // renderers, and its nth-of-type among the
        // REPLAY page's siblings (other sections) does
        // not exist in the fragment — the bare tag is
        // the stable step.
        steps.unshift(tag);
        break;
      }
      let idx = 1;
      let sib = cur.previousElementSibling;
      while (sib) {
        if (sib.tagName === cur.tagName) idx++;
        sib = sib.previousElementSibling;
      }
      steps.unshift(`${tag}:nth-of-type(${idx})`);
      cur = cur.parentElement;
    }
    return steps.join(" > ");
  };

  const inClosedWidget = (el: Element): boolean => {
    let cur: Element | null = el;
    while (cur && cur !== root.parentElement) {
      const tag = cur.tagName;
      if (tag === "DIALOG" && !(cur as HTMLElement).hasAttribute("open")) return true;
      if (cur.getAttribute && cur.getAttribute("aria-hidden") === "true") return true;
      if (cur.getAttribute && cur.getAttribute("aria-expanded") === "false" && cur !== el)
        return true;
      if (tag === "DETAILS" && !(cur as HTMLElement).hasAttribute("open")) {
        let inSummary = false;
        let probe: Element | null = el;
        while (probe && probe !== cur) {
          if (probe.tagName === "SUMMARY") {
            inSummary = true;
            break;
          }
          probe = probe.parentElement;
        }
        if (!inSummary) return true;
      }
      cur = cur.parentElement;
    }
    return false;
  };

  // Pass 1 — neutralization.
  const neutralized = new Map<Element, string[]>();
  const all = root.querySelectorAll("*");
  for (let i = 0; i < all.length; i++) {
    const el = all[i] as HTMLElement;
    const tag = el.tagName;
    if (tag === "STYLE" || tag === "SCRIPT" || tag === "LINK" || tag === "TEMPLATE") continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 8 || r.height <= 8) continue;
    const cs = win.getComputedStyle(el);
    // (1) visually-hidden pattern protection.
    if (
      (cs.position === "absolute" || cs.position === "fixed") &&
      (r.width <= 2 || r.height <= 2) &&
      cs.overflow === "hidden"
    )
      continue;
    // (2) hidden-ish state.
    let effOpacity = 1;
    let cur2: Element | null = el;
    while (cur2 && cur2 !== root.parentElement) {
      const o = parseFloat(win.getComputedStyle(cur2).opacity || "1");
      if (!Number.isNaN(o)) effOpacity *= o;
      if (cur2 === root) break;
      cur2 = cur2.parentElement;
    }
    const oneShot =
      cs.animationName !== "none" && cs.animationIterationCount !== "infinite"
        ? true
        : cs.transitionDuration !== "0s" &&
          (cs.transitionProperty.includes("transform") ||
            cs.transitionProperty.includes("opacity") ||
            cs.transitionProperty.includes("all"));
    const hiddenish =
      effOpacity < 0.15 ||
      cs.visibility === "hidden" ||
      (cs.transform !== "none" && oneShot);
    if (!hiddenish) continue;
    // (3) closed-widget / scroll-waiting exclusions.
    if (inClosedWidget(el)) continue;
    if (cs.position === "sticky" || cs.position === "fixed") continue;
    // (4) real content.
    const text = String(el.textContent || "").replace(/\s+/g, " ").trim();
    const hasMedia = !!el.querySelector("img, video, picture, svg");
    if (text.length < 4 && !hasMedia && tag !== "IMG" && tag !== "VIDEO") continue;
    const forced: string[] = [];
    if (effOpacity < 0.15) {
      el.style.setProperty("opacity", "1", "important");
      forced.push("opacity");
    }
    if (cs.visibility === "hidden") {
      el.style.setProperty("visibility", "visible", "important");
      forced.push("visibility");
    }
    if (cs.transform !== "none") {
      el.style.setProperty("transform", "none", "important");
      forced.push("transform");
    }
    if (cs.animationName !== "none") {
      el.style.setProperty("animation", "none", "important");
      forced.push("animation");
    }
    if (forced.length > 0) neutralized.set(el, forced);
  }

  // Pass 2 — structural measurement.
  const out: {
    path: string;
    tag: string;
    props: Record<string, string>;
    neutralized: string[];
    rect: { w: number; h: number };
  }[] = [];
  const record = (el: Element) => {
    const cs = win.getComputedStyle(el as HTMLElement);
    const r = (el as HTMLElement).getBoundingClientRect();
    const props: Record<string, string> = {};
    const disp = cs.display;
    props.display = disp;
    if (disp === "grid" || disp === "inline-grid") {
      props.gridTemplateColumns = cs.gridTemplateColumns;
      props.columnGap = cs.columnGap;
      props.rowGap = cs.rowGap;
    }
    if (disp === "flex" || disp === "inline-flex") {
      props.flexDirection = cs.flexDirection;
      props.flexWrap = cs.flexWrap;
      props.justifyContent = cs.justifyContent;
      props.alignItems = cs.alignItems;
      props.columnGap = cs.columnGap;
      props.rowGap = cs.rowGap;
    }
    props.padding = `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`;
    props.margin = `${cs.marginTop} ${cs.marginRight} ${cs.marginBottom} ${cs.marginLeft}`;
    if (cs.maxWidth && cs.maxWidth !== "none") props.maxWidth = cs.maxWidth;
    if (el.tagName === "IMG" || el.tagName === "VIDEO") {
      props.objectFit = cs.objectFit;
    }
    out.push({
      path: pathOf(el),
      tag: el.tagName.toLowerCase(),
      props,
      neutralized: neutralized.get(el) ?? [],
      rect: { w: Math.round(r.width), h: Math.round(r.height) },
    });
  };
  const isStructural = (el: Element, depth: number): boolean => {
    if (el === root) return true;
    if (neutralized.has(el)) return true;
    const tag = el.tagName;
    if (tag === "IMG" || tag === "VIDEO") return true;
    const d = win.getComputedStyle(el as HTMLElement).display;
    if (d === "grid" || d === "inline-grid" || d === "flex" || d === "inline-flex")
      return true;
    if (depth <= 2 && el.children.length >= 2) return true;
    return false;
  };
  const walk = (el: Element, depth: number) => {
    if (isStructural(el, depth)) record(el);
    for (let i = 0; i < el.children.length; i++) walk(el.children[i]!, depth + 1);
  };
  walk(root, 0);
  return { found: true, elements: out };
}

/** Build 55C (R6b): pair a measure's media elements (in
 *  document order) with the capture geometry map's media
 *  rects for the same section (same order) and return the
 *  paths whose replay aspect CONTRADICTS the live map by
 *  more than 10% relative — the replay mis-measured those
 *  elements (a JS-sized video replays at the 150px default
 *  height; the map holds the live 510x510). Pairing is
 *  abandoned when the counts diverge wildly (loop clones,
 *  lazy mounts): no pairing, no un-trusting. */
export function untrustedMediaPaths(
  elements: BakedElementMeasure[],
  mapMediaRects: { w: number; h: number }[],
): Set<string> {
  const out = new Set<string>();
  const media = elements.filter((e) => e.tag === "img" || e.tag === "video");
  if (media.length === 0 || mapMediaRects.length === 0) return out;
  const ratio = Math.max(media.length, mapMediaRects.length) / Math.min(media.length, mapMediaRects.length);
  if (ratio > 2) return out;
  const n = Math.min(media.length, mapMediaRects.length);
  for (let i = 0; i < n; i++) {
    const m = media[i]!;
    const g = mapMediaRects[i]!;
    if (m.rect.w < 20 || m.rect.h < 20 || g.w < 20 || g.h < 20) continue;
    const replayAr = m.rect.w / m.rect.h;
    const liveAr = g.w / g.h;
    if (Math.abs(replayAr - liveAr) / liveAr > 0.1) out.add(m.path);
  }
  return out;
}

// ---- CSS generation (pure, from measured records) -------

export interface BakedElementMeasure {
  path: string;
  tag: string;
  props: Record<string, string>;
  neutralized: string[];
  rect: { w: number; h: number };
  /** Build 55C (R6b): the replay's aspect for this media
   *  element contradicts the capture geometry map's live
   *  rect — the replay is not evidence for this element,
   *  so no aspect-ratio is stamped from it. */
  mediaArUntrusted?: boolean;
}

export interface SectionMeasure {
  found: boolean;
  elements: BakedElementMeasure[];
}

type Measure = SectionMeasure;

function declarationsFor(
  el: Measure["elements"][number],
  mobile: boolean,
): [string, string][] {
  const p = el.props;
  const decls: [string, string][] = [];
  const disp = p.display ?? "";
  if (el.tag === "img" || el.tag === "video") {
    const ar = el.mediaArUntrusted ? null : aspectRatioOf(el.rect.w, el.rect.h);
    if (ar) decls.push(["aspect-ratio", ar]);
    decls.push(["width", "100%"]);
    decls.push(["height", "auto"]);
    if (p.objectFit && p.objectFit !== "fill") decls.push(["object-fit", p.objectFit]);
    return decls;
  }
  if (!mobile && disp && disp !== "block") decls.push(["display", disp]);
  if (disp === "grid" || disp === "inline-grid") {
    const fr = p.gridTemplateColumns ? gridTracksToFr(p.gridTemplateColumns) : null;
    if (fr) decls.push(["grid-template-columns", fr]);
  }
  if (disp === "flex" || disp === "inline-flex") {
    if (p.flexDirection && p.flexDirection !== "row") decls.push(["flex-direction", p.flexDirection]);
    if (p.flexWrap && p.flexWrap !== "nowrap") decls.push(["flex-wrap", p.flexWrap]);
    if (p.justifyContent && p.justifyContent !== "normal") decls.push(["justify-content", p.justifyContent]);
    if (p.alignItems && p.alignItems !== "normal") decls.push(["align-items", p.alignItems]);
  }
  if (p.columnGap && p.columnGap !== "normal" && p.columnGap !== "0px") decls.push(["column-gap", p.columnGap]);
  if (p.rowGap && p.rowGap !== "normal" && p.rowGap !== "0px") decls.push(["row-gap", p.rowGap]);
  if (!mobile) {
    if (p.padding && p.padding !== "0px 0px 0px 0px") decls.push(["padding", p.padding]);
    if (p.margin && p.margin !== "0px 0px 0px 0px" && !/auto/.test(p.margin))
      decls.push(["margin", p.margin]);
    if (p.maxWidth) decls.push(["max-width", p.maxWidth]);
  }
  return decls;
}

export function buildBakedCss(
  sectionId: string,
  desktop: Measure,
  mobile: Measure,
): { css: string; hits: number; neutralizedCount: number } {
  const scope = `#csp-sec-${sectionId}`;
  const rules: string[] = [];
  let neutralizedCount = 0;
  const mobileByPath = new Map(mobile.elements.map((e) => [e.path, e]));
  for (const el of desktop.elements) {
    const decls = declarationsFor(el, false);
    for (const n of el.neutralized) {
      neutralizedCount++;
      if (n === "opacity") decls.push(["opacity", "1 !important"]);
      if (n === "visibility") decls.push(["visibility", "visible !important"]);
      if (n === "transform") decls.push(["transform", "none !important"]);
      if (n === "animation") decls.push(["animation", "none !important"]);
    }
    if (decls.length === 0) continue;
    rules.push(
      `${scope} > ${el.path} { ${decls.map(([k, v]) => `${k}: ${v};`).join(" ")} }`,
    );
  }
  // Mobile layer: only properties whose 390px value
  // differs from the 1440px value.
  const mobileRules: string[] = [];
  for (const el of desktop.elements) {
    const m = mobileByPath.get(el.path);
    if (!m) continue;
    const dDecls = new Map(declarationsFor(el, true));
    const mDecls = declarationsFor(m, true);
    const diff = mDecls.filter(([k, v]) => dDecls.get(k) !== v);
    // display changes (e.g. grid -> block stacking) are
    // the mobile layer's main content.
    const dDisp = el.props.display ?? "";
    const mDisp = m.props.display ?? "";
    const final = [...diff];
    if (mDisp !== dDisp && mDisp) final.push(["display", mDisp]);
    // Build 58 (D3): box properties are the properties
    // that differ MOST between viewports — a centered
    // wrapper's auto margins resolve to 120px at 1440 and
    // 0px at 390, its side padding shrinks — but
    // declarationsFor's mobile pass excludes them entirely
    // (the !mobile guard), so the mobile layer could never
    // correct them: the desktop-resolved box was baked as
    // a fixed base rule and squeezed every mobile column
    // inside it (Stepprs sec-region-42: margin 0 120px +
    // padding 0 50px left 40px of content at 380px — the
    // C1 letter-columns). Diff the box explicitly and emit
    // the mobile value, or the property's zero form when
    // the mobile side carries none.
    const boxOf = (e: Measure["elements"][number]): Map<string, string> => {
      const out = new Map<string, string>();
      if (e.props.padding) out.set("padding", e.props.padding);
      if (e.props.margin && !/auto/.test(e.props.margin))
        out.set("margin", e.props.margin);
      if (e.props.maxWidth) out.set("max-width", e.props.maxWidth);
      return out;
    };
    const BOX_ZERO: Record<string, string> = {
      padding: "0px 0px 0px 0px",
      margin: "0px 0px 0px 0px",
      "max-width": "none",
    };
    const dBox = boxOf(el);
    const mBox = boxOf(m);
    for (const k of new Set([...dBox.keys(), ...mBox.keys()])) {
      const dv = dBox.get(k);
      const mv = mBox.get(k);
      if (dv !== mv) final.push([k, mv ?? BOX_ZERO[k]!]);
    }
    if (final.length === 0) continue;
    mobileRules.push(
      `${scope} > ${el.path} { ${final.map(([k, v]) => `${k}: ${v};`).join(" ")} }`,
    );
  }
  let css = rules.join("\n");
  if (mobileRules.length > 0) {
    css += `\n@media (max-width: 767px) {\n${mobileRules.join("\n")}\n}`;
  }
  return { css, hits: rules.length + mobileRules.length, neutralizedCount };
}

// ---- the replay driver ----------------------------------

export async function bakePreservedSections(args: {
  renderedHtml: string;
  cssBundle: string[];
  sections: ReplaySectionInput[];
  /** Build 55C (R6b): the capture's geometry map (live
   *  rects) — the aspect guard's ground truth. Optional:
   *  without it the bake behaves exactly as before. */
  geometryMap?: {
    sec?: string;
    tag: string;
    rect: [number, number, number, number];
  }[];
}): Promise<BakedSectionResult[]> {
  const { chromium } = await import("playwright");
  const html = args.renderedHtml
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<link\b[^>]*rel="stylesheet"[^>]*>/gi, "");
  const styles = args.cssBundle
    .map((css) => `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`)
    .join("\n");
  const doc = html.includes("</head>")
    ? html.replace("</head>", `${styles}</head>`)
    : `<!doctype html><html><head>${styles}</head><body>${html}</body></html>`;
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 975 } });
    await page.setContent(doc, { waitUntil: "load", timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(700);
    const measureFn = `window.__bakeMeasure = ${replayMeasureSection.toString()}`;
    await page.addScriptTag({ content: measureFn });
    const results: BakedSectionResult[] = [];
    for (const s of args.sections) {
      const rootId = s.sourceSectionId
        ? `shopify-section-${s.sourceSectionId}`
        : "";
      if (!rootId) continue;
      const desktop = await page.evaluate(
        (id) =>
          (
            globalThis as unknown as {
              __bakeMeasure: (rootId: string) => SectionMeasure;
            }
          ).__bakeMeasure(id),
        rootId,
      );
      if (!desktop.found) continue;
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(250);
      const mobile = await page.evaluate(
        (id) =>
          (
            globalThis as unknown as {
              __bakeMeasure: (rootId: string) => SectionMeasure;
            }
          ).__bakeMeasure(id),
        rootId,
      );
      await page.setViewportSize({ width: 1440, height: 975 });
      await page.waitForTimeout(150);
      // Build 55C (R6b): aspect guard — where the capture's
      // geometry map (live rects) contradicts the replay's
      // aspect for a media element, the replay is not
      // evidence for that element: un-trust its aspect
      // stamp in BOTH measures (the element then renders
      // at its intrinsic ratio, as it does live).
      if (args.geometryMap && s.sourceSectionId) {
        const mapRects = args.geometryMap
          .filter(
            (e) =>
              (e.tag === "IMG" || e.tag === "VIDEO") &&
              (e.sec === s.sourceSectionId ||
                e.sec === `shopify-section-${s.sourceSectionId}` ||
                (e.sec ?? "").replace(/^shopify-section-/, "") === s.sourceSectionId),
          )
          .map((e) => ({ w: e.rect[2], h: e.rect[3] }));
        if (mapRects.length > 0) {
          for (const measure of [desktop, mobile]) {
            if (!measure.found) continue;
            const bad = untrustedMediaPaths(measure.elements, mapRects);
            for (const el of measure.elements)
              if (bad.has(el.path)) el.mediaArUntrusted = true;
          }
        }
      }
      const { css, hits, neutralizedCount } = buildBakedCss(s.id, desktop, mobile);
      if (css.trim()) {
        results.push({ sectionId: s.id, bakedCss: css, bakeHits: hits, neutralizedCount });
      }
    }
    return results;
  } finally {
    await browser.close();
  }
}
