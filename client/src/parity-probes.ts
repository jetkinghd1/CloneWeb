// Shared parity probes (Handoff 3A, 2026-12-02 — Carbon's
// closing-phase ruling, user-approved).
//
// Diagnosis this replaces: Stage-3 parity kept failing on
// MEASUREMENT artifacts, not clone defects — the source side
// counted page-wide (gallery 294 slides incl. every carousel
// and loop duplicate; 21 videos incl. app widgets) while the
// clone side counted inside its modules (14 / 6), the
// countdown lived in an announcement bar the element search
// never matched (three reports of false parity_countdown
// FAILs), the primary-CTA role picked different controls on
// the two sides, and an offscreen carousel slide's heading
// (negative x) poisoned one section's geometry.
//
// The mechanism: ONE canonical probe semantics, defined here,
// used identically on both sides:
// - app side: this module (the Stage-3 probe serializes
//   parityProbeScan into the verified page, exactly like
//   measureRoleBoxes; rolebox.ts carries the same heading /
//   CTA semantics inline because it is serialized as one
//   function);
// - source side: the Companion's capture.js carries a
//   hand-written ES5 mirror (the role-box 1.8.0 pattern),
//   stamped with the same PROBE_CONTRACT_VERSION. Contract
//   tests pin the two sides to the same constants, markers
//   and fixture outcomes.
//
// The DOM functions are written in the portable subset (page
// globals only, no imports, no setAttribute, manual tree
// walks instead of complex selectors) so they serialize and
// mirror cleanly. `win` is the window-like object providing
// getComputedStyle + innerWidth.

/** The probe-semantics contract shared by the app probes and
 *  the Companion capture. Bumped whenever the shared counting
 *  / picking semantics change; manifests stamp it so a stale
 *  capture is detectable (see BLOCKED_STALE_COMPANION_CAPTURE). */
export const PROBE_CONTRACT_VERSION = "2.1";
// 2.1 (Build 43 amendment, Carbon Q3): the 2.0 core metrics
// are IDENTICAL (reports stay comparable with 120–136); 2.1
// adds the Stage-3B / P0 keys and the GeometryMapDOMAdapter
// transport — source semantics for a 2.0-schema capture are
// now derived server-side by running paritySemanticScan +
// measureRoleBoxes over the raw geometry map
// (client/src/geometry-adapter.ts). Manifests also stamp
// transportVersion "2.0" (Frozen Companion 2.0 transport).

/** The Companion release that first stamps
 *  PROBE_CONTRACT_VERSION + capturedAt under these semantics.
 *  Build 43: Frozen Companion 2.0.0 — the Companion is a dumb
 *  raw sensor (CAPTURE_SCHEMA_V2); the parity derivations that
 *  used to live inside capture.js (semantic scan, role boxes,
 *  countdown cluster) are computed HERE from its geometry map. */
export const CURRENT_COMPANION_VERSION = "2.2.0";

// ---------------------------------------------------------------------
// Timer text — pure string functions (identical on both sides;
// the Companion mirror works on body text because the Stepprs
// timer lives in an announcement bar whose digits are split
// across unit-word spans no element search matches).
// ---------------------------------------------------------------------

export interface TimerCluster {
  raw: string;
  seconds: number;
  format: "HH:MM:SS" | "MM:SS";
}

/** Extract countdown timer clusters from free text: unit-word
 *  form ("18 Hrs : 36 Min : 07 Sec"), colon HH:MM:SS with
 *  optional spaces, and MM:SS. HH:MM:SS matches are masked
 *  before the MM:SS pass so one timer is never counted twice. */
export function extractTimerClusters(text: string): TimerCluster[] {
  const t = String(text || "");
  const found: { at: number; cluster: TimerCluster }[] = [];
  const masked: [number, number][] = [];
  const overlaps = (a: number, b: number) =>
    masked.some(([x, y]) => a < y && b > x);
  let m: RegExpExecArray | null;
  const unitRe =
    /(\d{1,3})\s*(?:hrs?|hours?|h)\s*:?\s*(\d{1,2})\s*(?:mins?|m)\s*:?\s*(\d{1,2})\s*(?:secs?|s)?/gi;
  while ((m = unitRe.exec(t))) {
    found.push({
      at: m.index,
      cluster: {
        raw: m[0].trim(),
        seconds:
          Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]),
        format: "HH:MM:SS",
      },
    });
    masked.push([m.index, m.index + m[0].length]);
  }
  const hmsRe = /(\d{1,3})\s*:\s*(\d{2})\s*:\s*(\d{2})/g;
  while ((m = hmsRe.exec(t))) {
    if (overlaps(m.index, m.index + m[0].length)) continue;
    found.push({
      at: m.index,
      cluster: {
        raw: m[0].trim(),
        seconds:
          Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]),
        format: "HH:MM:SS",
      },
    });
    masked.push([m.index, m.index + m[0].length]);
  }
  const msRe = /(\d{1,2})\s*:\s*(\d{2})/g;
  while ((m = msRe.exec(t))) {
    if (overlaps(m.index, m.index + m[0].length)) continue;
    found.push({
      at: m.index,
      cluster: {
        raw: m[0].trim(),
        seconds: Number(m[1]) * 60 + Number(m[2]),
        format: "MM:SS",
      },
    });
    masked.push([m.index, m.index + m[0].length]);
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.cluster);
}

/** True when a same-format timer cluster DECREASED between
 *  two text samples — the tick evidence for a timer found in
 *  body text (element text may be split across spans). */
export function timerTickBetween(text0: string, text1: string): boolean {
  const a = extractTimerClusters(text0);
  const b = extractTimerClusters(text1);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i]!.format === b[i]!.format && b[i]!.seconds < a[i]!.seconds)
      return true;
  }
  return false;
}

// ---------------------------------------------------------------------
// DOM probes — portable subset. Every helper is duplicated
// inside parityProbeScan (which must be one serializable
// function); the standalone exports exist for the role-box
// pickers' contract tests and direct app-side use.
// ---------------------------------------------------------------------

function ppClass(el: any): string {
  try {
    return String(
      (el && (el.className && typeof el.className === "string"
        ? el.className
        : el.getAttribute
          ? el.getAttribute("class") || ""
          : "")) || "",
    );
  } catch (e) {
    return "";
  }
}
function ppHasClass(el: any, token: string): boolean {
  return (" " + ppClass(el) + " ").indexOf(" " + token + " ") >= 0;
}
function ppAttr(el: any, name: string): string {
  try {
    return String((el && el.getAttribute && el.getAttribute(name)) || "");
  } catch (e) {
    return "";
  }
}
function ppVisible(el: any, win: any): boolean {
  if (!el || !el.getBoundingClientRect) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  try {
    const cs = win.getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden";
  } catch (e) {
    return true;
  }
}
function ppWalk(root: any, fn: (el: any) => void): void {
  const kids = (root && root.children) || [];
  for (let i = 0; i < kids.length; i++) {
    fn(kids[i]);
    ppWalk(kids[i], fn);
  }
}
function ppClosest(el: any, pred: (n: any) => boolean, stopAt?: any): any {
  let n = el;
  while (n && n !== stopAt) {
    if (pred(n)) return n;
    n = n.parentElement;
  }
  return null;
}

/** Loop-clone subtree (Splide/Swiper/Slick duplicate slides):
 *  measurement poison — the same media rendered twice for a
 *  seamless loop. Always excluded from scoped counts. */
