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
export const PROBE_CONTRACT_VERSION = "1.0";

/** The Companion release that first stamps
 *  PROBE_CONTRACT_VERSION + capturedAt under these semantics. */
export const CURRENT_COMPANION_VERSION = "1.12.0";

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
  gallery: { count: number; via: "dots" | "slides" | "none" };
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
  // --- buy box root: the /cart/add form's section, else the
  // primary CTA's section, climbed to the first ancestor that
  // also holds gallery material.
  function buyBoxRoot(): any {
    let anchor: any = null;
    walk(root, (el) => {
      if (
        !anchor &&
        String(el.tagName || "") === "FORM" &&
        attr(el, "action").indexOf("/cart/add") >= 0
      )
        anchor = el;
    });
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
    let node = anchor;
    let section: any = null;
    for (let up = 0; up < 12 && node; up++) {
      node = node.parentElement;
      if (!node) break;
      if (
        String(node.tagName || "") === "SECTION" ||
        attr(node, "id").indexOf("shopify-section-") === 0 ||
        attr(node, "data-csp-module") !== ""
      )
        section = section || node;
      let media = 0;
      walk(node, (el) => {
        const tag = String(el.tagName || "");
        if (tag === "IMG" || tag === "VIDEO") media++;
      });
      if (media >= 4) return node;
    }
    return section;
  }
  function galleryCount(scope: any): { count: number; via: "dots" | "slides" | "none" } {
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
    const seen: Record<string, boolean> = {};
    let slides = 0;
    walk(scope, (el) => {
      if (loopClone(el)) return;
      const tag = String(el.tagName || "");
      const isSlide =
        /slide/i.test(cls(el)) || attr(el, "data-slide") !== "" || tag === "SWIPER-SLIDE";
      if (!isSlide) return;
      let url = "";
      if (tag === "IMG" || tag === "VIDEO") url = normUrl(attr(el, "src"));
      if (!url) {
        walk(el, (d) => {
          if (url) return;
          const dt = String(d.tagName || "");
          if (dt === "IMG" || dt === "VIDEO")
            url = normUrl(attr(d, "src") || attr(d, "poster"));
        });
      }
      const key = url || "el:" + slides;
      if (seen[key]) return;
      seen[key] = true;
      slides++;
    });
    return { count: slides, via: slides > 0 ? "slides" : "none" };
  }
  function accordionRegions(): { total: number; regions: ParityScanRegion[] } {
    const byRegion: Record<
      string,
      { details: number; aria: number; questions: number; items: number; el: any }
    > = {};
    const bump = (el: any, kind: "details" | "aria") => {
      const key = regionKeyOf(el);
      const rec =
        byRegion[key] ||
        (byRegion[key] = { details: 0, aria: 0, questions: 0, items: 0, el: regionElOf(el) });
      rec[kind]++;
      rec.items++;
      let summaryText = "";
      if (kind === "details") {
        const kids = el.children || [];
        for (let i = 0; i < kids.length; i++)
          if (String(kids[i].tagName || "") === "SUMMARY")
            summaryText = String(kids[i].textContent || "");
      } else {
        summaryText = String(el.textContent || "");
      }
      if (/\?\s*$/.test(summaryText.trim())) rec.questions++;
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
      const count = Math.max(rec.details, rec.aria);
      if (count === 0) continue;
      let headingText = "";
      if (rec.el) {
        walk(rec.el, (d) => {
          if (headingText) return;
          const tag = String(d.tagName || "");
          if (tag === "H1" || tag === "H2" || tag === "H3")
            headingText = String(d.textContent || "");
        });
      }
      const kind =
        /frequently asked questions|\bfaq\b/i.test(headingText) ||
        (rec.items > 0 && rec.questions * 2 >= rec.items)
          ? "faq"
          : "disclosure";
      regions.push({ region: key, kind, count });
      total += count;
    }
    regions.sort((a, b) => (a.region < b.region ? -1 : 1));
    return { total, regions };
  }
  function videoRegions(): { total: number; regions: ParityScanRegion[] } {
    const seen: Record<string, boolean> = {};
    const byRegion: Record<string, number> = {};
    walk(root, (el) => {
      if (String(el.tagName || "") !== "VIDEO") return;
      if (loopClone(el) || appSlot(el)) return;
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
