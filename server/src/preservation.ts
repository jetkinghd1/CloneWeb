// ---------------------------------------------------------------------
// Tier B — Scoped DOM/CSS Section Preservation (Architectural Reset
// Phase 2, Handoff 2A). Instead of re-compiling a body section into
// an archetype (which loses the coupled source CSS — report 128:
// source two-column intro rendered one-column, column heights
// 0.30 → 1.00), a stylesheet-complete section is PRESERVED: its
// sanitized DOM plus the distilled subset of the page's CSS that
// actually targets it, scoped under #csp-sec-<id>, with editable
// leaves parameterized into Shopify section/block settings.
//
// Pure functions only — the builder (actions.ts) feeds page HTML +
// stylesheet texts in and stores the result on the draft; the
// client renders/exports from the stored record. No sample-page
// values live here: every parameter comes from the section's own
// DOM/CSS (Oracle rule).
// ---------------------------------------------------------------------

import { sanitizeSnippet } from "./coverage";
import {
  playbackModeFromContract,
  videoHtmlContractsFromHtml,
} from "../../client/src/video-playback";

export interface PreservedSetting {
  id: string;
  type: "text" | "richtext" | "image_picker" | "url" | "color";
  label: string;
  value: string;
  /** Build 59 (F1): the leaf was an icon-font ligature (a
   *  Material Symbols name in an icon-classed element). The
   *  setting stays a text setting (the merchant edits the icon
   *  NAME), but renderers substitute the recreated SVG glyph
   *  for the raw word — the clone ships no icon font, so the
   *  bare name painted as orange text (Stepprs benefit bar,
   *  draft 207). */
  icon?: boolean;
}

export interface PreservedBlockGroup {
  id: string;
  label: string;
  settings: { id: string; type: PreservedSetting["type"]; label: string; icon?: boolean }[];
  /** One item's markup with [[csp-block:<id>]] placeholders. */
  itemHtml: string;
  items: { values: Record<string, string> }[];
}

export interface AnimationRecord {
  sectionId: string;
  name: string;
  trigger: "css" | "scroll-reveal" | "css-initial-hidden";
  action: "kept" | "neutralized";
}

/** Build 63 (WS-A): the polymorphic media slot — a preserved
 *  section's media carried FIRST-CLASS through the draft IR
 *  (the Build 62 `icon` schema-strip lesson: a field the
 *  schema does not declare does not survive a save). For
 *  videos the slot records the playable src, the poster and
 *  the playback mode resolved from the video's own HTML
 *  contract at extraction; probe facts may refine the mode
 *  later in stampVideoPlaybackModes (facts outrank
 *  contracts), and both renderers normalize the stamped
 *  <video> through applyVideoPlaybackContract. */
export interface MediaSlot {
  kind: "video";
  src: string;
  posterUrl: string;
  playbackMode: "ambient_autoplay" | "click_to_play" | "";
}

export interface PreservedSectionData {
  mediaSlots?: MediaSlot[];
  html: string;
  css: string;
  settings: PreservedSetting[];
  blocks: PreservedBlockGroup[];
  animations: AnimationRecord[];
  /** Build 50 (B50-B3): the source section's per-item
   *  <details> open state, in document order, read from the
   *  RAW source HTML before any processing — the render belt
   *  enforces exactly this state (the B49 first-open rule
   *  invented state the source never had). */
  detailsOpenFlags?: boolean[];
  /** Build 50 (B50-B5): an app-widget shell (Judge.me &
   *  family) whose content the app's JS renders at runtime —
   *  the static clone can only hold its slot. */
  appWidget?: string;
  /** Build 53 (Carbon C): the source root font size the
   *  section's rem tokens were resolved against, when the
   *  resolution ran — renderers stamp it as
   *  data-source-rem on the section wrapper (provenance). */
  sourceRemPx?: number;
  /** Build 53: rem tokens resolved in this section (CSS +
   *  inline styles) — the execution-witness count. */
  remHits?: number;
  /** Build 53 (Carbon ii expansion): the :root variables
   *  this section references that the source document
   *  defined, emitted as one scoped rule on the section's
   *  own wrapper — values already rem-resolved. */
  rootVars?: Record<string, string>;
  /** Build 53: scoped variables emitted — witness count. */
  rootVarHits?: number;
  /** Build 54 (A1): base rules (universal / document-root
   *  selector lists) emitted scoped onto this section's
   *  wrapper — the execution-witness count. */
  baseHits?: number;
  // Build 55: Dual-Viewport Structural Baking output
  // (server/src/baking.ts) — section-scoped CSS baked
  // from the computed layout of the Vault replay, with
  // reveal neutralization folded in. Emitted verbatim
  // after the distilled CSS by both renderers.
  bakedCss?: string;
  bakeHits?: number;
  neutralizedCount?: number;
  /** Build 56 (G-CAROUSEL): the measured Splide carousel
   *  configuration of this section, read from the source's
   *  own <splide-component> data attributes at extraction
   *  (the construct's present flag + parameters). Absent =
   *  no measured carousel — renderers must not invent one.
   *  Loop-clone slides are removed from the html at the
   *  same step (runtime duplicates, not content), and the
   *  list's capture-time inline transform is stripped. */
  carousel?: CarouselConfig;
}

export interface CarouselConfig {
  /** Build 58 (A3): real slides in the source DOM at
   *  extraction (loop clones excluded). */
  slideCount?: number;
  perViewDesktop: number;
  /** Build 74 (WS1, ruling F10b): columns ACTUALLY visible
   *  at rest in the capture geometry (slides overlapping
   *  the track's clip box by >= 50%) — the declared
   *  data-slides-desktop can overstate it (Stepprs
   *  testimonials declare 4, show 3). Derived in actions.ts
   *  where the geometry map lives. */
  visibleColsDesktop?: number;
  perViewMobile: number;
  perMoveDesktop: number;
  gapDesktopPx: number;
  gapMobilePx: number;
  /** Build 62 (WS-C): the component's measured side
   *  padding per breakpoint (the track's peek padding).
   *  The desktop value distills into the section CSS as a
   *  static track padding; the mobile value lived in the
   *  source's JS/media switch — the clone re-applies it at
   *  ≤749px or the track window stays desktop-padded
   *  (Stepprs testimonials: 150px right padding at 380px,
   *  a 230px window). 0 = not measured. */
  sidePaddingDesktopPx?: number;
  sidePaddingMobilePx?: number;
  autoplay: boolean;
  autoplayMs: number;
  /** The list's capture-time translateX magnitude (px):
   *  the source carousel's frozen scroll position, a
   *  captured state the clone reproduces as its initial
   *  window (same principle as detailsOpenFlags). */
  initialOffsetPx: number;
  loop: boolean;
  destroyDesktop: boolean;
  arrows: boolean;
  dots: boolean;
}

/** Build 56 (G-CAROUSEL): find the section's measured
 *  Splide carousel, normalize its markup for the clone's
 *  vanilla construct, and return its configuration. The
 *  config comes ONLY from the component's own data
 *  attributes (measured at the source); a section without
 *  a <splide-component> has no measured carousel and keeps
 *  the legacy snap controller. Mutations on the tree:
 *  loop-clone slides (class token ending --clone) are
 *  removed — they are runtime-generated duplicates of real
 *  slides, not content — and the list's inline transform
 *  (the capture-time scroll position, a lifecycle state)
 *  is stripped so the clone rests at index 0. */
function processCarousel(
  root: El,
): { config: CarouselConfig; listEl?: El } | undefined {
  let comp: El | undefined;
  walk(root, (el) => {
    if (!comp && el.tag === "splide-component") comp = el;
  }, root);
  if (!comp) return undefined;
  let initialOffsetPx = 0;
  const num = (name: string, dflt: number): number => {
    const v = parseFloat(attrOf(comp!, name));
    return Number.isFinite(v) && v > 0 ? v : dflt;
  };
  let arrows = false;
  let dots = false;
  let list: El | undefined;
  walk(comp, (el) => {
    const cls = attrOf(el, "class");
    if (/splide__arrow/.test(cls)) arrows = true;
    if (/splide__pagination/.test(cls)) dots = true;
    if (!list && /(?:^|\s)splide__list(?:\s|$)/.test(cls)) list = el;
  }, comp);
  let slideCount: number | undefined;
  if (list) {
    list.children = list.children.filter((c) => {
      if (typeof c === "string") return true;
      const cls = attrOf(c, "class");
      return !cls.split(/\s+/).some((t) => t.endsWith("--clone"));
    });
    // Build 58 (A3): the section's REAL slide count in the
    // source DOM (loop clones removed above — runtime
    // duplicates, not content). Recorded so the draft build
    // can cross-check the preserved section against it: a
    // shortfall surfaces as a NAMED warning on the draft,
    // never a silent drop (the coverage guarantee).
    slideCount = list.children.filter((c) => typeof c !== "string").length;
    const style = attrOf(list, "style");
    const tx = /translateX\(\s*(-?[\d.]+)px\s*\)/i.exec(style);
    if (tx && tx[1]) initialOffsetPx = Math.abs(parseFloat(tx[1]));
    if (/transform/i.test(style)) {
      const kept = style
        .split(";")
        .map((d) => d.trim())
        .filter((d) => d && !/^transform\s*:/i.test(d));
      setAttr(list, "style", kept.join("; "));
    }
  }
  return { listEl: list, config: {
    slideCount,
    initialOffsetPx,
    perViewDesktop: num("data-slides-desktop", 1),
    perViewMobile: num("data-slides-mobile", num("data-slides-desktop", 1)),
    perMoveDesktop: num("data-per-move-desktop", 1),
    gapDesktopPx: num("data-gap-desktop", 0),
    gapMobilePx: num("data-gap-mobile", num("data-gap-desktop", 0)),
    sidePaddingDesktopPx: num("data-side-padding-desktop", 0),
    sidePaddingMobilePx: num("data-side-padding-mobile", 0),
    autoplay: attrOf(comp, "data-autoplay") === "true",
    autoplayMs: num("data-autoplay-speed", 5) * 1000,
    loop: attrOf(comp, "data-type") === "loop",
    destroyDesktop: attrOf(comp, "data-destroy-desktop") === "true",
    arrows,
    dots,
  } };
}

/** App-widget signatures whose sections are runtime-rendered
 *  by a third-party app: when the section's visible text is
 *  nearly empty, the section is a SHELL — cloning the shell
 *  paints a dead zone (FeetyFirst region-39: a full screen of
 *  white under the Before/After slider). */
const APP_WIDGET_SIGNATURES: [RegExp, string][] = [
  // ROOT markers only — a star badge inside a product card
  // (jdgm-preview-badge) must never collapse a buy box.
  [/jdgm-review-widget|jdgm-reviews-grid|jdgm-review-snippet|judgeme_product_reviews|jdgm-all-reviews/i, "Judge.me"],
  [/loox-reviews|id="looxReviews"/i, "Loox"],
  [/data-oke-reviews|okeReviews/i, "Okendo"],
  [/stamped-main-widget/i, "Stamped"],
  [/ryviu-reviews/i, "Ryviu"],
];

export function visibleTextOf(html: string): string {
  return html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function appWidgetOf(html: string): string | null {
  const hit = APP_WIDGET_SIGNATURES.find(([re]) => re.test(html));
  return hit ? hit[1] : null;
}

/** @deprecated name kept for the B50 test contract — the
 *  shell test is now root-marker based (see appWidgetOf). */
export function appWidgetShellOf(rawHtml: string): string | null {
  return appWidgetOf(rawHtml);
}

/** Per-item open state of a section's <details> elements. */
export function detailsOpenFlagsOf(html: string): boolean[] {
  const tags = html.match(/<details\b[^>]*>/gi) ?? [];
  return tags.map((t) => /\sopen(\s|=|>)/.test(t) || /\sopen\s*\/>/.test(t));
}

export const SETTING_PLACEHOLDER = (id: string) => `[[csp-set:${id}]]`;
export const BLOCK_PLACEHOLDER = (id: string) => `[[csp-block:${id}]]`;
export const MAX_SECTION_SETTINGS = 25;

// ---------------------------------------------------------------------
// Mini DOM (sections are capped ~30k chars; a small tag-stack parser
// is enough and keeps this module dependency-free).
// ---------------------------------------------------------------------

interface El {
  tag: string;
  attrs: [string, string][];
  children: (El | string)[];
}

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);

/** Decode the five core HTML entities in ONE pass (no double
 *  decoding). The mini-DOM holds RAW text/attribute values —
 *  exactly like a browser DOM — and serializers escape once at
 *  output. Before this, a value harvested from serialized HTML
 *  carried "&amp;" literally, and every downstream escape round
 *  compounded it ("&amp;amp;amp;" in production drafts, Handoff
 *  4B D3), corrupting URLs the mirror then could not match. */
export function decodeHtmlEntities(v: string): string {
  if (!v.includes("&")) return v;
  return v.replace(/&(?:amp|quot|#39|#x27|lt|gt|apos);/g, (m) => {
    switch (m) {
      case "&amp;": return "&";
      case "&quot;": return '"';
      case "&#39;": case "&#x27;": case "&apos;": return "'";
      case "&lt;": return "<";
      default: return ">";
    }
  });
}

