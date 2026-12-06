// Universal Bundle Cloning — scraper (see
// .agents/skills/bundle-cloning/SKILL.md for the full spec).
//
// The analyzer runs server-side and cannot execute the source page's
// JavaScript, so "wait for hydration + traverse shadowRoot +
// getComputedStyle" is implemented here as the closest honest
// equivalent over the fetched HTML: bundle widgets that render
// server-side or embed their state in markup (the quantity-breaks
// construct, Kaching/Pumper-style bundle apps, generic radio-card
// groups) are read directly from that markup, including the CSS
// custom properties / theme variables the widget's real design
// tokens live in. A widget that leaves NO trace in the HTML yields
// null — the analyzer then reports the bundle as unconfirmed rather
// than silently dropping it (the gate inventories the buy-box bundle
// element independently; see inventoryBuyBox in server actions).
//
// Pure string functions only: this file is imported by the server
// bundle as well as the client, so no DOM APIs may be used.

import {
  DEFAULT_BUNDLE_TOKENS,
  normalizeBundleTypography,
  type BundleData,
  type BundleTierData,
  type BundleTokens,
} from "./schema";

// ---------------------------------------------------------------------
// Small HTML helpers

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n: string) =>
      String.fromCodePoint(Number.parseInt(n, 10) || 32),
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) =>
      String.fromCodePoint(Number.parseInt(n, 16) || 32),
    );
}

/** Visible text of an HTML fragment: tags stripped, entities
 *  decoded, whitespace collapsed. */
export function bundleTextOf(fragment: string): string {
  return decodeEntities(fragment.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function attrOf(tag: string, name: string): string {
  const m = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i",
  ).exec(tag);
  return decodeEntities(m?.[1] ?? m?.[2] ?? m?.[3] ?? "");
}

function classOf(tag: string): string {
  return attrOf(tag, "class");
}

/** The element starting at `start` (index of its "<"): returns its
 *  inner HTML and the index just past its closing tag, counting
 *  nested elements of the same tag name. */
function extractElement(
  html: string,
  start: number,
): { inner: string; end: number } | null {
  const open = /^<([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/.exec(html.slice(start));
  if (!open) return null;
  const tag = (open[1] ?? "").toLowerCase();
  if (!tag) return null;
  const innerStart = start + open[0].length;
  if (/\/>$/.test(open[0])) return { inner: "", end: innerStart };
  const tokenRe = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
  tokenRe.lastIndex = innerStart;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html)) !== null) {
    if (m[1] === "/") {
      depth -= 1;
      if (depth === 0) {
        return { inner: html.slice(innerStart, m.index), end: m.index + m[0].length };
      }
    } else if (!/\/>$/.test(m[0])) {
      depth += 1;
    }
  }
  return null;
}

interface FoundElement {
  tag: string;
  openTag: string;
  inner: string;
  start: number;
  end: number;
}

function classTokens(tag: string): string[] {
  return classOf(tag).split(/\s+/).filter(Boolean);
}

/** Every element matching a class predicate. The scan advances
 *  past each OPENING tag only — never past the whole element — so
 *  an ancestor whose class merely resembles the needle (the
 *  quantity-breaks CONTAINER vs the quantity-break tier cards)
 *  cannot swallow the descendants the caller is looking for. */
