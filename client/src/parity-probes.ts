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
export const PROBE_CONTRACT_VERSION = "2.0";

/** The Companion release that first stamps
 *  PROBE_CONTRACT_VERSION + capturedAt under these semantics.
 *  Build 43: Frozen Companion 2.0.0 — the Companion is a dumb
 *  raw sensor (CAPTURE_SCHEMA_V2); the parity derivations that
 *  used to live inside capture.js (semantic scan, role boxes,
 *  countdown cluster) are computed HERE from its geometry map. */
export const CURRENT_COMPANION_VERSION = "2.0.0";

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
  return !!ppClosest(el, (n) =>
    ppHasClass(n, "swiper-slide-duplicate") ||
    ppHasClass(n, "slick-cloned") ||
    ppAttr(n, "data-clone") !== "",
  );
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
    return !!closestUp(
      el,
      (n) => hasC(n, "swiper-slide-duplicate") || hasC(n, "slick-cloned") || attr(n, "data-clone") !== "",
    );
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
    let node = anchor;
    for (let up = 0; up < 12 && node; up++) {
      node = node.parentElement;
      if (!node) break;
      let media = 0;
      walk(node, (el) => {
        const tag = String(el.tagName || "");
        if (tag === "IMG" || tag === "VIDEO") media++;
      });
      if (media >= 4) return node;
    }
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
        regions.push({ region: key, kind, count });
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
      const gk = String(d.tagName || "") + "|" + c;
      (groups[gk] = groups[gk] || []).push(d);
    });
    let cards = 0;
    let firstRow = 0;
    let cardTexts: string[] = [];
    for (const gk of Object.keys(groups)) {
      let members = groups[gk]!;
      members = members.filter((mEl) => {
        let n = mEl.parentElement;
        while (n && n !== r) {
          if (members.indexOf(n) >= 0) return false;
          n = n.parentElement;
        }
        return true;
      });
      members = members.filter((mEl) => {
        let hasMedia = String(mEl.tagName || "") === "IMG" ||
          String(mEl.tagName || "") === "VIDEO";
        if (!hasMedia) {
          walk(mEl, (d) => {
            const t = String(d.tagName || "");
            if (t === "IMG" || t === "VIDEO") hasMedia = true;
          });
        }
        return (
          hasMedia ||
          String(mEl.textContent || "").replace(/\s+/g, " ").trim().length >=
            10
        );
      });
      if (members.length >= 2 && members.length > cards) {
        cards = members.length;
        cardTexts = members
          .slice(0, 24)
          .map((mEl) =>
            textHash(
              String(mEl.textContent || "")
                .toLowerCase()
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 120),
            ),
          );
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
  styles?: {
    display?: string;
    position?: string;
    flexDirection?: string;
    gridCols?: string;
    objectFit?: string;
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
  viewport?: { w: number; h: number };
  elementGeometryMap: GeometryEntry[];
  tickDeltas: TickDelta[];
}

function geomHeadingHash(text: string): string {
  // djb2 over normalized heading text — MUST match
  // roleboxHeadingHash (rolebox.ts) / headingHashOf.
  let h = 5381;
  const t = String(text || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  for (let i = 0; i < t.length; i++) {
    h = ((h << 5) + h + t.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

function geomTextHash(t: string): string {
  // Same FNV-1a the semantic scan stamps card texts with.
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function sectionsOf(
  map: GeometryEntry[],
): { key: string; entries: GeometryEntry[]; self?: GeometryEntry }[] {
  const order: string[] = [];
  const byKey = new Map<string, GeometryEntry[]>();
  for (const e of map) {
    if (!e.sec) continue;
    if (!byKey.has(e.sec)) {
      byKey.set(e.sec, []);
      order.push(e.sec);
    }
    byKey.get(e.sec)!.push(e);
  }
  return order.map((key) => {
    const entries = byKey.get(key)!;
    return { key, entries, self: entries.find((e) => e.secSelf) };
  });
}

function sectionBox(
  s: { entries: GeometryEntry[]; self?: GeometryEntry },
): [number, number, number, number] {
  if (s.self) return s.self.rect;
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const e of s.entries) {
    x0 = Math.min(x0, e.rect[0]);
    y0 = Math.min(y0, e.rect[1]);
    x1 = Math.max(x1, e.rect[0] + e.rect[2]);
    y1 = Math.max(y1, e.rect[1] + e.rect[3]);
  }
  return [x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)];
}

const HEADING_TAGS = new Set(["H1", "H2", "H3"]);

/** SemanticScan from the raw geometry map — the same region
 *  identity contract paritySemanticScan produces on a live
 *  DOM: regions in document order, media by filename stem,
 *  the largest (tag|class) member group as cards with FNV
 *  text fingerprints. */
export function deriveSemanticScanFromGeometry(
  map: GeometryEntry[],
): SemanticScan {
  const regions: SemanticRegion[] = [];
  let buyBoxKey = "";
  for (const s of sectionsOf(map)) {
    const heading =
      s.entries.find((e) => HEADING_TAGS.has(e.tag))?.text ?? "";
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const e of s.entries) {
      if ((e.tag === "IMG" || e.tag === "VIDEO") && e.src) {
        const k = mediaStemKey(e.src);
        if (k && !seen.has(k)) {
          seen.add(k);
          keys.push(k);
        }
      }
    }
    // Card groups: (tag|class) clusters, outermost members
    // only (a member whose stamped ancestor is also a member
    // collapses into it), each carrying media or real text.
    const byNid = new Map(s.entries.map((e) => [e.nid, e]));
    const groups = new Map<string, GeometryEntry[]>();
    for (const e of s.entries) {
      if (!e.cls) continue;
      const gk = `${e.tag}|${e.cls}`;
      if (!groups.has(gk)) groups.set(gk, []);
      groups.get(gk)!.push(e);
    }
    let cards = 0;
    let firstRow = 0;
    let cardTexts: string[] = [];
    for (const members of groups.values()) {
      const memberSet = new Set(members.map((m) => m.nid));
      const outer = members.filter((m) => {
        let p = m.parentNid;
        while (p) {
          if (memberSet.has(p)) return false;
          p = byNid.get(p)?.parentNid ?? 0;
        }
        return true;
      });
      const real = outer.filter(
        (m) => m.hm || (m.text ?? "").length >= 10,
      );
      if (real.length >= 2 && real.length > cards) {
        cards = real.length;
        cardTexts = real
          .slice(0, 24)
          .map((m) => geomTextHash((m.text ?? "").slice(0, 120)));
        const top0 = real[0]!.rect[1];
        firstRow = real.filter(
          (m) => Math.abs(m.rect[1] - top0) <= 8,
        ).length;
      }
    }
    if (
      !buyBoxKey &&
      s.entries.some(
        (e) =>
          (e.tag === "BUTTON" || e.tag === "A") &&
          /add|buy|cart/i.test(e.text ?? ""),
      )
    ) {
      buyBoxKey = s.key;
    }
    regions.push({
      key: s.key,
      heading,
      media: keys.length,
      mediaKeys: keys,
      firstMediaKey: keys[0] ?? "",
      cards,
      firstRow,
      cardTexts,
    });
  }
  if (!buyBoxKey && regions.length > 0) buyBoxKey = regions[0]!.key;
  return { order: regions.map((r) => r.key), regions, buyBoxKey };
}

/** RoleBoxSection[] from the raw geometry map — the same six
 *  roles measureRoleBoxes reads on a live DOM, computed from
 *  stamped rects: module box, largest-media frame, multi-
 *  column rows, prev/next nav centres, repeating items,
 *  heading + primary CTA. */
export function deriveRoleBoxesFromGeometry(
  map: GeometryEntry[],
  viewportWidth: number,
): import("./rolebox").RoleBoxSection[] {
  const out: import("./rolebox").RoleBoxSection[] = [];
  for (const s of sectionsOf(map)) {
    const box = sectionBox(s);
    const [bx, by, bw, bh] = box;
    if (bw <= 0 || bh <= 0) continue;
    const sec: import("./rolebox").RoleBoxSection = {
      key: s.key,
      headingHash: "",
      viewportWidth,
      moduleAR: bh / bw,
    };
    const heading = s.entries.find((e) => HEADING_TAGS.has(e.tag));
    if (heading) {
      sec.headingHash = geomHeadingHash(heading.text ?? "");
      sec.heading = {
        x: (heading.rect[0] - bx) / bw,
        y: (heading.rect[1] - by) / bh,
        w: heading.rect[2] / bw,
      };
    }
    // Media role: the largest media element; its frame is its
    // stamped parent when the parent is a distinct box.
    const byNid = new Map(s.entries.map((e) => [e.nid, e]));
    let media: GeometryEntry | undefined;
    let mediaArea = 0;
    for (const e of s.entries) {
      if (e.tag !== "IMG" && e.tag !== "VIDEO") continue;
      const a = e.rect[2] * e.rect[3];
      if (a > mediaArea) {
        mediaArea = a;
        media = e;
      }
    }
    if (media) {
      const parent = media.parentNid ? byNid.get(media.parentNid) : undefined;
      const frame =
        parent && parent.nid !== s.self?.nid ? parent.rect : media.rect;
      const nat = media.natural;
      const contentAR = nat && nat[1] > 0 ? nat[0] / nat[1] : media.rect[3] > 0 ? media.rect[2] / media.rect[3] : 0;
      sec.media = {
        fillH: frame[3] > 0 ? Math.min(1, media.rect[3] / frame[3]) : 0,
        fillW: frame[2] > 0 ? Math.min(1, media.rect[2] / frame[2]) : 0,
        frameAR: frame[3] > 0 ? frame[2] / frame[3] : 0,
        contentAR,
        naturalAR: contentAR,
        yOff: frame[3] > 0 ? (media.rect[1] - frame[1]) / frame[3] : 0,
        frameX: (frame[0] - bx) / bw,
        frameW: frame[2] / bw,
      };
    }
    // Columns: the widest flex-row / grid container's children.
    let colBoxes: [number, number, number, number][] = [];
    for (const e of s.entries) {
      const st = e.styles;
      if (!st) continue;
      const isRow =
        (st.display === "flex" && (st.flexDirection ?? "row") === "row") ||
        st.display === "grid";
      if (!isRow) continue;
      const kids = s.entries.filter(
        (k) => k.parentNid === e.nid && k.rect[2] > 0,
      );
      if (kids.length >= 2 && kids.length <= 6) {
        const boxes = kids.map((k) => k.rect);
        const spread =
          Math.max(...boxes.map((b) => b[0])) -
          Math.min(...boxes.map((b) => b[0]));
        if (spread > bw * 0.2 && boxes.length > colBoxes.length) {
          colBoxes = boxes as [number, number, number, number][];
        }
      }
    }
    if (colBoxes.length >= 2) {
      sec.columns = {
        boxes: colBoxes.map((b) => ({
          x: (b[0] - bx) / bw,
          y: (b[1] - by) / bh,
          w: b[2] / bw,
          h: b[3] / bh,
        })),
        mediaTextHRatio: null,
      };
    }
    // Nav role: prev/next controls by text or class marker.
    const prev = s.entries.find(
      (e) =>
        /prev|‹|←/.test(e.text ?? "") || /prev/i.test(e.cls ?? ""),
    );
    const next = s.entries.find(
      (e) =>
        /next|›|→/.test(e.text ?? "") || /next/i.test(e.cls ?? ""),
    );
    if (prev && next) {
      sec.nav = {
        prevCx: (prev.rect[0] + prev.rect[2] / 2 - bx) / bw,
        nextCx: (next.rect[0] + next.rect[2] / 2 - bx) / bw,
        span: (next.rect[0] + next.rect[2] / 2 - (prev.rect[0] + prev.rect[2] / 2)) / bw,
        cy: (prev.rect[1] + prev.rect[3] / 2 - by) / bh,
      };
    }
    // Items role: the largest sibling cluster (same parent +
    // tag) of 3+.
    const clusters = new Map<string, GeometryEntry[]>();
    for (const e of s.entries) {
      const ck = `${e.parentNid}|${e.tag}`;
      if (!clusters.has(ck)) clusters.set(ck, []);
      clusters.get(ck)!.push(e);
    }
    let items: GeometryEntry[] = [];
    for (const c of clusters.values()) {
      if (c.length >= 3 && c.length > items.length) items = c;
    }
    if (items.length >= 3) {
      const xs = items.map((i) => i.rect[0]);
      const ys = items.map((i) => i.rect[1]);
      const axis =
        Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys)
          ? "x"
          : "y";
      sec.items = {
        count: items.length,
        axis,
        w: items[0]!.rect[2] / bw,
        h: items[0]!.rect[3] / bh,
      };
    }
    // CTA role: the first sizeable button/link.
    const cta = s.entries.find(
      (e) =>
        (e.tag === "BUTTON" || e.tag === "A") &&
        e.rect[2] >= 120 &&
        e.rect[3] >= 32,
    );
    if (cta) {
      sec.cta = {
        x: (cta.rect[0] - bx) / bw,
        y: (cta.rect[1] - by) / bh,
        w: cta.rect[2] / bw,
      };
    }
    out.push(sec);
  }
  return out;
}

/** Countdown reading from raw tick deltas: a text node whose
 *  value is a timer pattern at t0 AND t1, decreasing — the
 *  same proof the 1.x text-cluster capture recorded, derived
 *  here from the sensor's generic deltas. */
export function deriveCountdownFromTickDeltas(deltas: TickDelta[]): {
  present: boolean;
  textAt0: string | null;
  textAt1200: string | null;
  format: string | null;
  via: string | null;
  observedTick: boolean;
} {
  const TIMER = /(\d{1,2}):(\d{2})(?::(\d{2}))?/;
  const seconds = (t: string): number | null => {
    const m = TIMER.exec(t);
    if (!m) return null;
    const a = parseInt(m[1]!, 10);
    const b = parseInt(m[2]!, 10);
    const c = m[3] !== undefined ? parseInt(m[3], 10) : null;
    return c === null ? a * 60 + b : a * 3600 + b * 60 + c;
  };
  for (const d of deltas) {
    const s0 = seconds(d.t0);
    const s1 = seconds(d.t1);
    if (s0 === null || s1 === null) continue;
    const m = TIMER.exec(d.t0)!;
    return {
      present: true,
      textAt0: d.t0,
      textAt1200: d.t1,
      format: m[3] !== undefined ? "HH:MM:SS" : "MM:SS",
      via: "text-cluster",
      observedTick: s1 < s0,
    };
  }
  return {
    present: false,
    textAt0: null,
    textAt1200: null,
    format: null,
    via: null,
    observedTick: false,
  };
}