export function parseHtml(html: string): El {
  const root: El = { tag: "#root", attrs: [], children: [] };
  const stack: El[] = [root];
  const tokenRe = /<!--[\s\S]*?-->|<![^>]*>|<\/?[a-zA-Z][^>]*>|[^<]+/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html))) {
    const tok = m[0];
    if (tok.startsWith("<!--") || tok.startsWith("<!")) continue;
    if (tok.startsWith("</")) {
      const name = tok.slice(2, -1).trim().toLowerCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i]!.tag === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (tok.startsWith("<")) {
      const inner = tok.slice(1, -1);
      const selfClose = /\/\s*$/.test(inner);
      const nameM = inner.match(/^([a-zA-Z][\w-]*)/);
      if (!nameM) continue;
      const tag = nameM[1]!.toLowerCase();
      const attrSrc = inner.slice(nameM[0].length);
      const attrs: [string, string][] = [];
      const attrRe = /([\w-]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
      let am: RegExpExecArray | null;
      while ((am = attrRe.exec(attrSrc))) {
        attrs.push([
          am[1]!.toLowerCase(),
          decodeHtmlEntities(am[3] ?? am[4] ?? am[5] ?? ""),
        ]);
      }
      const el: El = { tag, attrs, children: [] };
      stack[stack.length - 1]!.children.push(el);
      if (!selfClose && !VOID_TAGS.has(tag)) stack.push(el);
      continue;
    }
    stack[stack.length - 1]!.children.push(decodeHtmlEntities(tok));
  }
  return root;
}

