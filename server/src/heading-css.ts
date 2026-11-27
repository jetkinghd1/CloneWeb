// ---------------------------------------------------------------------
// Heading typography extraction (2026-11-27 fix, spec:
// ~/workspace/clone-studio-pro-heading-typography-fix-2026-11-27.md).
//
// The clone's section headings used to be assembled from a single
// loose highlight phrase plus global defaults, so sizes, colours and
// highlight segments drifted from the source page while the
// comparison gate — which never inventoried heading typography —
// scored the result as matching. This module is the deterministic
// read that closes that hole: for every h1/h2 on the page it
// statically resolves the heading's OWN typography from the page's
// CSS (inline styles, <style> blocks, fetched external stylesheets)
// with a real cascade — specificity, source order, !important,
// media queries evaluated at the two standard viewports (Desktop
// 1280, Mobile 390), inheritance through the ancestor chain, and
// recursive CSS var() resolution walking from the heading up
// through its section wrappers (color-scheme overrides included).
//
// Nothing here knows any particular store: the Dawn
// title-with-highlight construct resolves through the theme's own
// `.title-with-highlight strong` rule when the stylesheet is
// available, and through the heading's inline --highlight-color
// custom property (the construct's own declared colour) when it is
// not. A value that cannot be resolved is reported as unresolved /
// low-confidence on the record — never silently guessed.
// ---------------------------------------------------------------------

export type HeadingValueSource =
  | "inline_style"
  | "section_style"
  | "head_style"
  | "stylesheet_css"
  | "inherited_ancestor"
  | "html_root_default"
  | "global_accent_fallback"
  | "unresolved";

export type HeadingConfidence = "high" | "medium" | "low";

export interface HeadingResolvedValue<T> {
  value: T;
  source: HeadingValueSource;
  confidence: HeadingConfidence;
  matchedSelector?: string;
  rawExpr?: string;
  resolvedVars?: string[];
}

export interface HeadingSpan {
  /** The span's exact text inside the record's normalized text. */
  text: string;
  start: number;
  end: number;
  /** Which occurrence of this exact text this span is (0-based). */
  occurrence: number;
  /** Resolved colour (#rrggbb); "" when only a gradient paints it. */
  color: string;
  /** Full gradient expression when the run paints via
   *  background-clip: text (the colour is its first stop). */
  gradient: string;
  /** Resolved font-weight when it differs from the base, else 0. */
  weight: number;
  italic: boolean;
  /** The run's own background colour (#rrggbb) or "". */
  background: string;
  /** True when the colour is the global accent used as the LAST
   *  fallback (flagged, never silent — the gate blocks on it). */
  accentFallback: boolean;
}

export interface HeadingRecord {
  /** Heading text with whitespace collapsed (<br> kept as \n). */
  text: string;
  tag: string;
  /** Byte offset of the heading element in the source HTML. */
  offset: number;
  fontFamily: HeadingResolvedValue<string>;
  fontSizeDesktop: HeadingResolvedValue<number>;
  fontSizeMobile: HeadingResolvedValue<number>;
  /** The original fluid expression (clamp()/vw, vars resolved)
   *  when the source size is fluid; "" for fixed sizes. */
  fontSizeRaw: string;
  fontWeight: HeadingResolvedValue<number>;
  /** Unitless line-height ratio; 0 = not resolvable. */
  lineHeight: HeadingResolvedValue<number>;
  color: HeadingResolvedValue<string>;
  textAlign: HeadingResolvedValue<string>;
  /** Letter-spacing resolved to a px string ("0.6px") or "". */
  letterSpacing: HeadingResolvedValue<string>;
  textTransform: HeadingResolvedValue<string>;
  spans: HeadingSpan[];
  /** True when any required value stayed low-confidence /
   *  unresolved or a span fell back to the global accent. */
  needsReview: boolean;
  trace: {
    rootFontSizePx: number;
    cssAvailable: boolean;
    notes: string[];
  };
}

export interface HeadingStylesheetInput {
  url: string;
  css: string;
}

export interface HeadingExtractOptions {
  /** External stylesheets the caller already fetched during the
   *  page fetch (budget: max 3 files — see DATA-PLAN). Absent =
   *  no fetch was attempted; present (even empty) = attempted. */
  stylesheets?: HeadingStylesheetInput[];
  baseUrl?: string;
  /** The page's global accent colour — used ONLY as the flagged
   *  last fallback for a signalled highlight with no resolvable
   *  colour rule of its own. */
  accentFallback?: string;
}

/** Stylesheet hrefs in document order (the ones a browser would
 *  apply at first paint: rel=stylesheet, not print / lazy-media). */
export function stylesheetHrefs(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/rel\s*=\s*["'][^"']*stylesheet/i.test(tag)) continue;
    const media = /media\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? "";
    if (/print|nope/i.test(media)) continue;
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? "";
    if (href) out.push(href);
  }
  return out;
}

// ---------------------------------------------------------------------
// Minimal HTML tree. Only what heading resolution needs: elements
// with attributes + parents + source offsets, text nodes, raw
// <style> contents. Not a general DOM.
// ---------------------------------------------------------------------

interface El {
  tag: string;
  attrs: Map<string, string>;
  children: (El | TextNode)[];
  parent: El | null;
  offset: number;
}
interface TextNode {
  text: string;
  parent: El;
}

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);
const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title"]);

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) =>
      String.fromCodePoint(parseInt(h, 16) || 32),
    )
    .replace(/&#(\d+);/g, (_, d: string) =>
      String.fromCodePoint(parseInt(d, 10) || 32),
    )
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function parseAttrs(tagInner: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tagInner))) {
    const name = (m[1] ?? "").toLowerCase();
    if (!name) continue;
    attrs.set(name, decodeEntities(m[2] ?? m[3] ?? m[4] ?? ""));
  }
  return attrs;
}

function parseHtml(html: string): El {
  const root: El = {
    tag: "#root",
    attrs: new Map(),
    children: [],
    parent: null,
    offset: -1,
  };
  let current = root;
  let i = 0;
  const n = html.length;
  const pushText = (raw: string) => {
    if (!raw) return;
    current.children.push({ text: decodeEntities(raw), parent: current });
  };
  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      pushText(html.slice(i));
      break;
    }
    if (lt > i) pushText(html.slice(i, lt));
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
      const end = html.indexOf(">", lt + 2);
      i = end < 0 ? n : end + 1;
      continue;
    }
    // Find the tag's closing '>' respecting quoted attribute values.
    let j = lt + 1;
    let quote = "";
    while (j < n) {
      const c = html[j] ?? "";
      if (quote) {
        if (c === quote) quote = "";
      } else if (c === '"' || c === "'") quote = c;
      else if (c === ">") break;
      j++;
    }
    if (j >= n) break;
    const tagText = html.slice(lt + 1, j);
    i = j + 1;
    const closeMatch = /^\/\s*([a-zA-Z][\w-]*)/.exec(tagText);
    if (closeMatch) {
      const tag = (closeMatch[1] ?? "").toLowerCase();
      // Pop to the matching open element (tolerates misnesting).
      let node: El | null = current;
      while (node && node.tag !== tag && node.tag !== "#root") {
        node = node.parent;
      }
      if (node && node.tag === tag && node.parent) current = node.parent;
      continue;
    }
    const openMatch = /^([a-zA-Z][\w-]*)/.exec(tagText);
    if (!openMatch) continue;
    const tag = (openMatch[1] ?? "").toLowerCase();
    const selfClosing = /\/\s*$/.test(tagText) || VOID_TAGS.has(tag);
    const el: El = {
      tag,
      attrs: parseAttrs(tagText.slice(openMatch[0].length)),
      children: [],
      parent: current,
      offset: lt,
    };
    current.children.push(el);
    if (RAW_TEXT_TAGS.has(tag) && !selfClosing) {
      const closeRe = new RegExp(`</${tag}\\s*>`, "i");
      const rest = html.slice(i);
      const cm = closeRe.exec(rest);
      const raw = cm ? rest.slice(0, cm.index) : rest;
      if (raw) el.children.push({ text: raw, parent: el });
      i = cm ? i + cm.index + cm[0].length : n;
      continue;
    }
    if (!selfClosing) current = el;
  }
  return root;
}