function scanByClass(
  html: string,
  pred: (tokens: string[], rawClass: string) => boolean,
): FoundElement[] {
  const out: FoundElement[] = [];
  const re = /<([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const raw = classOf(m[0]);
    if (!raw || !pred(classTokens(m[0]), raw)) continue;
    const el = extractElement(html, m.index);
    if (!el) continue;
    out.push({
      tag: (m[1] ?? "").toLowerCase(),
      openTag: m[0],
      inner: el.inner,
      start: m.index,
      end: el.end,
    });
  }
  return out;
}

/** Elements carrying the exact class TOKEN (BEM-safe: the token
 *  "quantity-break" matches the tier card, never
 *  "quantity-break__content" or "quantity-breaks-container"). */
function elementsByClassToken(html: string, token: string): FoundElement[] {
  return scanByClass(html, (tokens) => tokens.includes(token));
}

function firstByClassToken(html: string, token: string): FoundElement | null {
  return elementsByClassToken(html, token)[0] ?? null;
}

/** Elements whose class attribute contains a substring (loose
 *  matching for one-off hooks like a gift bar). */
function elementsByClassSubstring(
  html: string,
  needle: string,
): FoundElement[] {
  return scanByClass(html, (_tokens, raw) => raw.includes(needle));
}

// ---------------------------------------------------------------------
// Money + CSS token reading

// Locale-aware money tokenizer (2026-11-28). Amounts may carry
// their currency as a prefix symbol ("$29.99"), a suffix symbol
// ("526.000₫" — the Vietnamese/European storefront form the old
// prefix-only regex could not see at all), or a suffix ISO code
// ("526000 VND"). Grouping separators follow the page's locale:
// "1,265.00" (comma thousands, dot decimal), "1.265.000₫" (dot
// thousands, no decimals), "1 265,00 €" (space thousands, comma
// decimal). Disambiguation is structural, never locale-named:
// both separator kinds → the rightmost is the decimal separator;
// one kind repeated → thousands; a single separator followed by
// exactly 3 digits → thousands (no consumer price format prints
// 3 decimal places); 1–2 trailing digits → decimal fraction.
const MONEY_SYMBOL_SRC = "[$€£¥₫₩₹₽]";
const MONEY_CODE_SRC =
  "(?:USD|EUR|GBP|VND|AUD|CAD|JPY|KRW|CHF|SGD|HKD|NZD|THB|INR|PLN|SEK|NOK|DKK)";
const MONEY_NUM_SRC = "[\\d][\\d.,\\s]*\\d|\\d";
const MONEY_RE = new RegExp(
  `${MONEY_SYMBOL_SRC}\\s*(${MONEY_NUM_SRC})|(${MONEY_NUM_SRC})\\s*(?:${MONEY_SYMBOL_SRC}|${MONEY_CODE_SRC}\\b)`,
);
const MONEY_RE_G = new RegExp(MONEY_RE.source, "g");

/** Canonical numeric string for one grouped amount token:
 *  "1.265.000" → "1265000", "1,265.00" → "1265.00",
 *  "526.000" → "526000", "17.60" → "17.60", "1 265,00" → "1265.00". */
export function canonicalMoneyNumber(token: string): string {
  const s = token.replace(/\s/g, "");
  if (!s) return "";
  const hasDot = s.includes(".");
  const hasComma = s.includes(",");
  if (hasDot && hasComma) {
    const decimalSep = s.lastIndexOf(".") > s.lastIndexOf(",") ? "." : ",";
    const thousandsSep = decimalSep === "." ? "," : ".";
    const joined = s.split(thousandsSep).join("");
    return decimalSep === "," ? joined.replace(",", ".") : joined;
  }
  if (!hasDot && !hasComma) return s;
  const sep = hasDot ? "." : ",";
  const parts = s.split(sep);
  if (parts.length > 2) return parts.join("");
  const tail = parts[1] ?? "";
  if (tail.length === 3) return parts.join("");
  if (tail.length === 1 || tail.length === 2) {
    return `${parts[0] ?? ""}.${tail}`;
  }
  return s;
}

/** First money amount in a text: its numeric string ("17.60") and
 *  the text that followed it ("each"). */
export function parseBundleMoney(
  text: string,
): { value: string; rest: string } | null {
  const m = MONEY_RE.exec(text);
  if (!m) return null;
  const value = canonicalMoneyNumber(m[1] ?? m[2] ?? "");
  if (!value) return null;
  return { value, rest: text.slice(m.index + m[0].length).trim() };
}

/** Every money amount in a text, in order, canonicalized. */
export function parseAllBundleMoney(
  text: string,
): { value: string; rest: string }[] {
  const out: { value: string; rest: string }[] = [];
  MONEY_RE_G.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MONEY_RE_G.exec(text)) !== null) {
    const value = canonicalMoneyNumber(m[1] ?? m[2] ?? "");
    if (value) out.push({ value, rest: "" });
    if (m[0].length === 0) MONEY_RE_G.lastIndex += 1;
  }
  return out;
}