function escAttr(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

export function serializeHtml(node: El | string): string {
  if (typeof node === "string") return node;
  if (node.tag === "#root") return node.children.map(serializeHtml).join("");
  const attrs = node.attrs
    .map(([k, v]) => (v === "" ? ` ${k}` : ` ${k}="${escAttr(v)}"`))
    .join("");
  if (VOID_TAGS.has(node.tag)) return `<${node.tag}${attrs}>`;
  return `<${node.tag}${attrs}>${node.children.map(serializeHtml).join("")}</${node.tag}>`;
}

function attrOf(el: El, name: string): string {
  return el.attrs.find(([k]) => k === name)?.[1] ?? "";
}
function setAttr(el: El, name: string, value: string): void {
  const found = el.attrs.find(([k]) => k === name);
  if (found) found[1] = value;
  else el.attrs.push([name, value]);
}
function textOf(el: El): string {
  return el.children
    .map((c) => (typeof c === "string" ? c : textOf(c)))
    .join("");
}
function walk(el: El, fn: (el: El, parent: El) => void, parent: El): void {
  fn(el, parent);
  for (const c of el.children) {
    if (typeof c !== "string") walk(c, fn, el);
  }
}

// ---------------------------------------------------------------------
// Sanitization beyond sanitizeSnippet: drop embed/iframe/object
// elements entirely, unwrap <form> (keep children, drop the posting
// target), strip scroll-reveal attributes/classes.
// ---------------------------------------------------------------------

const REVEAL_CLASS_RE =
  /(^|\s)(aos-init|aos-animate|wow|reveal|reveal-init|invisible|opacity-0|scroll-trigger|animate--[\w-]+)(\s|$)/;

/** Build 47 (M3d): carousel loop duplicates (Splide's
 *  splide__slide--clone, Swiper's swiper-slide-duplicate,
 *  Slick's slick-cloned, any "--clone" class token or a
 *  data-clone marker) are JS-generated copies of real
 *  slides. Preserved verbatim they render as REAL extra
 *  slides — the Splide clone sat outside the track's
 *  transform and blew the page 32px wide on draft 144
 *  (HORIZONTAL_OVERFLOW_BLOWOUT), and clones extracted as
 *  repeater items duplicate cards. The clone's own
 *  micro-controller rebuilds looping from the real slides;
 *  the duplicates are pruned at distill, structurally,
 *  for every carousel library. */
export function isLoopCloneElement(el: El): boolean {
  if (el.attrs.some(([k]) => k === "data-clone")) return true;
  const cls = attrOf(el, "class");
  if (!cls) return false;
  return cls
    .split(/\s+/)
    .some(
      (t) =>
        t === "cloned" ||
        t === "swiper-slide-duplicate" ||
        t === "slick-cloned" ||
        t.endsWith("--clone"),
    );
}

function pruneLoopClones(node: El): void {
  node.children = node.children.filter(
    (c) => typeof c === "string" || !isLoopCloneElement(c),
  );
  for (const c of node.children) {
    if (typeof c !== "string") pruneLoopClones(c);
  }
}

/** Build 49 (B49-4): captured NON-CONTENT states that must
 *  never reach a clone render.
 *  (a) App DATA ISLANDS: elements whose class carries a
 *  `data-json` token (Judge.me's jdgm-reviews-grid-widget-
 *  data-json and its kin) hold machine payloads for the
 *  app's own JS; without that JS the payload paints as a
 *  wall of JSON text above the buy box (Steppillow, report
 *  143 eye pass). They are data, not content — removed.
 *  (b) Captured LOADING states: overlay/badge elements the
 *  source's JS would have replaced with real content
 *  (jm-loading-overlay, "LOADING..." price badges on
 *  cross-sell cards). An element is a loading state when a
 *  class token says loading AND it is an overlay/badge/
 *  placeholder/spinner/skeleton, or when its whole text is
 *  a loading placeholder and it holds no media. */
function isDataIslandOrLoadingState(el: El): boolean {
  const cls = attrOf(el, "class") || "";
  const tokens = cls.split(/\s+/).filter(Boolean);
  if (tokens.some((t) => /data-json/i.test(t))) return true;
  // Build 50 (S1): the payload can also ride in a data-*-json
  // ATTRIBUTE (Judge.me's data-jdgm-json on the grid widget's
  // data div — the class test caught the element only when
  // its tag survived; the payload itself is the invariant).
  for (const [k, v] of el.attrs) {
    if (/^data-[\w-]*json$/i.test(k) && v.length > 400) return true;
  }
  const hasLoadingToken = tokens.some((t) => /(^|[-_])loading([-_]|$)/i.test(t));
  if (hasLoadingToken && tokens.some((t) => /overlay|badge|placeholder|spinner|skeleton/i.test(t))) {
    return true;
  }
  if (hasLoadingToken) {
    const text = textOf(el).trim();
    if (/^loading[.…]*$/i.test(text)) return true;
  }
  // A bare placeholder badge: the element's WHOLE text is a
  // loading placeholder and it holds no photo/video content
  // (the cross-sell price badge — "Massage Roller LOADING..."
  // — carries no loading class at all; its text is the tell).
  if (/^loading[.…]*$/i.test(textOf(el).trim())) {
    let hasMedia = false;
    walk(el, (c) => {
      if (c.tag === "img" || c.tag === "video") hasMedia = true;
    }, el);
    if (!hasMedia) return true;
  }
  return false;
}

function pruneDataIslandsAndLoadingStates(node: El): void {
  node.children = node.children.filter(
    (c) => typeof c === "string" || !isDataIslandOrLoadingState(c),
  );
  for (const c of node.children) {
    if (typeof c !== "string") pruneDataIslandsAndLoadingStates(c);
  }
}

/** Build 63 (WS-0 — Gemini ruling 2026-12-08): Stage-0
 *  Pre-Extraction DOM Hygiene. Hidden DOM was never
 *  sanitized before extraction, so modeled extractors ate
 *  it raw: Shopify's variant-picker a11y announcements
 *  ("Choosing a selection results in a full page refresh.")
 *  shipped as buy-box sales bullets on an unseen store, sr-only text
 *  leaked as content, and closed cart drawers fed countdown
 *  detection a SUBTOTAL + 1-minute timer. The signatures are
 *  structural, never theme classes of one store:
 *  - the `hidden` attribute;
 *  - ids in the a11y-* namespace (theme a11y helpers);
 *  - the screen-reader class family (visually-hidden /
 *    sr-only / screen-reader-text) — the cross-theme
 *    convention for text that exists only for assistive
 *    tech;
 *  - the clip:rect(0,...) visually-hidden inline pattern;
 *  - cart-drawer roots (#CartDrawer / cart-drawer tag or
 *    class) — a closed drawer is chrome, never page content.
 *  Returns the number of subtrees pruned. */
const SR_ONLY_CLASS_TOKENS = new Set([
  "visually-hidden",
  "sr-only",
  "screen-reader-text",
]);

export function isStage0HygieneNode(el: El): boolean {
  const id = attrOf(el, "id");
  if (el.attrs.some(([k]) => k === "hidden")) return true;
  if (/^a11y-/i.test(id)) return true;
  if (/^cartdrawer$/i.test(id.replace(/[-_]/g, ""))) return true;
  if (el.tag === "cart-drawer") return true;
  const cls = attrOf(el, "class");
  if (cls) {
    const tokens = cls.split(/\s+/);
    if (tokens.some((t) => SR_ONLY_CLASS_TOKENS.has(t))) return true;
    if (tokens.some((t) => t.toLowerCase() === "cart-drawer")) return true;
  }
  const style = attrOf(el, "style");
  if (/clip\s*:\s*rect\(\s*0/i.test(style)) return true;
  return false;
}

export function pruneStage0Hygiene(root: El): number {
  let removed = 0;
  const visit = (el: El): void => {
    el.children = el.children.filter((c) => {
      if (typeof c === "string") return true;
      if (isStage0HygieneNode(c)) {
        removed++;
        return false;
      }
      return true;
    });
    for (const c of el.children) {
      if (typeof c !== "string") visit(c);
    }
  };
  visit(root);
  return removed;
}

export function sanitizeForPreservation(
  html: string,
  sourceOrigin: string,
  sectionId: string,
): { html: string; animations: AnimationRecord[] } {
  const animations: AnimationRecord[] = [];
  let out = html
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, "")
    .replace(/<object\b[\s\S]*?<\/object>/gi, "")
    .replace(/<embed\b[^>]*>/gi, "")
    .replace(/<form\b[^>]*>/gi, "")
    .replace(/<\/form>/gi, "");
  out = sanitizeSnippet(out, sourceOrigin);
  const root = parseHtml(out);
  pruneLoopClones(root);
  pruneDataIslandsAndLoadingStates(root);
  // Build 63 (WS-0): Stage-0 hygiene — hidden/a11y/drawer
  // subtrees never reach any construct's extraction.
  pruneStage0Hygiene(root);
  // Build 48 (B7, addendum): shared-placeholder lazy
  // promotion. On slider-driven pages the live DOM gives
  // every offscreen slide the SAME resolved src (the active
  // slide's image, swapped in by the slider's own JS) while
  // each slide's data-src keeps its own real image — bản
  // 146's eye pass: all four "Built for All Purposes" cards
  // showed the first card's photo, and the reviews rail
  // repeated the first reviewer's photo. The structural
  // signature is exact: one src value shared by >=2 imgs
  // whose data-src values are distinct and differ from it.
  // Those data-srcs are the per-item truth and are promoted
  // BEFORE parameterization reads src. A genuinely repeated
  // photo (same data-src too, or no data-src at all) is
  // untouched — the clone keeps the source's repetition.
  {
    const imgs: El[] = [];
    walk(
      root,
      (el) => {
        if (el.tag === "img") imgs.push(el);
      },
      root,
    );
    const lazyOf = (el: El): string =>
      attrOf(el, "data-src") ||
      attrOf(el, "data-lazy") ||
      attrOf(el, "data-lazy-src") ||
      attrOf(el, "data-original");
    const bySrc = new Map<string, El[]>();
    for (const im of imgs) {
      const src = attrOf(im, "src");
      if (src && lazyOf(im) && lazyOf(im) !== src) {
        const list = bySrc.get(src) ?? [];
        list.push(im);
        bySrc.set(src, list);
      }
    }
    for (const group of bySrc.values()) {
      if (group.length < 2) continue;
      const lazies = new Set(group.map((im) => lazyOf(im)));
      if (lazies.size < 2) continue;
      for (const im of group) setAttr(im, "src", lazyOf(im));
    }
  }
  walk(
    root,
    (el, parent) => {
      if (el.tag === "#root") return;
      // data-aos / data-reveal attributes mark JS scroll-reveal:
      // the animation can never run in a static clone, so the
      // attribute goes and the skip is recorded (Binary Animation
      // Policy — the element must render in its final state).
      const revealAttrs = el.attrs.filter(([k]) =>
        /^data-(aos|reveal|animate)/.test(k),
      );
      if (revealAttrs.length > 0) {
        animations.push({
          sectionId,
          name: revealAttrs.map(([k]) => k).join(","),
          trigger: "scroll-reveal",
          action: "neutralized",
        });
        el.attrs = el.attrs.filter(([k]) => !/^data-(aos|reveal|animate)/.test(k));
      }
      const cls = attrOf(el, "class");
      if (cls && REVEAL_CLASS_RE.test(` ${cls} `)) {
        animations.push({
          sectionId,
          name: `class:${cls.split(/\s+/).filter((c) => REVEAL_CLASS_RE.test(` ${c} `)).join(",")}`,
          trigger: "scroll-reveal",
          action: "neutralized",
        });
        setAttr(
          el,
          "class",
          cls
            .split(/\s+/)
            .filter((c) => c && !REVEAL_CLASS_RE.test(` ${c} `))
            .join(" "),
        );
      }
      // CS-4 (Handoff 4A): lazy-media hydration — promote
      // data-src / data-srcset / data-lazy to the real attributes
      // BEFORE the mirror pass harvests URLs, and normalize
      // protocol-relative URLs to https:. An <img> whose src is
      // absent or a data: placeholder takes its data-src.
      if (el.tag === "img") {
        const src = attrOf(el, "src");
        const dataSrc = attrOf(el, "data-src") || attrOf(el, "data-lazy");
        if (dataSrc && (!src || src.startsWith("data:"))) {
          setAttr(el, "src", dataSrc);
        }
        if (!attrOf(el, "srcset")) {
          const dss = attrOf(el, "data-srcset");
          if (dss) setAttr(el, "srcset", dss);
        }
      }
      if (el.tag === "source") {
        if (parent && parent.tag === "video") {
          // Build 49 (B49-9): a <source> inside a <video>
          // plays from its SRC — the old branch stuffed the
          // data-src into srcset (a picture-only attribute,
          // ignored in video), leaving the element with no
          // playable source at all: the clone's hero video
          // showed "Unable to play media." (Steppillow).
          // Promote data-src -> src and drop the meaningless
          // srcset on video sources.
          const vds = attrOf(el, "data-src");
          if (vds && !attrOf(el, "src")) setAttr(el, "src", vds);
          el.attrs = el.attrs.filter(
            ([k]) => k !== "data-src" && k !== "srcset" && k !== "data-srcset",
          );
        } else if (!attrOf(el, "srcset")) {
          const dss = attrOf(el, "data-srcset") || attrOf(el, "data-src");
          if (dss) setAttr(el, "srcset", dss);
        }
      }
      if (el.tag === "video") {
        const vsrc = attrOf(el, "src");
        const vdata = attrOf(el, "data-src");
        if (vdata && !vsrc) setAttr(el, "src", vdata);
        // Build 50 (S8, Steppillow amendment): a <source>
        // child carrying data-src is the same lazy shape one
        // level down — the hero video in image_with_text
        // sections ships <source data-src="….mp4"> with no
        // src anywhere, so the media mirror never harvested
        // it and the clone lost the video entirely (draft
        // 156: source 1 video, clone 0). Promote it, and the
        // video's own data-src on the <video> element too.
        for (const c of el.children) {
          if (typeof c === "string" || c.tag !== "source") continue;
          const ssrc = attrOf(c, "src");
          const sdata = attrOf(c, "data-src");
          if (sdata && !ssrc) setAttr(c, "src", sdata);
        }
      }
      for (const name of ["src", "srcset", "poster"]) {
        const v = attrOf(el, name);
        if (v && v.includes("//")) {
          setAttr(
            el,
            name,
            v.replace(/(^|\s|,)\s*\/\//g, "$1https://"),
          );
        }
      }
      // CS-4: mark explicit ambient background covers (absolutely
      // positioned + object-fit cover) so the renderer's overflow
      // guard can exempt exactly those elements.
      {
        const st = attrOf(el, "style");
        if (
          st &&
          /position\s*:\s*absolute/i.test(st) &&
          (/object-fit\s*:\s*cover/i.test(st) || /inset\s*:\s*0/i.test(st))
        ) {
          setAttr(el, "data-csp-cover", "1");
        }
      }
      // Inline initial-hidden traps: style="opacity: 0" etc. set by
      // a reveal library's inline bootstrap.
      const style = attrOf(el, "style");
      // WS4: deterrent inline CSS never survives sanitization.
      if (style && /user-select\s*:\s*none/i.test(style)) {
        setAttr(el, "style", stripDeterrentDeclarations(style));
      }
      if (style && /(^|;)\s*opacity\s*:\s*0(\.0+)?\s*(;|$)/i.test(style)) {
        animations.push({
          sectionId,
          name: "inline opacity:0",
          trigger: "css-initial-hidden",
          action: "neutralized",
        });
        setAttr(
          el,
          "style",
          style
            .replace(/(^|;)\s*opacity\s*:\s*0(\.0+)?\s*(?=;|$)/gi, "$1")
            .replace(/(^|;)\s*visibility\s*:\s*hidden\s*(?=;|$)/gi, "$1")
            .trim(),
        );
      }
    },
    root,
  );
  return { html: serializeHtml(root), animations };
}

// ---------------------------------------------------------------------
// CSS distillation: keep only the rules that target nodes inside
// the section, scope every selector under #csp-sec-<id>, namespace
// @keyframes, and neutralize initial-hidden reveal traps in the
// kept declarations (Binary Animation Policy, rulebook §3).
// ---------------------------------------------------------------------

interface CssRule {
  prelude: string;
  body: string;
}

/** Split a stylesheet into top-level rules (brace-matched). */
export function splitCssRules(css: string): CssRule[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: CssRule[] = [];
  let i = 0;
  while (i < clean.length) {
    const open = clean.indexOf("{", i);
    if (open < 0) break;
    const prelude = clean.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < clean.length && depth > 0) {
      if (clean[j] === "{") depth++;
      else if (clean[j] === "}") depth--;
      j++;
    }
    if (depth !== 0) break;
    rules.push({ prelude, body: clean.slice(open + 1, j - 1) });
    i = j;
  }
  return rules;
}

export interface SectionVocabulary {
  tags: Set<string>;
  classes: Set<string>;
  ids: Set<string>;
  /** Build 49 (B49-6): attribute selectors are layout too —
   *  [role="progressbar"], [data-aos], [type="checkbox"] rules
   *  carry real layout/behaviour declarations, and the section
   *  DOM's own attribute names/values are the evidence they
   *  apply here. */
  attrs: Map<string, Set<string>>;
}

export function sectionVocabulary(root: El): SectionVocabulary {
  const vocab: SectionVocabulary = {
    tags: new Set(),
    classes: new Set(),
    ids: new Set(),
    attrs: new Map(),
  };
  walk(
    root,
    (el) => {
      if (el.tag === "#root") return;
      vocab.tags.add(el.tag);
      for (const c of attrOf(el, "class").split(/\s+/)) {
        if (c) vocab.classes.add(c);
      }
      const id = attrOf(el, "id");
      if (id) vocab.ids.add(id);
      for (const [name, value] of el.attrs) {
        if (name === "class" || name === "id") continue;
        const set = vocab.attrs.get(name) ?? new Set<string>();
        set.add(value);
        vocab.attrs.set(name, set);
      }
    },
    root,
  );
  return vocab;
}

const GLOBAL_ONLY_RE =
  /^(html|body|:root|\*|head|::selection|::before|::after)\b/;

/** Does any compound of this selector reference the section's own
 *  vocabulary (a class/id/tag the section actually contains)? */
function selectorTouchesSection(
  selector: string,
  vocab: SectionVocabulary,
): boolean {
  if (GLOBAL_ONLY_RE.test(selector.trim())) return false;
  for (const m of selector.matchAll(/\.([\w-]+)/g)) {
    if (vocab.classes.has(m[1]!)) return true;
  }
  for (const m of selector.matchAll(/#([\w-]+)/g)) {
    if (vocab.ids.has(m[1]!)) return true;
  }
  for (const m of selector.matchAll(/(?:^|[\s>+~])([a-zA-Z][\w-]*)/g)) {
    if (vocab.tags.has(m[1]!.toLowerCase())) return true;
  }
  // Build 49 (B49-6): an attribute selector touches the
  // section when the section DOM carries that attribute —
  // with the named value when the selector pins one
  // ([role="progressbar"] on CloudSole carried the stats
  // ring's width/animation/counter rules; class/id/tag-only
  // matching dropped the whole rule and the numbers never
  // painted). Operators ~= |= ^= $= *= all count: the value
  // set check applies to exact = only.
  for (const m of selector.matchAll(/\[([\w-]+)(?:\s*([~|^$*]?=)\s*["']?([^\]"'\s]+)["']?)?\s*[is]?\]/g)) {
    const values = vocab.attrs.get(m[1]!.toLowerCase());
    if (!values) continue;
    if (!m[2] || m[2] === "~=" || m[2] === "|=") return true;
    if (m[2] === "=" && m[3] !== undefined && values.has(m[3])) return true;
    if (m[2] !== "=") return true;
  }
  return false;
}

const REVEALISH_RE = /reveal|aos|wow|fade|slide-?(in|up)|appear|inview/i;

/** Build 54 (A1): one selector member of a BASE rule — a
 *  universal or document-root form, optionally carrying a
 *  pseudo-element: `*`, `*::before`, `::after`, `html`,
 *  `body`, `:root`. Anything with a class/id/ancestor is
 *  NOT a base member (that is ordinary or root-anchored
 *  territory). */
const BASE_MEMBER_RE =
  /^(\*|html|body|:root)?(::?(?:before|after|selection|marker|placeholder|first-line|first-letter))?$/i;

/** Build 54 (A1): when EVERY member of a selector list is a
 *  base member, rewrite the list onto the section wrapper:
 *  the wrapper stands in for the document root, and a
 *  universal member maps to wrapper + descendants. Returns
 *  null when the list is not a pure base list. `rootSelf`
 *  marks lists that anchor on html/body/:root themselves —
 *  their custom properties stay with the Build 53
 *  referenced-vars path and their root font-size stays
 *  numeric (documentContext), so both are stripped from
 *  the emitted body by stripRootSelfDeclarations. */
export function scopeBaseSelectorList(
  prelude: string,
  scope: string,
): { scoped: string; rootSelf: boolean } | null {
  const members = splitSelectorList(prelude);
  if (members.length === 0) return null;
  const out: string[] = [];
  let rootSelf = false;
  for (const raw of members) {
    const m = raw.trim().match(BASE_MEMBER_RE);
    if (!m || (!m[1] && !m[2])) return null;
    const pseudo = m[2] ?? "";
    const base = (m[1] ?? "*").toLowerCase();
    if (base === "*") {
      out.push(`${scope}${pseudo}`, `${scope} *${pseudo}`);
    } else {
      rootSelf = true;
      out.push(`${scope}${pseudo}`);
    }
  }
  return { scoped: out.join(", "), rootSelf };
}

/** Build 54 (A1): from a root-self base rule's body, remove
 *  the declarations another mechanism owns: custom
 *  properties (Build 53 referenced vars, emitted scoped
 *  per section with resolved values) and the root
 *  font-size (Build 53 documentContext, numeric only —
 *  never emitted CSS). */
export function stripRootSelfDeclarations(body: string): string {
  return body
    .replace(/(^|;)\s*--[\w-]+\s*:[^;]*(;|$)/g, "$1")
    .replace(/(^|;)\s*font-size\s*:[^;]*(;|$)/gi, "$1")
    // Build 55 (B55-PAINT): a root-hiding declaration
    // (display:none / visibility:hidden on html/body/:root)
    // can never be a faithful SCREEN rule — the source page
    // exists on screen, so its root is never hidden there.
    // The proven source is an anti-print deterrent sheet
    // (<style media="print">body{visibility:hidden
    // !important;display:none!important}</style>) whose
    // media context the captured CSS bundle flattens away;
    // scoped onto the section wrapper it killed six
    // FeetyFirst preserved sections wholesale. The wrapper
    // stands in for the document root ON SCREEN, so
    // root-hiding declarations are stripped with the other
    // root-only state above.
    .replace(/(^|;)\s*display\s*:\s*none\b[^;]*(;|$)/gi, "$1")
    .replace(/(^|;)\s*visibility\s*:\s*(hidden|collapse)\b[^;]*(;|$)/gi, "$1")
    .trim();
}

/** WS4 (Handoff 4A, FeetyFirst family ruling): deterrent CSS —
 *  user-select:none (and vendor prefixes) is an anti-copy
 *  mechanism of the SOURCE page; a clone never inherits it.
 *  Strips those declarations from a declaration block or an
 *  inline style value. */
export function stripDeterrentDeclarations(body: string): string {
  return body
    .replace(/(^|;)\s*(-webkit-|-moz-|-ms-)?user-select\s*:\s*none\s*;?/gi, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function neutralizeDeclarations(
  body: string,
  selectorForRecord: string,
  sectionId: string,
  animations: AnimationRecord[],
): string {
  let out = stripDeterrentDeclarations(body);
  // Declaration-boundary anchoring (Handoff 4B, D3 tail): the
  // neutralizers below must only ever remove a WHOLE declaration.
  // The unanchored forms matched inside longer property names —
  // "backface-visibility:hidden" lost its "visibility:hidden" tail
  // and spliced the FOLLOWING declaration into a bogus property
  // ("backface-display:-ms-flexbox", "backface-box-sizing:..."),
  // silently destroying layout declarations in distilled CSS
  // (Splide rail rules in the Stepprs UGC/expert sections).
  const hiddenOpacity = /(^|;)\s*opacity\s*:\s*0(\.0+)?\s*(;|$)/i;
  if (hiddenOpacity.test(out)) {
    animations.push({
      sectionId,
      name: `opacity:0 on ${selectorForRecord.slice(0, 60)}`,
      trigger: REVEALISH_RE.test(selectorForRecord)
        ? "scroll-reveal"
        : "css-initial-hidden",
      action: "neutralized",
    });
    out = out.replace(/(^|;)\s*opacity\s*:\s*0(\.0+)?\s*(?=;|$)/gi, "$1");
  }
  if (/(^|;)\s*visibility\s*:\s*hidden\s*(;|$)/i.test(out)) {
    animations.push({
      sectionId,
      name: `visibility:hidden on ${selectorForRecord.slice(0, 60)}`,
      trigger: REVEALISH_RE.test(selectorForRecord)
        ? "scroll-reveal"
        : "css-initial-hidden",
      action: "neutralized",
    });
    out = out.replace(/(^|;)\s*visibility\s*:\s*hidden\s*(?=;|$)/gi, "$1");
  }
  const offCanvas =
    /(^|;)\s*(-webkit-|-moz-|-ms-)?transform\s*:\s*translate[XY]?\(\s*-?\d{3,}(\.\d+)?(px|%)\s*\)/i;
  if (offCanvas.test(out)) {
    animations.push({
      sectionId,
      name: `off-canvas transform on ${selectorForRecord.slice(0, 60)}`,
      trigger: "scroll-reveal",
      action: "neutralized",
    });
    out = out.replace(
      /(^|;)\s*(-webkit-|-moz-|-ms-)?transform\s*:\s*translate[XY]?\([^)]*\)\s*(?=;|$)/gi,
      "$1",
    );
  }
  return out.trim();
}

export interface DistilledCss {
  css: string;
  animations: AnimationRecord[];
  /** Build 54 (A1): base rules (universal / document-root
   *  selector lists) emitted scoped onto the section
   *  wrapper — the execution-witness count. */
  baseHits: number;
  /** Hex colors by frequency in the KEPT css (for the color
   *  setting's measured default). */
  colorCounts: [string, number][];
}

/** Rewrite url(...) references inside a CSS body against the
 *  stylesheet's OWN source URL (CS-3, Handoff 4A): a relative
 *  font/asset URL resolves against the sheet it was written in,
 *  never against the page or the clone's blob: base. data: and
 *  absolute http(s) URLs pass through; protocol-relative gains
 *  https:. */
export function rewriteCssUrls(body: string, baseUrl: string): string {
  return body.replace(
    /url\(\s*(["']?)([^"')]+)\1\s*\)/g,
    (whole, _q: string, raw: string) => {
      const u = raw.trim();
      if (!u || u.startsWith("data:") || u.startsWith("#")) return whole;
      if (/^https?:\/\//i.test(u)) return whole;
      if (u.startsWith("//")) return `url("https:${u}")`;
      if (!baseUrl) return whole;
      try {
        return `url("${new URL(u, baseUrl).href}")`;
      } catch {
        return whole;
      }
    },
  );
}

/** Split a selector LIST on top-level commas only. A naive
 *  split(",") shreds functional pseudo-classes whose argument
 *  is itself a selector list — :not([disabled],[disabled=true],
 *  .button--tertiary) in Dawn's base.css became ":not([disabled]"
 *  + "[disabled=true]" + ".button--tertiary)", and the
 *  unbalanced fragment poisoned the rest of the sheet at parse
 *  time (Handoff 4B, D3). Commas inside ()/[] or quotes do not
 *  split. */
export function splitSelectorList(prelude: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let cur = "";
  for (const ch of prelude) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (ch === "," && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Parens/brackets balanced (depth never negative, ends at 0),
 *  ignoring quoted stretches. */
export function selectorBalanced(selector: string): boolean {
  let depth = 0;
  let quote = "";
  for (const ch of selector) {
    if (quote) {
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0 && !quote;
}

/** Build 52 (A2): the section's EFFECTIVE surface on the
 *  source page. A preserved fragment's own root is often
 *  transparent — its visible surface comes from an ANCESTOR
 *  the segmentation cut away (the Stepprs announcement
 *  fragment is only the timer widget; its black surface
 *  lives on the widget's .sbf-bar ancestor). The capture's
 *  geometry map records every element's computed background
 *  plus the parent chain, so the surface is recoverable by
 *  measurement: match the fragment's root element (tag +
 *  class set) to a geometry entry, then walk its parentNid
 *  chain to the first non-transparent background. Returns
 *  null when nothing provable exists (no geometry, no
 *  match, or the whole chain is transparent) — the renderer
 *  then behaves exactly as before. */
export function effectiveSurfaceBg(
  rootHtml: string,
  geometry: {
    nid: number;
    parentNid: number;
    tag: string;
    cls: string;
    styles?: { backgroundColor?: string };
  }[],
): string | null {
  if (!rootHtml || geometry.length === 0) return null;
  let rootEl: El | null = null;
  try {
    const tree = parseHtml(rootHtml);
    const find = (el: El): El | null => {
      for (const c of el.children) {
        if (typeof c !== "string") return c;
      }
      return null;
    };
    rootEl = find(tree);
  } catch {
    return null;
  }
  if (!rootEl) return null;
  const rootClasses = attrOf(rootEl, "class").split(/\s+/).filter(Boolean);
  if (rootClasses.length === 0) return null;
  const byNid = new Map(geometry.map((e) => [e.nid, e]));
  const transparent = (bg?: string): boolean =>
    !bg || bg === "transparent" || bg === "rgba(0, 0, 0, 0)";
  for (const cand of geometry) {
    if (cand.tag.toLowerCase() !== rootEl.tag.toLowerCase()) continue;
    const candClasses = new Set((cand.cls || "").split(/\s+/).filter(Boolean));
    if (!rootClasses.every((c) => candClasses.has(c))) continue;
    let cur: typeof cand | undefined = cand;
    const seen = new Set<number>();
    while (cur && !seen.has(cur.nid)) {
      seen.add(cur.nid);
      const bg = cur.styles?.backgroundColor;
      if (!transparent(bg)) return bg!;
      cur = byNid.get(cur.parentNid);
    }
    return null; // matched the root; its chain is transparent
  }
  return null;
}

export function distillSectionCss(
  cssTexts: (string | { url: string; css: string })[],
  root: El,
  sectionId: string,
): DistilledCss {
  const vocab = sectionVocabulary(root);
  const scope = `#csp-sec-${sectionId}`;
  const animations: AnimationRecord[] = [];
  let baseHits = 0;
  const keyframeNames = new Map<string, string>();
  const kept: string[] = [];
  // CS-3: @font-face candidates, held back until the kept rules
  // reveal which families the section actually uses.
  const fontFaceCandidates: { family: string; body: string; sheetUrl: string }[] = [];
  // Build 49 (B49-6): @property candidates, same hold-back —
  // a registered custom property is what lets @keyframes
  // interpolate it (CloudSole's progress ring animates
  // --percentage from 0 to var(--value)); unregistered, the
  // animation is discrete and the ring never sweeps.
  const propertyCandidates: { name: string; body: string }[] = [];

  const processRules = (rules: CssRule[], sheetUrl: string): string[] => {
    const out: string[] = [];
    for (const rule of rules) {
      const prelude = rule.prelude.trim();
      if (!prelude) continue;
      if (/^@keyframes\b/i.test(prelude)) {
        const name = prelude.replace(/^@keyframes\s+/i, "").trim();
        const renamed = `${name}__${sectionId.replace(/[^a-z0-9]/gi, "")}`;
        keyframeNames.set(name, renamed);
        out.push(`@keyframes ${renamed} {${rule.body}}`);
        animations.push({
          sectionId,
          name,
          trigger: "css",
          action: "kept",
        });
        continue;
      }
      if (/^@(media|supports)\b/i.test(prelude)) {
        const inner = processRules(splitCssRules(rule.body), sheetUrl);
        if (inner.length > 0) out.push(`${prelude} { ${inner.join(" ")} }`);
        continue;
      }
      if (/^@font-face\b/i.test(prelude)) {
        const fam =
          rule.body.match(/font-family\s*:\s*([^;]+)/i)?.[1]?.trim().replace(/["']/g, "") ?? "";
        fontFaceCandidates.push({ family: fam, body: rule.body, sheetUrl });
        continue;
      }
      if (/^@property\b/i.test(prelude)) {
        const name = prelude.replace(/^@property\s+/i, "").trim();
        if (name.startsWith("--")) propertyCandidates.push({ name, body: rule.body });
        continue;
      }
      if (prelude.startsWith("@")) continue; // @import/@charset: theme-owned
      // Build 54 (A1): BASE rules — every selector member is
      // a universal or document-root form (`*`, `::before`,
      // `html`, `body`, `:root`). These used to be dropped
      // wholesale (GLOBAL_ONLY), which silently changed the
      // section's computation defaults: the proven case is
      // the theme box model (`html{box-sizing:border-box}` +
      // `*,::before,::after{box-sizing:inherit}`) — without
      // it, padded percentage columns compute content-box,
      // overflow their flex row and wrap (CloudSole stats
      // section, report 174). Emit the rule rewritten onto
      // the section wrapper, which stands in for the
      // document root inside the section.
      const base = scopeBaseSelectorList(prelude, scope);
      if (base !== null) {
        let body = neutralizeDeclarations(
          rule.body,
          prelude,
          sectionId,
          animations,
        );
        if (body && base.rootSelf) body = stripRootSelfDeclarations(body);
        if (body.trim()) {
          out.push(`${base.scoped} { ${body} }`);
          baseHits += 1;
        }
        continue;
      }
      const selectors = splitSelectorList(prelude);
      // A selector whose parens/brackets are unbalanced must
      // NEVER be emitted: in a browser it is not one dead rule —
      // the parser's error recovery swallows every following
      // rule in the sheet (the D3 geometry-collapse class:
      // distilled CSS "complete" in text, half of it unparsed).
      const surviving = selectors.filter(
        (s) => selectorBalanced(s) && selectorTouchesSection(s, vocab),
      );
      if (surviving.length === 0) continue;
      let body = neutralizeDeclarations(
        rule.body,
        surviving[0]!,
        sectionId,
        animations,
      );
      if (!body) continue;
      const scoped = surviving.map((s) => `${scope} ${s}`).join(", ");
      out.push(`${scoped} { ${body} }`);
    }
    return out;
  };

  for (const sheet of cssTexts) {
    const text = typeof sheet === "string" ? sheet : sheet.css;
    const sheetUrl = typeof sheet === "string" ? "" : sheet.url;
    kept.push(...processRules(splitCssRules(text), sheetUrl));
  }
  // CS-3: emit the @font-face blocks the section actually needs —
  // a family referenced by a kept rule, or ANY candidate when the
  // section's own markup carries private-use-area glyphs (icon
  // fonts speak in PUA codepoints; without the face they render
  // as empty boxes). URLs resolve against the sheet's own URL.
  let css = kept.join("\n");
  if (propertyCandidates.length > 0) {
    const props = propertyCandidates.filter((c) =>
      new RegExp(`var\\(\\s*${c.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(css) ||
      css.includes(`{ ${c.name}:`) || css.includes(` ${c.name}:`) || css.includes(`${c.name}:`),
    );
    if (props.length > 0) {
      css = `${props.map((c) => `@property ${c.name} {${c.body}}`).join("\n")}\n${css}`;
    }
  }
  if (fontFaceCandidates.length > 0) {
    const referenced = new Set<string>();
    for (const m of css.matchAll(/font-family\s*:\s*([^;}]+)/gi)) {
      for (const part of m[1]!.split(",")) {
        const fam = part.trim().replace(/["']/g, "");
        if (fam) referenced.add(fam.toLowerCase());
      }
    }
    const sectionText = textOf(root);
    const hasPua = /[\uE000-\uF8FF]/.test(sectionText);
    const faces = fontFaceCandidates.filter(
      (c) => hasPua || referenced.has(c.family.toLowerCase()),
    );
    if (faces.length > 0) {
      const faceCss = faces
        .map((c) => `@font-face { ${rewriteCssUrls(c.body, c.sheetUrl)} }`)
        .join("\n");
      css = css ? `${faceCss}\n${css}` : faceCss;
    }
  }
  // Rewrite animation references to the namespaced keyframes.
  for (const [orig, renamed] of keyframeNames) {
    css = css.replace(
      new RegExp(`(animation(?:-name)?\\s*:[^;}]*?)\\b${orig}\\b`, "g"),
      `$1${renamed}`,
    );
  }
  const colorCounts = new Map<string, number>();
  for (const m of css.matchAll(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g)) {
    const hex = m[0].toLowerCase();
    colorCounts.set(hex, (colorCounts.get(hex) ?? 0) + 1);
  }
  return {
    css,
    animations,
    baseHits,
    colorCounts: [...colorCounts.entries()].sort((a, b) => b[1] - a[1]),
  };
}

// ---------------------------------------------------------------------
// Parameterization: editable leaves → settings. Headings and text
// blocks → text/richtext; images → image_picker; links → url; the
// dominant measured color → one color setting. Repeating uniform
// sibling groups (≥3) become a block group whose item leaves are
// parameterized per item. Section settings hard-capped at 25
// (Shopify limit) — overflow leaves stay literal, in priority
// order: headings, images, color, text, urls.
// ---------------------------------------------------------------------

function slugId(prefix: string, n: number): string {
  return `${prefix}_${n}`;
}

function parameterizeTree(
  root: El,
  makeSetting: (
    type: PreservedSetting["type"],
    label: string,
    value: string,
    placeholder: (id: string) => string,
    icon?: boolean,
  ) => string | null,
  placeholder: (id: string) => string = SETTING_PLACEHOLDER,
  iconFontClasses?: ReadonlySet<string>,
): void {
  walk(
    root,
    (el) => {
      if (el.tag === "#root") return;
      if (/^h[1-6]$/.test(el.tag)) {
        const text = textOf(el).trim();
        if (text.length >= 2 && el.children.every((c) => typeof c === "string")) {
          const ph = makeSetting("text", `Heading (${el.tag})`, text, placeholder);
          if (ph) el.children = [ph];
        }
        return;
      }
      if (el.tag === "img") {
        const src = attrOf(el, "src") || attrOf(el, "data-src");
        if (src) {
          const ph = makeSetting("image_picker", "Image", src, placeholder);
          if (ph) setAttr(el, "src", ph);
        }
        const srcset = attrOf(el, "srcset") || attrOf(el, "data-srcset");
        if (srcset) setAttr(el, "srcset", srcset); // mirror pass localizes; not a setting
        return;
      }
      if (el.tag === "source") {
        return; // picture/source rides the mirror pass via srcset
      }
      if (el.tag === "video") {
        const poster = attrOf(el, "poster");
        if (poster) {
          const ph = makeSetting("image_picker", "Video poster", poster, placeholder);
          if (ph) setAttr(el, "poster", ph);
        }
        const src = attrOf(el, "src");
        if (src) {
          const ph = makeSetting("url", "Video URL", src, placeholder);
          if (ph) setAttr(el, "src", ph);
        }
        return;
      }
      if (el.tag === "a") {
        const href = attrOf(el, "href");
        if (href && href !== "#") {
          const ph = makeSetting("url", "Link", href, placeholder);
          if (ph) setAttr(el, "href", ph);
        }
        return;
      }
      if (
        ["p", "li", "blockquote", "span", "div", "td"].includes(el.tag) &&
        el.children.length > 0 &&
        el.children.every((c) => typeof c === "string")
      ) {
        const text = textOf(el).trim();
        if (text.length >= 12) {
          const ph = makeSetting(
            text.length > 140 ? "richtext" : "text",
            "Text",
            text,
            placeholder,
            iconLigatureLeaf(el, text, iconFontClasses) || undefined,
          );
          if (ph) el.children = [ph];
        }
      }
    },
    root,
  );
}

// ---------------------------------------------------------------------
// Block-group leaves, bound by STRUCTURAL PATH (CS-1/CS-2,
// Handoff 4A). The old binding was POSITIONAL: a counter walking
// each item in document order. Real repeater items are NOT
// uniform — one card carries a badge, another lacks an image,
// a review's first leaf is its author while the template's is
// its body — so positional binding shifted values into the
// wrong slots (every card showing item 0's title) and left
// tokens for leaves an item did not have (raw [[csp-block:…]]
// leaking into the rendered page). Binding by path — tag +
// index among same-tag siblings, from the item root — survives
// inserted/omitted elements of other tags, and a leaf an item
// lacks binds to "" (never a token, never a sibling's value).
// ---------------------------------------------------------------------

interface BoundLeaf {
  key: string;
  type: PreservedSetting["type"];
  label: string;
  /** Build 59 (F1): see PreservedSetting.icon. */
  icon?: boolean;
  read: () => string;
  write: (placeholder: string) => void;
  /** Build 58 (A1): a TEXT leaf whose content is a sole-child
   *  anchor — a Dawn card title (<h3><a href>Title</a></h3>)
   *  or a text block whose only content is a link (a
   *  multicolumn card's "Shipping & Returns" button-link
   *  inside its <p>). The anchor is the card's CTA: replacing
   *  the leaf's children with the bare placeholder (the old
   *  write) ate it, and every cloned card lost its link
   *  (report 185: primaryCta missing on c046b9b9 + 02d88229).
   *  When the leaf element carries such an anchor, write()
   *  puts the placeholder INSIDE it and the group builder
   *  binds the href per item under a derived values key
   *  (`<settingId>__href`, carried data — not an editor
   *  setting). Both accessors resolve the anchor dynamically
   *  so a transplanted anchor (below) is found too. */
  anchor?: {
    readHref: () => string | null;
    writeHref: (placeholder: string) => void;
    readAttrs: () => [string, string][] | null;
    /** Wrap the leaf's current children in a new <a> with
     *  these attrs (transplant: the template item lacks an
     *  anchor a sibling item carries). */
    wrap: (attrs: [string, string][]) => void;
  };
}

/** The sole-child anchor of a text leaf, when the leaf's
 *  only element child is an <a> with a real href and every
 *  other child is whitespace. Anything more complex (mixed
 *  text + link) is NOT rewritten — the placeholder replaces
 *  the whole leaf as before. */
function soleAnchorChild(el: El): El | null {
  const els = el.children.filter((c) => typeof c !== "string");
  if (els.length !== 1 || els[0]!.tag !== "a") return null;
  const a = els[0]!;
  const href = attrOf(a, "href");
  if (!href || href === "#") return null;
  if (el.children.some((c) => typeof c === "string" && c.trim() !== ""))
    return null;
  return a;
}

/** Anchor accessors for a text leaf element (see BoundLeaf). */
function anchorAccessors(el: El): Pick<BoundLeaf, "anchor"> {
  return {
    anchor: {
      readHref: () => {
        const a = soleAnchorChild(el);
        return a ? attrOf(a, "href") : null;
      },
      writeHref: (ph) => {
        const a = soleAnchorChild(el);
        if (a) setAttr(a, "href", ph);
      },
      readAttrs: () => {
        const a = soleAnchorChild(el);
        return a ? a.attrs.map(([k, v]) => [k, v] as [string, string]) : null;
      },
      wrap: (attrs) => {
        el.children = [
          {
            tag: "a",
            attrs: attrs.map(([k, v]) => [k, v] as [string, string]),
            children: el.children,
          },
        ];
      },
    },
  };
}

/** Build 59 (F1): is this text leaf an icon-font ligature?
 *  Shape: the whole text is one ligature name (snake_case or a
 *  single lowercase word) AND the element — or one of its
 *  inline descendants, when a wrapper block binds — carries an
 *  icon-font class (material-symbols* / material-icons /
 *  material-icon). Prose never matches: it fails the name shape
 *  or carries no icon class. */
const ICON_FONT_FAMILY_RE =
  /material symbols|material icons|fontawesome|font awesome|icomoon|lucide|phosphor/i;

// Build 59 (WS2/D1, Gemini Q3): classes that the section's
// own CSS binds to an icon font-family — the detection route
// for themes whose icon elements carry a CUSTOM class (no
// material-* name) while the font does the pictogram work.
export function iconFontClassesFromCss(
  cssTexts: (string | { url?: string; css?: string })[],
): ReadonlySet<string> {
  const out = new Set<string>();
  for (const t of cssTexts) {
    const css = typeof t === "string" ? t : (t?.css ?? "");
    for (const block of css.split("}")) {
      const brace = block.indexOf("{");
      if (brace < 0) continue;
      const decls = block.slice(brace + 1);
      const ff = /font-family\s*:\s*([^;}]+)/i.exec(decls);
      if (!ff || !ICON_FONT_FAMILY_RE.test(ff[1]!)) continue;
      for (const m of block.slice(0, brace).matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
        out.add(m[1]!);
      }
    }
  }
  return out;
}

function iconLigatureLeaf(
  el: El,
  text: string,
  iconFontClasses?: ReadonlySet<string>,
): boolean {
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(text)) return false;
  const hasIconClass = (e: El): boolean =>
    (attrOf(e, "class") || "")
      .split(/\s+/)
      .some(
        (t) =>
          t === "material-icon" ||
          t.startsWith("material-symbols") ||
          t.startsWith("material-icons") ||
          (iconFontClasses?.has(t) ?? false),
      );
  const hasIconFontStyle = (e: El): boolean => {
    const style = attrOf(e, "style") || "";
    const ff = /font-family\s*:\s*([^;]+)/i.exec(style);
    return !!ff && ICON_FONT_FAMILY_RE.test(ff[1]!);
  };
  if (hasIconClass(el) || hasIconFontStyle(el)) return true;
  const visit = (e: El): boolean =>
    e.children.some(
      (c) =>
        typeof c !== "string" &&
        (hasIconClass(c) || hasIconFontStyle(c) || visit(c)),
    );
  return visit(el);
}

function collectBoundLeaves(
  root: El,
  iconFontClasses?: ReadonlySet<string>,
): BoundLeaf[] {
  const out: BoundLeaf[] = [];
  const visit = (el: El, steps: string[]): void => {
    const key = steps.join("/");
    if (/^h[1-6]$/.test(el.tag)) {
      const text = textOf(el).trim();
      // Build 50 (B50-B4): a heading whose text sits inside
      // inline wrappers (<h3><strong>Title</strong></h3> —
      // Dawn's multicolumn card title) must bind too: the
      // string-only condition skipped it and the short-text
      // collector's <12-char cap excluded it, so the template
      // item's title painted on EVERY card (FeetyFirst's
      // posture carousel: 4 cards all titled "Improve Your
      // Posture"). Inline-only content binds as one leaf;
      // the wrapper's emphasis is chrome the CSS restates.
      const inlineOnly = el.children.every(
        (c) =>
          typeof c === "string" ||
          ["strong", "em", "b", "i", "span", "a", "small", "u"].includes(c.tag),
      );
      if (text.length >= 2 && inlineOnly) {
        out.push({
          key,
          type: "text",
          label: `Heading (${el.tag})`,
          read: () => text,
          write: (ph) => {
            const a = soleAnchorChild(el);
            if (a) a.children = [ph];
            else el.children = [ph];
          },
          ...anchorAccessors(el),
        });
      }
      return;
    }
    if (el.tag === "img") {
      const src = attrOf(el, "src") || attrOf(el, "data-src");
      if (src) {
        out.push({
          key: `${key}@src`,
          type: "image_picker",
          label: "Image",
          read: () => src,
          write: (ph) => setAttr(el, "src", ph),
        });
      }
      // Build 49 (B49-7): the srcset must bind too. It used
      // to stay literal in the item template — the TEMPLATE
      // item's renditions — while src was substituted per
      // item; browsers prefer srcset, so every repeater card
      // painted the first item's photo (Stepprs reviews: all
      // five cards showed Gino; "Built for All Purposes": all
      // four the same hiker) even though the draft's per-item
      // values were correct.
      const srcset = attrOf(el, "srcset") || attrOf(el, "data-srcset");
      if (srcset) {
        out.push({
          key: `${key}@srcset`,
          type: "text",
          label: "Image srcset",
          read: () => srcset,
          write: (ph) => setAttr(el, "srcset", ph),
        });
      }
      // Build 60 (B60-3): the ALT binds per item too. It
      // never bound at all, so every repeater card rendered
      // the TEMPLATE item's alt — FeetyFirst's six
      // testimonial avatars all read "Marcus Hill" over six
      // different faces. The leaf is pushed even when the
      // template's own alt is empty (a sibling may carry
      // one); the per-item fallback to the item's own
      // heading/name lives in the group assembly, where all
      // of the item's values are known.
      out.push({
        key: `${key}@alt`,
        type: "text",
        label: "Image alt text",
        read: () => attrOf(el, "alt"),
        write: (ph) => setAttr(el, "alt", ph),
      });
      return;
    }
    if (el.tag === "video") {
      const poster = attrOf(el, "poster");
      if (poster) {
        out.push({
          key: `${key}@poster`,
          type: "image_picker",
          label: "Video poster",
          read: () => poster,
          write: (ph) => setAttr(el, "poster", ph),
        });
      }
      const src = attrOf(el, "src");
      if (src) {
        out.push({
          key: `${key}@src`,
          type: "url",
          label: "Video URL",
          read: () => src,
          write: (ph) => setAttr(el, "src", ph),
        });
      }
      // <source> children carry the playable URLs on most
      // real pages (the <video> tag itself often has no src).
      // They were never bound: every repeater card kept item
      // 0's sources under its own poster (draft 141's UGC
      // rail: 4 posters, 1 video). Bind each by index.
      let si = 0;
      for (const c of el.children) {
        if (typeof c === "string" || c.tag !== "source") continue;
        const sSrc = attrOf(c, "src");
        const idx = si++;
        if (!sSrc) continue;
        out.push({
          key: `${key}>source[${idx}]@src`,
          type: "url",
          label: "Video source",
          read: () => sSrc,
          write: (ph) => setAttr(c, "src", ph),
        });
      }
      return;
    }
    if (el.tag === "a") {
      const href = attrOf(el, "href");
      if (href && href !== "#") {
        out.push({
          key: `${key}@href`,
          type: "url",
          label: "Link",
          read: () => href,
          write: (ph) => setAttr(el, "href", ph),
        });
      }
      return;
    }
    if (
      ["p", "li", "blockquote", "span", "div", "td"].includes(el.tag) &&
      el.children.length > 0 &&
      // Build 50 (S2, Steppillow amendment): inline-only
      // children bind as ONE leaf — a stats label like
      // <p><strong>Reduce Injury Risk</strong>: Cushioning…</p>
      // failed the string-only test, so the leaf existed only
      // on the plain-text item and the other items read ""
      // (draft 156: 3 of 4 stat labels lost). Same rule as the
      // B50-B4 heading branch.
      el.children.every(
        (c) =>
          typeof c === "string" ||
          ["strong", "em", "b", "i", "span", "a", "small", "u", "br"].includes(c.tag),
      )
    ) {
      const text = textOf(el).trim();
      if (text.length >= 12) {
        out.push({
          key,
          type: text.length > 140 ? "richtext" : "text",
          label: "Text",
          read: () => text,
          write: (ph) => {
            const a = soleAnchorChild(el);
            if (a) a.children = [ph];
            else el.children = [ph];
          },
          ...anchorAccessors(el),
          icon: iconLigatureLeaf(el, text, iconFontClasses) || undefined,
        });
        return;
      }
    }
    // Not a leaf: descend, tracking same-tag sibling indices.
    const seen = new Map<string, number>();
    for (const c of el.children) {
      if (typeof c === "string") continue;
      const idx = seen.get(c.tag) ?? 0;
      seen.set(c.tag, idx + 1);
      visit(c, [...steps, `${c.tag}[${idx}]`]);
    }
  };
  visit(root, [`${root.tag}[0]`]);
  return out;
}

// Short text leaves (2–11 chars in a text-block element) sit
// BELOW the main collector's ≥12 threshold, so author names,
// badges and labels inside repeater items were never bound —
// they stayed literal in the template and every rendered card
// inherited item 0's name (the production "all 5 cards signed
// Gino" defect, Handoff 4B D3). These leaves bind ONLY when
// their values VARY across the group's items (variance-bound
// binding): a label identical on every card is shared chrome
// and stays literal; a value that differs per card is data.
function collectShortTextLeaves(
  root: El,
  iconFontClasses?: ReadonlySet<string>,
): BoundLeaf[] {
  const out: BoundLeaf[] = [];
  const visit = (el: El, steps: string[]): void => {
    const key = steps.join("/");
    // Build 58 (D3/C3): a text block whose content is
    // inline-only (<td><strong>Cushioning</strong></td>)
    // must key at the BLOCK (the td), exactly where the
    // main collector keys the same cell when its text is
    // >= 12 chars. Keying at the inner <strong> instead
    // split one logical leaf across two key spaces by
    // text length: the template (a long-label row) bound
    // the td key, short-label rows only ever produced the
    // strong key, and their labels read "" — Steppillow's
    // comparison table lost Cushioning / Breathable /
    // Costs while Bad-Odor Removal (16 chars) survived.
    if (
      ["p", "li", "blockquote", "span", "div", "td"].includes(el.tag) &&
      el.children.length > 0 &&
      el.children.every(
        (c) =>
          typeof c === "string" ||
          ["strong", "em", "b", "i", "span", "a", "small", "u", "br"].includes(c.tag),
      )
    ) {
      const text = textOf(el).trim();
      if (text.length >= 2 && text.length < 12) {
        out.push({
          key,
          type: "text",
          label: "Short text",
          read: () => text,
          write: (ph) => {
            const a = soleAnchorChild(el);
            if (a) a.children = [ph];
            else el.children = [ph];
          },
          icon: iconLigatureLeaf(el, text, iconFontClasses) || undefined,
        });
        return;
      }
    }
    if (
      ["span", "strong", "em", "small"].includes(el.tag) &&
      el.children.length > 0 &&
      el.children.every((c) => typeof c === "string")
    ) {
      const text = textOf(el).trim();
      if (text.length >= 2 && text.length < 12) {
        out.push({
          key,
          type: "text",
          label: "Short text",
          read: () => text,
          write: (ph) => {
            el.children = [ph];
          },
          icon: iconLigatureLeaf(el, text, iconFontClasses) || undefined,
        });
        return;
      }
    }
    const seen = new Map<string, number>();
    for (const c of el.children) {
      if (typeof c === "string") continue;
      const idx = seen.get(c.tag) ?? 0;
      seen.set(c.tag, idx + 1);
      visit(c, [...steps, `${c.tag}[${idx}]`]);
    }
  };
  visit(root, [`${root.tag}[0]`]);
  return out;
}

/** Build 49 (B49-6): data-carrying ATTRIBUTE leaves. A stat
 *  ring's number never appears as text — it lives in
 *  style="--value: 78" + aria-valuenow on the progressbar
 *  element, and CSS (counter + conic-gradient) paints it.
 *  Text/src binding left the template item's style literal,
 *  so every card inherited item 0's value. Like short texts,
 *  these bind ONLY on variance: an attribute identical on
 *  every item is shared chrome and stays literal. */
function collectVaryingAttrLeaves(root: El): BoundLeaf[] {
  const out: BoundLeaf[] = [];
  const visit = (el: El, steps: string[]): void => {
    const key = steps.join("/");
    const style = attrOf(el, "style");
    if (style && /--[^\s:;]+\s*:/.test(style)) {
      out.push({
        key: `${key}@style`,
        type: "text",
        label: "Style (data)",
        read: () => style,
        write: (ph) => setAttr(el, "style", ph),
      });
    }
    const now = attrOf(el, "aria-valuenow");
    if (now) {
      out.push({
        key: `${key}@aria-valuenow`,
        type: "text",
        label: "Value (aria)",
        read: () => now,
        write: (ph) => setAttr(el, "aria-valuenow", ph),
      });
    }
    const seen = new Map<string, number>();
    for (const c of el.children) {
      if (typeof c === "string") continue;
      const idx = seen.get(c.tag) ?? 0;
      seen.set(c.tag, idx + 1);
      visit(c, [...steps, `${c.tag}[${idx}]`]);
    }
  };
  visit(root, [`${root.tag}[0]`]);
  return out;
}

/** Find a repeating uniform sibling group (≥3 siblings sharing
 *  tag + first class token) — the block-group candidate. */
/** Build 59 (F5): the structural skeleton of a candidate
 *  repeater item — tag + first class token per node, depth-
 *  and breadth-capped. Two items are interchangeable repeater
 *  members only when their skeletons match: the binder binds
 *  leaves by structural path from the template, so an item
 *  whose skeleton differs (a table HEADER grid among row
 *  grids — same base class, different role modifier and
 *  different cell shapes) receives empty values at the
 *  template's paths and renders as a hollow clone (CloudSole
 *  report 190: the header grid cloned x5, 4 imgs with src="").
 *  A mismatched item falls back to static preservation —
 *  visually identical, just not block-editable — which is the
 *  safe failure direction. */
const SKELETON_INLINE_TAGS = new Set([
  "strong", "em", "b", "i", "u", "s", "small", "sub", "sup",
  "mark", "span", "a", "br", "wbr", "abbr", "cite", "code",
]);

function skeletonKids(el: El): El[] {
  // Inline formatting elements are transparent: their element
  // children splice into the parent list. Rich-text variance
  // (one card's paragraph carries a <strong>, another's does
  // not) is CONTENT, not structure — it must never split a
  // repeater (the multicolumn testimonials: 3 cards differing
  // only inside their .rte paragraphs).
  const out: El[] = [];
  for (const c of el.children) {
    if (typeof c === "string") continue;
    if (SKELETON_INLINE_TAGS.has(c.tag)) out.push(...skeletonKids(c));
    else out.push(c);
  }
  return out;
}

type SkeletonNode = { sig: string; children: SkeletonNode[] };

function skeletonTree(el: El, depth = 0): SkeletonNode {
  const sig = `${el.tag}.${(attrOf(el, "class").split(/\s+/)[0] ?? "")}`;
  // Shallow by design (item + 3 levels): deep enough to tell
  // a table header grid from its row grids (their CELL shapes
  // differ at level 2), shallow enough that rich-text internals
  // at level 4+ never split a card rail.
  if (depth >= 3) return { sig, children: [] };
  return {
    sig,
    children: skeletonKids(el)
      .slice(0, 12)
      .map((k) => skeletonTree(k, depth + 1)),
  };
}

function skeletonSize(n: SkeletonNode): number {
  return 1 + n.children.reduce((sum, c) => sum + skeletonSize(c), 0);
}

// Ordered-subsequence embedding: every child of `a` embeds,
// in order, into a distinct child of `b`. A POORER VARIANT
// of a card (an optional badge absent, a trailing author
// line missing) embeds into the richest card; a DIFFERENT
// KIND sharing the base class (a comparison table's header
// grid vs its row grids) does not — its cell shapes diverge
// from the header's at level 2.
function skeletonEmbeds(a: SkeletonNode, b: SkeletonNode): boolean {
  if (a.sig !== b.sig) return false;
  let j = 0;
  for (const ac of a.children) {
    let matched = false;
    while (j < b.children.length) {
      const bc = b.children[j]!;
      j++;
      if (skeletonEmbeds(ac, bc)) {
        matched = true;
        break;
      }
    }
    if (!matched) return false;
  }
  return true;
}

function findBlockGroup(
  root: El,
  exclude?: El,
): { parent: El; items: El[]; signature: string } | null {
  let best: { parent: El; items: El[]; signature: string } | null = null;
  walk(
    root,
    (el) => {
      if (exclude && el === exclude) return;
      const groups = new Map<string, El[]>();
      for (const c of el.children) {
        if (typeof c === "string") continue;
        const sig = `${c.tag}.${(attrOf(c, "class").split(/\s+/)[0] ?? "")}`;
        const arr = groups.get(sig) ?? [];
        arr.push(c);
        groups.set(sig, arr);
      }
      for (const [sig, items] of groups) {
        if (items.length < 3) continue;
        // Build 59 (F5, embedding form): the repeater group
        // is the set of items whose skeleton EMBEDS into the
        // template's (candidates tried richest-first — the
        // binder's own template rule). Poorer variants of one
        // card kind group together (the CS-1/CS-2 invariant:
        // every item carries every template key, "" when
        // absent); a different kind sharing the base class —
        // a comparison table's header grid among its row
        // grids — embeds into nothing and stays static,
        // while the rows still group among themselves.
        const trees = items.map((it) => skeletonTree(it));
        const order = items
          .map((_, i) => i)
          .sort((a, b) => skeletonSize(trees[b]!) - skeletonSize(trees[a]!));
        for (const ti of order) {
          const members = items.filter((_, i) =>
            skeletonEmbeds(trees[i]!, trees[ti]!),
          );
          if (members.length >= 3) {
            if (!best || members.length > best.items.length) {
              best = { parent: el, items: members, signature: sig };
            }
            break;
          }
        }
      }
    },
    root,
  );
  return best;
}

/** Build 49 (B49-12): check/cross ICON recreation (the
 *  standing CSS-recreate rule). Comparison tables mark cells
 *  with tiny check/cross images hosted on app CDNs
 *  (accentuate.io et al.) that cannot mirror — the app serves
 *  them only inside its own widget, so the hotlink 404s and
 *  every cell paints a broken-image glyph (CloudSole report
 *  144: 8/49 images broken, all comparison icons). An <img>
 *  whose file name classifies it as a check/cross glyph at
 *  icon size is recreated as a native inline SVG slot; photo
 *  images are untouched (they keep the mirror/source-URL
 *  fallback). */
export function classifyIconImg(src: string, widthAttr: string, heightAttr: string): "check" | "cross" | null {
  const base = (src.split(/[?#]/)[0]!.split("/").pop() ?? "").toLowerCase();
  const kind = /(^|[-_.])(check|tick|yes)([-_.0-9]|$)/.test(base)
    ? "check"
    : /(^|[-_.])(cross|xmark|x-mark|close|no)([-_.0-9]|$)/.test(base)
      ? "cross"
      : null;
  if (!kind) return null;
  const w = Number.parseInt(widthAttr, 10);
  const h = Number.parseInt(heightAttr, 10);
  // An SVG glyph carries its size intrinsically — it counts
  // as icon-sized unless the tag declares it large.
  const svgSized = /\.svg$/i.test(base) && !(w > 64) && !(h > 64);
  const sized = (Number.isFinite(w) && w <= 64) || (Number.isFinite(h) && h <= 64) || /[?&]\d{1,3}x\d{1,3}(&|$)/.test(src) || svgSized;
  return sized ? kind : null;
}

function recreateIconImages(root: El): number {
  let n = 0;
  const visit = (el: El): void => {
    el.children = el.children.map((c) => {
      if (typeof c === "string") return c;
      if (c.tag === "img") {
        const kind = classifyIconImg(attrOf(c, "src") || attrOf(c, "data-src"), attrOf(c, "width"), attrOf(c, "height"));
        if (kind) {
          n++;
          const path =
            kind === "check"
              ? "M20 6L9 17l-5-5"
              : "M18 6L6 18M6 6l12 12";
          const color = kind === "check" ? "#2f9e44" : "#e03131";
          return {
            tag: "svg",
            attrs: [
              ["viewBox", "0 0 24 24"],
              ["width", "20"],
              ["height", "20"],
              ["fill", "none"],
              ["stroke", color],
              ["stroke-width", "3"],
              ["stroke-linecap", "round"],
              ["stroke-linejoin", "round"],
              ["data-csp-icon", kind],
              ["aria-hidden", "true"],
              ["style", "display:inline-block;vertical-align:middle"],
            ] as [string, string][],
            children: [
              { tag: "path", attrs: [["d", path]] as [string, string][], children: [] },
            ],
          } as El;
        }
      }
      visit(c);
      return c;
    });
  };
  visit(root);
  return n;
}

/** Build 64 (WS2 — Gemini consolidated ruling Q-E.6):
 *  dialog wiring for preserved sections. A page-level
 *  modal body referenced by a trigger inside the section
 *  (the caller injects the referenced modal's markup into
 *  the section slice — see injectReferencedModals in
 *  actions.ts) is converted to a native <dialog> and the
 *  trigger is bound to it: the source's own machinery (a
 *  <modal-dialog> custom element + theme JS) never ships
 *  in a clone, so an unwired trigger is a dead button —
 *  the Steppillow "Sizing chart" P0 (report 211), whose
 *  modal lived at page level, outside every section
 *  slice, and was lost entirely. Native <dialog> +
 *  showModal gives open/close/Esc semantics with no
 *  custom-element dependency; the renderers add
 *  PRESERVED_MODAL_SCRIPT when a section carries the
 *  binding marks. */
export function wirePreservedModals(root: El): boolean {
  const byId = new Map<string, El>();
  walk(
    root,
    (el) => {
      const id = attrOf(el, "id");
      if (id) byId.set(id, el);
    },
    root,
  );
  let wired = false;
  walk(
    root,
    (el) => {
      const ref = attrOf(el, "data-modal");
      if (!ref || !ref.startsWith("#")) return;
      const id = ref.slice(1);
      const modal = byId.get(id);
      if (!modal) return;
      // The trigger: the button inside the opener host (or
      // the host itself when it is the control).
      let trigger: El = el;
      walk(
        el,
        (inner) => {
          if (inner.tag === "button" || inner.tag === "a") trigger = inner;
        },
        el,
      );
      setAttr(trigger, "data-csp-modal-open", id);
      // Convert the body to a native dialog.
      modal.tag = "dialog";
      setAttr(modal, "data-csp-modal", id);
      modal.attrs = modal.attrs.filter(([k]) => k !== "hidden");
      walk(
        modal,
        (inner) => {
          const cls = attrOf(inner, "class");
          if (
            inner.tag === "button" &&
            (/close|toggle/i.test(cls) ||
              /close/i.test(attrOf(inner, "aria-label")))
          ) {
            setAttr(inner, "data-csp-modal-close", id);
          }
        },
        modal,
      );
      wired = true;
    },
    root,
  );
  return wired;
}

const NAV_CHEVRON_PREV =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-csp-nav-glyph="prev"><path d="M15 5l-7 7 7 7"/></svg>';
const NAV_CHEVRON_NEXT =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-csp-nav-glyph="next"><path d="M9 5l7 7-7 7"/></svg>';

/** Build 64 (WS3 — CarouselRail law): a preserved carousel's
 *  nav buttons must PAINT a glyph. On the source the chevron
 *  comes from the theme's SVG sprite / icon font, which
 *  distillation does not carry — the clone shipped empty
 *  buttons (Steppillow's glyph-less nav, stamp-69 eye
 *  pass). Chevrons are CSS/SVG-recreatable chrome (the
 *  standing CSS-recreation rule): a nav button with no
 *  painted child gets an inline 18x18 chevron, direction
 *  from its class/aria-label. Buttons that already carry
 *  an svg/img are left untouched. */
export function ensureCarouselNavGlyphs(root: El): number {
  let added = 0;
  walk(
    root,
    (el) => {
      if (el.tag !== "button" && el.tag !== "a") return;
      const cls = attrOf(el, "class");
      const label = attrOf(el, "aria-label");
      const isPrev =
        /(?:--prev|__prev|\bprev\b)/i.test(cls) || /previous|\bprev\b/i.test(label);
      const isNext =
        /(?:--next|__next|\bnext\b)/i.test(cls) || /\bnext\b/i.test(label);
      if (!isPrev && !isNext) return;
      const hasGlyph = el.children.some(
        (c) => typeof c !== "string" && (c.tag === "svg" || c.tag === "img"),
      );
      if (hasGlyph) return;
      const svgHtml = isPrev ? NAV_CHEVRON_PREV : NAV_CHEVRON_NEXT;
      const frag = parseHtml(svgHtml);
      for (const child of frag.children) el.children.push(child);
      added++;
    },
    root,
  );
  return added;
}

export function buildPreservedSection(args: {
  sectionId: string;
  rawHtml: string;
  sourceOrigin: string;
  cssTexts: (string | { url: string; css: string })[];
  /** Build 53: the capture's derived root font size; when
   *  a number, rem tokens in the distilled CSS + inline
   *  styles resolve to px against it (one artifact for
   *  preview and Liquid). Null/absent = unprovable root —
   *  the section ships unresolved (fail-closed). */
  sourceRootFontSizePx?: number | null;
  /** Build 53 (Carbon ii expansion): the source document's
   *  :root variable definitions (evaluator output); the
   *  section emits the subset it references, scoped to its
   *  own wrapper. */
  sourceRootVars?: Record<string, string> | null;
}): PreservedSectionData {
  const { sectionId } = args;
  const sanitized = sanitizeForPreservation(
    args.rawHtml,
    args.sourceOrigin,
    sectionId,
  );
  const root = parseHtml(sanitized.html);
  // Build 64 (WS2): wire any referenced modal body the
  // caller injected into this slice to its trigger.
  wirePreservedModals(root);
  // Build 64 (WS3): carousel nav buttons paint a chevron.
  ensureCarouselNavGlyphs(root);
  recreateIconImages(root);
  const distilled = distillSectionCss(args.cssTexts, root, sectionId);
  // Build 59 (WS2/D1): icon-font classes from the section's
  // own CSS, for the ligature detection's font-family route.
  const iconFontClasses = iconFontClassesFromCss(args.cssTexts);
  const animations: AnimationRecord[] = [
    ...sanitized.animations,
    ...distilled.animations,
  ];

  const settings: PreservedSetting[] = [];
  const counters: Record<string, number> = {};
  const makeSetting = (
    type: PreservedSetting["type"],
    label: string,
    value: string,
    placeholder: (id: string) => string,
    icon?: boolean,
  ): string | null => {
    if (settings.length >= MAX_SECTION_SETTINGS) return null;
    counters[type] = (counters[type] ?? 0) + 1;
    const prefix =
      type === "image_picker"
        ? "image"
        : type === "url"
          ? "link"
          : type === "color"
            ? "color"
            : "text";
    const id = slugId(prefix, settings.length + 1);
    settings.push({ id, type, label, value, icon: icon || undefined });
    return placeholder(id);
  };

  // Build 56 (G-CAROUSEL): the measured carousel is
  // normalized FIRST — its track list is construct-managed
  // and must not be parameterized as a block group (the
  // 25-setting budget would silently drop slides).
  const carouselRes = processCarousel(root);
  // Block group first (its leaves leave the section-level pool).
  const blocks: PreservedBlockGroup[] = [];
  const group = findBlockGroup(root, carouselRes?.listEl);
  if (group && settings.length <= MAX_SECTION_SETTINGS - 4) {
    // Template = the RICHEST item (most bound leaves), not item 0:
    // an atypical first item (no image, no badge) must not shrink
    // the card shape for every sibling (CS-2).
    const parsed = group.items.map((item) => {
      const el = parseHtml(serializeHtml(item)).children.find(
        (c) => typeof c !== "string",
      ) as El | undefined;
      return el;
    });
    let templateIdx = -1;
    let templateLeaves: BoundLeaf[] = [];
    parsed.forEach((el, i) => {
      if (!el) return;
      const leaves = collectBoundLeaves(el, iconFontClasses);
      if (leaves.length > templateLeaves.length) {
        templateLeaves = leaves;
        templateIdx = i;
      }
    });
    const templateEl = templateIdx >= 0 ? parsed[templateIdx] : undefined;
    if (templateEl && templateLeaves.length > 0) {
      const capped = templateLeaves.slice(0, 12);
      // Variance-bound short texts (author names, per-card
      // labels): a short-text path whose values differ across
      // items joins the binding, in the slots the main leaves
      // leave under the cap. The template item must carry the
      // leaf (its node receives the placeholder).
      if (capped.length < 12 && parsed.length >= 3) {
        const perItemShort = parsed.map((el) =>
          el ? new Map(collectShortTextLeaves(el, iconFontClasses).map((l) => [l.key, l.read()])) : new Map<string, string>(),
        );
        const templateShort = new Map(
          collectShortTextLeaves(templateEl, iconFontClasses).map((l) => [l.key, l]),
        );
        const mainKeys = new Set(capped.map((l) => l.key));
        const candidates: { leaf: BoundLeaf; distinct: number }[] = [];
        for (const [key, leaf] of templateShort) {
          if (mainKeys.has(key)) continue;
          const values = perItemShort
            .map((m) => (m.get(key) ?? "").trim())
            .filter(Boolean);
          const distinct = new Set(values).size;
          if (values.length >= 2 && distinct >= 2) {
            candidates.push({ leaf, distinct });
          }
        }
        candidates.sort((a, b) => b.distinct - a.distinct);
        for (const c of candidates) {
          if (capped.length >= 12) break;
          capped.push(c.leaf);
        }
        // Build 49 (B49-6): varying data attributes join the
        // same way (style custom properties, aria-valuenow).
        if (capped.length < 12) {
          const perItemAttr = parsed.map((el) =>
            el ? new Map(collectVaryingAttrLeaves(el).map((l) => [l.key, l.read()])) : new Map<string, string>(),
          );
          const templateAttr = new Map(
            collectVaryingAttrLeaves(templateEl).map((l) => [l.key, l]),
          );
          const have = new Set(capped.map((l) => l.key));
          for (const [key, leaf] of templateAttr) {
            if (capped.length >= 12) break;
            if (have.has(key)) continue;
            const values = perItemAttr.map((m) => (m.get(key) ?? "").trim()).filter(Boolean);
            if (values.length >= 2 && new Set(values).size >= 2) capped.push(leaf);
          }
        }
      }
      // Build 49 (B49-11): two leaves of the same kind in one
      // group must not share one label ("Text" / "Text") —
      // the editor (and the section-lock fingerprint) reads
      // them as one duplicated region. Repeat occurrences
      // gain an ordinal.
      const labelSeen = new Map<string, number>();
      const itemSettings: PreservedBlockGroup["settings"] = capped.map(
        (leaf, i) => {
          const n = (labelSeen.get(leaf.label) ?? 0) + 1;
          labelSeen.set(leaf.label, n);
          return {
            id: `item_${i + 1}`,
            type: leaf.type,
            label: n > 1 ? `${leaf.label} ${n}` : leaf.label,
            icon: leaf.icon || undefined,
          };
        },
      );
      const keyToId = new Map(capped.map((leaf, i) => [leaf.key, `item_${i + 1}`]));
      // Read EVERY item's values BEFORE writing placeholders into
      // the template — the template is one of the items, and its
      // own leaves are about to be replaced by the tokens.
      const items: { values: Record<string, string> }[] = [];
      // Build 58 (A1): per-item anchor hrefs + attrs at text
      // leaves, read alongside the values (see the href
      // binding after the read loop).
      const hrefByItem: Map<string, string>[] = [];
      const anchorAttrsByKey = new Map<string, [string, string][]>();
      for (const el of parsed) {
        if (!el) continue;
        // Read BOTH collectors: the variance-bound short leaves
        // in `capped` are NOT part of collectBoundLeaves (they
        // sit below its threshold) — reading only the main
        // collector left every item's short-text value "" and
        // the rendered cards lost their names entirely.
        const boundLeaves = collectBoundLeaves(el, iconFontClasses);
        const byKey = new Map(boundLeaves.map((l) => [l.key, l.read()]));
        const hrefByKey = new Map<string, string>();
        for (const l of boundLeaves) {
          if (!l.anchor) continue;
          const h = l.anchor.readHref();
          if (h != null) hrefByKey.set(l.key, h);
          const at = l.anchor.readAttrs();
          if (at && !anchorAttrsByKey.has(l.key)) anchorAttrsByKey.set(l.key, at);
        }
        hrefByItem.push(hrefByKey);
        for (const l of collectShortTextLeaves(el, iconFontClasses)) {
          if (!byKey.has(l.key)) byKey.set(l.key, l.read());
        }
        for (const l of collectVaryingAttrLeaves(el)) {
          if (!byKey.has(l.key)) byKey.set(l.key, l.read());
        }
        const values: Record<string, string> = {};
        // EVERY template key is present in EVERY item — "" when
        // the item lacks that leaf — so expansion can never leave
        // a raw token behind (CS-1).
        for (const [key, id] of keyToId) values[id] = byKey.get(key) ?? "";
        items.push({ values });
      }
      // Build 60 (B60-3): the alt fallback — an item whose
      // OWN source alt is empty inherits its OWN heading /
      // name text (the group's heading leaves first, then
      // its variance-bound short-text leaves, which are
      // where author names bind), never a sibling item's
      // alt. An item with neither keeps "".
      {
        const nameIds = [
          ...capped.filter((l) => l.label.startsWith("Heading")),
          ...capped.filter((l) => l.label === "Short text"),
        ]
          .map((l) => keyToId.get(l.key))
          .filter((id): id is string => !!id);
        for (const leaf of capped) {
          if (!leaf.key.endsWith("@alt")) continue;
          const altId = keyToId.get(leaf.key);
          if (!altId) continue;
          for (const item of items) {
            if ((item.values[altId] ?? "").trim()) continue;
            const own = nameIds
              .map((id) => (item.values[id] ?? "").trim())
              .find((v) => v.length > 0);
            if (own) item.values[altId] = own;
          }
        }
      }
      // Build 58 (A1): bind sole-anchor hrefs per item. When
      // ANY item carries an anchor at a capped text leaf, the
      // anchor becomes part of the template: transplanted
      // (attrs cloned from the first carrier) when the
      // template item itself lacks one, its href written as
      // a derived placeholder, and every item's href stored
      // under `<id>__href` ("" for non-carriers — the
      // renderer unwraps an anchor whose substituted href is
      // empty, so non-carrier cards keep their plain text).
      for (const leaf of capped) {
        if (!leaf.anchor) continue;
        const id = keyToId.get(leaf.key);
        if (!id) continue;
        if (!hrefByItem.some((m) => m.has(leaf.key))) continue;
        if (leaf.anchor.readHref() == null) {
          const attrs = anchorAttrsByKey.get(leaf.key);
          if (attrs) leaf.anchor.wrap(attrs);
        }
        if (leaf.anchor.readHref() == null) continue;
        leaf.anchor.writeHref(BLOCK_PLACEHOLDER(`${id}__href`));
        items.forEach((it, ii) => {
          it.values[`${id}__href`] = hrefByItem[ii]?.get(leaf.key) ?? "";
        });
        // The href is a real (editable) url setting, so the
        // Liquid exporter's block schema carries it too —
        // an unregistered setting would render empty there.
        const idx = Number(id.replace("item_", "")) - 1;
        itemSettings.push({
          id: `${id}__href`,
          type: "url",
          label: `${itemSettings[idx]?.label ?? leaf.label} link`,
        });
      }
      // Write placeholders into the template at the SAME leaves.
      capped.forEach((leaf, i) => leaf.write(BLOCK_PLACEHOLDER(`item_${i + 1}`)));
      if (items.length >= 3) {
        blocks.push({
          id: `items`,
          label: `Items (${group.signature})`,
          settings: itemSettings,
          itemHtml: serializeHtml(templateEl),
          items,
        });
        // Remove the original items; the renderer re-expands them
        // from the block group at the marker position.
        const marker: El = {
          tag: "div",
          attrs: [["data-csp-blocks", "items"]],
          children: [],
        };
        const idx = group.parent.children.indexOf(group.items[0]!);
        group.parent.children = group.parent.children.filter(
          (c) => typeof c === "string" || !group.items.includes(c as El),
        );
        group.parent.children.splice(Math.max(0, idx), 0, marker);
      }
    }
  }

  parameterizeTree(root, makeSetting, SETTING_PLACEHOLDER, iconFontClasses);

  // Dominant color → one color setting; its occurrences in the
  // distilled CSS become the placeholder so the exported <style>
  // and the standalone both resolve through the setting.
  let css = distilled.css;
  const dominant = distilled.colorCounts.find(
    ([hex, count]) =>
      count >= 2 && hex !== "#ffffff" && hex !== "#000000" && hex !== "#fff",
  );
  if (dominant && settings.length < MAX_SECTION_SETTINGS) {
    const id = slugId("color", settings.length + 1);
    settings.push({
      id,
      type: "color",
      label: "Dominant color",
      value: dominant[0],
    });
    css = css.split(dominant[0]).join(SETTING_PLACEHOLDER(id));
  }

  // Build 53 (Carbon C): resolve rem -> px INSIDE the
  // distilled output against the SOURCE root size, so the
  // section computes identically in any host document
  // (standalone preview, merchant theme of either root
  // family). @media preludes are exempt (spec: rem there
  // is always the initial 16px); everything else resolves.
  const carousel = carouselRes?.config;
  let finalHtml = serializeHtml(root);
  let sourceRemPx: number | undefined;
  let remHits = 0;
  if (args.sourceRootFontSizePx != null) {
    const rc = resolveRemToPx(css, args.sourceRootFontSizePx);
    css = rc.css;
    const ri = resolveInlineStyleRem(finalHtml, args.sourceRootFontSizePx);
    finalHtml = ri.html;
    remHits = rc.hits + ri.hits;
    sourceRemPx = args.sourceRootFontSizePx;
  }

  // Build 53 (Carbon ii expansion, owner-approved): the
  // referenced-:root-vars step. The witness differential
  // proved the sibling loss (the traced section's heading
  // computed 16px against the source's 42.5px because
  // --font-heading-scale resolved to nothing), which is
  // exactly Carbon (ii)'s trigger for this field. The
  // section emits ONLY the variables it references that
  // the source :root defined (closed over var() chains
  // inside their values), as one rule scoped to its own
  // wrapper — never a package-level :root (Carbon C).
  let rootVars: Record<string, string> | undefined;
  let rootVarHits = 0;
  if (args.sourceRootVars) {
    const scoped = scopedReferencedRootVars(
      css,
      finalHtml,
      args.sourceRootVars,
      args.sourceRootFontSizePx ?? null,
    );
    if (Object.keys(scoped).length > 0) {
      rootVars = scoped;
      rootVarHits = Object.keys(scoped).length;
    }
  }

  // Build 51 (B4): the carrier-less shell. A section whose
  // final fragment holds NO paintable carrier — no img/video
  // and under 4 visible characters once entities decode —
  // and which has no repeater blocks to bind content at
  // render is a runtime-managed app mount: its static body
  // can never paint (the probe's section_paint carrier test
  // fails it on every run — Steppillow's Judge.me snippet
  // strip, region-38 in draft 156 / region-37 in the local
  // rebuild, visible text "&nbsp; &nbsp;" only). It joins
  // the app-owned family: the name comes from a signature
  // scan over html + distilled CSS (the mount's own markup
  // may be empty while its CSS names the widget), else the
  // generic shell label.
  const shellText = visibleTextOf(finalHtml)
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const isCarrierLessShell =
    blocks.length === 0 &&
    // Build 76 (WS-C): an inline <svg> is a paintable
    // carrier too. Mirel's seven wave-divider sections
    // hold nothing but an SVG wave — no img/video, no
    // text — so they classified as carrier-less app
    // shells and rendered as seven KHUNG APP boxes.
    // A vector graphic paints exactly like a raster
    // one; the shell family is for mounts with NO
    // self-painting content at all.
    !/<(?:img|video|svg)\b/i.test(finalHtml) &&
    shellText.length < 4;
  const shellWidget = isCarrierLessShell
    ? (appWidgetOf(`${finalHtml}\n${css}`) ?? "App widget")
    : null;
  if (rootVars) {
    const decls = Object.entries(rootVars)
      .map(([k, v]) => `${k}:${v}`)
      .join(";");
    css = `#csp-sec-${sectionId}{${decls}}\n` + css;
  }
  // Build 63 (WS-A): derive the section's media slots from
  // its final HTML — each <video>'s playable src (own
  // src/data-src or its <source> child's), poster, and the
  // playback mode its own HTML contract proves.
  const mediaSlots: MediaSlot[] = [];
  {
    const contracts = videoHtmlContractsFromHtml(finalHtml);
    const videoRe = /<video\b([^>]*)>([\s\S]*?)<\/video>/gi;
    let vm: RegExpExecArray | null;
    let vi = 0;
    while ((vm = videoRe.exec(finalHtml)) !== null) {
      const attrs = vm[1] ?? "";
      const body = vm[2] ?? "";
      const src =
        attrs.match(/\s(?:data-src|src)=["']([^"']+)["']/i)?.[1] ??
        body.match(/<source[^>]*\s(?:data-src|src)=["']([^"']+)["']/i)?.[1] ??
        "";
      const poster =
        attrs.match(/\sposter=["']([^"']+)["']/i)?.[1] ?? "";
      mediaSlots.push({
        kind: "video",
        src,
        posterUrl: poster,
        playbackMode: playbackModeFromContract(contracts[vi]) ?? "",
      });
      vi++;
    }
  }
  return {
    mediaSlots: mediaSlots.length > 0 ? mediaSlots : undefined,
    html: finalHtml,
    css,
    sourceRemPx,
    remHits,
    baseHits: distilled.baseHits,
    rootVars,
    rootVarHits,
    settings,
    blocks,
    animations,
    carousel,
    detailsOpenFlags: detailsOpenFlagsOf(args.rawHtml),
    // Build 50 (B50-B5, final form): an app review widget's
    // root in the sanitized fragment marks the section as
    // app-owned — its body is runtime-managed (the static
    // render collapses to height 0: every child is hidden or
    // reserved by the app's CSS until its JS runs; measured
    // on FeetyFirst region-39). The clone keeps the SLOT;
    // the rating summary survives as slot text at render.
    appWidget: appWidgetOf(finalHtml) ?? shellWidget ?? undefined,
  };
}

/**
 * Build 53: the source document's ROOT FONT SIZE, derived
 * from the capture's own stylesheets. Section distillation
 * scopes every rule to its section, so document-level rules
 * (html { font-size: ... }, the :root variables it reads)
 * can never travel with a preserved section — yet every rem
 * in the distilled CSS silently assumes them. Traced on
 * Stepprs' expert section (Build 53 causal trace): the
 * source bundle sets html { font-size:
 * calc(var(--font-body-scale) * 62.5%) } → root 10px; the
 * clone document had no such rule → root 16px; the card's
 * max-width: 72rem computed 1152px instead of 720px and the
 * section's whole geometry bent with it. The derivation is
 * deliberately narrow — a bare `html` selector's font-size,
 * as px / % / rem, or a calc() product of such terms and
 * var() references resolvable from the bundle's own :root
 * (or html) custom properties — and fails closed (null)
 * on anything it cannot prove, mirroring
 * effectiveSurfaceBg's discipline. UA base = 16px.
 */
/**
 * Build 53 (Carbon ruling, option C): the document-root
 * context family. Section distillation drops html/:root/
 * body rules, yet distilled CSS computes rem against the
 * HOST document's root — so a Dawn capture (root 10px)
 * inflates x1.6 in any 16px document, preview or merchant
 * theme alike. The repair is NOT a package-level shim
 * (Stage 3 would certify an artifact Liquid never ships):
 * the source root size is DERIVED here as a pure evaluator,
 * stored on the draft as documentContext.rootFontSizePx,
 * and rem tokens inside each preserved section's distilled
 * CSS are resolved to px at distillation time — one
 * artifact for preview and Liquid export alike.
 *
 * Fail-closed semantics (Carbon-refined): NO html/:root
 * font-size declaration anywhere (bundle + inline <style>
 * + html[style] in renderedHtml) is deterministically the
 * browser initial 16px. Fail-closed (null) ONLY when a
 * declaration exists but its expression cannot be
 * resolved from the capture's own custom properties, or
 * lands outside the sane [4, 40]px band. :root custom
 * properties are read SOLELY as evaluator inputs; nothing
 * is emitted from them.
 */
export function deriveSourceRootFontSizePx(
  cssTexts: string[],
  renderedHtml?: string,
): number | null {
  const UA_BASE = 16;
  const texts: string[] = cssTexts.map((t) => String(t || ""));
  let htmlStyleAttr: string | null = null;
  if (renderedHtml) {
    // Dawn keeps --font-body-scale in an inline <style> in
    // the document head, not in external stylesheets.
    for (const m of renderedHtml.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
      if (m[1]) texts.push(m[1]);
    }
    const hm = renderedHtml.match(/<html[^>]*\sstyle="([^"]*)"/i);
    if (hm?.[1]) htmlStyleAttr = hm[1];
  }
  const vars = new Map<string, string>();
  let htmlFontSize: string | null = null;
  for (const raw of texts) {
    const css = raw.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selectors = (m[1] ?? "").split(",").map((x) => x.trim());
      const body = m[2] ?? "";
      if (selectors.includes(":root") || selectors.includes("html")) {
        for (const v of body.matchAll(/(--[\w-]+)\s*:\s*([^;}]+);?/g)) {
          if (v[1] && v[2]) vars.set(v[1], v[2].trim());
        }
      }
      if (selectors.includes("html") || selectors.includes(":root")) {
        const fs = body.match(/font-size\s*:\s*([^;]+);?/);
        if (fs?.[1]) htmlFontSize = fs[1].trim();
      }
    }
  }
  if (!htmlFontSize && htmlStyleAttr) {
    const fs = htmlStyleAttr.match(/font-size\s*:\s*([^;]+);?/);
    if (fs?.[1]) htmlFontSize = fs[1].trim();
  }
  if (!htmlFontSize) return UA_BASE;
  const term = (t: string): { n: number; unit: "px" | "%" | "rem" | "" } | null => {
    const x = t.trim();
    const vm = x.match(/^var\(\s*(--[\w-]+)\s*\)$/);
    if (vm?.[1]) {
      const rawVar = vars.get(vm[1]);
      if (rawVar === undefined) return null;
      return term(rawVar);
    }
    const nm = x.match(/^(-?\d+(?:\.\d+)?)(px|%|rem)?$/);
    if (!nm?.[1]) return null;
    return { n: Number(nm[1]), unit: (nm[2] ?? "") as "px" | "%" | "rem" | "" };
  };
  const evalExpr = (expr: string): number | null => {
    let v = expr.trim();
    const calc = v.match(/^calc\(([\s\S]*)\)$/);
    if (calc?.[1]) v = calc[1].trim();
    const factors = v.split("*").map((f) => f.trim()).filter(Boolean);
    if (factors.length === 0) return null;
    let px = 1;
    for (const f of factors) {
      const t = term(f);
      if (!t) return null;
      if (t.unit === "%") px *= (t.n / 100) * UA_BASE;
      else if (t.unit === "rem") px *= t.n * UA_BASE;
      else px *= t.n;
    }
    return px;
  };
  const px = evalExpr(htmlFontSize);
  if (px === null || !Number.isFinite(px) || px < 4 || px > 40) return null;
  return Math.round(px * 1000) / 1000;
}

/**
 * Resolve <n>rem tokens to px inside distilled section
 * CSS: declarations, @container conditions and any other
 * context where rem means the document root — EXCEPT
 * @media preludes, where the Media Queries spec pins rem
 * to the initial 16px regardless of the document root
 * (the @media BODY still resolves: its declarations are
 * ordinary document CSS). Returns the rewritten CSS and
 * the number of tokens resolved (the execution-witness
 * count for the Vault differential).
 */
export function resolveRemToPx(
  css: string,
  rootPx: number,
): { css: string; hits: number } {
  const preludes: string[] = [];
  let out = String(css || "").replace(/@media[^{]+\{/gi, (m) => {
    preludes.push(m);
    return `\u0001${preludes.length - 1}\u0002`;
  });
  let hits = 0;
  out = out.replace(/(?<![\w.-])(-?\d*\.?\d+)rem\b/g, (_m, n: string) => {
    hits++;
    const v = Math.round(parseFloat(n) * rootPx * 1000) / 1000;
    return `${v}px`;
  });
  out = out.replace(/\u0001(\d+)\u0002/g, (_m, i: string) => preludes[Number(i)] ?? "");
  return { css: out, hits };
}

/** Resolve rem tokens inside preserved inline style attributes. */
export function resolveInlineStyleRem(
  html: string,
  rootPx: number,
): { html: string; hits: number } {
  let hits = 0;
  const out = String(html || "").replace(
    /style=("([^"]*)"|'([^']*)')/g,
    (m, _q, dq: string | undefined, sq: string | undefined) => {
      const val = dq ?? sq ?? "";
      const r = resolveRemToPx(val, rootPx);
      hits += r.hits;
      return m.replace(val, r.css);
    },
  );
  return { html: out, hits };
}

/**
 * Build 53 (Carbon ii expansion): the source document's
 * :root variable definitions — EVALUATOR INPUT ONLY,
 * never emitted wholesale (Carbon C forbids a
 * package-level :root). Scans the bundle texts plus any
 * inline <style> in the rendered HTML for :root / html
 * blocks and collects their custom properties; later
 * definitions win, mirroring cascade order.
 */
export function deriveSourceRootVars(
  cssTexts: (string | { css: string })[],
  renderedHtml?: string,
): Record<string, string> {
  const texts: string[] = cssTexts.map((c) =>
    typeof c === "string" ? c : c.css,
  );
  if (renderedHtml) {
    for (const m of renderedHtml.matchAll(
      /<style[^>]*>([\s\S]*?)<\/style>/gi,
    )) {
      const css = m[1];
      if (css) texts.push(css);
    }
  }
  const out: Record<string, string> = {};
  for (const text of texts) {
    for (const block of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selectors = (block[1] ?? "").split(",").map((x) => x.trim());
      if (!selectors.some((x) => x === ":root" || x === "html")) continue;
      for (const decl of (block[2] ?? "").matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) {
        const name = decl[1];
        const val = decl[2];
        if (name && val !== undefined) out[name] = val.trim();
      }
    }
  }
  return out;
}

/**
 * Build 53 (Carbon ii expansion): the subset of the
 * source's :root variables a section actually references
 * (in its distilled CSS or its serialized HTML), closed
 * over var() chains inside the emitted values, with rem
 * tokens inside values resolved against the source root
 * (e.g. --page-width: 120rem -> 1200px at a 10px root).
 * Referenced-but-undefined names stay out — the section's
 * own CSS or an app owns those.
 */
export function scopedReferencedRootVars(
  css: string,
  html: string,
  rootVars: Record<string, string>,
  rootPx: number | null,
): Record<string, string> {
  const referenced = new Set<string>();
  for (const m of `${css}\n${html}`.matchAll(/var\(\s*(--[\w-]+)/g)) {
    const name = m[1];
    if (name) referenced.add(name);
  }
  const out: Record<string, string> = {};
  const queue = [...referenced];
  while (queue.length > 0) {
    const name = queue.pop()!;
    const raw = rootVars[name];
    if (out[name] !== undefined || raw === undefined) continue;
    let value = raw;
    if (rootPx != null) value = resolveRemToPx(value, rootPx).css;
    out[name] = value;
    for (const m of value.matchAll(/var\(\s*(--[\w-]+)/g)) {
      const dep = m[1];
      if (dep) queue.push(dep);
    }
  }
  return out;
}