export function isLoopCloneEl(el: any): boolean {
  return !!ppClosest(el, (n) => {
    if (
      ppHasClass(n, "swiper-slide-duplicate") ||
      ppHasClass(n, "slick-cloned") ||
      ppAttr(n, "data-clone") !== ""
    )
      return true;
    // Build 58 (B2): the role-box probe's clone tokens —
    // Splide's runtime clones carry a class token ending
    // in --clone (splide__slide--clone) and aria-hidden.
    // Both probes must agree on what a loop clone is.
    const toks = ppClass(n).split(/\s+/);
    for (const t of toks) if (t && t.endsWith("--clone")) return true;
    return ppAttr(n, "aria-hidden") === "true" && toks.some((t) => /slide/i.test(t));
  });
}

/** Third-party app widget subtree (review apps and friends):
 *  the clone represents these as app_slot placeholders, so
 *  their media never enters scoped parity counts. Signature
 *  list matches the Conservation-of-Mass app_slot rule. */
export function isAppSlotEl(el: any): boolean {
  return !!ppClosest(el, (n) => {
    const sig = (ppAttr(n, "id") + " " + ppClass(n)).toLowerCase();
    return (
      /jdgm|judgeme|loox|okendo|stamped|yotpo/.test(sig) ||
      ppAttr(n, "data-app-slot") !== ""
    );
  });
}

/** Media identity for dedupe: query/hash stripped (CDN size
 *  params differ per render), protocol-relative normalized. */
export function normalizeProbeUrl(u: string): string {
  let s = String(u || "").trim();
  if (s.indexOf("//") === 0) s = "https:" + s;
  const cut = s.search(/[?#]/);
  if (cut > 0) s = s.slice(0, cut);
  return s;
}

function ppIsExcludedCta(el: any): boolean {
  const text = String((el && el.textContent) || "").trim();
  const label = (
    ppAttr(el, "aria-label") +
    " " +
    ppAttr(el, "name") +
    " " +
    text
  ).toLowerCase();
  if (
    ppAttr(el, "data-color-option") !== "" ||
    ppAttr(el, "data-size-option") !== "" ||
    ppAttr(el, "data-swatch") !== "" ||
    ppClosest(el, (n) => ppHasClass(n, "swatch"))
  )
    return true; // variant swatch, not a conversion action
  if (
    text === "+" ||
    text === "-" ||
    text === "−" ||
    /quantity|increase|decrease/.test(label)
  )
    return true; // quantity stepper
  if (/size chart|size guide/.test(label)) return true; // dialog trigger
  if (
    ppClosest(
      el,
      (n) =>
        /shopify-payment-button|dynamic-checkout/.test(
          (ppAttr(n, "id") + " " + ppClass(n)).toLowerCase(),
        ) || ppAttr(n, "data-shopify-pay") !== "",
    ) ||
    /shop pay|paypal|apple pay|g pay/.test(label)
  )
    return true; // express checkout rail
  return false;
}

/** THE primary conversion CTA of a buy box (shared pick):
 *  a visible submit of the /cart/add form (or a [name="add"]
 *  control) first; a conversion-named button/link second.
 *  Swatches, quantity steppers, size-chart triggers and
 *  express-checkout buttons are never the pick. */
export function pickPrimaryConversionCta(root: any, win: any): any {
  const candidates: any[] = [];
  ppWalk(root, (el) => {
    const tag = String(el.tagName || "");
    if (tag === "BUTTON" || tag === "INPUT" || tag === "A")
      candidates.push(el);
  });
  const usable = (el: any) =>
    ppVisible(el, win) && !el.disabled && !ppIsExcludedCta(el);
  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    if (!usable(el)) continue;
    const form = ppClosest(
      el,
      (n) =>
        String(n.tagName || "") === "FORM" &&
        ppAttr(n, "action").indexOf("/cart/add") >= 0,
    );
    const type = ppAttr(el, "type").toLowerCase();
    if (
      form &&
      (ppAttr(el, "name") === "add" || type === "submit" || type === "")
    )
      return el;
  }
  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    if (usable(el) && ppAttr(el, "name") === "add") return el;
  }
  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    if (
      usable(el) &&
      /add to cart|buy now/i.test(String(el.textContent || ""))
    )
      return el;
  }
  return null;
}

/** The section heading pick (shared): the first VISIBLE
 *  h1–h3 that is actually on screen horizontally — an
 *  offscreen carousel slide's heading (rect fully left of
 *  the viewport, the 854b8c46 negative-x case), an
 *  aria-hidden element, or a loop-clone's heading is not the
 *  section's heading. */
export function pickSectionHeading(sec: any, win: any): any {
  const vw = win && typeof win.innerWidth === "number" ? win.innerWidth : 0;
  let pick: any = null;
  ppWalk(sec, (el) => {
    if (pick) return;
    const tag = String(el.tagName || "");
    if (tag !== "H1" && tag !== "H2" && tag !== "H3") return;
    if (!ppVisible(el, win)) return;
    const r = el.getBoundingClientRect();
    if (vw > 0 && (r.right <= 0 || r.left >= vw)) return;
    if (
      ppClosest(
        el,
        (n) => ppAttr(n, "aria-hidden") === "true",
        sec.parentElement,
      )
    )
      return;
    if (isLoopCloneEl(el)) return;
    pick = el;
  });
  return pick;
}

// ---------------------------------------------------------------------
// The scoped scan — ONE serializable function. Runs on the
// source page (Companion mirror, mode "source": regions keyed
// by shopify section id) and on the clone (Stage-3 probe,
// mode "clone": regions keyed by data-csp-module). Counting
// definitions are identical; only the region key differs.
// ---------------------------------------------------------------------

export interface ParityScanRegion {
  region: string;
  kind: string;
  count: number;
  /** Accordion regions only (Build 52, B52-B7): the region's
   *  own heading marks it as an FAQ region ("Frequently Asked
   *  Questions") even when its section id carries no "faq"
   *  substring (Dawn's collapsible_content sections) — the
   *  zone classifier needs the heading evidence, not just the
   *  id text. */
  headingFaq?: boolean;
}
/**
 * Build 53 (Carbon iii): the SERVER-SIDE accordion-region
 * derivation over a capture's renderedHtml — the same
 * classification the live scan applies (a region is FAQ
 * when its own heading says so, or an item's summary ends
 * with "?"; everything else is a disclosure), keyed by the
 * shopify-section id so the keys match the semantic scan's
 * region keyspace exactly. The Companion's capture-era
 * accordion observation recorded itemCount but NO regions
 * on every benchmark (regions [] across the Vault), and
 * the geometry map never recorded the FAQ sections'
 * <details> — so the stored field could never feed the
 * zoning/count checks. This derivation is the single
 * producer: verify-time enrichment consumes it, and its
 * classification rules are the same ones the draft
 * extractor applies on the same HTML (actions.ts FAQ
 * boundary), so build-time and verify-time cannot drift.
 * Chrome sections (header/footer/announcement/popup/
 * drawer) are skipped, as the live scan skips them.
 */
