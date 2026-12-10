// Wave 0 — Page Coverage / Hydration core (2026-11-27).
//
// Spec: ~/workspace/clone-studio-pro-component-library-architecture-
// 2026-11-27.md, including the FeetyFirst addendum (Mandatory
// Structural Anchors, Stage 0.5 HydrationDetector, Page Coverage
// Reconciler, UnknownComponentCandidate growth loop).
//
// Pure string/regex functions only — the server has NO DOM library;
// this matches the conventions of server/src/actions.ts (htmlToText,
// buildSourceInventory). Every function is exported for tests.
// Wiring into actions.ts happens in a later phase; this module is
// deliberately standalone.

// ---------------------------------------------------------------------
// Shared text helpers (local copies of the actions.ts conventions)
// ---------------------------------------------------------------------

export function coverageHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|li|h1|h2|h3|h4|h5|tr|section|article|ul|ol)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

export function normalizeRegionText(html: string): string {
  return coverageHtmlToText(html).replace(/\s+/g, " ").trim();
}

/** Deterministic FNV-1a hash (hex) — used for candidate fingerprints. */
export function fnv1aHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

// ---------------------------------------------------------------------
// Minimal string-based element extraction
// ---------------------------------------------------------------------

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

interface TagToken {
  start: number;
  end: number; // index just past '>'
  name: string;
  closing: boolean;
  selfClosing: boolean;
  raw: string;
}

function scanTags(html: string, from = 0, to = html.length): TagToken[] {
  const out: TagToken[] = [];
  const re = /<\/?([a-zA-Z][\w-]*)\b[^>]*>/g;
  re.lastIndex = from;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    if (m.index >= to) break;
    const raw = m[0];
    out.push({
      start: m.index,
      end: m.index + raw.length,
      name: (m[1] ?? "").toLowerCase(),
      closing: raw.startsWith("</"),
      selfClosing: /\/\s*>$/.test(raw) || VOID_TAGS.has((m[1] ?? "").toLowerCase()),
      raw,
    });
  }
  return out;
}

/** Full element HTML for the element whose opening tag starts at
 *  `start`, by counting nesting of the same tag name. Returns the
 *  opening tag alone for void/self-closing elements. */
export function extractElementAt(html: string, start: number): string {
  const open = scanTags(html, start, start + 2000)[0];
  if (!open || open.start !== start) return "";
  if (open.selfClosing || open.closing) return open.raw;
  let depth = 1;
  for (const t of scanTags(html, open.end)) {
    if (t.name !== open.name) continue;
    if (t.closing) {
      depth--;
      if (depth === 0) return html.slice(start, t.end);
    } else if (!t.selfClosing) {
      depth++;
    }
  }
  return html.slice(start); // unclosed: take the rest
}

function attrOf(tagRaw: string, name: string): string {
  const m = tagRaw.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i"));
  return m?.[1] ?? "";
}

function selectorFor(tagRaw: string, tagName: string): string {
  const id = attrOf(tagRaw, "id");
  if (id) return `#${id}`;
  const cls = attrOf(tagRaw, "class").trim().split(/\s+/).filter(Boolean)[0];
  if (cls) return `${tagName}.${cls}`;
  return tagName;
}

const IGNORED_RE =
  /cookie|consent|chat[-_ ]?(?:launcher|widget|bubble)|analytics|gtm-|pixel|newsletter-popup/i;

function isIgnoredTag(tagRaw: string): boolean {
  if (/display\s*:\s*none/i.test(tagRaw)) return true;
  const idCls = `${attrOf(tagRaw, "id")} ${attrOf(tagRaw, "class")}`;
  return IGNORED_RE.test(idCls);
}

// ---------------------------------------------------------------------
// Sanitizer (simple, shared by Tier 2 snippets + fixtures)
// ---------------------------------------------------------------------