const classListCache = new WeakMap<El, string[]>();

function classList(el: El): string[] {
  const cached = classListCache.get(el);
  if (cached) return cached;
  const c = el.attrs.get("class") ?? "";
  const list = c.split(/\s+/).filter(Boolean);
  classListCache.set(el, list);
  return list;
}

function* walkElements(el: El): Generator<El> {
  for (const child of el.children) {
    if ("tag" in child) {
      yield child;
      yield* walkElements(child);
    }
  }
}

function ancestorsOf(el: El): El[] {
  const out: El[] = [];
  let node = el.parent;
  while (node && node.tag !== "#root") {
    out.push(node);
    node = node.parent;
  }
  return out; // nearest first
}

// ---------------------------------------------------------------------
// CSS parsing: rules with selectors, declarations, media queries and
// a global source order across all sources (document order).
// ---------------------------------------------------------------------

interface CssDecl {
  prop: string;
  value: string;
  important: boolean;
}
interface Compound {
  tag: string | null;
  id: string | null;
  classes: string[];
  attrs: { name: string; op: string; value: string }[];
  pseudos: { name: string; arg: string }[];
}
interface ParsedSelector {
  text: string;
  compounds: Compound[];
  combinators: (" " | ">")[];
  specificity: [number, number, number];
  dynamic: boolean;
}
interface CssRule {
  selectors: ParsedSelector[];
  decls: CssDecl[];
  media: string | null;
  order: number;
  origin: HeadingValueSource;
}