export function deriveAccordionRegionsFromHtml(
  html: string,
): ParityScanRegion[] {
  if (!html) return [];
  const starts: { id: string; at: number }[] = [];
  for (const m of html.matchAll(/<(?:section|div)[^>]*\bid="(shopify-section-[^"]+)"/g)) {
    if (m.index !== undefined && m[1]) starts.push({ id: m[1], at: m.index });
  }
  const textOf = (frag: string): string =>
    frag
      .replace(/<[^>]+>/g, " ")
      .replace(/&[a-z#0-9]+;/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  const regions: ParityScanRegion[] = [];
  for (let i = 0; i < starts.length; i++) {
    const cur = starts[i];
    if (!cur) continue;
    if (/header|footer|announcement|popup|drawer/i.test(cur.id)) continue;
    const chunk = html.slice(cur.at, starts[i + 1]?.at ?? html.length);
    const headingM = chunk.match(/<h[123][^>]*>([\s\S]*?)<\/h[123]>/i);
    const heading = headingM?.[1] ? textOf(headingM[1]) : "";
    const headingFaq = /frequently asked questions|\bfaq\b/i.test(heading);
    let faq = 0;
    let disclosure = 0;
    for (const sm of chunk.matchAll(/<summary[^>]*>([\s\S]*?)<\/summary>/gi)) {
      const t = sm[1] ? textOf(sm[1]) : "";
      if (headingFaq || t.endsWith("?")) faq++;
      else disclosure++;
    }
    // ARIA accordions (buttons toggling panels, no
    // <details>): counted like the live scan counts them —
    // the discriminator is aria-controls (a button that
    // names the panel it toggles), which form controls and
    // summary-inlined buttons do not carry.
    for (const bm of chunk.matchAll(/<button[^>]*aria-expanded="[^"]*"[^>]*aria-controls="[^"]*"[^>]*>([\s\S]*?)<\/button>/gi)) {
      const t = bm[1] ? textOf(bm[1]) : "";
      if (!t) continue;
      if (headingFaq || t.endsWith("?")) faq++;
      else disclosure++;
    }
    if (faq > 0)
      regions.push({ region: cur.id, kind: "faq", count: faq, headingFaq });
    if (disclosure > 0)
      regions.push({ region: cur.id, kind: "disclosure", count: disclosure, headingFaq });
  }
  return regions;
}

export interface ParityScan {
  buyBoxFound: boolean;
  gallery: { count: number; via: "dots" | "slides" | "media" | "none" };
  accordions: { total: number; regions: ParityScanRegion[] };
  videos: { total: number; regions: ParityScanRegion[] };
}

export function parityProbeScan(root: any, win: any, mode: string): ParityScan {
  function cls(el: any): string {
    try {
      return String(
        (el && (typeof el.className === "string" ? el.className : el.getAttribute ? el.getAttribute("class") || "" : "")) || "",
      );
    } catch (e) {
      return "";
    }
  }
  function hasC(el: any, token: string): boolean {
    return (" " + cls(el) + " ").indexOf(" " + token + " ") >= 0;
  }
  function attr(el: any, name: string): string {
    try {
      return String((el && el.getAttribute && el.getAttribute(name)) || "");
    } catch (e) {
      return "";
    }
  }
  function vis(el: any): boolean {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    try {
      const cs = win.getComputedStyle(el);
      return cs.display !== "none" && cs.visibility !== "hidden";
    } catch (e) {
      return true;
    }
  }
  function walk(node: any, fn: (el: any) => void): void {
    const kids = (node && node.children) || [];
    for (let i = 0; i < kids.length; i++) {
      fn(kids[i]);
      walk(kids[i], fn);
    }
  }
  function closestUp(el: any, pred: (n: any) => boolean): any {
    let n = el;
    while (n) {
      if (pred(n)) return n;
      n = n.parentElement;
    }
    return null;
  }
  function loopClone(el: any): boolean {
    return !!closestUp(el, (n) => {
      if (attr(n, "data-clone") !== "") return true;
      const tokens = cls(n).split(/\s+/);
      for (const t of tokens) {
        if (
          t === "swiper-slide-duplicate" ||
          t === "slick-cloned" ||
          t === "cloned" ||
          t.endsWith("--clone")
        )
          return true;
      }
      return false;
    });
  }
  function appSlot(el: any): boolean {
    return !!closestUp(el, (n) => {
      const sig = (attr(n, "id") + " " + cls(n)).toLowerCase();
      return /jdgm|judgeme|loox|okendo|stamped|yotpo/.test(sig) || attr(n, "data-app-slot") !== "";
    });
  }
  function normUrl(u: string): string {
    let s = String(u || "").trim();
    if (s.indexOf("//") === 0) s = "https:" + s;
    const cut = s.search(/[?#]/);
    if (cut > 0) s = s.slice(0, cut);
    return s;
  }
  function regionKeyOf(el: any): string {
    if (mode === "clone") {
      const m = closestUp(el, (n) => attr(n, "data-csp-module") !== "");
      return m ? attr(m, "data-csp-module") : "(no-module)";
    }
    const s = closestUp(
      el,
      (n) => attr(n, "id").indexOf("shopify-section-") === 0,
    );
    return s ? attr(s, "id").slice("shopify-section-".length) : "(no-section)";
  }
  function regionElOf(el: any): any {
    if (mode === "clone")
      return closestUp(el, (n) => attr(n, "data-csp-module") !== "");
    return closestUp(el, (n) => attr(n, "id").indexOf("shopify-section-") === 0);
  }
  function bestMediaUrl(el: any): string {
    const tag = String(el.tagName || "");
    if (tag === "IMG") {
      const src = attr(el, "src");
      if (!src || src.indexOf("data:") === 0) {
        const lazy =
          attr(el, "data-src") ||
          attr(el, "data-original") ||
          attr(el, "data-lazy-src");
        if (lazy) return normUrl(lazy);
      }
      return normUrl(src);
    }
    if (tag === "VIDEO")
      return normUrl(
        attr(el, "src") || (el as any).currentSrc || attr(el, "poster"),
      );
    return "";
  }
  function firstMediaUrl(el: any): string {
    let url = bestMediaUrl(el);
    if (url) return url;
    walk(el, (d) => {
      if (url) return;
      const u = bestMediaUrl(d);
      if (u) url = u;
    });
    return url;
  }
  function distinctMediaCount(scope: any): number {
    const seen: Record<string, boolean> = {};
    let n = 0;
    walk(scope, (el) => {
      const tag = String(el.tagName || "");
      if (tag !== "IMG" && tag !== "VIDEO") return;
      if (loopClone(el)) return;
      const u = bestMediaUrl(el);
      if (!u || seen[u]) return;
      seen[u] = true;
      n++;
    });
    return n;
  }
  function sectionAncestorOf(el: any): any {
    return closestUp(
      el,
      (n) =>
        String(n.tagName || "") === "SECTION" ||
        attr(n, "id").indexOf("shopify-section-") === 0 ||
        attr(n, "data-csp-module") !== "",
    );
  }
  // --- buy box root (Handoff 3B, Việc 4a): the previous
  // first-form + first-media-rich-ancestor climb was unstable
  // on real theme DOMs — it overshot into page-wide containers
  // on the fixture (69 "slides") and undershot to a single
  // media on the live page (count 1, present:false). The buy
  // box is a SECTION-level construct: among ALL /cart/add
  // forms, take each form's section ancestor and pick the one
  // holding the most DISTINCT media URLs — the buy-box section
  // is the media-richest form-bearing section on a product
  // page. Fallbacks keep the old behaviour when no form has a
  // section ancestor (plain climb), then the CTA's section.
  function buyBoxRoot(): any {
    const forms: any[] = [];
    walk(root, (el) => {
      if (
        String(el.tagName || "") === "FORM" &&
        attr(el, "action").indexOf("/cart/add") >= 0
      )
        forms.push(el);
    });
    let best: any = null;
    let bestScore = -1;
    const seenSections: any[] = [];
    for (const f of forms) {
      const sec = sectionAncestorOf(f);
      if (!sec || seenSections.indexOf(sec) >= 0) continue;
      seenSections.push(sec);
      const score = distinctMediaCount(sec);
      if (score > bestScore) {
        bestScore = score;
        best = sec;
      }
    }
    if (best) return best;
    let anchor: any = forms.length ? forms[0] : null;
    if (!anchor) {
      // conversion-named control as the anchor (clone pages
      // carry no /cart/add form in the standalone render)
      walk(root, (el) => {
        if (anchor) return;
        const tag = String(el.tagName || "");
        if (
          (tag === "BUTTON" || tag === "A") &&
          /add to cart|buy now/i.test(String(el.textContent || "")) &&
          vis(el)
        )
          anchor = el;
      });
    }
    if (!anchor) return null;
    const secOfAnchor = sectionAncestorOf(anchor);
    if (secOfAnchor) return secOfAnchor;
    // Build 47 (M4a): NO page-wide fallback. The old climb
    // ("first ancestor holding >= 4 media") overshot into
    // page containers on real themes — on the vault path
    // it counted every carousel on the page as the buy-box
    // gallery (294 "slides"). A buy box that cannot be
    // anchored to a section is UNMEASURED, and the parity
    // layer says so (capture_suspect), instead of inventing
    // a count.
    return null;
  }
  function galleryCount(scope: any): { count: number; via: "dots" | "slides" | "media" | "none" } {
    if (!scope) return { count: 0, via: "none" };
    let dots = 0;
    walk(scope, (el) => {
      if (loopClone(el)) return;
      const tag = String(el.tagName || "");
      const isDot =
        attr(el, "data-gallery-dot") !== "" ||
        hasC(el, "splide__pagination__page") ||
        hasC(el, "swiper-pagination-bullet") ||
        (tag === "BUTTON" &&
          !!closestUp(el, (n) => /pagination/i.test(cls(n))));
      if (isDot) {
        try {
          const cs = win.getComputedStyle(el);
          if (cs.display === "none") return;
          // Build 50 (B50-B7): a dot inside a display:none
          // ANCESTOR (the gallery's mobile pagination set at
          // desktop width, and vice versa) still computes its
          // OWN display as non-none — the old check counted
          // both sets (FeetyFirst clone: 16 counted vs 8
          // painted). No layout boxes = not painted = not
          // counted, on either side of the parity scan.
          if (
            typeof el.getClientRects === "function" &&
            el.getClientRects().length === 0
          )
            return;
        } catch (e) {
          /* unreadable style — count it */
        }
        dots++;
      }
    });
    if (dots >= 2) return { count: dots, via: "dots" };
    // Leaf-most slides (Handoff 3B, Việc 4a): /slide/i matches
    // CONTAINERS too (product-media-slider, media-list…) — the
    // old count deduped a container and its items into one key
    // and overshot. A slide element with no slide-matching
    // DESCENDANT is a real slide; dedupe those by media URL.
    const slideEls: any[] = [];
    walk(scope, (el) => {
      if (loopClone(el)) return;
      const tag = String(el.tagName || "");
      if (
        /slide/i.test(cls(el)) ||
        attr(el, "data-slide") !== "" ||
        tag === "SWIPER-SLIDE"
      )
        slideEls.push(el);
    });
    const leafSlides = slideEls.filter((el) => {
      let hasSlideDescendant = false;
      walk(el, (d) => {
        if (d !== el && slideEls.indexOf(d) >= 0) hasSlideDescendant = true;
      });
      return !hasSlideDescendant;
    });
    const seen: Record<string, boolean> = {};
    let slides = 0;
    for (const el of leafSlides) {
      const key = firstMediaUrl(el) || "el:" + slides;
      if (seen[key]) continue;
      seen[key] = true;
      slides++;
    }
    if (slides >= 2) return { count: slides, via: "slides" };
    // Media-column fallback: themes whose gallery items carry
    // no slide classes at all — anchor on the largest image in
    // scope, climb to the direct child of scope on its chain
    // (the media column), count distinct media URLs inside it.
    let biggest: any = null;
    let biggestArea = 0;
    walk(scope, (el) => {
      if (String(el.tagName || "") !== "IMG" || loopClone(el)) return;
      try {
        const r = el.getBoundingClientRect();
        if (r.width >= 40 && r.height >= 40 && r.width * r.height > biggestArea) {
          biggestArea = r.width * r.height;
          biggest = el;
        }
      } catch (e) {
        /* no layout in this environment */
      }
    });
    if (biggest) {
      let col: any = biggest;
      while (col.parentElement && col.parentElement !== scope)
        col = col.parentElement;
      // Flat structures (gallery items are direct children of
      // the section): the "column" is the scope itself — a
      // buy-box section's media are overwhelmingly its gallery.
      if (String(col.tagName || "") === "IMG" || String(col.tagName || "") === "VIDEO")
        col = scope;
      const n = distinctMediaCount(col);
      if (n >= 2) return { count: n, via: "media" };
    }
    return { count: slides, via: slides > 0 ? "slides" : "none" };
  }
  function inChrome(el: any): boolean {
    // Theme chrome (header/footer/nav) is outside the product
    // template's scope on BOTH sides (Handoff 3B, Việc 4c: the
    // report-131 "4 extra source disclosures" were exactly the
    // header's 2 + the footer's 2).
    return !!closestUp(el, (n) => {
      const t = String(n.tagName || "");
      return t === "HEADER" || t === "FOOTER" || t === "NAV";
    });
  }
  function accordionRegions(): { total: number; regions: ParityScanRegion[] } {
    // Per-(region, kind) counting (Handoff 3B, Việc 4c): the
    // old per-region single-kind classification masked buy-box
    // disclosures inside an FAQ-classified region (and vice
    // versa). Each region now picks its dominant PATTERN
    // (details when any exist, else aria items — the same
    // either/or the legacy counter used, so a details+aria
    // pair for one item never double-counts), then classifies
    // EACH item: faq when the region's heading says FAQ or the
    // item's own summary ends with "?", else disclosure.
    const byRegion: Record<
      string,
      {
        el: any;
        headingFaq: boolean | null;
        details: { faq: number; disclosure: number };
        aria: { faq: number; disclosure: number };
      }
    > = {};
    const recOf = (el: any) => {
      const key = regionKeyOf(el);
      let rec = byRegion[key];
      if (!rec) {
        rec = byRegion[key] = {
          el: regionElOf(el),
          headingFaq: null,
          details: { faq: 0, disclosure: 0 },
          aria: { faq: 0, disclosure: 0 },
        };
      }
      if (rec.headingFaq === null) {
        let headingText = "";
        if (rec.el) {
          walk(rec.el, (d) => {
            if (headingText) return;
            const tag = String(d.tagName || "");
            if (tag === "H1" || tag === "H2" || tag === "H3")
              headingText = String(d.textContent || "");
          });
        }
        rec.headingFaq = /frequently asked questions|\bfaq\b/i.test(headingText);
      }
      return rec;
    };
    const bump = (el: any, pattern: "details" | "aria") => {
      if (inChrome(el)) return;
      const rec = recOf(el);
      let summaryText = "";
      if (pattern === "details") {
        const kids = el.children || [];
        for (let i = 0; i < kids.length; i++)
          if (String(kids[i].tagName || "") === "SUMMARY")
            summaryText = String(kids[i].textContent || "");
      } else {
        summaryText = String(el.textContent || "");
      }
      const kind =
        rec.headingFaq || /\?\s*$/.test(summaryText.trim())
          ? "faq"
          : "disclosure";
      rec[pattern][kind]++;
    };
    walk(root, (el) => {
      const tag = String(el.tagName || "");
      if (tag === "DETAILS") bump(el, "details");
      else if (attr(el, "aria-expanded") !== "") bump(el, "aria");
    });
    const regions: ParityScanRegion[] = [];
    let total = 0;
    for (const key of Object.keys(byRegion)) {
      const rec = byRegion[key]!;
      const pattern = rec.details.faq + rec.details.disclosure > 0
        ? rec.details
        : rec.aria;
      for (const kind of ["faq", "disclosure"] as const) {
        const count = pattern[kind];
        if (count === 0) continue;
        regions.push({
          region: key,
          kind,
          count,
          ...(rec.headingFaq === true ? { headingFaq: true } : {}),
        });
        total += count;
      }
    }
    regions.sort((a, b) =>
      a.region === b.region
        ? a.kind < b.kind
          ? -1
          : 1
        : a.region < b.region
          ? -1
          : 1,
    );
    return { total, regions };
  }
  function videoRegions(): { total: number; regions: ParityScanRegion[] } {
    const seen: Record<string, boolean> = {};
    const byRegion: Record<string, number> = {};
    walk(root, (el) => {
      if (String(el.tagName || "") !== "VIDEO") return;
      if (loopClone(el) || appSlot(el) || inChrome(el)) return;
      const url = normUrl(
        attr(el, "src") || (el as any).currentSrc || attr(el, "poster"),
      );
      if (url) {
        if (seen[url]) return;
        seen[url] = true;
      }
      const key = regionKeyOf(el);
      byRegion[key] = (byRegion[key] || 0) + 1;
    });
    const regions: ParityScanRegion[] = [];
    let total = 0;
    for (const key of Object.keys(byRegion)) {
      regions.push({ region: key, kind: "video", count: byRegion[key]! });
      total += byRegion[key]!;
    }
    regions.sort((a, b) => (a.region < b.region ? -1 : 1));
    return { total, regions };
  }
  const bb = buyBoxRoot();
  return {
    buyBoxFound: !!bb,
    gallery: galleryCount(bb),
    accordions: accordionRegions(),
    videos: videoRegions(),
  };
}

// ---------------------------------------------------------------------
// Semantic scan (PROBE_CONTRACT_VERSION "2.0", Handoff 4B WS3) —
// the Stage 3B visual-semantics measurement. The numeric parity
// scan above counts constructs; this scan records the page's
// SEMANTIC layout identically on both sides so verification can
// assert meaning, not just counts: section order (by heading
// anchors), per-region content identity (media + repeating-card
// counts), card topology (cards per first row), and the buy-box
// region's VISIBLE media identity set. Media identity is a
// filename-stem key: source URLs key by their filename stem;
// clone blob tokens ("./blobs/<base64url(key)>") decode to a
// key that keeps the source filename (truncated, re-extensioned)
// — the same identity semantics findImgTag already uses.
// ---------------------------------------------------------------------

export interface SemanticRegion {
  key: string;
  heading: string;
  media: number;
  mediaKeys: string[];
  firstMediaKey: string;
  cards: number;
  firstRow: number;
  /** Build 52 (B52-B8): DISTINCT-content card counts — the
   *  winning group's members deduped by their text+media
   *  fingerprint. Carousel/marquee rails clone their cards in
   *  the DOM for looping (the source's 23 "Built for All
   *  Purposes" cards are ~7 unique activities), so the raw
   *  group size compares DOM duplication, not content; the
   *  identity/topology assertions compare these instead.
   *  cardTexts stays raw — the CLONED_REPEATER_CARDS P0 reads
   *  its duplicates. */
  cardsDistinct?: number;
  firstRowDistinct?: number;
  /** FNV hashes of the winning card group's members' text
   *  (title+body fingerprint) — the CLONED_REPEATER_CARDS P0
   *  compares clone duplication against source distinctness
   *  (AGENTS.md §12). */
  cardTexts: string[];
}
export interface SemanticScan {
  order: string[];
  regions: SemanticRegion[];
  buyBoxKey: string;
}

/** Filename-stem identity key for a media URL (exported for
 *  the assertion layer + contract tests). */
export function mediaStemKey(u: string): string {
  let s = String(u || "").trim();
  const cut = s.search(/[?#]/);
  if (cut > 0) s = s.slice(0, cut);
  const seg = s.split("/").pop() || "";
  return seg.replace(/\.[a-z0-9]+$/i, "").toLowerCase();
}

/** Cross-side media identity: stems match exactly, or by
 *  prefix when both are long enough (mirror truncation). */
export function mediaKeysMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 12 && b.length >= 12)
    return a.indexOf(b) === 0 || b.indexOf(a) === 0;
  return false;
}

export function paritySemanticScan(
  root: any,
  win: any,
  mode: string,
): SemanticScan {
  function cls(el: any): string {
    try {
      return String(
        (el && (typeof el.className === "string" ? el.className : el.getAttribute ? el.getAttribute("class") || "" : "")) || "",
      );
    } catch (e) {
      return "";
    }
  }
  function attr(el: any, name: string): string {
    try {
      return String((el && el.getAttribute && el.getAttribute(name)) || "");
    } catch (e) {
      return "";
    }
  }
  function vis(el: any): boolean {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    try {
      const cs = win.getComputedStyle(el);
      return cs.display !== "none" && cs.visibility !== "hidden";
    } catch (e) {
      return true;
    }
  }
  function walk(node: any, fn: (el: any) => void): void {
    const kids = (node && node.children) || [];
    for (let i = 0; i < kids.length; i++) {
      fn(kids[i]);
      walk(kids[i], fn);
    }
  }
  function closestUp(el: any, pred: (n: any) => boolean): any {
    let n = el;
    while (n) {
      if (pred(n)) return n;
      n = n.parentElement;
    }
    return null;
  }
  // Build 58 (B2) serialization fix: this scan is
  // serialized into the verified page (verification-probe
  // injects paritySemanticScan.toString()), so it may only
  // use its own locals — the exported isLoopCloneEl is a
  // module-level function and is NOT in scope there (the
  // probe gate caught exactly that: 'isLoopCloneEl is not
  // defined'). This local twin implements the identical
  // test with the scan's own helpers; keep the two in sync.
  function isLoopClone(el: any): boolean {
    return !!closestUp(el, (n: any) => {
      const toks = cls(n).split(/\s+/).filter(Boolean);
      if (
        toks.indexOf("swiper-slide-duplicate") >= 0 ||
        toks.indexOf("slick-cloned") >= 0 ||
        attr(n, "data-clone") !== ""
      )
        return true;
      for (const t of toks) if (t.endsWith("--clone")) return true;
      return (
        attr(n, "aria-hidden") === "true" &&
        toks.some((t: string) => /slide/i.test(t))
      );
    });
  }
  function normUrl(u: string): string {
    let s = String(u || "").trim();
    if (s.indexOf("//") === 0) s = "https:" + s;
    const cut = s.search(/[?#]/);
    if (cut > 0) s = s.slice(0, cut);
    return s;
  }
  function decodeBlobToken(u: string): string {
    const i = u.indexOf("blobs/");
    if (i < 0) return "";
    let tok = u.slice(i + 6);
    const cut = tok.search(/[?#"\s)]/);
    if (cut > 0) tok = tok.slice(0, cut);
    if (!/^[A-Za-z0-9_-]+$/.test(tok)) return "";
    try {
      let b64 = tok.replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      const atobFn =
        (win && win.atob) || (globalThis as any).atob;
      if (typeof atobFn !== "function") return "";
      const bin = atobFn(b64);
      try {
        return decodeURIComponent(
          bin
            .split("")
            .map(
              (c: string) =>
                "%" + ("00" + c.charCodeAt(0)).slice(-2),
            )
            .join(""),
        );
      } catch (e2) {
        return bin;
      }
    } catch (e) {
      return "";
    }
  }
  function mediaKeyOf(u: string): string {
    // NOTE: the stem logic is inlined here (not the exported
    // mediaStemKey) — this function is serialized into the
    // verified page, so it may only use its own locals.
    const decoded = decodeBlobToken(u);
    let t = String(decoded || u).trim();
    const cut = t.search(/[?#]/);
    if (cut > 0) t = t.slice(0, cut);
    const seg = t.split("/").pop() || "";
    return seg.replace(/\.[a-z0-9]+$/i, "").toLowerCase();
  }
  function textHash(t: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < t.length; i++) {
      h ^= t.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, "0");
  }
  function bestMediaUrl(el: any): string {
    const tag = String(el.tagName || "");
    if (tag === "IMG") {
      const src = attr(el, "src");
      if (!src || src.indexOf("data:") === 0) {
        const lazy =
          attr(el, "data-src") ||
          attr(el, "data-original") ||
          attr(el, "data-lazy-src");
        if (lazy) return normUrl(lazy);
      }
      return normUrl(src);
    }
    if (tag === "VIDEO")
      return normUrl(
        attr(el, "src") || (el as any).currentSrc || attr(el, "poster"),
      );
    return "";
  }
  function isRootSelf(el: any): boolean {
    if (mode === "clone") return attr(el, "data-csp-module") !== "";
    return attr(el, "id").indexOf("shopify-section-") === 0;
  }
  function keyOfRoot(el: any): string {
    if (mode === "clone") return attr(el, "data-csp-module");
    return attr(el, "id").slice("shopify-section-".length);
  }
  function regionRootOf(el: any): any {
    return closestUp(el, (n) => isRootSelf(n));
  }
  // Region roots in DOM order (outermost only).
  const roots: any[] = [];
  walk(root, (el) => {
    if (!isRootSelf(el)) return;
    let nested = false;
    let n = el.parentElement;
    while (n) {
      if (isRootSelf(n)) {
        nested = true;
        break;
      }
      n = n.parentElement;
    }
    if (!nested) roots.push(el);
  });
  // Buy box: the /cart/add form's section holding the most
  // distinct media (same rule as parityProbeScan), mapped to
  // its region root; fallback: the conversion CTA's region.
  let buyBoxEl: any = null;
  {
    const forms: any[] = [];
    walk(root, (el) => {
      if (
        String(el.tagName || "") === "FORM" &&
        attr(el, "action").indexOf("/cart/add") >= 0
      )
        forms.push(el);
    });
    let bestScore = -1;
    const seenSecs: any[] = [];
    for (const f of forms) {
      const sec = closestUp(
        f,
        (n) =>
          String(n.tagName || "") === "SECTION" ||
          attr(n, "id").indexOf("shopify-section-") === 0 ||
          attr(n, "data-csp-module") !== "",
      );
      if (!sec || seenSecs.indexOf(sec) >= 0) continue;
      seenSecs.push(sec);
      const seen: Record<string, boolean> = {};
      let score = 0;
      walk(sec, (d) => {
        const u = bestMediaUrl(d);
        if (u && !seen[u]) {
          seen[u] = true;
          score++;
        }
      });
      if (score > bestScore) {
        bestScore = score;
        buyBoxEl = sec;
      }
    }
    if (!buyBoxEl) {
      walk(root, (el) => {
        if (buyBoxEl) return;
        const tag = String(el.tagName || "");
        if (
          (tag === "BUTTON" || tag === "A") &&
          /add to cart|buy now/i.test(String(el.textContent || "")) &&
          vis(el)
        )
          buyBoxEl = el;
      });
    }
  }
  const buyBoxRoot = buyBoxEl ? regionRootOf(buyBoxEl) : null;
  const buyBoxKey = buyBoxRoot ? keyOfRoot(buyBoxRoot) : "";
  const regions: SemanticRegion[] = [];
  const order: string[] = [];
  for (const r of roots) {
    const key = keyOfRoot(r);
    if (order.indexOf(key) < 0) order.push(key);
    const isBuyBox = buyBoxRoot === r;
    let heading = "";
    walk(r, (d) => {
      if (heading) return;
      const tag = String(d.tagName || "");
      if (tag === "H1" || tag === "H2" || tag === "H3")
        heading = String(d.textContent || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 80);
    });
    // Media identity: distinct stem keys in DOM order. In the
    // buy-box region only VISIBLE media count — the variant
    // partition lives there (hidden slides are other variants'
    // sets, on the source as much as on the clone).
    const keys: string[] = [];
    walk(r, (d) => {
      const tag = String(d.tagName || "");
      if (tag !== "IMG" && tag !== "VIDEO") return;
      if (isBuyBox && !vis(d)) return;
      // Build 58 (B2): region media identity counts CONTENT
      // media, not chrome — thumbnail-strip duplicates and
      // payment/trust icons (<=64px on both axes) are the
      // same files re-rendered small (Steppillow's buy box:
      // 3 gallery files existing only as 50px thumbs inside
      // the section read as 12 region media vs the clone's
      // 9 slides). Both sides apply the same floor.
      try {
        const rr = d.getBoundingClientRect();
        if (rr && rr.width <= 64 && rr.height <= 64 && rr.width > 0) return;
      } catch (e) {
        /* no layout — keep the medium */
      }
      // Build 58 (B2/B4): the buy-box media set is the
      // AT-REST DOM set on both sides. The Build 52
      // horizontal-viewport exclusion (report 165's era,
      // when the clone carried only the displayed variant's
      // slides) became the asymmetry itself once the clone
      // gallery carried the full set: the live clone probe
      // culled off-window track slides (media 2-3) while the
      // source-side geometry derivation — whose rects are
      // page coordinates, where the same exclusion cannot
      // bite the same way — counted the full set (11-16),
      // failing region_content_identity on all four
      // benchmark buy boxes (reports 183-186). Hidden media
      // (display:none / zero-size) stay excluded via vis()
      // above; translated-offscreen track slides are part
      // of the gallery at rest and count on both sides.
      const u = bestMediaUrl(d);
      if (!u) return;
      const k = mediaKeyOf(u);
      if (k && keys.indexOf(k) < 0 && keys.length < 40) keys.push(k);
    });
    // Repeating-card topology: the largest group of same
    // (tag, class) descendants whose members each carry media
    // or real text; nested members of the same group collapse
    // to their outermost member.
    const groups: Record<string, any[]> = {};
    walk(r, (d) => {
      const c = cls(d);
      if (!c) return;
      // Build 58 (B2): loop clones are not cards — a
      // carousel's cloned slides are the same content
      // re-rendered by the looping machinery; counting
      // them (or relying on fingerprint dedupe to collapse
      // them — Stepprs' source clones produced 3 variant
      // fingerprints, reading 10 distinct for 7 real
      // slides) measures the machinery, not the rail.
      if (isLoopClone(d)) return;
      // Build 58 (B2): a form control is never a card. The
      // quantity-breaks' per-pair <select> wrappers were
      // the largest "card" group in Steppillow's buy box
      // (18 members whose option text fingerprinted to 2
      // distinct) — controls are chrome, not content.
      const tg = String(d.tagName || "");
      if (tg === "SELECT" || tg === "INPUT" || tg === "TEXTAREA") return;
      const gk = tg + "|" + c;
      (groups[gk] = groups[gk] || []).push(d);
    });
    // Build 61 (Q5.1): OUTERMOST-REPEATED-UNIT rule. A
    // logical card is a member of a repeated (tag|class)
    // group that is not nested inside a member of ANOTHER
    // repeated group. Dawn's card halves (.card__content x2
    // per card, inside li.grid__item items) formed a
    // 12-member group that outvoted the true 6-item group
    // and fingerprinted to 7 phantom cards; the unique
    // layout containers above the items are not repeated,
    // so they never suppress the items themselves.
    const repeatedMembers = new Set<any>();
    for (const gk2 of Object.keys(groups)) {
      if (groups[gk2]!.length >= 2) {
        for (const mEl of groups[gk2]!) repeatedMembers.add(mEl);
      }
    }
    const insideRepeatedUnit = (mEl: any): boolean => {
      let n = mEl.parentElement;
      while (n && n !== r) {
        if (repeatedMembers.has(n)) return true;
        n = n.parentElement;
      }
      return false;
    };
    // A member's content text: its textContent minus the
    // text of any descendant form control (an <option> list
    // is the control's chrome, not the card's content — a
    // wrapper whose only text is its select's options has
    // no content of its own).
    const memberText = (mEl: any): string => {
      let t = String(mEl.textContent || "");
      walk(mEl, (d) => {
        const tg = String(d.tagName || "");
        if (tg === "SELECT" || tg === "TEXTAREA") {
          const ct = String(d.textContent || "");
          if (ct) t = t.replace(ct, " ");
        }
      });
      return t.replace(/\s+/g, " ").trim();
    };
    const qualifies = (mEl: any): boolean => {
      let hasMedia = String(mEl.tagName || "") === "IMG" ||
        String(mEl.tagName || "") === "VIDEO";
      if (!hasMedia) {
        walk(mEl, (d) => {
          const t = String(d.tagName || "");
          if (t === "IMG" || t === "VIDEO") hasMedia = true;
        });
      }
      return hasMedia || memberText(mEl).length >= 10;
    };
    let cards = 0;
    let firstRow = 0;
    let cardsDistinct = 0;
    let firstRowDistinct = 0;
    let cardTexts: string[] = [];
    // Build 61 (Q5.1): the winning group is chosen by its
    // DEDUPED PAINTED count, not its raw member count —
    // a card's inner halves (Dawn's two .card__content
    // divs per card) form a 12-member group whose raw size
    // beat the true 6-item rail group while fingerprinting
    // to 7 phantom cards. Each candidate is computed in
    // full, then kept only if its (distinct, raw) score
    // beats the incumbent; otherwise the incumbent's
    // numbers are restored untouched.
    let bestCardDistinct = -1;
    let bestCardRaw = -1;
    for (const gk of Object.keys(groups)) {
      let members = groups[gk]!;
      // Loop-clone members (and their descendants, via the
      // ancestor-aware test) never count as cards.
      members = members.filter((mEl) => !isLoopClone(mEl));
      // Outermost-repeated-unit (above): members nested
      // inside another repeated group's member are that
      // unit's inner halves, not cards of their own.
      members = members.filter((mEl) => !insideRepeatedUnit(mEl));
      members = members.filter((mEl) => {
        let n = mEl.parentElement;
        while (n && n !== r) {
          if (members.indexOf(n) >= 0) return false;
          n = n.parentElement;
        }
        return true;
      });
      members = members.filter(qualifies);
      if (members.length >= 2) {
        const snap = { cards, firstRow, cardsDistinct, firstRowDistinct, cardTexts };
        // Build 58 (B2): rail items split by class VARIANTS
        // (media-type-image vs media-type-video containers
        // in one track) fragment the group — the rail is
        // the PARENT's item set, not one class spelling.
        // When the winning group's members share one
        // dominant parent, extend to that parent's other
        // qualifying children (outermost, not nested in a
        // member): Steppillow's buy-box rail counted 8
        // image containers and dropped its video sibling;
        // the clone counts all 9 slides.
        {
          const byParent = new Map<any, number>();
          for (const mEl of members) {
            const par = mEl.parentElement;
            if (par) byParent.set(par, (byParent.get(par) ?? 0) + 1);
          }
          let domParent: any = null;
          let domCount = 0;
          for (const [par, n] of byParent) {
            if (n > domCount) {
              domParent = par;
              domCount = n;
            }
          }
          if (domParent && domCount >= members.length * 0.8) {
            const extra: any[] = [];
            const kids = domParent.children ? Array.from(domParent.children) : [];
            for (const kid of kids as any[]) {
              if (members.indexOf(kid) >= 0) continue;
              let nested = false;
              let n = kid.parentElement;
              while (n && n !== r) {
                if (members.indexOf(n) >= 0) {
                  nested = true;
                  break;
                }
                n = n.parentElement;
              }
              if (nested) continue;
              const tg = String(kid.tagName || "");
              if (tg === "SELECT" || tg === "INPUT" || tg === "TEXTAREA") continue;
              // A heading is never a rail item (the region's
              // own heading often sits as a sibling of the
              // card group under the section root).
              if (/^H[1-6]$/.test(tg)) continue;
              // The rail's real items only — a loop clone
              // re-added here would resurrect the count the
              // member filter just removed (Stepprs: 7 real
              // containers extended by 16 Splide clone LIs
              // sharing one collided parent read back as 23).
              if (isLoopClone(kid)) continue;
              if (qualifies(kid)) extra.push(kid);
            }
            if (extra.length > 0) members = members.concat(extra);
          }
        }
        // Build 61 (WS2/Q5.1, Gemini ruling): card counting
        // is PAINTED-INSTANCE counting. A candidate inside a
        // display:none / 0x0 responsive twin or an off-track
        // slider subtree is not a card the customer sees;
        // the source FBW section counted 12 because the
        // geometry adapter's nested wrapper+card pairs both
        // survived (report 196) while only 6 logical cards
        // are painted at the captured viewport. The filter
        // is the scan's own vis() (rect + computed style) so
        // the live probe and the adapter derivation agree
        // by construction. (aria-hidden alone never drops a
        // member: inactive carousel slides legitimately
        // carry it and are real cards — Build 59 WS2.)
        members = members.filter((mEl) => vis(mEl));
        cards = members.length;
        cardTexts = members.slice(0, 24).map((mEl) => {
          // Build 61 (Q5.1): the fingerprint's text
          // component is the card's PRIMARY PAINTED TITLE
          // leaf — the first visible heading/title
          // descendant — not the member's full text (price
          // and rating prose made fingerprints drift and
          // hid which title a card actually carries).
          let titleText = "";
          walk(mEl, (d) => {
            if (titleText) return;
            const tg = String(d.tagName || "");
            if (/^H[1-6]$/.test(tg) || /title/i.test(cls(d))) {
              if (vis(d)) titleText = memberText(d);
            }
          });
          const text = (titleText || memberText(mEl))
            .toLowerCase()
            .slice(0, 120);
          // Build 48 (B7): a card's identity is its text AND
          // its media. Text-only fingerprinting hashed every
          // text-less video card to the FNV offset basis
          // (811c9dc5 — the hash of the empty string), so a
          // healthy UGC rail read as >=3 identical cards and
          // the CLONED_REPEATER_CARDS P0 fired on whichever
          // region the heading match landed (reports
          // 137/138/140, same fingerprint). A true
          // mis-binding repeats text and media TOGETHER —
          // that still fingerprints identically.
          let mediaKey = "";
          const selfUrl = bestMediaUrl(mEl);
          if (selfUrl) mediaKey = mediaKeyOf(selfUrl);
          else {
            walk(mEl, (d) => {
              if (mediaKey) return;
              const u = bestMediaUrl(d);
              if (u) mediaKey = mediaKeyOf(u);
            });
          }
          // Build 59 (WS2/D8, Gemini Q4): the shared
          // content-tuple signature gains its href
          // component — cardSignature = (text, canonical
          // media key, normalized href). Two cards sharing
          // text AND media but linking differently are
          // different logical cards; the href can only
          // split false collisions, never merge distinct
          // content. One serialized scan computes this for
          // BOTH sides (source + clone), so the identity
          // counts stay one deduplicator by construction.
          let hrefKey = "";
          const selfHref =
            String(mEl.tagName || "") === "A" ? attr(mEl, "href") : "";
          if (selfHref && selfHref !== "#") hrefKey = normUrl(selfHref);
          else {
            walk(mEl, (d) => {
              if (hrefKey) return;
              if (String(d.tagName || "") !== "A") return;
              const h = attr(d, "href");
              if (h && h !== "#") hrefKey = normUrl(h);
            });
          }
          const fpParts = [text, mediaKey, hrefKey].filter(Boolean);
          return textHash(fpParts.join("\n"));
        });
        firstRow = 0;
        try {
          const top0 = members[0].getBoundingClientRect().top;
          for (const mEl of members) {
            if (Math.abs(mEl.getBoundingClientRect().top - top0) <= 8)
              firstRow++;
          }
        } catch (e) {
          firstRow = 0;
        }
        // Distinct-content counts (B52-B8): cardTexts covers
        // the first 24 members — a first row always sits well
        // inside that window.
        {
          const seenFp = new Set<string>();
          const distinctIdx: number[] = [];
          cardTexts.forEach((fp, ix) => {
            if (!seenFp.has(fp)) {
              seenFp.add(fp);
              distinctIdx.push(ix);
            }
          });
          cardsDistinct = distinctIdx.length;
          try {
            const d0 =
              members[distinctIdx[0]!]!.getBoundingClientRect().top;
            let fr = 0;
            for (const ix of distinctIdx) {
              if (
                Math.abs(members[ix]!.getBoundingClientRect().top - d0) <= 8
              )
                fr++;
            }
            firstRowDistinct = fr;
          } catch (e) {
            firstRowDistinct = 0;
          }
          // Build 61 (Q5.1): `cards`/`firstRow` stay the
          // RAW painted member counts (the B52-B8 pin: raw
          // counts stay raw; cardTexts stays raw for the
          // CLONED_REPEATER_CARDS P0). The identity and
          // topology comparisons read the DISTINCT basis
          // (cardsOf/firstRowOf in verification.ts), which
          // is what this block now computes honestly:
          // painted members only, outermost repeated units,
          // primary-painted-title signatures.
        }
        // Keep-or-restore (Build 61 Q5.1 winner law).
        if (
          cardsDistinct > bestCardDistinct ||
          (cardsDistinct === bestCardDistinct && members.length > bestCardRaw)
        ) {
          bestCardDistinct = cardsDistinct;
          bestCardRaw = members.length;
        } else {
          cards = snap.cards;
          firstRow = snap.firstRow;
          cardsDistinct = snap.cardsDistinct;
          firstRowDistinct = snap.firstRowDistinct;
          cardTexts = snap.cardTexts;
        }
      }
    }
    regions.push({
      key,
      heading,
      media: keys.length,
      mediaKeys: keys,
      firstMediaKey: keys[0] || "",
      cards,
      firstRow,
      cardsDistinct,
      firstRowDistinct,
      cardTexts,
    });
  }
  return { order, regions, buyBoxKey };
}

// ---------------------------------------------------------------------
// Build 43 (WS1) — CAPTURE_SCHEMA_V2 derivations.
//
// Frozen Companion 2.0 is a DUMB RAW SENSOR: it stamps every
// visible element with a node id and records a flat geometry
// map + text tick deltas. It contains NO classification or
// parity heuristics (the 1.x churn: every build edited the
// ES5 mirrors inside capture.js and forced a manual reinstall
// on two machines). All parity semantics live here, in
// TypeScript, derived from the raw map:
//   elementGeometryMap ──► SemanticScan   (region identity)
//   elementGeometryMap ──► RoleBoxSection[] (geometry diff)
//   tickDeltas ──────────► countdown reading
// The derivations mirror the semantics paritySemanticScan /
// measureRoleBoxes apply on the clone side, over flat data
// instead of a live DOM.
// ---------------------------------------------------------------------

export interface GeometryEntry {
  nid: number;
  /** nid of the stamped parent element, 0 when none. */
  parentNid: number;
  tag: string;
  /** class attribute, trimmed (card-group identity). */
  cls?: string;
  /** Key of the owning section (ancestor-or-self section id). */
  sec?: string;
  /** True on the section element's own entry. */
  secSelf?: boolean;
  /** Build 48 (Q5): true on the page's resolved main element
   *  (main / [role="main"] / #MainContent, stamped at capture). */
  main?: boolean;
  /** Normalized subtree text, capped at capture time. */
  text?: string;
  /** Media identity (IMG currentSrc / VIDEO poster or src). */
  src?: string;
  /** Natural media size [w, h] when the element is media. */
  natural?: [number, number];
  /** Subtree contains IMG/VIDEO (card-member media test). */
  hm?: boolean;
  /** [x, y, w, h] in document coordinates, rounded. */
  rect: [number, number, number, number];
  /** FORM action (the buy-box rule keys on /cart/add). */
  act?: string;
  styles?: {
    display?: string;
    position?: string;
    flexDirection?: string;
    gridCols?: string;
    objectFit?: string;
    backgroundColor?: string;
    borderTopWidth?: string;
    borderLeftWidth?: string;
    overflow?: string;
    overflowX?: string;
    visibility?: string;
  };
}

export interface TickDelta {
  nid: number;
  t0: string;
  t1: string;
}

export interface RawCaptureV2 {
  schema: string;
  capturedCurrency?: string;
  /** CAPTURE_SCHEMA_V2 payload fields (Companion 2.0): the
   *  rendered source HTML, its stylesheets and the product
   *  JSON ride inside rawV2; deriveManifestFields maps them
   *  onto the manifest envelope's canonical names. */
  renderedHtml?: string | null;
  shopifyProductJson?: string | null;
  cssBundle?: string[];
  geometryTruncated?: boolean;
  htmlOversize?: boolean;
  viewport?: { w: number; h: number };
  elementGeometryMap: GeometryEntry[];
  tickDeltas: TickDelta[];
  /** Build 47 (M4b): the Companion's dedicated countdown
   *  observation (full-text cluster samples at t0/+1200ms).
   *  The tick-delta derivation cannot see announcement-bar
   *  timers (container text sliced at 120 chars; digit
   *  leaves carry no colon), so the sensor records this one
   *  directly again — as raw samples, not a verdict. */
  countdown?: {
    present: boolean;
    textAt0: string | null;
    textAt1200: string | null;
    format: string | null;
    via: string | null;
    observedTick: boolean;
  } | null;
}

// Build 43 amendment (Q3, Carbon): the derivations that turn
// a raw geometry map into a SemanticScan / RoleBoxSection[]
// live in ./geometry-adapter — a thin DOM adapter that runs
// THIS file's paritySemanticScan and rolebox.ts's
// measureRoleBoxes UNCHANGED over the stamped map, so the
// 2.1 contract's core metrics stay directly comparable with
// the 1.x/2.0 reports (120–136). parity-probes.ts itself
// stays import-free for probe serialization.