export function sanitizeSnippet(html: string, sourceOrigin = ""): string {
  let out = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  // Strip on* event-handler attributes (includes the WS4
  // deterrent set: oncontextmenu, onselectstart, oncopy,
  // ondragstart, onkeydown — FeetyFirst family ruling, Handoff
  // 4A: a clone never inherits the source's anti-copy traps).
  out = out.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  // WS4: deterrent CSS — user-select:none declarations inside
  // inline style attributes are stripped the same way.
  out = out.replace(
    /(style\s*=\s*")([^"]*)(")/gi,
    (_m, a: string, body: string, b: string) =>
      `${a}${body.replace(/(-webkit-|-moz-|-ms-)?user-select\s*:\s*none\s*;?/gi, "")}${b}`,
  );
  out = out.replace(
    /(style\s*=\s*')([^']*)(')/gi,
    (_m, a: string, body: string, b: string) =>
      `${a}${body.replace(/(-webkit-|-moz-|-ms-)?user-select\s*:\s*none\s*;?/gi, "")}${b}`,
  );
  // Neutralize javascript: URLs.
  out = out.replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');
  // Strip links pointing back at the source domain.
  // Build 50 (CloudSole C3): a neutralized anchor keeps a marker —
  // in the clone template it is a declared placeholder for the
  // merchant's own page; the interaction sweep must not count it
  // as a dead button (the source's "learn more" died this way).
  if (sourceOrigin) {
    const esc = sourceOrigin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(
      new RegExp(`(href|src)\\s*=\\s*(["'])${esc}[^"']*\\2`, "gi"),
      '$1="#" data-csp-source-link="neutralized"',
    );
  }
  return out.trim();
}

function originOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------------
// Region inventory
// ---------------------------------------------------------------------

export type RegionPlacement =
  | "header"
  | "buy_box"
  | "main_section"
  | "sticky_overlay"
  | "footer";

export interface SourceRegion {
  id: string;
  selector: string;
  placement: RegionPlacement;
  kind: "anchor" | "significant";
  textPreview: string;
  offset: number;
  /** End of the region's source range (extra field: containment
   *  checks in the reconciler — a region nested inside another
   *  region's range must not be captured twice). */
  endOffset: number;
  mediaCount: number;
  interactiveControls: string[];
  /** Tag name of the region root (extra field for the reconciler). */
  tagName: string;
  /** WS3-V6 (Handoff 4A): monotonic index among the page's
   *  top-level <main> section anchors, in document order —
   *  the assembly sorts strictly by it. Undefined for
   *  non-main regions. */
  domIndex?: number;
  /** WS3-V6 (Handoff 4A): the region root's own markup proves
   *  it is NOT laid out in normal flow (hidden attribute,
   *  display:none inline, <template>, role="dialog", fixed
   *  positioning) — e.g. a hidden upsell template that must
   *  never render as page content. */
  flowHidden?: boolean;
  /** True when the root tag is a custom element (contains '-'). */
  isCustomElement: boolean;
  /** Build 48 (B2, Carbon Q1 ruling 2026-12-03): the
   *  top-level source section this region belongs to — the
   *  enclosing [id^="shopify-section-"] element's id, else
   *  the region's top-level <main> flow container key. The
   *  clone stamps it as data-source-section-id so the
   *  geometry probe aggregates sub-regions by SOURCE
   *  section identity (regions are never merged at build). */
  sourceSectionId?: string;
  /** Sanitized HTML of the region (capped), for Tier 2 assignment. */
  htmlSnippet: string;
}

export interface RegionInventory {
  regions: SourceRegion[];
  ignoredCount: number;
}

