import type { PriceFormat } from "../../price-format";
import { formatPriceDisplay } from "../../price-format";

// Universal Bundle Cloning — data model + Right Inspector schema.
//
// Single source of truth for the bundle / quantity-break widget's
// shape, shared by the analyzer (server/src/actions.ts, via the
// scraper in ./scraper.ts), the canvas renderer (./BundleRenderer.tsx),
// the standalone HTML exporter and the Shopify OS 2.0 exporter
// (./exporter.ts), and the visual editor's Right Inspector
// (client/src/editor.tsx renders its bundle controls from the field
// descriptors below — see .agents/skills/bundle-cloning/SKILL.md).
//
// Field names follow the scraper spec verbatim (header, title,
// subtitle, discount_badge, highlight_badge, price, compare_at_price,
// unit_suffix, gift_bar, nested_variants) so a value keeps the same
// name from the source page's markup all the way to the export.

/** One nested <select> picker inside a tier card: its full
 *  option list + the option the source shows chosen. */
export interface NestedVariantGroup {
  options: string[];
  selected: string;
}

export interface BundleTierData {
  /** Units in the tier ("2" for "2 Pairs"). */
  qty: number;
  /** Tier title, verbatim from the source widget ("2 Pairs"). */
  title: string;
  /** Caption line under the title ("Save $52.80 + FREE eBook"). */
  subtitle: string;
  /** Discount percent the tier carries (60 for "SAVE 60%"); 0 = none. */
  discountPct: number;
  /** Discount badge text verbatim ("SAVE 60%"); "" = derive from pct. */
  discountBadge: string;
  /** Highlight badge text verbatim ("🔥 Most Popular"); "" = none. */
  highlightBadge: string;
  /** Per-unit price as the widget displays it, numeric string
   *  ("17.60"); "" = derive from compare-at × (1 − discountPct). */
  price: string;
  /** Per-unit compare-at price, numeric string ("44"); "" = the
   *  product's own compare-at price. */
  compareAtPrice: string;
  /** Suffix after the price ("each", "per pair"); "" = none. */
  unitSuffix: string;
  /** Free-gift bar / line attached to the tier ("+ FREE GIFT");
   *  "" = the tier carries none. */
  giftBar: string;
  /** Variant option labels nested INSIDE the tier card (a per-tier
   *  size/colour picker some widgets render); [] = none. */
  nestedVariants: string[];
  /** Build 58 (A2): the tier's nested pickers as SELECT groups
   *  (the source quantity-breaks construct renders one <select>
   *  per option group, repeated per pair; the groups are the
   *  distinct selects in encounter order). Present only when
   *  the source's pickers are <select> elements — the renderer
   *  then recreates compact select rows instead of flattening
   *  every option into wrapping chips (Steppillow: clone tier
   *  rows 125px vs the source card's 79px). */
  nestedVariantGroups?: NestedVariantGroup[];
  /** The tier the source widget pre-selects (its checked radio). */
  selected: boolean;
  /** True when `price` was INFERRED by the guard-railed formula
   *  (basePrice × (1 − discountPct), single-SKU quantity_break only)
   *  instead of scraped from the page. Inferred prices render with
   *  an "Estimated — verify" badge and block a clean export until
   *  the user confirms them (priceConfirmed). */
  inferredPrice?: boolean;
  /** The user has reviewed and confirmed an inferred price. */
  priceConfirmed?: boolean;
}

export interface BundleTokens {
  /** Accent colour: selected card border, radio, discount badge. */
  accent: string;
  /** Background of the selected card. */
  selectedBg: string;
  /** Highlight badge background. */
  badgeBg: string;
  /** Highlight badge text colour. */
  badgeColor: string;
  /** "floating" = the highlight badge straddles the card's top edge;
   *  "inline" = it sits in the title row. */
  badgeStyle: "floating" | "inline";
  /** Card corner radius in px. */
  radiusPx: number;
  /** Price block layout inside a tier card: "stacked" = the main
   *  price large on top with the compare-at price below it (the
   *  kaching-stack preset default, read off constructs like
   *  quantity-breaks--vertical-prices-vertical); "inline" = price
   *  and compare-at on one line. */
  priceLayout: "stacked" | "inline";
  /** Where the floating highlight badge sits: a pill at the card's
   *  TOP-RIGHT overlapping its top border (the source widgets'
   *  placement), or inline in the title row. */
  badgePlacement: "top_right_float" | "inline";
  /** Provenance of the accent token: "inline_css" / "stylesheet_css"
   *  when it was read from the page's own CSS, "uncertain_tokens"
   *  when a fallback (Add-to-Cart button colour, then the neutral
   *  default) had to stand in — fallbacks always carry a gate flag.
   *  "" = not resolved by the detection pipeline (legacy path). */
  tokenSource: "inline_css" | "stylesheet_css" | "uncertain_tokens" | "";
}