function splitTopLevel(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let cur = "";
  for (const ch of s) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function parseCompound(text: string): { compound: Compound; dynamic: boolean } {
  const compound: Compound = {
    tag: null,
    id: null,
    classes: [],
    attrs: [],
    pseudos: [],
  };
  let dynamic = false;
  let rest = text;
  const tagMatch = /^(\*|[a-zA-Z][\w-]*)/.exec(rest);
  if (tagMatch) {
    compound.tag =
      tagMatch[1] === "*" ? null : (tagMatch[1] ?? "").toLowerCase();
    rest = rest.slice(tagMatch[0].length);
  }
  while (rest.length > 0) {
    let m: RegExpExecArray | null;
    if ((m = /^\.([\w-]+)/.exec(rest))) {
      compound.classes.push(m[1] ?? "");
    } else if ((m = /^#([\w-]+)/.exec(rest))) {
      compound.id = m[1] ?? "";
    } else if (
      (m = /^\[\s*([\w-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/.exec(rest))
    ) {
      compound.attrs.push({
        name: (m[1] ?? "").toLowerCase(),
        op: m[2] ?? "",
        value: (m[3] ?? m[4] ?? m[5] ?? "").trim(),
      });
    } else if ((m = /^::?([\w-]+)(?:\(([^)]*)\))?/.exec(rest))) {
      const name = (m[1] ?? "").toLowerCase();
      compound.pseudos.push({ name, arg: m[2] ?? "" });
      // Pseudo-elements and dynamic/unsupported pseudo-classes never
      // match a static read (except the structural ones handled in
      // matchesCompound and :root).
      if (
        rest.startsWith("::") ||
        !["root", "first-child", "last-child", "nth-child", "empty"].includes(name)
      ) {
        dynamic = true;
      }
    } else {
      dynamic = true;
      break;
    }
    rest = rest.slice(m[0].length);
  }
  return { compound, dynamic };
}

function parseSelector(text: string): ParsedSelector {
  const trimmed = text.trim();
  // Split into compounds on combinators (whitespace / '>'), keeping
  // bracket/paren contents intact.
  const parts: string[] = [];
  const combinators: (" " | ">")[] = [];
  let depth = 0;
  let cur = "";
  let pendingComb: " " | ">" | null = null;
  const flush = () => {
    const t = cur.trim();
    if (t) {
      if (parts.length > 0) combinators.push(pendingComb ?? " ");
      parts.push(t);
    }
    cur = "";
    pendingComb = null;
  };
  for (const ch of trimmed) {
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (depth === 0 && ch === ">") {
      flush();
      pendingComb = ">";
      continue;
    }
    if (depth === 0 && /\s/.test(ch)) {
      flush();
      if (pendingComb !== ">") pendingComb = " ";
      continue;
    }
    cur += ch;
  }
  flush();
  const compounds: Compound[] = [];
  let dynamic = false;
  let a = 0;
  let b = 0;
  let c = 0;
  for (const p of parts) {
    const parsed = parseCompound(p);
    compounds.push(parsed.compound);
    if (parsed.dynamic) dynamic = true;
    if (parsed.compound.id) a++;
    b +=
      parsed.compound.classes.length +
      parsed.compound.attrs.length +
      parsed.compound.pseudos.length;
    if (parsed.compound.tag) c++;
  }
  return {
    text: trimmed,
    compounds,
    combinators,
    specificity: [a, b, c],
    dynamic,
  };
}

function parseDecls(body: string): CssDecl[] {
  const out: CssDecl[] = [];
  for (const part of splitTopLevel(body, ";")) {
    const idx = part.indexOf(":");
    if (idx < 0) continue;
    const prop = part.slice(0, idx).trim().toLowerCase();
    let value = part.slice(idx + 1).trim();
    if (!prop || !value) continue;
    let important = false;
    if (/!important\s*$/i.test(value)) {
      important = true;
      value = value.replace(/!important\s*$/i, "").trim();
    }
    out.push({ prop, value, important });
  }
  return out;
}

function parseCssInto(
  css: string,
  origin: HeadingValueSource,
  rules: CssRule[],
  orderRef: { n: number },
  media: string | null,
): void {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let i = 0;
  const n = text.length;
  while (i < n) {
    // Read the prelude up to '{' (or a stray ';' / '}').
    let depth = 0;
    let start = i;
    while (i < n) {
      const ch = text[i] ?? "";
      if (ch === "(" || ch === "[") depth++;
      if (ch === ")" || ch === "]") depth--;
      if (depth === 0 && (ch === "{" || ch === ";" || ch === "}")) break;
      i++;
    }
    const prelude = text.slice(start, i).trim();
    if (i >= n) break;
    const ch = text[i] ?? "";
    if (ch === ";" || ch === "}") {
      i++;
      continue;
    }
    // ch === '{': capture the balanced block.
    let braceDepth = 0;
    let j = i;
    while (j < n) {
      const cj = text[j] ?? "";
      if (cj === "{") braceDepth++;
      if (cj === "}") {
        braceDepth--;
        if (braceDepth === 0) break;
      }
      j++;
    }
    const body = text.slice(i + 1, j);
    i = j + 1;
    if (!prelude) continue;
    if (/^@media\b/i.test(prelude)) {
      const query = prelude.replace(/^@media\b/i, "").trim();
      parseCssInto(body, origin, rules, orderRef, media ? `${media} and ${query}` : query);
    } else if (/^@supports\b/i.test(prelude)) {
      parseCssInto(body, origin, rules, orderRef, media);
    } else if (prelude.startsWith("@")) {
      continue; // @font-face / @keyframes / @page …: no heading rules.
    } else {
      const selectors = splitTopLevel(prelude, ",")
        .map((s) => parseSelector(s))
        .filter((s) => s.compounds.length > 0);
      const decls = parseDecls(body);
      if (selectors.length > 0 && decls.length > 0) {
        rules.push({ selectors, decls, media, order: orderRef.n++, origin });
      }
    }
  }
}

// ---------------------------------------------------------------------
// Media query evaluation at a viewport width. em/rem inside media
// queries use the INITIAL font size (16px) per the CSS spec — they
// are not affected by the html font-size trap.
// ---------------------------------------------------------------------

function mediaLengthPx(raw: string): number | null {
  const m = /^(-?\d+(?:\.\d+)?)(px|em|rem)?$/.exec(raw.trim());
  if (!m) return null;
  const v = Number(m[1]);
  return m[2] === "em" || m[2] === "rem" ? v * 16 : v;
}

const mediaMatchCache = new Map<string, boolean>();

function mediaQueryMatches(query: string, viewportW: number): boolean {
  const cacheKey = `${viewportW}|${query}`;
  const cached = mediaMatchCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const result = mediaQueryMatchesInner(query, viewportW);
  mediaMatchCache.set(cacheKey, result);
  return result;
}

function mediaQueryMatchesInner(query: string, viewportW: number): boolean {
  return splitTopLevel(query, ",").some((single) => {
    const q = single.trim().toLowerCase();
    if (!q) return true;
    if (/\bprint\b/.test(q)) return false;
    const features = [...q.matchAll(/\(([^)]+)\)/g)].map((m) => m[1] ?? "");
    for (const f of features) {
      const [name, rawVal] = f.split(":").map((s) => s.trim());
      if (rawVal === undefined) continue; // boolean feature: assume true
      const val = mediaLengthPx(rawVal);
      if (name === "min-width") {
        if (val === null || viewportW < val) return false;
      } else if (name === "max-width") {
        if (val === null || viewportW > val) return false;
      } else if (name === "width") {
        if (val === null || viewportW !== val) return false;
      }
      // Unknown features (hover, resolution…) do not gate typography.
    }
    return true;
  });
}

// ---------------------------------------------------------------------
// Selector matching against the element tree.
// ---------------------------------------------------------------------

function elementIndexAmongSiblings(el: El): { index: number; count: number } {
  const parent = el.parent;
  if (!parent) return { index: 0, count: 1 };
  const sibs = parent.children.filter(
    (c): c is El => "tag" in c && c.tag === el.tag,
  );
  return { index: sibs.indexOf(el), count: sibs.length };
}

function matchesCompound(el: El, compound: Compound): boolean {
  if (el.tag === "#root") return false;
  if (compound.tag && el.tag !== compound.tag) return false;
  if (compound.id && (el.attrs.get("id") ?? "") !== compound.id) return false;
  const classes = classList(el);
  for (const cls of compound.classes) {
    if (!classes.includes(cls)) return false;
  }
  for (const attr of compound.attrs) {
    const actual = el.attrs.get(attr.name);
    if (actual === undefined) return false;
    if (!attr.op) continue;
    if (attr.op === "=" && actual !== attr.value) return false;
    if (attr.op === "*=" && !actual.includes(attr.value)) return false;
    if (attr.op === "^=" && !actual.startsWith(attr.value)) return false;
    if (attr.op === "$=" && !actual.endsWith(attr.value)) return false;
    if (attr.op === "~=" && !actual.split(/\s+/).includes(attr.value)) {
      return false;
    }
    if (attr.op === "|=" && actual !== attr.value && !actual.startsWith(`${attr.value}-`)) {
      return false;
    }
  }
  for (const pseudo of compound.pseudos) {
    if (pseudo.name === "root") {
      if (el.tag !== "html") return false;
    } else if (pseudo.name === "first-child") {
      if (elementIndexAmongSiblings(el).index !== 0) return false;
    } else if (pseudo.name === "last-child") {
      const { index, count } = elementIndexAmongSiblings(el);
      if (index !== count - 1) return false;
    } else if (pseudo.name === "nth-child") {
      const { index } = elementIndexAmongSiblings(el);
      const pos = index + 1;
      const arg = pseudo.arg.trim().toLowerCase();
      if (arg === "odd") {
        if (pos % 2 !== 1) return false;
      } else if (arg === "even") {
        if (pos % 2 !== 0) return false;
      } else if (/^\d+$/.test(arg)) {
        if (pos !== Number(arg)) return false;
      } else {
        return false;
      }
    } else if (pseudo.name === "empty") {
      if (el.children.length > 0) return false;
    } else {
      return false;
    }
  }
  return true;
}

function matchesSelector(el: El, sel: ParsedSelector): boolean {
  if (sel.dynamic || sel.compounds.length === 0) return false;
  const matchFrom = (node: El, idx: number): boolean => {
    const compound = sel.compounds[idx];
    if (!compound || !matchesCompound(node, compound)) return false;
    if (idx === 0) return true;
    const comb = sel.combinators[idx - 1] ?? " ";
    if (comb === ">") {
      return node.parent ? matchFrom(node.parent, idx - 1) : false;
    }
    let anc = node.parent;
    while (anc && anc.tag !== "#root") {
      if (matchFrom(anc, idx - 1)) return true;
      anc = anc.parent;
    }
    return false;
  };
  return matchFrom(el, sel.compounds.length - 1);
}

function compareSpec(
  a: [number, number, number],
  b: [number, number, number],
): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

// ---------------------------------------------------------------------
// Colours: parsing to #rrggbb, CIEDE2000 distance (span emission),
// and the max-channel RGB distance (gate threshold).
// ---------------------------------------------------------------------

const NAMED_COLORS: Record<string, string> = {
  black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000",
  blue: "#0000ff", yellow: "#ffff00", orange: "#ffa500", purple: "#800080",
  gray: "#808080", grey: "#808080", silver: "#c0c0c0", maroon: "#800000",
  olive: "#808000", lime: "#00ff00", aqua: "#00ffff", teal: "#008080",
  navy: "#000080", fuchsia: "#ff00ff", pink: "#ffc0cb", brown: "#a52a2a",
  gold: "#ffd700", coral: "#ff7f50", crimson: "#dc143c", indigo: "#4b0082",
  ivory: "#fffff0", khaki: "#f0e68c", lavender: "#e6e6fa", salmon: "#fa8072",
  skyblue: "#87ceeb", tan: "#d2b48c", tomato: "#ff6347", turquoise: "#40e0d0",
  violet: "#ee82ee", rebeccapurple: "#663399",
};

/** Normalize a CSS colour to #rrggbb; "" when unparseable or fully
 *  transparent (a transparent paint is not a colour a clone can use). */
export function parseColor(raw: string): string {
  const s = raw.trim().toLowerCase();
  if (!s || s === "transparent") return "";
  if (NAMED_COLORS[s]) return NAMED_COLORS[s] ?? "";
  const hex = /^#([0-9a-f]{3,8})$/.exec(s);
  if (hex) {
    const h = hex[1] ?? "";
    if (h.length === 3) {
      return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`;
    }
    if (h.length === 6) return `#${h}`;
    if (h.length === 8) {
      if (h.slice(6) === "00") return "";
      return `#${h.slice(0, 6)}`;
    }
    return "";
  }
  const fn = /^(rgba?|hsla?)\(([\s\S]*)\)$/.exec(s);
  if (!fn) return "";
  const kind = fn[1] ?? "";
  const inner = (fn[2] ?? "").replace(/\//g, " ").replace(/,/g, " ");
  const parts = inner.split(/\s+/).filter(Boolean);
  const num = (v: string | undefined, pctScale: number): number => {
    if (!v) return 0;
    if (v.endsWith("%")) return (parseFloat(v) / 100) * pctScale;
    return parseFloat(v) || 0;
  };
  let r = 0;
  let g = 0;
  let b = 0;
  if (kind.startsWith("rgb")) {
    r = num(parts[0], 255);
    g = num(parts[1], 255);
    b = num(parts[2], 255);
    const alpha = parts[3];
    if (alpha !== undefined && num(alpha, 1) === 0) return "";
  } else {
    const hDeg = ((parseFloat(parts[0] ?? "0") || 0) % 360 + 360) % 360;
    const sat = num(parts[1], 1);
    const lig = num(parts[2], 1);
    const alpha = parts[3];
    if (alpha !== undefined && num(alpha, 1) === 0) return "";
    const c = (1 - Math.abs(2 * lig - 1)) * sat;
    const x = c * (1 - Math.abs(((hDeg / 60) % 2) - 1));
    const m = lig - c / 2;
    const seg = Math.floor(hDeg / 60) % 6;
    const rgb: [number, number, number][] = [
      [c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x],
    ];
    const picked = rgb[seg] ?? [0, 0, 0];
    r = (picked[0] + m) * 255;
    g = (picked[1] + m) * 255;
    b = (picked[2] + m) * 255;
  }
  const clamp = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1] ?? "";
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

/** Max per-channel absolute RGB difference (0 when either side is
 *  not a plain hex colour). */
export function rgbChannelDiff(a: string, b: string): number {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  if (!ca || !cb) return 0;
  return Math.max(
    Math.abs(ca[0] - cb[0]),
    Math.abs(ca[1] - cb[1]),
    Math.abs(ca[2] - cb[2]),
  );
}

function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const R = lin(r);
  const G = lin(g);
  const B = lin(b);
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIEDE2000 colour difference; 0 when either side is unparseable. */
export function deltaE00(a: string, b: string): number {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  if (!ca || !cb) return 0;
  const [l1, a1, b1] = rgbToLab(ca[0], ca[1], ca[2]);
  const [l2, a2, b2] = rgbToLab(cb[0], cb[1], cb[2]);
  const c1 = Math.sqrt(a1 * a1 + b1 * b1);
  const c2 = Math.sqrt(a2 * a2 + b2 * b2);
  const avgC = (c1 + c2) / 2;
  const gFactor =
    0.5 * (1 - Math.sqrt(Math.pow(avgC, 7) / (Math.pow(avgC, 7) + Math.pow(25, 7))));
  const a1p = a1 * (1 + gFactor);
  const a2p = a2 * (1 + gFactor);
  const c1p = Math.sqrt(a1p * a1p + b1 * b1);
  const c2p = Math.sqrt(a2p * a2p + b2 * b2);
  const h = (ap: number, bv: number) => {
    if (ap === 0 && bv === 0) return 0;
    const deg = (Math.atan2(bv, ap) * 180) / Math.PI;
    return deg < 0 ? deg + 360 : deg;
  };
  const h1p = h(a1p, b1);
  const h2p = h(a2p, b2);
  const dLp = l2 - l1;
  const dCp = c2p - c1p;
  let dhp = 0;
  if (c1p * c2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(c1p * c2p) * Math.sin((dhp * Math.PI) / 360);
  const avgLp = (l1 + l2) / 2;
  const avgCp = (c1p + c2p) / 2;
  let avgHp = h1p + h2p;
  if (c1p * c2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) avgHp = (h1p + h2p) / 2;
    else if (h1p + h2p < 360) avgHp = (h1p + h2p + 360) / 2;
    else avgHp = (h1p + h2p - 360) / 2;
  }
  const tFactor =
    1 -
    0.17 * Math.cos(((avgHp - 30) * Math.PI) / 180) +
    0.24 * Math.cos((2 * avgHp * Math.PI) / 180) +
    0.32 * Math.cos(((3 * avgHp + 6) * Math.PI) / 180) -
    0.2 * Math.cos(((4 * avgHp - 63) * Math.PI) / 180);
  const dTheta = 30 * Math.exp(-Math.pow((avgHp - 275) / 25, 2));
  const rc = 2 * Math.sqrt(Math.pow(avgCp, 7) / (Math.pow(avgCp, 7) + Math.pow(25, 7)));
  const sl = 1 + (0.015 * Math.pow(avgLp - 50, 2)) / Math.sqrt(20 + Math.pow(avgLp - 50, 2));
  const sc = 1 + 0.045 * avgCp;
  const sh = 1 + 0.015 * avgCp * tFactor;
  const rt = -Math.sin((2 * dTheta * Math.PI) / 180) * rc;
  return Math.sqrt(
    Math.pow(dLp / sl, 2) +
      Math.pow(dCp / sc, 2) +
      Math.pow(dHp / sh, 2) +
      rt * (dCp / sc) * (dHp / sh),
  );
}

// ---------------------------------------------------------------------
// Length evaluation: px / rem / em / % / vw / vh / pt / calc() /
// clamp() / min() / max(), after var() substitution.
// ---------------------------------------------------------------------

interface LengthCtx {
  rootPx: number;
  emBasePx: number;
  percentBasePx: number;
  viewportW: number;
  viewportH: number;
}

function unitToPx(value: number, unit: string, ctx: LengthCtx): number | null {
  switch (unit) {
    case "":
    case "px":
      return value;
    case "rem":
      return value * ctx.rootPx;
    case "em":
      return value * ctx.emBasePx;
    case "%":
      return (value / 100) * ctx.percentBasePx;
    case "vw":
      return (value / 100) * ctx.viewportW;
    case "vh":
      return (value / 100) * ctx.viewportH;
    case "vmin":
      return (value / 100) * Math.min(ctx.viewportW, ctx.viewportH);
    case "vmax":
      return (value / 100) * Math.max(ctx.viewportW, ctx.viewportH);
    case "pt":
      return value * (96 / 72);
    case "cm":
      return value * (96 / 2.54);
    case "mm":
      return value * (96 / 25.4);
    case "in":
      return value * 96;
    default:
      return null;
  }
}

function evalLengthExpr(expr: string, ctx: LengthCtx): number | null {
  const tokens: (number | string)[] = [];
  const re = /\s*(?:(\d+(?:\.\d+)?|\.\d+)([a-z%]*)|([()+\-*/,])|(calc|clamp|min|max)(?=\())/gi;
  let m: RegExpExecArray | null;
  let lastIndex = 0;
  while ((m = re.exec(expr))) {
    if (m.index > lastIndex && expr.slice(lastIndex, m.index).trim() !== "") {
      return null;
    }
    lastIndex = re.lastIndex;
    if (m[1] !== undefined) {
      const px = unitToPx(Number(m[1]), (m[2] ?? "").toLowerCase(), ctx);
      if (px === null) return null;
      tokens.push(px);
    } else if (m[3]) {
      tokens.push(m[3]);
    } else if (m[4]) {
      tokens.push(m[4].toLowerCase());
    }
  }
  if (expr.slice(lastIndex).trim() !== "") return null;
  let pos = 0;
  const peek = () => tokens[pos];
  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (peek() === "+" || peek() === "-") {
      const op = tokens[pos++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === "+" ? left + right : left - right;
    }
    return left;
  };
  const parseTerm = (): number | null => {
    let left = parseFactor();
    if (left === null) return null;
    while (peek() === "*" || peek() === "/") {
      const op = tokens[pos++];
      const right = parseFactor();
      if (right === null) return null;
      left = op === "*" ? left * right : right === 0 ? null : left / right;
      if (left === null) return null;
    }
    return left;
  };
  const parseFactor = (): number | null => {
    const t = tokens[pos];
    if (t === "-") {
      pos++;
      const v = parseFactor();
      return v === null ? null : -v;
    }
    if (t === "+") {
      pos++;
      return parseFactor();
    }
    if (typeof t === "number") {
      pos++;
      return t;
    }
    if (t === "(") {
      pos++;
      const v = parseExpr();
      if (tokens[pos] !== ")") return null;
      pos++;
      return v;
    }
    if (t === "calc") {
      pos++;
      if (tokens[pos] !== "(") return null;
      pos++;
      const v = parseExpr();
      if (tokens[pos] !== ")") return null;
      pos++;
      return v;
    }
    if (t === "clamp" || t === "min" || t === "max") {
      const fn = t;
      pos++;
      if (tokens[pos] !== "(") return null;
      pos++;
      const args: number[] = [];
      for (;;) {
        const v = parseExpr();
        if (v === null) return null;
        args.push(v);
        if (tokens[pos] === ",") {
          pos++;
          continue;
        }
        break;
      }
      if (tokens[pos] !== ")") return null;
      pos++;
      if (fn === "min") return Math.min(...args);
      if (fn === "max") return Math.max(...args);
      if (args.length !== 3) return null;
      return Math.max(args[0] ?? 0, Math.min(args[1] ?? 0, args[2] ?? 0));
    }
    return null;
  };
  const result = parseExpr();
  if (result === null || pos !== tokens.length) return null;
  return result;
}

// ---------------------------------------------------------------------
// The resolver: cascade + inheritance + custom properties for one
// parsed page. Memoized per (element, property, viewport).
// ---------------------------------------------------------------------

interface DeclaredHit {
  /** The winning declaration's value with var() substituted. */
  value: string;
  source: HeadingValueSource;
  matchedSelector?: string;
  rawExpr: string;
  resolvedVars: string[];
  unresolvedVar: boolean;
}

interface ResolverEnv {
  rules: CssRule[];
  rootEl: El | null;
  htmlEl: El | null;
  missingStylesheets: number;
  accentFallback: string;
}

class Resolver {
  private declaredCache = new Map<string, DeclaredHit | null>();
  private varMapCache = new Map<string, Map<string, string>>();
  private fontSizeCache = new Map<string, number>();
  private rootPxCache = new Map<number, number>();
  private elIds = new WeakMap<El, number>();
  private nextId = 1;
  /** Rules indexed by declared property — the cascade only ever
   *  scans rules that declare the property being resolved (and, for
   *  custom properties, the small subset that declares any --var). */
  private rulesByProp = new Map<string, CssRule[]>();
  private customPropRules: CssRule[] = [];

  constructor(private env: ResolverEnv) {
    for (const rule of env.rules) {
      let hasCustom = false;
      const props = new Set<string>();
      for (const decl of rule.decls) {
        if (decl.prop.startsWith("--")) hasCustom = true;
        else props.add(decl.prop);
      }
      if (hasCustom) this.customPropRules.push(rule);
      for (const prop of props) {
        const list = this.rulesByProp.get(prop);
        if (list) list.push(rule);
        else this.rulesByProp.set(prop, [rule]);
      }
    }
  }

  private idOf(el: El): number {
    let id = this.elIds.get(el);
    if (id === undefined) {
      id = this.nextId++;
      this.elIds.set(el, id);
    }
    return id;
  }

  /** Custom-property map for an element: every ancestor's matched
   *  rules + inline styles, root first so nearer ancestors win. */
  varMap(el: El, vw: number): Map<string, string> {
    const key = `${this.idOf(el)}|${vw}`;
    const cached = this.varMapCache.get(key);
    if (cached) return cached;
    const chain: El[] = [];
    let node: El | null = el;
    while (node && node.tag !== "#root") {
      chain.unshift(node);
      node = node.parent;
    }
    const map = new Map<string, string>();
    for (const ancestor of chain) {
      // Rule-declared custom properties, cascaded among themselves.
      const winners = new Map<
        string,
        { group: number; spec: [number, number, number]; order: number; value: string }
      >();
      for (const rule of this.customPropRules) {
        if (rule.media && !mediaQueryMatches(rule.media, vw)) continue;
        let bestSpec: [number, number, number] | null = null;
        for (const sel of rule.selectors) {
          if (matchesSelector(ancestor, sel)) {
            if (!bestSpec || compareSpec(sel.specificity, bestSpec) > 0) {
              bestSpec = sel.specificity;
            }
          }
        }
        if (!bestSpec) continue;
        for (const decl of rule.decls) {
          if (!decl.prop.startsWith("--")) continue;
          const group = decl.important ? 2 : 0;
          const cur = winners.get(decl.prop);
          if (
            !cur ||
            group > cur.group ||
            (group === cur.group &&
              (compareSpec(bestSpec, cur.spec) > 0 ||
                (compareSpec(bestSpec, cur.spec) === 0 && rule.order >= cur.order)))
          ) {
            winners.set(decl.prop, {
              group,
              spec: bestSpec,
              order: rule.order,
              value: decl.value,
            });
          }
        }
      }
      for (const [prop, w] of winners) map.set(prop, w.value);
      // Inline custom properties beat author-normal ones.
      const style = ancestor.attrs.get("style") ?? "";
      if (style.includes("--")) {
        for (const decl of parseDecls(style)) {
          if (decl.prop.startsWith("--")) map.set(decl.prop, decl.value);
        }
      }
    }
    this.varMapCache.set(key, map);
    return map;
  }

  /** Substitute var(--x[, fallback]) recursively. */
  resolveVars(
    expr: string,
    el: El,
    vw: number,
  ): { text: string; resolvedVars: string[]; unresolved: boolean } {
    const vars = this.varMap(el, vw);
    const resolvedVars: string[] = [];
    let unresolved = false;
    const substitute = (input: string, depth: number, seen: Set<string>): string => {
      let out = "";
      let i = 0;
      while (i < input.length) {
        const at = input.toLowerCase().indexOf("var(", i);
        if (at < 0) {
          out += input.slice(i);
          break;
        }
        out += input.slice(i, at);
        // Balanced-paren scan for this var( … ).
        let depthP = 0;
        let j = at + 3;
        while (j < input.length) {
          const cj = input[j] ?? "";
          if (cj === "(") depthP++;
          if (cj === ")") {
            depthP--;
            if (depthP === 0) break;
          }
          j++;
        }
        if (j >= input.length) {
          unresolved = true;
          out += input.slice(at);
          break;
        }
        const inner = input.slice(at + 4, j);
        const commaAt = (() => {
          let d = 0;
          for (let k = 0; k < inner.length; k++) {
            const ck = inner[k] ?? "";
            if (ck === "(") d++;
            if (ck === ")") d--;
            if (ck === "," && d === 0) return k;
          }
          return -1;
        })();
        const name = (commaAt < 0 ? inner : inner.slice(0, commaAt)).trim();
        const fallback = commaAt < 0 ? null : inner.slice(commaAt + 1).trim();
        const raw = vars.get(name);
        if (raw !== undefined && !seen.has(name) && depth < 8) {
          if (!resolvedVars.includes(name)) resolvedVars.push(name);
          const nextSeen = new Set(seen);
          nextSeen.add(name);
          out += substitute(raw, depth + 1, nextSeen);
        } else if (fallback !== null) {
          out += substitute(fallback, depth + 1, seen);
        } else {
          unresolved = true;
        }
        i = j + 1;
      }
      return out;
    };
    const text = substitute(expr, 0, new Set());
    return { text: text.trim(), resolvedVars, unresolved };
  }

  /** The winning declaration for (element, property), var-resolved. */
  declared(el: El, prop: string, vw: number): DeclaredHit | null {
    const key = `${this.idOf(el)}|${prop}|${vw}`;
    if (this.declaredCache.has(key)) return this.declaredCache.get(key) ?? null;
    let best: {
      group: number;
      spec: [number, number, number];
      order: number;
      value: string;
      source: HeadingValueSource;
      selector?: string;
    } | null = null;
    for (const rule of this.rulesByProp.get(prop) ?? []) {
      if (rule.media && !mediaQueryMatches(rule.media, vw)) continue;
      let bestSel: ParsedSelector | null = null;
      for (const sel of rule.selectors) {
        if (matchesSelector(el, sel)) {
          if (!bestSel || compareSpec(sel.specificity, bestSel.specificity) > 0) {
            bestSel = sel;
          }
        }
      }
      if (!bestSel) continue;
      for (const decl of rule.decls) {
        if (decl.prop !== prop) continue;
        const group = decl.important ? 2 : 0;
        if (
          !best ||
          group > best.group ||
          (group === best.group &&
            (compareSpec(bestSel.specificity, best.spec) > 0 ||
              (compareSpec(bestSel.specificity, best.spec) === 0 &&
                rule.order >= best.order)))
        ) {
          best = {
            group,
            spec: bestSel.specificity,
            order: rule.order,
            value: decl.value,
            source: rule.origin,
            selector: bestSel.text,
          };
        }
      }
    }
    const style = el.attrs.get("style") ?? "";
    if (style) {
      for (const decl of parseDecls(style)) {
        if (decl.prop !== prop) continue;
        const group = decl.important ? 3 : 1;
        if (!best || group >= best.group) {
          best = {
            group,
            spec: [0, 0, 0],
            order: Number.MAX_SAFE_INTEGER,
            value: decl.value,
            source: "inline_style",
            selector: undefined,
          };
        }
      }
    }
    let hit: DeclaredHit | null = null;
    if (best) {
      const resolved = this.resolveVars(best.value, el, vw);
      hit = {
        value: resolved.text,
        source: best.source,
        matchedSelector: best.selector,
        rawExpr: best.value,
        resolvedVars: resolved.resolvedVars,
        unresolvedVar: resolved.unresolved,
      };
    }
    this.declaredCache.set(key, hit);
    return hit;
  }

  /** Declared value on the element or its nearest ancestor that
   *  declares the property (inheritance of the computed value). */
  inheritedDeclared(
    el: El,
    prop: string,
    vw: number,
  ): { hit: DeclaredHit; fromEl: El } | null {
    let node: El | null = el;
    let first = true;
    while (node && node.tag !== "#root") {
      const hit = this.declared(node, prop, vw);
      if (hit) {
        if (first) return { hit, fromEl: node };
        return {
          hit: { ...hit, source: "inherited_ancestor" },
          fromEl: node,
        };
      }
      first = false;
      node = node.parent;
    }
    return null;
  }

  /** Root (html) font-size in px at this viewport — the rem base.
   *  Parsed FIRST (themes that set 62.5% make 1rem = 10px); 16px
   *  only when no html rule exists. */
  rootFontSizePx(vw: number): number {
    const cached = this.rootPxCache.get(vw);
    if (cached !== undefined) return cached;
    let px = 16;
    const htmlEl = this.env.htmlEl;
    if (htmlEl) {
      const hit = this.declared(htmlEl, "font-size", vw);
      if (hit && !hit.unresolvedVar) {
        const v = evalLengthExpr(hit.value, {
          rootPx: 16,
          emBasePx: 16,
          percentBasePx: 16,
          viewportW: vw,
          viewportH: vw >= 750 ? 900 : 700,
        });
        if (v !== null && v >= 4 && v <= 40) px = Math.round(v * 100) / 100;
      }
    }
    this.rootPxCache.set(vw, px);
    return px;
  }

  /** Computed font-size (px) of any element at a viewport. */
  fontSizePx(el: El, vw: number): number {
    const key = `${this.idOf(el)}|${vw}`;
    const cached = this.fontSizeCache.get(key);
    if (cached !== undefined) return cached;
    const rootPx = this.rootFontSizePx(vw);
    const parent = el.parent && el.parent.tag !== "#root" ? el.parent : null;
    const parentPx = parent ? this.fontSizePx(parent, vw) : rootPx;
    let px = parentPx;
    const hit = this.declared(el, "font-size", vw);
    if (hit && !hit.unresolvedVar) {
      const v = evalLengthExpr(hit.value, {
        rootPx: el.tag === "html" ? 16 : rootPx,
        emBasePx: parentPx,
        percentBasePx: parentPx,
        viewportW: vw,
        viewportH: vw >= 750 ? 900 : 700,
      });
      if (v !== null && v > 0) px = v;
    } else if (!hit && (el.tag === "h1" || el.tag === "h2" || el.tag === "h3")) {
      // UA defaults when the page declares nothing at all.
      px = parentPx * (el.tag === "h1" ? 2 : el.tag === "h2" ? 1.5 : 1.17);
    }
    const rounded = Math.round(px * 100) / 100;
    this.fontSizeCache.set(key, rounded);
    return rounded;
  }
}

// ---------------------------------------------------------------------
// Extraction: per-heading records + exact highlight spans.
// ---------------------------------------------------------------------

const DESKTOP_W = 1280;
const MOBILE_W = 390;

function firstGradientStop(expr: string): string {
  const hex = /#[0-9a-f]{3,8}\b/i.exec(expr);
  if (hex) {
    const parsed = parseColor(hex[0]);
    if (parsed) return parsed;
  }
  const fn = /rgba?\([^)]*\)/i.exec(expr);
  if (fn) {
    const parsed = parseColor(fn[0]);
    if (parsed) return parsed;
  }
  for (const word of expr.toLowerCase().split(/[^a-z]+/)) {
    if (word && NAMED_COLORS[word]) return NAMED_COLORS[word] ?? "";
  }
  return "";
}

function parseWeight(raw: string, parentWeight: number): number {
  const s = raw.trim().toLowerCase();
  if (/^\d+$/.test(s)) return Number(s);
  if (s === "normal") return 400;
  if (s === "bold") return 700;
  if (s === "bolder") return parentWeight < 400 ? 400 : parentWeight < 600 ? 700 : 900;
  if (s === "lighter") return parentWeight > 500 ? 400 : parentWeight > 100 ? 100 : 100;
  return 0;
}

interface RunGroup {
  parentEl: El;
  chain: El[]; // elements from the heading's child down to parentEl
  start: number;
  end: number;
  text: string;
}

export function extractHeadingRecords(
  html: string,
  opts: HeadingExtractOptions = {},
): Map<number, HeadingRecord> {
  const out = new Map<number, HeadingRecord>();
  if (!html) return out;
  const tree = parseHtml(html);
  const all = [...walkElements(tree)];
  const htmlEl = all.find((e) => e.tag === "html") ?? null;

  // CSS sources in document order: <style> blocks (head vs section)
  // interleaved with fetched external stylesheets.
  const rules: CssRule[] = [];
  const orderRef = { n: 0 };
  let missingStylesheets = 0;
  const fetched = [...(opts.stylesheets ?? [])];
  const fetchedByUrl = new Map(fetched.map((s) => [s.url, s.css]));
  const usedSheets = new Set<string>();
  const resolveSheet = (href: string): string | null => {
    let abs = href;
    try {
      abs = new URL(href, opts.baseUrl ?? "https://example.invalid/").toString();
    } catch {
      // keep raw href
    }
    const direct = fetchedByUrl.get(abs) ?? fetchedByUrl.get(href);
    if (direct !== undefined) {
      usedSheets.add(abs);
      return direct;
    }
    const next = fetched.find((s) => !usedSheets.has(s.url));
    if (next) {
      usedSheets.add(next.url);
      return next.css;
    }
    return null;
  };
  for (const el of all) {
    if (el.tag === "style") {
      const cssText = el.children
        .map((c) => ("text" in c ? c.text : ""))
        .join("");
      const inHead = ancestorsOf(el).some((a) => a.tag === "head");
      parseCssInto(
        cssText,
        inHead ? "head_style" : "section_style",
        rules,
        orderRef,
        null,
      );
    } else if (el.tag === "link") {
      const rel = (el.attrs.get("rel") ?? "").toLowerCase();
      if (!rel.includes("stylesheet")) continue;
      const media = (el.attrs.get("media") ?? "").toLowerCase();
      if (/print|nope/.test(media)) continue;
      const href = el.attrs.get("href") ?? "";
      if (!href) continue;
      const css = resolveSheet(href);
      if (css === null) missingStylesheets++;
      else parseCssInto(css, "stylesheet_css", rules, orderRef, null);
    }
  }

  const resolver = new Resolver({
    rules,
    rootEl: tree,
    htmlEl,
    missingStylesheets,
    accentFallback: opts.accentFallback ?? "",
  });
  const cssAvailable = opts.stylesheets !== undefined;

  // Font-weight follows the real cascade: a declaration ON the
  // element wins; the UA default for the element (h1–h6 and
  // strong/b are bold) beats an inherited ancestor value;
  // inheritance applies only past elements with neither.
  const weightOf = (
    el: El,
    vw: number,
  ): { value: number; hit: DeclaredHit | null; source: HeadingValueSource } => {
    const hit = resolver.declared(el, "font-weight", vw);
    const parent =
      el.parent && el.parent.tag !== "#root" ? el.parent : null;
    if (hit) {
      const raw = hit.value.trim().toLowerCase();
      if (raw === "inherit") {
        const p = parent
          ? weightOf(parent, vw)
          : { value: 400, hit: null, source: "html_root_default" as HeadingValueSource };
        return { value: p.value, hit, source: "inherited_ancestor" };
      }
      const parentW = parent ? weightOf(parent, vw).value : 400;
      return {
        value: parseWeight(raw, parentW || 400),
        hit,
        source: hit.source,
      };
    }
    if (/^h[1-6]$/.test(el.tag)) {
      return { value: 700, hit: null, source: "html_root_default" };
    }
    if (el.tag === "strong" || el.tag === "b") {
      const parentW = parent ? weightOf(parent, vw).value : 400;
      return {
        value: parseWeight("bolder", parentW || 400),
        hit: null,
        source: "html_root_default",
      };
    }
    if (parent) {
      const p = weightOf(parent, vw);
      return { value: p.value, hit: null, source: "inherited_ancestor" };
    }
    return { value: 400, hit: null, source: "html_root_default" };
  };

  const headings = all.filter(
    (e) =>
      (e.tag === "h1" || e.tag === "h2") &&
      !ancestorsOf(e).some((a) => ["svg", "script", "style", "template"].includes(a.tag)),
  );

  for (const heading of headings) {
    const notes: string[] = [];
    const rootPx = resolver.rootFontSizePx(DESKTOP_W);

    // --- Base typography, per viewport. ---
    const sizeFor = (vw: number): HeadingResolvedValue<number> => {
      const hit = resolver.declared(heading, "font-size", vw);
      const px = resolver.fontSizePx(heading, vw);
      if (hit && !hit.unresolvedVar) {
        return {
          value: px,
          source: hit.source,
          confidence: hit.source === "inherited_ancestor" ? "medium" : "high",
          matchedSelector: hit.matchedSelector,
          rawExpr: hit.rawExpr,
          resolvedVars: hit.resolvedVars,
        };
      }
      if (hit?.unresolvedVar) {
        return {
          value: px,
          source: "unresolved",
          confidence: "low",
          matchedSelector: hit.matchedSelector,
          rawExpr: hit.rawExpr,
          resolvedVars: hit.resolvedVars,
        };
      }
      return {
        value: px,
        source: "html_root_default",
        confidence: missingStylesheets > 0 ? "low" : "medium",
        rawExpr: undefined,
        resolvedVars: [],
      };
    };
    const fontSizeDesktop = sizeFor(DESKTOP_W);
    const fontSizeMobile = sizeFor(MOBILE_W);
    // Fluid raw expression: the desktop winner's var-resolved form
    // when it is self-contained fluid (clamp / viewport units).
    let fontSizeRaw = "";
    {
      const hit = resolver.declared(heading, "font-size", DESKTOP_W);
      if (hit && !hit.unresolvedVar && /(clamp\(|vmin|vmax|vw|vh)/i.test(hit.value)) {
        fontSizeRaw = hit.value.slice(0, 300);
      }
    }

    const weightRes = weightOf(heading, DESKTOP_W);
    const fontWeight: HeadingResolvedValue<number> = {
      value: weightRes.value,
      source: weightRes.source,
      confidence: weightRes.hit?.unresolvedVar
        ? "low"
        : weightRes.source === "inherited_ancestor" ||
            weightRes.source === "html_root_default"
          ? "medium"
          : "high",
      matchedSelector: weightRes.hit?.matchedSelector,
      rawExpr: weightRes.hit?.rawExpr,
      resolvedVars: weightRes.hit?.resolvedVars ?? [],
    };

    const lhHit = resolver.inheritedDeclared(heading, "line-height", DESKTOP_W);
    let lineHeight: HeadingResolvedValue<number> = {
      value: 0,
      source: "html_root_default",
      confidence: "medium",
      resolvedVars: [],
    };
    if (lhHit) {
      const raw = lhHit.hit.value.trim().toLowerCase();
      let ratio = 0;
      if (/^\d+(?:\.\d+)?$/.test(raw)) ratio = Number(raw);
      else if (raw.endsWith("%")) ratio = (parseFloat(raw) || 0) / 100;
      else if (raw !== "normal") {
        // A unitless calc() (Dawn's `calc(1 + 0.3 / var(--scale))`)
        // IS the ratio; a length value converts through the size.
        const unitless = !/(px|rem|em|%|vw|vh|vmin|vmax|pt|cm|mm|in)\b/.test(raw);
        const px = evalLengthExpr(raw, {
          rootPx,
          emBasePx: fontSizeDesktop.value,
          percentBasePx: fontSizeDesktop.value,
          viewportW: DESKTOP_W,
          viewportH: 900,
        });
        if (px !== null) {
          ratio = unitless
            ? px
            : fontSizeDesktop.value > 0
              ? Math.round((px / fontSizeDesktop.value) * 1000) / 1000
              : 0;
        }
      }
      lineHeight = {
        value: Math.round(ratio * 1000) / 1000,
        source: lhHit.hit.source,
        confidence: lhHit.hit.unresolvedVar
          ? "low"
          : lhHit.hit.source === "inherited_ancestor"
            ? "medium"
            : "high",
        matchedSelector: lhHit.hit.matchedSelector,
        rawExpr: lhHit.hit.rawExpr,
        resolvedVars: lhHit.hit.resolvedVars,
      };
    }

    const colorHit = resolver.inheritedDeclared(heading, "color", DESKTOP_W);
    let color: HeadingResolvedValue<string>;
    if (colorHit) {
      const parsed = parseColor(colorHit.hit.value);
      color = parsed
        ? {
            value: parsed,
            source: colorHit.hit.source,
            confidence:
              colorHit.hit.unresolvedVar
                ? "low"
                : colorHit.hit.source === "inherited_ancestor"
                  ? "medium"
                  : "high",
            matchedSelector: colorHit.hit.matchedSelector,
            rawExpr: colorHit.hit.rawExpr,
            resolvedVars: colorHit.hit.resolvedVars,
          }
        : {
            value: "",
            source: "unresolved",
            confidence: "low",
            matchedSelector: colorHit.hit.matchedSelector,
            rawExpr: colorHit.hit.rawExpr,
            resolvedVars: colorHit.hit.resolvedVars,
          };
    } else {
      color = {
        value: "#000000",
        source: "html_root_default",
        confidence: "medium",
        resolvedVars: [],
      };
    }

    const alignHit = resolver.inheritedDeclared(heading, "text-align", DESKTOP_W);
    const alignRaw = (alignHit?.hit.value ?? "").trim().toLowerCase();
    const textAlign: HeadingResolvedValue<string> = alignHit
      ? {
          value:
            alignRaw === "start"
              ? "left"
              : alignRaw === "end"
                ? "right"
                : alignRaw,
          source: alignHit.hit.source,
          confidence: alignHit.hit.source === "inherited_ancestor" ? "medium" : "high",
          matchedSelector: alignHit.hit.matchedSelector,
          rawExpr: alignHit.hit.rawExpr,
          resolvedVars: alignHit.hit.resolvedVars,
        }
      : { value: "left", source: "html_root_default", confidence: "medium", resolvedVars: [] };

    const lsHit = resolver.inheritedDeclared(heading, "letter-spacing", DESKTOP_W);
    let letterSpacing: HeadingResolvedValue<string> = {
      value: "",
      source: "html_root_default",
      confidence: "medium",
      resolvedVars: [],
    };
    if (lsHit) {
      const raw = lsHit.hit.value.trim().toLowerCase();
      let value = "";
      if (raw && raw !== "normal") {
        const px = evalLengthExpr(raw, {
          rootPx,
          emBasePx: fontSizeDesktop.value,
          percentBasePx: fontSizeDesktop.value,
          viewportW: DESKTOP_W,
          viewportH: 900,
        });
        if (px !== null) value = `${Math.round(px * 100) / 100}px`;
      }
      letterSpacing = {
        value,
        source: lsHit.hit.source,
        confidence: lsHit.hit.unresolvedVar
          ? "low"
          : lsHit.hit.source === "inherited_ancestor"
            ? "medium"
            : "high",
        matchedSelector: lsHit.hit.matchedSelector,
        rawExpr: lsHit.hit.rawExpr,
        resolvedVars: lsHit.hit.resolvedVars,
      };
    }

    const ttHit = resolver.inheritedDeclared(heading, "text-transform", DESKTOP_W);
    const textTransform: HeadingResolvedValue<string> = ttHit
      ? {
          value: ttHit.hit.value.trim().toLowerCase(),
          source: ttHit.hit.source,
          confidence: ttHit.hit.source === "inherited_ancestor" ? "medium" : "high",
          matchedSelector: ttHit.hit.matchedSelector,
          rawExpr: ttHit.hit.rawExpr,
          resolvedVars: ttHit.hit.resolvedVars,
        }
      : { value: "none", source: "html_root_default", confidence: "medium", resolvedVars: [] };

    const ffHit = resolver.inheritedDeclared(heading, "font-family", DESKTOP_W);
    const fontFamily: HeadingResolvedValue<string> = ffHit
      ? {
          value: (splitTopLevel(ffHit.hit.value, ",")[0] ?? "")
            .trim()
            .replace(/^["']|["']$/g, ""),
          source: ffHit.hit.source,
          confidence: ffHit.hit.source === "inherited_ancestor" ? "medium" : "high",
          matchedSelector: ffHit.hit.matchedSelector,
          rawExpr: ffHit.hit.rawExpr,
          resolvedVars: ffHit.hit.resolvedVars,
        }
      : { value: "", source: "html_root_default", confidence: "medium", resolvedVars: [] };

    // --- Normalized text + run groups (pre-order walk). ---
    const groups: RunGroup[] = [];
    let normalized = "";
    const appendText = (raw: string): { start: number; end: number } => {
      let start = -1;
      let end = -1;
      for (const ch of raw) {
        if (/\s/.test(ch)) {
          // A whitespace run collapses to one separator space in the
          // normalized text. The space is part of THIS group only
          // when it sits between two of the group's own characters
          // (the [start, end) window grows past it when the next
          // character lands); a leading space is a boundary between
          // groups and belongs to neither.
          if (
            normalized.length > 0 &&
            !normalized.endsWith(" ") &&
            !normalized.endsWith("\n")
          ) {
            normalized += " ";
          }
        } else {
          if (start < 0) start = normalized.length;
          normalized += ch;
          end = normalized.length;
        }
      }
      return { start, end };
    };
    const appendBreak = () => {
      if (normalized.endsWith(" ")) normalized = normalized.slice(0, -1);
      if (normalized.length > 0 && !normalized.endsWith("\n")) {
        normalized += "\n";
      }
    };
    const walkRuns = (el: El, chain: El[]) => {
      for (const child of el.children) {
        if ("text" in child) {
          const { start, end } = appendText(child.text);
          if (start < 0) continue;
          const last = groups[groups.length - 1];
          if (last && last.parentEl === el) {
            last.end = end;
            last.text = normalized.slice(last.start, end);
          } else {
            groups.push({
              parentEl: el,
              chain: [...chain, el],
              start,
              end,
              text: normalized.slice(start, end),
            });
          }
        } else if (child.tag === "br") {
          appendBreak();
        } else if (["svg", "script", "style"].includes(child.tag)) {
          continue;
        } else {
          walkRuns(child, [...chain, el]);
        }
      }
    };
    walkRuns(heading, []);
    const text = normalized.replace(/[ \n]+$/g, "");
    for (const g of groups) {
      if (g.end > text.length) {
        g.end = text.length;
        g.text = text.slice(g.start, g.end);
      }
    }

    // --- Highlight spans (emission: a run that VISIBLY differs). ---
    const baseColorHex = color.value;
    const headingBg = (() => {
      const hit = resolver.declared(heading, "background-color", DESKTOP_W);
      return hit ? parseColor(hit.value) : "";
    })();
    const headingClasses = classList(heading);
    const hasHighlightConstruct = headingClasses.some((c) =>
      /title-with-highlight/i.test(c),
    );
    const headingVars = resolver.varMap(heading, DESKTOP_W);
    const constructColor = ((): string => {
      if (!hasHighlightConstruct) return "";
      for (const name of ["--highlight-color", "--hightlight-color"]) {
        const raw = headingVars.get(name);
        if (!raw) continue;
        const resolved = resolver.resolveVars(raw, heading, DESKTOP_W);
        const parsed = parseColor(resolved.text);
        if (parsed) return parsed;
      }
      return "";
    })();

    const spans: HeadingSpan[] = [];
    for (const g of groups) {
      if (g.start < 0 || g.end <= g.start) continue;
      const el = g.parentEl;
      if (el === heading) continue; // base text run
      const runColorHit = resolver.inheritedDeclared(el, "color", DESKTOP_W);
      const runColor = runColorHit ? parseColor(runColorHit.hit.value) : "";
      // Background / gradient on the run's own chain (heading excluded).
      let ownBg = "";
      let gradient = "";
      let bgClipText = false;
      for (const chainEl of g.chain.slice(1)) {
        const bgc = resolver.declared(chainEl, "background-color", DESKTOP_W);
        if (bgc) {
          const parsed = parseColor(bgc.value);
          if (parsed) ownBg = parsed;
        }
        for (const prop of ["background", "background-image"]) {
          const bg = resolver.declared(chainEl, prop, DESKTOP_W);
          if (bg && /gradient\(/i.test(bg.value)) gradient = bg.value;
        }
        for (const prop of ["background-clip", "-webkit-background-clip"]) {
          const clip = resolver.declared(chainEl, prop, DESKTOP_W);
          if (clip && clip.value.trim().toLowerCase() === "text") {
            bgClipText = true;
          }
        }
      }
      const runWeight = weightOf(el, DESKTOP_W).value;
      const styleHit = resolver.inheritedDeclared(el, "font-style", DESKTOP_W);
      const runItalic = /italic|oblique/i.test(styleHit?.hit.value ?? "");
      const baseItalic = /italic|oblique/i.test(
        resolver.inheritedDeclared(heading, "font-style", DESKTOP_W)?.hit.value ?? "",
      );

      let emit: HeadingSpan | null = null;
      const mkSpan = (
        spanColor: string,
        spanGradient: string,
        accentFallback: boolean,
      ): HeadingSpan => ({
        text: g.text,
        start: g.start,
        end: g.end,
        occurrence: 0,
        color: spanColor,
        gradient: spanGradient,
        weight: runWeight > 0 && runWeight !== fontWeight.value ? runWeight : 0,
        italic: runItalic && !baseItalic,
        background: ownBg && ownBg !== headingBg ? ownBg : "",
        accentFallback,
      });
      if (bgClipText && gradient) {
        emit = mkSpan(firstGradientStop(gradient), gradient.slice(0, 300), false);
      } else if (
        runColor &&
        baseColorHex &&
        deltaE00(runColor, baseColorHex) > 5
      ) {
        emit = mkSpan(runColor, "", false);
      } else if (ownBg && ownBg !== headingBg) {
        emit = mkSpan(runColor, "", false);
      }
      if (!emit) {
        // Construct fallback: the heading declares its highlight
        // colour as an inline custom property and the run is a
        // strong/em/b inside it (Dawn's title-with-highlight) —
        // used only when no stylesheet rule resolved the run.
        const isEmphasis = g.chain
          .slice(1)
          .some((c) => ["strong", "em", "b"].includes(c.tag));
        if (constructColor && isEmphasis && baseColorHex &&
            deltaE00(constructColor, baseColorHex) > 5) {
          emit = mkSpan(constructColor, "", false);
          if (!notes.includes("construct_fallback")) {
            notes.push("construct_fallback");
          }
        } else if (
          isEmphasis &&
          (hasHighlightConstruct ||
            g.chain.slice(1).some((c) =>
              classList(c).some((cls) => /highlight|accent/i.test(cls)),
            )) &&
          opts.accentFallback &&
          parseColor(opts.accentFallback)
        ) {
          // Last resort ONLY, and flagged on the span.
          emit = mkSpan(parseColor(opts.accentFallback), "", true);
        }
      }
      if (emit) spans.push(emit);
    }
    // Merge adjacent spans with identical paint (whitespace-only
    // gap), then enforce the invariants: sorted, non-overlapping,
    // slice(start, end) === text, occurrence indices assigned.
    spans.sort((x, y) => x.start - y.start);
    const merged: HeadingSpan[] = [];
    for (const span of spans) {
      const prev = merged[merged.length - 1];
      if (
        prev &&
        span.start >= prev.end &&
        text.slice(prev.end, span.start).trim() === "" &&
        prev.color === span.color &&
        prev.gradient === span.gradient &&
        prev.weight === span.weight &&
        prev.italic === span.italic &&
        prev.background === span.background &&
        prev.accentFallback === span.accentFallback
      ) {
        prev.end = span.end;
        prev.text = text.slice(prev.start, prev.end);
      } else if (!prev || span.start >= prev.end) {
        merged.push({ ...span });
      }
    }
    const seenTexts = new Map<string, number>();
    for (const span of merged) {
      span.text = text.slice(span.start, span.end);
      const occ = seenTexts.get(span.text) ?? 0;
      span.occurrence = occ;
      seenTexts.set(span.text, occ + 1);
    }

    const requiredLow = [fontSizeDesktop, fontSizeMobile, fontWeight, color].some(
      (v) => v.confidence === "low" || v.source === "unresolved",
    );
    if (missingStylesheets > 0 && fontSizeDesktop.source === "html_root_default") {
      notes.push("stylesheet_missing");
    }
    if (merged.some((s) => s.accentFallback)) notes.push("accent_fallback");
    const needsReview = requiredLow || merged.some((s) => s.accentFallback);

    out.set(heading.offset, {
      text,
      tag: heading.tag,
      offset: heading.offset,
      fontFamily,
      fontSizeDesktop,
      fontSizeMobile,
      fontSizeRaw,
      fontWeight,
      lineHeight,
      color,
      textAlign,
      letterSpacing,
      textTransform,
      spans: merged.slice(0, 12),
      needsReview,
      trace: { rootFontSizePx: rootPx, cssAvailable, notes },
    });
  }
  return out;
}