const CONTROL_RE =
  /<(button|input|select|textarea|details)\b|role\s*=\s*["']tab["']/gi;

export function interactiveControlsOf(fragment: string): string[] {
  const found = new Set<string>();
  for (const m of fragment.matchAll(CONTROL_RE)) {
    if (m[1]) found.add(m[1].toLowerCase());
    else found.add("tab");
  }
  return [...found];
}

/** Non-decorative media: img with src (or width > 24), video, svg. */
export function mediaCountOf(fragment: string): number {
  let n = 0;
  for (const m of fragment.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const src = attrOf(tag, "src") || attrOf(tag, "data-src");
    const w = Number.parseInt(attrOf(tag, "width"), 10);
    const h = Number.parseInt(attrOf(tag, "height"), 10);
    const decorative =
      Number.isFinite(w) && Number.isFinite(h) && w <= 24 && h <= 24;
    if (src && !decorative) n++;
    else if (Number.isFinite(w) && w > 24) n++;
  }
  n += (fragment.match(/<video\b/gi) ?? []).length;
  n += (fragment.match(/<svg\b/gi) ?? []).length;
  return n;
}

function isSignificant(fragment: string): boolean {
  if (normalizeRegionText(fragment).length >= 20) return true;
  if (mediaCountOf(fragment) >= 1) return true;
  if (interactiveControlsOf(fragment).length > 0) return true;
  return false;
}

interface Range {
  start: number;
  end: number;
}

function elementRange(html: string, start: number): Range {
  const el = extractElementAt(html, start);
  return { start, end: start + el.length };
}

/** Locate the main buy-box container (Mandatory Structural Anchor). */
export function findBuyBoxAnchor(html: string): Range | null {
  const patterns: RegExp[] = [
    /<[a-zA-Z][\w-]*\b[^>]*\bid\s*=\s*["']ProductInfo-[^"']*["']/i,
    /<product-info\b[^>]*>/i,
    /<[a-zA-Z][\w-]*\b[^>]*\bclass\s*=\s*["'][^"']*product__info-container[^"']*["']/i,
    /<[a-zA-Z][\w-]*\b[^>]*\bclass\s*=\s*["'][^"']*product__info-wrapper[^"']*["']/i,
    /<[a-zA-Z][\w-]*\b[^>]*\bclass\s*=\s*["'][^"']*product__info[^"']*["']/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m && m.index !== undefined) return elementRange(html, m.index);
  }
  return null;
}

function findElementRange(html: string, tag: string): Range | null {
  const m = html.match(new RegExp(`<${tag}\\b[^>]*>`, "i"));
  if (!m || m.index === undefined) return null;
  return elementRange(html, m.index);
}

export function inventoryRegions(html: string, baseUrl: string): RegionInventory {
  const regions: SourceRegion[] = [];
  let ignoredCount = 0;
  if (!html) return { regions, ignoredCount };
  const origin = originOf(baseUrl);
  const seenOffsets = new Set<number>();

  // Count intentionally-ignored nodes (script/style/display:none/
  // cookie/chat/analytics heuristics) — counted, never registered.
  for (const t of scanTags(html)) {
    if (t.closing) continue;
    if (t.name === "script" || t.name === "style" || isIgnoredTag(t.raw)) {
      ignoredCount++;
    }
  }

  const addRegion = (
    range: Range,
    placement: RegionPlacement,
    kind: "anchor" | "significant",
  ): SourceRegion | null => {
    if (seenOffsets.has(range.start)) return null;
    const fragment = html.slice(range.start, range.end);
    const open = scanTags(fragment, 0, 2000)[0];
    if (!open) return null;
    if (open.name !== "script" && open.name !== "style" && isIgnoredTag(open.raw)) {
      return null;
    }
    seenOffsets.add(range.start);
    const region: SourceRegion = {
      id: `region-${regions.length}`,
      selector: selectorFor(open.raw, open.name),
      placement,
      kind,
      textPreview: normalizeRegionText(fragment).slice(0, 140),
      offset: range.start,
      endOffset: range.end,
      mediaCount: mediaCountOf(fragment),
      interactiveControls: interactiveControlsOf(fragment),
      tagName: open.name,
      isCustomElement: open.name.includes("-"),
      htmlSnippet: sanitizeSnippet(fragment, origin).slice(0, 32_768),
    };
    regions.push(region);
    return region;
  };

  const headerRange = findElementRange(html, "header");
  const footerRange = findElementRange(html, "footer");
  const mainRange = findElementRange(html, "main") ??
    findElementRange(html, "body") ?? { start: 0, end: html.length };
  const buyBoxRange = findBuyBoxAnchor(html);

  // Header / footer: registered when significant.
  if (headerRange) {
    const frag = html.slice(headerRange.start, headerRange.end);
    if (isSignificant(frag)) addRegion(headerRange, "header", "significant");
    // An announcement ticker strip inside the header is its own
    // region (2026-11-28): registered separately so the
    // reconciler can account it — claimed by the trust_marquee
    // module when the clone has one, otherwise a Tier 2 generic
    // block — instead of vanishing inside the header chrome blob.
    for (const t of scanTags(html, headerRange.start, headerRange.end)) {
      if (t.closing) continue;
      if (!/horizontal-ticker|announcement-bar|marquee/i.test(t.raw)) {
        continue;
      }
      addRegion(elementRange(html, t.start), "header", "significant");
      break;
    }
  }

  // Build 76 (WS-G): announcement-named sections in the
  // header GROUP (siblings of the <header> element inside
  // the section-group wrapper, before <main>) register as
  // header regions. The inventory previously saw only the
  // <header> ELEMENT and <main> children, so a Dawn
  // announcement_bar section standing in the group was
  // invisible to coverage — while the conservation
  // manifest (which reads raw markup) counted it, and the
  // raw-Vault path hard-failed CloudSole on the
  // divergence. The two inventories now agree on the
  // announcement construct.
  for (const t of scanTags(html, 0, mainRange.start)) {
    if (t.closing || seenOffsets.has(t.start)) continue;
    if (!/shopify-section/i.test(t.raw)) continue;
    if (!/announcement/i.test(t.raw)) continue;
    if (
      headerRange &&
      t.start >= headerRange.start &&
      t.start < headerRange.end
    )
      continue;
    const range = elementRange(html, t.start);
    const frag = html.slice(range.start, range.end);
    if (isSignificant(frag)) addRegion(range, "header", "significant");
  }

  // Mandatory anchor: the buy-box container, ALWAYS registered —
  // even when empty or < 20 chars (the FeetyFirst failure mode).
  if (buyBoxRange) addRegion(buyBoxRange, "buy_box", "anchor");

  // Mandatory anchors: direct <main> <section> children, ALWAYS.
  // Plus significant direct-child custom elements / app blocks.
  const mainOpen = scanTags(html, mainRange.start, mainRange.start + 2000)[0];
  if (mainOpen) {
    const innerStart = mainOpen.end;
    const innerEnd = mainRange.end;
    // Browser-style open-element stack, NOT a naive depth
    // counter (Handoff 3B diagnosis): browser-serialised HTML
    // leaves SVG leaf elements (<path>, <use>, <circle>…)
    // UNCLOSED, so a counter never returns to 0 after the
    // first icon-bearing section and every later <main> child
    // stayed invisible to the inventory (Stepprs: only the
    // buy-box section ever registered). A closing tag pops up
    // to and including its nearest matching open element —
    // the parser's own error recovery — and raw-text elements
    // (script/style) are skipped whole so their contents are
    // never tokenised as tags.
    const tags = scanTags(html, innerStart, innerEnd);
    const stack: string[] = [];
    for (let ti = 0; ti < tags.length; ti++) {
      const t = tags[ti]!;
      if (t.closing) {
        const idx = stack.lastIndexOf(t.name);
        if (idx >= 0) stack.length = idx;
        continue;
      }
      if (stack.length === 0) {
        if (
          t.name === "section" ||
          // Shopify section wrappers (Handoff 3B, 2026-12-02):
          // most themes wrap every template section in a
          // <div id="shopify-section-…" class="shopify-section">
          // rather than a <section> tag. Without this, whole
          // body sections (image_with_text, image_slider,
          // pricing_table, rich_text…) never became regions —
          // invisible to coverage AND to the Tier B router,
          // existing only as archetype modules.
          /(?:^|\s)shopify-section(?:\s|$)/.test(t.raw) ||
          /id\s*=\s*["']shopify-section-/i.test(t.raw)
        ) {
          addRegion(elementRange(html, t.start), "main_section", "anchor");
        } else if (
          t.name.includes("-") ||
          t.name === "shopify-app-block" ||
          /shopify-app-block/i.test(t.raw)
        ) {
          addRegion(elementRange(html, t.start), "main_section", "significant");
        }
      }
      if (!t.selfClosing) {
        if (t.name === "script" || t.name === "style") {
          const elEnd = t.start + extractElementAt(html, t.start).length;
          while (ti + 1 < tags.length && tags[ti + 1]!.start < elEnd) ti++;
        } else {
          stack.push(t.name);
        }
      }
    }
  }

  // Significant non-section candidates inside main / the buy box:
  // shopify-app-blocks and custom elements not already registered.
  const scopes: Range[] = [mainRange];
  if (buyBoxRange) scopes.push(buyBoxRange);
  for (const scope of scopes) {
    for (const t of scanTags(html, scope.start, scope.end)) {
      if (t.closing || seenOffsets.has(t.start)) continue;
      const isCustom = t.name.includes("-");
      const isAppBlock = /shopify-app-block/i.test(t.raw) || t.name === "shopify-app-block";
      if (!isCustom && !isAppBlock) continue;
      const range = elementRange(html, t.start);
      const frag = html.slice(range.start, range.end);
      // Custom elements / app blocks in main/buy box are significant
      // per spec even when empty (JS-only mounts matter downstream).
      if (isSignificant(frag) || isCustom || isAppBlock) {
        addRegion(range, buyBoxRange && t.start >= buyBoxRange.start && t.start < buyBoxRange.end ? "buy_box" : "main_section", "significant");
      }
    }
  }

  // Sticky / fixed overlays anywhere in the document.
  for (const t of scanTags(html)) {
    if (t.closing || seenOffsets.has(t.start)) continue;
    if (!/sticky|position\s*:\s*fixed/i.test(t.raw)) continue;
    if (t.name === "script" || t.name === "style") continue;
    const range = elementRange(html, t.start);
    const frag = html.slice(range.start, range.end);
    if (isSignificant(frag)) addRegion(range, "sticky_overlay", "significant");
  }

  if (footerRange) {
    const frag = html.slice(footerRange.start, footerRange.end);
    if (isSignificant(frag)) addRegion(footerRange, "footer", "significant");
  }

  regions.sort((a, b) => a.offset - b.offset);
  regions.forEach((r, i) => {
    r.id = `region-${i}`;
  });
  // WS3-V6 (Handoff 4A): stamp the visible-flow evidence and
  // the monotonic domIndex over the top-level <main> anchors.
  for (const r of regions) {
    r.flowHidden = regionFlowHidden(r.htmlSnippet, r.tagName);
  }
  const mainAnchors = regions
    .filter((r) => r.placement === "main_section")
    .sort((a, b) => a.offset - b.offset);
  mainAnchors.forEach((r, i) => {
    r.domIndex = i;
  });
  // Build 48 (B2/Q1): stamp each region's top-level source
  // section. One stack pass over the tag stream: at a
  // region's offset the stack holds its ancestors — the
  // nearest [id^="shopify-section-"] ancestor wins; else the
  // top-level <main> child the region sits in (its id, or a
  // positional main-child-N key). Best-effort by design: a
  // region the pass cannot place keeps no stamp and simply
  // does not join a probe-side aggregate.
  try {
    const idOfRaw = (raw: string): string => {
      const m = /\bid\s*=\s*"([^"]*)"/i.exec(raw) ?? /\bid\s*=\s*'([^']*)'/i.exec(raw);
      return m ? m[1]! : "";
    };
    type Frame = { name: string; id: string; mainChildKey: string | null };
    const stack: Frame[] = [];
    let mainChildOrdinal = 0;
    const sorted = [...regions].sort((a, b) => a.offset - b.offset);
    let ri = 0;
    // The stamp uses the CAPTURE's section-key form: the
    // wrapper's data-shopify-section-id (its element id
    // minus the "shopify-section-" prefix), so a clone stamp
    // and a source geometry `sec` name the same section.
    const secKey = (elementId: string): string =>
      elementId.startsWith("shopify-section-")
        ? elementId.slice("shopify-section-".length)
        : elementId;
    const assignFromStack = (r: SourceRegion): void => {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i]!.id.startsWith("shopify-section-")) {
          r.sourceSectionId = secKey(stack[i]!.id);
          return;
        }
      }
      // The region root itself may be the section element.
      const own = /^<[^>]*\bid\s*=\s*"(shopify-section-[^"]*)"/i.exec(r.htmlSnippet);
      if (own) {
        r.sourceSectionId = secKey(own[1]!);
        return;
      }
      for (let i = stack.length - 1; i >= 0; i--) {
        const mc = stack[i]!.mainChildKey;
        if (mc) {
          r.sourceSectionId = mc;
          return;
        }
      }
      if (stack.length > 0 && stack[stack.length - 1]!.name === "main") {
        const ownId = /^<[^>]*\bid\s*=\s*"([^"]*)"/i.exec(r.htmlSnippet);
        r.sourceSectionId = ownId ? ownId[1]! : `main-child-${mainChildOrdinal + 1}`;
      }
    };
    for (const t of scanTags(html)) {
      while (ri < sorted.length && sorted[ri]!.offset <= t.start) {
        assignFromStack(sorted[ri]!);
        ri++;
      }
      if (t.closing) {
        for (let i = stack.length - 1; i >= 0; i--) {
          if (stack[i]!.name === t.name) {
            stack.length = i;
            break;
          }
        }
        continue;
      }
      if (t.selfClosing) continue;
      const parent = stack.length > 0 ? stack[stack.length - 1]! : null;
      let mainChildKey: string | null = parent ? parent.mainChildKey : null;
      if (parent && parent.name === "main") {
        mainChildOrdinal++;
        mainChildKey = idOfRaw(t.raw) || `main-child-${mainChildOrdinal}`;
      }
      stack.push({ name: t.name, id: idOfRaw(t.raw), mainChildKey });
    }
    while (ri < sorted.length) {
      assignFromStack(sorted[ri]!);
      ri++;
    }
  } catch {
    // Section stamping is evidence, not a gate: a malformed
    // document leaves the stamps absent.
  }
  return { regions, ignoredCount };
}