/** Tier 1 preset layouts (the bundle "template library"): the
 *  analyzer identifies which preset a source widget matches and
 *  pours its real data + tokens into it, instead of hand-rolling
 *  CSS per page. */
export type BundlePreset =
  | "kaching-stack"
  | "horizontal_grid"
  | "comparison_table"
  | "compact_pills"
  | "dropdown_select"
  | "checkbox_list";

// ---------------------------------------------------------------------
// Typography (2026-11-27): ONE type-style set for the whole widget,
// stored once on the bundle block — source widgets style every tier
// uniformly, so this is deliberately NOT per-tier. Four text
// elements (tier title, subtitle, price, badge), each with the same
// five controls the Right Inspector exposes: font size, bold,
// italic, letter spacing, line height.
//
// The defaults reproduce the renderer's long-standing styling
// EXACTLY (title 15px semibold, subtitle 13px/1.375, price 17px
// bold/1.25, badge 11px bold), so a clone that carries no typography
// values — every draft saved before this round — renders
// pixel-identically to before.

export interface BundleTextStyle {
  fontSizePx: number;
  bold: boolean;
  italic: boolean;
  letterSpacingPx: number;
  /** Unitless line-height multiplier (1.25 = leading-tight). */
  lineHeight: number;
}

export interface BundleTypography {
  title: BundleTextStyle;
  subtitle: BundleTextStyle;
  price: BundleTextStyle;
  /** Applies to BOTH badges: the discount badge ("SAVE 60%") and
   *  the highlight badge ("MOST POPULAR"). */
  badge: BundleTextStyle;
}

export const DEFAULT_BUNDLE_TYPOGRAPHY: BundleTypography = {
  title: { fontSizePx: 15, bold: true, italic: false, letterSpacingPx: 0, lineHeight: 1.5 },
  subtitle: { fontSizePx: 13, bold: false, italic: false, letterSpacingPx: 0, lineHeight: 1.375 },
  price: { fontSizePx: 17, bold: true, italic: false, letterSpacingPx: 0, lineHeight: 1.25 },
  badge: { fontSizePx: 11, bold: true, italic: false, letterSpacingPx: 0, lineHeight: 1.35 },
};

/** The font-weight an element's Bold toggle switches ON. The
 *  title's bold form is the semibold (600) it has always shipped
 *  with; every other element bolds to 700. Bold OFF is always 400. */
export function bundleBoldWeight(
  el: keyof BundleTypography,
  s: BundleTextStyle,
): number {
  if (!s.bold) return 400;
  return el === "title" ? 600 : 700;
}