function rgbToHex(r: number, g: number, b: number): string {
  const h = (n: number) =>
    Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0").toUpperCase();
  return `#${h(r)}${h(g)}${h(b)}`;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = Number.parseInt(m[1] ?? "", 16);
  if (!Number.isFinite(n)) return null;
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/** A CSS colour value ("255, 91, 0", "rgb(255,91,0)", "#A1B2C3") as
 *  a hex string; "" when unrecognized. */
function cssColorToHex(value: string): string {
  const v = value.trim();
  const hex = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(v);
  if (hex) {
    const h = hex[1] ?? "";
    return h.length === 3
      ? `#${h.split("").map((c) => c + c).join("")}`.toUpperCase()
      : `#${h}`.toUpperCase();
  }
  const rgb = /(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(v);
  if (rgb) {
    return rgbToHex(Number(rgb[1]), Number(rgb[2]), Number(rgb[3]));
  }
  return "";
}

/** The widget's real design tokens, read from the page's CSS custom
 *  properties and the widget element's own inline variables (the
 *  server-side equivalent of getComputedStyle for token purposes).
 *  Unreadable tokens stay "" so the renderer's defaults apply. */
export function bundleTokensFromHtml(
  html: string,
  widgetOpenTag: string,
): BundleTokens {
  const tokens: BundleTokens = { ...DEFAULT_BUNDLE_TOKENS, accent: "", selectedBg: "" };
  // Accent: the theme variable the widget is bound to (its classes
  // say "accent-color-accent-1"). Theme variable naming varies by
  // theme family — Dawn-style schemes define --color-base-accent-1
  // (RGB triplet) and --gradient-base-accent-1 (hex); others use
  // --color-accent-1 or a plain --accent. Try them in that order so
  // an unrelated section's --accent (e.g. a red sale accent) never
  // wins over the theme's own accent-1.
  for (const varName of [
    "--color-base-accent-1",
    "--color-accent-1",
    "--gradient-base-accent-1",
    "--accent-color",
    "--accent",
  ]) {
    const m = new RegExp(
      `${varName.replace(/-/g, "\\-")}\\s*:\\s*([^;]+);`,
    ).exec(html);
    if (m) {
      const hex = cssColorToHex(m[1] ?? "");
      if (hex) {
        tokens.accent = hex;
        break;
      }
    }
  }
  // Corner radius from the widget's own inline custom properties.
  // Shopify themes size rem at a 10px base (html font-size 62.5%),
  // so the widget's --border-radius: 1.0rem is 10px, not 16px.
  const style = attrOf(widgetOpenTag, "style");
  const radiusVar = /--border-radius\s*:\s*([\d.]+)\s*(rem|em|px)/.exec(style) ??
    /border-radius\s*:\s*([\d.]+)\s*(rem|em|px)/.exec(style);
  if (radiusVar) {
    const n = Number.parseFloat(radiusVar[1] ?? "");
    if (Number.isFinite(n) && n > 0) {
      tokens.radiusPx = Math.round(
        radiusVar[2] === "px" ? n : n * 10,
      );
    }
  }
  // Selected-card background: a soft tint of the accent, the way the
  // source widgets paint it (their stylesheets are external files
  // the fetch cannot always see; the tint is computed from the
  // accent token itself rather than guessed as a fixed colour).
  const rgb = tokens.accent ? hexToRgb(tokens.accent) : null;
  if (rgb) tokens.selectedBg = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.07)`;
  return tokens;
}

// ---------------------------------------------------------------------
// Tier 2 fallback: sanitize + scope

/** Sanitize a captured widget fragment for the Tier 2 fallback.
 *  This is the CAPTURE-TIME layer only: it strips scripts, iframes,
 *  forms, foreign (SVG/MathML) elements and event handlers, drops
 *  ids (they would collide on the host page), neutralizes every
 *  URL whose scheme is not http(s)/relative/blob/data-image (so
 *  javascript:, vbscript: and data:text/html die here), and
 *  re-scopes any <style> content under .csp-bundle-scope. The
 *  fragment is additionally passed through DOMPurify before it is
 *  rendered or exported (see ./purify.ts) — this layer never
 *  stands alone in a browser. Media references inside a Tier 2
 *  fragment are NOT mirrored by the media pipeline (a known
 *  Tier 2 limitation — Tier 1 is the mirrored path). */
export function sanitizeBundleFallback(fragment: string): string {
  let out = fragment;
  const styles: string[] = [];
  out = out.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_, css: string) => {
    styles.push(css);
    return "";
  });
  out = out
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "")
    .replace(/<math\b[^>]*>[\s\S]*?<\/math>/gi, "")
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, "")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, "")
    .replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi, "")
    .replace(/<embed\b[^>]*>/gi, "")
    .replace(/<\/?form\b[^>]*>/gi, "")
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    .replace(/\bid\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    // URL-bearing attributes: link targets (href/action) pointing
    // at absolute http(s) pages are neutralized (the clone never
    // links back to the source store), media sources (src) may
    // keep http(s), and every dangerous scheme (javascript:,
    // vbscript:, data:text/html, file:, …) dies in all of them.
    .replace(
      /\b(href|action|formaction)\s*=\s*(?:"[^"]*"|'[^']*')/gi,
      (whole, name: string) => {
        const v = whole.slice(whole.indexOf("=") + 1).replace(/["']/g, "").trim();
        if (/^https?:\/\//i.test(v)) return `${name}="#"`;
        if (/^[a-z][a-z0-9+.-]*:/i.test(v) && !/^blob:/i.test(v)) {
          return `${name}="#"`;
        }
        return whole;
      },
    )
    .replace(
      /\b(src|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
      (whole, name: string, dq?: string, sq?: string) => {
        const v = (dq ?? sq ?? "").trim();
        if (
          /^(?:https?:\/\/|\/|\.\/|#|blob:|data:image\/)/i.test(v) ||
          !/^[a-z][a-z0-9+.-]*:/i.test(v)
        ) {
          return whole;
        }
        return `${name}=""`;
      },
    );
  const scopedCss = styles
    .map((css) =>
      css.replace(/([^{}]+)\{/g, (whole, selector: string) => {
        const sel = selector.trim();
        if (!sel || sel.startsWith("@")) return whole;
        return `${sel
          .split(",")
          .map((s) => `.csp-bundle-scope ${s.trim()}`)
          .join(", ")} {`;
      }),
    )
    .join("\n");
  return (scopedCss ? `<style>${scopedCss}</style>` : "") + out.trim();
}

// ---------------------------------------------------------------------
// Strategy 1: the quantity-breaks construct (Stepprs-style native
// theme widget and its app clones): a <quantity-breaks> element (or
// .quantity-breaks container) holding one radio + one
// <label class="quantity-break"> per tier, with data-text carrying
// the dynamic price templates' resolved labels.

function extractQuantityBreaks(html: string): BundleData | null {
  const widgetMatch = /<quantity-breaks\b[^>]*>|<[a-zA-Z][a-zA-Z0-9-]*\b[^>]*class="[^"]*quantity-breaks[\s"][^>]*>/i.exec(html);
  if (!widgetMatch) return null;
  const widget = extractElement(html, widgetMatch.index);
  if (!widget) return null;
  // Structural scanning works on a cleaned copy: script bodies and
  // comments can contain unbalanced tags that would corrupt the
  // depth counting (the Tier 2 fallback below uses the RAW inner).
  const inner = widget.inner
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const openTag = widgetMatch[0];

  const headerEl = firstByClassToken(inner, "quantity-breaks__title");
  const header = headerEl ? bundleTextOf(headerEl.inner) : "";

  // Radio inputs, keyed by data-input / id, for the checked state.
  const checkedByKey = new Map<string, boolean>();
  const inputRe = /<input\b[^>]*>/gi;
  let im: RegExpExecArray | null;
  while ((im = inputRe.exec(inner)) !== null) {
    const key = attrOf(im[0], "data-input") || attrOf(im[0], "id");
    if (key) checkedByKey.set(key, /\bchecked\b/i.test(im[0]));
  }

  const tiers: BundleTierData[] = [];
  for (const label of elementsByClassToken(inner, "quantity-break")) {
    const body = label.inner;
    const titleEl = firstByClassToken(body, "quantity-break__label-text");
    const title = (titleEl ? attrOf(titleEl.openTag, "data-text") : "") ||
      (titleEl ? bundleTextOf(titleEl.inner) : "");
    if (!title) continue;
    const benefitEl = firstByClassToken(body, "quantity-break__benefit");
    const discountBadge = benefitEl
      ? attrOf(benefitEl.openTag, "data-text") || bundleTextOf(benefitEl.inner)
      : "";
    const pctFromBadge = /(\d+(?:\.\d+)?)\s*%/.exec(discountBadge);
    const badgeEl = firstByClassToken(body, "quantity-break__badge");
    const highlightBadge = badgeEl
      ? attrOf(badgeEl.openTag, "data-text") || bundleTextOf(badgeEl.inner)
      : "";
    const captionEl = firstByClassToken(body, "quantity-break__caption");
    const subtitle = captionEl ? bundleTextOf(captionEl.inner) : "";
    const priceEl = firstByClassToken(body, "quantity-break__price");
    const priceText = priceEl ? bundleTextOf(priceEl.inner) : "";
    const price = parseBundleMoney(priceText);
    const compareEl = firstByClassToken(body, "quantity-break__compare-price");
    const compare = compareEl
      ? parseBundleMoney(bundleTextOf(compareEl.inner))
      : null;
    const key = attrOf(label.openTag, "data-input") || attrOf(label.openTag, "for");
    // Nested variant pickers inside the tier card (per-tier size /
    // colour selects some widgets render).
    const nestedVariants: string[] = [];
    // Build 58 (A2): keep the SELECT GROUPS too — the distinct
    // <select> option lists in encounter order (the widget
    // repeats the same selects once per pair; identical lists
    // dedupe to one group). The renderer recreates compact
    // select rows from these instead of flattening every
    // option into wrapping chips.
    const nestedVariantGroups: { options: string[]; selected: string }[] = [];
    const selectRe = /<select\b[^>]*>([\s\S]*?)<\/select>/gi;
    let sm: RegExpExecArray | null;
    while ((sm = selectRe.exec(body)) !== null) {
      const optMatches = [
        ...(sm[1] ?? "").matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi),
      ];
      const opts = optMatches
        .map((o) => bundleTextOf(o[2] ?? ""))
        .filter(Boolean);
      nestedVariants.push(...opts);
      if (opts.length === 0) continue;
      const selIdx = optMatches.findIndex((o) => /\bselected\b/i.test(o[1] ?? ""));
      const selected =
        (selIdx >= 0 ? bundleTextOf(optMatches[selIdx]![2] ?? "") : "") ||
        opts[0]!;
      const sig = opts.join("\u0001");
      if (!nestedVariantGroups.some((g) => g.options.join("\u0001") === sig)) {
        nestedVariantGroups.push({ options: opts, selected });
      }
    }
    const giftEl = elementsByClassSubstring(body, "gift")[0] ?? null;
    const discountPct = pctFromBadge
      ? Number.parseFloat(pctFromBadge[1] ?? "")
      : price && compare
        ? Math.round((1 - Number(price.value) / Number(compare.value)) * 100)
        : 0;
    tiers.push({
      qty: Number.parseInt(attrOf(label.openTag, "data-quantity"), 10) ||
        Number.parseInt(title, 10) || 1,
      title,
      subtitle,
      discountPct: Number.isFinite(discountPct) ? discountPct : 0,
      discountBadge,
      highlightBadge,
      price: price?.value ?? "",
      compareAtPrice: compare?.value ?? "",
      unitSuffix: price?.rest ?? "",
      giftBar: giftEl ? bundleTextOf(giftEl.inner) : "",
      nestedVariants,
      nestedVariantGroups:
        nestedVariantGroups.length > 0 ? nestedVariantGroups : undefined,
      selected: key ? checkedByKey.get(key) === true : false,
    });
  }
  if (tiers.length === 0) return null;
  const tokens = bundleTokensFromHtml(html, openTag);
  if (tiers.some((t) => t.highlightBadge)) tokens.badgeStyle = "floating";
  // The construct names its own price layout: Stepprs-style widgets
  // carry quantity-breaks--vertical-prices-vertical (stacked) or
  // --horizontal (inline). Stacked is the preset default.
  if (/prices-horizontal/i.test(classOf(openTag))) {
    tokens.priceLayout = "inline";
  } else if (/prices-vertical/i.test(classOf(openTag))) {
    tokens.priceLayout = "stacked";
  }
  const layout = /horizontal|grid/i.test(classOf(openTag)) ? "grid" : "stack";
  const exotic = layout === "grid";
  return {
    header,
    tiers,
    typography: normalizeBundleTypography(undefined),
    preset: exotic ? "horizontal_grid" : "kaching-stack",
    tokens,
    layout,
    renderTier: exotic ? 2 : 1,
    fallbackHtml: exotic ? sanitizeBundleFallback(widget.inner) : "",
    currency: "USD",
  };
}

// ---------------------------------------------------------------------
// Strategy 2: generic radio-card bundle groups (Kaching / Pumper /
// volume-discount apps and theme widgets that follow the same
// construct): a container naming itself bundle/quantity/volume
// holding one radio input per tier card.

const GENERIC_CONTAINER_RE =
  /<[a-zA-Z][a-zA-Z0-9-]*\b[^>]*(?:class|id)="[^"]*(?:kaching|pumper|bundle|quantity-breaks|volume-discount|qty-break)[^"]*"[^>]*>/i;

function extractGenericBundle(html: string): BundleData | null {
  const m = GENERIC_CONTAINER_RE.exec(html);
  if (!m) return null;
  const container = extractElement(html, m.index);
  if (!container) return null;
  const inner = container.inner;
  // Split the container at each radio input: one segment per tier.
  const radioIdx: number[] = [];
  const radioRe = /<input\b[^>]*type="radio"[^>]*>/gi;
  let rm: RegExpExecArray | null;
  while ((rm = radioRe.exec(inner)) !== null) radioIdx.push(rm.index);
  if (radioIdx.length < 2) return null;
  const tiers: BundleTierData[] = [];
  for (let i = 0; i < radioIdx.length; i++) {
    const seg = inner.slice(radioIdx[i], radioIdx[i + 1] ?? inner.length);
    const inputTag = /<input\b[^>]*>/i.exec(seg)?.[0] ?? "";
    const texts = bundleTextOf(seg);
    const moneyAll = [...seg.matchAll(/[$€£¥₫]\s*[\d][\d,]*(?:\.\d{1,2})?/g)]
      .map((x) => parseBundleMoney(x[0]))
      .filter((x): x is { value: string; rest: string } => x !== null);
    const price = moneyAll[0] ?? null;
    const compare = moneyAll.length > 1 ? moneyAll[1] : null;
    const badgeEl =
      firstByClassToken(seg, "badge") ?? firstByClassToken(seg, "tag") ??
      firstByClassToken(seg, "pill");
    const badgeText = badgeEl ? bundleTextOf(badgeEl.inner) : "";
    const pctMatch = /(\d+(?:\.\d+)?)\s*%\s*(?:off|save)|save\s*(\d+(?:\.\d+)?)\s*%/i.exec(texts);
    const discountPct = pctMatch
      ? Number.parseFloat(pctMatch[1] ?? pctMatch[2] ?? "")
      : price && compare
        ? Math.round((1 - Number(price.value) / Number(compare.value)) * 100)
        : 0;
    // Title: the segment's first strong/heading text, else the
    // first text chunk that names a quantity.
    const strong = /<(?:strong|b|h[1-6])\b[^>]*>([\s\S]*?)<\/(?:strong|b|h[1-6])>/i.exec(seg);
    const title = strong
      ? bundleTextOf(strong[1] ?? "")
      : (/\d+\s*(?:x|×)?\s*[A-Za-z][^$€£¥₫]{0,40}/.exec(texts)?.[0] ?? "").trim();
    if (!title) continue;
    tiers.push({
      qty: Number.parseInt(attrOf(inputTag, "value"), 10) ||
        Number.parseInt(title, 10) || tiers.length + 1,
      title,
      subtitle: "",
      discountPct: Number.isFinite(discountPct) ? discountPct : 0,
      discountBadge: /save|off/i.test(badgeText) ? badgeText : "",
      highlightBadge: /popular|best|value|recommended/i.test(badgeText)
        ? badgeText
        : "",
      price: price?.value ?? "",
      compareAtPrice: compare?.value ?? "",
      unitSuffix: price?.rest ?? "",
      giftBar: "",
      nestedVariants: [],
      selected: /\bchecked\b/i.test(inputTag),
    });
  }
  if (tiers.length < 2) {
    // A bundle container exists but its tiers could not be read:
    // ship the sanitized fragment as the Tier 2 fallback rather
    // than dropping the widget.
    return {
      header: "",
      tiers: [],
      typography: normalizeBundleTypography(undefined),
      preset: "kaching-stack",
      tokens: bundleTokensFromHtml(html, m[0]),
      layout: "stack",
      renderTier: 2,
      fallbackHtml: sanitizeBundleFallback(inner),
      currency: "USD",
    };
  }
  return {
    header: "",
    tiers,
    typography: normalizeBundleTypography(undefined),
    preset: "kaching-stack",
    tokens: bundleTokensFromHtml(html, m[0]),
    layout: "stack",
    renderTier: 1,
    fallbackHtml: "",
    currency: "USD",
  };
}

/** Extract the page's bundle / quantity-break widget, if it has
 *  one. Returns null when the page carries no bundle widget markup
 *  at all (the common case — most pages have none). */
export function extractBundleWidget(html: string): BundleData | null {
  if (!html) return null;
  return extractQuantityBreaks(html) ?? extractGenericBundle(html);
}