// ---------------------------------------------------------------------
// Stage 0.5 — Hydration detector
// ---------------------------------------------------------------------

export interface HydrationFacts {
  title?: string;
  price?: number | string;
  variantsCount?: number;
  imagesCount?: number;
}

export interface HydrationDiagnostics {
  buyBoxHydrationRequired: boolean;
  bodySkeleton: boolean;
  suspectedScriptUrls: string[];
  missingElements: string[];
}

function parsePrice(price: number | string | undefined): number {
  if (typeof price === "number") return price;
  if (typeof price === "string") {
    const n = Number.parseFloat(price.replace(/[^0-9.]/g, ""));
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

export function suspectedScriptUrlsOf(html: string): string[] {
  const urls = new Set<string>();
  // External script srcs.
  for (const m of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    if (m[1]) urls.add(m[1]);
  }
  // Shopify asyncLoad lists: quoted .js URLs inside asyncLoad blocks.
  for (const m of html.matchAll(/asyncLoad\s*\([\s\S]{0,4000}?\]\)/gi)) {
    for (const u of m[0].matchAll(/["']([^"']+\.js(?:\?[^"']*)?)["']/g)) {
      if (u[1]) urls.add(u[1]);
    }
  }
  return [...urls];
}

export function detectHydration(
  html: string,
  facts: HydrationFacts | null,
): HydrationDiagnostics {
  const missingElements: string[] = [];
  let buyBoxHydrationRequired = false;

  const anchor = html ? findBuyBoxAnchor(html) : null;
  if (anchor) {
    const frag = html.slice(anchor.start, anchor.end);
    const visibleText = normalizeRegionText(frag);
    const hasH1 = /<h1\b[^>]*>[\s\S]*?\S[\s\S]*?<\/h1>/i.test(frag);
    if (!hasH1) missingElements.push("h1_title");
    const hasPrice =
      /price|money|\$\s*\d|€\s*\d|\d[\d.,]*\s*(?:USD|VND|EUR|GBP)/i.test(frag);
    if (!hasPrice) missingElements.push("price");
    const variantsCount = facts?.variantsCount ?? 0;
    if (variantsCount > 1) {
      const hasPicker =
        /<select\b|variant|swatch|name\s*=\s*["']id["']|type\s*=\s*["']radio["']/i.test(frag);
      if (!hasPicker) missingElements.push("variant_picker");
    }
    const hasCartSubmit =
      /cart\/add|name\s*=\s*["']add["']|add[\s-]*to[\s-]*cart|type\s*=\s*["']submit["']/i.test(frag);
    if (!hasCartSubmit) missingElements.push("cart_form_submit");

    const factsRich =
      Boolean(facts?.title?.trim()) &&
      parsePrice(facts?.price) > 0 &&
      (facts?.variantsCount ?? 0) >= 1;
    buyBoxHydrationRequired =
      visibleText.length < 60 && missingElements.length >= 2 && factsRich;
  }

  // Body skeleton: <= 1 content section in main, OR empty mount
  // wrappers together with non-theme script srcs.
  let bodySkeleton = false;
  if (html) {
    const mainRange = findElementRange(html, "main");
    const mainFrag = mainRange ? html.slice(mainRange.start, mainRange.end) : html;
    const sectionCount = (mainFrag.match(/<section\b/gi) ?? []).length;
    const hasEmptyMount =
      /<(?:div|[a-z]+-[a-z-]+)\b[^>]*(?:id|class)\s*=\s*["'][^"']*(?:app|mount|root|widget)[^"']*["'][^>]*>\s*<\/(?:div|[a-z]+-[a-z-]+)>/i.test(html) ||
      /<[a-z]+-[a-z-]+\b[^>]*>\s*<\/[a-z]+-[a-z-]+>/i.test(mainFrag);
    const nonThemeScripts = suspectedScriptUrlsOf(html).filter(
      (u) => !/theme|assets\//i.test(u),
    );
    bodySkeleton =
      sectionCount <= 1 || (hasEmptyMount && nonThemeScripts.length > 0);
  }

  return {
    buyBoxHydrationRequired,
    bodySkeleton,
    suspectedScriptUrls: html ? suspectedScriptUrlsOf(html) : [],
    missingElements,
  };
}

// ---------------------------------------------------------------------
// Reconciler — single-owner claims + Tier 2 / Tier 3 fallback
// ---------------------------------------------------------------------

export type ClaimTier = 1 | 2 | 3 | "hydration";

export interface RegionClaim {
  regionId: string;
  by: string;
  tier: ClaimTier;
}

export interface ReconciledAssignment {
  regionId: string;
  selector: string;
  placement: RegionPlacement;
  by: string;
  tier: ClaimTier;
  reason?: string;
  htmlSnippet?: string;
}

export interface ClaimConflict {
  regionId: string;
  keptBy: string;
  keptTier: ClaimTier;
  rejectedBy: string;
  rejectedTier: ClaimTier;
}

export interface CoverageScore {
  total: number;
  tier1: number;
  tier2: number;
  tier3: number;
  hydration: number;
  ignored: number;
  nativePct: number;
}

export interface ReconcileResult {
  assignments: ReconciledAssignment[];
  conflicts: ClaimConflict[];
  unaccounted: SourceRegion[];
  coverageScore: CoverageScore;
}

const TIER_RANK: Record<string, number> = { "1": 0, hydration: 1, "2": 2, "3": 3 };

/** WS3-V6 visible-flow evidence from a region root's own start
 *  tag (read from the region's HTML snippet, which begins at
 *  the root element). Only the root's OWN attributes count —
 *  a descendant's display:none is content, not flow evidence. */
export function regionFlowHidden(snippet: string, tagName: string): boolean {
  if (tagName === "template") return true;
  const openTag = snippet.slice(0, snippet.indexOf(">") + 1);
  if (!openTag) return false;
  if (/\shidden(\s|=|>)/i.test(openTag)) return true;
  if (/\srole\s*=\s*["']dialog["']/i.test(openTag)) return true;
  const style = openTag.match(/style\s*=\s*"([^"]*)"/i)?.[1] ?? "";
  if (/display\s*:\s*none/i.test(style)) return true;
  if (/position\s*:\s*fixed/i.test(style)) return true;
  return false;
}

export function reconcileRegions(
  inventory: RegionInventory,
  claims: RegionClaim[],
): ReconcileResult {
  const assignments: ReconciledAssignment[] = [];
  const conflicts: ClaimConflict[] = [];
  const byRegion = new Map<string, ReconciledAssignment>();

  const sorted = [...claims].sort(
    (a, b) => (TIER_RANK[String(a.tier)] ?? 9) - (TIER_RANK[String(b.tier)] ?? 9),
  );
  for (const claim of sorted) {
    const region = inventory.regions.find((r) => r.id === claim.regionId);
    if (!region) continue;
    const kept = byRegion.get(claim.regionId);
    if (kept) {
      conflicts.push({
        regionId: claim.regionId,
        keptBy: kept.by,
        keptTier: kept.tier,
        rejectedBy: claim.by,
        rejectedTier: claim.tier,
      });
      continue;
    }
    const assignment: ReconciledAssignment = {
      regionId: region.id,
      selector: region.selector,
      placement: region.placement,
      by: claim.by,
      tier: claim.tier,
      ...(claim.tier === "hydration"
        ? { reason: "js_hydration_required" }
        : {}),
    };
    byRegion.set(region.id, assignment);
    assignments.push(assignment);
  }

  // Unclaimed regions: empty / JS-only mounts → Tier 3 stub;
  // anything with real static content → Tier 2 generic capture.
  // WS3-V6: a region proven non-flow by its own markup (hidden
  // upsell templates, dialogs, drawers) is accounted as a stub
  // with the hidden_non_flow reason — never captured, never
  // rendered.
  for (const region of inventory.regions) {
    if (byRegion.has(region.id)) continue;
    const isEmptyMount =
      region.flowHidden === true ||
      (region.textPreview.trim().length === 0 && region.mediaCount === 0);
    const assignment: ReconciledAssignment = isEmptyMount
      ? {
          regionId: region.id,
          selector: region.selector,
          placement: region.placement,
          by: "diagnostic_stub",
          tier: 3,
          reason: "empty_or_js_only_mount",
        }
      : {
          regionId: region.id,
          selector: region.selector,
          placement: region.placement,
          by: "generic_static_block",
          tier: 2,
          reason: "flag_unrecognized_component",
          htmlSnippet: region.htmlSnippet,
        };
    byRegion.set(region.id, assignment);
    assignments.push(assignment);
  }

  // Containment subsumption (2026-11-28 supplement, item 3): a
  // Tier 2 capture whose region sits STRICTLY INSIDE another
  // rendering region's range renders its content twice — once
  // inside the ancestor's capture (or native render), once as its
  // own block. Live case: the Judge.me review SECTION captured as
  // a generic block AND the review app-block inside that same
  // section captured as a second one — the widget rendered twice
  // in the export. The inner capture is subsumed: it stays
  // accounted (tier 2) but carries no snippet, so assembly emits
  // no second block. Ancestors are considered outermost-first so
  // nested captures collapse to the outermost render; a Tier 3
  // stub ancestor renders nothing and never subsumes.
  const regionById = new Map(inventory.regions.map((r) => [r.id, r]));
  const renders = (a: ReconciledAssignment): boolean =>
    a.tier === 1 || a.tier === "hydration" ||
    (a.tier === 2 && Boolean(a.htmlSnippet));
  const byOffset = [...assignments].sort(
    (x, y) =>
      (regionById.get(x.regionId)?.offset ?? 0) -
      (regionById.get(y.regionId)?.offset ?? 0),
  );
  for (const inner of byOffset) {
    if (inner.tier !== 2 || !inner.htmlSnippet) continue;
    const ir = regionById.get(inner.regionId);
    if (!ir) continue;
    const ancestor = byOffset.find((outer) => {
      if (outer === inner || !renders(outer)) return false;
      const or = regionById.get(outer.regionId);
      if (!or) return false;
      return (
        or.offset <= ir.offset &&
        (or.endOffset ?? 0) >= (ir.endOffset ?? 0) &&
        (or.offset < ir.offset || (or.endOffset ?? 0) > (ir.endOffset ?? 0))
      );
    });
    if (ancestor) {
      inner.htmlSnippet = undefined;
      inner.reason = "subsumed_by_ancestor_capture";
    }
  }

  const unaccounted = inventory.regions.filter((r) => !byRegion.has(r.id));
  const count = (t: ClaimTier) =>
    assignments.filter((a) => a.tier === t).length;
  const total = inventory.regions.length;
  const coverageScore: CoverageScore = {
    total,
    tier1: count(1),
    tier2: count(2),
    tier3: count(3),
    hydration: count("hydration"),
    ignored: inventory.ignoredCount,
    nativePct: total === 0 ? 100 : Math.round((count(1) / total) * 100),
  };
  return { assignments, conflicts, unaccounted, coverageScore };
}

// ---------------------------------------------------------------------
// Unknown component candidates (library growth loop)
// ---------------------------------------------------------------------

export interface UnknownComponentCandidate {
  fingerprint: string;
  placement: RegionPlacement;
  tag_signature: string;
  interactive_controls: string[];
  text_preview: string;
  app_or_script_hints: string[];
  html_fixture_snippet: string;
  matched_css_snippet: string;
  source_url: string;
  seen_at: string;
}

/** Depth-2 tag signature: root tag, its children, grandchildren. */
export function tagSignatureOf(fragment: string): string {
  const parts: string[] = [];
  let depth = 0;
  for (const t of scanTags(fragment)) {
    if (t.closing) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth <= 2) parts.push(`${depth}:${t.name}`);
    if (!t.selfClosing) depth++;
  }
  return parts.join(">");
}

export function unknownCandidates(
  inventory: RegionInventory,
  assignments: ReconciledAssignment[],
  sourceUrl: string,
  html: string,
): UnknownComponentCandidate[] {
  const out: UnknownComponentCandidate[] = [];
  const seenAt = new Date().toISOString();
  for (const assignment of assignments) {
    if (assignment.tier !== 2 && assignment.tier !== 3) continue;
    const region = inventory.regions.find((r) => r.id === assignment.regionId);
    if (!region) continue;
    const fragment = html
      ? extractElementAt(html, region.offset) || region.htmlSnippet
      : region.htmlSnippet;
    const tagSignature = tagSignatureOf(fragment);
    const hints = new Set<string>();
    for (const m of fragment.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
      if (m[1]) hints.add(m[1]);
    }
    for (const m of fragment.matchAll(/<([a-z]+-[a-z-]+)\b/g)) {
      if (m[1]) hints.add(m[1].toLowerCase());
    }
    if (/shopify-app-block/i.test(fragment)) hints.add("shopify-app-block");
    for (const m of fragment.matchAll(/data-(?:app|widget|component)[\w-]*\s*=\s*["']([^"']+)["']/gi)) {
      if (m[1]) hints.add(m[1]);
    }
    const fingerprint = fnv1aHash(
      [region.placement, tagSignature, region.interactiveControls.join(",")].join("|"),
    );
    out.push({
      fingerprint,
      placement: region.placement,
      tag_signature: tagSignature,
      interactive_controls: region.interactiveControls,
      text_preview: region.textPreview.slice(0, 140),
      app_or_script_hints: [...hints],
      html_fixture_snippet: sanitizeSnippet(fragment, originOf(sourceUrl)).slice(0, 32_768),
      matched_css_snippet: "",
      source_url: sourceUrl,
      seen_at: seenAt,
    });
  }
  return out;
}