function clampNum(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeTextStyle(
  raw: Partial<BundleTextStyle> | undefined,
  def: BundleTextStyle,
): BundleTextStyle {
  if (!raw || typeof raw !== "object") return { ...def };
  return {
    fontSizePx: clampNum(raw.fontSizePx, def.fontSizePx, 8, 40),
    bold: typeof raw.bold === "boolean" ? raw.bold : def.bold,
    italic: typeof raw.italic === "boolean" ? raw.italic : def.italic,
    letterSpacingPx: clampNum(raw.letterSpacingPx, def.letterSpacingPx, -2, 10),
    lineHeight: clampNum(raw.lineHeight, def.lineHeight, 0.8, 2.5),
  };
}

/** Fill a (possibly partial / legacy-absent) typography value out
 *  to the full set, element by element, from the defaults. */
export function normalizeBundleTypography(
  raw:
    | {
        title?: Partial<BundleTextStyle>;
        subtitle?: Partial<BundleTextStyle>;
        price?: Partial<BundleTextStyle>;
        badge?: Partial<BundleTextStyle>;
      }
    | undefined
    | null,
): BundleTypography {
  const d = DEFAULT_BUNDLE_TYPOGRAPHY;
  return {
    title: normalizeTextStyle(raw?.title, d.title),
    subtitle: normalizeTextStyle(raw?.subtitle, d.subtitle),
    price: normalizeTextStyle(raw?.price, d.price),
    badge: normalizeTextStyle(raw?.badge, d.badge),
  };
}

export interface BundleData {
  /** Widget header line, verbatim ("OFFER ENDS SOON"); "" = none. */
  header: string;
  tiers: BundleTierData[];
  /** The widget-wide type styles (see BundleTypography above). */
  typography: BundleTypography;
  /** The Tier 1 preset this data renders through. */
  preset: BundlePreset;
  tokens: BundleTokens;
  /** "stack" = vertical card list; "grid" = horizontal multi-column
   *  layout (an exotic layout — usually rendered via Tier 2). */
  layout: "stack" | "grid";
  /** 1 = token-driven component; 2 = sanitized custom-liquid
   *  fallback (only when fallbackHtml is non-empty). */
  renderTier: 1 | 2;
  /** Tier 2 payload: the source widget's markup, sanitized and with
   *  its CSS scoped under the bundle scope class. "" on Tier 1. */
  fallbackHtml: string;
  /** ISO currency code the prices are denominated in ("USD"). */
  currency: string;
  /** The source page's price display format (item 5), when the
   *  analysis extracted one; tier prices render through it. */
  priceFormat?: PriceFormat | null;
  /** Companion-measured (Reset 2B item 6): the source widget
   *  shows a bundle total line — render one and keep it on the
   *  selected tier. */
  showTotal?: boolean;
  /** STEP-V3 (Handoff 4B): the source widget's literal Total
   *  label (price stripped), measured visible-at-rest. */
  totalLabel?: string;
  /** STEP-V3: "app_discount_priced" when an app owned the
   *  source widget's pricing; exports carry a notice. */
  pricingAuthority?: string;
}

export const DEFAULT_BUNDLE_TOKENS: BundleTokens = {
  accent: "",
  selectedBg: "",
  badgeBg: "#1c1c1e",
  badgeColor: "#ffffff",
  badgeStyle: "floating",
  radiusPx: 12,
  priceLayout: "stacked",
  badgePlacement: "top_right_float",
  tokenSource: "",
};

/** The form-side shape this module reads (a structural subset of
 *  CloneForm, so the module never imports the form model and no
 *  import cycle can form). All bundle-specific fields are optional:
 *  clones saved before the Universal Bundle Cloning round carry only
 *  qty / label / discountPct per tier and normalize through the
 *  legacy derivations below. */
export interface BundleFormShape {
  price: string;
  compareAtPrice: string;
  currency: string;
  priceFormat?: PriceFormat | null;
  accentHex: string;
  bundleTiers: {
    qty: string;
    label: string;
    discountPct: string;
    subtitle?: string;
    discountBadge?: string;
    highlightBadge?: string;
    price?: string;
    compareAtPrice?: string;
    unitSuffix?: string;
    giftBar?: string;
    nestedVariants?: string[];
    nestedVariantGroups?: NestedVariantGroup[];
    selected?: boolean;
    inferredPrice?: boolean;
    priceConfirmed?: boolean;
  }[];
  bundleHeader?: string;
  bundleShowTotal?: boolean;
  bundleTotalLabel?: string;
  bundlePricingAuthority?: string;
  bundleAccent?: string;
  bundleSelectedBg?: string;
  bundleBadgeBg?: string;
  bundleBadgeColor?: string;
  bundleBadgeStyle?: "floating" | "inline";
  bundleRadius?: number;
  bundleLayout?: "stack" | "grid";
  bundleFallbackHtml?: string;
  bundlePriceLayout?: "stacked" | "inline";
  bundlePreset?: BundlePreset;
  /** Widget-wide typography (partial — normalized against
   *  DEFAULT_BUNDLE_TYPOGRAPHY on the way to BundleData). */
  bundleTypography?: {
    title?: Partial<BundleTextStyle>;
    subtitle?: Partial<BundleTextStyle>;
    price?: Partial<BundleTextStyle>;
    badge?: Partial<BundleTextStyle>;
  };
}

/** Format a tier price for display. With the source page's
 *  extracted price format (item 5) the price renders exactly as
 *  the source renders it ("526.000₫"); without one, the legacy
 *  convention applies (symbol prefix, raw value). */
export function formatBundleMoney(
  value: string,
  currency: string,
  priceFormat?: PriceFormat | null,
): string {
  const v = (value ?? "").trim();
  if (!v) return "";
  return formatPriceDisplay(v, currency || "USD", priceFormat ?? null);
}

/** Derive the per-unit price a tier displays when the widget's own
 *  price was not captured: compare-at base × (1 − pct / 100), the
 *  same derivation the pre-module renderer used. Null when there is
 *  no usable base or no discount to apply. */
export function deriveTierPrice(
  base: string,
  discountPct: number,
): string | null {
  const b = Number(base);
  if (!Number.isFinite(b) || b <= 0 || discountPct <= 0) return null;
  return (b * (1 - discountPct / 100)).toFixed(2);
}

/** Which tier starts selected, by the source widget's own signals in
 *  priority order: an explicit selected flag (the checked radio),
 *  a "most popular" highlight, the 2-unit tier, else the first. */
/** Build 50 (S4, Steppillow amendment): a tier's flat
 *  nested-variant list often contains the SAME option set
 *  repeated once per pair (the source widget renders one
 *  selector row per pair; the extractor flattened them all).
 *  When the list is an exact repetition of a shorter period,
 *  collapse it to that period — the clone's pill row shows
 *  the option set once. Non-tiling lists pass through. */
export function collapseRepeatedPeriod(list: string[]): string[] {
  const n = list.length;
  for (let period = 1; period <= n / 2; period++) {
    if (n % period !== 0) continue;
    let tiles = true;
    for (let i = period; i < n; i++) {
      if (list[i] !== list[i % period]) { tiles = false; break; }
    }
    if (tiles) return list.slice(0, period);
  }
  return list;
}

export function selectedTierIndex(tiers: BundleTierData[]): number {
  if (tiers.length === 0) return 0;
  const flagged = tiers.findIndex((t) => t.selected);
  if (flagged >= 0) return flagged;
  const pop = tiers.findIndex((t) => /most popular/i.test(t.highlightBadge));
  if (pop >= 0) return pop;
  const two = tiers.findIndex((t) => t.qty === 2);
  return two >= 0 ? two : 0;
}

/** Normalize the editable form into render-ready BundleData.
 *  Legacy derivations (kept from the pre-module renderer so clones
 *  saved before this round render identically): a tier with no
 *  captured highlight badge gets "Most Popular" when it is the
 *  selected tier and "Best Value" when it is the largest tier; a
 *  tier with no captured discount badge shows "−<pct>%"; a tier
 *  with no captured price derives its per-unit price from the
 *  compare-at base and its discount %. */
export function bundleDataFromForm(form: BundleFormShape): BundleData {
  const raw = form.bundleTiers.filter((t) => t.label.trim().length > 0);
  const tiers: BundleTierData[] = raw.map((t) => {
    const pct = Number(t.discountPct) || 0;
    const compareBase = (t.compareAtPrice ?? "").trim() ||
      (form.compareAtPrice ?? "").trim() ||
      (form.price ?? "").trim();
    const explicitPrice = (t.price ?? "").trim();
    return {
      qty: Number.parseInt(t.qty, 10) || 0,
      title: t.label,
      subtitle: (t.subtitle ?? "").trim(),
      discountPct: pct,
      discountBadge: (t.discountBadge ?? "").trim() ||
        (pct > 0 ? `−${pct}%` : ""),
      highlightBadge: (t.highlightBadge ?? "").trim(),
      price: explicitPrice || deriveTierPrice(compareBase, pct) || "",
      compareAtPrice: (t.compareAtPrice ?? "").trim() ||
        (form.compareAtPrice ?? "").trim(),
      unitSuffix: (t.unitSuffix ?? "").trim() ||
        (explicitPrice
          ? ""
          : /pair/i.test(t.label)
            ? "per pair"
            : "each"),
      giftBar: (t.giftBar ?? "").trim(),
      nestedVariants: collapseRepeatedPeriod(
        (t.nestedVariants ?? []).filter((v) => v.trim()),
      ),
      nestedVariantGroups: (t.nestedVariantGroups ?? [])
        .filter((g) => (g.options ?? []).length > 0)
        .map((g) => ({
          options: [...g.options],
          selected: g.selected || g.options[0]!,
        })),
      selected: t.selected === true,
      inferredPrice: t.inferredPrice === true,
      priceConfirmed: t.priceConfirmed === true,
    };
  });
  // Legacy badge derivation, only when NO tier carries a captured
  // highlight badge (a captured set is the source's own truth and is
  // never second-guessed).
  if (tiers.length > 0 && tiers.every((t) => !t.highlightBadge)) {
    const sel = selectedTierIndex(tiers);
    const selTier = tiers[sel];
    if (selTier) selTier.highlightBadge = "Most Popular";
    let best = -1;
    let bestQty = -1;
    tiers.forEach((t, i) => {
      if (t.qty > bestQty) {
        bestQty = t.qty;
        best = i;
      }
    });
    if (best >= 0 && best !== sel) {
      const bestTier = tiers[best];
      if (bestTier) bestTier.highlightBadge = "Best Value";
    }
  }
  const sel = selectedTierIndex(tiers);
  tiers.forEach((t, i) => {
    t.selected = i === sel;
  });
  const fallbackHtml = (form.bundleFallbackHtml ?? "").trim();
  const badgeStyle = form.bundleBadgeStyle ?? DEFAULT_BUNDLE_TOKENS.badgeStyle;
  const layout = form.bundleLayout ?? "stack";
  return {
    header: (form.bundleHeader ?? "").trim(),
    tiers,
    typography: normalizeBundleTypography(form.bundleTypography),
    preset: form.bundlePreset ??
      (layout === "grid" ? "horizontal_grid" : "kaching-stack"),
    tokens: {
      accent: (form.bundleAccent ?? "").trim() ||
        (form.accentHex ?? "").trim(),
      selectedBg: (form.bundleSelectedBg ?? "").trim() || "#f4f6f8",
      badgeBg: (form.bundleBadgeBg ?? "").trim() ||
        DEFAULT_BUNDLE_TOKENS.badgeBg,
      badgeColor: (form.bundleBadgeColor ?? "").trim() ||
        DEFAULT_BUNDLE_TOKENS.badgeColor,
      badgeStyle,
      radiusPx: typeof form.bundleRadius === "number" && form.bundleRadius > 0
        ? form.bundleRadius
        : DEFAULT_BUNDLE_TOKENS.radiusPx,
      priceLayout: form.bundlePriceLayout ?? "stacked",
      badgePlacement: badgeStyle === "floating" ? "top_right_float" : "inline",
      tokenSource: "",
    },
    layout,
    renderTier: fallbackHtml ? 2 : 1,
    fallbackHtml,
    currency: form.currency || "USD",
    priceFormat: form.priceFormat ?? null,
    showTotal: form.bundleShowTotal === true,
    totalLabel: form.bundleTotalLabel ?? "",
    pricingAuthority: form.bundlePricingAuthority ?? "",
  };
}

/** Original form indices of the tiers bundleDataFromForm keeps
 *  (label non-empty), parallel to BundleData.tiers — the visual
 *  editor addresses each rendered tier card by its original index
 *  (details:tier-<orig>) even when earlier tiers are filtered out. */
export function bundleTierOrigIndices(form: BundleFormShape): number[] {
  const out: number[] = [];
  form.bundleTiers.forEach((t, i) => {
    if (t.label.trim().length > 0) out.push(i);
  });
  return out;
}

// ---------------------------------------------------------------------
// Right Inspector schema (Polaris 2-column controls)
//
// The visual editor's bundle panel renders from these descriptors:
// widget-level controls first (accent colour, header text, badge
// style, radius), then one 2-column group per tier. `key` names the
// BundleData/BundleTierData field the control edits; the editor maps
// title→label etc. back onto the form (see editor.tsx tiersEditor).

export type BundleFieldKind = "text" | "color" | "segmented" | "range";

export interface BundleFieldDef {
  key: string;
  label: string;
  kind: BundleFieldKind;
  /** Grid columns the control spans in the 2-column inspector. */
  span: 1 | 2;
  min?: number;
  max?: number;
  options?: { value: string; label: string }[];
}

export const BUNDLE_WIDGET_FIELDS: BundleFieldDef[] = [
  { key: "accent", label: "Accent color", kind: "color", span: 2 },
  { key: "header", label: "Header text", kind: "text", span: 2 },
  {
    key: "badgeStyle",
    label: "Highlight badge style",
    kind: "segmented",
    span: 2,
    options: [
      { value: "floating", label: "Floating" },
      { value: "inline", label: "Inline" },
    ],
  },
  { key: "radiusPx", label: "Corner radius", kind: "range", span: 2, min: 0, max: 24 },
];

export const BUNDLE_TIER_FIELDS: BundleFieldDef[] = [
  { key: "title", label: "Title", kind: "text", span: 1 },
  { key: "subtitle", label: "Subtitle", kind: "text", span: 1 },
  { key: "price", label: "Price", kind: "text", span: 1 },
  { key: "compareAtPrice", label: "Compare-at price", kind: "text", span: 1 },
  { key: "highlightBadge", label: "Highlight badge", kind: "text", span: 1 },
  { key: "discountBadge", label: "Discount badge", kind: "text", span: 1 },
  { key: "qty", label: "Quantity", kind: "text", span: 1 },
  { key: "discountPct", label: "Discount %", kind: "text", span: 1 },
  { key: "unitSuffix", label: "Unit suffix", kind: "text", span: 1 },
  { key: "giftBar", label: "Gift bar", kind: "text", span: 1 },
];

// ---------------------------------------------------------------------
// Detection model (the 2026-11-27 pipeline upgrade — see
// .agents/skills/bundle-cloning/SKILL.md "Detection pipeline").
//
// BundleModel is the analyzer-side envelope the detection pipeline
// (./detect.ts) returns: WHAT was found, HOW (detection_source),
// HOW SURE (detection_confidence), what the comparison gate should
// do with it (gate_status — uncertainty is always flagged, never
// silently passed), and which render tier it routes to. BundleData
// above stays the render-side shape; modelTierData() projects a
// model tier back into it.

/** LOCKED enum — how the bundle was detected. */
export type BundleDetectionSource =
  | "dom_scoring"
  | "embedded_json"
  | "app_mount_only"
  | "script_footprint_only"
  | "pasted_html"
  | "none";

/** LOCKED enum — what the comparison gate records for this bundle. */
export type BundleGateStatus =
  | "pass"
  | "flag_uncertain"
  | "flag_ambiguous"
  | "flag_requires_review";

/** The widget shapes the pipeline distinguishes. */
export type BundleArchetype =
  | "quantity_break"
  | "bogo_gift"
  | "multi_product_kit"
  | "subscription_bundle"
  | "addon_upsell"
  | "comparison_table"
  | "dropdown_select"
  | "checkbox_list"
  | "sticky_bar"
  | "unknown";

export type BundleSelectionMode = "single" | "multi" | "dropdown" | "table";

/** A reference to one product a bundle item is built from. Only
 *  `title` is required — everything else is filled when the page
 *  actually exposes it. */
export interface ProductRef {
  product_handle?: string;
  product_id?: string;
  variant_id?: string;
  sku?: string;
  title: string;
  image_url?: string;
  variant_options?: string[];
  product_url?: string;
}

/** One product inside a multi-product kit item. `unit_price` is
 *  informational only and may be null; the kit's bundle_price is
 *  the authoritative total. */
export interface KitIncludedProduct {
  product_ref: ProductRef;
  quantity: number;
  unit_price: number | null;
  is_free_item: boolean;
  compare_at_price?: number | null;
  badge_label?: string;
}

/** One detected bundle item (a tier of any archetype). Carries the
 *  full BundleTierData render fields plus the per-shape contract
 *  fields; shape-specific fields stay at their defaults on shapes
 *  that do not use them. */
export interface BundleModelTier extends BundleTierData {
  /** Stable per-item id inside the model ("tier-1", "kit-2", …). */
  id: string;
  /** multi_product_kit: the item starts selected by default. */
  is_default_selected: boolean;
  /** multi_product_kit: the AUTHORITATIVE kit total. Inference is
   *  FORBIDDEN for kits — a missing total stays null with
   *  price_source "missing" and routes the bundle to Tier 3. */
  bundle_price: number | null;
  price_source: "scraped" | "missing";
  /** multi_product_kit: the products the kit is made of (>= 2). */
  included_products: KitIncludedProduct[];
  bundle_compare_at_price?: number | null;
  savings_label?: string;
  cta_label?: string;
}

export interface BundleDiagnostics {
  /** Machine-readable warning codes (media_cap_exceeded,
   *  media_skipped, css_file_skipped, …). */
  warnings: string[];
  /** Human-readable reason the bundle routed to its tier. */
  reason: string;
  /** Detected third-party app signature, when a footprint or JSON
   *  config names one ("kaching", "pumper", "recharge", …). */
  appSignature: string;
  fetchStatus: "ok" | "blocked";
  httpStatus: number;
  /** What marked the fetch as blocked ("http_403",
   *  "cloudflare_challenge", …); "" when the fetch was fine. */
  blockSignature: string;
  tokenSource: "inline_css" | "stylesheet_css" | "uncertain_tokens" | "";
  /** Stateful controls found in the widget (a real <select>, a
   *  checkbox running total, a subscription toggle) — each one
   *  bars Tier 1 and Tier 2. */
  statefulControls: string[];
}

export interface BundleSecondarySurface {
  archetype: BundleArchetype;
  /** Short visible label of the surface ("Sticky bundle bar"). */
  label: string;
}

export interface BundleModel {
  bundle_id: string;
  source_url: string;
  source_page_type: string;
  detection_source: BundleDetectionSource;
  /** 0–100 structural confidence (Pass A score, locked thresholds:
   *  accept >= 70, ambiguous 45–69, reject < 45). */
  detection_confidence: number;
  gate_status: BundleGateStatus;
  archetype: BundleArchetype;
  /** Tier 1 preset the widget maps to ("" when it maps to none). */
  preset: BundlePreset | "";
  layout: "stack" | "grid";
  selection_mode: BundleSelectionMode;
  /** A Subscribe & Save layer rides on top of the tiers. */
  subscription_layer: boolean;
  /** 1 = token-driven preset; 2 = sanitized custom-liquid;
   *  3 = diagnostic stub (always gate-flagged). */
  renderTier: 1 | 2 | 3;
  header: string;
  tiers: BundleModelTier[];
  tokens: BundleTokens;
  currency: string;
  /** Tier 2 payload (sanitized, scoped); "" unless renderTier 2. */
  fallbackHtml: string;
  diagnostics: BundleDiagnostics;
  /** Bundle surfaces that are NOT the buy-box primary (sticky
   *  bars, standalone checkbox upsells). */
  secondary_surfaces: BundleSecondarySurface[];
}

/** Project a model tier back to the render-side tier shape. */
export function modelTierData(t: BundleModelTier): BundleTierData {
  return {
    qty: t.qty,
    title: t.title,
    subtitle: t.subtitle,
    discountPct: t.discountPct,
    discountBadge: t.discountBadge,
    highlightBadge: t.highlightBadge,
    price: t.price,
    compareAtPrice: t.compareAtPrice,
    unitSuffix: t.unitSuffix,
    giftBar: t.giftBar,
    nestedVariants: t.nestedVariants,
    nestedVariantGroups: t.nestedVariantGroups,
    selected: t.selected,
    inferredPrice: t.inferredPrice === true,
    priceConfirmed: t.priceConfirmed === true,
  };
}

/** Project a whole model to render-side BundleData (Tier 1/2). */
export function bundleDataFromModel(model: BundleModel): BundleData {
  return {
    header: model.header,
    tiers: model.tiers.map(modelTierData),
    typography: normalizeBundleTypography(undefined),
    preset: model.preset || "kaching-stack",
    tokens: model.tokens,
    layout: model.layout,
    renderTier: model.renderTier === 3 ? 1 : model.renderTier,
    fallbackHtml: model.fallbackHtml,
    currency: model.currency,
  };
}

// ---------------------------------------------------------------------
// Form wiring (2026-11-27): the detection pipeline's results persist
// on the clone form / analysis draft as flat bundle* fields, so a
// saved clone reopens with its detection provenance, gate verdict
// and Tier 3 diagnostics intact. These two projections are the ONLY
// model <-> form mappings: the server's analyzeUrl path writes the
// draft through the same field names, and the editor's
// "Paste Rendered HTML" recovery patches the form through
// bundleFormPatchFromModel — one shape, both directions.

/** The detection/diagnostic fields a form (or draft) carries next
 *  to the render-side bundle fields. All optional on the read side:
 *  clones saved before the wiring round carry none. */
export interface BundleDetectionFields {
  bundleDetectionSource?: string;
  bundleDetectionConfidence?: number;
  bundleGateStatus?: string;
  bundleArchetype?: string;
  bundleRenderTier?: number;
  bundleTokenSource?: string;
  bundleDiagReason?: string;
  bundleDiagWarnings?: string[];
  bundleBlockSignature?: string;
  bundleAppSignature?: string;
  bundleHasInferredPrices?: boolean;
}

/** The full form-side patch a BundleModel produces: the render
 *  fields (tiers + widget chrome, in the form's string-typed tier
 *  shape) plus every detection field. The editor applies it with a
 *  single onPatch, so a paste-recovery upgrades the bundle and its
 *  gate flags together and touches nothing else on the form. */
export interface BundleFormPatch extends BundleDetectionFields {
  bundleTiers: {
    qty: string;
    label: string;
    discountPct: string;
    subtitle: string;
    discountBadge: string;
    highlightBadge: string;
    price: string;
    compareAtPrice: string;
    unitSuffix: string;
    giftBar: string;
    nestedVariants: string[];
    selected: boolean;
    inferredPrice: boolean;
    priceConfirmed: boolean;
  }[];
  bundleHeader: string;
  bundleAccent: string;
  bundleSelectedBg: string;
  bundleBadgeBg: string;
  bundleBadgeColor: string;
  bundleBadgeStyle: "floating" | "inline";
  bundleRadius: number;
  bundleLayout: "stack" | "grid";
  bundleFallbackHtml: string;
  bundlePreset: BundlePreset | undefined;
  bundlePriceLayout: "stacked" | "inline";
  bundleDetectionSource: BundleDetectionSource;
  bundleDetectionConfidence: number;
  bundleGateStatus: BundleGateStatus;
  bundleArchetype: BundleArchetype;
  bundleRenderTier: 0 | 1 | 2 | 3;
  bundleTokenSource: string;
  bundleDiagReason: string;
  bundleDiagWarnings: string[];
  bundleBlockSignature: string;
  bundleAppSignature: string;
  bundleHasInferredPrices: boolean;
}

export function bundleFormPatchFromModel(model: BundleModel): BundleFormPatch {
  const t = model.tokens;
  return {
    bundleTiers: model.tiers.slice(0, 5).map((tier) => ({
      qty: String(tier.qty || 1),
      label: tier.title,
      discountPct: String(tier.discountPct || 0),
      subtitle: tier.subtitle,
      discountBadge: tier.discountBadge,
      highlightBadge: tier.highlightBadge,
      price: tier.price,
      compareAtPrice: tier.compareAtPrice,
      unitSuffix: tier.unitSuffix,
      giftBar: tier.giftBar,
      nestedVariants: [...tier.nestedVariants],
      nestedVariantGroups: tier.nestedVariantGroups
        ? tier.nestedVariantGroups.map((g) => ({ options: [...g.options], selected: g.selected }))
        : undefined,
      selected: tier.selected,
      inferredPrice: tier.inferredPrice === true,
      priceConfirmed: tier.priceConfirmed === true,
    })),
    bundleHeader: model.header,
    bundleAccent: t.accent,
    bundleSelectedBg: t.selectedBg,
    // The token defaults are the renderer's own defaults; the form
    // stores "" for them (same convention as the analyzer wiring).
    bundleBadgeBg: t.badgeBg === "#1c1c1e" ? "" : t.badgeBg,
    bundleBadgeColor: t.badgeColor === "#ffffff" ? "" : t.badgeColor,
    bundleBadgeStyle: t.badgeStyle,
    bundleRadius: t.radiusPx,
    bundleLayout: model.layout,
    bundleFallbackHtml: model.renderTier === 2 ? model.fallbackHtml : "",
    bundlePreset: model.preset || undefined,
    bundlePriceLayout: t.priceLayout,
    bundleDetectionSource: model.detection_source,
    bundleDetectionConfidence: model.detection_confidence,
    bundleGateStatus: model.gate_status,
    bundleArchetype: model.archetype,
    bundleRenderTier: model.renderTier,
    bundleTokenSource: model.diagnostics.tokenSource,
    bundleDiagReason: model.diagnostics.reason,
    bundleDiagWarnings: [...model.diagnostics.warnings],
    bundleBlockSignature: model.diagnostics.blockSignature,
    bundleAppSignature: model.diagnostics.appSignature,
    bundleHasInferredPrices: model.tiers.some(
      (tier) => tier.inferredPrice === true && tier.priceConfirmed !== true,
    ),
  };
}

/** Rebuild the diagnostic-card model from a form's persisted
 *  fields (the card only reads diagnostics + detection provenance;
 *  tiers/tokens ride along from the form's render fields so the
 *  model stays well-formed). */
export function bundleDiagnosticModel(
  form: BundleFormShape & BundleDetectionFields,
): BundleModel {
  const data = bundleDataFromForm(form);
  const reason = form.bundleDiagReason ?? "";
  return {
    bundle_id: "",
    source_url: "",
    source_page_type: "product",
    detection_source:
      (form.bundleDetectionSource as BundleDetectionSource) || "none",
    detection_confidence: form.bundleDetectionConfidence ?? 0,
    gate_status: (form.bundleGateStatus as BundleGateStatus) || "pass",
    archetype: (form.bundleArchetype as BundleArchetype) || "unknown",
    preset: data.preset,
    layout: data.layout,
    selection_mode: "single",
    subscription_layer: false,
    renderTier: 3,
    header: data.header,
    tiers: [],
    tokens: data.tokens,
    currency: data.currency,
    fallbackHtml: "",
    diagnostics: {
      warnings: [...(form.bundleDiagWarnings ?? [])],
      reason,
      appSignature: form.bundleAppSignature ?? "",
      fetchStatus: reason === "fetch_blocked" ? "blocked" : "ok",
      httpStatus: 0,
      blockSignature: form.bundleBlockSignature ?? "",
      tokenSource:
        (form.bundleTokenSource as BundleDiagnostics["tokenSource"]) || "",
      statefulControls: reason.startsWith("stateful_control:")
        ? [reason.slice("stateful_control:".length)]
        : [],
    },
    secondary_surfaces: [],
  };
}

/** Swatch → tier variant-line sync (shared logic): rewrite the
 *  "<label>: <value>" segment of a nested-variant line to the
 *  picked color name, preserving surrounding spacing and the
 *  rest of the line ("#1 — Color: Orange · Size: XS" → "…Color:
 *  Black · Size: XS"). String-based, no regex — the SAME
 *  algorithm the exported fragment's serialized script runs
 *  (exporter.ts); this pure form backs the React renderer
 *  (BundleRenderer) and the unit tests. A line without the
 *  label, or with an empty value segment, is returned as-is. */
export function syncNestedVariantColor(
  line: string,
  label: string,
  name: string,
): string {
  if (!label || !name) return line;
  const needle = `${label}:`.toLowerCase();
  const i = line.toLowerCase().indexOf(needle);
  if (i < 0) return line;
  const v = i + needle.length;
  let end = line.indexOf("·", v);
  if (end < 0) end = line.length;
  const seg = line.slice(v, end);
  const trimmed = seg.trim();
  if (!trimmed) return line;
  return line.slice(0, v) + seg.replace(trimmed, name) + line.slice(end);
}
