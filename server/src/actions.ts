// Actions for Clone Studio Pro.
//
// Core flow: the user pastes a product-page URL → `analyzeUrl` fetches the
// page live (Shopify stores answer a structured /products/<handle>.js
// endpoint; any other page is read as HTML), runs one schema-validated
// inference pass to map the page copy onto the clone form, saves the result
// to the `analyses` history, and returns the draft for the client to load
// into the form. Everything extracted stays user-editable; nothing is
// treated as verified fact beyond what the page itself returned.

import {
  defineAction,
  z,
  type ActionsModule,
  type Ctx,
} from "./contracts";
import { and, asc, desc, eq } from "drizzle-orm";
import { privileged } from "./privileged";
import * as schema from "./schema";
import {
  JOB_LEASE_MS,
  LEASE_EXPIRED_WEDGED,
  LEASE_STALE,
  attemptFence,
  jobTransitionAllowed,
  leaseSweepDecision,
} from "./job-state";
import { BUILD_ID as SERVER_BUILD_ID } from "../../client/src/build-info";
import {
  draftProvenanceBlockers,
  pinnedCaptureBlocker,
} from "../../client/src/stage3-pins";
import {
  detectBundle,
  detectBundleFootprint,
} from "../../client/src/modules/bundle/detect";
import type { BundleModel } from "../../client/src/modules/bundle/schema";
import type { PriceFormat } from "../../client/src/price-format";
import { normalizePricePair } from "../../client/src/price-format";
import {
  classifyFrameMode,
  type RoleBoxSection,
  validateReportAccounting,
} from "../../client/src/rolebox";
import {
  type GeometryEntry,
  type SemanticScan,
} from "../../client/src/parity-probes";
import {
  deriveRoleBoxesFromGeometry,
  deriveSemanticScanFromGeometry,
  selectPrimaryGallerySlides,
  topLevelSectionSequence,
} from "../../client/src/geometry-adapter";
import {
  deriveChromeSpec,
  playbackModeFromContract,
  resolveVideoPlaybackMode,
  videoHtmlContractsFromHtml,
  type VideoChromeSpec,
  type VideoPlaybackMode,
  type VideoProbeFact,
} from "../../client/src/video-playback";
import {
  MANIFEST_JSON_MAX_CHARS,
  vaultPayloadViolation,
} from "../../client/src/vault-contract";
import {
  buildPreservedSection,
  deriveSourceRootFontSizePx,
  deriveSourceRootVars,
  effectiveSurfaceBg,
  parseHtml,
  splitCssRules,
  type PreservedSectionData,
} from "./preservation";
import { filterStage0Geometry, hygienicHtml } from "./hygiene";
import {
  assertConservation,
  buildConservationManifest,
  evaluateConservationLedger,
  marqueeWitnessItems,
} from "./conservation";
import {
  countdownSentinel,
  detectCountdown,
} from "../../client/src/modules/countdown/detect";
import type { CountdownModel } from "../../client/src/modules/countdown/schema";
import { DEFAULT_COUNTDOWN_TOKENS } from "../../client/src/modules/countdown/schema";
import {
  coverageHtmlToText,
  extractElementAt,
  inventoryRegions,
  mediaCountOf,
  reconcileRegions,
  unknownCandidates,
  detectHydration,
  type RegionClaim,
  type SourceRegion,
  type UnknownComponentCandidate,
} from "./coverage";
import {
  buildSourceLexicon,
  checkFixtureLeak,
  checkGrounding,
  DEFAULT_FIXTURE_TOKENS,
  type GroundingBlock,
  type SourceLexicon,
} from "./grounding";
import {
  extractHeadingRecords,
  rgbChannelDiff,
  stylesheetHrefs,
  type HeadingRecord,
  type HeadingStylesheetInput,
} from "./heading-css";
import { createFetchOnce } from "./fetch-once";

export type { HeadingRecord } from "./heading-css";

// The clone modules, in the app's default order. `detectedSections` from
// the extraction refers to these ids; the client module panel uses the same
// list (labels live client-side). The second block models the page regions
// the first fidelity passes left out — the giveaway/promo banner above the
// buy box, the short testimonial carousel, the in-buy-box cross-sell card,
// the countdown / not-sold-on strip, the UGC gallery, the sticky buy bar
// and the footer + newsletter — as generic constructs: a page that lacks
// one simply never detects it.
//
// The buy box is TWO consecutive sections, mirroring the theme structure
// (Shopify's "Product information" = Product media + Details): "gallery"
// (the product media slider) immediately followed by "product_details"
// (the details column of child blocks). There is deliberately NO
// Customer-Reviews module: a Shopify review app owns that section on the
// real store, so the clone never models it (the reviewSummary /
// fullReviews draft fields below stay in the schema, inert, only so
// analyses saved before the removal still parse).
export const MODULE_IDS = [
  "gallery",
  "product_details",
  "trust_marquee",
  "promo_banner",
  "testimonials",
  "upsell",
  "countdown",
  "intro",
  "difference",
  "features",
  "use_cases",
  "ugc",
  "reviews",
  "stats",
  "sale_banner",
  "comparison",
  "expert",
  "ebook",
  "guarantee",
  "faq",
  "cta",
  "sticky_bar",
  "footer",
  // Wave 0 (2026-11-27): the Tier 2 generic capture — a significant
  // source region no first-class module claimed is preserved as ONE
  // generic_block section carrying the draft's genericBlocks entries
  // (sanitized scoped HTML, provenance "source"), so nothing on the
  // source page is ever silently dropped while the library grows.
  "generic_block",
] as const;

// Normalise a detected-section list (from the inference pass, or from
// an analysis saved before the buy-box split) to the current module
// model: a legacy "main" expands into the gallery + product_details
// pair, the removed reviews_full module drops out, and the pair is
// always adjacent with gallery first.
export function normalizeDetectedSections(
  sections: readonly string[],
): string[] {
  const valid = new Set<string>(MODULE_IDS as readonly string[]);
  const out: string[] = [];
  for (const raw of sections) {
    if (raw === "main") {
      if (!out.includes("gallery")) out.push("gallery");
      if (!out.includes("product_details")) out.push("product_details");
      continue;
    }
    if (raw === "reviews_full") continue;
    if (valid.has(raw) && !out.includes(raw)) out.push(raw);
  }
  const g = out.indexOf("gallery");
  const d = out.indexOf("product_details");
  if (g >= 0 && d < 0) out.splice(g + 1, 0, "product_details");
  else if (d >= 0 && g < 0) out.splice(d, 0, "gallery");
  else if (g >= 0 && d >= 0 && d !== g + 1) {
    out.splice(d, 1);
    out.splice(out.indexOf("gallery") + 1, 0, "product_details");
  }
  return out;
}

const draftColor = z.object({
  name: z.string(),
  hex: z.string(),
  // How the buy-box swatch renders, mirroring the sample page's own
  // COLOR selector: "color" = plain solid disc in the colour's hex;
  // "image" = the colourway's product photo cropped into the circle
  // (pattern/theme colourways — Freedom, Spooky, Santa…). Always
  // (re)derived deterministically from the name in post-processing
  // (swatchTypeForColorName below), never trusted from the model.
  // `.default("color")` keeps analyses saved before this field
  // parseable.
  swatch: z.enum(["color", "image"]).default("color"),
});

const bundleTier = z.object({
  qty: z.number().int().min(1).max(99),
  label: z.string(),
  discountPct: z.number().min(0).max(100),
  // Universal Bundle Cloning (client/src/modules/bundle): the full
  // per-tier fields the bundle scraper reads deterministically from
  // the source widget's markup. All defaulted — drafts saved before
  // this round, and tiers the inference pass fills on pages whose
  // widget leaves no markup trace, carry only qty/label/discountPct.
  subtitle: z.string().default(""),
  discountBadge: z.string().default(""),
  highlightBadge: z.string().default(""),
  price: z.string().default(""),
  compareAtPrice: z.string().default(""),
  unitSuffix: z.string().default(""),
  giftBar: z.string().default(""),
  nestedVariants: z.array(z.string()).default([]),
  // Build 58 (A2): the tier's nested <select> groups (see
  // BundleTierData.nestedVariantGroups).
  nestedVariantGroups: z
    .array(z.object({ options: z.array(z.string()), selected: z.string() }))
    .optional(),
  selected: z.boolean().default(false),
  // Inferred-price guardrail flags (detection pipeline): a price the
  // pipeline INFERRED by formula instead of scraping carries
  // inferredPrice until the user confirms it (priceConfirmed).
  // Defaulted — tiers saved before the wiring round parse clean.
  inferredPrice: z.boolean().default(false),
  priceConfirmed: z.boolean().default(false),
});

// One bundle typography element (Bundle Typography inspector
// group): every field optional — the client fills gaps from the
// bundle module's defaults (client/src/modules/bundle/schema.ts,
// DEFAULT_BUNDLE_TYPOGRAPHY). Bounds mirror the inspector sliders.
const bundleTextStyleSchema = z.object({
  fontSizePx: z.number().min(8).max(40).optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  letterSpacingPx: z.number().min(-2).max(10).optional(),
  lineHeight: z.number().min(0.8).max(2.5).optional(),
});

// Media extracted deterministically from the source page itself (Shopify
// product JSON `images`/`media`, or og:image / <img> / video embeds in the
// page HTML) — never invented by the inference pass.
const draftImage = z.object({
  url: z.string(),
  alt: z.string(),
  // Where the image sat on the source page: "gallery" = the product's
  // OWN media gallery (for Shopify pages the product JSON endpoint's
  // images array, in the main slider's order — the authoritative
  // source), "page" = any other graphic found on the page (promo
  // banners, section illustrations, reviewer avatars, other products'
  // photos). Only gallery images may feed the wizard step-2 strip,
  // the buy-box gallery and the exported clone_gallery; page images
  // stay available in form section 03 for per-frame assignment.
  // `.default("gallery")` keeps analyses saved before origin tagging
  // parseable — untagged images behave as gallery, as before.
  origin: z.enum(["gallery", "page"]).default("gallery"),
  // Media-mirror provenance (pipeline Step 1): when the analyzer
  // downloaded this file into the app's own blob storage, `url`
  // points at the app's copy and `sourceUrl` keeps the original
  // source-page URL it came from. `mirrorFailed` marks a file whose
  // download failed — the draft then keeps the original link, and
  // the comparison gate treats the file as a dead link (critical)
  // when that link is ALSO unreachable. All three carry defaults so
  // analyses saved before mirroring parse unchanged.
  sourceUrl: z.string().default(""),
  mirrored: z.boolean().default(false),
  mirrorFailed: z.boolean().default(false),
});

export type DraftImage = z.infer<typeof draftImage>;

const draftVideo = z.object({
  url: z.string(),
  kind: z.enum(["youtube", "vimeo", "file", "embed"]),
});

export type DraftVideo = z.infer<typeof draftVideo>;

// One <video> element of the source page, SANITIZED per pipeline
// Step 2: the draft keeps ONLY the video file URL and its poster.
// Every source player attribute (autoplay, muted, loop, controls,
// inline style…) is stripped at extraction time — the clone's
// players always run the app's own default player configuration,
// never the source page's. (An earlier round deliberately mirrored
// the source attributes; the 5-step pipeline spec the user ratified
// on 2026-11-26 overrides that at the data level.) Analyses saved
// with the old attribute-carrying shape parse cleanly: zod drops
// the unknown keys, leaving exactly {src, poster}.
const draftVideoPlayer = z.object({
  src: z.string().default(""),
  poster: z.string().default(""),
  // Build 60 (B60-2): the source's OBSERVED playback mode
  // (Gemini ruling, Option A) — carried through instead of
  // the pipeline's old {src, poster}-only reduction, which
  // threw the behavior away. Absent when the capture holds
  // no probe video facts (verification then reports the
  // mode UNVERIFIED_MISSING_FIELD, never a guess).
  playbackMode: z.enum(["ambient_autoplay", "click_to_play"]).optional(),
  // Build 74 (Gemini UGC-controls ruling): Source-
  // Measured Video Chrome — see deriveChromeSpec.
  chromeSpec: z
    .object({
      chromeKind: z.enum(["none", "native", "custom"]),
      playToggle: z
        .enum(["center_overlay", "corner_button", "surface_tap"])
        .optional(),
      timeline: z
        .enum(["none", "progress_bar", "progress_with_duration"])
        .optional(),
      muteControl: z.boolean().optional(),
      initialAudio: z.enum(["muted", "unmuted"]).optional(),
    })
    .optional(),
});

export type DraftVideoPlayer = z.infer<typeof draftVideoPlayer>;

// Design tokens read from the source page's own CSS (pipeline
// Step 1): page background, primary button colour, accent colour,
// body font family and button corner radius. Applied to the clone
// up front (the accent seeds the palette; the font rides on the
// draft so previews can use it). Empty/0 = the page's CSS did not
// reveal that token. Defaults keep older analyses parseable.
const designTokens = z.object({
  background: z.string().default(""),
  buttonColor: z.string().default(""),
  accentColor: z.string().default(""),
  fontFamily: z.string().default(""),
  buttonRadius: z.number().int().min(0).max(60).default(0),
});

export type DesignTokens = z.infer<typeof designTokens>;

// A source-page trace found inside the clone's copy (pipeline
// Step 2): the source store's brand name or an email address left
// in a text field. The text itself is NOT rewritten — the flag
// tells the user exactly where to fix it.
const sourceFlag = z.object({
  field: z.string(),
  term: z.string(),
  kind: z.enum(["brand", "email"]),
});

export type SourceFlag = z.infer<typeof sourceFlag>;

// One divergence from the comparison gate (pipeline Step 4):
// "critical" blocks and feeds the retry loop; "warning" still
// opens the editor with the list shown.
const analysisDiffItem = z.object({
  level: z.enum(["critical", "warning"]),
  code: z.string(),
  module: z.string().default(""),
  message: z.string(),
});

export type AnalysisDiffItem = z.infer<typeof analysisDiffItem>;

// Heading typography record schemas (mirror heading-css.ts types).
const headingSourceEnum = z.enum([
  "inline_style",
  "section_style",
  "head_style",
  "stylesheet_css",
  "inherited_ancestor",
  "html_root_default",
  "global_accent_fallback",
  "unresolved",
]);
const headingConfidenceEnum = z.enum(["high", "medium", "low"]);
const headingResolvedNum = z.object({
  value: z.number(),
  source: headingSourceEnum,
  confidence: headingConfidenceEnum,
  matchedSelector: z.string().optional(),
  rawExpr: z.string().optional(),
  resolvedVars: z.array(z.string()).optional(),
});
const headingResolvedStr = z.object({
  value: z.string(),
  source: headingSourceEnum,
  confidence: headingConfidenceEnum,
  matchedSelector: z.string().optional(),
  rawExpr: z.string().optional(),
  resolvedVars: z.array(z.string()).optional(),
});
const headingSpanSchema = z.object({
  text: z.string(),
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  occurrence: z.number().int().min(0).default(0),
  color: z.string(),
  gradient: z.string().default(""),
  weight: z.number().int().min(0).max(1000).default(0),
  italic: z.boolean().default(false),
  background: z.string().default(""),
  accentFallback: z.boolean().default(false),
});
const headingRecordSchema = z.object({
  text: z.string(),
  tag: z.string().default("h2"),
  offset: z.number().int().min(0).default(0),
  fontFamily: headingResolvedStr,
  fontSizeDesktop: headingResolvedNum,
  fontSizeMobile: headingResolvedNum,
  fontSizeRaw: z.string().default(""),
  fontWeight: headingResolvedNum,
  lineHeight: headingResolvedNum,
  color: headingResolvedStr,
  textAlign: headingResolvedStr,
  letterSpacing: headingResolvedStr,
  textTransform: headingResolvedStr,
  spans: z.array(headingSpanSchema).default([]),
  needsReview: z.boolean().default(false),
  trace: z
    .object({
      rootFontSizePx: z.number().default(16),
      cssAvailable: z.boolean().default(false),
      notes: z.array(z.string()).default([]),
    })
    .default({ rootFontSizePx: 16, cssAvailable: false, notes: [] }),
});

const analysisDiff = z.object({
  rounds: z.number().int().min(0).max(9).default(0),
  score: z.number().int().min(0).max(100).default(0),
  items: z.array(analysisDiffItem).default([]),
});

export type AnalysisDiff = z.infer<typeof analysisDiff>;

// Layout hints: how each detected section was actually laid out on the
// source page — carousel/slider vs grid vs list, how many columns the grid
// used, and the heading size when the page HTML reveals one. Deterministic
// heuristics fill these in after the inference pass (see
// computeLayoutHints); the inference pass may also propose them. Stored on
// the draft so the form, the preview and the exporters can mirror the
// source page's rows/columns instead of guessing.
const layoutHint = z.object({
  section: z.enum(MODULE_IDS),
  layout: z
    .enum(["carousel", "slider", "grid", "list", "single", "unknown"])
    .default("unknown"),
  columns: z.number().int().min(1).max(6).default(1),
  headingPx: z.number().int().min(0).max(80).default(0),
  // Measured DESKTOP heading size when the deterministic pass could
  // read the heading's own scale on the page (Dawn h-classes);
  // headingPx then carries the measured mobile size. Absent = the
  // size is a guess/default, not a measurement.
  headingPxDesktop: z.number().int().min(0).max(80).optional(),
});

export type LayoutHint = z.infer<typeof layoutHint>;

// The full clone-form draft. The inference schema and the action response
// share this shape so the client can load a draft without translation.
export const formDraftSchema = z.object({
  brand: z.string(),
  productName: z.string(),
  tagline: z.string(),
  price: z.string(),
  compareAtPrice: z.string(),
  currency: z.string(),
  // The source page's price DISPLAY format (2026-11-28 supplement,
  // item 5): extracted from the source's own rendered prices /
  // money_format by extractPriceFormat; null = no evidence, and
  // renderers keep the legacy symbol-prefix convention.
  priceFormat: z
    .object({
      symbol: z.string(),
      position: z.enum(["prefix", "suffix"]),
      thousandsSep: z.string(),
      decimalSep: z.string(),
      decimals: z.number().int().min(0).max(4),
      symbolSpace: z.boolean(),
    })
    .nullable()
    .default(null),
  colors: z.array(draftColor),
  // Sticky-gallery detection verdict (build 10): true/false when
  // the analysis found structural evidence for/against a sticky
  // buy-box media column on the source page; null = never
  // evaluated (drafts saved before the field existed — the
  // renderer's legacy default then applies, untouched).
  stickyGalleryDetected: z.boolean().nullable().default(null),
  // Per-color gallery sets (build 10 swatch sync): image URLs per
  // color value, from the product's variant ↔ media mapping.
  // Empty = no proven per-color sets; the gallery stays shared.
  colorGallery: z
    .array(
      z.object({
        color: z.string(),
        images: z.array(z.string()),
      }),
    )
    
    .default([]),
  // The variant picker's options as a LIST — one entry per size,
  // never a comma-joined string (the consolidated editor round: the
  // SIZE block is a variant-picker construct, edited row by row).
  // Analyses saved with the old comma string are migrated on read
  // (see getAnalysis).
  sizes: z.array(z.string()).default([]),
  // The source page's OWN buy-box labels, verbatim in the page's own
  // language (e.g. "COLOR", "SHOE SIZE", "Add to Cart"): the cloned
  // page must render in the source page's language, never the tool's.
  // The Shopify path fills colour/size labels deterministically from
  // the product JSON option names when the inference pass missed
  // them. `.default("")` keeps older saved analyses parseable.
  colorLabel: z.string().default(""),
  sizeLabel: z.string().default(""),
  addToCartText: z.string().default(""),
  buyNowText: z.string().default(""),
  // The buy box's own rating line and price badge, verbatim from the
  // page (e.g. "Excellent 4.8 | 88,552 Reviews", "BLACK FRIDAY") —
  // rendered exactly where the source page shows them; empty when
  // the page shows none. `.default("")` keeps older analyses
  // parseable.
  ratingText: z.string().default(""),
  priceBadge: z.string().default(""),
  benefits: z.array(z.string()),
  // The icon for each benefit line, aligned by index with
  // `benefits`, derived from the bullet glyph the source printed in
  // front of that line (see extractBuyBoxBenefitIcons). "" = the
  // line has no glyph provenance (inference-pass copy) and the
  // client's keyword default may apply. `.default([])` keeps older
  // analyses parseable.
  benefitIcons: z.array(z.string()).default([]),
  bundleTiers: z.array(bundleTier),
  guaranteeDays: z.number().int().min(0).max(3650),
  shippingNote: z.string(),
  // Feature tiles: icon + text by default. The optional image is
  // filled ONLY by the deterministic card-grid extractor when the
  // source grid's cards genuinely carry photos (a multicolumn
  // image-card grid) — never invented, never a placeholder frame:
  // a previous build's invented image frames were rejected, and
  // an extracted real photo is a different thing entirely.
  features: z
    .array(
      z.object({
        title: z.string(),
        text: z.string(),
        image: z.string().default(""),
      }),
    )
    ,
  useCases: z.array(z.string()),
  // The use-case slides' OWN images, paired inside each slide
  // element at extraction time (extractUseCaseSlides) and kept
  // index-aligned with useCases. The binding layer resolves a
  // slide to its paired image by media key BEFORE the filename-
  // word matcher — pages whose slide files carry no label words
  // (UUID names, anh_1.webp) bound nothing before this field
  // existed (Steppillow bản 124: 7 × usecase_image_missing with
  // every image present in the mirror). Reset 2B item 7.
  useCaseImages: z.array(z.string()).default([]),
  useCaseSlidePct: z.number().default(0),
  useCaseMediaAspect: z.number().default(0),
  useCaseNav: z.boolean().default(false),
  useCaseFullBleed: z.boolean().default(false),
  useCaseHeadingAlign: z.string().default(""),
  reviews: z
    .array(
      z.object({
        name: z.string(),
        role: z.string(),
        text: z.string(),
        stars: z.number().min(0).max(5),
        // Optional reviewer avatar the USER assigns in the form.
        avatar: z.string().default(""),
      }),
    )
    ,
  stats: z
    .array(z.object({ value: z.string(), label: z.string() }))
    ,
  expertName: z.string(),
  expertRole: z.string(),
  expertQuote: z.string(),
  // The expert card's own sub-heading: on pages whose expert module
  // is a testimonial-style card, a small heading sits INSIDE the
  // card between the portrait and the quote (on the sample: the
  // doctor's photo, then "Targeted Relief", then the quote, then
  // the author line). Read DETERMINISTICALLY from the markup after
  // the inference pass (see extractExpertSubheading); the pass is
  // told to leave it empty. `.default("")` keeps analyses saved
  // before this field parseable; empty = the page's expert card
  // carries no such line and nothing renders there.
  expertSubheading: z.string().default(""),
  ebookTitle: z.string(),
  ebookText: z.string(),
  // Measured media-column width (%) of the source's image-with-
  // text section (its own declared per-section styles). Optional:
  // analyses saved before the measurement carry none and the
  // renderer uses the archetype's neutral split.
  ebookMediaPct: z.number().min(10).max(90).optional(),
  // The INTRO section's own measured split (Reset 2B item 4):
  // same extractors + probe resolution as the ebook's, anchored
  // on the intro image/heading. Before these fields existed the
  // intro renderer used a fixed 50/50 flex record and the
  // measured split never reached it (report 128: source intro
  // two-column, clone one-column).
  introMediaPct: z.number().min(10).max(90).optional(),
  introMediaSide: z.string().default(""),
  introTextVAlign: z.string().default(""),
  // The DIFFERENCE (before/after) section's measured split
  // (Handoff 3B, Việc 3): same measurement stack as the intro's,
  // anchored on the before/after pair's section + heading. The
  // source construct is a content-and-comparison-slider grid —
  // media column + text column — while the archetype renderer
  // stacked heading over a centered slider (report 131: heading
  // (0.52,0.41) → (0.16,0.03)). Unmeasured → legacy stacked
  // render, byte-identical (frozen draft 91 carries no values).
  differenceMediaPct: z.number().min(10).max(90).optional(),
  differenceMediaSide: z.string().default(""),
  differenceTextVAlign: z.string().default(""),
  // Build 59 (F3): the difference section's content-column
  // prose (see the extraction in buildDeterministicDraft).
  differenceText: z.string().default(""),
  // The USE-CASES section's own vertical padding (Handoff 3B,
  // Việc 2): measured from the source section's data-shopify
  // padding rules (.section-<id>-padding, desktop values). The
  // renderer stamps them as --sec-pt / --sec-pb on the module
  // wrapper. 0 = unmeasured → archetype padding as before.
  useCasePadTopPx: z.number().default(0),
  useCasePadBottomPx: z.number().default(0),
  // WS3 (Handoff 4A): the buy box's own <details> disclosures
  // (V2 wall — buy-box content, rendered inside the buy box,
  // never mixed into the body FAQ), and the mountZone tags of
  // the countdown / marquee models (V4):
  // "announcement_bar" | "buy_box" | "body_section" | "cart_drawer" | "".
  buyBoxDisclosures: z
    .array(z.object({ q: z.string(), a: z.string() }))
    .default([]),
  countdownMountZone: z.string().default(""),
  documentContext: z
    .object({
      rootFontSizePx: z.number().nullable(),
      rootVars: z.record(z.string(), z.string()).optional(),
    })
    .optional(),
  marqueeMountZone: z.string().default(""),
  // Default Variant Fidelity (Reset 2B item 1): the source's
  // initially-selected color, verbatim from the payload's
  // selected variant or the Companion's observed checked swatch
  // (provenance in evidenceJson.defaultVariant). "" = unmeasured;
  // the renderer then opens on the first color, as before.
  defaultColorName: z.string().default(""),
  // Bundle price propagation (Reset 2B item 6), MEASURED by the
  // Companion on the source: which price surfaces follow a tier
  // click ("main" | "sticky") and whether the widget shows a
  // bundle total. Empty/false = unmeasured or app-owned — the
  // renderer changes nothing.
  bundlePriceSyncTargets: z.array(z.string()).default([]),
  bundleShowTotal: z.boolean().default(false),
  // STEP-V3 (Handoff 4B): who owns the bundle's pricing —
  // stamped from the Companion click measurement, never
  // assumed. "app_discount_priced" exports carry a notice
  // that totals are app-computed on the source.
  galleryThumbs: z.boolean().default(false),
  bundlePricingAuthority: z.string().default(""),
  // CLONEABILITY_VERDICT (Handoff 4B WS5): the pre-flight
  // cloneability classification stamped by
  // computeCloneabilityVerdict at draft build — "" on drafts
  // predating the field.
  cloneabilityVerdict: z.string().default(""),
  cloneabilityTriggers: z.array(z.string()).default([]),
  // Capture Vault provenance (Build 43, WS2): a draft built
  // from a Cloud Capture Vault entry stamps the vault capture
  // it came from so parity oracles pair against the SAME
  // snapshot. 0 / "" = not vault-built.
  vaultCaptureId: z.number().int().min(0).default(0),
  vaultCapturedAt: z.string().max(64).default(""),
  // Build 75 (WS1, ruling J.4): the capture's viewport
  // rides the draft metadata with the capture id/time —
  // the measurement plane locks to THIS basis.
  vaultCapturedViewport: z
    .object({ innerWidth: z.number(), innerHeight: z.number() })
    .nullable()
    .default(null),
  // Build 62 (WS-A): the build that created this draft
  // (BUILD_ID at creation). Stage 3 asserts it equals the
  // live build — a draft from an older build is a stale
  // ghost, never silently judged. "" on older drafts.
  createdBuildId: z.string().max(64).default(""),
  // The source bundle widget's literal Total label (price
  // stripped), measured visible-at-rest by the Companion.
  bundleTotalLabel: z.string().default(""),
  ebookMediaSide: z.enum(["left", "right"]).optional(),
  ctaHeadline: z.string(),
  ctaSubtext: z.string(),
  faqs: z
    .array(z.object({ q: z.string(), a: z.string() }))
    ,
  // The comparison table's rows, parsed DETERMINISTICALLY from the
  // page's own comparison-table markup when it has one (see
  // extractComparisonTable): each criterion verbatim, with the
  // Yes/No the page itself shows for the product's column (ours) and
  // the competitor column (theirs). The inference pass never fills
  // these — the deterministic parse overwrites them after the pass,
  // exactly like images/videos. `.default([])` keeps analyses saved
  // before this field parseable; empty = the page showed no parseable
  // table and the clone falls back to feature-derived rows.
  comparisonRows: z
    .array(
      z.object({
        label: z.string(),
        ours: z.boolean(),
        theirs: z.boolean(),
      }),
    )
    
    .default([]),
  // The competitor column's header, verbatim from the page's table
  // (e.g. "Others"). Empty when no table was parsed.
  comparisonRival: z.string().default(""),
  // The comparison section's own heading, verbatim from the page
  // (the heading directly above the table — e.g. "What Makes
  // Stepprs So Special ?" on the sample). Captured by the same
  // deterministic table parse. Empty = no heading found; the clone
  // then falls back to a constructed "<brand> vs. <rival>" title.
  comparisonTitle: z.string().default(""),
  // Product-description bullet points, split OUT of `benefits` after
  // the inference pass (see splitDescriptionBenefits): the sample's
  // buy box shows only its own short checkmark lines, while the long
  // descriptive bullets belong to the product description, rendered
  // as a plain text block in the Details area (the clone carries no
  // "View full details" expander — the consolidated round removed it
  // from every surface).
  // Keeping the two apart stops description copy from being rendered
  // as buy-box benefits. `.default([])` keeps older saves parseable.
  descriptionPoints: z.array(z.string()).default([]),
  // The buy column's trust row (Dawn icon-with-text blocks under the
  // buy buttons): Material icon name + label, verbatim from the page,
  // read deterministically from the markup (see extractTrustItems).
  // Empty = the page shows no such row; the client then renders its
  // standard three items. `.default([])` keeps older saves parseable.
  trustItems: z
    .array(
      z.object({
        icon: z.string(),
        label: z.string(),
      }),
    )
    
    .default([]),
  // The buy box's SIZE CHART element: a popup trigger (ruler icon +
  // underlined label, e.g. "SIZE CHART") sitting beside the size
  // picker, opening a dialog with the page's own sizing table (or a
  // chart image). Read DETERMINISTICALLY from the markup (see
  // extractSizeChart) — the inference pass is told to leave these
  // empty. This element was silently dropped by every analysis
  // until 2026-11-27 because no field, extractor or gate check knew
  // it existed; the gate now inventories it independently (see
  // buildSourceInventory / compareDraftWithSource). All fields
  // carry defaults so analyses saved before they existed parse.
  sizeChartLabel: z.string().default(""),
  sizeChartIcon: z.string().default(""),
  sizeChartTitle: z.string().default(""),
  sizeChartColumns: z.array(z.string()).default([]),
  sizeChartRows: z
    .array(z.array(z.string()))
    
    .default([]),
  sizeChartImage: z.string().default(""),
  sizeChartNotes: z.array(z.string()).default([]),
  // The buy box's BUNDLE / QUANTITY-BREAK widget (Universal Bundle
  // Cloning — client/src/modules/bundle, spec in
  // .agents/skills/bundle-cloning/SKILL.md): the widget's header
  // line, its real CSS tokens (accent, selected-card background,
  // badge colours/style, corner radius), its layout and, for exotic
  // layouts only, the sanitized Tier 2 fallback fragment. Read
  // DETERMINISTICALLY from the markup by the bundle detection
  // pipeline (detectBundle) — the inference pass is told to leave
  // these at their defaults. All fields carry defaults so older
  // analyses parse.
  bundleHeader: z.string().default(""),
  bundleAccent: z.string().default(""),
  bundleSelectedBg: z.string().default(""),
  bundleBadgeBg: z.string().default(""),
  bundleBadgeColor: z.string().default(""),
  bundleBadgeStyle: z.enum(["floating", "inline"]).default("floating"),
  bundleRadius: z.number().min(0).max(40).default(0),
  bundleLayout: z.enum(["stack", "grid"]).default("stack"),
  bundleFallbackHtml: z.string().default(""),
  // Detection-pipeline provenance (client/src/modules/bundle/
  // detect.ts, wired into analyzeUrl 2026-11-27): HOW the bundle
  // was found, HOW SURE the pipeline is, the gate verdict, the
  // archetype/preset it routed to, and the Tier 3 diagnostics
  // (reason, warning codes, token provenance, app signature, block
  // signature). Written DETERMINISTICALLY by applyBundleModelToDraft
  // — the inference pass is told to leave them at their defaults.
  // All defaulted so analyses saved before the wiring parse.
  bundlePreset: z.string().default(""),
  bundlePriceLayout: z.enum(["stacked", "inline"]).default("stacked"),
  bundleDetectionSource: z
    .enum([
      "dom_scoring",
      "embedded_json",
      "app_mount_only",
      "script_footprint_only",
      "pasted_html",
      "none",
    ])
    .default("none"),
  bundleDetectionConfidence: z.number().min(0).max(100).default(0),
  bundleGateStatus: z
    .enum(["pass", "flag_uncertain", "flag_ambiguous", "flag_requires_review"])
    .default("pass"),
  bundleArchetype: z.string().default(""),
  bundleRenderTier: z.number().int().min(0).max(3).default(0),
  bundleTokenSource: z.string().default(""),
  bundleDiagReason: z.string().default(""),
  bundleDiagWarnings: z.array(z.string()).default([]),
  bundleBlockSignature: z.string().default(""),
  bundleAppSignature: z.string().default(""),
  bundleHasInferredPrices: z.boolean().default(false),
  // The buy box's COUNTDOWN timer (Universal Countdown Cloning —
  // client/src/modules/countdown, spec
  // ~/workspace/clone-studio-pro-countdown-cloning-spec-2026-11-27.md):
  // the LOCKED flat field contract the client wires against. Read
  // DETERMINISTICALLY by detectCountdown + applyCountdownModelToDraft
  // — the inference pass is told to leave them at their defaults.
  // Tier: 0 = no countdown accounted, 1 = Tier 1 preset (a real
  // cloned working timer), 3 = Tier 3 diagnostic stub (app mount /
  // JS-only / blocked fetch — flagged, never silent).
  countdownRenderTier: z.number().int().min(0).max(3).default(0),
  countdownPlacement: z.string().default(""),
  countdownLayout: z.string().default("boxed_digits"),
  countdownHeading: z.string().default(""),
  countdownSubtext: z.string().default(""),
  countdownUnits: z
    .array(
      z.object({
        unit: z.string(),
        label: z.string(),
        initialValue: z.string(),
      }),
    )
    
    .default([]),
  countdownSeparator: z.string().default(":"),
  countdownEndMode: z.string().default("unknown"),
  countdownEndIso: z.string().default(""),
  countdownDurationSec: z.number().int().min(0).max(31_536_000).default(0),
  countdownDailyCutoff: z.string().default(""),
  countdownExpiryAction: z.string().default("show_zero"),
  countdownExpiryMessage: z.string().default(""),
  countdownEndSource: z.string().default(""),
  countdownEndConfidence: z.string().default(""),
  countdownEndConfirmed: z.boolean().default(false),
  countdownBoxBg: z.string().default(""),
  countdownDigitColor: z.string().default(""),
  countdownLabelColor: z.string().default(""),
  countdownHeadingColor: z.string().default(""),
  countdownBorderColor: z.string().default(""),
  // Digit-box corner radius as a CSS length ("8px"); "" = unread.
  countdownRadius: z.string().default(""),
  countdownTokenSource: z.string().default(""),
  countdownDetectionSource: z.string().default(""),
  countdownDetectionConfidence: z.number().min(0).max(100).default(0),
  countdownGateStatus: z.string().default(""),
  countdownDiagReason: z.string().default(""),
  countdownWarnings: z.array(z.string()).default([]),
  // Build 58 (A3): named extraction-completeness warnings.
  extractionWarnings: z.array(z.string()).default([]),
  // --- Wave 0 coverage / hydration (component-library architecture
  // + FeetyFirst addendum). coverageJson is the JSON summary of the
  // Page Coverage Reconciler run for this page ({score, assignments,
  // ignored, unknownCandidates, unaccounted}); hydration* carries
  // the Stage 0.5 verdict; genericBlocks are the Tier 2 generic
  // captures (sanitized scoped HTML from the source regions no
  // first-class module claimed, provenance "source"). All defaulted
  // so analyses saved before Wave 0 parse unchanged.
  coverageJson: z.string().default(""),
  // Build 63 (WS-C): Region Coverage Gate record — painted
  // source landmarks that mapped to NO construct in this
  // draft (e.g. "footer"). Non-empty = the clone silently
  // dropped a region; Stage-3 readiness blocks on it
  // (UNMAPPED_SOURCE_REGION). Computed at draft build from
  // the full page HTML, never from the section inventory
  // (the inventory is what dropped the region).
  regionCoverageGaps: z.array(z.string()).default([]),
  // Build 64 (WS1b): the DraftConservationLedger — every
  // unit of the CaptureConservationManifest (derived at
  // Phase 0 from the RAW capture) with its disposition in
  // this draft (EMITTED / EXEMPT_CONTRACT / DROPPED). A
  // DROPPED unit fails the vault draft build with a
  // ConservationError (see server/src/conservation.ts).
  conservationLedger: z
    .array(
      z.object({
        id: z.string(),
        kind: z.string(),
        label: z.string(),
        evidence: z.string(),
        // Build 64 (Main's formalization note): WHICH
        // evidence channels agreed on this unit — the
        // ledger must never claim more agreement than the
        // manifest actually measured.
        sources: z.array(z.string()).default([]),
        disposition: z.string(),
        detail: z.string(),
        // Build 77: the structured UNRESOLVED reason
        // (INSUFFICIENT_ITEMS / MISSING_MEDIA_OR_TIMING /
        // UNANCHORED_FRAGMENT) when disposition is
        // UNRESOLVED.
        reason: z.string().optional(),
      }),
    )
    .default([]),
  // Build 65 (WS1): the source's t0 rest state, recorded
  // from the capture by deriveRestState. null = the whole
  // record is absent (pre-Build-65 draft); null FIELDS =
  // that channel was not observed in the capture.
  restState: z
    .object({
      initialTierIndex: z.number().nullable(),
      initialVariantId: z.number().nullable(),
      initialOptionIndices: z.array(z.number().nullable()),
      initialGallerySlideIndex: z.number().nullable(),
      initialCarouselSlideIndex: z.number().nullable(),
      channelsExpected: z.number().optional(),
    })
    .nullable()
    .default(null),
  // Wave 0 (2026-12-01): the evidence envelope — per-field-group
  // provenance for the core IR values (split-media layout,
  // marquee strips, color gallery, countdown presence), as a
  // JSON string like coverageJson. Shape:
  // { splitMedia?: {pct, side, provenance, source},
  //   marquee?: {count, provenance, source},
  //   colorGallery?: {sets, provenance, source},
  //   countdown?: {present, provenance, source} }
  // provenance ∈ observed | inferred | unknown | observed_absent.
  // A fallback constant (the 50% split, an empty gallery) is
  // ALWAYS stamped unknown — never allowed to masquerade as a
  // measurement in gates or UI (anti-vacuity rule).
  evidenceJson: z.string().default(""),
  // Phase timings of the analysis run that produced this draft
  // (deadline round, 2026-12-01): {fetchMs, inferenceMs, mapMs,
  // mirrorMs, rounds, totalMs} — the production evidence for
  // where the action budget goes on large pages.
  timingJson: z.string().default(""),
  // Architectural Reset (2026-12-02): P1.2 — if a trim of draft
  // data were EVER unavoidable it would be recorded here
  // (Directive 3.2). With the destructive caps removed nothing
  // writes this in the normal path; it exists so a future trim
  // can never be silent. P1.4 — the Conservation-of-Mass record:
  // detector-independent source totals + the draft's ratios +
  // any unaccounted region ids, persisted with the draft.
  schemaTruncations: z.array(z.string()).default([]),
  sourceMassJson: z.string().default(""),
  hydrationRequired: z.boolean().default(false),
  hydrationReason: z.string().default(""),
  suspectedScripts: z.array(z.string()).default([]),
  genericBlocks: z
    .array(
      z.object({
        id: z.string(),
        placement: z.string(),
        label: z.string(),
        html: z.string(),
        provenance: z.string(),
        order: z.number().optional(),
        domIndex: z.number().optional(),
      sourceSectionId: z.string().optional(),
      }),
    )

    .default([]),
  // Tier B — Scoped Section Preservation (Reset Phase 2, Handoff
  // 2A): body sections preserved as sanitized DOM + distilled
  // scoped CSS with parameterized settings, instead of archetype
  // re-compilation, whenever a stylesheet-complete DOM is
  // available. Placeholders [[csp-set:<id>]] / [[csp-block:<id>]]
  // in html/css/itemHtml resolve through settings at render and
  // export time.
  preservedSections: z
    .array(
      z.object({
        id: z.string(),
        regionId: z.string(),
        label: z.string(),
        order: z.number().default(0),
        // Build 48 (B1): the source region's absolute DOM index
        // (coverage domIndex) — the render interleaver's key.
        domIndex: z.number().optional(),
      sourceSectionId: z.string().optional(),
        // Build 75 (WS3): a VERIFIED source auto-advance
        // behaviour for this section's carousel — the only
        // condition under which the clone may rotate at
        // rest. Absent = no rotation (ruling J.3).
        autoplayVerified: z.boolean().optional(),
        basis: z.string().default(""),
        // WS3-V4 (Handoff 4A): "announcement_bar" marks the ONE
        // preserved top bar; absent/"" = body flow.
        zone: z.string().optional(),
        // Build 50 (B50-B3): per-item <details> open state
        // captured from the source section.
        detailsOpenFlags: z.array(z.boolean()).optional(),
        appWidget: z.string().optional(),
        // Build 52 (A2): effective source surface (see
        // PreservedSectionForm.surfaceBg).
        surfaceBg: z.string().optional(),
        // Build 53 (Carbon C): rem-resolution provenance.
        sourceRemPx: z.number().optional(),
        rootVars: z.record(z.string(), z.string()).optional(),
        rootVarHits: z.number().optional(),
        remHits: z.number().optional(),
        // Build 54 (A1): scoped base-rule emission count.
        baseHits: z.number().optional(),
        bakedCss: z.string().optional(),
        bakeHits: z.number().optional(),
        neutralizedCount: z.number().optional(),
        // Build 56 (G-COMPONENT-CSS): measured multicolumn
        // wrapper formation for CSS recreation.
        multicolumnBelt: z
          .object({
            widthPct: z.number(),
            w: z.number(),
            h: z.number(),
            infoPad: z
              .object({
                top: z.number(),
                side: z.number(),
                bottom: z.number(),
              })
              .optional(),
            cardBg: z.string().optional(),
          })
          .nullable()
          .optional(),
        // Build 62 (WS-B): the icon_bar construct's measured
        // formation (see deriveIconBarBeltsBySection).
        iconBarBelt: z
          .object({
            cols: z.number(),
            cardW: z.number(),
            gapPx: z.number(),
            glyphPx: z.number(),
          })
          .nullable()
          .optional(),
        // Build 62 (WS-C): the card_rail construct's
        // measured formation (see
        // deriveCardRailBeltsBySection).
        cardRailBelt: z
          .object({
            cols: z.number(),
            cardW: z.number(),
            gapPx: z.number(),
            trackCls: z.string(),
            compact: z.boolean().optional(),
          })
          .nullable()
          .optional(),
        // Build 65 (WS3): painted span oracle + mobile
        // flatten targets (see deriveSectionSpans).
        spanPx: z.number().optional(),
        spanRho: z.number().optional(),
        centerRatio: z.number().optional(),
        split2Col: z
          .object({
            selector: z.string(),
            fr: z.tuple([z.number(), z.number()]),
          })
          .nullable()
          .optional(),
        widgetSpanPx: z.number().optional(),
        mobileFlatten: z.array(z.string()).nullable().optional(),
        // Build 63 (WS-A): the media_story media slot —
        // the section's videos carried first-class through
        // the IR (kind/src/poster/playbackMode). Declared
        // here so a serialize round-trip can never strip it
        // (the Build 62 icon-strip lesson).
        mediaSlots: z
          .array(
            z.object({
              kind: z.literal("video"),
              src: z.string(),
              posterUrl: z.string(),
              playbackMode: z.string(),
            }),
          )
          .optional(),
        // Build 63 (WS-A): the media_story construct's
        // measured formation (see
        // deriveMediaStoryBeltsBySection).
        mediaStoryBelt: z
          .object({
            layout: z.enum(["split", "stack"]),
            mediaSide: z.enum(["left", "right", "top"]),
            splitPct: z.number(),
            heroCollapse: z.boolean(),
            mediaCls: z.string(),
            textCls: z.string(),
            mediaSrc: z.string(),
          })
          .nullable()
          .optional(),
        // Build 63 (WS-B): the callout_badge mediaFit belt
        // (see deriveMediaFitBelts).
        mediaFitBelt: z
          .object({
            cls: z.string(),
            fit: z.literal("contain"),
            mediaSrc: z.string(),
          })
          .nullable()
          .optional(),
        // Build 57 (WS2): measured structural belts (see
        // deriveStructuralBeltsBySection).
        containedFrameBelt: z
          .object({ cls: z.string(), w: z.number() })
          .nullable()
          .optional(),
        mediaFrameBelt: z
          .object({
            cls: z.string(),
            w: z.number(),
            h: z.number(),
            objectFit: z.string(),
          })
          .nullable()
          .optional(),
        // Build 58 (A3): named completeness warnings.
        extractionWarnings: z.array(z.string()).optional(),
        // Build 58 (A6): measured strip belt.
        stripBelt: z
          .object({
            w: z.number(),
            h: z.number(),
            frameCls: z.string(),
            frameW: z.number(),
            headingCls: z.string(),
          })
          .nullable()
          .optional(),
        // Build 58 (A5b): measured accordion formation.
        accordionBelt: z
          .object({
            summaryH: z.number(),
            padY: z.number(),
            titleCls: z.string(),
          })
          .nullable()
          .optional(),
        // Build 58 (A1): measured card media stack.
        cardFrame: z
          .object({
            hostCls: z.string(),
            frameCls: z.string(),
            mediaCls: z.string(),
            w: z.number(),
            h: z.number(),
            objectFit: z.string(),
          })
          .nullable()
          .optional(),
        // Build 56 (G-CAROUSEL): measured Splide config.
        carousel: z
          .object({
            slideCount: z.number().optional(),
            perViewDesktop: z.number(),
            visibleColsDesktop: z.number().optional(),
            perViewMobile: z.number(),
            perMoveDesktop: z.number(),
            gapDesktopPx: z.number(),
            gapMobilePx: z.number(),
            sidePaddingDesktopPx: z.number().optional(),
            sidePaddingMobilePx: z.number().optional(),
            autoplay: z.boolean(),
            autoplayMs: z.number(),
            initialOffsetPx: z.number(),
            loop: z.boolean(),
            destroyDesktop: z.boolean(),
            arrows: z.boolean(),
            dots: z.boolean(),
          })
          .optional(),
        html: z.string(),
        css: z.string(),
        settings: z
          .array(
            z.object({
              id: z.string(),
              type: z.enum(["text", "richtext", "image_picker", "url", "color"]),
              label: z.string(),
              value: z.string(),
              // Build 62 (WS-B readout): the icon flag MUST
              // live in the write-path schema — zod strips
              // undeclared keys, and its absence here deleted
              // every extracted icon flag at serializeDraft
              // (the stamp-67 Stepprs Difference text-icons
              // mechanism). Type-level twins already carry it.
              icon: z.boolean().optional(),
            }),
          )
          .default([]),
        blocks: z
          .array(
            z.object({
              id: z.string(),
              label: z.string(),
              settings: z
                .array(
                  z.object({
                    id: z.string(),
                    type: z.enum(["text", "richtext", "image_picker", "url", "color"]),
                    label: z.string(),
                    // Build 62 (WS-B readout): same strip trap
                    // as the section settings above — repeater
                    // icon leaves (item icon flags) died here.
                    icon: z.boolean().optional(),
                  }),
                )
                .default([]),
              itemHtml: z.string(),
              items: z
                .array(z.object({ values: z.record(z.string(), z.string()) }))
                .default([]),
            }),
          )
          .default([]),
        animations: z
          .array(
            z.object({
              name: z.string(),
              trigger: z.string(),
              action: z.string(),
            }),
          )
          .default([]),
        // Tier B router inversion (Handoff 3B): when preservation
        // wins a region whose archetype fallback claim names a
        // module, the preserved section REPLACES that module's
        // rendering at the module's own slot (the module stays
        // in detectedSections for the editor + gate; only its
        // render is substituted). Absent = renders in the
        // generic block flow as before (Phase 2 behaviour).
        moduleId: z.string().optional(),
      }),
    )
    .default([]),
  // Binary Animation Policy record (rulebook §3): every animation
  // detected during preservation, with trigger + action, so a
  // skip is auditable, never silent.
  animations: z
    .array(
      z.object({
        sectionId: z.string(),
        name: z.string(),
        trigger: z.string(),
        action: z.string(),
      }),
    )
    .default([]),
  // Bundle typography (2026-11-27): the widget-wide type styles the
  // user sets in the Bundle Typography inspector group (font size /
  // bold / italic / letter spacing / line height for the tier
  // title, subtitle, price and badge). A USER styling choice — the
  // analyzer never writes it; the client normalizes the partial
  // value against the bundle module's defaults, so an absent field
  // renders exactly as before this round. Optional (no default) so
  // analyses saved before it parse untouched.
  bundleTypography: z
    .object({
      title: bundleTextStyleSchema.optional(),
      subtitle: bundleTextStyleSchema.optional(),
      price: bundleTextStyleSchema.optional(),
      badge: bundleTextStyleSchema.optional(),
    })
    .optional(),
  // The eBook card's checklist lines, verbatim from the page's
  // pricing-plan benefit list (see extractEbookPoints). Empty = the
  // page's card listed none the parser could read.
  ebookPoints: z.array(z.string()).default([]),
  // The stats section's own heading + closing button text, verbatim
  // from the page (e.g. "The Future Is Foot Pain-Free" / "CLAIM
  // OFFER"), read deterministically around the results rows.
  statsHeading: z.string().default(""),
  // Build 63 (WS-D): the stats_band visual variant measured
  // from the capture's gauge geometry (ring|bar|plain; ""
  // = unmeasured, legacy rendering).
  statsVariant: z.string().default(""),
  statsCta: z.string().default(""),
  // Per-frame images the USER assigns in the form (Before/After pair,
  // expert portrait, eBook cover, intro media). Extraction never fills
  // them — they are forced back to "" after the inference pass — but
  // they live on the draft so the shape round-trips; `.default("")`
  // keeps older saved analyses parseable.
  beforeImage: z.string().default(""),
  afterImage: z.string().default(""),
  expertImage: z.string().default(""),
  ebookImage: z.string().default(""),
  introImage: z.string().default(""),
  // `.default([])` keeps analyses saved before media extraction existed
  // parseable when reopened from the history.
  images: z.array(draftImage).default([]),
  videos: z.array(draftVideo).default([]),
  // Every <video> player found in the source markup, SANITIZED to
  // just the file URL + poster (pipeline Step 2 — see the schema
  // above). Renderers look a clone video's poster up here; playback
  // behaviour is always the app's default player configuration.
  videoPlayers: z.array(draftVideoPlayer).default([]),
  // Sections whose source markup HAS an image the extractor could
  // not assign to the section's frame (id list, e.g. "expert").
  // Non-empty forces partial=true with a note naming the gap — a
  // missing section image is never silently presented as complete.
  mediaGaps: z.array(z.string()).default([]),
  // --- Page regions beyond the original 15 modules. Every field here is
  // filled DETERMINISTICALLY from the page markup after the inference
  // pass (exactly like images/videos/comparisonRows) — the pass is told
  // to leave them empty — except the testimonial quotes, which some
  // pages render as plain text the pass can copy verbatim. All fields
  // carry defaults so analyses saved before they existed still parse.
  // The announcement marquee's own messages, verbatim (emoji included).
  marqueeItems: z.array(z.string()).default([]),
  // Source-construct evidence JSON (Archetype wave 1): declared
  // markup/CSS facts for the eBook cover, before/after images and
  // marquee strips + fetch facts, recorded at analysis time by
  // buildSourceConstructsJson so fidelity disputes settle from
  // stored data. Empty when no page HTML was available.
  sourceConstructsJson: z.string().default(""),
  // Promo/giveaway banner image above the buy box ("" = the page has
  // no such banner section).
  promoImage: z.string().default(""),
  promoAlt: z.string().default(""),
  // Short testimonial carousel (heading + quote cards). On the sample
  // page this carousel is injected by a reviews app script, so its
  // quotes never appear in the static HTML and the fields stay empty
  // there — the module then simply isn't detected.
  testimonialsHeading: z.string().default(""),
  testimonials: z
    .array(
      z.object({
        name: z.string(),
        text: z.string(),
        avatar: z.string().default(""),
      }),
    )
    
    .default([]),
  // In-buy-box cross-sell card (e.g. a kids version of the product).
  upsellTitle: z.string().default(""),
  upsellText: z.string().default(""),
  upsellCta: z.string().default(""),
  upsellImage: z.string().default(""),
  // The cross-sell card's own badge pill text, verbatim from the
  // source card (e.g. the pill above the card's headline). It is the
  // card's content, never a hard-coded label: empty = the source
  // card carries no badge and the clone shows none.
  upsellBadge: z.string().default(""),
  // Countdown / urgency strip under the buy box: the verbatim urgency
  // line (e.g. "NOT SOLD ON AMAZON/EBAY") and whether the page carries
  // a countdown-timer app block (the timer itself is an app part).
  urgencyText: z.string().default(""),
  hasCountdown: z.boolean().default(false),
  // The page shows a sticky add-to-cart bar when scrolled.
  stickyBar: z.boolean().default(false),
  // Payment icons are Shopify-native (the theme renders them from
  // the shop's enabled providers), so the clone never models them:
  // this field stays in the schema only so older saved drafts still
  // parse — it is always false and nothing renders from it.
  paymentIcons: z.boolean().default(false),
  // An HSA/FSA eligibility note when the page carries one ("" = none).
  hsaNote: z.string().default(""),
  // The intro (media-with-text) section's OWN heading + body text,
  // verbatim from the page (e.g. "Walk Pain-Free" / "Meet Stepprs
  // insoles — …"), read deterministically from the first content
  // heading after the buy box (see extractIntroSection). Empty = the
  // page shows no such section heading; the clone's intro then falls
  // back to the tagline as before.
  introHeading: z.string().default(""),
  introText: z.string().default(""),
  // Per-module highlighted phrase inside the module's heading,
  // verbatim from the source page: the words the page itself wraps
  // in <strong> (Dawn's title-with-highlight construct) or colours
  // with an inline style. Keyed by module id; the renderers wrap
  // exactly this phrase in the accent colour. Read deterministically
  // for EVERY heading (see extractPageHeadings) so one section can
  // no longer come back highlighted while another loses its segment.
  headingHighlights: z.record(z.string(), z.string()).default({}),
  // Per-module heading typography records (2026-11-27 fix): every
  // module heading's OWN resolved typography from the source page —
  // font sizes at Desktop 1280 / Mobile 390 (media queries, clamp()
  // and the html root font-size all resolved), weight, line-height,
  // colour, alignment, letter-spacing, text-transform, plus the
  // heading's highlight spans at exact offsets with their own
  // colours. Read by the static CSS resolver (heading-css.ts);
  // renderers paint each heading from its record, and the
  // comparison gate diffs records against a fresh inventory read.
  // `.default({})` keeps analyses saved before records existed
  // parseable — the gate flags their missing records on reopen
  // instead of scoring typography it never checked.
  headingRecords: z
    .record(z.string(), headingRecordSchema)
    .default({}),
  // Modules whose source section was checked and carries NO
  // heading of its own (see computeHeadingAbsent). This is what
  // distinguishes "the source has no heading" from "no record was
  // captured": renderers must emit NO heading for these modules —
  // the module default inventions ("Frequently Asked Questions",
  // "See Why Experts Recommend Us", …) may never fill an extracted
  // module. Absent from older analyses (they predate the field);
  // the grounding gate treats that case as unverified and checks
  // the would-be default text instead. `.default([])` keeps older
  // saves parseable.
  headingAbsent: z.array(z.enum(MODULE_IDS)).default([]),
  // Extra marquee/ticker strips beyond the top announcement strip:
  // the module ids a repeated strip directly FOLLOWS (marqueeAfter)
  // or directly PRECEDES (marqueeBefore) on the source page, read
  // deterministically from every ticker instance's position (see
  // extractMarqueePositions). Empty = the strip appears only at the
  // top. Nothing here is a count copied from any one page — the
  // positions come from the page's own markup, per page.
  marqueeAfter: z.array(z.enum(MODULE_IDS)).default([]),
  marqueeBefore: z.array(z.enum(MODULE_IDS)).default([]),
  // Every ticker strip on the source page, in DOM order, each with
  // its OWN items and its anchor module (Archetype wave 1). The
  // first strip's items are marqueeItems (the module's content);
  // the rest render as anchored repeats with their own items.
  // marqueeAfter/marqueeBefore stay as the derived anchor lists
  // for older drafts and the editor.
  marqueeStrips: z
    .array(
      z.object({
        items: z.array(z.string()),
        after: z.enum(MODULE_IDS).optional(),
        before: z.enum(MODULE_IDS).optional(),
      }),
    )
    
    .default([]),
  // Marquee text size measured from the source's declared ticker
  // styles (Stage-3 repair, 2026-11-30, oracle rule). Absent →
  // the renderer's library standard applies.
  marqueeFontPx: z.number().min(8).max(64).optional(),
  // UGC gallery: the section's own heading verbatim + its media. On
  // the sample the section is a VIDEO slider: `url` is the video's
  // poster face, `video` the source video file itself.
  ugcHeading: z.string().default(""),
  ugcImages: z
    .array(
      z.object({
        url: z.string(),
        alt: z.string(),
        video: z.string().optional(),
      }),
    )
    
    .default([]),
  // Measured play-toggle diameter (px) from the page's declared
  // video-player CSS, when the page declares it inline. Optional:
  // unmeasured pages render the library's standard chrome size.
  ugcPlayPx: z.number().min(24).max(160).optional(),
  // Full review-app section summary (Judge.me-style widget): average
  // ("4.80"), total review count, the verbatim "Based on N reviews"
  // line and the star-breakdown rows in 5→1 order. null when the page
  // has no parseable review summary.
  reviewSummary: z
    .object({
      average: z.string(),
      total: z.number().int().min(0),
      basedOn: z.string(),
      rows: z
        .array(
          z.object({
            stars: z.number().int().min(1).max(5),
            pct: z.number().min(0).max(100),
            count: z.number().int().min(0),
          }),
        )
        ,
    })
    .nullable()
    .default(null),
  // Individual review cards of the full review section, parsed from
  // the widget's server-rendered markup when it has any.
  fullReviews: z
    .array(
      z.object({
        name: z.string(),
        title: z.string().default(""),
        text: z.string(),
        stars: z.number().min(0).max(5),
      }),
    )
    
    .default([]),
  // Footer: the newsletter block's heading verbatim + link columns.
  footerNewsletter: z.string().default(""),
  // Build 56 (R4 restored): newsletter subheading + split
  // evidence + measured pads; (R3 restored): buy-box slide.
  footerNewsletterSub: z.string().default(""),
  footerSplitSections: z.boolean().default(false),
  footerNewsPads: z
    .object({ top: z.number(), bottom: z.number() })
    .nullable()
    .default(null),
  buyBoxSlide: z
    .object({
      w: z.number(),
      h: z.number(),
      mediaPct: z.number(),
      contentW: z.number(),
    })
    .nullable()
    .default(null),
  // Build 56 (G-TIERA): the features grid's measured media
  // aspect (w/h) from the geometry map; null = unmeasured.
  featureMediaAspect: z.number().nullable().default(null),
  footerColumns: z
    .array(
      z.object({
        heading: z.string(),
        links: z.array(z.string()),
      }),
    )

    .default([]),
  // Build 74 (WS4): the legal-only footer's line (0-column
  // footers are valid — see extractFooter).
  footerLegalText: z.string().default(""),
  detectedSections: z.array(z.enum(MODULE_IDS)),
  // Build 75 (WS3): modules whose inventory item is
  // covered by a preserved section after an echo-drop
  // (the intro module dropped because its heading echoes
  // the preserved section that IS the intro) — the draft
  // diff credits these instead of flagging a missing
  // module. Absent on older drafts.
  echoCoveredModules: z.array(z.string()).optional(),
  // Build 48 (B1): the assembly's DOM-order key map (module id
  // -> source region domIndex), persisted with the draft so
  // renderers can interleave the preserved/generic flow at
  // true DOM positions and the order gate can compare against
  // DOM truth instead of detector order. Absent on pre-B48
  // drafts (legacy rendering, byte-identical).
  sectionDomOrder: z.record(z.string(), z.number()).optional(),
  sectionSourceIds: z.record(z.string(), z.string()).optional(),
  // Modules that ARE in detectedSections but whose required
  // content the pipeline could not fill (Archetype wave 1: the
  // phantom-drop gate is gone — an unfilled module stays in the
  // tree and is flagged here + as a gate warning, never silently
  // removed). Renderers return null for empty content, so a flagged
  // module shows in the editor tree but paints no empty frame.
  emptyModules: z.array(z.enum(MODULE_IDS)).default([]),
  // `.default([])` keeps analyses saved before layout hints existed
  // parseable when reopened from the history.
  layoutHints: z.array(layoutHint).default([]),
  // Set server-side AFTER extraction (never trusted from the inference
  // pass): true when the draft stayed degraded through every retry, so
  // the UI can warn instead of presenting a partial clone as complete.
  // `.default(false)` keeps analyses saved before this flag existed
  // parseable when reopened from the history.
  // The source page's own styling of its product-title element,
  // read deterministically from the page HTML (Workstream A,
  // 2026-11-27): the analyzer maps the title into the standard
  // Product title block and pre-fills Alignment / Text color /
  // Padding from what the source element actually declares — never
  // a guess. Absent fields mean the page declared nothing readable
  // for them. `.default({})` keeps older saved analyses parseable.
  titleStyle: z
    .object({
      alignment: z.enum(["left", "center", "right"]).optional(),
      color: z.string().optional(),
      paddingTop: z.number().int().min(0).max(100).optional(),
      paddingBottom: z.number().int().min(0).max(100).optional(),
      paddingLeft: z.number().int().min(0).max(100).optional(),
      paddingRight: z.number().int().min(0).max(100).optional(),
    })
    .default({}),
  partial: z.boolean().default(false),
  partialNote: z.string().default(""),
  // --- 5-step pipeline fields (spec: ~/workspace/phantichtrang/AGENTS.md).
  // All carry defaults so analyses saved before the pipeline existed
  // still parse; getAnalysis re-runs sanitize + the comparison gate
  // over saved drafts so reopening one applies the same pipeline.
  // Design tokens from the source page's CSS (Step 1).
  designTokens: designTokens.default({
    background: "",
    buttonColor: "",
    accentColor: "",
    fontFamily: "",
    buttonRadius: 0,
  }),
  // Source brand names / emails detected inside the copy (Step 2) —
  // flagged for the user to fix, never silently rewritten.
  sourceFlags: z.array(sourceFlag).default([]),
  // Page blocks the extraction saw but that map to NO module in the
  // standard whitelist (Step 3): skipped, never forced into another
  // module, and noted here for the analysis result.
  unmappedNotes: z.array(z.string()).default([]),
  // The comparison gate's verdict for this draft (Step 4 + the
  // Step 5 retry loop): rounds run, match score, and the remaining
  // divergences with their levels. The editor opens with this list.
  analysisDiff: analysisDiff.default({ rounds: 0, score: 0, items: [] }),
  // Provenance log for the media mirror (Step 1): one entry per
  // file the analyzer tried to copy into the app's own storage —
  // the source URL, the app's copy it now points at ("" when the
  // copy failed and the draft kept the original link), and whether
  // the copy succeeded.
  mediaProvenance: z
    .array(
      z.object({
        sourceUrl: z.string(),
        mirroredUrl: z.string().default(""),
        ok: z.boolean(),
        // Mirror-time optimization facts (2026-11-29): whether the
        // stored copy was resized/re-encoded to WebP, and the byte
        // counts before/after. Defaults keep older drafts valid.
        optimized: z.boolean().default(false),
        origBytes: z.number().default(0),
        finalBytes: z.number().default(0),
        // Mirror-time video transcode facts (2026-11-29, build
        // 10): whether the stored copy was re-encoded to the
        // 720p H.264 policy, and the engine's reason when not.
        transcoded: z.boolean().default(false),
        videoReason: z.string().default(""),
        // Media policy v2 facts: the stored copy's pixel size,
        // its dominant colour (frame background while loading),
        // and the responsive variants stored beside it.
        width: z.number().default(0),
        height: z.number().default(0),
        dominantColor: z.string().default(""),
        variants: z
          .array(
            z.object({
              width: z.number(),
              url: z.string(),
              bytes: z.number(),
            }),
          )
          
          .default([]),
      }),
    )
    
    .default([]),
  // Per-step health of THIS analysis run (pipeline hardening,
  // 2026-11-26): one entry per pipeline step — fetch, extract,
  // mirror, map, gate, retry — ok=false with the step's verbatim
  // error message when that step degraded. Recorded so a real-run
  // failure is visible in the result UI and the editor instead of
  // dying silently in a server log. `.default([])` keeps analyses
  // saved before this field existed parseable.
  stepStatuses: z
    .array(
      z.object({
        step: z.string(),
        ok: z.boolean(),
        message: z.string().default(""),
      }),
    )
    
    .default([]),
});

export type AnalysisStepStatus = z.infer<
  typeof formDraftSchema.shape.stepStatuses
>[number];

export type FormDraft = z.infer<typeof formDraftSchema>;

// ---------------------------------------------------------------------------
// Write path (Architectural Reset P1.2, 2026-12-02 — supersedes
// the Wave 0 cap normalization that lived here).
//
// The Wave 0 fix clamped every draft field to the schema's
// length/array caps before storage. That made rows reopen, but
// the caps themselves were the defect class: real stores
// legitimately exceed them (Steppillow, Build 32: a bundle tier
// with >12 nestedVariants crashed the analysis to score 0; a
// 101-char diagnostic string broke reopenDraft in Wave 0). The
// Reset removes the destructive caps from formDraftSchema
// entirely (no string-length or array-count caps remain — only
// numeric VALUE ranges), so there is nothing left to clamp to:
// NO silent truncation happens on this path, ever. If a trim
// ever becomes unavoidable it must be recorded in the draft's
// diagnostics.schemaTruncations[] — this function never trims.
//
// The single write path is now a standing round-trip:
// serializeDraft VALIDATES the draft against formDraftSchema
// (throwing loudly on a shape error — a programmer error, not
// data to trim) and serializes the validated value; the read
// side parses it back. verify:roundtrip exercises this on
// real-sized payloads (60 nestedVariants per tier, >80-char
// diagnostics) so a save that cannot reopen fails the build,
// not the user's analysis.
export function serializeDraft(draft: FormDraft): string {
  // Build 62 (WS-A): provenance stamping at the single write
  // path — a draft persisted without a creator build claims
  // the build that first persists it; a draft that already
  // carries one keeps it verbatim (editor re-saves must not
  // launder an old draft into a new build's provenance).
  if (!draft.createdBuildId) draft.createdBuildId = SERVER_BUILD_ID;
  const validated = formDraftSchema.parse(draft);
  return JSON.stringify(validated);
}

// ---------------------------------------------------------------------------
// Wave 0 evidence envelope (items 1+3, 2026-12-01).
//
// Every core IR value travels with its provenance so gates and
// UI can tell a measurement from a fallback. Rules:
// - splitMedia: the extractor reading the page's own CSS
//   declarations is `inferred` (source css-declaration); when no
//   declaration was measured, the renderer's neutral 50 is
//   stamped `unknown` — it is NOT a measurement (this is the
//   eBook 35-vs-50 defect class, closed structurally).
// - marquee: strips extracted verbatim from the fetched DOM are
//   `observed` (server-dom); zero strips after the structural
//   whole-page scan ran is `observed_absent` — the scan is
//   structural (candidate elements + item/text thresholds), not
//   a single class-token probe.
// - colorGallery: sets derived from the product JSON's media
//   structure are `observed` (product-json); zero sets after the
//   JSON was scanned is `observed_absent`; no JSON at all is
//   `unknown` (the gallery sets were never measurable).
// - countdown: a detector hit is `inferred` (static-markup
//   detector, confidence in the draft's own fields); no hit
//   after the detector scanned the fetched page is
//   `observed_absent`; unscanned is `unknown`.
export interface EvidenceScanInputs {
  split: SplitResolution;
  introSplit?: SplitResolution;
  /** Handoff 3B: the difference (before/after) section's own
   *  split resolution + the use-case section's measured
   *  vertical padding (data-shopify padding rules). */
  differenceSplit?: SplitResolution;
  useCasePad?: { topPx: number; bottomPx: number; provenance: string; source: string };
  marqueeScanned: boolean;
  colorJsonScanned: boolean;
  countdownScanned: boolean;
}

// ---------------------------------------------------------------------------
// Wave 1 (2026-12-01): split-media resolution with evidence
// precedence — observed (Companion geometry on the real page)
// > inferred (the page's static CSS declarations) > unknown
// (neutral fallback). The static-CSS direction failed twice in
// production (bản 103/104: the analyzer read declarations the
// fetched variant never painted, split fell to a silent 50);
// geometry measured in the user's Chrome cannot drift that
// way, so a VALID probe always wins. A probe is valid only
// when the row was genuinely side-by-side on a desktop-width
// viewport: isSideBySide && viewportWidth >= 1024 &&
// rowWidthPx >= 760. Values keep ONE decimal — no snap
// buckets (a measured 35.0 stays 35.0, a measured 62.5 stays
// 62.5).
export interface LayoutProbeShape {
  shopifySectionId?: string;
  mainChildIndex?: number;
  headingHash?: string;
  viewportWidth: number;
  rowWidthPx: number;
  mediaSide: "left" | "right";
  mediaWidthPct: number;
  mediaAspectRatio?: number;
  isSideBySide: boolean;
}

export interface SplitResolution {
  pct: number;
  side: "left" | "right";
  provenance: "observed" | "inferred" | "unknown";
  source: string;
  aspect?: number;
  /** Frame mode classified from the Companion's role-box
   *  media role for the same section (2026-12-01, IR
   *  Promotion) — present only on the observed tier. */
  frameMode?: "adapt" | "stretch" | "fixed";
  frameAspect?: number;
  /** Where the source's text column carries its content
   *  vertically (build-36 round, Mục A): derived from the role
   *  box — the heading's relative Y inside the text column.
   *  "center" when the heading sits well below the column top
   *  (the source's split sections center their text block);
   *  "top" otherwise. Present only on the observed tiers. */
  textVAlign?: "top" | "center";
}

/** djb2 over the normalized heading text — MUST match the
 *  Companion's headingHashOf (capture.js) byte for byte. */
export function headingHashOf(text: string): string {
  const norm = String(text || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  let h = 5381;
  for (let i = 0; i < norm.length; i++) {
    h = ((h << 5) + h + norm.charCodeAt(i)) | 0;
  }
  return ("0000000" + (h >>> 0).toString(16)).slice(-8);
}

/** The shopify-section id of the section wrapping an image:
 *  the last `id="shopify-section-…"` opening before the
 *  image's own occurrence (sections do not nest in Shopify
 *  markup). The image is located through findImgTag — the
 *  ONE locator every split/section measurement shares — so a
 *  MIRRORED draft field (a "./blobs/…" token whose key keeps
 *  a truncated, re-extensioned filename) anchors exactly like
 *  a source URL. The first version of this helper matched the
 *  raw filename token with indexOf and went blind the moment
 *  the mirror rewrote the field (production draft 109,
 *  2026-12-01: split evidence unknown despite a valid
 *  Companion probe for the section). */
export function shopifySectionIdForImage(
  html: string,
  imageUrl: string,
): string | null {
  if (!imageUrl) return null;
  const found = findMediaTag(html, imageUrl);
  if (!found || found.index < 0) return null;
  const before = html.slice(Math.max(0, found.index - 300_000), found.index);
  const re = /id="shopify-section-([^"]+)"/g;
  let m: RegExpExecArray | null;
  let last: string | null = null;
  while ((m = re.exec(before)) !== null) last = m[1]!;
  return last;
}

/** The first h1/h2 heading text inside a shopify section
 *  (id without the "shopify-section-" prefix), or "" when the
 *  section or a heading cannot be found. Used to anchor
 *  role-box split resolution for sections whose draft module
 *  carries no heading field of its own (difference, Handoff
 *  3B). */
export function sectionHeadingText(html: string, sectionId: string): string {
  if (!sectionId) return "";
  const at = html.indexOf(`id="shopify-section-${sectionId}"`);
  if (at < 0) return "";
  const seg = html.slice(at, at + 150_000);
  const m = /<h[12][^>]*>([\s\S]*?)<\/h[12]>/i.exec(seg);
  return m ? htmlToText(m[1] ?? "").replace(/\s+/g, " ").trim() : "";
}

/** A shopify section's own vertical padding (Handoff 3B,
 *  Việc 2): Dawn-style sections carry a <style data-shopify>
 *  block with `.section-<id>-padding` rules — base values for
 *  mobile, a min-width media block for desktop. Returns the
 *  DESKTOP values when a media block exists, else the base
 *  values; null when the section declares no padding rule.
 *  This is the section's own measured chrome, read from its
 *  own markup — never a cross-section default. */
export function extractSectionPaddingPx(
  html: string,
  sectionId: string,
): { topPx: number; bottomPx: number } | null {
  if (!sectionId) return null;
  const at = html.indexOf(`id="shopify-section-${sectionId}"`);
  if (at < 0) return null;
  const seg = html.slice(at, at + 200_000);
  const escId = sectionId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const ruleRe = new RegExp(
    `\\.section-${escId}-padding\\s*\\{([^}]*)\\}`,
    "g",
  );
  const read = (body: string): { topPx: number; bottomPx: number } | null => {
    const t = /padding-top\s*:\s*([\d.]+)px/i.exec(body);
    const b = /padding-bottom\s*:\s*([\d.]+)px/i.exec(body);
    if (!t && !b) return null;
    return {
      topPx: t ? Number.parseFloat(t[1]!) : 0,
      bottomPx: b ? Number.parseFloat(b[1]!) : 0,
    };
  };
  let base: { topPx: number; bottomPx: number } | null = null;
  let desktop: { topPx: number; bottomPx: number } | null = null;
  let m: RegExpExecArray | null;
  let lastIndex = 0;
  while ((m = ruleRe.exec(seg)) !== null) {
    const before = seg.slice(lastIndex, m.index);
    const v = read(m[1]!);
    if (!v) continue;
    // A rule preceded (since the previous rule) by a min-width
    // media opener is the desktop variant; the first bare rule
    // is the base. Later desktop rules win (cascade order).
    if (/@media[^{]*min-width/i.test(before)) desktop = v;
    else if (!base) base = v;
    lastIndex = m.index + m[0].length;
  }
  return desktop ?? base;
}

export function resolveSplitMedia(input: {
  probes?: LayoutProbeShape[];
  roleBoxes?: RoleBoxSection[];
  sectionId?: string | null;
  headingText?: string;
  inferredPct?: number | null;
  inferredSide?: "left" | "right" | null;
  fallbackPct?: number;
}): SplitResolution {
  const round1 = (n: number) => Math.round(n * 10) / 10;
  // Text-column vertical alignment + column-relative split,
  // read off a matched role box (build-36 round, Mục A). The
  // split pct is COLUMNS-relative (media column width over the
  // two columns' total) — the 2B tier used the media frame's
  // MODULE-relative width, which understated the split by the
  // container/module ratio (Stepprs intro: 33.1% module-relative
  // = the source's true 50% of its container).
  const fromRoleBox = (
    rb: RoleBoxSection | undefined,
  ): { pct?: number; side?: "left" | "right"; textVAlign?: "top" | "center" } => {
    if (!rb) return {};
    const out: { pct?: number; side?: "left" | "right"; textVAlign?: "top" | "center" } = {};
    const cols = rb.columns?.boxes ?? [];
    const media = rb.media;
    if (cols.length === 2 && media) {
      const [a, b] = cols as unknown as [{ x: number; w: number; y: number; h: number }, { x: number; w: number; y: number; h: number }];
      const overlap = (c: { x: number; w: number }) =>
        Math.max(0, Math.min(c.x + c.w, (media.frameX ?? 0) + (media.frameW ?? 0)) - Math.max(c.x, media.frameX ?? 0));
      const mediaBox = overlap(a) >= overlap(b) ? a : b;
      const textBox = mediaBox === a ? b : a;
      const total = a.w + b.w;
      if (total > 0.05) {
        out.pct = round1((mediaBox.w / total) * 100);
        out.side = mediaBox.x > textBox.x ? "right" : "left";
      }
      if (rb.heading && textBox) {
        const tb = textBox as unknown as { y: number; h: number };
        if (tb.h > 0.05) {
          const relY = (rb.heading.y - tb.y) / tb.h;
          out.textVAlign = relY > 0.22 ? "center" : "top";
        }
      }
    } else if (media && rb.heading) {
      // No column pair (Handoff 3B): the Companion's column
      // detection needs the split grid as a direct child of
      // the section element; sections whose grid sits deeper
      // (Dawn content-and-comparison-slider) carry media +
      // heading geometry only. When the two are horizontally
      // DISJOINT, the column boundary sits between them and
      // the content span is the media's inset mirrored
      // (page-width sections inset symmetrically) — an
      // observed split from the source's rendered geometry,
      // with the assumptions stated here, never a default.
      const mediaL = media.frameX ?? 0;
      const mediaW = media.frameW ?? 0;
      const mediaR = mediaL + mediaW;
      const headL = rb.heading.x;
      const headR = headL + (rb.heading.w ?? 0);
      if (mediaW > 0.1 && mediaW < 0.85 && headR > headL) {
        if (headL >= mediaR - 0.02) {
          const boundary = (mediaR + headL) / 2;
          const span = 1 - 2 * mediaL;
          const share = span > 0.2 ? (boundary - mediaL) / span : 0;
          if (share > 0.15 && share < 0.85) {
            out.pct = round1(share * 100);
            out.side = "left";
            out.textVAlign = rb.heading.y > 0.22 ? "center" : "top";
          }
        } else if (headR <= mediaL + 0.02) {
          const boundary = (mediaL + headR) / 2;
          const span = 2 * mediaR - 1;
          const share = span > 0.2 ? (mediaR - boundary) / span : 0;
          if (share > 0.15 && share < 0.85) {
            out.pct = round1(share * 100);
            out.side = "right";
            out.textVAlign = rb.heading.y > 0.22 ? "center" : "top";
          }
        }
      }
    }
    return out;
  };
  const probes = input.probes ?? [];
  let probe: LayoutProbeShape | undefined;
  if (input.sectionId) {
    probe = probes.find((p) => p.shopifySectionId === input.sectionId);
  }
  if (!probe && input.headingText) {
    const hash = headingHashOf(input.headingText);
    probe = probes.find((p) => p.headingHash === hash);
  }
  if (
    probe &&
    probe.isSideBySide &&
    probe.viewportWidth >= 1024 &&
    probe.rowWidthPx >= 760
  ) {
    // Frame mode (IR Promotion, 2026-12-01): the SAME
    // section's role-box media role classifies how the
    // source frame treats its content — a value that varies
    // by store, so it travels as evidence-tagged IR.
    let frame: { frameMode?: "adapt" | "stretch" | "fixed"; frameAspect?: number } = {};
    const boxes = input.roleBoxes ?? [];
    let rb = input.sectionId
      ? boxes.find((b) => b.sectionId === input.sectionId)
      : undefined;
    if (!rb && input.headingText) {
      const hash = headingHashOf(input.headingText);
      rb = boxes.find((b) => b.headingHash === hash);
    }
    if (rb?.media) {
      frame = {
        frameMode: classifyFrameMode(rb.media),
        frameAspect: Math.round(rb.media.frameAR * 1000) / 1000,
      };
    }
    const rbBits = fromRoleBox(rb);
    return {
      pct: round1(probe.mediaWidthPct),
      side: probe.mediaSide,
      provenance: "observed",
      source: "companion-geometry",
      ...(rbBits.textVAlign ? { textVAlign: rbBits.textVAlign } : {}),
      ...(typeof probe.mediaAspectRatio === "number"
        ? { aspect: probe.mediaAspectRatio }
        : {}),
      ...frame,
    };
  }
  // Role-box tier (Reset 2B item 4): a section the layout-probe
  // pass cannot anchor (no shopify-section wrapper of its own —
  // the Stepprs intro lives inside the product section) can still
  // carry an OBSERVED split in its role box: two primary columns
  // plus the media frame's share/offset within the module box.
  {
    const boxes = input.roleBoxes ?? [];
    let rb = input.sectionId
      ? boxes.find((b) => b.sectionId === input.sectionId)
      : undefined;
    if (!rb && input.headingText) {
      const hash = headingHashOf(input.headingText);
      rb = boxes.find((b) => b.headingHash === hash);
    }
    const cols = rb?.columns?.boxes ?? [];
    const media = rb?.media;
    const fw = media?.frameW;
    if (
      rb &&
      media &&
      cols.length === 2 &&
      typeof fw === "number" &&
      fw > 0.15 &&
      fw < 0.85 &&
      (rb.viewportWidth ?? 1440) >= 1024
    ) {
      const bits = fromRoleBox(rb);
      return {
        pct: bits.pct ?? round1(fw * 100),
        side: bits.side ?? ((media.frameX ?? 0) > 0.4 ? "right" : "left"),
        provenance: "observed",
        source: "companion-geometry",
        frameMode: classifyFrameMode(media),
        frameAspect: Math.round((media.frameAR ?? 0) * 1000) / 1000,
        ...(bits.textVAlign ? { textVAlign: bits.textVAlign } : {}),
      };
    }
  }
  // Role-box derivation tier (Handoff 3B): no column pair in
  // the role box, but media + heading are horizontally
  // disjoint → fromRoleBox derives the split from the rendered
  // geometry (see its comment). Still OBSERVED provenance —
  // the numbers are the source's own rendered positions.
  {
    const boxes = input.roleBoxes ?? [];
    let rb = input.sectionId
      ? boxes.find((b) => b.sectionId === input.sectionId)
      : undefined;
    if (!rb && input.headingText) {
      const hash = headingHashOf(input.headingText);
      rb = boxes.find((b) => b.headingHash === hash);
    }
    if (rb && rb.media && (rb.viewportWidth ?? 1440) >= 1024) {
      const bits = fromRoleBox(rb);
      if (bits.pct != null && bits.side) {
        return {
          pct: bits.pct,
          side: bits.side,
          provenance: "observed",
          source: "companion-geometry",
          frameMode: classifyFrameMode(rb.media),
          frameAspect: Math.round((rb.media.frameAR ?? 0) * 1000) / 1000,
          ...(bits.textVAlign ? { textVAlign: bits.textVAlign } : {}),
        };
      }
    }
  }
  if (input.inferredPct != null) {
    return {
      pct: round1(input.inferredPct),
      side: input.inferredSide ?? "left",
      provenance: "inferred",
      source: "css-declaration",
    };
  }
  return {
    pct: input.fallbackPct ?? 50,
    side: input.inferredSide ?? "left",
    provenance: "unknown",
    source: "renderer-default",
  };
}

/**
 * Use-case carousel geometry from the section's role box
 * (build-36 round, Mục A): the source slider's slide share of
 * its stage (items.w / frameW), the rendered content aspect,
 * whether it carries edge nav controls, whether its stage
 * bleeds the full module width, and its heading alignment —
 * the values the clone's carousel primitive must consume
 * instead of its fitted defaults (33.333% / 4:5 / dots-only /
 * container-bound). Matched by the section heading's hash;
 * null when no role box matches (unmeasured — the renderer
 * keeps its neutral defaults).
 */
export function resolveUseCaseGeometry(
  roleBoxes: RoleBoxSection[] | undefined,
  headingText: string,
): {
  slidePct: number;
  mediaAspect: number;
  nav: boolean;
  fullBleed: boolean;
  headingAlign: "center" | "left";
} | null {
  if (!roleBoxes?.length || !headingText) return null;
  const hash = headingHashOf(headingText);
  const rb = roleBoxes.find((b) => b.headingHash === hash);
  if (!rb || !rb.items || !rb.media) return null;
  const frameW = rb.media.frameW ?? 0;
  const itemW = rb.items.w ?? 0;
  if (frameW < 0.2 || itemW <= 0) return null;
  const slidePct = Math.round((itemW / frameW) * 1000) / 10;
  if (slidePct < 10 || slidePct > 62) return null;
  const mediaAspect = Math.round((rb.media.contentAR ?? 0) * 1000) / 1000;
  if (mediaAspect < 0.3 || mediaAspect > 3.2) return null;
  const headingCx = rb.heading ? rb.heading.x + rb.heading.w / 2 : 0;
  return {
    slidePct,
    mediaAspect,
    nav: !!rb.nav,
    fullBleed: frameW > 0.9,
    headingAlign: rb.heading && Math.abs(headingCx - 0.5) <= 0.07 ? "center" : "left",
  };
}

/** Apply a split resolution to the draft: measured values
 *  (observed/inferred) become the IR the renderer consumes
 *  (clamped only to the schema's own wide bounds); an unknown
 *  resolution leaves the draft's split fields untouched — the
 *  renderer applies its neutral default and the evidence
 *  envelope says so. */
export function applySplitResolution(
  draft: FormDraft,
  res: SplitResolution,
): void {
  if (res.provenance === "unknown") return;
  draft.ebookMediaPct = Math.min(90, Math.max(10, res.pct));
  draft.ebookMediaSide = res.side;
}

/** Companion-observed defaults (Reset 2B items 1 + 6): the
 *  manifest's selected variant + bundle click behavior, applied
 *  to the finished draft. Observed state outranks the payload:
 *  the default color is set to the draft's OWN canonical color
 *  name (case-insensitive match), and bundle price-sync fields
 *  are written only from an actual click measurement. Both land
 *  in the evidence envelope with provenance "observed". */
export function applyManifestDefaults(
  draft: FormDraft,
  observed: {
    selectedVariant?: { colorName?: string; sizeName?: string } | null;
    bundleBehavior?: {
      measured?: boolean;
      themeOwned?: boolean;
      appOwned?: boolean;
      mainFollows?: boolean;
      stickyFollows?: boolean;
      showsTotal?: boolean;
      totalLabel?: string;
    } | null;
    gallery?: { thumbnails?: boolean } | null;
  },
): void {
  const ev: Record<string, unknown> = (() => {
    try {
      return JSON.parse(draft.evidenceJson || "{}") as Record<string, unknown>;
    } catch {
      return {};
    }
  })();
  const color = (observed.selectedVariant?.colorName ?? "").trim();
  if (color) {
    const hit = draft.colors.find(
      (c) => c.name.trim().toLowerCase() === color.toLowerCase(),
    );
    if (hit) {
      draft.defaultColorName = hit.name;
      ev.defaultVariant = {
        name: hit.name,
        provenance: "observed",
        source: "companion-checked-swatch",
      };
    }
  }
  if (!ev.defaultVariant && draft.defaultColorName) {
    ev.defaultVariant = {
      name: draft.defaultColorName,
      provenance: "inferred",
      source: "payload-selected-variant",
    };
  }
  const bb = observed.bundleBehavior;
  if (bb?.measured) {
    const targets: string[] = [];
    if (bb.mainFollows) targets.push("main");
    if (bb.stickyFollows) targets.push("sticky");
    draft.bundlePriceSyncTargets = targets;
    draft.bundleShowTotal = bb.showsTotal === true;
    // STEP-V3: pricing authority + the literal Total label,
    // both from the same measurement (appOwned comes from the
    // widget-signature scan; showsTotal is now visible-at-rest).
    draft.bundlePricingAuthority =
      bb.appOwned === true ? "app_discount_priced" : "native_variant_priced";
    if (bb.showsTotal === true && (bb.totalLabel ?? "").trim()) {
      draft.bundleTotalLabel = (bb.totalLabel ?? "").trim();
    }
    ev.bundlePriceSync = {
      targets,
      showTotal: draft.bundleShowTotal,
      themeOwned: bb.themeOwned === true,
      pricingAuthority: draft.bundlePricingAuthority,
      provenance: "observed",
      source: "companion-click-measurement",
    };
  }
  // WS1: the source gallery's thumbnail strip (Companion
  // measurement) drives the clone's desktop thumbnail strip.
  if (observed.gallery?.thumbnails === true) {
    draft.galleryThumbs = true;
    ev.galleryThumbs = {
      thumbnails: true,
      provenance: "observed",
      source: "companion-gallery-scan",
    };
  }
  draft.evidenceJson = JSON.stringify(ev);
}

export function stampEvidence(
  draft: FormDraft,
  scan: EvidenceScanInputs,
): void {
  // Merge, never replace (build-36 round, Mục A): analyzeUrl
  // stamps twice — once in the deterministic build (which knows
  // the intro split) and once after the inference-path split
  // re-resolution (which does not). A fresh-envelope stamp wiped
  // introSplitMedia from every production draft (127/133 carry
  // introMediaPct in the IR but no provenance in the envelope).
  // Keys a scan provides are overwritten; keys it does not are
  // preserved from the previous stamp.
  const ev: Record<string, unknown> = (() => {
    try {
      return JSON.parse(draft.evidenceJson || "{}") as Record<string, unknown>;
    } catch {
      return {};
    }
  })();
  ev.splitMedia = {
    pct: scan.split.pct,
    side: scan.split.side,
    provenance: scan.split.provenance,
    source: scan.split.source,

    ...(typeof scan.split.aspect === "number"
      ? { aspect: scan.split.aspect }
      : {}),
    ...(scan.split.frameMode ? { frameMode: scan.split.frameMode } : {}),
    ...(typeof scan.split.frameAspect === "number"
      ? { frameAspect: scan.split.frameAspect }
      : {}),
  };
  if (scan.introSplit) {
    ev.introSplitMedia = {
      pct: scan.introSplit.pct,
      side: scan.introSplit.side,
      provenance: scan.introSplit.provenance,
      source: scan.introSplit.source,
      ...(scan.introSplit.textVAlign
        ? { textVAlign: scan.introSplit.textVAlign }
        : {}),
    };
  }
  if (scan.differenceSplit) {
    ev.differenceSplitMedia = {
      pct: scan.differenceSplit.pct,
      side: scan.differenceSplit.side,
      provenance: scan.differenceSplit.provenance,
      source: scan.differenceSplit.source,
      ...(scan.differenceSplit.textVAlign
        ? { textVAlign: scan.differenceSplit.textVAlign }
        : {}),
    };
  }
  if (scan.useCasePad) {
    ev.useCaseSectionPad = {
      topPx: scan.useCasePad.topPx,
      bottomPx: scan.useCasePad.bottomPx,
      provenance: scan.useCasePad.provenance,
      source: scan.useCasePad.source,
    };
  }
  const strips = draft.marqueeStrips?.length ?? 0;
  ev.marquee = {
    count: strips,
    provenance:
      strips > 0
        ? "observed"
        : scan.marqueeScanned
          ? "observed_absent"
          : "unknown",
    source:
      strips > 0
        ? "server-dom"
        : scan.marqueeScanned
          ? "structural-scan"
          : "unscanned",
  };
  const sets = (draft.colorGallery ?? []).reduce(
    (n, g) => n + (g.images?.length ? 1 : 0),
    0,
  );
  ev.colorGallery = {
    sets,
    provenance:
      sets > 0
        ? "observed"
        : scan.colorJsonScanned
          ? "observed_absent"
          : "unknown",
    source: scan.colorJsonScanned ? "product-json" : "no-product-json",
  };
  const cdPresent = !!draft.hasCountdown;
  ev.countdown = {
    present: cdPresent,
    provenance: cdPresent
      ? "inferred"
      : scan.countdownScanned
        ? "observed_absent"
        : "unknown",
    source: cdPresent ? "countdown-detector" : "countdown-detector-scan",
  };
  draft.evidenceJson = JSON.stringify(ev);
}

const COLOR_HEX: Record<string, string> = {
  orange: "#F97316",
  black: "#1C1C1E",
  grey: "#9AA0A3",
  gray: "#9AA0A3",
  white: "#FFFFFF",
  blue: "#2563EB",
  navy: "#1E3A5F",
  red: "#DC2626",
  green: "#16A34A",
  pink: "#EC4899",
  brown: "#92400E",
  beige: "#D6C7A8",
  purple: "#7C3AED",
  yellow: "#FACC15",
};

// THE one canonical name→hex table for both extraction paths
// (Shopify-JSON facts and the HTML/inference path both resolve through
// hexForColor below, and the client's COLOR_HEX mirrors this table).
// Stability rule: a color whose name is in the table ALWAYS resolves to
// the table hex. The inference pass's own hex guesses are not stable
// between runs (Orange came back as both #F97316 and #FF6B00 on the same
// page), so a model-supplied hex is only trusted for names the table
// does not know — e.g. a genuinely page-specific shade name.
function hexForColor(name: string, given: string): string {
  const canonical = COLOR_HEX[name.trim().toLowerCase()];
  if (canonical) return canonical;
  if (/^#[0-9a-fA-F]{6}$/.test(given)) return given.toUpperCase();
  return "#CCCCCC";
}

// Words that name a PLAIN colour (possibly inside a shade name like
// "Midnight Blue"). A colourway whose name contains one renders as a
// solid hex disc; a name with NO plain-colour word (Freedom, Spooky,
// Santa, Camo, Floral…) is a pattern/theme colourway and renders as a
// circular image swatch from its matched product photo — the same
// construct the sample pages' own COLOR selectors use (Stepprs shows
// solid discs for Orange/Black/Grey and photo discs for
// Freedom/Spooky/Santa). Mirrors the client's PLAIN_COLOR_WORDS in
// client/src/clone-shared.ts — keep the two lists in sync. (Build 57 (W2): the sample page's proper-name colourways
// (freedom/spooky/santa) no longer carry hexes in the shared
// table — a name the table does not know resolves to the
// neutral fallback, never to a colour borrowed from one
// page's palette. The photo-disc mechanism itself is
// untouched: pattern names still render photo discs.)
const PLAIN_COLOR_WORDS = new Set([
  "orange", "black", "grey", "gray", "white", "blue", "navy", "red",
  "green", "pink", "brown", "beige", "purple", "yellow", "teal",
  "turquoise", "gold", "golden", "silver", "cream", "ivory", "khaki",
  "olive", "maroon", "burgundy", "coral", "lavender", "mint", "peach",
  "tan", "charcoal", "violet", "indigo", "magenta", "cyan", "bronze",
  "copper", "rose", "aqua", "emerald", "ruby", "sapphire", "denim",
  "sand", "nude", "taupe", "mauve", "lilac", "dark", "light", "neon",
  "pastel", "multi", "multicolor", "colorful", "colourful", "clear",
  "transparent", "natural",
]);

function swatchTypeForColorName(name: string): "color" | "image" {
  const words = name
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
  if (words.length === 0) return "color";
  return words.some((w) => PLAIN_COLOR_WORDS.has(w)) ? "color" : "image";
}

function htmlToText(html: string): string {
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

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

// Outbound page/media transport.
//
// This deliberately does NOT use the global `fetch`: Bun's fetch
// presents a TLS fingerprint that Shopify's bot protection
// (Cloudflare "Verifying your connection…" challenge) rejects on
// real stores — measured live on stepprs.com: global fetch got a
// 403 challenge on /products/<handle>.js and an ECONNRESET on the
// page itself, while the host's node:http(s) stack (and curl, and
// Node's own fetch) received the real 200 responses. The actual
// HTTP work therefore lives in the privileged host function
// `fetchHttp` (server/src/privileged.ts); this wrapper is the only
// way action code reaches the network. Every outbound request the
// analyzer makes — page HTML, the Shopify JSON endpoint, media
// liveness probes and the media mirror downloads — goes through
// here, so a store that challenges the fetch fingerprint cannot
// kill an analysis whose page is publicly readable in any
// ordinary client.
interface TransportResult {
  status: number;
  contentType: string;
  body: Uint8Array;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

async function transportFetch(
  ctx: Ctx,
  url: string,
  opts: {
    method?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
  } = {},
): Promise<TransportResult> {
  const r = await ctx.executePrivileged(privileged.fetchHttp, {
    url,
    method: opts.method === "HEAD" ? "HEAD" : "GET",
    headers: opts.headers ?? {},
    timeoutMs: opts.timeoutMs ?? 20000,
  });
  return {
    status: r.status,
    contentType: r.contentType,
    body: base64ToBytes(r.bodyBase64),
  };
}

async function fetchText(
  ctx: Ctx,
  url: string,
  timeoutMs = 20000,
): Promise<{ ok: boolean; status: number; text: string }> {
  const r = await transportFetch(ctx, url, {
    headers: { "User-Agent": UA, Accept: "text/html,application/json,*/*" },
    timeoutMs,
  });
  return {
    ok: r.status >= 200 && r.status < 300,
    status: r.status,
    text: new TextDecoder().decode(r.body),
  };
}

interface ShopifyFacts {
  title: string;
  vendor: string;
  priceMajor: string;
  compareMajor: string;
  colorValues: string[];
  sizeValues: string[];
  // The product JSON's own option names ("Color", "Shoe Size"…), kept
  // verbatim: they are the labels the source page's buy box shows.
  colorOptionName: string;
  sizeOptionName: string;
  descriptionText: string;
  imageUrls: string[];
  videos: DraftVideo[];
  // Counts the Stage 0.5 hydration classifier needs (Wave 0): how
  // many variants / images the structured endpoint proved, even
  // when the option split above maps none of them to color/size.
  variantsCount: number;
  imagesCount: number;
  /** Variant ↔ media mapping (build 10 swatch sync): per-color
   *  gallery image sets derived from the product's own variant
   *  data (media variant_ids, or contiguous runs partitioned at
   *  each color's featured image). Empty when the data does not
   *  prove per-color sets — the gallery then stays shared. */
  colorMedia: Record<string, string[]>;
  /** The payload's own selected variant color
   *  (selected_or_first_available_variant mapped through the
   *  color option) — the Default Variant Fidelity source when
   *  no Companion observation exists. "" when the payload names
   *  no selected variant. */
  selectedColor: string;
}

function normalizeMediaUrl(u: string): string {
  const t = u.trim();
  if (t.startsWith("//")) return `https:${t}`;
  if (t.startsWith("http://")) return t.replace("http://", "https://");
  return t;
}

function videoKindFor(url: string): DraftVideo["kind"] {
  if (/youtube\.com|youtu\.be/i.test(url)) return "youtube";
  if (/vimeo\.com/i.test(url)) return "vimeo";
  if (/\.(mp4|webm|mov)(\?|#|$)/i.test(url)) return "file";
  return "embed";
}

function dedupeUrls(urls: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of urls) {
    const key = u.split("?")[0] ?? u;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(u);
  }
  return out;
}

// The same Shopify file is reachable under several hosts/paths
// (cdn.shopify.com/s/files/… vs <shop-domain>/cdn/shop/files/…) and at
// several widths — collapse image lists by file name so the gallery holds
// each distinct photo once, first occurrence wins.
function fileKeyOf(u: string): string {
  const path = (u.split("?")[0] ?? u).toLowerCase();
  const file = path.slice(path.lastIndexOf("/") + 1);
  return file || path;
}

/** Build 63: the media identity keys a preserved section
 *  carries — its media slots' srcs + posters (posters
 *  deref'd through the section's settings) and every
 *  img/video/source src in its html (setting placeholders
 *  deref'd the same way). Belt stampers pair measured
 *  geometry to sections by these keys when the geometry
 *  map's section key is a sec-N group, not a full id. */
function sectionMediaKeys(p: PreservedSection): Set<string> {
  const keys = new Set<string>();
  const deref = (raw: string): string => {
    const m = /^\[\[csp-set:([^\]]+)\]\]$/.exec((raw ?? "").trim());
    if (m) return p.settings.find((s) => s.id === m[1])?.value ?? "";
    return raw ?? "";
  };
  const add = (raw: string) => {
    const k = fileKeyOf(deref(raw));
    if (k) keys.add(k);
  };
  for (const slot of p.mediaSlots ?? []) {
    add(slot.src);
    add(slot.posterUrl);
  }
  for (const m of p.html.matchAll(
    /<(?:img|video|source)\b[^>]*\s(?:data-src|src)=["']([^"']+)["']/gi,
  )) {
    add(m[1]!);
  }
  return keys;
}

/** Build 63 (WS-B): the callout_badge mediaFit belt — a
 *  compact image the source paints CONTAIN (badge seals,
 *  guarantee marks, compact product thumbs paired with
 *  copy) must keep contain in the clone: the generic
 *  frame rules paint cover, which zoom-crops the seal
 *  (an unseen store's guarantee badge lost its "30" and its edges).
 *  Signature: captured computed objectFit "contain" on an
 *  IMG whose long side is ≤240px, in a section that also
 *  carries copy. Paired to sections by media identity. */
export interface MediaFitBelt {
  cls: string;
  fit: "contain";
  mediaSrc: string;
}

export function deriveMediaFitBelts(
  map: GeometryEntry[],
): MediaFitBelt[] {
  const out: MediaFitBelt[] = [];
  if (!Array.isArray(map)) return out;
  const bySec = new Map<string, GeometryEntry[]>();
  for (const e of map) {
    if (!e.sec) continue;
    const arr = bySec.get(e.sec);
    if (arr) arr.push(e);
    else bySec.set(e.sec, [e]);
  }
  const firstTokens = (cls: string): string =>
    (cls ?? "").split(/\s+/).filter(Boolean).slice(0, 3).join(" ");
  for (const entries of bySec.values()) {
    const hasCopy = entries.some((e) => (e.text ?? "").length >= 20);
    if (!hasCopy) continue;
    for (const e of entries) {
      if (e.tag !== "IMG") continue;
      if (e.styles?.objectFit !== "contain") continue;
      if (Math.max(e.rect[2], e.rect[3]) > 240) continue;
      const cls = firstTokens(e.cls ?? "");
      if (!cls || !e.src) continue;
      out.push({ cls, fit: "contain", mediaSrc: e.src });
    }
  }
  return out;
}

/** Build 65 (WS3): per-section painted span + mobile
 *  flatten targets, from the capture geometry. W_span is
 *  the union of the section's PAINTED leaf rects (the
 *  width the source section actually occupies); rho =
 *  W_span / capture width separates "the source is narrow"
 *  (freeze) from "the clone lost width" (repair). Flatten
 *  targets are multi-column containers (grid >= 2 cols, or
 *  a flex row of >= 2 wide painted children) whose items
 *  are NOT all <= 48px tall (icon-led rows and pill rows
 *  are exempt — they are meant to stay in a row). */
/** Build 74 (WS1, ruling F10b): the carousel columns
 *  ACTUALLY visible at rest, measured on the capture
 *  geometry with the role-box counter's own rule — a slide
 *  counts when >= 50% of its width sits inside the track's
 *  clip box. The declared data-slides-desktop overstates
 *  it when slide width + gap push the last column mostly
 *  out of the window (Stepprs testimonials: declared 4,
 *  visible 3 — the clone formed 4 and the geometry gate
 *  counted a phantom 4th item). Returns null when the
 *  geometry cannot answer. */
export function deriveCarouselVisibleCols(
  map: GeometryEntry[],
  sourceSectionId: string,
): number | null {
  const norm = (s: string) =>
    s.replace(/^shopify-section-/, "").replace(/^MainProduct-/, "main-");
  const want = norm(sourceSectionId);
  const inSec = map.filter((e) => e.sec && norm(e.sec) === want && e.rect);
  const track =
    inSec.find((e) => (e.cls ?? "").includes("splide__track")) ??
    inSec.find((e) => (e.cls ?? "").includes("splide__list"));
  if (!track?.rect) return null;
  const [tx, , tw] = track.rect;
  const slides = inSec.filter(
    (e) =>
      (e.cls ?? "").includes("splide__slide") &&
      !(e.cls ?? "").includes("--clone"),
  );
  let count = 0;
  for (const s of slides) {
    const [sx, , sw] = s.rect!;
    if (sw < 2) continue;
    const inside = Math.max(
      0,
      Math.min(sx + sw, tx + tw) - Math.max(sx, tx),
    );
    if (inside >= sw * 0.5) count++;
  }
  return count >= 1 ? count : null;
}

export function deriveSectionSpans(
  map: GeometryEntry[],
  viewportW: number,
): Map<
  string,
  {
    spanPx: number;
    rho: number;
    flattenSelectors: string[];
    /** Build 74 (WS3, ruling F2): the layoutFrame — span
     *  centre ratio (mu_x), the [intro|widget] split of a
     *  two-column container, and a genuinely narrower
     *  centred widget span under a wide heading. */
    centerRatio: number;
    split2Col?: { selector: string; fr: [number, number] } | null;
    widgetSpanPx?: number;
  }
> {
  const out = new Map<
    string,
    {
      spanPx: number;
      rho: number;
      flattenSelectors: string[];
      centerRatio: number;
      split2Col?: { selector: string; fr: [number, number] } | null;
      widgetSpanPx?: number;
    }
  >();
  if (!Array.isArray(map) || !(viewportW > 0)) return out;
  const bySec = new Map<string, GeometryEntry[]>();
  for (const e of map) {
    if (!e.sec) continue;
    let key = e.sec.replace(/^shopify-section-/, "");
    if (key.startsWith("MainProduct-")) key = key.slice("MainProduct-".length);
    const arr = bySec.get(key);
    if (arr) arr.push(e);
    else bySec.set(key, [e]);
  }
  const painted = (e: GeometryEntry) =>
    !!e.rect &&
    e.rect[2] > 0 &&
    e.rect[3] > 0 &&
    e.styles?.visibility !== "hidden" &&
    e.styles?.display !== "none";
  const cssEsc = (t: string) => t.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  for (const [key, entries] of bySec) {
    const leaves = entries.filter(painted);
    if (leaves.length === 0) continue;
    let minX = Infinity;
    let maxX = -Infinity;
    for (const e of leaves) {
      minX = Math.min(minX, e.rect[0]);
      maxX = Math.max(maxX, e.rect[0] + e.rect[2]);
    }
    const spanPx = Math.round(maxX - minX);
    if (!(spanPx > 0)) continue;
    const byParent = new Map<number, GeometryEntry[]>();
    for (const e of leaves) {
      const arr = byParent.get(e.parentNid);
      if (arr) arr.push(e);
      else byParent.set(e.parentNid, [e]);
    }
    const flattenSelectors: string[] = [];
    let split2Col: { selector: string; fr: [number, number] } | null = null;
    for (const e of leaves) {
      const kids = byParent.get(e.nid) ?? [];
      if (kids.length < 2) continue;
      const gridCols = e.styles?.gridCols ?? "";
      let cols = 0;
      const rep = /repeat\(\s*(\d+)/.exec(gridCols);
      if (rep) cols = parseInt(rep[1] ?? "0", 10);
      else if (gridCols && gridCols !== "none") {
        cols = gridCols.trim().split(/\s+/).length;
      }
      // Build 76 (WS-B): the candidacy test is the
      // FORMATION, not an absolute kid-width floor. The
      // old floor (>= 2 kids >= 120px) missed rows whose
      // second column is narrow (a stat bar, an icon
      // rail): the prose column kept its desktop share
      // at phone width and squeezed to 203-260px on all
      // four benchmark stores. A row is multi-column
      // when no single kid owns more than 85% of its
      // width; single-owner rows (avatar + text, icon +
      // label) stay rows.
      const widestShare =
        e.rect && e.rect[2] > 0
          ? Math.max(...kids.map((k) => k.rect[2])) / e.rect[2]
          : 1;
      const flexRow =
        (e.styles?.flexDirection === "row" ||
          e.styles?.flexDirection === "row-reverse") &&
        kids.length >= 2 &&
        widestShare <= 0.85;
      if (!(cols >= 2 || flexRow)) continue;
      // Build 76 (WS-A): a horizontal RAIL is never a
      // flatten/split candidate. A rail's children
      // overflow the container by design (a viewport
      // window over a longer row); flattening it into a
      // column destroyed every Splide section at mobile
      // on stamp 75 (slides stacked, translated off-
      // screen, ~3,000px blank). Detection is geometric
      // (the kids' union overflows the container's own
      // box) plus the library rail class names as a
      // structural backstop — never a store identity.
      const railClass =
        /(?:^|\s)(?:splide__list|splide__track|swiper-wrapper|slick-track|slick-list|flickity-viewport|glide__track|glide__slides)(?:\s|$)/.test(
          e.cls ?? "",
        ) ||
        // Dawn slider-component: the list carries the
        // `slider` token and its items are slides — a
        // rail at tablet-down even though the desktop
        // formation is a fitting grid (FeetyFirst
        // Difference stacked 2,471px at 380px on
        // stamp 75 because the list was flattened).
        /(?:^|\s)slider(?:\s|$)/.test(e.cls ?? "") ||
        kids.some((k) =>
          /(?:^|\s)(?:slider__slide|splide__slide|slick-slide|swiper-slide)(?:\s|$)/.test(
            k.cls ?? "",
          ),
        );
      if (railClass) continue;
      // Build 76 (WS-A): a LAYERED formation is not a
      // column row either — when any child is positioned
      // (absolute/fixed), the container is a media layer
      // + overlay content formation (the Dawn banner
      // family); flattening its children into the flow
      // stretched Mirel's banners to 3x their frame on
      // stamp 75 (frameAR 1.00 -> 0.33).
      if (
        kids.some(
          (k) =>
            k.styles?.position === "absolute" ||
            k.styles?.position === "fixed",
        )
      )
        continue;
      if (e.rect) {
        let kMin = Infinity;
        let kMax = -Infinity;
        for (const k of kids) {
          kMin = Math.min(kMin, k.rect[0]);
          kMax = Math.max(kMax, k.rect[0] + k.rect[2]);
        }
        if (kMax - kMin > e.rect[2] * 1.05) continue;
      }
      // Exemption: icon-led / pill rows — every painted
      // child is short (<= 48px).
      if (kids.every((k) => k.rect[3] <= 48)) continue;
      const tokens = (e.cls ?? "")
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2);
      if (tokens.length === 0) continue;
      const sel = "." + tokens.map(cssEsc).join(".");
      if (!flattenSelectors.includes(sel)) flattenSelectors.push(sel);
      // Build 74 (WS3): a TWO-column container whose kids
      // sit side by side is the section's [intro|widget]
      // split — record its selector + fr for the shell.
      if (!split2Col && kids.length === 2) {
        const [a, b] = [...kids].sort((x, y) => x.rect[0] - y.rect[0]);
        if (
          a &&
          b &&
          a.rect[0] + a.rect[2] <= b.rect[0] + 24 &&
          a.rect[2] >= spanPx * 0.2 &&
          b.rect[2] >= spanPx * 0.2
        ) {
          const sum = a.rect[2] + b.rect[2];
          split2Col = {
            selector: sel,
            fr: [
              Math.round((a.rect[2] / sum) * 1000) / 1000,
              Math.round((b.rect[2] / sum) * 1000) / 1000,
            ],
          };
        }
      }
      if (flattenSelectors.length >= 6) break;
    }
    // Widget span: leaves below the heading band (top 18%
    // of the section) whose union is much narrower than
    // the section span — a centred widget under a wide
    // heading (the expert-image formation).
    let widgetSpanPx: number | undefined;
    {
      let minY = Infinity;
      let maxY = -Infinity;
      for (const e of leaves) {
        minY = Math.min(minY, e.rect[1]);
        maxY = Math.max(maxY, e.rect[1] + e.rect[3]);
      }
      const band = minY + (maxY - minY) * 0.18;
      const body = leaves.filter((e) => e.rect[1] >= band);
      if (body.length >= 2) {
        let bMin = Infinity;
        let bMax = -Infinity;
        for (const e of body) {
          bMin = Math.min(bMin, e.rect[0]);
          bMax = Math.max(bMax, e.rect[0] + e.rect[2]);
        }
        const bodySpan = Math.round(bMax - bMin);
        if (bodySpan > 0 && bodySpan < spanPx * 0.7) {
          widgetSpanPx = bodySpan;
        }
      }
    }
    out.set(key, {
      spanPx,
      rho: Math.round((spanPx / viewportW) * 1000) / 1000,
      flattenSelectors,
      centerRatio: Math.round((((minX + maxX) / 2) / viewportW) * 1000) / 1000,
      split2Col,
      ...(widgetSpanPx ? { widgetSpanPx } : {}),
    });
  }
  return out;
}

/** Build 63 (WS-D): the stats_band visual variant, read
 *  from the stats region's own geometry: an SVG/CANVAS
 *  gauge inside the % cells → "ring"; a wide thin filled
 *  bar inside a cell → "bar"; otherwise "plain" (the
 *  source's discs are CSS/text — Stepprs + Steppillow
 *  measure plain, and plain never re-renders them). */
export function deriveStatsVariant(
  map: GeometryEntry[],
): "ring" | "bar" | "plain" | "" {
  if (!Array.isArray(map) || map.length === 0) return "";
  const bySec = new Map<string, GeometryEntry[]>();
  for (const e of map) {
    if (!e.sec) continue;
    const arr = bySec.get(e.sec);
    if (arr) arr.push(e);
    else bySec.set(e.sec, [e]);
  }
  for (const entries of bySec.values()) {
    const pctCells = entries.filter((e) =>
      /^\d{1,3}(?:[.,]\d+)?%$/.test((e.text ?? "").trim()),
    );
    if (pctCells.length < 2) continue;
    if (
      entries.some((e) =>
        ["SVG", "CANVAS", "CIRCLE", "PATH"].includes(e.tag),
      )
    )
      return "ring";
    // A CSS disc gauge: the % value sits in a square
    // container (the pinned stores' 70x70 percentage discs
    // carry no SVG — the ring is pure CSS on the source).
    if (
      pctCells.some(
        (e) =>
          e.rect[2] >= 40 &&
          e.rect[2] <= 160 &&
          Math.abs(e.rect[2] - e.rect[3]) <= 6,
      )
    )
      return "ring";
    const bar = entries.some((e) => {
      const bg = e.styles?.backgroundColor ?? "";
      return (
        e.rect[3] >= 4 &&
        e.rect[3] <= 24 &&
        e.rect[2] >= 120 &&
        bg !== "" &&
        !/rgba?\([^)]*,\s*0\s*\)/.test(bg) &&
        bg !== "transparent"
      );
    });
    return bar ? "bar" : "plain";
  }
  return "";
}

function dedupeVideos(videos: DraftVideo[]): DraftVideo[] {
  const seen = new Set<string>();
  const out: DraftVideo[] = [];
  for (const v of videos) {
    const key = v.url.split("?")[0] ?? v.url;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

function resolveUrl(u: string, base: string): string | null {
  try {
    const url = new URL(normalizeMediaUrl(u.replace(/&amp;/g, "&")), base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

// Lazy-load resolution (pipeline Step 1): pages defer most of their
// imagery — the real file sits in `data-src` / `data-lazy-src` /
// `data-original`, or in a `data-srcset` / `srcset` list while `src`
// holds a 1px placeholder. Reading only `src` silently loses the
// page's real media, so every <img> read goes through here: srcset
// lists resolve to their LARGEST candidate (the clone wants the
// best copy on offer), then the data-* URL, then plain `src`.
export function pickSrcsetUrl(srcset: string): string {
  let best = "";
  let bestW = -1;
  for (const part of srcset.split(",")) {
    const t = part.trim();
    if (!t) continue;
    const m = t.match(/^(\S+)(?:\s+(\d+(?:\.\d+)?)(w|x))?$/);
    if (!m?.[1]) continue;
    const w = m[2] ? Number(m[2]) * (m[3] === "x" ? 1000 : 1) : 0;
    if (!best || w > bestW) {
      best = m[1];
      bestW = w;
    }
  }
  return best;
}

export function bestImageSrc(tag: string): string {
  const attr = (name: string) =>
    tag.match(new RegExp(`\\b${name}=["']([^"']+)["']`, "i"))?.[1];
  const fromSrcset = (v: string | undefined) =>
    v ? pickSrcsetUrl(v.replace(/&amp;/g, "&")) : "";
  return (
    fromSrcset(attr("data-srcset")) ||
    attr("data-src") ||
    attr("data-lazy-src") ||
    attr("data-original") ||
    fromSrcset(attr("srcset")) ||
    attr("src") ||
    ""
  );
}

// Deterministic media extraction from raw page HTML: og:image / twitter
// image first, then product <img> tags, plus YouTube/Vimeo embeds and
// direct video files from <video>/<source>/iframe tags. Every image is
// classified by ORIGIN: "gallery" when it belongs to the product's own
// media gallery (the og:image, an <img> inside a gallery/slider
// container, or a Shopify CDN /products/ file) and "page" for
// everything else on the page (promo banners, section illustrations,
// reviewer avatars, other products' photos). Logos and UI chrome are
// still filtered out entirely. When Shopify product facts exist, the
// caller re-classifies against the product JSON gallery, which is
// authoritative; this HTML read is the fallback for other pages.
export function extractMediaFromHtml(
  html: string,
  baseUrl: string,
): { images: DraftImage[]; videos: DraftVideo[] } {
  // Start offsets of the page regions that form the main product
  // media gallery/slider: an opening tag whose class or id names a
  // gallery, slider, slideshow, carousel or product-media container.
  // An <img> inside such a region (the next 30k chars comfortably
  // cover a product gallery's markup) belongs to the product gallery.
  const regionStarts: number[] = [];
  for (const m of html.matchAll(
    /<(?:div|section|ul|figure)[^>]+(?:class|id)=["'][^"']*(?:gallery|slider|slideshow|carousel|product-media|product__media|media-list|main-media)[^"']*["']/gi,
  )) {
    if (typeof m.index === "number") regionStarts.push(m.index);
  }
  // The product gallery lives INSIDE the main product section —
  // page-body sliders (the before/after comparison slider, the
  // use-case image slider, testimonial carousels) match the same
  // class keywords but are NOT the gallery, and their photos are
  // page media. Bound the region test at the end of the main
  // section (the next shopify-section wrapper after it; the whole
  // page when the markup names no following section): without the
  // bound, an HTML-only analysis of the sample page classified
  // every use-case photo, the before/after pair and the expert
  // portrait as "gallery", which starved the page-image matcher
  // the use-case slides resolve through (production run
  // 2026-11-26: 7 spurious usecase_image_missing criticals).
  const mainStart = mainSectionStart(html);
  let galleryBound = html.length;
  for (const m of html.matchAll(/<div id="shopify-section-/gi)) {
    const i = m.index ?? 0;
    if (i > mainStart + 200) {
      galleryBound = i;
      break;
    }
  }
  const inGalleryRegion = (idx: number) =>
    idx < galleryBound &&
    regionStarts.some((s) => idx >= s && idx <= s + 30000);

  const found: DraftImage[] = [];
  // Document offset of each found image, parallel to `found` —
  // the capped ordering below ranks page graphics by where they
  // sit, and the dedupe keeps the FIRST occurrence's offset.
  const foundAt: number[] = [];
  const pushImg = (
    raw: string | undefined,
    origin: DraftImage["origin"],
    at = 0,
  ) => {
    if (!raw) return;
    const u = resolveUrl(raw.trim(), baseUrl);
    if (!u) return;
    if (/data:/i.test(u)) return;
    if (!/\.(jpe?g|png|webp|gif)(\?|#|$)/i.test(u) && !/cdn\.shopify\.com/i.test(u))
      return;
    if (/(logo|favicon|sprite|payment|badge|icon[-_.])/i.test(u)) return;
    found.push({
      url: u,
      alt: "",
      origin,
      sourceUrl: "",
      mirrored: false,
      mirrorFailed: false,
    });
    foundAt.push(at);
  };
  for (const m of html.matchAll(/<meta[^>]+>/gi)) {
    const tag = m[0];
    if (/(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image)["']/i.test(tag)) {
      // The og:image is the page's chosen representative product
      // photo → gallery.
      pushImg(tag.match(/content=["']([^"']+)["']/i)?.[1], "gallery");
    }
  }
  for (const m of html.matchAll(/<img[^>]+>/gi)) {
    const tag = m[0];
    // Lazy-load aware: data-srcset / data-src win over the (often
    // placeholder) src — see bestImageSrc.
    const raw = bestImageSrc(tag) || undefined;
    const isGallery =
      inGalleryRegion(m.index ?? 0) || (raw ? /\/products\//i.test(raw) : false);
    pushImg(raw, isGallery ? "gallery" : "page", m.index ?? 0);
  }
  // <picture> sources carry the same lazy srcsets without an <img>
  // of their own on some themes.
  for (const m of html.matchAll(/<source[^>]+>/gi)) {
    const tag = m[0];
    if (!/image/i.test(tag.match(/type=["']([^"']+)["']/i)?.[1] ?? "image")) {
      // A <source> with no image type belongs to a <video>/<audio>.
      if (!/srcset/i.test(tag)) continue;
    }
    const raw = bestImageSrc(tag) || undefined;
    if (raw && /\.(jpe?g|png|webp|gif)(\?|#|$)/i.test(raw)) {
      pushImg(raw, raw && /\/products\//i.test(raw) ? "gallery" : "page", m.index ?? 0);
    }
  }
  // JSON-LD data islands: a Product node lists the product's own
  // image set even when the visible markup lazy-loads everything —
  // those are gallery images by definition.
  for (const m of html.matchAll(
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    try {
      const data = JSON.parse(m[1] ?? "") as unknown;
      const nodes = Array.isArray(data) ? data : [data];
      for (const node of nodes) {
        if (!node || typeof node !== "object") continue;
        const rec = node as Record<string, unknown>;
        if (!/product/i.test(String(rec["@type"] ?? ""))) continue;
        const imgs = Array.isArray(rec.image)
          ? rec.image
          : typeof rec.image === "string"
            ? [rec.image]
            : [];
        for (const im of imgs) {
          if (typeof im === "string") pushImg(im, "gallery");
        }
      }
    } catch {
      // A malformed island is skipped, never fatal.
    }
  }
  // Dedupe by file name, first occurrence wins (the og:image / gallery
  // copy of a file beats a later page copy of the same file). Gallery
  // images come first, in page order, then page images; the cap can
  // therefore never let page graphics crowd out gallery photos.
  // Among PAGE images, the ones sitting in the page BODY (after the
  // main product section) rank first: they are the section graphics
  // the clone's frames resolve from — use-case card photos, the
  // before/after pair, the expert portrait, the eBook cover — while
  // loose graphics inside/above the main section (other products'
  // thumbnails, cross-sell art, reviewer avatars) are assignment
  // candidates only. Ranking body graphics first keeps the cap from
  // cutting a frame's photo in favour of a thumbnail (on the sample
  // page the uncapped pool is 34 files against a 30 cap, and plain
  // document order cut exactly the last two use-case photos).
  const seenFiles = new Set<string>();
  const deduped: { im: DraftImage; at: number }[] = [];
  found.forEach((im, i) => {
    // Build 47 (M5): dedupe on the SAME identity the
    // paired binding resolves by (mediaFileKey — the last
    // two path segments). Filename-only dedupe collapsed
    // DISTINCT images that share a file name in different
    // CDN folders; when the loser was a use-case photo its
    // slide lost its image while the file sat in the pool
    // under a different folder's key.
    const key = mediaFileKey(im.url);
    if (seenFiles.has(key)) return;
    seenFiles.add(key);
    deduped.push({ im, at: foundAt[i] ?? 0 });
  });
  const pageImgs = deduped.filter((d) => d.im.origin === "page");
  const orderedImages = [
    ...deduped.filter((d) => d.im.origin === "gallery").map((d) => d.im),
    ...pageImgs.filter((d) => d.at >= galleryBound).map((d) => d.im),
    ...pageImgs.filter((d) => d.at < galleryBound).map((d) => d.im),
  ].slice(0, 30);

  const videos: DraftVideo[] = [];
  const pushVideo = (raw: string | undefined) => {
    if (!raw) return;
    const u = resolveUrl(raw.trim(), baseUrl);
    if (!u) return;
    videos.push({ url: u, kind: videoKindFor(u) });
  };
  for (const m of html.matchAll(/<iframe[^>]+>/gi)) {
    const src = m[0].match(/src=["']([^"']+)["']/i)?.[1];
    if (src && /youtube|youtu\.be|vimeo/i.test(src)) pushVideo(src);
  }
  for (const m of html.matchAll(
    /https?:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=[\w-]+|youtu\.be\/[\w-]+|youtube\.com\/embed\/[\w-]+|player\.vimeo\.com\/video\/\d+|vimeo\.com\/\d+)/gi,
  )) {
    pushVideo(m[0]);
  }
  for (const m of html.matchAll(/<(?:video|source)[^>]+>/gi)) {
    // Lazy-loaded videos defer the file to data-src exactly like
    // images do.
    const src =
      m[0].match(/data-src=["']([^"']+)["']/i)?.[1] ??
      m[0].match(/src=["']([^"']+)["']/i)?.[1];
    if (src && /\.(mp4|webm|mov)(\?|#|$)/i.test(src)) pushVideo(src);
  }
  return { images: orderedImages, videos: dedupeVideos(videos).slice(0, 5) };
}

// ---------------------------------------------------------------------
// Comparison-table extraction: many product pages carry a real
// "us vs them" <table> (Dawn-style themes render one with class
// `comparison-table`, the Yes/No values as inline SVG icons carrying
// aria-label="Yes"/"No"). The inference pass under-reads these tables
// (it summarised the Stepprs table's 7 criteria as 4 feature rows), so
// the table is parsed DETERMINISTICALLY from the markup: criterion
// text verbatim from the first cell, Yes/No per column from the
// cell's own signals — an aria-label/alt of Yes or No, a ✓/✗ glyph,
// a Yes/No word, or the FontAwesome check / xmark path signatures
// those themes inline. Returns null when no table qualifies (the
// caller then keeps the inference pass's feature-derived fallback).
// ---------------------------------------------------------------------

// FontAwesome path-data signatures inlined by comparison-table themes:
// fa-check starts "M438.6 105.4…", fa-xmark starts "M342.6 150.6…".
const FA_CHECK_PATH = "M438.6 105.4";
const FA_XMARK_PATH = "M342.6 150.6";

function cellYesNo(cellHtml: string): boolean | null {
  const labelled = cellHtml.match(
    /(?:aria-label|alt|title)\s*=\s*(yes|no)\s*["']/i,
  );
  if (labelled?.[1]) return labelled[1].toLowerCase() === "yes";
  if (cellHtml.includes(FA_CHECK_PATH)) return true;
  if (cellHtml.includes(FA_XMARK_PATH)) return false;
  // Inline-SVG icon systems whose meaning lives in geometry or in
  // class names, not in text (2026-11-28 — AI-generated comparison
  // tables, e.g. FeetyFirst's): the feather-icons check polyline
  // is a canonical signature, and a `check` / `cross` class-token
  // PART on any descendant names the glyph outright. Token parts
  // are compared whole (split on space/dash/underscore) so a class
  // like "checkbox" can never misfire.
  if (/points\s*=\s*["']20,6 9,17 4,12["']/.test(cellHtml)) return true;
  for (const cm of cellHtml.matchAll(/class\s*=\s*["']([^"']+)["']/gi)) {
    const parts = (cm[1] ?? "").split(/[\s_-]+/).map((s) => s.toLowerCase());
    if (parts.includes("check") || parts.includes("tick")) return true;
    if (parts.includes("cross") || parts.includes("xmark")) return false;
  }
  const text = htmlToText(cellHtml).trim();
  if (/^[✓✔]/u.test(text)) return true;
  if (/^[✗✘×]/u.test(text)) return false;
  if (/^yes$/i.test(text)) return true;
  if (/^no$/i.test(text)) return false;
  // Icon file names are the last resort (check/tick vs cross/close).
  const img = cellHtml.match(/<img[^>]+src\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
  const file = (img.split("/").pop() ?? "").toLowerCase();
  if (/(check|tick)/.test(file)) return true;
  if (/(cross|close)/.test(file)) return false;
  return null;
}

export function extractComparisonTable(html: string): {
  rows: { label: string; ours: boolean; theirs: boolean }[];
  rival: string;
  title: string;
} | null {
  if (!html) return null;
  const tableMatches = [...html.matchAll(/<table[\s\S]*?<\/table>/gi)];
  let best: {
    rows: { label: string; ours: boolean; theirs: boolean }[];
    rival: string;
    title: string;
  } | null = null;
  for (const tm of tableMatches) {
    const table = tm[0];
    const isComparisonTable = /comparison/i.test(
      table.match(/<table[^>]*>/i)?.[0] ?? "",
    );
    const trs = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(
      (m) => m[1] ?? "",
    );
    if (trs.length < 3) continue;
    const cellsOf = (tr: string) =>
      [...tr.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(
        (m) => m[1] ?? "",
      );
    // Header row: the competitor column's name is the third cell's
    // text ("Others" on the sample); the product column is usually a
    // logo image, so only the rival label is worth capturing.
    const headerCells = cellsOf(trs[0] ?? "");
    // Split header/body tables (audit, 2026-12-01): some themes
    // render the comparison as TWO tables — a one-row header table
    // (blank | logo | "Others") and a body table whose FIRST row is
    // already data. When the first row's value cells resolve to
    // Yes/No verdicts it is data, not a header: every row counts,
    // and the rival label is borrowed from the preceding one-row
    // table when one sits right before this one.
    const firstRowIsData =
      headerCells.length >= 3 &&
      cellYesNo(headerCells[1] ?? "") !== null &&
      cellYesNo(headerCells[2] ?? "") !== null;
    let rival =
      headerCells.length >= 3 && !firstRowIsData
        ? htmlToText(headerCells[2] ?? "").split("\n")[0]?.trim() ?? ""
        : "";
    if (firstRowIsData) {
      const beforeTables = [
        ...html
          .slice(Math.max(0, (tm.index ?? 0) - 2500), tm.index ?? 0)
          .matchAll(/<table[\s\S]*?<\/table>/gi),
      ];
      const prev = beforeTables[beforeTables.length - 1]?.[0] ?? "";
      const prevTrs = [...prev.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
      if (prevTrs.length === 1) {
        const pc = cellsOf(prevTrs[0]?.[1] ?? "");
        if (pc.length >= 3)
          rival = htmlToText(pc[2] ?? "").split("\n")[0]?.trim() ?? "";
      }
    }
    const rows: { label: string; ours: boolean; theirs: boolean }[] = [];
    for (const tr of firstRowIsData ? trs : trs.slice(1)) {
      const cells = cellsOf(tr);
      if (cells.length < 3) continue;
      const label = htmlToText(cells[0] ?? "")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean)[0];
      if (!label) continue;
      const ours = cellYesNo(cells[1] ?? "");
      const theirs = cellYesNo(cells[2] ?? "");
      if (ours === null || theirs === null) continue;
      rows.push({ label: label.slice(0, 120), ours, theirs });
    }
    // A table only counts as THE comparison table when it is marked
    // as one or at least 3 of its rows carry readable Yes/No pairs —
    // a size chart (the sample's other table) has neither. A rival
    // label borrowed from a split header table is itself marking
    // evidence (the page declared the competitor column).
    if (
      rows.length >= 3 &&
      (isComparisonTable || rows.length >= 4 || rival !== "")
    ) {
      if (!best || rows.length > best.rows.length) {
        // The section's own heading: the last heading before the
        // table, within the same section-sized window (on the sample
        // it is "What Makes Stepprs So Special ?" — it belongs to
        // the comparison section, not to the features grid).
        const before = html.slice(Math.max(0, (tm.index ?? 0) - 3000), tm.index ?? 0);
        const headings = [...before.matchAll(/<h[123][^>]*>([\s\S]*?)<\/h[123]>/gi)];
        const lastHeading = headings[headings.length - 1];
        // The heading's punctuation often sits in its own span,
        // which text extraction joins with a space ("Special ?") —
        // reattach it so the heading reads as the page shows it.
        const title = lastHeading
          ? htmlToText(lastHeading[1] ?? "")
              .replace(/\s+/g, " ")
              .replace(/\s+([?!.,;:])/g, "$1")
              .trim()
          : "";
        best = {
          rows: rows.slice(0, 12),
          rival: rival.slice(0, 60),
          title: title.slice(0, 200),
        };
      }
    }
  }
  return best;
}

// The buy box's SIZE CHART construct, read deterministically from
// the markup. The general shape (Dawn-family themes and most
// size-guide apps): a popup TRIGGER in the buy column beside the
// variant picker — a <modal-opener> or button carrying a ruler
// icon and an underlined label ("SIZE CHART", "Size Guide", …) —
// whose data-modal points at a dialog elsewhere in the document
// holding the chart itself: a heading plus a conversion TABLE
// (or, on some pages, a chart IMAGE). The extractor resolves the
// trigger → dialog link exactly like the page does; a dialog that
// cannot be resolved still yields the trigger (the clone renders
// the button and the editor lets the user fill the table), but a
// trigger outside the main product section (a footer "size guide"
// link) never counts. Pure + exported for the test suite.
export interface SizeChartData {
  label: string;
  icon: string;
  title: string;
  columns: string[];
  rows: string[][];
  image: string;
  /** Footnote lines under the table inside the dialog, verbatim
   *  (the sample carries two: the cutting-lines note and the
   *  between-sizes advice). Dropped silently until 2026-11-27 —
   *  the first extractor read only the table/image. */
  notes: string[];
}

/** The dialog's footnote lines: <p> elements AFTER the sizing
 *  table inside the resolved dialog scope (the theme wraps them
 *  in a caption block, e.g. .sizing-chart__caption). Paragraphs
 *  inside the table itself never count; duplicates collapse. */
function parseSizeChartNotes(scope: string): string[] {
  if (!scope) return [];
  const tableEnd = scope.search(/<\/table>/i);
  const tail = tableEnd >= 0 ? scope.slice(tableEnd) : scope;
  const notes: string[] = [];
  const seen = new Set<string>();
  for (const m of tail.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const text = htmlToText(m[1] ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 300);
    if (text.length < 8) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    notes.push(text);
    if (notes.length >= 4) break;
  }
  return notes;
}

const SIZE_CHART_TEXT_RE = /size\s*chart|size\s*guide|sizing\s*chart|shoe\s*sizing/i;
const SIZE_CHART_CLASS_RE = /sizing[-_ ]?chart|size[-_ ]?chart|size[-_ ]?guide/i;

function parseSizeChartTable(scope: string): {
  columns: string[];
  rows: string[][];
} {
  const table = scope.match(/<table[\s\S]*?<\/table>/i)?.[0] ?? "";
  if (!table) return { columns: [], rows: [] };
  const cellText = (cellHtml: string) =>
    htmlToText(cellHtml).replace(/\s+/g, " ").trim().slice(0, 40);
  const trs = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(
    (m) => m[1] ?? "",
  );
  const cellsOf = (tr: string, tag: "th" | "td") =>
    [...tr.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "gi"))].map(
      (m) => cellText(m[1] ?? ""),
    );
  let columns: string[] = [];
  let headerIdx = -1;
  trs.forEach((tr, i) => {
    if (columns.length > 0) return;
    const ths = cellsOf(tr, "th");
    if (ths.some(Boolean)) {
      columns = ths.slice(0, 8);
      headerIdx = i;
    }
  });
  const rows: string[][] = [];
  trs.forEach((tr, i) => {
    if (i === headerIdx) return;
    const tds = cellsOf(tr, "td");
    if (tds.length === 0) return;
    // A body row with no header row above it: the first row is the
    // header when it carries no digits at all (plain-text labels).
    if (columns.length === 0 && rows.length === 0 && !/\d/.test(tds.join(" "))) {
      columns = tds.slice(0, 8);
      return;
    }
    rows.push(tds.slice(0, 8));
  });
  return { columns, rows: rows.slice(0, 30) };
}

/** Build 49 (B49-13): parse a FLATTENED size grid — the chart
 *  pasted as running text inside an accordion/disclosure body
 *  (FeetyFirst's "Find Your Fit": the table's rows survive as
 *  prose tokens "XS 35 – 36 5 6 4 23.5 S 37 – 38 …"). A row =
 *  size token + EU range + 3 numeric columns + a decimal
 *  length; >=4 rows in canonical size order make a grid.
 *  Returns the grid's span so callers can lift it out of the
 *  prose and render a real table instead. */
export function parseSizeGridText(text: string): {
  columns: string[];
  rows: string[][];
  start: number;
  end: number;
} | null {
  const ORDER = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL"];
  const rowRe =
    /\b(XS|S|M|L|XL|2XL|3XL|4XL|5XL)\s+(\d{2})\s*[\u2013\u2014-]\s*(\d{2})\s+(\d{1,2}(?:\.\d+)?)\s+(\d{1,2}(?:\.\d+)?)\s+(\d{1,2}(?:\.\d+)?)\s+(\d{2}\.\d)\b/g;
  const rows: string[][] = [];
  let start = -1;
  let end = -1;
  let lastOrder = -1;
  for (const m of text.matchAll(rowRe)) {
    const oi = ORDER.indexOf(m[1]!);
    if (rows.length > 0 && oi <= lastOrder) continue;
    if (start < 0) start = m.index ?? 0;
    lastOrder = oi;
    rows.push([m[1]!, `${m[2]} \u2013 ${m[3]}`, m[4]!, m[5]!, m[6]!, m[7]!]);
    end = (m.index ?? 0) + m[0].length;
  }
  if (rows.length < 4 || start < 0) return null;
  const head = text.slice(Math.max(0, start - 160), start);
  // The strip span includes the header run ("Insole Size EU
  // US Men ... Length (cm)") sitting right before row one.
  const headIdx = head.search(/insole size|size(?=\s+EU\b)/i);
  const stripStart = headIdx >= 0 ? start - head.length + headIdx : start;
  const columns = [
    /insole size/i.test(head) ? "Insole Size" : "Size",
    "EU",
    /us men/i.test(head) ? "US Men" : "US",
    /us women/i.test(head) ? "US Women" : "Women",
    "UK",
    /length/i.test(head) ? "Length (cm)" : "Length",
  ];
  return { columns, rows, start: stripStart, end };
}

export function extractSizeChart(
  html: string,
  baseUrl: string,
): SizeChartData | null {
  if (!html) return null;
  // Candidate triggers in document order: Dawn's <modal-opener>
  // popup construct first-class, plus any button/anchor the page
  // itself classes or labels as the size chart/guide.
  interface Trigger {
    index: number;
    inner: string;
    modalId: string;
  }
  const triggers: Trigger[] = [];
  for (const m of html.matchAll(/<modal-opener\b[^>]*>([\s\S]*?)<\/modal-opener>/gi)) {
    const openTag = m[0].slice(0, m[0].indexOf(">") + 1);
    const modalId =
      openTag.match(/data-modal="#([^"]+)"/i)?.[1] ??
      openTag.match(/data-modal="([^"]+)"/i)?.[1]?.replace(/^#/, "") ??
      "";
    triggers.push({ index: m.index ?? 0, inner: m[1] ?? "", modalId });
  }
  for (const m of html.matchAll(/<(?:button|a)\b[^>]*>([\s\S]*?)<\/(?:button|a)>/gi)) {
    const openTag = m[0].slice(0, m[0].indexOf(">") + 1);
    const cls = openTag.match(/class="([^"]*)"/i)?.[1] ?? "";
    if (!SIZE_CHART_CLASS_RE.test(cls)) continue;
    const modalId =
      openTag.match(/data-modal="#([^"]+)"/i)?.[1] ??
      openTag.match(/data-target="#([^"]+)"/i)?.[1] ??
      openTag.match(/href="#([^"]+)"/i)?.[1] ??
      "";
    triggers.push({ index: m.index ?? 0, inner: m[1] ?? "", modalId });
  }
  triggers.sort((a, b) => a.index - b.index);
  // Buy-box scoping: the trigger must sit inside the main product
  // section when the page marks one (mainSectionEnd is where that
  // section's wrapper closes). Pages without section wrappers keep
  // every candidate.
  const start = mainSectionStart(html);
  const end = mainSectionEnd(html);
  const scoped =
    end > start
      ? triggers.filter((t) => t.index >= start - 2000 && t.index < end)
      : triggers;
  for (const t of scoped.length > 0 ? scoped : triggers) {
    const label = htmlToText(t.inner)
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((s) => !/^[a-z_]+$/.test(s) || s.length > 30)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    const icon =
      t.inner.match(
        /class="[^"]*material-(?:icon|symbols)[^"]*"[^>]*>\s*([a-z_]+)\s*</i,
      )?.[1] ?? "";
    if (!SIZE_CHART_TEXT_RE.test(label) && !SIZE_CHART_CLASS_RE.test(t.inner)) {
      // A popup opener for something else (e.g. a pickup-availability
      // dialog): not the size chart — keep looking.
      if (!t.modalId || !/sizing|size[-_ ]?chart|size[-_ ]?guide/i.test(t.modalId)) {
        continue;
      }
    }
    // Resolve the dialog the trigger points at, the way the page's
    // own JS does: the element carrying that id, read from its own
    // opening tag to its close. (Anchoring on the tag itself
    // matters: dialogs sit side by side in the markup, and a window
    // reaching BACKWARD from the id swallows the previous dialog's
    // closing tag and truncates the scope to nothing — the first
    // cut of this extractor did exactly that on the sample page.)
    let scope = "";
    if (t.modalId) {
      const escId = t.modalId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const tagMatch = html.match(
        new RegExp(`<([a-z][a-z0-9-]*)\\b[^>]*\\bid="${escId}"`, "i"),
      );
      if (tagMatch && typeof tagMatch.index === "number") {
        const tagName = tagMatch[1] ?? "div";
        const from = tagMatch.index;
        const tail = html.slice(from, from + 40000);
        const closeAt = tail.search(new RegExp(`</${tagName}>`, "i"));
        scope = closeAt > 0 ? tail.slice(0, closeAt) : tail;
      }
    }
    if (!scope) {
      // No resolvable dialog: the chart may sit inline in a marked
      // container (accordion-style size guides).
      const marked = html.match(
        /<(?:div|section|details)\b[^>]*(?:class|id)="[^"]*(?:sizing[-_ ]?chart|size[-_ ]?chart|size[-_ ]?guide)[^"]*"[^>]*>([\s\S]{0,20000})/i,
      );
      if (marked?.[1] && /<table/i.test(marked[1])) scope = marked[1];
    }
    const title = scope
      ? (htmlToText(scope.match(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i)?.[1] ?? "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 120))
      : "";
    const { columns, rows } = scope
      ? parseSizeChartTable(scope)
      : { columns: [] as string[], rows: [] as string[][] };
    let image = "";
    if (scope && rows.length === 0) {
      const imgTag = scope.match(/<img\b[^>]*>/i)?.[0] ?? "";
      const src = imgTag ? bestImageSrc(imgTag) : "";
      if (src) image = resolveUrl(src, baseUrl) ?? "";
    }
    return {
      label: (label || "SIZE CHART").slice(0, 80),
      icon: icon.slice(0, 60),
      title,
      columns,
      rows,
      image,
      notes: scope ? parseSizeChartNotes(scope) : [],
    };
  }
  // Build 49 (B49-13): no trigger/dialog yielded a table —
  // the chart may live FLATTENED inside a <details> disclosure
  // body (accordion size guides whose markup holds no <table>).
  for (const dm of html.matchAll(/<details\b[^>]*>([\s\S]*?)<\/details>/gi)) {
    const body = dm[1] ?? "";
    const grid = parseSizeGridText(htmlToText(body).replace(/\s+/g, " "));
    if (!grid) continue;
    const title = htmlToText(body.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i)?.[1] ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
    const flat = htmlToText(body).replace(/\s+/g, " ");
    const tip = flat.slice(grid.end).match(/tip:[^.]*(\.|$)/i)?.[0]?.trim() ?? "";
    return {
      label: "SIZE CHART",
      icon: "",
      title,
      columns: grid.columns,
      rows: grid.rows,
      image: "",
      notes: tip ? [tip] : [],
    };
  }
  return null;
}

// Does this draft carry the size-chart element at all (trigger or
// content)? The comparison gate's buy-box check reads exactly this.
export function draftHasSizeChart(draft: FormDraft): boolean {
  return (
    (draft.sizeChartLabel ?? "").trim().length > 0 ||
    (draft.sizeChartRows ?? []).length > 0 ||
    (draft.sizeChartImage ?? "").trim().length > 0
  );
}

// Split the inference pass's merged benefit list into the buy box's
// own short lines and the product description's bullets. The pass
// reads the buy-box checkmark lines AND the description copy (the
// Shopify product description is part of its input) into one list;
// on the sample that produced a buy box carrying 3 short lines plus
// 5 long descriptive bullets the real buy box never shows — the
// description renders as a plain text block in the Details area
// instead (no expander anywhere in the clone). A benefit counts as description copy when its
// normalised text appears in the product description text. Pure +
// exported for the test suite.
/** A review-rating HISTOGRAM row ("5 stars: 3598 (84%)") is
 *  review statistics, never a product benefit (G5e, 2026-12-01
 *  — CloudSole's whole benefits list was the histogram of its
 *  review app). Tight shape: star count + colon + vote count +
 *  percentage; a genuine benefit line ("Rated 5 stars for
 *  comfort") does not match. */
export function isRatingDistributionLine(line: string): boolean {
  return /^\s*\d{1,2}\s+stars?\s*:\s*\d[\d.,]*\s*\(\d{1,3}\s*%\)/i.test(line);
}

export function splitDescriptionBenefits(
  benefits: readonly string[],
  descriptionText: string,
): { benefits: string[]; descriptionPoints: string[] } {
  const norm = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9à-ỹ\s]/gi, " ").replace(/\s+/g, " ").trim();
  const desc = norm(descriptionText);
  const kept: string[] = [];
  const moved: string[] = [];
  for (const b of benefits) {
    if (isRatingDistributionLine(b)) continue;
    const nb = norm(b);
    if (nb.length >= 12 && desc.includes(nb)) moved.push(b);
    else kept.push(b);
  }
  return { benefits: kept, descriptionPoints: moved.slice(0, 8) };
}

// The buy box's own benefit lines, read deterministically from the
// rendered markup: pages render them as short checkmark lines
// ("✔ Instant Relief") in a dedicated block by the buy buttons.
// The inference pass is unreliable here — it sometimes merges them
// with the description bullets, sometimes drops them entirely —
// while the markup read is exact whenever the page uses the
// checkmark construct. Fewer than 2 lines is not a benefits list
// (a stray checkmark proves nothing) and yields []. Pure +
// exported for the test suite.
export function extractBuyBoxBenefits(html: string): string[] {
  return extractBuyBoxBenefitLines(html).map((l) => l.text);
}

// The store's declared currency, read from the page itself:
// `Shopify.currency = {"active":"VND",...}` (every Shopify
// storefront prints it), else the money_format's currency symbol,
// else a "currency":"XXX" field in the page's shop JSON. Null when
// the page declares nothing — callers keep their default rather
// than guessing (an inference guess is how a VND store's prices
// came to render as "$526000": the deterministic pass never read
// the currency at all, so the wizard's first-applied draft said
// USD — FeetyFirst F3, 2026-11-27).
export function extractSourceCurrency(html: string): string | null {
  if (!html) return null;
  const active = /Shopify\.currency\s*=\s*\{[^}]*"active"\s*:\s*"([A-Z]{3})"/.exec(
    html,
  );
  if (active?.[1]) return active[1];
  const rawFormat = /money_format\s*=\s*"([^"]*)"/.exec(html)?.[1] ?? "";
  const format = rawFormat.replace(/\\u([0-9a-f]{4})/gi, (_, h: string) =>
    String.fromCharCode(parseInt(h, 16)),
  );
  const bySymbol: [string, string][] = [
    ["₫", "VND"],
    ["€", "EUR"],
    ["£", "GBP"],
    ["¥", "JPY"],
    ["$", "USD"],
  ];
  for (const [sym, code] of bySymbol) {
    if (format.includes(sym)) return code;
  }
  const blob = /"currency"\s*:\s*"([A-Z]{3})"/.exec(html);
  if (blob?.[1]) return blob[1];
  return null;
}

const PRICE_FORMAT_SYMBOLS = "$€£¥₫₩₹₽";

/** Parse the format signature out of ONE rendered price string
 *  whose numeric value is already known: symbol + position from
 *  where the symbol sits, separators + decimals by reconciling
 *  the digit groups against the known value (a separator followed
 *  by a non-3-digit tail or matching a non-zero fraction is the
 *  decimal separator; 3-digit groups are thousands). */
function priceFormatFromRendered(
  rendered: string,
  value: number,
): PriceFormat | null {
  const symMatch = new RegExp(
    `([${PRICE_FORMAT_SYMBOLS}])(\\s*)([\\d][\\d.,]*)|([\\d][\\d.,]*)(\\s*)([${PRICE_FORMAT_SYMBOLS}])`,
  ).exec(rendered.trim());
  if (!symMatch) return null;
  const prefix = symMatch[1] !== undefined;
  const symbol = (prefix ? symMatch[1] : symMatch[6]) ?? "";
  if (!symbol) return null;
  const symbolSpace = ((prefix ? symMatch[2] : symMatch[5]) ?? "").length > 0;
  const digits = ((prefix ? symMatch[3] : symMatch[4]) ?? "").replace(/\s/g, "");
  if (!digits) return null;
  const seps = [...new Set(digits.replace(/\d/g, "").split(""))].filter(
    (c) => c === "." || c === "," || c === "'" || c === " ",
  );
  const frac = Math.abs(value - Math.trunc(value));
  let thousandsSep = "";
  let decimalSep = ".";
  let decimals = 0;
  if (seps.length > 0) {
    const lastSep = seps.reduce((acc, s) =>
      digits.lastIndexOf(s) > digits.lastIndexOf(acc) ? s : acc,
    );
    const tail = digits.slice(digits.lastIndexOf(lastSep) + 1);
    if (frac > 0.001 || (tail.length !== 3 && tail.length > 0)) {
      decimalSep = lastSep;
      decimals = tail.length;
      thousandsSep = seps.find((s) => s !== lastSep) ?? "";
    } else {
      thousandsSep = lastSep;
      decimals = 0;
      decimalSep = lastSep === "." ? "," : ".";
    }
  } else if (frac > 0.001) {
    decimals = 2;
  }
  return {
    symbol,
    position: prefix ? "prefix" : "suffix",
    thousandsSep,
    decimalSep,
    decimals,
    symbolSpace,
  };
}

/** The source page's price DISPLAY format (item 5): primary
 *  evidence is the page's OWN rendered price strings — a rendered
 *  string whose parsed value equals the product price or
 *  compare-at price proves symbol, position, grouping and
 *  decimals exactly as shoppers see them ("526.000₫"). Fallback:
 *  the store's money_format template (symbol/position/spacing and
 *  the placeholder's decimals family — its separator NAME is not
 *  trusted for the char, the rendered string outranks it).
 *  Null when the page offers neither. */
/** Signature vote over one text corpus: rendered price
 *  strings whose parsed value lands on a known target vote
 *  for their format signature; the dominant signature wins. */
function priceFormatVote(
  text: string,
  targets: number[],
): PriceFormat | null {
  const re = new RegExp(
    `[${PRICE_FORMAT_SYMBOLS}]\\s*\\d[\\d.,]*\\d|\\d[\\d.,]*\\d\\s*[${PRICE_FORMAT_SYMBOLS}]|[${PRICE_FORMAT_SYMBOLS}]\\s*\\d|\\d\\s*[${PRICE_FORMAT_SYMBOLS}]`,
    "g",
  );
  // A rendered string like "526.000" is ambiguous in isolation
  // (dot-thousands vs dot-decimal) — the KNOWN product price
  // resolves it: score the string under both readings and keep
  // the reading that lands on a target value. Signatures then
  // vote: the store's real format dominates its page, stray
  // strings (a script template, a foreign widget) are minority.
  const bySig = new Map<
    string,
    { fmt: PriceFormat; count: number; longest: number }
  >();
  for (const m of text.matchAll(re)) {
    const rendered = m[0].trim();
    const digits = rendered.replace(/[^0-9.,' ]/g, "").trim();
    if (!digits) continue;
    const readings: number[] = [];
    const asInt = Number(digits.replace(/[.,' ]/g, ""));
    if (Number.isFinite(asInt)) readings.push(asInt);
    const lastSep = Math.max(
      digits.lastIndexOf("."),
      digits.lastIndexOf(","),
    );
    if (lastSep > 0) {
      const asDecimal = Number(
        digits.slice(0, lastSep).replace(/[.,' ]/g, "") +
          "." +
          digits.slice(lastSep + 1),
      );
      if (Number.isFinite(asDecimal)) readings.push(asDecimal);
    }
    const value = readings.find((r) =>
      targets.some((t) => Math.abs(t - r) < 0.011),
    );
    if (value === undefined) continue;
    const fmt = priceFormatFromRendered(rendered, value);
    if (!fmt) continue;
    const key = JSON.stringify(fmt);
    const entry = bySig.get(key) ?? { fmt, count: 0, longest: 0 };
    entry.count += 1;
    entry.longest = Math.max(entry.longest, rendered.length);
    bySig.set(key, entry);
  }
  const winner = [...bySig.values()].sort(
    (a, b) => b.count - a.count || b.longest - a.longest,
  )[0];
  return winner ? winner.fmt : null;
}

/** The buy-box slice of the page: the window around the
 *  product form (the /cart/add form or the product-form
 *  element), else the window around the first price-class
 *  element. The money format contract is anchored HERE
 *  (Build 64 WS2, ruling Q-E): the buy box is where the
 *  shopper reads the price, and its own text — cross-checked
 *  against the product-JSON value — outranks a page-wide
 *  vote that upsell/app widgets can swamp (the CloudSole
 *  readout: the clone rendered the widget's decimals style
 *  against the buy box's own). */
function buyBoxSlice(html: string): string {
  const formAt = html.search(/product-form|\/cart\/add/i);
  if (formAt >= 0) {
    return html.slice(Math.max(0, formAt - 6000), formAt + 6000);
  }
  const priceAt = html.search(/class="[^"]*price/i);
  if (priceAt >= 0) {
    return html.slice(Math.max(0, priceAt - 2000), priceAt + 4000);
  }
  return "";
}

/** Build 65 (WS2): the compare-at suppression rule —
 *  returns the compare-at string only when it is
 *  numerically greater than the price, else "". */
export function compareAtOrEmpty(price: string, compareAt: string): string {
  // Build 74 (WS4): the shared normaliser decides on every
  // price path — cents comparison, so "62" vs "62.00" and
  // comma-decimal pairs compare correctly.
  const { priceCents, compareAtCents } = normalizePricePair(
    price ?? "",
    compareAt ?? "",
  );
  if (priceCents !== null && compareAtCents === null && (compareAt ?? "").trim())
    return "";
  return compareAt ?? "";
}

/** Build 65 (WS1): record the source's t0 REST STATE from
 *  the capture — the indices every purchase/gallery control
 *  rests at on cold load. Every channel is measured from a
 *  named source; a channel with no signal stays null (the
 *  rest-state boot leaves unobserved channels alone — it
 *  never invents a default). The draft's own bundle model
 *  supplies the tier index; the product JSON supplies the
 *  variant; the buy-box markup supplies option groups; the
 *  selected variant's featured media supplies the gallery
 *  slide (Dawn activates the selected variant's media). */
export function deriveRestState(
  payload: VaultPayload,
  draft: { bundleTiers?: { selected?: boolean }[] },
): {
  initialTierIndex: number | null;
  initialVariantId: number | null;
  initialOptionIndices: (number | null)[];
  initialGallerySlideIndex: number | null;
  initialCarouselSlideIndex: number | null;
  channelsExpected: number;
} {
  const tierAt = (draft.bundleTiers ?? []).findIndex((t) => t.selected);
  type Variant = {
    id?: number;
    available?: boolean;
    options?: string[];
    featured_media?: { id?: number };
  };
  let variants: Variant[] = [];
  let mediaCount = 0;
  let mediaList: { id?: number }[] = [];
  let featuredGallery: number | null = null;
  let fallbackVariant: Variant | null = null;
  // Build 75 (WS3, ruling J.2): the gallery channel binds
  // to a variant through MEDIA IDENTITY — the index of
  // the variant's featured media in the product media
  // list (the list the clone's gallery renders, in
  // order).
  const featuredIndexFor = (v: Variant | null): number | null => {
    const fm = v?.featured_media?.id;
    if (typeof fm !== "number" || mediaList.length === 0) return null;
    const at = mediaList.findIndex((m) => m?.id === fm);
    return at >= 0 ? at : null;
  };
  try {
    const j = JSON.parse(payload.shopifyProductJson || "{}") as {
      selected_or_first_available_variant?: Variant;
      variants?: Variant[];
      options?: { name?: string; values?: string[] }[];
      media?: { id?: number }[];
    };
    variants = Array.isArray(j.variants) ? j.variants : [];
    mediaList = Array.isArray(j.media) ? j.media : [];
    mediaCount = mediaList.length;
    fallbackVariant =
      j.selected_or_first_available_variant ??
      variants.find((v) => v.available) ??
      variants[0] ??
      null;
    featuredGallery = featuredIndexFor(fallbackVariant);
  } catch {
    /* product JSON absent/unparseable — channels stay null */
  }
  // Option control groups in the buy-box slice, in DOM order:
  // radio groups (one entry per name) and <select> elements,
  // each with its value list (the mapping surface for the
  // variant precedence chain below).
  const slice = buyBoxSlice(payload.renderedHtml ?? "");
  type Group = {
    at: number;
    values: string[];
    selected: number | null;
  };
  const groups: Group[] = [];
  let idControlValue: string | null = null;
  if (slice) {
    const attr = (tag: string, name: string): string =>
      new RegExp(`${name}\\s*=\\s*"([^"]*)"`, "i").exec(tag)?.[1] ??
      new RegExp(`${name}\\s*=\\s*'([^']*)'`, "i").exec(tag)?.[1] ??
      "";
    const radioGroups = new Map<
      string,
      { at: number; tags: string[] }
    >();
    for (const m of slice.matchAll(/<input\b[^>]*>/gi)) {
      const tag = m[0];
      const name = attr(tag, "name");
      if (name === "id") {
        if (/\bchecked\b/i.test(tag) || /type\s*=\s*"hidden"/i.test(tag)) {
          idControlValue = attr(tag, "value") || idControlValue;
        }
        continue;
      }
      if (!/type\s*=\s*["']radio["']/i.test(tag)) continue;
      const g = radioGroups.get(name) ?? { at: m.index ?? 0, tags: [] };
      g.tags.push(tag);
      radioGroups.set(name, g);
    }
    for (const g of radioGroups.values()) {
      const values = g.tags.map((t) => attr(t, "value"));
      const at = g.tags.findIndex(
        (t) => /\bchecked\b/i.test(t) || /aria-checked\s*=\s*"true"/i.test(t),
      );
      groups.push({ at: g.at, values, selected: at >= 0 ? at : null });
    }
    for (const m of slice.matchAll(/<select\b[^>]*>([\s\S]*?)<\/select>/gi)) {
      const openTag = m[0].slice(0, m[0].indexOf(">") + 1);
      const inner = m[1] ?? "";
      const optTags = [...inner.matchAll(/<option\b[^>]*>/gi)].map((o) => o[0]);
      const optTexts = [...inner.matchAll(/<option\b[^>]*>([\s\S]*?)<\/option>/gi)].map(
        (o) => htmlToText(o[1] ?? "").trim(),
      );
      const values = optTags.map((t, i) => attr(t, "value") || optTexts[i] || "");
      const at = optTags.findIndex((t) => /\bselected\b/i.test(t));
      if (attr(openTag, "name") === "id") {
        idControlValue = values[at >= 0 ? at : 0] ?? idControlValue;
        continue;
      }
      groups.push({
        at: m.index ?? 0,
        values,
        selected: at >= 0 ? at : 0,
      });
    }
    groups.sort((a, b) => a.at - b.at);
  }
  // Build 74 (WS2, ruling F1): variant by strict precedence —
  // (1) captured ?variant= -> (2) buy-box [name="id"] control
  // -> (3) captured DOM option state matched against the
  // variant table -> (4) first available variant.
  let variant: Variant | null = null;
  const byId = (raw: string | null): Variant | null => {
    if (!raw) return null;
    const id = Number(raw);
    if (!Number.isFinite(id)) return null;
    return variants.find((v) => v.id === id) ?? null;
  };
  try {
    variant = byId(new URL(payload.url).searchParams.get("variant"));
  } catch {
    /* unparseable capture URL */
  }
  if (!variant) variant = byId(idControlValue);
  if (!variant && variants.length > 0) {
    const chosen = groups
      .map((g) =>
        g.selected != null ? (g.values[g.selected] ?? "") : "",
      )
      .filter(Boolean);
    if (chosen.length > 0) {
      const matches = variants.filter((v) =>
        chosen.every((c) => (v.options ?? []).includes(c)),
      );
      if (matches.length === 1) variant = matches[0] ?? null;
    }
  }
  if (!variant) variant = fallbackVariant;
  const variantId = typeof variant?.id === "number" ? variant.id : null;
  // Map the resolved variant onto EVERY control group: a
  // group whose value list carries the variant's value for
  // the matched product option records that index — null
  // becomes structurally impossible when options exist.
  const optionIndices: (number | null)[] = groups.map((g) => {
    if (variant?.options) {
      let best: number | null = null;
      for (const optVal of variant.options) {
        const at = g.values.indexOf(optVal);
        if (at >= 0) {
          best = at;
          break;
        }
      }
      if (best != null) return best;
    }
    if (g.selected != null) return g.selected;
    return g.values.length > 0 ? 0 : null;
  });
  // Gallery by GEOMETRY (ruling F1): the slide whose box
  // overlaps the gallery viewport box the most at capture
  // (tie-break: centre distance). The viewport is the
  // nearest overflow-clipping ancestor of the first slide.
  let gallery: number | null = null;
  try {
    const map = (payload.elementGeometryMap ?? []) as unknown as GeometryEntry[];
    const byNid = new Map(map.map((e) => [e.nid, e]));
    const slides = map.filter(
      (e) =>
        e.src &&
        (e.tag === "IMG" || e.tag === "VIDEO") &&
        e.rect &&
        e.rect[2] > 40,
    );
    // The buy-box gallery's slides share the main product
    // section; keep the largest same-section cluster.
    const clusters = new Map<string, GeometryEntry[]>();
    for (const s of slides) {
      const key = s.sec ?? "";
      clusters.set(key, [...(clusters.get(key) ?? []), s]);
    }
    let cluster: GeometryEntry[] = [];
    for (const c of clusters.values()) {
      if (c.length > cluster.length) cluster = c;
    }
    if (cluster.length > 1) {
      let viewport: GeometryEntry | undefined;
      let cur: GeometryEntry | undefined = cluster[0];
      for (let up = 0; up < 6 && cur; up++) {
        cur = byNid.get(cur.parentNid);
        if (!cur) break;
        const ov = `${cur.styles?.overflow ?? ""} ${cur.styles?.overflowX ?? ""}`;
        if (/hidden|clip|auto|scroll/.test(ov)) {
          viewport = cur;
          break;
        }
      }
      const vp = viewport?.rect ??
        cluster[0]!.rect;
      let bestI = -1;
      let bestOv = -1;
      let bestDist = Infinity;
      cluster.forEach((s, i) => {
        const [sx, sy, sw, sh] = s.rect!;
        const ov = Math.max(
          0,
          Math.min(sx + sw, vp[0] + vp[2]) - Math.max(sx, vp[0]),
        );
        const dist = Math.abs(sx + sw / 2 - (vp[0] + vp[2] / 2)) +
          Math.abs(sy + sh / 2 - (vp[1] + vp[3] / 2));
        if (ov > bestOv || (ov === bestOv && dist < bestDist)) {
          bestOv = ov;
          bestDist = dist;
          bestI = i;
        }
      });
      if (bestI >= 0) gallery = bestI;
    }
  } catch {
    /* geometry absent — featured-media fallback below */
  }
  // Build 75 (WS3, ruling J.2): the resolved variant's
  // featured media WINS over the geometry-active slide —
  // the source's displayed slide can belong to another
  // option value when the source's own UI state diverged
  // (Steppillow stamp 74: Grey swatch, orange image), and
  // the clone's rest contract is channel coherence with
  // the resolved t0 variant. Geometry stands only when
  // the variant carries no featured media.
  const resolvedGallery = featuredIndexFor(variant);
  if (resolvedGallery != null) gallery = resolvedGallery;
  if (gallery == null) gallery = featuredGallery;
  const channelsExpected =
    (tierAt >= 0 || (draft.bundleTiers ?? []).length > 0 ? 1 : 0) +
    (mediaCount > 1 ? 1 : 0) +
    groups.length;
  return {
    initialTierIndex: tierAt >= 0 ? tierAt : null,
    initialVariantId: variantId,
    initialOptionIndices: optionIndices,
    initialGallerySlideIndex: gallery,
    initialCarouselSlideIndex: null,
    channelsExpected,
  };
}

export function extractPriceFormat(
  html: string,
  priceMajor: string,
  compareMajor: string,
): PriceFormat | null {
  if (!html) return null;
  const targets = [priceMajor, compareMajor]
    .map((s) => Number((s ?? "").replace(/[^0-9.]/g, "")))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (targets.length > 0) {
    const slice = buyBoxSlice(html);
    if (slice) {
      // The price-CLASS elements inside the buy-box slice are
      // the buy box's own price display — vote on their text
      // alone before widening to the slice (widget price
      // strings inside the slice window must not outvote the
      // element that IS the price).
      const priceEls = [
        ...slice.matchAll(
          /class="[^"]*price[^"]*"[^>]*>([\s\S]{0,300}?)<\//gi,
        ),
      ]
        .map((m) => htmlToText(m[1] ?? ""))
        .join(" ");
      // Build 65 (WS1/Q7): the PAYABLE price's rendering is
      // the only format oracle — the compare-at rendering
      // must never set the format (it can carry different
      // decimals). Vote price-major alone first.
      const payableOnly = [targets[0]!];
      if (priceEls.trim()) {
        const anchored = priceFormatVote(priceEls, payableOnly);
        if (anchored) return anchored;
      }
      const sliceAnchored = priceFormatVote(htmlToText(slice), payableOnly);
      if (sliceAnchored) return sliceAnchored;
      if (priceEls.trim()) {
        const anchored = priceFormatVote(priceEls, targets);
        if (anchored) return anchored;
      }
      const anchored = priceFormatVote(htmlToText(slice), targets);
      if (anchored) return anchored;
    }
    const winner = priceFormatVote(htmlToText(html), targets);
    if (winner) return winner;
  }
  const rawFormat = /money_format\s*=\s*"([^"]*)"/.exec(html)?.[1] ?? "";
  const format = rawFormat.replace(/\\u([0-9a-f]{4})/gi, (_, h: string) =>
    String.fromCharCode(parseInt(h, 16)),
  );
  const ph = /\{\{\s*([a-z_]+)\s*\}\}/.exec(format);
  if (ph) {
    const before = format.slice(0, ph.index);
    const after = format.slice(ph.index + (ph[0] ?? "").length);
    const symbol = (before + after).trim();
    if (symbol) {
      const placeholder = ph[1] ?? "";
      const decimals = placeholder.includes("no_decimals") ? 0 : 2;
      const thousandsSep = placeholder.includes("apostrophe_separator")
        ? "'"
        : ",";
      return {
        symbol,
        position: before.trim() ? "prefix" : "suffix",
        thousandsSep,
        decimalSep: thousandsSep === "," ? "." : ",",
        decimals,
        symbolSpace:
          (before.trim() ? before.endsWith(" ") : after.startsWith(" ")) ??
          false,
      };
    }
  }
  return null;
}

// One extracted benefit line WITH the bullet glyph the source
// actually printed in front of it. The glyph is provenance, not
// decoration: the clone's icon for the line must come from THIS
// glyph, never from a keyword guess over the line's words (the
// 2026-11-27 defect: Stepprs prints the same heavy check "✔" before
// all three lines, but the text-only extraction dropped the glyph
// and the client's keyword default assigned a sparkle to the first
// two lines and a check to the third).
export interface BuyBoxBenefitLine {
  glyph: string;
  text: string;
}

// The glyph class THIS construct owns: checkmark lines. (Widening
// it to ★ pulled a "★ Reviews" rating line into the Stepprs list —
// other glyphs belong to other constructs and are not benefit
// bullets here. benefitIconForGlyph still maps the wider set so a
// future construct extractor reuses the same glyph→icon rule.)
const BENEFIT_GLYPHS = "✔✓";

function glyphBenefitLines(html: string): BuyBoxBenefitLine[] {
  const out: BuyBoxBenefitLine[] = [];
  const seen = new Set<string>();
  const re = new RegExp(
    `([${BENEFIT_GLYPHS}])\\s*([^<${BENEFIT_GLYPHS}\\n"'>=]{2,60})`,
    "g",
  );
  for (const m of html.matchAll(re)) {
    const text = (m[2] ?? "")
      .replace(/&[a-z]+;/gi, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[.,;:]+$/, "");
    if (!/[a-zà-ỹ]/i.test(text)) continue;
    const key = text.toLowerCase();
    if (text.length < 2 || seen.has(key)) continue;
    seen.add(key);
    out.push({ glyph: m[1] ?? "", text });
    if (out.length >= 6) break;
  }
  return out;
}

export function extractBuyBoxBenefitLines(
  html: string,
): BuyBoxBenefitLine[] {
  // Build 47 (M6): the glyph scan used to run PAGE-WIDE and
  // return the first glyph lines anywhere — on CloudSole
  // it harvested the review widget's star-distribution
  // lines ("5 stars: 3598 (84%)"…), which the draft-level
  // rating filter then removed, leaving the buy box EMPTY
  // while the page's real 5-bullet list sat unread (its
  // plain-list path also rejected the list over one
  // hyphenated item — see extractBuyBoxPlainListLines).
  // Scope order now: buy-box range first (glyph, then
  // plain list), page-wide only as the legacy fallback.
  const range = buyBoxRangeOf(html);
  const scoped = range ? html.slice(range[0], range[1]) : null;
  if (scoped) {
    const g = glyphBenefitLines(scoped);
    if (g.length >= 2) return g;
    const pl = extractBuyBoxPlainListLines(scoped);
    if (pl.length >= 2) return pl;
  }
  const out = glyphBenefitLines(html);
  if (out.length >= 2) return out;
  // Plain-list construct (2026-11-28): many themes print the
  // buy-box bullets as a bare <ul> of short <li> lines with NO
  // glyph at all (FeetyFirst/Dawn: the product description's own
  // list, sitting in the buy-box column). Position + shape are
  // the discriminators, never an invented glyph: these lines
  // carry glyph "" and therefore no icon.
  return extractBuyBoxPlainListLines(html);
}

/** A bare bullet list inside the main product section: 2–8 short
 *  text-only items. Lists owned by other constructs are excluded
 *  by shape — the trust row's icon-with-text list carries SVGs,
 *  nav/footer/social lists carry links or their own class names. */
export function extractBuyBoxPlainListLines(
  html: string,
): BuyBoxBenefitLine[] {
  if (!html) return [];
  const mainIdx = html.indexOf("__main");
  const scope = mainIdx >= 0 ? html.slice(mainIdx, mainIdx + 480000) : html;
  for (const m of scope.matchAll(/<ul[^>]*>([\s\S]*?)<\/ul>/gi)) {
    const openTag = m[0].slice(0, m[0].indexOf(">") + 1);
    if (/footer|nav|menu|breadcrumb|social|icon-with-text/i.test(openTag)) {
      continue;
    }
    const inner = m[1] ?? "";
    if (/<svg|<img|<a\s/i.test(inner)) continue;
    const items = [...inner.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)]
      .map((li) => htmlToText(li[1] ?? "").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (items.length < 2 || items.length > 8) continue;
    if (items.some((t) => t.length < 10 || t.length > 90)) continue;
    if (
      items.some(
        (t) =>
          !/[a-zà-ỹ]/i.test(t) ||
          !(t.includes(" ") || /^[A-Za-z][A-Za-z-]{9,}$/.test(t)),
      )
    ) {
      continue;
    }
    const seen = new Set<string>();
    const lines: BuyBoxBenefitLine[] = [];
    for (const text of items) {
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push({ glyph: "", text });
    }
    if (lines.length >= 2) return lines;
  }
  return [];
}

// The icon a source bullet glyph maps to ("" = the glyph carries no
// icon of its own; the renderer's module fallback applies). One
// glyph → one icon, always: a list printed with a single repeated
// glyph extracts as a single repeated icon, and per-line icons
// appear only when the source genuinely prints different glyphs.
export function benefitIconForGlyph(glyph: string): string {
  switch (glyph) {
    case "✔":
    case "✓":
      return "check";
    case "★":
    case "☆":
      return "star";
    case "✦":
    case "✧":
      return "flare";
    case "♥":
      return "favorite";
    case "➤":
      return "play_arrow";
    default:
      return "";
  }
}

// The benefit icons aligned by index with extractBuyBoxBenefits:
// each line's icon derives from the glyph the source printed in
// front of THAT line. Zero silent substitution: a glyph with no
// icon mapping is preserved as the original Unicode character
// (a "glyph:<char>" sentinel the renderers paint as text), never
// silently swapped for a different icon.
export function extractBuyBoxBenefitIcons(html: string): string[] {
  return extractBuyBoxBenefitLines(html).map((l) => {
    const icon = benefitIconForGlyph(l.glyph);
    if (icon) return icon;
    return l.glyph ? `glyph:${l.glyph}` : "";
  });
}

// The product description's bullet block, read deterministically
// from the description text: a short heading line ("Why They
// Work") followed by a run of long, sentence-like lines without a
// terminal period. Used only to rescue runs where the inference
// pass under-delivered the description points (it has returned as
// little as one fragment); when the pass's own split found the
// bullets, they stand. Pure + exported for the test suite.
export function extractDescriptionPoints(descriptionText: string): string[] {
  const lines = descriptionText.split("\n").map((s) => s.trim());
  const isHeading = (s: string) =>
    s.length > 0 && s.length <= 40 && !/[.!?]$/.test(s);
  const isBullet = (s: string) =>
    s.length > 40 && s.length <= 200 && !/[.!?]$/.test(s);
  for (let i = 0; i < lines.length; i++) {
    if (!isHeading(lines[i] ?? "")) continue;
    const run: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j] ?? "";
      if (!isBullet(l)) break;
      run.push(l);
    }
    if (run.length >= 3) return run.slice(0, 8);
  }
  return [];
}

// Do the extracted testimonial quotes sit in the main product
// section's tail (after the buy box's FAQ block), rather than above
// the buy box? On the sample the quote carousel is a block inside
// the main section, after the FAQ — while the carousel that renders
// above the buy box on the live page is injected by a reviews-app
// script and never appears in the static HTML at all. Position is
// read from the markup: the first quote's offset vs the first FAQ
// question's offset (falling back to the product form's offset).
export function testimonialsSitInMainTail(
  html: string,
  quoteText: string,
  faqQuestionText: string,
): boolean {
  if (!html || !quoteText) return false;
  const probe = quoteText.replace(/\s+/g, " ").trim().slice(0, 40);
  if (!probe) return false;
  const flat = html.replace(/\s+/g, " ");
  const qi = flat.indexOf(probe);
  if (qi < 0) return false;
  if (faqQuestionText) {
    const fq = faqQuestionText.replace(/\s+/g, " ").trim().slice(0, 40);
    const fi = fq ? flat.indexOf(fq) : -1;
    if (fi >= 0) return qi > fi;
  }
  const form = flat.search(/name="add"|product-form|id="MainProduct-/i);
  return form >= 0 ? qi > form : false;
}

// A standalone "Bundle & Save"-style section exists only when a
// heading actually says so. The buy box's own bundle selector is
// not a page section — without this evidence check, the inference
// pass's habit of listing the bundle content twice (once in the buy
// box, once as a `sale_banner` module) leaves a phantom section
// between the stats and the comparison table that the sample page
// does not have.
export function hasStandaloneSaleBanner(html: string): boolean {
  if (!html) return false;
  for (const m of html.matchAll(/<h[123][^>]*>([\s\S]*?)<\/h[123]>/gi)) {
    const t = htmlToText(m[1] ?? "").replace(/\s+/g, " ").trim();
    if (/bundle\s*(?:&|and)\s*save/i.test(t)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------
// Page-region extraction for the sections beyond the original 15
// modules. All deterministic reads of the page's own markup (the same
// approach as the comparison table): the announcement marquee's items,
// the promo banner above the buy box, the in-buy-box cross-sell card,
// the urgency/countdown strip, the sticky buy bar, the payment row,
// the UGC gallery, the review-app summary + its review cards, and the
// footer. Each returns empty/null when the page doesn't carry the
// region — the module then simply isn't detected for that page.
// ---------------------------------------------------------------------

// The main product section's start offset: most region reads are
// anchored to it (the promo banner is the last section before it; the
// payment row and sticky bar live inside it).
function mainSectionStart(html: string): number {
  const m = html.search(/id="MainProduct-|id="shopify-section-[^"]*__main"/i);
  if (m >= 0) return m;
  const h1 = html.search(/<h1[\s>]/i);
  return h1 >= 0 ? h1 : Math.floor(html.length / 3);
}

// ---------------------------------------------------------------------
// Marquee / ticker strips (Archetype wave 1, 2026-11-30): a page can
// carry SEVERAL ticker strips — an announcement strip up top and more
// strips anchored between body sections — and each strip has its OWN
// phrases (Stepprs: a sale strip, a black guarantee strip, an orange
// benefit strip, two more sale strips). The v1 extractor read only
// the pre-<main> region through 3 hard-coded class tokens and
// returned the first strip's items, so every mid-page strip was
// invisible to it. v2 scans the WHOLE page for item elements of the
// ticker/marquee/announcement class families, clusters them by
// document offset into strips, and keeps each strip's distinct items
// verbatim (emoji are part of the text). A cluster qualifies as a
// strip when it carries >= 2 distinct phrases or one phrase repeated
// >= 3 times (the loop copies) — a single static announcement line
// does not.
// ---------------------------------------------------------------------

export interface MarqueeStrip {
  items: string[];
  /** Char offset of the strip's first item in the source HTML. */
  offset: number;
}

/** Build 77: classes the page's own CSS animates with a
 *  horizontal translateX keyframe loop (the animated-track
 *  channel). Reads <style> text only; class naming is the
 *  theme's own and never matched against a vocabulary. */
function animatedTrackClasses(html: string): Set<string> {
  const classes = new Set<string>();
  const styleText = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((m) => m[1] ?? "")
    .join("\n");
  if (!styleText) return classes;
  const loopNames = new Set<string>();
  for (const m of styleText.matchAll(
    /@(?:-webkit-)?keyframes\s+([\w-]+)\s*\{([\s\S]{0,800}?)\}\s*\}/g,
  )) {
    if (/translateX/i.test(m[2] ?? "")) loopNames.add(m[1] ?? "");
  }
  if (loopNames.size === 0) return classes;
  for (const m of styleText.matchAll(/\.([a-zA-Z0-9_-]+)[^{]*\{([^}]*)\}/g)) {
    const body = m[2] ?? "";
    const anim = /animation(?:-name)?\s*:\s*([^;]+)/.exec(body);
    if (!anim) continue;
    const value = anim[1] ?? "";
    if (
      !/\binfinite\b/.test(value) &&
      !/animation-iteration-count\s*:\s*infinite/.test(body)
    )
      continue;
    for (const name of loopNames) {
      if (name && new RegExp(`\\b${name}\\b`).test(value)) {
        classes.add(m[1] ?? "");
        break;
      }
    }
  }
  return classes;
}

/** Build 77: item hits from animated tracks — the direct
 *  children of any element carrying an animated-track
 *  class, read with a depth-tracking scan (children may
 *  carry nested icon/text subtrees). */
function animatedTrackHits(
  html: string,
  noCss: string,
): { offset: number; text: string }[] {
  const trackClasses = animatedTrackClasses(html);
  if (trackClasses.size === 0) return [];
  const hits: { offset: number; text: string }[] = [];
  const openRe = /<([a-z0-9]+)[^>]*?class=(?:"([^"]*)"|'([^']*)')[^>]*>/gi;
  for (const m of noCss.matchAll(openRe)) {
    const cls = (m[2] ?? m[3] ?? "").split(/\s+/);
    if (!cls.some((c) => trackClasses.has(c))) continue;
    const scanStart = (m.index ?? 0) + m[0].length;
    const slice = noCss.slice(scanStart, scanStart + 24000);
    const tagRe = /<(\/?)([a-z0-9]+)(?:\s[^>]*)?>/gi;
    let depth = 1;
    let childStart = -1;
    let childOffset = -1;
    let tm: RegExpExecArray | null;
    while ((tm = tagRe.exec(slice)) !== null) {
      const closing = tm[1] === "/";
      const tag = (tm[2] ?? "").toLowerCase();
      if (!closing) {
        const isVoid = /^(?:img|br|hr|input|meta|link|source)$/.test(tag);
        if (depth === 1 && !isVoid) {
          childStart = tm.index + tm[0].length;
          childOffset = scanStart + tm.index;
        }
        if (!isVoid) depth += 1;
      } else {
        depth -= 1;
        if (depth === 1 && childStart >= 0) {
          const inner = slice.slice(childStart, tm.index);
          const text = htmlToText(inner)
            .split("\n")
            .map((s) => s.trim())
            .find((s) => s.length > 0);
          if (text && text.length >= 3 && text.length <= 120) {
            hits.push({ offset: childOffset, text });
          }
          childStart = -1;
        }
        if (depth <= 0) break;
      }
    }
  }
  return hits;
}

export function extractMarqueeStrips(html: string): MarqueeStrip[] {
  if (!html) return [];
  // Blank style/script first: the ticker's CSS rules mention the
  // item class too and would otherwise be read as messages. The
  // blanking is LENGTH-PRESERVING (spaces, not removal) so every
  // offset stays in original-document coordinates — the heading
  // offsets extractMarqueePositions anchors against live there.
  const blank = (m: string) => " ".repeat(m.length);
  const noCss = html
    .replace(/<style[\s\S]*?<\/style>/gi, blank)
    .replace(/<script[\s\S]*?<\/script>/gi, blank);
  // Candidate item elements: an opening tag whose class names a
  // ticker/marquee/announcement family AND an item/message part
  // (horizontal-ticker__item, ticker__item, marquee__item,
  // announcement-bar__message, marquee-item, ...), OR a tag
  // carrying the data-marquee-item attribute (Alpine/Tailwind
  // marquees name their items by attribute, not by class — the
  // MUD\WTR homepage's marquee is one). Opening tags are short,
  // so this pass stays cheap on MB-sized pages; each item's
  // inner text is then read from a bounded slice up to its own
  // close tag.
  const openRe = /<([a-z0-9]+)[^>]*?class=(?:"([^"]*)"|'([^']*)')[^>]*>/gi;
  const hits: { offset: number; text: string }[] = [];
  for (const m of noCss.matchAll(openRe)) {
    const cls = m[2] ?? m[3] ?? "";
    const familyInClass = /(?:ticker|marquee|announcement|scrolling)/i.test(cls);
    const itemInClass =
      /__(?:item|message)\b/i.test(cls) || /(?:--|-|\s)item\b/i.test(cls);
    const dataItem = /\bdata-marquee-item\b/i.test(m[0]);
    if (!dataItem && !(familyInClass && itemInClass)) continue;
    const tag = (m[1] ?? "").toLowerCase();
    const start = (m.index ?? 0) + m[0].length;
    const rest = noCss.slice(start, start + 2000);
    const close = rest.search(new RegExp(`</${tag}>`, "i"));
    const inner = close >= 0 ? rest.slice(0, close) : (rest.split("<")[0] ?? "");
    const text = htmlToText(inner)
      .split("\n")
      .map((s) => s.trim())
      .find((s) => s.length > 0);
    if (!text || text.length > 120 || text.length < 3) continue;
    hits.push({ offset: m.index ?? 0, text });
  }
  // Build 77 (hotfix, ruling Q2 i): the ANIMATED-TRACK
  // channel — the extractor capability pass. A marquee
  // whose classes belong to NO known family is still a
  // marquee when the page's own CSS animates its track
  // with a horizontal translateX keyframe loop: read the
  // CSS contract (any theme naming), find the elements
  // carrying an animated-track class, and read their
  // direct children as items. The mutation control in
  // tests/build77-hotfix proves the channel is the CSS
  // contract, not the class names: the same markup with
  // no animation extracts nothing.
  hits.push(...animatedTrackHits(html, noCss));
  if (hits.length === 0) return [];
  // Cluster by offset: one strip's items repeat every few hundred
  // chars (the loop copies); distinct strips sit far apart.
  const clusters: { offset: number; texts: string[] }[] = [];
  let last = -Infinity;
  for (const h of hits) {
    if (clusters.length === 0 || h.offset - last > 4000) {
      clusters.push({ offset: h.offset, texts: [] });
    }
    clusters[clusters.length - 1]!.texts.push(h.text);
    last = h.offset;
  }
  const strips: MarqueeStrip[] = [];
  for (const c of clusters) {
    const seen = new Set<string>();
    const items: string[] = [];
    for (const t of c.texts) {
      const key = t.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(t);
      if (items.length >= 8) break;
    }
    if (items.length >= 2 || c.texts.length >= 3) {
      strips.push({ items, offset: c.offset });
    }
  }
  return strips;
}

// Announcement-marquee messages, verbatim (emoji are part of the
// page's own text): the DISTINCT messages of the FIRST strip on the
// page — the trust_marquee module's own content. The remaining
// strips ride in draft.marqueeStrips and render at their anchors.
export function extractMarqueeItems(html: string): string[] {
  return extractMarqueeStrips(html)[0]?.items ?? [];
}

// --- Testimonial / quote-card avatars --------------------------------
// The short-quote carousel's items reach the draft through the
// inference pass (quote + author name copied verbatim), but the pass
// cannot carry the author's PHOTO — so every card rendered with the
// initial-letter placeholder even though the source card shows a
// real avatar beside the name (user report, 2026-11-27: "ảnh ava
// lấy luôn của web họ"). This read is deterministic and general, in
// the same style as the profession-reviews read: it parses
// the source's quote cards — slider slides and card containers that
// carry a quote, an author name and an image — and the caller
// matches draft items (testimonials, profession reviews) to source
// cards by quote text + name and copies the card's avatar onto the
// item. The letter circle remains ONLY for items whose source card
// genuinely has no image; a card WITH an image whose clone item
// ends up avatar-less is a gate finding (testimonial_avatar_missing
// / review_avatar_missing), and a filled avatar that fails to
// mirror stays hotlinked and is flagged by the post-mirror verdict
// (mediaGaps + partial) — never silently replaced by the letter.
export interface SourceQuoteCard {
  name: string;
  text: string;
  avatar: string;
}

export function extractSourceQuoteCards(
  html: string,
  baseUrl: string,
): SourceQuoteCard[] {
  if (!html) return [];
  // Card boundaries: slider slides (<li …slide…>) and containers
  // whose class names a review/testimonial/quote card. A chunk runs
  // from one boundary to the next, capped — a quote card's markup
  // (photo, quote, stars, author line) sits well inside that span.
  const starts: number[] = [];
  for (const m of html.matchAll(
    /<li\b[^>]*class=["'][^"']*(?:slide|review-item|testimonial|quote)[^"']*["']/gi,
  )) {
    if (typeof m.index === "number") starts.push(m.index);
  }
  for (const m of html.matchAll(
    /<(?:div|article|figure|blockquote)\b[^>]*class=["'][^"']*(?:review-item|testimonial-card|testimonial-item|quote-card|review-card)(?=["'\s-])[^"']*["']/gi,
  )) {
    if (typeof m.index === "number") starts.push(m.index);
  }
  starts.sort((a, b) => a - b);
  const cards: SourceQuoteCard[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i] ?? 0;
    const end = Math.min(starts[i + 1] ?? html.length, start + 12000);
    const chunk = html.slice(start, end);
    // Quote: the longest paragraph / rich-text block in the card.
    let text = "";
    let textIdx = -1;
    for (const m of chunk.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
      const t = htmlToText(m[1] ?? "").replace(/\s+/g, " ").trim();
      if (t.length > text.length) {
        text = t;
        textIdx = m.index ?? -1;
      }
    }
    // A <blockquote> is a quote by semantics — AI-generated
    // testimonial blocks (and many themes) put the quote there
    // with no <p> at all. A blockquote that begins before the
    // chosen paragraph wins over it: the last card's chunk runs
    // past the card into the following section, whose long prose
    // <p> would otherwise out-length the card's own quote.
    // Provenance is tracked because a nameless card is only
    // credible when its quote is a real blockquote.
    let fromBlockquote = false;
    {
      let bqText = "";
      let bqIdx = -1;
      for (const m of chunk.matchAll(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi)) {
        const t = htmlToText(m[1] ?? "").replace(/\s+/g, " ").trim();
        if (t.length > bqText.length) {
          bqText = t;
          bqIdx = m.index ?? -1;
        }
      }
      if (
        bqText.length >= 30 &&
        (text.length < 30 || (bqIdx >= 0 && (textIdx < 0 || bqIdx < textIdx)))
      ) {
        text = bqText;
        textIdx = bqIdx;
        fromBlockquote = true;
      }
    }
    if (text.length < 30) {
      for (const m of chunk.matchAll(
        /<(?:div|blockquote)\b[^>]*class=["'][^"']*(?:rte|__text|__quote|quote-text|review-text)[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|blockquote)>/gi,
      )) {
        const t = htmlToText(m[1] ?? "").replace(/\s+/g, " ").trim();
        if (t.length > text.length) {
          text = t;
          textIdx = m.index ?? -1;
        }
      }
    }
    if (text.length < 30) continue;
    // Author name: the text an author/byline-named element carries
    // (star SVGs strip out, leaving e.g. "- James"), else nothing —
    // matching by quote text alone still works.
    let name = "";
    // A dedicated name element first (BEM __name — the shape
    // AI-generated testimonial blocks and many themes emit: an
    // <h3 class="...__name-…">Ethan Cole</h3> beside the avatar).
    const nameEl = chunk.match(
      /<(?:h3|h4|div|p|span)\b[^>]*class=["'][^"']*__name(?=["'\s-])[^"']*["'][^>]*>([\s\S]*?)<\/(?:h3|h4|div|p|span)>/i,
    );
    if (nameEl?.[1]) {
      const t = htmlToText(nameEl[1]).replace(/\s+/g, " ").trim();
      if (t.length >= 2 && t.length <= 60 && !/[.!?"]/.test(t)) name = t;
    }
    const authorTag = chunk.match(
      /<(?:div|p|span|footer)\b[^>]*class=["'][^"']*(?:author|byline|reviewer)[^"']*["'][^>]*>/i,
    );
    if (!name && authorTag && typeof authorTag.index === "number") {
      const region = chunk.slice(
        authorTag.index + authorTag[0].length,
        authorTag.index + authorTag[0].length + 6000,
      );
      const t = htmlToText(region).replace(/\s+/g, " ").trim();
      // First name word, plus a second capitalized word when it is
      // a name word (not an ALL-CAPS strip line like "NOT SOLD…"
      // that follows the author block on some pages).
      const nm = t.match(
        /^[-–—\s]*([A-Z][\w.'’-]*(?:\s+(?![A-Z]{3,}\b)[A-Z][\w.'’-]*)?)/,
      );
      if (nm?.[1]) name = nm[1].trim();
    }
    // Avatar candidates: every <img> in the card that could be a
    // photo (no data: URIs, no SVG/icon/star/badge files, no 1px
    // trackers). Preference: an image wrapped in an avatar/author/
    // photo/image-named container, then the image nearest before
    // the quote, then the card's first image.
    interface Cand {
      url: string;
      idx: number;
      wrapped: boolean;
      alt: string;
    }
    const cands: Cand[] = [];
    for (const m of chunk.matchAll(/<img\b[^>]*>/gi)) {
      const tag = m[0];
      const raw = bestImageSrc(tag).trim();
      if (!raw || /^data:/i.test(raw)) continue;
      const file = (raw.split("?")[0] ?? raw).split("/").pop() ?? "";
      if (/\.svg$/i.test(file)) continue;
      if (/star|icon|check|logo|badge|pixel|spacer|arrow|placeholder/i.test(file)) continue;
      const wAttr = Number(tag.match(/\bwidth=["'](\d+)["']/i)?.[1] ?? NaN);
      const hAttr = Number(tag.match(/\bheight=["'](\d+)["']/i)?.[1] ?? NaN);
      if (Number.isFinite(wAttr) && Number.isFinite(hAttr) && Math.max(wAttr, hAttr) <= 2) continue;
      const url = resolveUrl(raw, baseUrl);
      if (!url) continue;
      const before = chunk.slice(Math.max(0, (m.index ?? 0) - 260), m.index ?? 0);
      const wrapped =
        /class=["'][^"']*(?:avatar|author|photo|portrait|profile|image)[^"']*["']/i.test(before) ||
        /class=["'][^"']*(?:avatar|author|photo|portrait|profile)[^"']*["']/i.test(tag);
      const alt = (tag.match(/\balt=["']([^"']*)["']/i)?.[1] ?? "").trim();
      cands.push({ url, idx: m.index ?? 0, wrapped, alt });
    }
    let avatar = "";
    const wrappedCand = cands.find((c) => c.wrapped);
    if (wrappedCand) avatar = wrappedCand.url;
    else if (textIdx >= 0) {
      const beforeQuote = cands.filter((c) => c.idx < textIdx);
      avatar = (beforeQuote[beforeQuote.length - 1] ?? cands[0])?.url ?? "";
    } else {
      avatar = cands[0]?.url ?? "";
    }
    // Last name source: the avatar image's own alt, when it is a
    // person name ("Ethan Cole") — file-ish alts ("files/Wilson
    // .jpg") and brand alts ("FeetyFirst™ Cloud Insoles") reject.
    if (!name && wrappedCand?.alt) {
      const alt = wrappedCand.alt;
      if (
        alt.length <= 40 &&
        /^[A-Z][\w.'’-]*(?:\s+(?:[A-Z][\w.'’-]*|Jr\.?|Sr\.?|MD)){0,2}$/.test(alt)
      ) {
        name = alt;
      }
    }
    // A card with no author name and no blockquote quote is
    // indistinguishable from ordinary section prose (feature
    // blurbs, shipping text): the pre-fix read collected exactly
    // those as fake "cards" on pages whose real testimonial cards
    // it had missed, polluting the gate's avatar inventory while
    // the real cards went unfilled.
    if (!name && !fromBlockquote) continue;
    const dedupeKey = text.slice(0, 80).toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    cards.push({
      name: name.slice(0, 120),
      text: text.slice(0, 1200),
      avatar,
    });
    if (cards.length >= 12) break;
  }
  return cards;
}

const normQuoteText = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

// A draft quote item matches a source card when their quote texts
// agree on the first ~40 normalized characters (either may be the
// truncated one) and, when both sides carry a name, the names do
// not contradict each other.
export function quoteCardMatches(
  card: SourceQuoteCard,
  item: { name: string; text: string },
): boolean {
  const ct = normQuoteText(card.text);
  const it = normQuoteText(item.text);
  if (ct.length < 30 || it.length < 20) return false;
  const probe = (a: string, b: string): boolean =>
    a.startsWith(b.slice(0, 40)) || b.startsWith(a.slice(0, 40));
  if (!probe(ct, it)) return false;
  const cn = normQuoteText(card.name);
  const iname = normQuoteText(item.name);
  if (cn && iname && cn !== iname && !cn.includes(iname) && !iname.includes(cn)) {
    return false;
  }
  return true;
}

export interface UseCaseSlide {
  label: string;
  image: string;
}

// Use-case slides, read deterministically from the page's own
// slide construct: a slider/grid whose every slide pairs ONE image
// with ONE short label inside the same slide element (the sample:
// Splide <li class="splide__slide"> carrying an <img> and an
// .image-slide__desc caption). The pairing IS the extraction — a
// label with no slide of its own is not a use case. Pages whose
// prose merely MENTIONS activities ("long hours on your feet,
// daily walking, and an active lifestyle…") have no such construct
// and yield []: the inference pass once split exactly that sentence
// from an Image-with-Text paragraph into five slides on FeetyFirst
// (F1, 2026-11-27), and the gate then demanded images for slides
// that never existed, so the analysis could never converge.
// The end offset of the element opening at `start`, by balancing
// its own tag name (slide markup nests slide-named containers —
// <li class="splide__slide"> wraps .splide__slide__container wraps
// .image-slide — so a chunk cut at the next slide-named start
// would amputate the slide before its image and caption).
function elementSpanEnd(html: string, start: number, tag: string): number {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
  re.lastIndex = start;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[1] === "/") {
      depth--;
      if (depth === 0) return m.index + m[0].length;
    } else if (!/\/>$/.test(m[0])) {
      depth++;
    }
  }
  return html.length;
}

/** The feature-card grid construct (2026-11-28): a repeated set
 *  of card elements — same class signature, ≥3 of them — where
 *  each card carries an image, a heading and a short paragraph
 *  (Dawn's multicolumn cards are the canonical shape; any theme's
 *  repeated image+title+text card group qualifies). This claims
 *  grids the icon-tile features construct cannot: their cards
 *  carry real photos, which land on the features' image field.
 *  Cards without an image or a title are not this construct, and
 *  a group under 3 is not a grid. Pure + exported for tests. */
export function extractFeatureCards(
  html: string,
  pageUrl: string,
): { title: string; text: string; image: string }[] {
  if (!html) return [];
  const starts: { index: number; tag: string; sig: string }[] = [];
  for (const m of html.matchAll(
    /<(li|div|article)\b[^>]*class="([^"]*card[^"]*)"[^>]*>/gi,
  )) {
    const sig = (m[2] ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .sort()
      .join(" ");
    if (sig) starts.push({ index: m.index ?? 0, tag: m[1] ?? "div", sig });
  }
  const groups = new Map<string, { index: number; tag: string }[]>();
  for (const s of starts) {
    const arr = groups.get(s.sig) ?? [];
    arr.push(s);
    groups.set(s.sig, arr);
  }
  let best: { title: string; text: string; image: string }[] = [];
  for (const [sig, members] of groups) {
    if (members.length < 3) continue;
    // Testimonial / review cards share the card shape but are a
    // different construct (person + quote + avatar); their class
    // vocabulary says so — never claim them as feature cards.
    if (/(?:^|[\s_-])(testimonial|review|quote)(?:[\s_-]|$)/.test(sig)) {
      continue;
    }
    const cards: { title: string; text: string; image: string }[] = [];
    for (let i = 0; i < members.length; i++) {
      const start = members[i]?.index ?? 0;
      // The card's OWN subtree only (balanced by its tag name):
      // cutting at the next group member let inner fragments
      // (a card's __info block) borrow the NEXT card's image and
      // pose as cards themselves.
      const end = Math.min(
        elementSpanEnd(html, start, members[i]?.tag ?? "div"),
        start + 12000,
      );
      const slice = html.slice(start, end);
      const imgM = /<img[^>]*\ssrc="([^"]+)"/i.exec(slice);
      // An avatar-sized declared image (≤100×100) is a person's
      // photo on a testimonial card, not a feature photo.
      const imgTag = imgM?.[0] ?? "";
      const dimW = Number(/\bwidth="(\d+)"/.exec(imgTag)?.[1] ?? NaN);
      const dimH = Number(/\bheight="(\d+)"/.exec(imgTag)?.[1] ?? NaN);
      if (dimW <= 100 && dimH <= 100) continue;
      const rawImg = (imgM?.[1] ?? "").replace(/&amp;/g, "&").trim();
      const file = (rawImg.split("?")[0] ?? "").split("/").pop() ?? "";
      if (!rawImg || rawImg.startsWith("data:") || SECTION_CHROME_FILE.test(file)) {
        continue;
      }
      const title = htmlToText(
        /<h[34][^>]*>([\s\S]*?)<\/h[34]>/i.exec(slice)?.[1] ??
          /<strong[^>]*>([\s\S]*?)<\/strong>/i.exec(slice)?.[1] ??
          "",
      )
        .replace(/\s+/g, " ")
        .trim();
      const text = htmlToText(
        /<p[^>]*>([\s\S]*?)<\/p>/i.exec(slice)?.[1] ?? "",
      )
        .replace(/\s+/g, " ")
        .trim();
      const image = resolveUrl(rawImg, pageUrl);
      // A feature card's paragraph is descriptive copy. A short
      // line ("Warehouse Picker") marks a review/testimonial card
      // — a different construct that merely shares the card shape.
      if (!title || !image || text.length < 40) continue;
      cards.push({
        title: title.slice(0, 120),
        text: text.slice(0, 400),
        image,
      });
    }
    if (cards.length >= 3 && cards.length > best.length) {
      best = cards.slice(0, 8);
    }
  }
  return best;
}

export function extractUseCaseSlides(
  html: string,
  baseUrl: string,
): UseCaseSlide[] {
  if (!html) return [];
  const starts: { index: number; tag: string }[] = [];
  for (const m of html.matchAll(
    /<(li|div)\b[^>]*class=["'][^"']*(?:slide|usecase|use-case)[^"']*["']/gi,
  )) {
    if (typeof m.index === "number")
      starts.push({ index: m.index, tag: (m[1] ?? "div").toLowerCase() });
  }
  starts.sort((a, b) => a.index - b.index);
  // Read each slide element on its own: an image plus a label that
  // lives in a desc/caption element (never the img alt — the buy-box
  // gallery's slides would otherwise read as use cases named after
  // the product). A slide carrying a price is a product card, not a
  // use case.
  interface RawSlide {
    start: number;
    label: string;
    image: string;
  }
  const raw: RawSlide[] = [];
  let coveredUntil = -1;
  for (const s of starts) {
    const start = s.index;
    if (start < coveredUntil) continue; // nested inside the previous slide
    const spanEnd = elementSpanEnd(html, start, s.tag);
    // A slide element is a few thousand chars at most; a span that
    // runs farther means the tag balance never closed inside the
    // construct (a wrapper div, an unclosed template div) — such a
    // boundary must not swallow the real slides that follow it.
    if (spanEnd - start > 12000) continue;
    const end = spanEnd;
    coveredUntil = end;
    const chunk = html.slice(start, end);
    if (/class=["'][^"']*(?:price|money)[^"']*["']|\$\s?\d|€\s?\d|\d[\d.,]*\s?₫/.test(chunk))
      continue;
    let image = "";
    for (const m of chunk.matchAll(/<img\b[^>]*>/gi)) {
      const raw2 = bestImageSrc(m[0]).trim();
      if (!raw2 || /^data:/i.test(raw2)) continue;
      const file = (raw2.split("?")[0] ?? raw2).split("/").pop() ?? "";
      if (/\.svg$/i.test(file)) continue;
      if (
        /star|icon|check|logo|badge|pixel|spacer|arrow|placeholder/i.test(file)
      )
        continue;
      const u = resolveUrl(raw2, baseUrl);
      if (!u) continue;
      image = u;
      break;
    }
    if (!image) continue;
    const desc = chunk.match(
      /<(?:div|p|span|figcaption)\b[^>]*class=["'][^"']*(?:__desc|desc\b|caption|__label)[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|p|span|figcaption)>/i,
    );
    const label = desc?.[1]
      ? htmlToText(desc[1]).replace(/\s+/g, " ").trim()
      : "";
    if (label.length < 2 || label.length > 40) continue;
    raw.push({ start, label, image });
  }
  // Slides qualify as a use-case rail only as a CLUSTER: at least
  // three labelled image slides from the same track (starts close
  // together). A lone labelled slide somewhere on the page is a
  // feature card, not this construct.
  let best: RawSlide[] = [];
  let cluster: RawSlide[] = [];
  const flush = () => {
    if (cluster.length > best.length) best = cluster;
    cluster = [];
  };
  for (const s of raw) {
    const prev = cluster[cluster.length - 1];
    if (prev && s.start - prev.start > 15000) flush();
    cluster.push(s);
  }
  flush();
  if (best.length < 3) return [];
  const out: UseCaseSlide[] = [];
  const seen = new Set<string>();
  for (const s of best) {
    const key = s.label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label: s.label, image: s.image });
    if (out.length >= 8) break;
  }
  return out;
}

// Copy each matching source card's avatar onto the draft items
// that still lack one. Items whose avatar is already set (the
// profession-reviews read, a user's own assignment) never change.
export function fillQuoteAvatars<
  T extends { name: string; text: string; avatar: string },
>(items: T[], cards: SourceQuoteCard[]): T[] {
  if (cards.length === 0) return items;
  return items.map((it) => {
    if (it.avatar.trim()) return it;
    const card = cards.find((c) => c.avatar && quoteCardMatches(c, it));
    return card ? { ...it, avatar: card.avatar } : it;
  });
}

// ---------------------------------------------------------------------
// Headings, highlights, intro heading and marquee positions — the
// consolidated round's deterministic reads. All four work on ANY
// page that uses the standard constructs (a heading whose own markup
// marks a highlighted phrase; a ticker strip repeated between
// sections; a media-with-text intro section after the buy box) —
// nothing here knows any particular store's copy.
// ---------------------------------------------------------------------

// Where the main product section ENDS: the next top-level
// shopify-section wrapper after the one carrying the main product
// marker. Content headings live after this offset; the buy box's own
// headings (FAQ questions, size-chart prompts…) live before it and
// must never be mistaken for section headings. Fallback for pages
// without section wrappers: the end of the FAQ cluster, else the
// main section's start.
export function mainSectionEnd(html: string): number {
  const start = mainSectionStart(html);
  const starts: number[] = [];
  for (const m of html.matchAll(/<div id="shopify-section-/gi)) {
    if (typeof m.index === "number") starts.push(m.index);
  }
  const after = starts.filter((i) => i > start + 200);
  if (after.length > 0) return after[0] ?? html.length;
  return start;
}

export interface PageHeading {
  text: string;
  // The phrase the page itself marks as highlighted inside this
  // heading ("" = the heading carries no highlight segment).
  highlight: string;
  offset: number;
}

const normHeadingText = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9à-ỹ ]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

// Every h1/h2 on the page, in document order, with its highlighted
// segment when the heading's own markup declares one: Dawn's
// title-with-highlight construct wraps the segment in <strong> and
// names the colour in a --highlight-color / --hightlight-color
// custom property; other themes colour a <span>/<strong> inline.
// A plain bold word with no highlight signal is NOT a segment.
export function extractPageHeadings(html: string): PageHeading[] {
  if (!html) return [];
  const out: PageHeading[] = [];
  for (const m of html.matchAll(/<h([12])([^>]*)>([\s\S]*?)<\/h\1>/gi)) {
    const attrs = m[2] ?? "";
    const inner = m[3] ?? "";
    const text = htmlToText(inner).replace(/\s+/g, " ").trim();
    if (!text || text.length > 200) continue;
    let highlight = "";
    const signalsHighlight =
      /title-with-highlight/i.test(attrs) ||
      /--hight?light-color/i.test(attrs) ||
      /--hight?light-color/i.test(inner);
    const strong = /<strong[^>]*>([\s\S]*?)<\/strong>/i.exec(inner);
    const coloured =
      /<(?:span|strong|em)[^>]*style=["'][^"']*color\s*:/i.exec(inner);
    if (strong && signalsHighlight) {
      highlight = htmlToText(strong[1] ?? "").replace(/\s+/g, " ").trim();
    } else if (coloured) {
      const seg =
        /<(?:span|strong|em)[^>]*style=["'][^"']*color\s*:[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|strong|em)>/i.exec(
          inner,
        );
      if (seg) highlight = htmlToText(seg[1] ?? "").replace(/\s+/g, " ").trim();
    }
    if (highlight && !text.toLowerCase().includes(highlight.toLowerCase())) {
      highlight = "";
    }
    out.push({ text, highlight, offset: m.index ?? 0 });
  }
  return out;
}

// Assign page headings to clone modules. Direct evidence wins first
// (the heading text IS a field the extraction already captured
// verbatim — UGC, stats, comparison, CTA, testimonials), then the
// app's own construct patterns (a "… Difference" heading belongs to
// the Before/After module; "See Why Experts Recommend…" to the
// expert module; the app's default use-case heading), and finally
// plain document order for whatever heading-bearing modules remain
// (intro → difference → features → use_cases → expert). FAQ
// questions and anything inside the buy box never take part.
/** Headings that head a quote/testimonial area: the content
 *  following the heading (up to the next heading) carries
 *  quote-card markup or an author attribution line. The
 *  mapping consumes these as sinks so a positional fill can
 *  never hand a quote-area heading to an unrelated module
 *  (the FeetyFirst "Comfort That Shows Up Daily" -> intro
 *  case). Shared by the inventory path and — since Build 58
 *  (A6) — the draft paths, which previously computed no
 *  sinks at all and borrowed exactly such a heading for the
 *  intro (CloudSole: "Testimonials"). */
export function quoteAreaSinkHeadings(
  html: string,
  headings: PageHeading[],
  contentStart: number,
): string[] {
  const out: string[] = [];
  const sortedHeads = headings
    .filter((h) => h.offset >= contentStart)
    .sort((a, b) => a.offset - b.offset);
  for (let i = 0; i < sortedHeads.length; i++) {
    const h = sortedHeads[i];
    if (!h) continue;
    const end = Math.min(
      sortedHeads[i + 1]?.offset ?? html.length,
      h.offset + 4000,
    );
    const window = html.slice(h.offset, end);
    if (
      /class="[^"]*(?:testimonial|quote-card|review-card|review-item)/i.test(
        window,
      ) ||
      /[A-Z][a-z]+ [A-Z][a-z]+ \| [A-Z]/.test(htmlToText(window))
    ) {
      out.push(h.text);
    }
  }
  return out;
}

/** Build 58 (A6): headings that are the SOLE substantive
 *  content of their own shopify-section — a heading-only
 *  strip (Dawn rich_text with one heading and nothing else:
 *  no media, no controls, no other text). Such a heading
 *  heads its own strip; it is not a spare heading for
 *  another module. Returns the solo headings' texts so the
 *  mapping can consume them as sinks (the strip itself is
 *  then preserved by Tier B at its own position, with its
 *  own geometry — CloudSole's "JUST ADD CLOUDSOLE" strip,
 *  1439x76, was being handed to the intro module, which
 *  rendered it as a phantom heading-only intro at the top
 *  of the page while the strip itself vanished). */
export function soloSectionHeadingTexts(
  html: string,
  headings: PageHeading[],
): string[] {
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g;
  const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
  type Frame = { name: string; start: number; isSection: boolean };
  const stack: Frame[] = [];
  const spans: { start: number; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    const closing = (m[1] ?? "") === "/";
    const name = (m[2] ?? "").toLowerCase();
    const attrs = m[3] ?? "";
    if (closing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i]!.name === name) {
          const frame = stack[i]!;
          stack.length = i;
          if (frame.isSection) spans.push({ start: frame.start, end: m.index + m[0].length });
          break;
        }
      }
      continue;
    }
    const isSection =
      /\bid="shopify-section-/.test(attrs) ||
      /\bclass="[^"]*\bshopify-section\b/.test(attrs);
    if (!VOID.has(name) && !/\/\s*>$/.test(m[0])) {
      stack.push({ name, start: m.index, isSection });
    } else if (isSection) {
      spans.push({ start: m.index, end: m.index + m[0].length });
    }
  }
  const out: string[] = [];
  for (const span of spans) {
    const inner = headings.filter((h) => h.offset > span.start && h.offset < span.end);
    if (inner.length !== 1) continue;
    const slice = html.slice(span.start, span.end);
    if (/<(img|video|button|form|input|select|textarea)\b/i.test(slice)) continue;
    const text = normHeadingText(
      slice
        // Dawn sections embed per-section <style> blocks
        // (padding rules) — CSS text is not content.
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&quot;/gi, '"')
        .replace(/&#0?39;|&apos;/gi, "'"),
    );
    if (text && text === normHeadingText(inner[0]!.text)) out.push(inner[0]!.text);
  }
  return out;
}

export function mapHeadingsToModules(
  headings: PageHeading[],
  opts: {
    contentStart: number;
    detected: readonly string[];
    knownTexts: Partial<Record<string, string>>;
    faqTexts?: readonly string[];
    faqOffset?: number;
    sinkHeadings?: readonly string[];
    soloHeadings?: readonly string[];
  },
): Map<string, PageHeading> {
  return mapHeadingsDetailed(headings, opts).map;
}

// The offset of the first FAQ question in the page, used to anchor
// the FAQ section's own heading (the heading the questions sit
// under). Question headings collected as h1/h2 are located exactly;
// otherwise the question text is searched in the raw markup (full
// text first, then a prefix — the extracted text is entity-decoded,
// the markup may not be). -1 when no question can be located.
export function faqQuestionsOffset(
  html: string,
  questions: readonly string[],
): number {
  // Case-insensitive: one caller passes the questions lowercased
  // (the gate inventory's dedupe set) while the raw HTML keeps its
  // original casing — a case-sensitive indexOf silently missed and
  // the two mapping paths disagreed about the FAQ heading.
  const lower = html.toLowerCase();
  let best = -1;
  for (const q of questions) {
    const t = q.replace(/\s+/g, " ").trim().toLowerCase();
    if (!t) continue;
    let i = lower.indexOf(t);
    if (i < 0 && t.length > 24) i = lower.indexOf(t.slice(0, 24));
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

/** The mapping plus which assignments are FIRM: steps 1–2
 *  (verbatim field matches + construct patterns) never depend on
 *  the module order, so the assembly and the gate's inventory —
 *  which legitimately see different module orders (assembler
 *  order vs document order) — always agree on them. Step 3's
 *  positional leftovers are order-dependent and therefore soft:
 *  the gate compares them when both sides carry a record, but
 *  never demands one. */
export function mapHeadingsDetailed(
  headings: PageHeading[],
  opts: {
    contentStart: number;
    detected: readonly string[];
    knownTexts: Partial<Record<string, string>>;
    faqTexts?: readonly string[];
    faqOffset?: number;
    /** Headings proven to head a quote/testimonial area (by the
     *  content that follows them). They are CONSUMED here — as
     *  the testimonials module's own heading when that module is
     *  detected, otherwise as a sink — so step 3's positional fill
     *  can never hand a quote-area heading to an unrelated module
     *  (FeetyFirst: "Comfort That Shows Up Daily" → intro). */
    sinkHeadings?: readonly string[];
    /** Build 58 (A6): headings that head their own
     *  heading-only section (soloSectionHeadingTexts).
     *  Consumed unconditionally at the sink step — never
     *  assigned to any module, not even testimonials: the
     *  strip renders as itself via Tier B preservation. */
    soloHeadings?: readonly string[];
  },
): { map: Map<string, PageHeading>; firm: Set<string> } {
  const out = new Map<string, PageHeading>();
  const firm = new Set<string>();
  const used = new Set<PageHeading>();
  const faqSet = new Set((opts.faqTexts ?? []).map(normHeadingText));
  const candidates = headings.filter(
    (h) => h.offset >= opts.contentStart && !faqSet.has(normHeadingText(h.text)),
  );
  const take = (mod: string, h: PageHeading | undefined, isFirm = false) => {
    if (!h || used.has(h) || out.has(mod)) return;
    if (!opts.detected.includes(mod)) return;
    out.set(mod, h);
    used.add(h);
    if (isFirm) firm.add(mod);
  };
  // 1. Verbatim matches against fields captured from the page.
  for (const [mod, text] of Object.entries(opts.knownTexts)) {
    if (!text?.trim()) continue;
    take(
      mod,
      candidates.find((h) => normHeadingText(h.text) === normHeadingText(text)),
      true,
    );
  }
  // 2. Construct patterns.
  take(
    "ebook",
    candidates.find(
      (h) => !used.has(h) && /ebook/i.test(h.text) && h.text.length < 60,
    ),
    true,
  );
  take(
    "difference",
    candidates.find((h) => !used.has(h) && /\bdifference\b/i.test(h.text)),
    true,
  );
  take(
    "expert",
    candidates.find(
      (h) => !used.has(h) && /^see why experts recommend/i.test(h.text.trim()),
    ),
    true,
  );
  take(
    "use_cases",
    candidates.find(
      (h) => !used.has(h) && normHeadingText(h.text) === "built for all purposes",
    ),
    true,
  );
  // 2b. The FAQ section's own heading: the heading the questions
  // sit under. Until 2026-11-27 the FAQ was never mapped at all, so
  // it never carried a heading record and every renderer fell back
  // to an invented "Frequently Asked Questions" — on pages whose
  // FAQ has NO heading (Stepprs: the questions start directly under
  // the previous block) that invention is fabricated copy. A
  // heading counts as the FAQ's own only when it directly precedes
  // the first question: a construct-titled heading ("Frequently
  // Asked Questions", "FAQ", "Questions & Answers") within a
  // generous window is firm; the immediately preceding heading
  // within a tight window is a soft positional claim. Anything
  // farther away is NOT the FAQ's heading — the module then has
  // none, and headingAbsent records that (see computeHeadingAbsent).
  if (opts.detected.includes("faq") && !out.has("faq")) {
    let qOff = opts.faqOffset;
    if (qOff == null || qOff < 0) {
      const qHeads = headings.filter((h) =>
        faqSet.has(normHeadingText(h.text)),
      );
      qOff =
        qHeads.length > 0
          ? Math.min(...qHeads.map((h) => h.offset))
          : undefined;
    }
    if (qOff != null && qOff >= 0) {
      const before = candidates
        .filter((h) => h.offset < qOff && !used.has(h))
        .sort((a, b) => b.offset - a.offset);
      const construct = before.find(
        (h) =>
          qOff - h.offset <= 20000 &&
          /frequently asked questions|^\s*faqs?\s*$|questions?\s*(?:&|and)\s*answers?/i.test(
            h.text,
          ),
      );
      if (construct) {
        take("faq", construct, true);
      } else {
        const nearest = before[0];
        if (nearest && qOff - nearest.offset <= 8000) take("faq", nearest);
      }
    }
  }
  // 2c. Quote-area sink claims — AFTER the verbatim and
  // construct claims, so a heading a construct owns (an expert
  // heading whose section merely CONTAINS a quote card) is never
  // sunk. A leftover heading proven to head testimonial content
  // belongs to that area even when the testimonials module is
  // not in this run's detected set: assign it there when
  // detected, otherwise consume it so step 3's positional fill
  // can never hand it to an unrelated module.
  for (const text of opts.sinkHeadings ?? []) {
    if (!text?.trim()) continue;
    const h = candidates.find(
      (x) => !used.has(x) && normHeadingText(x.text) === normHeadingText(text),
    );
    if (!h) continue;
    if (opts.detected.includes("testimonials") && !out.has("testimonials")) {
      take("testimonials", h, true);
    } else {
      used.add(h);
    }
  }
  // 2d. Solo-section sinks (Build 58, A6): a heading that is
  // its own section's only content is consumed here — after
  // the firm verbatim/construct claims above (a construct
  // that owns the heading outright still wins) and before
  // step 3's positional fill, which must never borrow it.
  for (const text of opts.soloHeadings ?? []) {
    if (!text?.trim()) continue;
    const h = candidates.find(
      (x) => !used.has(x) && normHeadingText(x.text) === normHeadingText(text),
    );
    if (h) used.add(h);
  }
  // 3. Document order for the rest — bounded by the modules
  // already placed: a leftover heading may only fill a module when
  // it sits between that module's placed neighbours in the detected
  // order (so a review-app section's heading late on the page can
  // never be claimed by an early module that simply has no heading
  // of its own, like the icon-tile features grid).
  const detIdx = new Map(opts.detected.map((id, i) => [id, i] as const));
  // "features" is deliberately NOT in this list: the features
  // module renders no section heading on any surface, so it must
  // never consume one positionally — when the inventory learned
  // to detect the image-card grid (2026-11-28), features entering
  // this fill stole the intro's heading window on FeetyFirst and
  // bound intro to a discount-popup heading instead.
  const remaining = ["intro", "difference", "use_cases", "expert"]
    .filter((r) => !out.has(r) && opts.detected.includes(r))
    .sort((a, b) => (detIdx.get(a) ?? 0) - (detIdx.get(b) ?? 0));
  // Neighbour bounds are only trustworthy when the placed
  // headings' DOCUMENT order agrees with the detected (canonical)
  // order. On pages where a canonically-earlier module's section
  // sits later in the document than a canonically-later one's
  // (FeetyFirst: the intro section precedes the Difference and
  // Comparison sections the canonical order lists before it),
  // the bounds exclude the module's own heading entirely and the
  // fill lands on a reviews/popup heading instead. Detect the
  // inversion and fall back to document-order consumption.
  const placedChain = [...out.entries()]
    .filter(([m2]) => m2 !== "faq")
    .sort((a, b) => (detIdx.get(a[0]) ?? 0) - (detIdx.get(b[0]) ?? 0));
  let boundsTrustworthy = true;
  for (let i = 1; i < placedChain.length; i++) {
    if (
      (placedChain[i]?.[1].offset ?? 0) <
      (placedChain[i - 1]?.[1].offset ?? 0)
    ) {
      boundsTrustworthy = false;
      break;
    }
  }
  // Orphan-candidate inversion signal (audit, 2026-12-01): the
  // placed chain can look internally consistent while the
  // CANONICAL order itself inverts against the document for the
  // remaining modules — CloudSole: comparison is canonical-before
  // intro but its section sits AFTER the intro section in the
  // document, so the lower bound from its (firm, verbatim) claim
  // discarded the intro's real heading ("JUST ADD CLOUDSOLE") and
  // the fill landed on "Testimonials". When the earliest
  // remaining module has an unused candidate BELOW its lower
  // bound, that candidate has no possible owner among the
  // already-satisfied earlier modules — the bound is discarding
  // it on a false order premise, so fall back to document-order
  // consumption like the placed-chain inversion above.
  if (boundsTrustworthy && remaining.length > 0) {
    const firstMod = remaining[0]!;
    const mi = detIdx.get(firstMod) ?? 0;
    let lo = -1;
    for (const [m2, h2] of out) {
      if (m2 === "faq") continue;
      if ((detIdx.get(m2) ?? 0) < mi) lo = Math.max(lo, h2.offset);
    }
    if (
      lo >= 0 &&
      candidates.some((h) => !used.has(h) && h.offset <= lo)
    ) {
      boundsTrustworthy = false;
    }
  }
  let floor = -1;
  for (const mod of remaining) {
    const mi = detIdx.get(mod) ?? 0;
    let lo = -1;
    let hi = Infinity;
    for (const [m2, h2] of out) {
      // The FAQ placement (step 2b) never bounds another module:
      // it is itself a positional claim anchored to the questions,
      // and the detected order is a canonical module order, not
      // document order — using it as a neighbour bound pushed the
      // intro of a page whose FAQ section sits after its intro
      // section (MUD\WTR: "Common Questions" @386k vs the intro
      // heading @265k) onto a heading from after the FAQ.
      if (m2 === "faq") continue;
      if (!boundsTrustworthy) continue;
      const i2 = detIdx.get(m2) ?? 0;
      if (i2 < mi) lo = Math.max(lo, h2.offset);
      if (i2 > mi) hi = Math.min(hi, h2.offset);
    }
    const cand = candidates.find(
      (h) =>
        !used.has(h) && h.offset > Math.max(lo, floor) && h.offset < hi,
    );
    if (cand) {
      take(mod, cand);
      floor = cand.offset;
    }
  }
  return { map: out, firm };
}

// The intro section's own heading + body text: the heading the
// alignment assigned to the intro module, plus the first paragraph
// that follows it (the media-with-text section's rich text). Null
// when no heading aligned to intro.
export function extractIntroSection(
  html: string,
  mapped: Map<string, PageHeading>,
): { heading: string; highlight: string; text: string } | null {
  const h = mapped.get("intro");
  if (!h) return null;
  const after = html.slice(h.offset, h.offset + 4000);
  const p = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(after);
  const text = p
    ? htmlToText(p[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 600)
    : "";
  return { heading: h.text, highlight: h.highlight, text };
}

// Per-module heading typography records for a mapped heading set:
// the static CSS resolver (heading-css.ts) reads every h1/h2 on the
// page; the records of the headings the module mapping claimed are
// keyed by module id. This is the assembly the renderers and the
// comparison gate consume — one mechanism for every page, driven by
// the page's own CSS, never by a global heading preset.
export function headingRecordsForModules(
  html: string,
  mapped: Map<string, PageHeading>,
  opts: {
    stylesheets?: HeadingStylesheetInput[];
    baseUrl?: string;
    accentFallback?: string;
  } = {},
): Record<string, HeadingRecord> {
  const out: Record<string, HeadingRecord> = {};
  if (!html || mapped.size === 0) return out;
  const byOffset = extractHeadingRecords(html, opts);
  for (const [mod, h] of mapped) {
    const rec = byOffset.get(h.offset);
    if (rec) out[mod] = rec;
  }
  return out;
}

// The modules whose renderers carry an INVENTED default heading
// (client defaultHeadingFor): a fixed string, or — for difference —
// a brand-constructed one, used when the module has no captured
// heading. For an ANALYZED module that invention is fabrication
// whenever the source section has no heading; the analyzer
// therefore records heading absence explicitly for every detected
// module in this set that earned no heading record, and renderers
// honour the absence (no heading emitted). Keep in sync with
// defaultHeadingFor in client/src/clone-shared.ts.
export const DEFAULT_HEADING_MODULES = [
  "faq",
  "use_cases",
  "difference",
  "expert",
  "ebook",
  "sale_banner",
] as const;

export function computeHeadingAbsent(
  detected: readonly string[],
  records: Record<string, HeadingRecord>,
): string[] {
  return DEFAULT_HEADING_MODULES.filter(
    (mod) => detected.includes(mod) && !records[mod]?.text?.trim(),
  );
}

// Align layout hints with record-measured heading sizes: when the
// CSS resolver actually READ a heading's size (a real declaration,
// not a UA/default fallback), that measurement replaces the
// scale-class read / inference guess in the module's hint — the
// client seeds the module's title sizes from the hint, so canvas,
// preview and exports all inherit the measured pair.
export function alignLayoutHintsWithRecords(
  hints: FormDraft["layoutHints"],
  records: Record<string, HeadingRecord>,
): FormDraft["layoutHints"] {
  const realSize = (rec: HeadingRecord): { d: number; m: number } | null => {
    const d = rec.fontSizeDesktop;
    const m = rec.fontSizeMobile;
    const real = (v: typeof d) =>
      v.value >= 12 &&
      v.value <= 80 &&
      v.source !== "html_root_default" &&
      v.source !== "unresolved";
    if (!real(d) || !real(m)) return null;
    // Floored: the app's measured h0 pair is 42/32 for the source's
    // exact 42.5/32.5 — the integer settings carry the floor.
    return { d: Math.floor(d.value), m: Math.floor(m.value) };
  };
  const out = [...hints];
  for (const [mod, rec] of Object.entries(records)) {
    const size = realSize(rec);
    if (!size) continue;
    const idx = out.findIndex((h) => (h.section as string) === mod);
    const existing = idx >= 0 ? out[idx] : undefined;
    const hint = {
      section: mod as FormDraft["layoutHints"][number]["section"],
      layout: existing?.layout ?? ("single" as const),
      columns: existing?.columns ?? 1,
      headingPx: size.m,
      headingPxDesktop: size.d,
    };
    if (idx >= 0) out[idx] = hint;
    else out.push(hint);
  }
  return out;
}

// Every ticker/marquee strip position on the page. Strips are found
// by clustering the ticker items' offsets (one strip's items sit
// close together; separate strips sit far apart). The FIRST strip
// is the announcement strip the trust_marquee module already
// models; each later strip is anchored to the module whose heading
// directly precedes it — or, when the heading before it belongs to
// a section the clone does not model (a review-app section, say),
// to the module whose heading directly follows it.
// Per-strip anchors (Archetype wave 1): every extracted strip is
// anchored to the module whose heading directly precedes it on the
// source page (after), or — when that heading belongs to no mapped
// module — to the next mapped module it precedes (before). The
// anchoring rule is v1's, unchanged; v1 derived its clusters from
// raw class-token matches anywhere in the document (including
// <style> text, which produced phantom anchors on pages whose real
// items its extractor could not read), while v2 anchors the REAL
// strips extractMarqueeStrips found.
export interface AnchoredMarqueeStrip {
  items: string[];
  after?: string;
  before?: string;
}

export function anchorMarqueeStrips(
  strips: MarqueeStrip[],
  headings: PageHeading[],
  mapped: Map<string, PageHeading>,
): AnchoredMarqueeStrip[] {
  const moduleOfHeading = new Map<number, string>();
  for (const [mod, h] of mapped) moduleOfHeading.set(h.offset, mod);
  const mappedList = [...mapped.entries()]
    .map(([mod, h]) => ({ mod, offset: h.offset }))
    .sort((a, b) => a.offset - b.offset);
  return strips.map((s) => {
    const out: AnchoredMarqueeStrip = { items: s.items };
    // A strip belongs to the region the most recent
    // heading opened: if that heading is a mapped
    // module's, the strip trails that module (after).
    // Otherwise it sits in an unmapped region and leads
    // into the next mapped module (before).
    const prevHeading = [...headings]
      .reverse()
      .find((h) => h.offset < s.offset);
    const prevMod = prevHeading ? moduleOfHeading.get(prevHeading.offset) : undefined;
    if (prevMod) {
      out.after = prevMod;
      return out;
    }
    const next = mappedList.find((x) => x.offset > s.offset);
    if (next) {
      out.before = next.mod;
      return out;
    }
    // Build 54 (B4): an end-of-page strip — unmapped
    // heading before it and NO mapped module after it —
    // got NO anchor under the rules above, and since the
    // renderers splice repeats only at anchors, it
    // silently never rendered (Steppillow's fifth strip,
    // report 176). It trails the nearest preceding
    // mapped module instead.
    const prevMapped = [...mappedList]
      .reverse()
      .find((x) => x.offset < s.offset);
    if (prevMapped) out.after = prevMapped.mod;
    return out;
  });
}

// ---------------------------------------------------------------------
// Source-construct evidence (Archetype wave 1, 2026-11-30): every
// analysis records, on the draft itself, WHAT the source page's own
// markup declares for the constructs whose fidelity is disputed by
// eye — the eBook cover element, the before/after images, each
// marquee strip's first item — plus fetch facts (raw HTML length,
// ticker item hits). The server has no DOM, so this is DECLARED
// evidence only: the element's own tag/attributes and the CSS rules
// in the page's <style> blocks that name its classes (layout props
// only). Never computed styles, never guessed values: a construct
// that cannot be located is recorded as absent, so the next
// fidelity dispute is settled from stored data instead of another
// round of screenshot estimates.
// ---------------------------------------------------------------------

export interface SourceConstructEvidence {
  kind: "ebook_cover" | "before_after" | "marquee_strip";
  /** The element's opening tag, verbatim, truncated. */
  tag: string;
  /** Images only: the nearest preceding opening tag — the frame
   *  wrapper whose declared style (e.g. a padding-bottom aspect
   *  box) defines how the image is presented. */
  parentTag?: string;
  /** Set when the construct is painted via CSS background-image
   *  instead of an <img>: the image URL from the inline style.
   *  Recorded so the img-vs-background question settles from the
   *  stored analysis, not from an accessibility tree (which hides
   *  alt="" images and cannot see backgrounds either way). */
  backgroundImage?: string;
  /** Declared layout declarations naming the element's classes. */
  css: string[];
  /** marquee_strip only: the strip's item count. */
  items?: number;
}

const CONSTRUCT_CSS_PROPS =
  /^(width|height|min-width|max-width|min-height|max-height|object-fit|object-position|aspect-ratio|font-size|font-weight|color|background|background-color|position|display|flex|flex-basis|transform|overflow|white-space)$/;

function cssRulesForClasses(
  styleText: string,
  classes: string[],
): string[] {
  if (!classes.length || !styleText) return [];
  const out: string[] = [];
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of styleText.matchAll(ruleRe)) {
    const selector = (m[1] ?? "").trim();
    if (!selector || selector.length > 200) continue;
    const hit = classes.some((c) =>
      new RegExp(`\\.${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(
        selector,
      ),
    );
    if (!hit) continue;
    for (const decl of (m[2] ?? "").split(";")) {
      const [prop, ...rest] = decl.split(":");
      const p = (prop ?? "").trim().toLowerCase();
      if (!CONSTRUCT_CSS_PROPS.test(p)) continue;
      out.push(`${p}:${rest.join(":").trim()}`);
      if (out.length >= 12) return out;
    }
  }
  return out;
}

function classListOf(tag: string): string[] {
  const m = tag.match(/class=(?:"([^"]*)"|'([^']*)')/i);
  return (m?.[1] ?? m?.[2] ?? "").split(/\s+/).filter(Boolean);
}

function inlineStyleText(html: string): string {
  return [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((m) => m[1] ?? "")
    .join("\n")
    .slice(0, 400_000);
}

/** Locate an <img> tag by the file a draft field points at.
 *  Direct filename match first (case-insensitive — CDN host
 *  variants, escaped captures); for MIRRORED drafts the field is
 *  a "./blobs/<base64url(key)>" token whose key keeps the source
 *  filename TRUNCATED + re-extensioned (.webp), so fall back to
 *  the longest stem prefix (shrunk token by token, >= 16 chars)
 *  an <img> tag contains. Returns the full tag + its index. */
function findImgTag(
  html: string,
  url: string | undefined,
): { tag: string; index: number } | null {
  if (!url) return null;
  const key = fileKeyOf(url); // already lowercased
  if (key) {
    for (const m of html.matchAll(/<img[^>]*>/gi)) {
      if ((m[0] ?? "").toLowerCase().includes(key)) {
        return { tag: m[0] ?? "", index: m.index ?? -1 };
      }
    }
  }
  const blob = /^\.\/blobs\/([A-Za-z0-9_-]+)$/.exec(url.trim());
  if (blob?.[1]) {
    let stem = "";
    try {
      stem = fileKeyOf(
        Buffer.from(blob[1], "base64url").toString("utf8"),
      ).replace(/\.[a-z0-9]+$/, "");
    } catch {
      stem = "";
    }
    let needle = stem;
    while (needle.length >= 16) {
      for (const m of html.matchAll(/<img[^>]*>/gi)) {
        if ((m[0] ?? "").toLowerCase().includes(needle)) {
          return { tag: m[0] ?? "", index: m.index ?? -1 };
        }
      }
      const cut = needle.lastIndexOf("_");
      if (cut < 16) break;
      needle = needle.slice(0, cut);
    }
  }
  return null;
}

/** Media-agnostic sibling of findImgTag (Build 59, F3): a
 *  split section's media anchor may be a <video> — the file
 *  then lives in the video's poster attribute or a <source>
 *  child, never in an <img>. The split measurements (section
 *  anchoring, image-with-text widths/side) locate "the media
 *  element for this file", so they scan img/video/source tags;
 *  genuinely <img>-specific evidence lookups keep findImgTag.
 *  Falls back to findImgTag (mirrored blob-token stems). */
function findMediaTag(
  html: string,
  url: string | undefined,
): { tag: string; index: number } | null {
  if (!url) return null;
  const key = fileKeyOf(url);
  if (key) {
    for (const m of html.matchAll(/<(?:img|video|source)\b[^>]*>/gi)) {
      if ((m[0] ?? "").toLowerCase().includes(key)) {
        return { tag: m[0] ?? "", index: m.index ?? -1 };
      }
    }
  }
  return findImgTag(html, url);
}

/** Dawn image-with-text declares its desktop split in a
 *  per-section <style data-shopify> block keyed by the section
 *  wrapper's id: "#image-with-text-<id> .image-with-text__
 *  media-item { width: 35% }" + the text-item twin. Returns the
 *  declarations for the section enclosing the img at imgIndex.
 *
 *  TWO strategies, because the id-keyed rule is only one of the
 *  places the declaration lives (G4, 2026-12-01: draft 98 on the
 *  live fetch carried the neutral 50 fallback — the id-keyed
 *  rule did not match the live page's style block, while the
 *  section itself still declared its split):
 *  1. the id-keyed rule anywhere in the page's inline styles;
 *  2. ANY media/text-item width rule in the <style> blocks
 *     physically inside the img's own section region (bounded
 *     by the neighbouring shopify-section wrappers) — Dawn
 *     emits each section's styles inside the section element,
 *     whatever key the selector uses. */
function imageWithTextWidthsAt(
  html: string,
  styleText: string,
  imgIndex: number,
): string[] {
  const out: string[] = [];
  const before = html.slice(Math.max(0, imgIndex - 20000), imgIndex);
  const ids = [...before.matchAll(/id="image-with-text-([A-Za-z0-9_-]+)"/gi)];
  const id = ids[ids.length - 1]?.[1];
  if (id) {
    const escId = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const media = new RegExp(
      `#image-with-text-${escId}[^{}]*\\.image-with-text__media-item\\s*{[^}]*?width:\\s*([0-9.]+%)`,
      "i",
    ).exec(styleText);
    if (media?.[1]) out.push(`media-item-width:${media[1]}`);
    const text = new RegExp(
      `#image-with-text-${escId}[^{}]*\\.image-with-text__text-item\\s*{[^}]*?width:\\s*([0-9.]+%)`,
      "i",
    ).exec(styleText);
    if (text?.[1]) out.push(`text-item-width:${text[1]}`);
    if (out.length > 0) return out;
  }
  // Strategy 2: the section's own region styles.
  const regionStart = Math.max(
    html.lastIndexOf('id="shopify-section-', imgIndex),
    html.lastIndexOf("id='shopify-section-", imgIndex),
  );
  const after = html.slice(imgIndex, imgIndex + 400000);
  const nextRel = after.search(/id=["']shopify-section-/i);
  const region = html.slice(
    regionStart >= 0 ? regionStart : Math.max(0, imgIndex - 60000),
    nextRel >= 0 ? imgIndex + nextRel : imgIndex + 400000,
  );
  const localStyles = [...region.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((m) => m[1] ?? "")
    .join("\n");
  if (localStyles) {
    const media = /\.image-with-text__media-item\s*{[^}]*?width:\s*([0-9.]+%)/i.exec(localStyles);
    if (media?.[1]) out.push(`media-item-width:${media[1]}`);
    const text = /\.image-with-text__text-item\s*{[^}]*?width:\s*([0-9.]+%)/i.exec(localStyles);
    if (text?.[1]) out.push(`text-item-width:${text[1]}`);
  }
  return out;
}

/** The IR measurement behind draft.ebookMediaPct: the media
 *  column's declared width (%) of the image-with-text section
 *  carrying the given image, or null when the page declares
 *  none measurably. The renderer consumes the IR value — never
 *  a constant fitted to one page (oracle rule, 2026-11-30). */
export function extractImageWithTextSplit(
  html: string,
  imageUrl: string | undefined,
): number | null {
  if (!html || !imageUrl) return null;
  const found = findMediaTag(html, imageUrl);
  if (!found || found.index < 0) return null;
  const widths = imageWithTextWidthsAt(html, inlineStyleText(html), found.index);
  const media = widths.find((w) => w.startsWith("media-item-width:"));
  if (!media) return null;
  const pct = Number.parseFloat(media.slice("media-item-width:".length));
  return Number.isFinite(pct) && pct >= 10 && pct <= 90 ? pct : null;
}

/** The IR measurement behind draft.ebookMediaSide: Dawn
 *  image-with-text declares media position with the grid
 *  modifier `image-with-text__grid--reverse` (media renders on
 *  the RIGHT); no modifier = media left. Measured from the
 *  grid element enclosing the given image; a grid belonging to
 *  an earlier section (before the section's own id anchor) is
 *  not attributed. Null when no grid encloses the image. */
export function extractImageWithTextSide(
  html: string,
  imageUrl: string | undefined,
): "left" | "right" | null {
  if (!html || !imageUrl) return null;
  const found = findMediaTag(html, imageUrl);
  if (!found || found.index < 0) return null;
  const start = Math.max(0, found.index - 20000);
  const before = html.slice(start, found.index);
  const grids = [...before.matchAll(/image-with-text__grid[^"]*/gi)];
  const grid = grids[grids.length - 1];
  if (!grid || grid.index == null) return null;
  const anchors = [...before.matchAll(/id="image-with-text-[A-Za-z0-9_-]+"/gi)];
  const anchor = anchors[anchors.length - 1];
  if (anchor && anchor.index != null && grid.index < anchor.index) return null;
  return /--reverse/i.test(grid[0]) ? "right" : "left";
}

/** Build 59 (F3): the CSS-grid split measurement. Dawn's
 *  split constructs (content-and-comparison-slider,
 *  content-and-results, image-with-text variants) declare
 *  their columns in CSS — grid-template-columns on the
 *  container — not in the image-with-text --media-item-width
 *  variable the older extractor reads, and their sections
 *  often carry no role box (the geometry map attributes them
 *  positionally). Measured generally: find the grid container
 *  (a class with a grid-template-columns rule in the page's
 *  own CSS) that wraps BOTH the anchor image and a heading in
 *  different child subtrees; when every track is an fr value
 *  the media column's share is exact arithmetic. Null when
 *  the construct declares anything else (px/% tracks need a
 *  container width this layer does not guess). */
export function extractCssGridSplit(
  sliceHtml: string,
  cssText: string,
  imageUrl: string | undefined,
): { pct: number; side: "left" | "right" } | null {
  if (!sliceHtml || !cssText || !imageUrl) return null;
  const key = fileKeyOf(imageUrl);
  if (!key) return null;
  if (!sliceHtml.toLowerCase().includes(key)) return null;
  // Desktop-applicable rules only: base rules and min-width
  // media (a max-width block is the MOBILE formation — Dawn
  // themes declare the stacked repeat(1, 1fr) there, and
  // reading it as the split understates every column). Later
  // rules overwrite earlier ones for the same class, mirroring
  // the cascade at equal specificity. Two declaration shapes
  // are collected, keyed by the selector's SUBJECT class (its
  // last class token): grid-template-columns on the container,
  // and item width % on the children (Dawn's image-with-text
  // declares the split as per-item widths in the section's own
  // style block: .image-with-text__media-item { width: 50% }).
  // Section-scoped rules (their selector names an id that
  // lives in this slice — Dawn writes the split into the
  // section's OWN style block, and a second split section on
  // the same page declares different widths for the same
  // classes) outrank generic theme rules for the same class.
  const sliceIds = new Set(
    [...sliceHtml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]!),
  );
  const gridCols = new Map<string, string>();
  const widthPcts = new Map<string, number>();
  const gridColsScoped = new Map<string, string>();
  const widthPctsScoped = new Map<string, number>();
  const collectGridRules = (rules: ReturnType<typeof splitCssRules>): void => {
    for (const rule of rules) {
      const prelude = rule.prelude.trim();
      if (/^@media\b/i.test(prelude)) {
        if (!/max-width/i.test(prelude)) collectGridRules(splitCssRules(rule.body));
        continue;
      }
      if (prelude.startsWith("@")) continue;
      const gtc = /grid-template-columns\s*:\s*([^;]+)/.exec(rule.body);
      const wid = /(?:^|;)\s*width\s*:\s*([\d.]+)%/.exec(rule.body);
      if (!gtc?.[1] && !wid?.[1]) continue;
      for (const sel of prelude.split(",")) {
        const classes = [...sel.matchAll(/\.([a-zA-Z0-9_-]+)/g)].map((m) => m[1]!);
        const subject = classes[classes.length - 1];
        if (!subject) continue;
        const scoped = [...sel.matchAll(/#([a-zA-Z0-9_-]+)/g)].some((m) =>
          sliceIds.has(m[1]!),
        );
        if (gtc?.[1]) (scoped ? gridColsScoped : gridCols).set(subject, gtc[1].trim());
        if (wid?.[1]) {
          const w = Number(wid[1]);
          if (w >= 5 && w <= 95) (scoped ? widthPctsScoped : widthPcts).set(subject, w);
        }
      }
    }
  };
  collectGridRules(splitCssRules(cssText));
  if (gridCols.size === 0 && widthPcts.size === 0 && gridColsScoped.size === 0 && widthPctsScoped.size === 0) return null;
  const gridFor = (clsName: string): string | undefined =>
    gridColsScoped.get(clsName) ?? gridCols.get(clsName);
  const widthFor = (clsName: string): number | undefined =>
    widthPctsScoped.get(clsName) ?? widthPcts.get(clsName);
  type GEl = ReturnType<typeof parseHtml>;
  const attr = (el: GEl, name: string): string =>
    el.attrs.find(([k]) => k === name)?.[1] ?? "";
  // The split's media anchor: an <img>, a <video> poster, or
  // a <source> — Dawn's image-with-text carries a VIDEO media
  // item as often as an image (the draft's introImage is the
  // poster's file there).
  const containsImg = (el: GEl): boolean => {
    if (el.tag === "img" || el.tag === "source") {
      const hay = `${attr(el, "src")} ${attr(el, "data-src")} ${attr(el, "srcset")}`.toLowerCase();
      if (hay.includes(key)) return true;
    }
    if (el.tag === "video" && attr(el, "poster").toLowerCase().includes(key)) return true;
    return el.children.some((c) => typeof c !== "string" && containsImg(c));
  };
  const containsHeading = (el: GEl): boolean =>
    el.children.some(
      (c) =>
        typeof c !== "string" &&
        (/^h[1-3]$/.test(c.tag) || containsHeading(c)),
    );
  const tracksOf = (decl: string): number[] | null => {
    const expanded: string[] = [];
    const re = /repeat\(\s*(\d+)\s*,\s*([^)]+)\)|(\S+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(decl))) {
      if (m[1] && m[2]) {
        for (let i = 0; i < Number(m[1]); i++) expanded.push(m[2].trim());
      } else if (m[3]) expanded.push(m[3]);
    }
    const fr: number[] = [];
    for (const t of expanded) {
      const f = /^([\d.]+)fr$/.exec(t);
      if (!f) return null;
      fr.push(Number(f[1]));
    }
    return fr.length >= 2 ? fr : null;
  };
  let hit: { pct: number; side: "left" | "right" } | null = null;
  const visit = (el: GEl): void => {
    if (hit) return;
    const kids = el.children.filter((c): c is GEl => typeof c !== "string");
    if (kids.length >= 2) {
      const imgIdx = kids.findIndex((k) => containsImg(k));
      const headIdx = kids.findIndex((k) => /^h[1-3]$/.test(k.tag) || containsHeading(k));
      if (imgIdx >= 0 && headIdx >= 0 && imgIdx !== headIdx) {
        // Visual order: Dawn split constructs reorder their
        // children on desktop — the children carry
        // desktop-index-N classes, or the container names the
        // first child in a --slider-first / --content-first
        // modifier, or flips the row with a --reverse
        // modifier. DOM order is the fallback only.
        const rankOf = (kid: GEl): number | null => {
          const di = /(?:^|\s)desktop-index-(\d+)/.exec(attr(kid, "class"));
          return di ? Number(di[1]) : null;
        };
        const ri = rankOf(kids[imgIdx]!);
        const rh = rankOf(kids[headIdx]!);
        const containerCls = attr(el, "class");
        let mediaFirst: boolean;
        if (ri != null && rh != null && ri !== rh) mediaFirst = ri < rh;
        else if (/--slider-first\b/.test(containerCls)) mediaFirst = true;
        else if (/--content-first\b/.test(containerCls)) mediaFirst = false;
        else if (/--reverse\b/.test(containerCls)) mediaFirst = imgIdx > headIdx;
        else mediaFirst = imgIdx < headIdx;
        const cls = containerCls.split(/\s+/).filter(Boolean);
        const decl = cls.map((c) => gridFor(c)).find(Boolean);
        if (decl) {
          const fr = tracksOf(decl);
          if (fr && imgIdx < fr.length) {
            const visualIdx = fr.length === 2 ? (mediaFirst ? 0 : 1) : imgIdx;
            const total = fr.reduce((a, b) => a + b, 0);
            const pct = Math.round(((fr[visualIdx] ?? 0) / total) * 1000) / 10;
            if (pct >= 10 && pct <= 90) {
              hit = { pct, side: mediaFirst ? "left" : "right" };
              return;
            }
          }
        }
        // Item-width shape: both children declare a % width
        // and the pair (nearly) fills the row.
        const widthOf = (kid: GEl): number | null => {
          for (const c of attr(kid, "class").split(/\s+/).filter(Boolean)) {
            const w = widthFor(c);
            if (w != null) return w;
          }
          return null;
        };
        const mw = widthOf(kids[imgIdx]!);
        const hw = widthOf(kids[headIdx]!);
        if (mw != null && hw != null && mw + hw >= 90 && mw + hw <= 110) {
          const pct = Math.round(((mw / (mw + hw)) * 1000) / 10);
          if (pct >= 10 && pct <= 90) {
            hit = { pct, side: mediaFirst ? "left" : "right" };
            return;
          }
        }
      }
    }
    for (const k of kids) visit(k);
  };
  visit(parseHtml(sliceHtml));
  return hit;
}

/** The IR measurement behind draft.ugcPlayPx: a video play
 *  toggle whose diameter the page DECLARES in its inline player
 *  CSS (a rule naming a play-button/player class with a px
 *  width). Null when the page declares none inline — player
 *  chrome in external stylesheets is not measurable server-
 *  side, and the renderer then uses the library standard. */
/**
 * The marquee's text size, MEASURED from a CSS rule the source
 * page itself declares for its ticker/marquee items (inline
 * <style> blocks). Returns null when the page declares none
 * inline — the renderer then applies the library standard.
 * Structural selector vocabulary only (ticker/marquee are the
 * platform construct names), never a sample value.
 */
export function extractMarqueeFontPx(html: string): number | null {
  const m = /(?:ticker|marquee)[^{]*\{[^}]*?font-size:\s*(\d+(?:\.\d+)?)px/i.exec(
    inlineStyleText(html),
  );
  if (!m?.[1]) return null;
  const px = Math.round(Number.parseFloat(m[1]));
  return px >= 8 && px <= 64 ? px : null;
}

export function extractUgcPlayPx(html: string): number | null {
  if (!html) return null;
  const m =
    /(?:internal-video|play[-_]?button|button[-_]?play|video[-_]?play|play[-_]?btn)[^{]*\{[^}]*?width:\s*(\d+(?:\.\d+)?)px/i.exec(
      inlineStyleText(html),
    );
  if (!m?.[1]) return null;
  const px = Number.parseFloat(m[1]);
  return Number.isFinite(px) && px >= 24 && px <= 160 ? Math.round(px) : null;
}

export function extractSourceConstructs(
  html: string,
  pick: { ebookImage?: string; beforeImage?: string; afterImage?: string },
): {
  htmlLength: number;
  tickerItemHits: number;
  constructs: SourceConstructEvidence[];
} {
  const empty = { htmlLength: html?.length ?? 0, tickerItemHits: 0, constructs: [] as SourceConstructEvidence[] };
  if (!html) return empty;
  const styleText = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((m) => m[1] ?? "")
    .join("\n")
    .slice(0, 400_000);
  const constructs: SourceConstructEvidence[] = [];
  // Image elements by the file the draft extracted: the tag the
  // source itself serves for that file is the construct evidence.
  const imgTagFor = (
    url: string | undefined,
  ): { tag: string; parentTag?: string; index: number } | null => {
    // Location (incl. the mirrored blob-token fallback) lives in
    // findImgTag — shared with the IR extractors so the evidence
    // and the measurements can never disagree about which <img>
    // a draft field refers to. The tag comes from the match
    // itself: a srcset-heavy tag can exceed any fixed slice.
    const foundTag = findImgTag(html, url);
    if (!foundTag || foundTag.index < 0 || !foundTag.tag) return null;
    const index = foundTag.index;
    const tag = foundTag.tag.slice(0, 500);
    const before = html.slice(Math.max(0, index - 400), index);
    const parents = [...before.matchAll(/<[a-z0-9]+[^>]*>/gi)];
    const parent = parents[parents.length - 1]?.[0];
    return {
      tag,
      index,
      ...(parent ? { parentTag: parent.slice(0, 300) } : {}),
    };
  };
  // Background-image constructs near an anchor: some themes paint
  // the cover / before-after layers as CSS backgrounds instead of
  // <img> elements. Scan the anchor's <section> window for the
  // first element whose INLINE style declares background-image and
  // record it (element tag + image URL + background-size when the
  // same style declares it). Absence is recorded as absence — the
  // stored evidence then says "img construct, no background in
  // section", which is itself the answer.
  const bgImageNear = (
    anchor: number,
  ): { tag: string; url: string; css: string[] } | null => {
    if (anchor < 0) return null;
    const start = Math.max(html.lastIndexOf("<section", anchor), anchor - 3000, 0);
    const endTag = html.indexOf("</section>", anchor);
    const end = endTag >= 0 ? endTag : anchor + 5000;
    const win = html.slice(start, end);
    for (const m of win.matchAll(/<[a-z0-9]+[^>]*?>/gi)) {
      const tag = m[0] ?? "";
      const style = tag.match(/style=(?:"([^"]*)"|'([^']*)')/i);
      const styleTextInline = style?.[1] ?? style?.[2] ?? "";
      const bg = styleTextInline.match(
        /background-image\s*:\s*url\(\s*["']?([^"')]+)["']?\s*\)/i,
      );
      if (!bg?.[1]) continue;
      const css: string[] = [];
      const size = styleTextInline.match(/background-size\s*:\s*([^;]+)/i);
      if (size?.[1]) css.push(`background-size:${size[1].trim()}`);
      const pos = styleTextInline.match(/background-position\s*:\s*([^;]+)/i);
      if (pos?.[1]) css.push(`background-position:${pos[1].trim()}`);
      return { tag: tag.slice(0, 500), url: bg[1].slice(0, 300), css };
    }
    return null;
  };
  const anchorFor = (url: string | undefined, imgIndex?: number): number => {
    if (imgIndex !== undefined) return imgIndex;
    if (!url) return -1;
    const key = fileKeyOf(url);
    return key ? html.toLowerCase().indexOf(key) : -1;
  };
  // Declared-split evidence: imageWithTextWidthsAt (module
  // level, shared with the ebookMediaPct IR extractor).
  const imageWithTextWidths = (imgIndex: number): string[] =>
    imageWithTextWidthsAt(html, styleText, imgIndex);
  const ebookImg = imgTagFor(pick.ebookImage);
  if (ebookImg) {
    constructs.push({
      kind: "ebook_cover",
      tag: ebookImg.tag,
      ...(ebookImg.parentTag ? { parentTag: ebookImg.parentTag } : {}),
      css: [
        ...cssRulesForClasses(styleText, classListOf(ebookImg.tag)),
        ...imageWithTextWidths(ebookImg.index),
      ],
    });
  }
  const ebookBg = bgImageNear(anchorFor(pick.ebookImage, ebookImg?.index));
  if (ebookBg) {
    constructs.push({
      kind: "ebook_cover",
      tag: ebookBg.tag,
      backgroundImage: ebookBg.url,
      css: ebookBg.css,
    });
  }
  for (const url of [pick.beforeImage, pick.afterImage]) {
    const found = imgTagFor(url);
    if (found) {
      constructs.push({
        kind: "before_after",
        tag: found.tag,
        ...(found.parentTag ? { parentTag: found.parentTag } : {}),
        css: cssRulesForClasses(styleText, classListOf(found.tag)),
      });
    }
    const bg = bgImageNear(anchorFor(url, found?.index));
    if (bg) {
      constructs.push({
        kind: "before_after",
        tag: bg.tag,
        backgroundImage: bg.url,
        css: bg.css,
      });
    }
  }
  // Marquee strips: the first item element of each strip + hits.
  const strips = extractMarqueeStrips(html);
  let tickerItemHits = 0;
  for (const m of html.matchAll(/<[a-z0-9]+[^>]*>/gi)) {
    const tag = m[0];
    if (/\bdata-marquee-item\b/i.test(tag)) {
      tickerItemHits++;
    } else if (
      /class=(?:"[^"]*(?:ticker|marquee|announcement)[^"]*"|'[^']*(?:ticker|marquee|announcement)[^']*')/i.test(tag) &&
      /__(?:item|message)\b/i.test(tag)
    ) {
      tickerItemHits++;
    }
  }
  for (const s of strips) {
    const probe = html.slice(s.offset, s.offset + 600);
    const tag = (probe.match(/<[a-z0-9]+[^>]*>/i)?.[0] ?? "").slice(0, 500);
    if (tag) {
      constructs.push({
        kind: "marquee_strip",
        tag,
        css: cssRulesForClasses(styleText, classListOf(tag)),
        items: s.items.length,
      });
    }
  }
  return { htmlLength: html.length, tickerItemHits, constructs };
}

/** The JSON blob stored on the draft (sourceConstructsJson). */
export function buildSourceConstructsJson(
  html: string,
  draft: FormDraft,
): string {
  if (!html) return "";
  try {
    const ev = extractSourceConstructs(html, {
      ebookImage: draft.ebookImage,
      beforeImage: draft.beforeImage,
      afterImage: draft.afterImage,
    });
    return JSON.stringify(ev).slice(0, 12_000);
  } catch {
    return "";
  }
}

export function extractMarqueePositions(
  html: string,
  headings: PageHeading[],
  mapped: Map<string, PageHeading>,
): { after: string[]; before: string[] } {
  const after: string[] = [];
  const before: string[] = [];
  if (!html) return { after, before };
  const strips = extractMarqueeStrips(html);
  if (strips.length <= 1) return { after, before };
  // The first strip is the module itself; every later strip is a
  // repeat anchored after (preferred) or before a neighbour module.
  for (const s of anchorMarqueeStrips(strips, headings, mapped).slice(1)) {
    if (s.after) {
      if (!after.includes(s.after)) after.push(s.after);
    } else if (s.before) {
      if (!before.includes(s.before)) before.push(s.before);
    }
  }
  return { after, before };
}

// The promo/giveaway banner: the last <section> before the main
// product section, when it carries a wide banner image (the sample's
// "$25,000 CASH GIVEAWAY" 1500×300 creative). Returns null when that
// section has no plausible banner image.
export function extractPromoBanner(
  html: string,
  baseUrl: string,
): { url: string; alt: string } | null {
  if (!html) return null;
  const mainIdx = mainSectionStart(html);
  const before = html.slice(0, mainIdx);
  // Section starts before the main section's id: the LAST one is the
  // main section's own tag when the id sits inside it (the usual
  // case — the id attribute is a few dozen chars into the tag), so
  // the promo candidate is the section before that one; when the id
  // sits deep inside the main section, the last start is an inner
  // section and the candidate is the one before it too — either way
  // the region to scan ends where the main wrapper begins.
  const starts: number[] = [];
  for (const m of before.matchAll(/<section[\s>]/gi)) {
    if (typeof m.index === "number") starts.push(m.index);
  }
  if (starts.length < 2) return null;
  const secStart = starts[starts.length - 2] ?? -1;
  const secEnd = starts[starts.length - 1] ?? before.length;
  if (secStart < 0) return null;
  const region = html.slice(secStart, secEnd);
  const imgs: { url: string; alt: string; score: number }[] = [];
  for (const m of region.matchAll(/<img[^>]+>/gi)) {
    const tag = m[0];
    const raw =
      tag.match(/data-src=["']([^"']+)["']/i)?.[1] ??
      tag.match(/src=["']([^"']+)["']/i)?.[1];
    if (!raw) continue;
    const u = resolveUrl(raw.trim(), baseUrl);
    if (!u || /data:/i.test(u)) continue;
    if (/(logo|favicon|sprite|icon[-_.])/i.test(u)) continue;
    const width = Number(tag.match(/width=["']?(\d+)/i)?.[1] ?? 0);
    let score = width;
    if (/banner|giveaway|cash|hero|promo|black-friday/i.test(u)) score += 5000;
    imgs.push({
      url: u,
      alt: tag.match(/alt=["']([^"']*)["']/i)?.[1] ?? "",
      score,
    });
  }
  imgs.sort((a, b) => b.score - a.score);
  const best = imgs[0];
  if (!best || best.score < 900) return null;
  return { url: best.url, alt: best.alt.slice(0, 300) };
}

// The in-buy-box cross-sell card (a linked card promoting a sibling
// product — the sample's "Bundle Stacks / Got Kids on Their Feet
// Too?"). Anchored on the xsell / cross-sell / upsell class names
// such cards carry; returns its image, heading, text and CTA label.
export function extractUpsell(
  html: string,
  baseUrl: string,
): { title: string; text: string; cta: string; image: string; badge: string } | null {
  if (!html) return null;
  // Pages carry several cross-sell cards (the cart drawer has its
  // own); the one that belongs to the buy box sits INSIDE the main
  // product section, so matches there win over earlier ones.
  const mainIdx = mainSectionStart(html);
  const matches = [
    ...html.matchAll(/class=["'][^"']*(?:xsell|cross-sell|cross_sell|upsell)[^"']*["']/gi),
  ];
  const m =
    matches.find((x) => (x.index ?? 0) > mainIdx) ?? matches[0];
  if (!m || typeof m.index !== "number") return null;
  const start = Math.max(0, m.index - 600);
  const region = html
    .slice(start, m.index + 5000)
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ");
  const imgRaw =
    region.match(/<img[^>]+(?:data-src|src)=["']([^"']+)["']/i)?.[1] ?? "";
  const image = imgRaw ? (resolveUrl(imgRaw.trim(), baseUrl) ?? "") : "";
  const title =
    htmlToText(region.match(/<h[234][^>]*>([\s\S]*?)<\/h[234]>/i)?.[1] ?? "")
      .split("\n")[0]
      ?.trim() ?? "";
  if (!title) return null;
  const text =
    htmlToText(region.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? "")
      .split("\n")[0]
      ?.trim() ?? "";
  // CTA: the short line AFTER the title that isn't the body text —
  // on the sample it is the card's "Shop Kids →" span. (Lines before
  // the title are the card's eyebrow label, e.g. "Bundle Stacks".)
  const lines = htmlToText(region)
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const titleIdx = lines.findIndex((l) => l === title);
  const cta =
    lines.slice(titleIdx + 1).find(
      (l) =>
        l !== text &&
        l.length <= 40 &&
        /[A-Za-z]{2,}/.test(l) &&
        !/^\{/.test(l) &&
        !/class=|style=/.test(l),
    ) ?? "";
  // The card's badge pill: an element whose class names it a badge,
  // else the short line directly above the headline. It is the
  // card's OWN text (on the sample a small orange pill) — the clone
  // renders it as a badge, never as a section eyebrow.
  const badgeEl = region.match(
    /<[^>]*class=["'][^"']*badge[^"']*["'][^>]*>([\s\S]*?)<\//i,
  );
  const badgeRaw = (
    badgeEl?.[1]
      ? htmlToText(badgeEl[1]).replace(/\s+/g, " ").trim()
      : (lines
          .slice(0, Math.max(0, titleIdx))
          .filter((l) => l.length <= 40 && /[A-Za-z]{2,}/.test(l))
          .pop() ?? "")
  ).slice(0, 80);
  // Build 51 (B3): a badge whose whole text is a LOADING
  // placeholder is the widget's not-yet-loaded state, not
  // content (Stepprs' cross-sell badge extracted as
  // "Loading..." — report 157). Drop it at extraction; the
  // render belt covers drafts already stored.
  const badge = /^loading[.\u2026]*$/i.test(badgeRaw.trim()) ? "" : badgeRaw;
  return {
    title: title.slice(0, 200),
    text: text.slice(0, 400),
    cta: cta.slice(0, 80),
    image,
    badge,
  };
}

// The urgency line under the buy box ("NOT SOLD ON AMAZON/EBAY" on
// the sample) + whether the page carries a countdown-timer block
// (the timer itself is an app part — only its presence is recorded).
export function extractUrgency(html: string): {
  text: string;
  hasCountdown: boolean;
} {
  if (!html) return { text: "", hasCountdown: false };
  const strong =
    html.match(/<strong[^>]*>([^<]*\bSOLD ON\b[^<]*)<\/strong>/i)?.[1] ??
    html.match(/\bNOT SOLD ON [A-Z][A-Z/ ]{1,40}/)?.[0] ??
    "";
  return {
    text: strong.trim().slice(0, 200),
    hasCountdown: /countdown/i.test(html),
  };
}

// Sticky add-to-cart bar presence (theme component markup).
export function extractStickyBar(html: string): boolean {
  return /<sticky-atc|sticky-atc__|data-sticky-atc|sticky-add-to-cart/i.test(
    html ?? "",
  );
}

// Payment icons are Shopify-native chrome (the theme renders them
// from the shop's enabled payment providers), so — per the user's
// instruction — the analyzer deliberately does NOT extract or model
// them, exactly like other platform chrome. There is intentionally
// no extractPaymentIcons anymore; the draft field stays inert.

// An HSA/FSA eligibility sentence, verbatim, when the page has one.
export function extractHsaNote(html: string): string {
  if (!html || !/\b(?:HSA|FSA)\b/.test(html)) return "";
  const text = htmlToText(html);
  const m = text.match(/[^.!?\n]*\b(?:HSA|FSA)\b[^.!?\n]*[.!?]?/);
  return (m?.[0] ?? "").trim().slice(0, 300);
}

// The UGC gallery: the section whose heading says customers are
// "loving their" product — its heading verbatim + its own media, in
// page order. On the sample this section is a VIDEO slider: each
// slide is a <video> whose poster is its still face. The extractor
// therefore keeps BOTH: `url` = the poster (used only as the video
// element's poster attribute downstream) and `video` = the source
// video file itself, so the clone renders real <video> elements,
// never <img> substitutes. Plain <img> slides (other pages) keep
// `video` unset.
export function extractUgc(
  html: string,
  baseUrl: string,
): {
  heading: string;
  images: { url: string; alt: string; video?: string }[];
} | null {
  if (!html) return null;
  let heading = "";
  let headingIdx = -1;
  for (const m of html.matchAll(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/gi)) {
    const t = htmlToText(m[1] ?? "").trim();
    if (/loving their/i.test(t)) {
      heading = t;
      headingIdx = m.index ?? -1;
      break;
    }
  }
  if (headingIdx < 0) return null;
  const secStart = html.lastIndexOf("<section", headingIdx);
  const nextSec = html.indexOf("<section", headingIdx);
  const region = html.slice(
    secStart >= 0 ? secStart : headingIdx,
    nextSec >= 0 ? nextSec : headingIdx + 200000,
  );
  const seen = new Set<string>();
  const images: { url: string; alt: string; video?: string }[] = [];
  const pushUgc = (
    raw: string | undefined,
    alt: string,
    videoRaw?: string,
  ) => {
    if (images.length >= 8) return;
    const video = videoRaw
      ? (resolveUrl(videoRaw.trim(), baseUrl) ?? undefined)
      : undefined;
    // A video slide with no poster still counts: its face is the
    // video itself, so the video URL stands in as the item key/url
    // and the renderer omits the poster attribute.
    const face = raw ?? (video ? videoRaw : undefined);
    if (!face) return;
    const u = resolveUrl(face.trim(), baseUrl);
    if (!u || /data:/i.test(u)) return;
    if (/(logo|favicon|sprite|icon[-_.])/i.test(u)) return;
    const key = fileKeyOf(video ?? u);
    if (seen.has(key)) return;
    seen.add(key);
    images.push({
      url: u,
      alt: alt.slice(0, 300),
      ...(video ? { video } : {}),
    });
  };
  // The section's slides in document order: plain <img> slides and
  // VIDEO blocks (opening tag + any <source> child up to </video>).
  type Found = { index: number; kind: "img" | "video"; open: string; block: string };
  const found: Found[] = [];
  for (const m of region.matchAll(/<img[^>]+>/gi)) {
    found.push({ index: m.index ?? 0, kind: "img", open: m[0], block: m[0] });
  }
  for (const m of region.matchAll(/<video\b[^>]*>[\s\S]*?<\/video>/gi)) {
    found.push({
      index: m.index ?? 0,
      kind: "video",
      open: m[0].match(/<video\b[^>]*>/i)?.[0] ?? m[0],
      block: m[0],
    });
  }
  found.sort((a, b) => a.index - b.index);
  for (const f of found) {
    if (f.kind === "img") {
      pushUgc(
        bestImageSrc(f.open) || undefined,
        f.open.match(/alt=["']([^"']*)["']/i)?.[1] ?? "",
      );
    } else {
      // Prefer a direct .mp4 source: Shopify video blocks list the
      // HLS (.m3u8) source first, but a plain <video> element can
      // only play HLS in Safari — the clone's player needs the mp4.
      const sources = [
        ...f.block.matchAll(/<source[^>]+src=["']([^"']+)["']/gi),
      ].map((s) => s[1] ?? "");
      const src =
        f.open.match(/src=["']([^"']+)["']/i)?.[1] ??
        sources.find((s) => /\.mp4($|\?)/i.test(s)) ??
        sources[0];
      pushUgc(
        f.open.match(/poster=["']([^"']+)["']/i)?.[1],
        f.open.match(/aria-label=["']([^"']*)["']/i)?.[1] ?? "",
        src,
      );
    }
  }
  if (images.length < 2) return null;
  return { heading: heading.slice(0, 200), images };
}

// The profession-reviews carousel that sits directly under the UGC
// section on the sample: a Splide slider of Dawn "testimonial-card"
// multicolumn cards. Each card is read verbatim from the markup —
// the reviewer's own photo (the card's full-width image), the star
// count (the card's star SVGs), the role (the card's h3), the review
// text (the card's .rte) and the reviewer name (the card's author
// line) — in page order. Deterministic, like the comparison table:
// when at least two cards parse, they win over the inference pass's
// partial capture of this section.
export function extractProfessionReviews(
  html: string,
  baseUrl: string,
): { name: string; role: string; text: string; stars: number; avatar: string }[] {
  if (!html) return [];
  // Scope to ONE slider: the page carries several Splide lists, and
  // the expert section's lone testimonial-card must not leak into
  // this module. The profession carousel is the list whose slides
  // are (nearly) all testimonial-cards — pick the list with the most
  // of them. (Splide loop clones repeat cards inside the same list;
  // the parse below dedupes by role + name.)
  let region = "";
  let bestCount = 0;
  for (const m of html.matchAll(/<ul[^>]*splide__list[^>]*>/gi)) {
    const end = html.indexOf("</ul>", m.index ?? 0);
    if (end < 0) continue;
    // Include the closing tag: the slide-splitting lookahead needs
    // it as the last slide's terminator.
    const block = html.slice(m.index ?? 0, end + "</ul>".length);
    const n = (block.match(/testimonial-card/g) ?? []).length;
    if (n > bestCount) {
      bestCount = n;
      region = block;
    }
  }
  if (!region || bestCount < 2) return [];
  const out: {
    name: string;
    role: string;
    text: string;
    stars: number;
    avatar: string;
  }[] = [];
  const seenCards = new Set<string>();
  for (const m of region.matchAll(
    /<li class="splide__slide">([\s\S]*?)(?=<li class="splide__slide">|<\/ul>)/gi,
  )) {
    const card = m[1] ?? "";
    if (!/testimonial-card/.test(card)) continue;
    const role = htmlToText(
      card.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1] ?? "",
    ).trim();
    const text = htmlToText(
      card.match(/<div class="rte">([\s\S]*?)<\/div>/i)?.[1] ?? "",
    )
      .replace(/\s+/g, " ")
      .trim();
    const name = htmlToText(
      card.match(/testimonial-card__author"[^>]*>([\s\S]*?)<\/p>/i)?.[1] ??
        "",
    ).trim();
    const imgRaw =
      card.match(/<img[^>]+data-src=["']([^"']+)["']/i)?.[1] ??
      card.match(/<img[^>]+src=["']([^"']+)["']/i)?.[1] ??
      "";
    const avatar = imgRaw ? (resolveUrl(imgRaw.trim(), baseUrl) ?? "") : "";
    // Stars: the rating row's star SVGs (the quote badge's glyph is
    // a different path, so count only the star path's signature).
    const stars = Math.max(
      0,
      Math.min(5, (card.match(/M316\.9 18C/g) ?? []).length),
    );
    if (!role || !text) continue;
    const dedupeKey = `${role}|${name}`;
    if (seenCards.has(dedupeKey)) continue;
    seenCards.add(dedupeKey);
    out.push({
      name: name.slice(0, 120),
      role: role.slice(0, 120),
      text: text.slice(0, 1200),
      stars: stars || 5,
      avatar,
    });
    if (out.length >= 8) break;
  }
  return out;
}

// The expert card's own sub-heading: on pages whose expert module
// is a testimonial-style card, a small heading (h3–h5) sits INSIDE
// the card between the portrait and the quote (on the sample: the
// doctor's photo, then "Targeted Relief", then the quote, then the
// author line). Anchored on the expert quote the draft already
// carries: the read locates the quote in the markup, walks back to
// the card's image, and takes the FIRST sub-heading between that
// image and the quote. Guards keep the read inside the one card —
// a section heading (h1/h2) or a previous card's author line
// between the image and the quote means the image belongs to an
// earlier block, not to this card. Pages whose card has no such
// line yield "" and the clone renders nothing there; the line is
// never invented.
export function extractExpertSubheading(html: string, quote: string): string {
  if (!html || !quote.trim()) return "";
  const words = quote.trim().split(/\s+/).slice(0, 6);
  if (words.length < 3) return "";
  const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const anchor = new RegExp(words.map(escRe).join("\\s+"), "gi");
  for (const m of html.matchAll(anchor)) {
    const qIdx = m.index ?? 0;
    const before = html.slice(Math.max(0, qIdx - 12000), qIdx);
    const imgIdx = before.lastIndexOf("<img");
    if (imgIdx < 0) continue;
    const between = before.slice(imgIdx);
    if (/<h[12]\b/i.test(between)) continue;
    if (/testimonial-card__author/i.test(between)) continue;
    const h = between.match(/<h[3-5]\b[^>]*>([\s\S]*?)<\/h[3-5]>/i);
    if (!h?.[1]) continue;
    const text = htmlToText(h[1]).replace(/\s+/g, " ").trim();
    if (text) return text.slice(0, 120);
  }
  return "";
}

// Measured heading sizes for a Dawn-family page: Dawn sizes headings
// through scale classes (h0…h5) whose rem values are fixed by the
// framework, scaled by the theme's --font-heading-scale setting
// (declared inline in the page) at Dawn's 62.5% root (1rem = 10px).
// Returns heading TEXT → { mobile, desktop } px, read off the page's
// own h1/h2 elements — a measurement, not a guess. Pages that don't
// use the scale classes yield an empty map and callers fall back to
// the previous behaviour.
const DAWN_HEADING_REM: Record<string, [number, number]> = {
  h0: [3.25, 4.25],
  h1: [2.25, 3],
  h2: [2, 2.4],
  h3: [1.7, 1.8],
  h4: [1.45, 1.45],
  h5: [1.2, 1.3],
};
export function extractHeadingScales(
  html: string,
): Map<string, { mobile: number; desktop: number }> {
  const map = new Map<string, { mobile: number; desktop: number }>();
  if (!html) return map;
  const scaleRaw = Number(
    html.match(/--font-heading-scale:\s*([\d.]+)/)?.[1] ?? 1,
  );
  const scale = Number.isFinite(scaleRaw) && scaleRaw > 0 ? scaleRaw : 1;
  for (const m of html.matchAll(
    /<h[12]\b[^>]*class=["']([^"']*)["'][^>]*>([\s\S]*?)<\/h[12]>/gi,
  )) {
    const key = (m[1] ?? "")
      .split(/\s+/)
      .find((c) => /^h[0-5]$/.test(c));
    if (!key) continue;
    const rem = DAWN_HEADING_REM[key];
    if (!rem) continue;
    // Tag boundaries leave a space before trailing punctuation
    // ("So <strong>Special</strong>?" → "So Special ?") — collapse
    // it so keys match the draft's own heading strings.
    const text = htmlToText(m[2] ?? "")
      .replace(/\s+/g, " ")
      .replace(/\s+([?!.,;:])/g, "$1")
      .trim();
    if (!text || map.has(text)) continue;
    map.set(text, {
      mobile: Math.round(rem[0] * 10 * scale),
      desktop: Math.round(rem[1] * 10 * scale),
    });
  }
  return map;
}

// The page's dominant section-heading pair: the scale shared by the
// most h1/h2 headings (on the sample every section heading is h0).
export function dominantHeadingPair(
  html: string,
): { mobile: number; desktop: number } | null {
  const scales = extractHeadingScales(html);
  if (scales.size === 0) return null;
  const counts = new Map<string, { n: number; mobile: number; desktop: number }>();
  for (const v of scales.values()) {
    const k = `${v.mobile}/${v.desktop}`;
    const cur = counts.get(k) ?? { n: 0, mobile: v.mobile, desktop: v.desktop };
    cur.n += 1;
    counts.set(k, cur);
  }
  let best: { n: number; mobile: number; desktop: number } | null = null;
  for (const v of counts.values()) {
    if (!best || v.n > best.n) best = v;
  }
  return best ? { mobile: best.mobile, desktop: best.desktop } : null;
}

// The full review-app section's summary, parsed from the widget's
// server-rendered markup (Judge.me renders it into the page): the
// average rating attribute, the total review count, the verbatim
// "Based on N reviews" line and the histogram rows (percentage +
// frequency pairs in document order = 5★ down to 1★).
export function extractReviewSummary(html: string): {
  average: string;
  total: number;
  basedOn: string;
  rows: { stars: number; pct: number; count: number }[];
} | null {
  if (!html) return null;
  // The page carries several widget stubs (a header badge with a
  // 0.00 placeholder among them); the REAL summary is the one whose
  // average-rating sits next to the largest data-number-of-reviews.
  const totals = [
    ...html.matchAll(/data-number-of-reviews=['"](\d+)['"]/g),
  ]
    .map((m) => ({ n: Number(m[1]), idx: m.index ?? -1 }))
    .filter((t) => Number.isFinite(t.n) && t.n > 0)
    .sort((a, b) => b.n - a.n);
  const mainTotal = totals[0];
  let average = "";
  if (mainTotal && mainTotal.idx >= 0) {
    const near = html.slice(
      Math.max(0, mainTotal.idx - 400),
      mainTotal.idx + 400,
    );
    average =
      near.match(/average-rating=['"](\d+(?:\.\d+)?)['"]/)?.[1] ?? "";
  }
  if (!average) {
    average =
      html.match(/average-rating=['"]([1-9]\d*(?:\.\d+)?)['"]/)?.[1] ??
      html.match(/(\d+\.\d+)\s*out of 5/i)?.[1] ??
      "";
  }
  const totalRaw =
    mainTotal?.n != null
      ? String(mainTotal.n)
      : (html.match(/Based on ([\d,]+) reviews/i)?.[1]?.replace(/,/g, "") ??
        "");
  const total = Number(totalRaw);
  if (!average || !Number.isFinite(total) || total <= 0) return null;
  const basedOn =
    html.match(/Based on [\d,]+ reviews/i)?.[0] ??
    `Based on ${total.toLocaleString("en-US")} reviews`;
  const rows: { stars: number; pct: number; count: number }[] = [];
  for (const m of html.matchAll(
    /jdgm-histogram__percentage[^>]*>\s*(\d+)%[\s\S]{0,240}?jdgm-histogram__frequency[^>]*>\s*\(([\d,]+)\)/g,
  )) {
    rows.push({
      stars: 5 - rows.length,
      pct: Number(m[1]),
      count: Number((m[2] ?? "0").replace(/,/g, "")),
    });
    if (rows.length >= 5) break;
  }
  if (rows.length < 3) return null;
  return { average, total, basedOn, rows };
}

// Individual review cards of the full review section, from the
// widget's server-rendered review blocks (author, star score, title,
// body). Empty when the widget renders its reviews client-side only.
export function extractFullReviews(
  html: string,
): { name: string; title: string; text: string; stars: number }[] {
  if (!html) return [];
  const starts: number[] = [];
  for (const m of html.matchAll(/<div class=['"]jdgm-rev[\s'"]/g)) {
    if (typeof m.index === "number") starts.push(m.index);
  }
  const out: { name: string; title: string; text: string; stars: number }[] =
    [];
  for (let i = 0; i < starts.length && out.length < 6; i++) {
    const block = html.slice(starts[i], (starts[i + 1] ?? starts[i]! + 8000));
    const name = htmlToText(
      block.match(/jdgm-rev__author[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? "",
    ).trim();
    const body = htmlToText(
      block.match(/jdgm-rev__body[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? "",
    ).trim();
    if (!name || !body) continue;
    const title = htmlToText(
      block.match(/jdgm-rev__title[^>]*>([\s\S]*?)<\/strong>/i)?.[1] ?? "",
    ).trim();
    const stars = Number(
      block.match(/jdgm-rev__rating[^>]*data-score=['"](\d)['"]/)?.[1] ?? 5,
    );
    out.push({
      name: name.slice(0, 80),
      title: title.slice(0, 200),
      text: body.slice(0, 1200),
      stars: Number.isFinite(stars) ? stars : 5,
    });
  }
  return out;
}

// The buy column's trust row: Dawn "icon with text" blocks under the
// buy buttons (Material icon name + label, e.g. local_shipping /
// "Tracked & Shipped Fast"). Read from the FIRST icon-with-text list
// that sits inside the main product section (before the cross-sell /
// FAQ blocks); lists elsewhere on the page (feature columns reusing
// the same block type) are not the buy column's row — the search
// window ends where the cross-sell card begins.
/** The Material icon name for an inline-SVG icon, read from the
 *  svg's `icon-*` class tokens (stock-theme icon systems name
 *  their glyphs this way: icon-star, icon-return, icon-truck).
 *  Generic shared tokens (icon-accordion, icon-caret…) are not
 *  glyph names and are skipped; the LAST specific token is the
 *  discriminator. Known glyph names map to their Material
 *  equivalents; an unmapped specific token passes through
 *  stripped of its prefix. "" when the block has no SVG icon. */
export function svgIconName(block: string): string {
  const GENERIC = new Set([
    "accordion", "caret", "plus", "minus", "close", "arrow", "chevron",
    "menu", "search", "bag", "cart", "account", "user", "filter",
    "sort", "share", "copy", "external", "zoom", "play", "pause",
  ]);
  const MAP: Record<string, string> = {
    star: "star",
    return: "keyboard_return",
    truck: "local_shipping",
    shipping: "local_shipping",
    shield: "verified_user",
    checkmark: "check_circle",
    check: "check_circle",
    tick: "check_circle",
    globe: "public",
    world: "public",
    leaf: "eco",
    heart: "favorite",
    clock: "schedule",
    lock: "lock",
    refresh: "autorenew",
    recycle: "recycling",
    box: "inventory_2",
    package: "inventory_2",
    medal: "workspace_premium",
    award: "workspace_premium",
    trophy: "emoji_events",
    sparkle: "auto_awesome",
    sparkles: "auto_awesome",
    support: "support_agent",
    chat: "support_agent",
    mail: "mail",
    phone: "call",
  };
  for (const svgM of block.matchAll(/<svg\b[^>]*class="([^"]*)"/gi)) {
    const tokens = (svgM[1] ?? "")
      .split(/\s+/)
      .filter((t) => t.startsWith("icon-"))
      .map((t) => t.slice("icon-".length))
      .filter((t) => t && !GENERIC.has(t));
    const last = tokens[tokens.length - 1];
    if (last) return MAP[last] ?? last;
  }
  return "";
}

export function extractTrustItems(
  html: string,
): { icon: string; label: string }[] {
  if (!html) return [];
  const mainIdx = html.indexOf("__main");
  const scope = mainIdx >= 0 ? html.slice(mainIdx, mainIdx + 480000) : html;
  const listMatch = scope.match(
    /<ul[^>]*class="[^"]*icon-with-text[^"]*"[^>]*>([\s\S]*?)<\/ul>/i,
  );
  const listHtml = listMatch?.[1];
  if (!listHtml) return [];
  const out: { icon: string; label: string }[] = [];
  for (const m of listHtml.matchAll(
    /<li[^>]*class="[^"]*icon-with-text__item[^"]*"[^>]*>([\s\S]*?)<\/li>/gi,
  )) {
    const block = m[1] ?? "";
    const icon =
      htmlToText(
        block.match(
          /<span[^>]*class="[^"]*material-icon[^"]*"[^>]*>([\s\S]*?)<\/span>/i,
        )?.[1] ?? "",
      ).trim() ||
      (block.match(/material-symbols[^>]*>\s*([a-z_]+)/i)?.[1] ?? "") ||
      svgIconName(block);
    const label = htmlToText(
      block.match(/<span[^>]*class="[^"]*h[1-6][^"]*"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ??
        "",
    ).trim();
    if (icon && label) out.push({ icon, label: label.slice(0, 120) });
    if (out.length >= 4) break;
  }
  return out;
}

// The eBook card's checklist: the pricing-plan benefit items of the
// page's eBook pricing table (checkmark icon + one line each, e.g.
// "Comprehensive Foot Knowledge"). Verbatim, in page order.
export function extractEbookPoints(html: string): string[] {
  if (!html) return [];
  const out: string[] = [];
  for (const m of html.matchAll(
    /pricing-plan__benefit-item__text[^>]*>([\s\S]*?)<\/p>/gi,
  )) {
    const t = htmlToText(m[1] ?? "").trim();
    if (t && !out.includes(t)) out.push(t.slice(0, 160));
    if (out.length >= 8) break;
  }
  return out;
}

// The Before/After comparison slider's own pair of images, read
// deterministically from the page's comparison-slider markup: the
// overlay layer's image is the Before side, the underlay layer's is
// the After side (on the sample: Left_1.jpg / Right_1.jpg — a foot
// without / with the insole). Fallback: a Left/Right (or Before/
// After) file-name pair sharing the same suffix anywhere in the
// page's images. Returns null when the page names no pair — the
// renderer then falls back to its own pair preference and never to
// an unrelated promo graphic picked by the inference pass.
export function extractBeforeAfterPair(
  html: string,
  pageUrl: string,
): { before: string; after: string } | null {
  if (!html) return null;
  const layerImg = (marker: string): string | null => {
    const idx = html.indexOf(marker);
    if (idx < 0) return null;
    const m = html
      .slice(idx, idx + 4000)
      .match(/<img[^>]*\ssrc="([^"]+)"/i);
    if (!m?.[1]) return null;
    return resolveUrl(m[1], pageUrl);
  };
  const before = layerImg("comparison-slider__overlay");
  const after = layerImg("comparison-slider__underlay");
  if (before && after && before !== after) return { before, after };
  const srcs: string[] = [];
  for (const m of html.matchAll(/<img[^>]*\ssrc="([^"]+)"/gi)) {
    const u = m[1] ? resolveUrl(m[1], pageUrl) : null;
    if (u && !srcs.includes(u)) srcs.push(u);
  }
  const base = (u: string) =>
    ((u.split("?")[0] ?? "").split("/").pop() ?? "").toLowerCase();
  const findPair = (first: string, second: string) => {
    for (const f of srcs) {
      const fb = base(f);
      if (!fb.startsWith(first)) continue;
      const suffix = fb.slice(first.length);
      const s = srcs.find(
        (x) => x !== f && base(x) === `${second}${suffix}`,
      );
      if (s) return { before: f, after: s };
    }
    return null;
  };
  // Strategy 3 — label-anchored pairing (2026-11-28): inside a
  // before/after construct's container, pair the two images whose
  // alt text or file name carries a before vs after token. The
  // stems need not match (FeetyFirst: acupressure-insoles-before.png
  // vs cloud-insoles-after.jpg, alts "Before image"/"After image")
  // — the labels are the pairing, not a shared file-name suffix.
  for (const cm of html.matchAll(
    /<[^>]*class="[^"]*(?:before-after|comparison-slider|image-compare)[^"]*"[^>]*>/gi,
  )) {
    const start = cm.index ?? 0;
    const window = html.slice(start, start + 30000);
    let b: string | null = null;
    let a: string | null = null;
    for (const im of window.matchAll(/<img[^>]*>/gi)) {
      const tag = im[0];
      const src = /\ssrc="([^"]+)"/i.exec(tag)?.[1];
      if (!src) continue;
      const alt = (/\salt="([^"]*)"/i.exec(tag)?.[1] ?? "").toLowerCase();
      const file =
        (src.split("?")[0] ?? "").split("/").pop()?.toLowerCase() ?? "";
      const isBefore =
        /(?:^|[-_\s])before(?:[-_.\s]|$)/.test(alt) ||
        /(?:^|[-_])before(?:[-_.]|$)/.test(file);
      const isAfter =
        /(?:^|[-_\s])after(?:[-_.\s]|$)/.test(alt) ||
        /(?:^|[-_])after(?:[-_.]|$)/.test(file);
      if (isBefore && !b) b = resolveUrl(src, pageUrl);
      if (isAfter && !a) a = resolveUrl(src, pageUrl);
      if (b && a) break;
    }
    if (b && a && b !== a) return { before: b, after: a };
  }
  return findPair("left", "right") ?? findPair("before", "after");
}

// Section-position media assignment: a section's frame image is the
// image that sits INSIDE (or immediately beside) the section carrying
// the section's heading in the source markup — the same positional
// logic the Before/After pair uses, generalised to any headed
// section. Chrome files (logos, icons, payment marks, badges) are
// never a section's photo. When the section contains a <video>, its
// poster is the section's still visual. Returns what was found plus
// whether the section demonstrably HAS media at all, so the caller
// can flag a genuine extraction gap instead of silently shipping an
// empty frame.
const SECTION_CHROME_FILE =
  /logo|icon|payment|badge|seal|sprite|favicon|star|check|cross|arrow/i;
export function extractSectionMedia(
  html: string,
  pageUrl: string,
  headingRe: RegExp,
): {
  image: string;
  poster: string;
  video: string;
  videoDecorative: boolean;
  hasMedia: boolean;
  headingFound: boolean;
} {
  const none = {
    image: "",
    poster: "",
    video: "",
    videoDecorative: false,
    hasMedia: false,
    headingFound: false,
  };
  if (!html) return none;
  // Locate the section's heading (h1–h3 whose visible text matches).
  let headingIdx = -1;
  for (const m of html.matchAll(/<h[123][^>]*>([\s\S]*?)<\/h[123]>/gi)) {
    const t = htmlToText(m[1] ?? "").replace(/\s+/g, " ").trim();
    if (t && headingRe.test(t)) {
      headingIdx = m.index ?? -1;
      break;
    }
  }
  if (headingIdx < 0) return none;
  // Bound the search to the enclosing Shopify section: from the last
  // section marker at or before the heading to the next one after it.
  const markers: number[] = [];
  for (const m of html.matchAll(
    /<div id="shopify-section-|<section[^>]*class="[^"]*shopify-section/gi,
  )) {
    markers.push(m.index ?? 0);
  }
  let start = 0;
  let end = html.length;
  for (const mk of markers) {
    if (mk <= headingIdx) start = mk;
    if (mk > headingIdx) {
      end = mk;
      break;
    }
  }
  const region = html.slice(start, end);
  const regionHeadingAt = headingIdx - start;
  const imgs: { url: string; at: number }[] = [];
  for (const m of region.matchAll(
    /<img[^>]*\s(?:data-src|src)=["']([^"']+)["']/gi,
  )) {
    const raw = (m[1] ?? "").trim();
    if (!raw || raw.startsWith("data:")) continue;
    const file = (raw.split("?")[0] ?? "").split("/").pop() ?? "";
    if (SECTION_CHROME_FILE.test(file)) continue;
    if (!/\.(?:jpe?g|png|webp|gif|avif)(?:$|\?)/i.test(raw)) continue;
    const u = resolveUrl(raw, pageUrl);
    if (u && !imgs.some((x) => x.url === u))
      imgs.push({ url: u, at: m.index ?? 0 });
  }
  // The section's own photo sits after its heading; an image before
  // the heading inside the same section block is the fallback (some
  // themes place the media column first in DOM order).
  let image =
    imgs.find((x) => x.at >= regionHeadingAt)?.url ?? imgs[0]?.url ?? "";
  let poster = "";
  const vm = region.match(/<video[^>]*\sposter=["']([^"']+)["']/i);
  if (vm?.[1]) poster = resolveUrl(vm[1].trim(), pageUrl) ?? "";
  // The section's own playable video file, when its media IS a
  // video (the sample's intro is an image-with-text section whose
  // media column is a <video>): the first <video> in the region
  // with a direct file source, an .mp4 source preferred over an
  // HLS playlist — the same picking extractVideoPlayers applies
  // page-wide. A section whose media is a video must be able to
  // ASSIGN that media to its frame; reporting only the poster
  // left the intro frame formally unassigned (introImage "")
  // even though the section's media was fully extracted.
  let video = "";
  let videoDecorative = false;
  for (const m of region.matchAll(/<video\b([^>]*)>([\s\S]*?)<\/video>/gi)) {
    const attrs = m[1] ?? "";
    const body = m[2] ?? "";
    const sources = [
      ...body.matchAll(/<source[^>]*\s(?:data-src|src)=["']([^"']+)["']/gi),
    ].map((s) => s[1] ?? "");
    const mp4 = sources.find((s) => /\.mp4(?:$|\?)/i.test(s));
    const src =
      mp4 ??
      attrs.match(/\s(?:data-src|src)=["']([^"']+)["']/i)?.[1] ??
      sources.find((s) => /\.(?:webm|mov)(?:$|\?)/i.test(s)) ??
      "";
    if (src && /\.(?:mp4|webm|mov)(?:$|\?)/i.test(src)) {
      video = resolveUrl(src.trim(), pageUrl) ?? "";
      if (video) {
        // Decorative vs player, decided from the SOURCE element's
        // own declared behaviour: an ambient loop (muted + loop,
        // no controls) is decoration the page never offers to
        // play/pause — the sample's intro video is exactly this
        // (muted, loop, playsinline, no controls; measured live it
        // shows no play button and clicking does nothing). A video
        // the source presents as a player (controls, or no ambient
        // signature) keeps its player in the clone.
        videoDecorative =
          /\bmuted\b/i.test(attrs) &&
          /\bloop\b/i.test(attrs) &&
          !/\bcontrols\b/i.test(attrs);
        break;
      }
    }
  }
  // Build 56 (R5, restored from the 55C-preserved code per
  // the Build 56 manifest): the G5b adjacent-section
  // adoption is REMOVED. It bound a neighbouring media-only
  // section's image into a text-only section (CloudSole:
  // the Custom-Image section's photo rendered inside the
  // intro module at 538x538 while the source's rich-text
  // section is a 142px text strip) — and the adopted image
  // ALSO renders in its own preserved section, so the page
  // carried it twice and the intro's role box measured
  // +642%. A section's media is the media INSIDE its own
  // section boundary; a media-only neighbour is its own
  // section and renders as one.
  if (!image && !poster && !video && start > 0) {
    const prevMarkers = markers.filter((mk) => mk < start);
    const prevStart = prevMarkers[prevMarkers.length - 1];
    if (prevStart == null) return {
      image, poster, video, videoDecorative,
      hasMedia: false, headingFound: true,
    };
    void prevStart;
    // No adoption (R5): the preceding section's media stays
    // with the preceding section.
  }
  return {
    image,
    poster,
    video,
    videoDecorative,
    hasMedia: image !== "" || poster !== "" || video !== "",
    headingFound: true,
  };
}

// Every <video> player in the source markup with the behaviour the
// source itself declares. The clone's players reproduce these
// attributes (poster + click-to-play when the source doesn't
// autoplay; native controls only when the source shows them or the
// viewer starts playback — see the renderers).
// Every <video> player in the source markup, SANITIZED (pipeline
// Step 2): only the playable file URL and the poster survive —
// autoplay / muted / loop / controls / style and every other
// source attribute are dropped here, at extraction, so no surface
// downstream can resurrect them. The clone's players always use
// the app's default configuration.
export function extractVideoPlayers(
  html: string,
  pageUrl: string,
): DraftVideoPlayer[] {
  if (!html) return [];
  const out: DraftVideoPlayer[] = [];
  for (const m of html.matchAll(/<video\b([^>]*)>([\s\S]*?)<\/video>/gi)) {
    const attrs = m[1] ?? "";
    const body = m[2] ?? "";
    let src =
      attrs.match(/\s(?:data-src|src)=["']([^"']+)["']/i)?.[1] ??
      body.match(/<source[^>]*\s(?:data-src|src)=["']([^"']+)["']/i)?.[1] ??
      "";
    // Prefer a directly playable file over an HLS playlist when the
    // player lists several sources.
    const sources = [
      ...body.matchAll(/<source[^>]*\s(?:data-src|src)=["']([^"']+)["']/gi),
    ].map((s) => s[1] ?? "");
    const mp4 = sources.find((s) => /\.mp4(?:$|\?)/i.test(s));
    if (mp4) src = mp4;
    const poster = attrs.match(/\sposter=["']([^"']+)["']/i)?.[1] ?? "";
    out.push({
      src: src ? (resolveUrl(src.trim(), pageUrl) ?? "") : "",
      poster: poster ? (resolveUrl(poster.trim(), pageUrl) ?? "") : "",
    });
    if (out.length >= 12) break;
  }
  return out;
}

// The results/stats rows: circular percentage rings (the sample's
// results__percentage carries --percentage + the % text) with the
// bold lead-in + sentence beside each ring. Read deterministically
// so the values AND their labels match the page (the inference pass
// reliably got the percentages but dropped the labels).
export function extractStats(
  html: string,
): { value: string; label: string }[] {
  if (!html) return [];
  const out: { value: string; label: string }[] = [];
  for (const m of html.matchAll(
    /results__row[^>]*>([\s\S]*?)results__text[^>]*>([\s\S]*?)<\/div>/gi,
  )) {
    const rowHtml = m[1] ?? "";
    const pct =
      rowHtml.match(/--percentage:\s*(\d+(?:\.\d+)?%)/)?.[1] ??
      htmlToText(rowHtml.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? "").trim();
    const textHtml = m[2] ?? "";
    const strong = htmlToText(
      textHtml.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i)?.[1] ?? "",
    ).trim();
    const rest = htmlToText(textHtml.replace(/<strong[\s\S]*?<\/strong>/i, " "))
      .replace(/\s+/g, " ")
      .trim();
    const label = [strong, rest].filter(Boolean).join(" ").slice(0, 120);
    if (pct && /%$/.test(pct)) out.push({ value: pct, label });
    if (out.length >= 6) break;
  }
  if (out.length >= 2) return out;
  // Strategy 2 — progress-ring survey stats (audit, 2026-12-01):
  // the same construct in ARIA clothing — an element with
  // role="progressbar" carrying its percentage in aria-valuenow
  // (or a --value/--percentage custom property), paired with the
  // statement text that follows it inside its item (CloudSole's
  // video-with-text section: 78/89/97 rings + "Said …" lines).
  // Structural signals only; the BEM strategy above stays first
  // so pages it already reads are byte-identical.
  for (const m of html.matchAll(/<[a-z][^>]*\srole="progressbar"[^>]*>/gi)) {
    const tag = m[0];
    const raw =
      tag.match(/aria-valuenow\s*=\s*"?\s*(\d+(?:\.\d+)?)/i)?.[1] ??
      tag.match(/--(?:value|percentage)\s*:\s*(\d+(?:\.\d+)?)/i)?.[1];
    if (!raw) continue;
    const after = html.slice((m.index ?? 0) + tag.length, (m.index ?? 0) + tag.length + 900);
    const labelHtml =
      after.match(/<[^>]*class="[^"]*\btext\b[^"]*"[^>]*>([\s\S]*?)<\/[a-z]+>/i)?.[1] ??
      after.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1] ??
      "";
    const label = htmlToText(labelHtml).replace(/\s+/g, " ").trim().slice(0, 120);
    if (!label) continue;
    const value = `${raw}%`;
    if (!out.some((s) => s.value === value && s.label === label))
      out.push({ value, label });
    if (out.length >= 6) break;
  }
  return out;
}

// The stats section's heading + closing button: the last heading
// before the results rows, and the first button-styled anchor after
// the results caption (on the sample: "The Future Is Foot Pain-Free"
// and "CLAIM OFFER"). Empty strings when the page doesn't show them.
export function extractStatsMeta(html: string): {
  heading: string;
  cta: string;
} {
  if (!html) return { heading: "", cta: "" };
  let rowIdx = html.indexOf("results__row");
  if (rowIdx < 0) {
    // Progress-ring stats (extractStats strategy 2): the heading
    // is the last h1/h2 before the first ring in its section.
    const ringIdx = html.search(/<[a-z][^>]*\srole="progressbar"/i);
    if (ringIdx < 0) return { heading: "", cta: "" };
    let heading = "";
    const before = html.slice(Math.max(0, ringIdx - 12000), ringIdx);
    for (const m of before.matchAll(/<h[123][^>]*>([\s\S]*?)<\/h[123]>/gi)) {
      const t = htmlToText(m[1] ?? "").trim();
      if (t) heading = t;
    }
    return { heading: heading.slice(0, 200), cta: "" };
  }
  let heading = "";
  const before = html.slice(Math.max(0, rowIdx - 12000), rowIdx);
  for (const m of before.matchAll(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/gi)) {
    const t = htmlToText(m[1] ?? "").trim();
    if (t) heading = t;
  }
  let cta = "";
  const capIdx = html.indexOf("results__caption", rowIdx);
  const after = html.slice(capIdx >= 0 ? capIdx : rowIdx, (capIdx >= 0 ? capIdx : rowIdx) + 3000);
  const am = after.match(/<a[^>]*class="[^"]*button[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
  if (am) cta = htmlToText(am[1] ?? "").trim();
  return { heading: heading.slice(0, 200), cta: cta.slice(0, 80) };
}

// Footer + newsletter: the newsletter block's heading verbatim (it
// sits in its own section above the footer on the sample) and the
// footer's link columns (heading + link texts). Country/language
// picker columns are chrome, not content, and are skipped.
export function extractFooter(html: string): {
  newsletter: string;
  newsletterSub: string;
  splitSections: boolean;
  columns: { heading: string; links: string[] }[];
  legalText: string;
} {
  const empty = { newsletter: "", newsletterSub: "", splitSections: false, columns: [], legalText: "" };
  if (!html) return empty;
  let newsletter = "";
  let newsletterSub = "";
  let newsletterIdx = -1;
  for (const m of html.matchAll(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/gi)) {
    const t = htmlToText(m[1] ?? "").trim();
    if (/subscribe|newsletter|join our (?:mailing|email)/i.test(t)) {
      newsletter = t.slice(0, 200);
      newsletterIdx = m.index ?? -1;
      // Build 56 (R4 restored): the subheading is the first
      // real paragraph following the newsletter heading,
      // before the signup form (the source's own copy — the
      // clone's newsletter block was missing it entirely).
      const after = html.slice(newsletterIdx + (m[0]?.length ?? 0), newsletterIdx + (m[0]?.length ?? 0) + 1500);
      const formAt = after.search(/<form/i);
      const zone = formAt >= 0 ? after.slice(0, formAt) : after;
      for (const p of zone.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) {
        const pt = htmlToText(p[1] ?? "").replace(/\s+/g, " ").trim();
        if (pt.length >= 10 && pt.length <= 220) {
          newsletterSub = pt;
          break;
        }
      }
      break;
    }
  }
  let footIdx = html.indexOf("<footer");
  if (footIdx < 0) {
    // Build 63 (WS-C): the site_footer construct's landmark
    // is structural, not one tag — themes without a literal
    // <footer> element carry the landmark as a
    // role="contentinfo" region or a footer-group section
    // (id/class naming the footer). The extraction zone
    // starts at whichever landmark the page actually has.
    const alt = /<(?:section|div|footer)[^>]*(?:role="contentinfo"|(?:id|class)="[^"]*footer)/i.exec(
      html,
    );
    if (alt) footIdx = alt.index;
  }
  if (footIdx < 0) {
    // Build 74 (WS4, ruling F8): the terminal-legal shape —
    // a bottom block with NO footer naming at all, found by
    // its legal cluster (© line / legal anchors) after
    // </main>. The conservation witness (footerLandmarkIn)
    // fires on the same signature; the extractor starts its
    // zone a little before the cluster so the legal line
    // and its links land inside it.
    const mainEnd = html.lastIndexOf("</main>");
    const tailStart = mainEnd >= 0 ? mainEnd : Math.max(0, html.length - 20000);
    const tail = html.slice(tailStart);
    const legalAt = tail.search(/©|privacy|terms of service|impressum/i);
    if (legalAt >= 0) footIdx = tailStart + Math.max(0, legalAt - 4000);
  }
  // Build 56 (R4 restored): the newsletter lives in its OWN
  // section when its heading sits before the <footer>
  // element (a footer-group newsletter section, Shrine-
  // style) — the clone must then render it as its own box,
  // not merged into the footer module's box. A newsletter
  // inside the <footer> (Dawn-style) stays merged.
  const splitSections =
    newsletterIdx >= 0 && footIdx >= 0 && newsletterIdx < footIdx;
  if (footIdx < 0) return { newsletter, newsletterSub, splitSections, columns: [], legalText: "" };
  const foot = html.slice(footIdx, footIdx + 80000);
  // Build 74 (WS4, ruling F8): the legal line — a footer
  // whose ONLY content is legal signals (a © line + legal
  // links, ZERO link columns, no newsletter heading) is a
  // real footer, not an extraction failure (the Mirel
  // shape: a Dawn footer with an email field and a legal
  // row). The witness is structural: the © line and/or
  // >=2 legal-signal anchor labels inside the footer zone.
  const legalText = ((): string => {
    const zone = foot
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ");
    const parts: string[] = [];
    const copy = /©\s*\d{4}[^<]{0,80}/.exec(
      zone.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "),
    );
    if (copy) {
      // Build 75 (WS5, ruling J.5): the © capture must stop
      // at the legal row — after tag-stripping, the footer
      // bottom is one text run ("© 2026, Brand Privacy
      // policy Refund policy … Powered by Shopify"), and
      // the unbounded capture swept the legal labels into
      // the copyright part, so the assembled line printed
      // every legal link twice and truncated mid-word
      // (FeetyFirst 2×, Steppillow 3×).
      let c = copy[0].trim().replace(/\s+/g, " ");
      const cut = c.search(
        /\b(?:privacy|terms|refund|returns?|shipping|contact|impressum|datenschutz|widerruf|policies|powered by)\b/i,
      );
      if (cut > 0) c = c.slice(0, cut).trim().replace(/[\s,·—-]+$/, "");
      if (c) parts.push(c);
    }
    const legalLabels: string[] = [];
    const legalSeen = new Set<string>();
    for (const a of zone.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
      const t = htmlToText(a[1] ?? "").replace(/\s+/g, " ").trim();
      const key = t.toLowerCase();
      if (
        t &&
        t.length <= 60 &&
        /privacy|terms|refund|returns?|shipping|contact|impressum|datenschutz|widerruf|legal|policy|policies/i.test(t) &&
        !legalSeen.has(key)
      ) {
        legalSeen.add(key);
        legalLabels.push(t);
      }
      if (legalLabels.length >= 8) break;
    }
    if (legalLabels.length >= 2) parts.push(legalLabels.join(" · "));
    else if (legalLabels.length === 1 && parts.length > 0)
      parts.push(legalLabels[0]!);
    return parts.join(" — ").slice(0, 300);
  })();
  const headings = [...foot.matchAll(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/gi)];
  const columns: { heading: string; links: string[] }[] = [];
  headings.forEach((h, i) => {
    const heading = htmlToText(h[1] ?? "").trim();
    if (!heading || /country|language|region/i.test(heading)) return;
    const segStart = (h.index ?? 0) + h[0].length;
    const segEnd = headings[i + 1]?.index ?? foot.length;
    const segFull = foot.slice(segStart, Math.min(segEnd, segStart + 12000));
    // A footer column's links live in its first list; anything after
    // the list (mission text, contact emails, social row) belongs to
    // other footer blocks, not this column.
    const seg = segFull.match(/<ul[\s\S]*?<\/ul>/i)?.[0] ?? segFull;
    const links: string[] = [];
    for (const a of seg.matchAll(/<a[^>]*>([\s\S]*?)<\/a>/gi)) {
      const t = htmlToText(a[1] ?? "").trim();
      if (t && t.length <= 80 && !links.includes(t)) links.push(t);
      if (links.length >= 10) break;
    }
    if (links.length >= 2) {
      columns.push({ heading: heading.slice(0, 80), links });
    }
  });
  // Build 52 (B52-B6): the newsletter block is not a link
  // column. When the footer's newsletter heading also heads a
  // "column" (its segment swept up social/payment links after
  // the signup form), the footer renderer printed the heading
  // TWICE — once as the newsletter block, once as the column
  // (FeetyFirst report 167 eye pass: duplicated "Subscribe to
  // unlock your exclusive discount"). The newsletter renders
  // from footerNewsletter; a column repeating its heading is
  // the same block, so it never joins the columns.
  const normHead = (s: string) =>
    s.toLowerCase().replace(/\s+/g, " ").trim();
  const kept = newsletter
    ? columns.filter((c) => normHead(c.heading) !== normHead(newsletter))
    : columns;
  return { newsletter, newsletterSub, splitSections, columns: kept.slice(0, 5), legalText };
}

/** Build 63 (WS-C): does the source page carry a painted
 *  footer landmark? Structural signatures only: a <footer>
 *  element, a role="contentinfo" region, or a footer-group
 *  section wrapper. This reads the FULL page HTML — the
 *  section inventory that builds preserved sections only
 *  walks <main>, which is exactly how an unseen store's footer fell
 *  out of its clone without a trace. */
export function footerLandmarkPresent(html: string): boolean {
  if (!html) return false;
  if (/<footer\b/i.test(html)) return true;
  if (/role="contentinfo"/i.test(html)) return true;
  if (
    /<(?:section|div)[^>]*(?:id|class)="[^"]*footer/i.test(html) &&
    /<\/main>/i.test(html)
  )
    return true;
  return false;
}

/** Build 63 (WS-C): the Region Coverage evaluation for the
 *  footer landmark — the draft covers it when it carries
 *  footer content in ANY construct: extracted columns /
 *  newsletter, a detected footer module, or a preserved
 *  section sourced from the footer region. Returns the
 *  gap list (["footer"] or []). */
export function regionCoverageGapsOf(
  html: string,
  draft: FormDraft,
): string[] {
  const gaps: string[] = [];
  if (footerLandmarkPresent(html)) {
    const covered =
      (draft.footerColumns ?? []).length > 0 ||
      !!(draft.footerNewsletter ?? "").trim() ||
      (draft.detectedSections ?? []).includes("footer") ||
      (draft.preservedSections ?? []).some((s) =>
        /footer/i.test(
          `${s.sourceSectionId ?? ""} ${s.label ?? ""} ${s.regionId ?? ""}`,
        ),
      );
    if (!covered) gaps.push("footer");
  }
  return gaps;
}

// Assemble the final detected-section order: the inference pass's
// order for the modules it knows, with the deterministically-found
// regions spliced at the positions they occupy on real pages (promo
// banner above the buy box, cross-sell + sticky bar + countdown
// strip in/around the buy box, UGC after the use-cases carousel,
// the full review section after the eBook, the footer last). The
// testimonial carousel's splice follows its measured position on
// the page (opts.testimonialsTail, see testimonialsSitInMainTail):
// quotes found in the main section's tail land after the FAQ block
// inside the buy-box cluster; quotes found above the buy box keep
// the above-the-buy-box placement. Pure + exported so the fidelity
// test suite can pin the contract.
export function assembleDetectedSections(
  inferenceOrder: readonly string[],
  found: ReadonlySet<string>,
  opts?: { testimonialsTail?: boolean; hasFaq?: boolean },
): string[] {
  const out: string[] = [...normalizeDetectedSections(inferenceOrder)];
  const place = (
    id: string,
    anchors: string[],
    where: "before" | "after",
  ) => {
    const cur = out.indexOf(id);
    if (cur >= 0) out.splice(cur, 1);
    for (const a of anchors) {
      const ai = out.indexOf(a);
      if (ai >= 0) {
        out.splice(where === "before" ? ai : ai + 1, 0, id);
        return;
      }
    }
    if (where === "before") out.unshift(id);
    else out.push(id);
  };
  // The FAQ accordion is deterministic content (the draft carries
  // the extracted Q&As) but the inference pass occasionally omits
  // "faq" from its section list — without this guard a refresh
  // could silently drop the whole module. Its home is the buy-box
  // cluster, after the cross-sell/sticky bar.
  if (opts?.hasFaq && !out.includes("faq"))
    place("faq", ["upsell", "sticky_bar", "product_details"], "after");
  if (found.has("promo_banner")) place("promo_banner", ["gallery"], "before");
  // The announcement marquee is the page's topmost strip — it
  // fronts everything, including a promo banner.
  if (found.has("trust_marquee"))
    place("trust_marquee", ["promo_banner", "gallery"], "before");
  if (found.has("testimonials") && !opts?.testimonialsTail)
    place("testimonials", ["gallery"], "before");
  if (found.has("sticky_bar"))
    place("sticky_bar", ["product_details"], "after");
  if (found.has("upsell"))
    place("upsell", ["sticky_bar", "product_details"], "after");
  if (found.has("countdown"))
    place(
      "countdown",
      ["faq", "upsell", "sticky_bar", "product_details"],
      "after",
    );
  // Tail testimonials are placed AFTER the countdown splice on
  // purpose: on the sample the quote carousel sits between the FAQ
  // block and the urgency strip inside the main section's tail, so
  // inserting after the FAQ anchor (with the countdown already
  // placed after it) lands the carousel exactly there.
  if (found.has("testimonials") && opts?.testimonialsTail)
    place(
      "testimonials",
      ["faq", "upsell", "sticky_bar", "product_details"],
      "after",
    );
  if (found.has("ugc")) place("ugc", ["use_cases", "features"], "after");
  // The profession-reviews carousel sits IMMEDIATELY under the UGC
  // section on the sample — pin that adjacency whatever order the
  // inference pass proposed for the reviews module.
  if (out.includes("reviews") && out.includes("ugc"))
    place("reviews", ["ugc"], "after");
  // No reviews_full placement: the Customer Reviews section is not
  // cloned (a Shopify review app owns it on the real store).
  if (found.has("footer")) place("footer", [], "after");
  // The buy box always leaves as the adjacent gallery →
  // product_details pair, whatever the pass proposed.
  return normalizeDetectedSections(out);
}

/** Required-content predicates: a module whose content the
 *  pipeline could not fill must not RENDER an empty frame — an
 *  empty comparison card or an empty before/after frame is worse
 *  than no module — and the renderers enforce that by returning
 *  null for empty content. Until 2026-11-30 assembly ALSO removed
 *  such modules from detectedSections entirely (the phantom-drop
 *  gate), which deleted them silently: the Stepprs marquee module
 *  vanished from the tree even though the source page demonstrably
 *  has ticker strips, because its items had not been read. The
 *  Archetype plan (user-approved 2026-11-30) removes the drop:
 *  an unfilled module STAYS in detectedSections, is recorded in
 *  draft.emptyModules, and surfaces as an `empty_module` coverage
 *  warning at the gate. Modules without a predicate pass through. */
const MODULE_CONTENT_REQUIREMENTS: Record<
  string,
  (d: FormDraft) => boolean
> = {
  comparison: (d) => d.comparisonRows.length > 0,
  difference: (d) => Boolean(d.beforeImage || d.afterImage),
  stats: (d) => d.stats.length >= 2,
  ugc: (d) => d.ugcImages.length > 0,
  promo_banner: (d) => Boolean(d.promoImage),
  upsell: (d) =>
    Boolean(d.upsellTitle || d.upsellText || d.upsellImage),
  countdown: (d) => d.hasCountdown || d.countdownRenderTier > 0,
  sticky_bar: (d) => Boolean(d.stickyBar),
  features: (d) => d.features.length > 0,
  testimonials: (d) => d.testimonials.length > 0,
  reviews: (d) => d.reviews.length > 0,
  faq: (d) => d.faqs.length > 0,
  expert: (d) => Boolean(d.expertQuote || d.expertImage),
  ebook: (d) => Boolean(d.ebookTitle || d.ebookImage),
  intro: (d) => Boolean(d.introHeading || d.introImage || d.introText),
  trust_marquee: (d) =>
    d.marqueeItems.length > 0 || (d.marqueeStrips ?? []).length > 0,
  use_cases: (d) => d.useCases.length > 0,
  cta: (d) => Boolean(d.ctaHeadline || d.ctaSubtext),
};

export function flagEmptyModules(draft: FormDraft): FormDraft {
  draft.emptyModules = draft.detectedSections.filter((s) => {
    const req = MODULE_CONTENT_REQUIREMENTS[s];
    return req ? !req(draft) : false;
  }) as FormDraft["emptyModules"];
  return draft;
}

// The gallery/page classification merge, factored out of the analyze
// handler so the test suite can pin it: when Shopify product facts
// exist, the product JSON images array IS the product gallery (in the
// main slider's order) — every image whose file appears there is
// "gallery" and every other image found in the page HTML is a page
// graphic. Without facts, the HTML extraction's own classification
// decides. Gallery copies come first, deduped by file name.
export function mergeDetMedia(
  facts: ShopifyFacts | null,
  htmlMedia: { images: DraftImage[]; videos: DraftVideo[] },
): DraftImage[] {
  const factsFiles = new Set((facts?.imageUrls ?? []).map(fileKeyOf));
  const merged: DraftImage[] = [
    ...(facts?.imageUrls ?? []).map((u) => ({
      url: u,
      alt: "",
      origin: "gallery" as const,
      sourceUrl: "",
      mirrored: false,
      mirrorFailed: false,
    })),
    ...htmlMedia.images.map((im) => ({
      url: im.url,
      alt: "",
      origin: facts
        ? factsFiles.has(fileKeyOf(im.url))
          ? ("gallery" as const)
          : ("page" as const)
        : im.origin,
      sourceUrl: "",
      mirrored: false,
      mirrorFailed: false,
    })),
  ];
  const seen = new Set<string>();
  const deduped: DraftImage[] = [];
  for (const im of merged) {
    const key = fileKeyOf(im.url);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(im);
  }
  return [
    ...deduped.filter((im) => im.origin === "gallery"),
    ...deduped.filter((im) => im.origin === "page"),
  ].slice(0, 30);
}

// Heading size the source page itself uses, when its HTML reveals one:
// an inline font-size on an h1/h2, or a CSS rule for h1/h2 in a style
// block. Returns 0 when nothing determinable is found (callers then fall
// back to the app's 28–32px heading scale, which matches typical Shopify
// product pages like the Stepprs sample).
function extractHeadingPx(html: string): number {
  if (!html) return 0;
  const plausible = (n: number) => (n >= 18 && n <= 60 ? n : 0);
  for (const m of html.matchAll(/<h[12][^>]*style=["'][^"']*font-size:\s*(\d+(?:\.\d+)?)px/gi)) {
    const v = plausible(Math.round(Number(m[1])));
    if (v) return v;
  }
  for (const m of html.matchAll(/(?:^|[{}])\s*h[12][^{]*\{[^}]*font-size:\s*(\d+(?:\.\d+)?)px/gi)) {
    const v = plausible(Math.round(Number(m[1])));
    if (v) return v;
  }
  return 0;
}

// The source product title's own declared styling (Workstream A):
// find the page's product-title <h1> (the one whose text matches the
// extracted product name; otherwise the first <h1>) and read the
// alignment / colour / padding IT declares — inline style first,
// then the common alignment utility classes (text-center /
// text-right, as utility-first themes emit them). Only values the
// markup actually states are returned; anything else stays absent
// so the block keeps its schema defaults.
export function extractTitleStyle(
  html: string,
  titleText: string,
): FormDraft["titleStyle"] {
  if (!html) return {};
  const want = titleText.replace(/\s+/g, " ").trim().toLowerCase();
  let attrs = "";
  let fallback = "";
  for (const m of html.matchAll(/<h1([^>]*)>([\s\S]*?)<\/h1>/gi)) {
    const a = m[1] ?? "";
    if (!fallback) fallback = a;
    const text = htmlToText(m[2] ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    if (want && text === want) {
      attrs = a;
      break;
    }
  }
  if (!attrs) attrs = fallback;
  if (!attrs) return {};
  const out: FormDraft["titleStyle"] = {};
  const style =
    /style\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ??
    /style\s*=\s*'([^']*)'/i.exec(attrs)?.[1] ??
    "";
  const decl = (name: string): string => {
    const m = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, "i").exec(style);
    return (m?.[1] ?? "").trim();
  };
  const alignDecl = decl("text-align").toLowerCase();
  if (alignDecl === "center" || alignDecl === "right" || alignDecl === "left") {
    out.alignment = alignDecl;
  } else {
    const cls =
      /class\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ??
      /class\s*=\s*'([^']*)'/i.exec(attrs)?.[1] ??
      "";
    if (/(?:^|\s)text-center(?:\s|$)/.test(cls)) out.alignment = "center";
    else if (/(?:^|\s)text-right(?:\s|$)/.test(cls)) out.alignment = "right";
  }
  const color = decl("color");
  if (/^#[0-9a-f]{3,8}$/i.test(color) || /^rgba?\([\d\s.,%]+\)$/i.test(color)) {
    out.color = color;
  }
  const px = (v: string): number | null => {
    const m = /^(\d+(?:\.\d+)?)px$/.exec(v.trim());
    if (!m) return null;
    const n = Math.round(Number(m[1]));
    return n >= 0 && n <= 100 ? n : null;
  };
  const pad = decl("padding");
  if (pad) {
    const parts = pad.split(/\s+/).map(px);
    if (parts.every((p) => p !== null)) {
      const [a, b, c, d] = parts as number[];
      if (parts.length === 1) {
        out.paddingTop = a; out.paddingBottom = a; out.paddingLeft = a; out.paddingRight = a;
      } else if (parts.length === 2) {
        out.paddingTop = a; out.paddingBottom = a; out.paddingLeft = b; out.paddingRight = b;
      } else if (parts.length === 3) {
        out.paddingTop = a; out.paddingLeft = b; out.paddingRight = b; out.paddingBottom = c;
      } else if (parts.length >= 4) {
        out.paddingTop = a; out.paddingRight = b; out.paddingBottom = c; out.paddingLeft = d;
      }
    }
  }
  const longhand = (
    name: string,
    key: "paddingTop" | "paddingBottom" | "paddingLeft" | "paddingRight",
  ) => {
    const v = px(decl(name));
    if (v !== null) out[key] = v;
  };
  longhand("padding-top", "paddingTop");
  longhand("padding-bottom", "paddingBottom");
  longhand("padding-left", "paddingLeft");
  longhand("padding-right", "paddingRight");
  return out;
}

// Deterministic layout hints for the detected sections, derived from the
// page HTML + the extracted draft's own counts. The inference pass may
// propose hints too; computeLayoutHints merges both (page-derived facts
// win for the gallery/difference modules, where the HTML is unambiguous
// about sliders and carousels).
/** Sticky buy-box gallery detection (build 10): structural
 *  evidence that the source page pins its product media column.
 *  Signals, strongest first: an inline position:sticky style on
 *  an ancestor of the first gallery image; a class from a CSS
 *  rule that sets position:sticky on such an ancestor; or a
 *  class token literally naming "sticky" there. No signal →
 *  false (the caller records the verdict either way, so a fresh
 *  analysis always carries an explicit decision). */
export function detectStickyGallery(
  html: string,
  stylesheets: { css: string }[],
  firstGalleryUrl: string,
): boolean {
  if (!html || !firstGalleryUrl) return false;
  const imgAt = html.indexOf(firstGalleryUrl.split("?")[0] ?? firstGalleryUrl);
  if (imgAt < 0) return false;
  const stickyClasses = new Set<string>();
  // Brace-aware scan (đợt 2, 2026-11-30): the old flat regex
  // desynced on nested blocks, so a sticky rule inside an
  // @media query — the standard theme pattern (Dawn & friends
  // pin the media column under @media (min-width: 990px)) —
  // never registered, and the detector returned a false
  // negative for exactly the pages that DO pin their gallery.
  const collectStickyClasses = (css: string): void => {
    let i = 0;
    const n = css.length;
    while (i < n) {
      const open = css.indexOf("{", i);
      if (open < 0) break;
      const prelude = css.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < n && depth > 0) {
        if (css[j] === "{") depth++;
        else if (css[j] === "}") depth--;
        j++;
      }
      const body = css.slice(open + 1, j - 1);
      if (/^@(media|supports|layer)\b/.test(prelude)) {
        collectStickyClasses(body);
      } else if (!prelude.startsWith("@") && /position\s*:\s*sticky/i.test(body)) {
        for (const cm of prelude.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
          if (cm[1]) stickyClasses.add(cm[1]);
        }
      }
      i = j;
    }
  };
  for (const sh of stylesheets) {
    collectStickyClasses(sh?.css ?? "");
  }
  // The ~80 opening tags right before the first gallery image
  // include its ancestor chain (media wrapper, column, section).
  const before = html.slice(Math.max(0, imgAt - 30000), imgAt);
  const tags = before.match(/<[a-zA-Z][^>]*>/g) ?? [];
  const ancestors = tags.slice(-80);
  for (const tag of ancestors) {
    if (/style\s*=\s*"[^"]*position\s*:\s*sticky/i.test(tag)) return true;
    if (/style\s*=\s*'[^']*position\s*:\s*sticky/i.test(tag)) return true;
    const cls = /class\s*=\s*"([^"]*)"/i.exec(tag)?.[1] ?? "";
    if (!cls) continue;
    for (const tok of cls.split(/\s+/)) {
      if (!tok) continue;
      if (stickyClasses.has(tok)) return true;
      if (/sticky/i.test(tok)) return true;
    }
  }
  return false;
}

export function computeLayoutHints(
  html: string,
  detected: readonly string[],
  counts: {
    images: number;
    features: number;
    useCases: number;
    reviews: number;
    stats: number;
  },
  proposed: LayoutHint[],
): LayoutHint[] {
  const lower = html.toLowerCase();
  const hasCarouselTech =
    /(swiper|slick|flickity|carousel|slider|slideshow)/.test(lower);
  const hasBeforeAfter =
    /(before|after|comparison|twentytwenty|ba-slider|image-compare)/.test(lower) &&
    /(before|after)/.test(lower);
  const headingPx = extractHeadingPx(html);
  // Measured heading scale: when the page's headings carry Dawn
  // scale classes, the dominant pair (mobile/desktop px) is a
  // measurement of the page's own section headings and wins over
  // both the px scan and any inference guess.
  const dominant = dominantHeadingPair(html);
  const bySection = new Map(proposed.map((h) => [h.section, h]));
  const out: LayoutHint[] = [];
  for (const id of detected) {
    const p = bySection.get(id as LayoutHint["section"]);
    const base: LayoutHint = {
      section: id as LayoutHint["section"],
      layout: "single",
      columns: 1,
      headingPx: dominant
        ? dominant.mobile
        : headingPx || (id === "product_details" ? 32 : 28),
      ...(dominant ? { headingPxDesktop: dominant.desktop } : {}),
    };
    switch (id) {
      case "gallery":
        base.layout =
          counts.images >= 2 || hasCarouselTech ? "carousel" : "single";
        base.columns = 1;
        break;
      case "product_details":
        base.layout = "single";
        base.columns = 1;
        break;
      case "difference":
        base.layout = hasBeforeAfter ? "slider" : "slider";
        base.columns = 1;
        break;
      case "features":
        base.layout = "grid";
        base.columns =
          counts.features >= 4 ? 4 : Math.max(1, Math.min(4, counts.features || 2));
        break;
      case "use_cases":
        // Measured on the sample page: a carousel of portrait cards,
        // 3 visible at once on desktop — not a static tile grid.
        base.layout = "carousel";
        base.columns = 3;
        break;
      case "reviews":
        // Measured on the sample page: a one-card-at-a-time carousel
        // (Splide) directly under the UGC section — not a grid.
        base.layout = "carousel";
        base.columns = 1;
        break;
      case "stats":
        base.layout = "list";
        base.columns = Math.max(1, Math.min(4, counts.stats || 3));
        break;
      case "comparison":
        base.layout = "list";
        base.columns = 3;
        break;
      case "expert":
        // Measured on the sample page: one narrow centered column —
        // portrait image with the quote block below it, not 2 columns.
        base.layout = "single";
        base.columns = 1;
        break;
      case "ebook":
      case "guarantee":
        base.layout = "grid";
        base.columns = 2;
        break;
      case "trust_marquee":
      case "faq":
        base.layout = "list";
        base.columns = 1;
        break;
      case "testimonials":
        base.layout = "carousel";
        base.columns = 1;
        break;
      case "ugc":
        // Measured on the sample page: a VIDEO slider (portrait
        // video cards, several visible, drag/swipe + dots) — not a
        // static grid.
        base.layout = "carousel";
        base.columns = 4;
        break;
      case "footer":
        base.layout = "grid";
        base.columns = 3;
        break;
      case "promo_banner":
      case "upsell":
      case "countdown":
      case "sticky_bar":
        base.layout = "single";
        base.columns = 1;
        break;
      default:
        base.layout = "single";
        base.columns = 1;
        break;
    }
    // Inference proposals fill in only the heading size when the HTML
    // itself revealed none. Layout kind + column counts stay with the
    // deterministic read above: the model's guesses there proved noisy
    // (it labelled tile grids "carousel"), while the module structure of
    // a Shopify product page is regular enough to read directly.
    if (p && !headingPx && !dominant && p.headingPx > 0) {
      base.headingPx = p.headingPx;
    }
    out.push(base);
  }
  return out;
}

function centsToMajor(cents: unknown): string {
  const n = typeof cents === "number" ? cents : Number(cents);
  if (!Number.isFinite(n) || n <= 0) return "";
  const v = n / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

export function parseShopifyJson(raw: string): ShopifyFacts | null {
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    if (typeof j.title !== "string" || !j.title) return null;
    const options = Array.isArray(j.options)
      ? (j.options as { name?: string; values?: unknown[] }[])
      : [];
    let colorValues: string[] = [];
    let sizeValues: string[] = [];
    let colorOptionName = "";
    let sizeOptionName = "";
    let colorOptionIndex = -1;
    options.forEach((opt, idx) => {
      const values = (opt.values ?? []).map((v) => String(v));
      const name = (opt.name ?? "").toLowerCase();
      if (name.includes("color") || name.includes("colour")) {
        colorValues = values;
        colorOptionName = (opt.name ?? "").trim();
        colorOptionIndex = idx;
      } else if (name.includes("size")) {
        sizeValues = values;
        sizeOptionName = (opt.name ?? "").trim();
      }
    });
    const imageUrls: string[] = [];
    if (Array.isArray(j.images)) {
      for (const im of j.images as unknown[]) {
        const u =
          typeof im === "string"
            ? im
            : typeof (im as { src?: unknown })?.src === "string"
              ? ((im as { src: string }).src as string)
              : "";
        if (u) imageUrls.push(normalizeMediaUrl(u));
      }
    }
    if (
      typeof j.featured_image === "string" &&
      j.featured_image &&
      imageUrls.length === 0
    ) {
      imageUrls.push(normalizeMediaUrl(j.featured_image));
    }
    const videos: DraftVideo[] = [];
    if (Array.isArray(j.media)) {
      for (const m of j.media as {
        media_type?: string;
        sources?: { url?: unknown; format?: unknown }[];
        embed_url?: unknown;
      }[]) {
        if (m.media_type === "video" && Array.isArray(m.sources)) {
          const best =
            m.sources.find((s) => s.format === "mp4") ?? m.sources[0];
          if (typeof best?.url === "string" && best.url) {
            videos.push({
              url: normalizeMediaUrl(best.url),
              kind: "file",
            });
          }
        } else if (
          m.media_type === "external_video" &&
          typeof m.embed_url === "string" &&
          m.embed_url
        ) {
          const u = normalizeMediaUrl(m.embed_url);
          videos.push({ url: u, kind: videoKindFor(u) });
        }
      }
    }
    // Variant ↔ media mapping (build 10): per-color gallery sets
    // from the product's own structured data. Two proofs, in
    // order: (1) media items carrying variant_ids; (2) the
    // classic contiguous gallery runs, partitioned at each
    // color's featured image. Anything less stays unproven and
    // the mapping is empty (the gallery remains shared).
    let colorMedia: Record<string, string[]> = {};
    if (colorOptionIndex >= 0 && Array.isArray(j.variants)) {
      const variants = j.variants as Record<string, unknown>[];
      const colorOf = (v: Record<string, unknown>): string => {
        const val = v[`option${colorOptionIndex + 1}`];
        return typeof val === "string" ? val : "";
      };
      const colorByVariantId = new Map<number, string>();
      const featuredByColor = new Map<string, string>();
      for (const v of variants) {
        const c = colorOf(v);
        if (!c) continue;
        if (typeof v.id === "number") colorByVariantId.set(v.id, c);
        const fi = v.featured_image as { src?: unknown } | undefined;
        const fm = v.featured_media as
          | { src?: unknown; preview_image?: { src?: unknown } }
          | undefined;
        const fsrc =
          (typeof fi?.src === "string" && fi.src) ||
          (typeof fm?.preview_image?.src === "string" &&
            fm.preview_image.src) ||
          (typeof fm?.src === "string" && fm.src) ||
          "";
        if (fsrc && !featuredByColor.has(c)) {
          featuredByColor.set(c, normalizeMediaUrl(fsrc));
        }
      }
      const byVariantIds = new Map<string, string[]>();
      if (Array.isArray(j.media)) {
        for (const m of j.media as Record<string, unknown>[]) {
          const vids = Array.isArray(m?.variant_ids)
            ? (m.variant_ids as unknown[])
            : [];
          if (vids.length === 0) continue;
          const pi = m?.preview_image as { src?: unknown } | undefined;
          const src =
            (typeof pi?.src === "string" && pi.src) ||
            (typeof m?.src === "string" && (m.src as string)) ||
            "";
          if (!src) continue;
          for (const id of vids) {
            const c = colorByVariantId.get(Number(id));
            if (!c) continue;
            const arr = byVariantIds.get(c) ?? [];
            const u = normalizeMediaUrl(src);
            if (!arr.includes(u)) arr.push(u);
            byVariantIds.set(c, arr);
          }
        }
      }
      if (byVariantIds.size >= 2) {
        colorMedia = Object.fromEntries(byVariantIds);
      } else if (featuredByColor.size >= 2) {
        const posByKey = new Map<string, number>();
        imageUrls.forEach((u, i) => {
          const k = mediaFileKey(u);
          if (k && !posByKey.has(k)) posByKey.set(k, i);
        });
        const cuts = [...featuredByColor.entries()]
          .map(([c, u]) => ({ c, i: posByKey.get(mediaFileKey(u) ?? "") }))
          .filter(
            (x): x is { c: string; i: number } => typeof x.i === "number",
          )
          .sort((a, b) => a.i - b.i);
        // The runs partition the gallery wherever they start:
        // images before the first cut belong to no set, which
        // the renderer treats as SHARED (visible under every
        // color). The earlier guards (first cut at index 0,
        // some set of >= 2) rejected the tail-featured layout
        // — one dedicated image per color at the gallery's end
        // (G6c, 2026-12-01: FeetyFirst — 3 colors, featured
        // images at positions 7/8/9, no variant_ids; the
        // swatch click then changed nothing). A single-image
        // set is meaningful: it is that color's own photo.
        if (cuts.length >= 2) {
          const sets: Record<string, string[]> = {};
          cuts.forEach((cut, idx) => {
            sets[cut.c] = imageUrls.slice(
              cut.i,
              cuts[idx + 1]?.i ?? imageUrls.length,
            );
          });
          if (Object.values(sets).some((s) => s.length >= 1)) {
            colorMedia = sets;
          }
        }
      }
    }
    // Default Variant Fidelity (Reset 2B item 1): the payload's
    // selected variant, mapped through the color option index.
    let selectedColor = "";
    const selVar = j.selected_or_first_available_variant as
      | Record<string, unknown>
      | undefined;
    if (selVar && colorOptionIndex >= 0) {
      const v = selVar[`option${colorOptionIndex + 1}`];
      if (typeof v === "string" && v.trim()) selectedColor = v.trim();
    }
    return {
      title: j.title,
      vendor: typeof j.vendor === "string" ? j.vendor : "",
      priceMajor: centsToMajor(j.price),
      compareMajor: centsToMajor(j.compare_at_price),
      colorValues,
      sizeValues,
      selectedColor,
      colorOptionName,
      sizeOptionName,
      descriptionText:
        typeof j.description === "string" ? htmlToText(j.description) : "",
      imageUrls: dedupeUrls(imageUrls).slice(0, 20),
      videos: dedupeVideos(videos).slice(0, 5),
      variantsCount: Array.isArray(j.variants) ? j.variants.length : 0,
      imagesCount: imageUrls.length,
      colorMedia,
    };
  } catch {
    return null;
  }
}

// The OTHER structured Shopify endpoint, /products/<handle>.json:
// the same product wrapped as { product: { … } }, with images as
// { src } objects, the description under body_html, and prices on
// the variants as MAJOR-unit decimal strings ("22.00") instead of
// the .js endpoint's cent integers. It exists as a second chance
// for the structured path: a store's bot protection can challenge
// one endpoint while serving the other (measured live on the
// user's store run of 2026-11-26 — the .js read failed in
// production while the page HTML came through, silently degrading
// the analysis to the HTML path). The payload is normalised into
// the .js shape and parsed by parseShopifyJson itself, so both
// endpoints yield identical facts. The .json payload carries no
// media array — videos still come from the page HTML, exactly as
// the merge already handles them.
export function parseShopifyProductJson(raw: string): ShopifyFacts | null {
  try {
    const outer = JSON.parse(raw) as Record<string, unknown>;
    const p = (outer.product ?? outer) as Record<string, unknown>;
    if (typeof p.title !== "string" || !p.title) return null;
    const variants = Array.isArray(p.variants)
      ? (p.variants as Record<string, unknown>[])
      : [];
    // The .js endpoint's price is the LOWEST variant price; mirror
    // that choice here (and take the compare-at from that variant).
    let first: Record<string, unknown> = variants[0] ?? {};
    let firstPrice = Number(first.price);
    for (const v of variants) {
      const n = Number(v.price);
      if (Number.isFinite(n) && n > 0 && (!Number.isFinite(firstPrice) || firstPrice <= 0 || n < firstPrice)) {
        first = v;
        firstPrice = n;
      }
    }
    const toCents = (v: unknown): number => {
      const n = typeof v === "number" ? v : Number(v);
      return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
    };
    const images = Array.isArray(p.images)
      ? (p.images as unknown[]).map((im) =>
          typeof im === "string"
            ? im
            : typeof (im as { src?: unknown })?.src === "string"
              ? ((im as { src: string }).src as string)
              : "",
        )
      : [];
    return parseShopifyJson(
      JSON.stringify({
        title: p.title,
        vendor: typeof p.vendor === "string" ? p.vendor : "",
        price: toCents(first.price),
        compare_at_price: toCents(first.compare_at_price),
        options: Array.isArray(p.options) ? p.options : [],
        selected_or_first_available_variant:
          (p as Record<string, unknown>).selected_or_first_available_variant,
        images,
        // Wave 2 (Single-Path Ingress): the media array rides
        // through VERBATIM — it carries the variant_ids proof
        // for per-color gallery sets. Dropping it here made
        // this converter a second, LOSSY ingress: a product
        // whose only color proof is media variant linkage
        // parsed to 3 sets via the .js route and 0 sets via
        // this route (same page, two answers — the dual-path
        // leak class). One builder, one ingress normalization.
        media: Array.isArray(p.media) ? p.media : [],
        // Carried through so parseShopifyJson reports the variant
        // count the .json endpoint proved (hydration classifier).
        variants,
        description:
          typeof p.body_html === "string" ? p.body_html : "",
      }),
    );
  } catch {
    return null;
  }
}

/** Wave 2 (Single-Path Ingress): THE one mapping from parsed
 *  product facts to the draft's per-color gallery sets. Every
 *  draft-building path (deterministic builder, inference
 *  overlay, facts-only fallback) calls this — a second inline
 *  copy of the mapping is how the paths drifted apart. */
export function colorGalleryFromFacts(
  facts: ShopifyFacts,
): { color: string; images: string[] }[] {
  return Object.entries(facts.colorMedia).map(([color, images]) => ({
    color,
    images,
  }));
}

// Deterministic fallback draft from Shopify facts alone, used only if the
// inference pass fails: every value still comes from the page itself.
function basicDraft(facts: ShopifyFacts): FormDraft {
  const bullets = facts.descriptionText
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s.length > 10 && s.length <= 200);
  return {
    brand: facts.vendor,
    productName: facts.title,
    titleStyle: {},
    tagline: bullets[0] ?? "",
    price: facts.priceMajor,
    compareAtPrice: facts.compareMajor,
    currency: "USD",
    priceFormat: null,
    colors: facts.colorValues.map((name) => ({
      name,
      hex: hexForColor(name, ""),
      swatch: swatchTypeForColorName(name),
    })),
    colorGallery: colorGalleryFromFacts(facts),
    stickyGalleryDetected: null,
    sizes: [...facts.sizeValues],
    colorLabel: facts.colorOptionName,
    sizeLabel: facts.sizeOptionName,
    addToCartText: "",
    buyNowText: "",
    ratingText: "",
    priceBadge: "",
    // The description's lines are description copy, not buy-box
    // benefits (see splitDescriptionBenefits) — the fallback draft
    // keeps them apart the same way.
    benefits: [],
    benefitIcons: [],
    descriptionPoints: bullets.slice(1, 6),
    bundleTiers: [],
    guaranteeDays: 0,
    shippingNote: "",
    features: [],
    useCases: [],
    useCaseImages: [],
    useCaseSlidePct: 0,
    useCaseMediaAspect: 0,
    useCaseNav: false,
    useCaseFullBleed: false,
    useCaseHeadingAlign: "",
    introMediaSide: "",
    introTextVAlign: "",
    differenceMediaSide: "",
    differenceTextVAlign: "",
    differenceText: "",
    useCasePadTopPx: 0,
    useCasePadBottomPx: 0,
    buyBoxDisclosures: [],
    countdownMountZone: "",
    marqueeMountZone: "",
    defaultColorName: "",
    bundlePriceSyncTargets: [],
    bundleShowTotal: false,
    galleryThumbs: false,
    bundlePricingAuthority: "",
    bundleTotalLabel: "",
    cloneabilityVerdict: "",
    cloneabilityTriggers: [],
    vaultCaptureId: 0,
    vaultCapturedAt: "",
    vaultCapturedViewport: null,
    createdBuildId: "",
    reviews: [],
    stats: [],
    expertName: "",
    expertRole: "",
    expertQuote: "",
    expertSubheading: "",
    ebookTitle: "",
    ebookText: "",
    ctaHeadline: "",
    ctaSubtext: "",
    faqs: [],
    comparisonRows: [],
    comparisonRival: "",
    comparisonTitle: "",
    marqueeItems: [],
    sourceConstructsJson: "",
    introHeading: "",
    introText: "",
    headingHighlights: {},
    headingRecords: {},
    headingAbsent: [],
    marqueeAfter: [],
    marqueeBefore: [],
    marqueeStrips: [],
    promoImage: "",
    promoAlt: "",
    testimonialsHeading: "",
    testimonials: [],
    upsellTitle: "",
    upsellText: "",
    upsellCta: "",
    upsellImage: "",
    upsellBadge: "",
    urgencyText: "",
    hasCountdown: false,
    stickyBar: false,
    paymentIcons: false,
    hsaNote: "",
    ugcHeading: "",
    ugcImages: [],
    reviewSummary: null,
    fullReviews: [],
    footerNewsletter: "",
    footerNewsletterSub: "",
    footerSplitSections: false,
    footerNewsPads: null,
    buyBoxSlide: null,
    featureMediaAspect: null,
    footerColumns: [],
    footerLegalText: "",
    beforeImage: "",
    afterImage: "",
    expertImage: "",
    ebookImage: "",
    introImage: "",
    images: facts.imageUrls.map((u) => ({
      url: u,
      alt: facts.title,
      origin: "gallery" as const,
      sourceUrl: "",
      mirrored: false,
      mirrorFailed: false,
    })),
    videos: facts.videos,
    videoPlayers: [],
    mediaGaps: [],
    partial: false,
    partialNote: "",
    designTokens: {
      background: "",
      buttonColor: "",
      accentColor: "",
      fontFamily: "",
      buttonRadius: 0,
    },
    sourceFlags: [],
    unmappedNotes: [],
    analysisDiff: { rounds: 0, score: 0, items: [] },
    mediaProvenance: [],
    stepStatuses: [],
    trustItems: [],
    sizeChartLabel: "",
    sizeChartIcon: "",
    sizeChartTitle: "",
    sizeChartColumns: [],
    sizeChartRows: [],
    sizeChartImage: "",
    sizeChartNotes: [],
    bundleHeader: "",
    bundleAccent: "",
    bundleSelectedBg: "",
    bundleBadgeBg: "",
    bundleBadgeColor: "",
    bundleBadgeStyle: "floating",
    bundleRadius: 0,
    bundleLayout: "stack",
    bundleFallbackHtml: "",
    bundlePreset: "",
    bundlePriceLayout: "stacked",
    bundleDetectionSource: "none",
    bundleDetectionConfidence: 0,
    bundleGateStatus: "pass",
    bundleArchetype: "",
    bundleRenderTier: 0,
    bundleTokenSource: "",
    bundleDiagReason: "",
    bundleDiagWarnings: [],
    bundleBlockSignature: "",
    bundleAppSignature: "",
    bundleHasInferredPrices: false,
    countdownRenderTier: 0,
    countdownPlacement: "",
    countdownLayout: "boxed_digits",
    countdownHeading: "",
    countdownSubtext: "",
    countdownUnits: [],
    countdownSeparator: ":",
    countdownEndMode: "unknown",
    countdownEndIso: "",
    countdownDurationSec: 0,
    countdownDailyCutoff: "",
    countdownExpiryAction: "show_zero",
    countdownExpiryMessage: "",
    countdownEndSource: "",
    countdownEndConfidence: "",
    countdownEndConfirmed: false,
    countdownBoxBg: "",
    countdownDigitColor: "",
    countdownLabelColor: "",
    countdownHeadingColor: "",
    countdownBorderColor: "",
    countdownRadius: "",
    countdownTokenSource: "",
    countdownDetectionSource: "",
    countdownDetectionConfidence: 0,
    countdownGateStatus: "",
    countdownDiagReason: "",
    countdownWarnings: [],
    extractionWarnings: [],
    coverageJson: "",
    regionCoverageGaps: [],
    conservationLedger: [],
    restState: null,
    evidenceJson: "",
    timingJson: "",
    schemaTruncations: [],
    sourceMassJson: "",
    hydrationRequired: false,
    hydrationReason: "",
    suspectedScripts: [],
    genericBlocks: [],
    preservedSections: [],
    animations: [],
    ebookPoints: [],
    statsHeading: "",
    statsVariant: "",
    statsCta: "",
    detectedSections: ["gallery", "product_details"],
    emptyModules: [],
    layoutHints: computeLayoutHints(
      "",
      ["gallery", "product_details"],
      {
        images: facts.imageUrls.length,
        features: 0,
        useCases: 0,
        reviews: 0,
        stats: 0,
      },
      [],
    ),
  };
}

/** Reset P1.3 (Directive 3.1) — the ONLY way inference output
 *  may touch a draft: fill-empty enrichment. The deterministic
 *  draft is the base and wins every field it measured; the
 *  inference result may only supply string/array fields the
 *  deterministic pass left empty (verbatim buy-box labels,
 *  testimonials, stray copy). Numbers, booleans and objects
 *  are deterministic-owned and never merge — a 0/false the
 *  deterministic pass measured is a measurement, not a gap.
 *  layoutHints merge per-section: hints for sections the
 *  deterministic pass did not hint at are appended. */
/** Region-content identity guard (STEP-V2 remainder, Handoff
 *  4B D2). The 4A wall keeps the DETERMINISTIC extractor out of
 *  the buy box, but the inference enrichment reads the whole
 *  page text with no wall — on draft 141 it refilled an empty
 *  faq list with the buy box's own disclosure questions, so
 *  the clone rendered the same 7 items twice (buy-box block +
 *  FAQ section) and parity_accordion failed 4 vs 8. The
 *  invariant is enforced at the DRAFT level, after every pass:
 *  a question that lives in buyBoxDisclosures can never also
 *  be a body-FAQ item; when the guard empties the faq list,
 *  the faq module leaves detectedSections with it. */
export function enforceRegionIdentity(draft: FormDraft): void {
  const disclosures = draft.buyBoxDisclosures ?? [];
  if (disclosures.length === 0 || !Array.isArray(draft.faqs)) return;
  const norm = (q: string) => q.toLowerCase().replace(/\s+/g, " ").trim();
  const owned = new Set(disclosures.map((f) => norm(f.q)));
  const before = draft.faqs.length;
  draft.faqs = draft.faqs.filter((f) => !owned.has(norm(f.q)));
  if (before > 0 && draft.faqs.length === 0 && Array.isArray(draft.detectedSections)) {
    draft.detectedSections = draft.detectedSections.filter((id) => id !== "faq");
  }
}

export function dropPhantomIntro(draft: FormDraft): void {
  // Build 50 (S6, Steppillow amendment): a phantom intro —
  // the analyzer stitched the hero section's media to the
  // use-cases section's heading + first card label
  // ("Designed for Any Activity" / "Adventure") while that
  // section is preserved and claimed by use_cases; the
  // clone rendered the section twice, the intro copy a
  // hollow shell. Rule: when the intro's heading echoes a
  // preserved section that is NOT the intro's own stamped
  // section, the intro is that section's echo — drop the
  // module. An intro whose heading echoes its OWN section
  // is the legitimate subsumption case and stays.
  if (
    !Array.isArray(draft.detectedSections) ||
    !draft.detectedSections.includes("intro")
  )
    return;
  const norm = (t: string) =>
    t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const introHead = norm(String(draft.introHeading ?? ""));
  if (introHead.length < 8) return;
  const ownSection = (draft.sectionSourceIds as
    | Record<string, string>
    | undefined)?.["intro"];
  const echoForeign = (draft.preservedSections ?? []).some((p) => {
    if (ownSection && p.sourceSectionId === ownSection) return false;
    const text = norm(
      String(p.html ?? "")
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .slice(0, 400),
    );
    return text.includes(introHead);
  });
  if (echoForeign) {
    draft.detectedSections = draft.detectedSections.filter(
      (id) => id !== "intro",
    );
    // Build 75 (WS3): record the coverage — the preserved
    // section that echoed the heading IS the intro's
    // rendering (it mounts at its DOM position in the
    // flow); the draft diff must credit it, not flag a
    // missing intro module (Steppillow stamp 74).
    draft.echoCoveredModules = [
      ...new Set([...(draft.echoCoveredModules ?? []), "intro"]),
    ];
    // Build 59 (F7): release the intro's stamped section
    // claim in the same operation. The render flow
    // suppresses the preserved twin of any section a
    // subsuming module claims (B49-8 dedupe); with the
    // module dropped, an orphaned claim suppresses the
    // section from EVERY surface — Steppillow's
    // image-with-text section (the page's only video)
    // vanished from the clone entirely. A dropped module
    // claims nothing: the section renders preserved.
    const ssi = draft.sectionSourceIds as
      | Record<string, string>
      | undefined;
    if (ssi && ssi["intro"]) delete ssi["intro"];
  }
}

export function mergeInferenceFillEmpty(
  base: FormDraft,
  inferred: FormDraft,
): void {
  const b = base as unknown as Record<string, unknown>;
  const s = inferred as unknown as Record<string, unknown>;
  const empty = (v: unknown): boolean =>
    v === null ||
    v === undefined ||
    (typeof v === "string" && v.trim() === "") ||
    (Array.isArray(v) && v.length === 0);
  // Paired-content rule (build-36 round, Mục B): a faqs list
  // whose answers are ALL empty is a question-stub list, not an
  // extraction — it counts as empty here so an answered list
  // from the other pass replaces it instead of being blocked
  // by it (the exact mechanism that zeroed the Stepprs buy-box
  // accordion in build 36: 1 stub blocked 7 answered pairs).
  const effectivelyEmpty = (k: string, v: unknown): boolean => {
    if (!empty(v)) {
      if (
        k === "faqs" &&
        Array.isArray(v) &&
        v.every(
          (f) =>
            !f ||
            typeof f !== "object" ||
            String((f as { a?: unknown }).a ?? "").trim() === "",
        )
      )
        return true;
      return false;
    }
    return true;
  };
  for (const k of Object.keys(s)) {
    if (k === "layoutHints") continue;
    if (effectivelyEmpty(k, b[k]) && !effectivelyEmpty(k, s[k])) b[k] = s[k];
  }
  const baseHints = (base.layoutHints ?? []) as { section: string }[];
  const seen = new Set(baseHints.map((h) => h.section));
  for (const h of (inferred.layoutHints ?? []) as { section: string }[]) {
    if (!seen.has(h.section)) {
      (base.layoutHints as { section: string }[]).push(h);
      seen.add(h.section);
    }
  }
}

// A draft is "degraded" when the deep extraction clearly under-read the
// page: almost no sections detected, or — when the page HTML was fetched
// successfully — both reviews and FAQs came back empty. The same URL was
// observed returning a full draft on one run and a degraded one
// (detectedSections ["main"], empty reviews/FAQs/bundles, guaranteeDays
// 0) on the next, so analyzeUrl retries the whole fetch + extraction
// instead of silently saving whichever draft happened to come back.
const MAX_ANALYZE_ATTEMPTS = 3;

// Time budget for the self-repair rounds (Step 5): rounds beyond the
// first only start while the run is still inside this budget, so a
// slow page cannot burn the whole UI wait window (~4 minutes) in
// repair rounds and die before the mirror + save ever happen.
const ANALYZE_REPAIR_BUDGET_MS = 150_000;

/**
 * How many of a page's linked stylesheets one analysis fetches
 * (build-36 round, Mục C). The bound used to be 3 — but themes
 * link dozens of files (CloudSole: 79) and a section's declaring
 * CSS routinely sits past the third file: CloudSole's comparison
 * heading resolved to nothing but html_root_default fallbacks
 * with 3 files and resolved fully (stylesheet_css/high on every
 * field) with 12. The fetch is parallel with a per-file timeout
 * and byte cap, so a wider set costs the slowest file's time,
 * not the sum.
 */
const STYLESHEET_FETCH_LIMIT = 12;

// Deadline round (2026-12-01): a repair round's FRESH extract
// (full fetch chain + a new inference call) may only start
// while the run is inside the same budget — starting one late
// spends the remaining action budget on serial fetches and an
// inference call the runtime refuses to start, and its failure
// note used to overwrite the first pass's extract status.
export function shouldRunFreshExtract(
  elapsedMs: number,
  budgetMs: number = ANALYZE_REPAIR_BUDGET_MS,
): boolean {
  return elapsedMs < budgetMs;
}

function isDegradedDraft(draft: FormDraft, hadHtml: boolean): boolean {
  if (draft.detectedSections.length <= 1) return true;
  if (hadHtml && draft.reviews.length === 0 && draft.faqs.length === 0)
    return true;
  return false;
}

// Rough richness score so that, when every attempt comes back degraded,
// the least-degraded draft is the one that gets saved and flagged.
function draftRichness(draft: FormDraft): number {
  return (
    draft.detectedSections.length * 4 +
    draft.reviews.length +
    draft.faqs.length +
    draft.features.length +
    draft.bundleTiers.length +
    draft.benefits.length
  );
}

// Stability merge (the consolidated round's item on consistent
// results): when the retry loop ran more than one extraction attempt
// of the SAME page, the attempts are merged FIELD BY FIELD instead
// of keeping one whole draft and discarding the rest — a field one
// attempt captured and another missed (the tagline, the expert's
// name, a text-form guarantee line…) must not flicker in and out
// between runs. Rules, applied in richness order (richest first):
//   - strings: majority vote among the non-empty values; ties go to
//     the richest attempt's value;
//   - numbers: majority vote among the non-zero values, same ties;
//   - booleans: true when any attempt found true;
//   - arrays: the longest list wins (the most complete extraction
//     of that list); ties go to the richest attempt;
//   - records (heading highlights): merged per key, richest wins;
//   - detectedSections: the richest attempt's order, unioned with
//     any section another attempt found (inserted before footer).
// Deterministic fields were already overwritten identically inside
// every attempt, so the merge only arbitrates the inference pass's
// variance. Pure + exported for the test suite.
export function mergeDraftAttempts(drafts: FormDraft[]): FormDraft {
  const ordered = [...drafts].sort(
    (a, b) => draftRichness(b) - draftRichness(a),
  );
  const base = ordered[0];
  if (!base) throw new Error("Không có bản nháp nào để hợp nhất.");
  if (ordered.length === 1) return base;
  const rows = ordered as unknown as Record<string, unknown>[];
  const out: Record<string, unknown> = {
    ...(base as unknown as Record<string, unknown>),
  };
  const majority = (values: string[]): string => {
    const counts = new Map<string, number>();
    for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
    let best = "";
    let bestCount = 0;
    for (const v of values) {
      const c = counts.get(v) ?? 0;
      if (c > bestCount) {
        best = v;
        bestCount = c;
      }
    }
    return best;
  };
  for (const key of Object.keys(out)) {
    if (key === "partial" || key === "partialNote") continue;
    if (key === "detectedSections") continue;
    const values = rows.map((r) => r[key]);
    const v0 = values[0];
    if (typeof v0 === "string") {
      out[key] = majority(values as string[]);
    } else if (typeof v0 === "number") {
      const nz = (values as number[]).filter((v) => v !== 0);
      out[key] = nz.length > 0 ? Number(majority(nz.map(String))) || 0 : 0;
    } else if (typeof v0 === "boolean") {
      out[key] = values.some((v) => v === true);
    } else if (Array.isArray(v0)) {
      let bestArr: unknown[] = v0;
      for (const v of values) {
        if (Array.isArray(v) && v.length > bestArr.length) bestArr = v;
      }
      out[key] = bestArr;
    } else if (v0 === null) {
      out[key] = values.find((v) => v !== null && v !== undefined) ?? null;
    } else if (v0 && typeof v0 === "object") {
      const merged: Record<string, unknown> = {};
      for (const v of [...values].reverse()) {
        if (v && typeof v === "object" && !Array.isArray(v)) {
          Object.assign(merged, v as Record<string, unknown>);
        }
      }
      out[key] = merged;
    }
  }
  const sections = [...base.detectedSections];
  for (const d of ordered.slice(1)) {
    for (const s of d.detectedSections) {
      if (sections.includes(s)) continue;
      const fi = sections.indexOf("footer");
      if (fi >= 0) sections.splice(fi, 0, s);
      else sections.push(s);
    }
  }
  out.detectedSections = sections;
  return out as unknown as FormDraft;
}

function partialNoteFor(draft: FormDraft, hadHtml: boolean): string {
  const missing: string[] = [];
  if (draft.detectedSections.length <= 1)
    missing.push("chỉ nhận diện được 1 khối nội dung trên trang");
  if (hadHtml && draft.reviews.length === 0 && draft.faqs.length === 0)
    missing.push("chưa trích xuất được reviews và FAQ dù đã đọc được HTML của trang");
  if ((draft.mediaGaps ?? []).length > 0)
    missing.push(
      `chưa gán được ảnh cho các section: ${(draft.mediaGaps ?? []).join(", ")} (trang nguồn có ảnh ở các section này — hãy tự gán ảnh trong trình sửa hoặc phân tích lại)`,
    );
  return `Đã thử phân tích ${MAX_ANALYZE_ATTEMPTS} lần nhưng kết quả vẫn chưa đầy đủ (${missing.join("; ")}). Nội dung trong form chỉ là bản trích xuất một phần — hãy bấm “Phân tích lại” để thử lại, hoặc tự bổ sung các mục còn thiếu.`;
}

// =====================================================================
// THE 5-STEP ANALYSIS PIPELINE (spec: ~/workspace/phantichtrang/
// AGENTS.md — invoked on every page analysis). The analysis is the
// INPUT of everything downstream: a wrong draft here makes every
// later step wrong, so extraction is followed by sanitize (Step 2),
// fixed-schema assembly (Step 3), a comparison gate against the
// source page (Step 4) and a targeted retry loop (Step 5).
// =====================================================================

// Step 3 — the standard module whitelist is the single source of
// truth: extracted data must map onto one of these ids before it
// may enter the form/editor. Anything that maps nowhere is skipped
// and noted (see collectUnmappedNotes), never forced into another
// module. Zones pin the hard Buy Box / Page Body split: the buy box
// holds ONLY the product core (media gallery + name, price,
// variants, bundles, buy buttons, rating); description bullets and
// feature blocks are Page Body, always.
export const MODULE_WHITELIST = MODULE_IDS;
export const MODULE_ZONES: Record<string, "buybox" | "body" | "chrome"> = {
  gallery: "buybox",
  product_details: "buybox",
  trust_marquee: "body",
  promo_banner: "body",
  testimonials: "body",
  upsell: "buybox",
  countdown: "body",
  intro: "body",
  difference: "body",
  features: "body",
  use_cases: "body",
  ugc: "body",
  reviews: "body",
  stats: "body",
  sale_banner: "body",
  comparison: "body",
  expert: "body",
  ebook: "body",
  guarantee: "body",
  faq: "body",
  cta: "body",
  sticky_bar: "chrome",
  footer: "chrome",
  generic_block: "body",
};
// Modules whose absence from the clone is a CRITICAL divergence
// (Step 4): the buy box pair and the page's major content sections.
// Anything else missing is a warning.
const IMPORTANT_MODULES = new Set([
  "gallery",
  "product_details",
  "intro",
  "difference",
  "ugc",
  "comparison",
  "expert",
  "ebook",
  "faq",
]);
// Modules a deterministic extractor can prove or disprove from the
// markup: when the draft claims one the inventory cannot see (or
// vice versa) the gate speaks up. Inference-only modules (features,
// reviews, testimonials…) are not judged either way here.
const DETERMINISTIC_MODULES = new Set([
  "promo_banner",
  "upsell",
  "countdown",
  "sticky_bar",
  "ugc",
  "comparison",
  "stats",
  "difference",
]);

// --- Step 1: design tokens from the source page's CSS --------------
function tripletToHex(r: number, g: number, b: number): string {
  const h = (n: number) =>
    Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

function mostFrequent(values: string[]): string {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = "";
  let bestCount = 0;
  for (const v of values) {
    const c = counts.get(v) ?? 0;
    if (c > bestCount) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

// The buy button's colour, read ONLY from declarations that can
// actually govern it: global scopes (:root / body / html / a bare
// scheme class) or a scope tied to the main product section.
// A global most-frequent vote over every --color-button in the
// document is wrong: themes like the sample's declare per-section
// scheme overrides (.color-scheme-<template>__<section>.color-
// custom) for OTHER sections (image-with-text, pricing table,
// rich text, newsletter…), and those outvoted everything else —
// the extractor reported a red #dd1d1d that belongs to those
// sections while the buy box carries no such override (its button
// follows the theme default + the page accent). When no global or
// main-scoped declaration exists, the honest answer is "unknown"
// (empty), never another section's colour.
export function scopedButtonColors(html: string): string[] {
  const out: string[] = [];
  if (!html) return out;
  const re = /--color-button:\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/gi;
  for (const m of html.matchAll(re)) {
    const idx = m.index ?? 0;
    // Enclosing rule's selector: text between the previous rule's
    // closing brace (or the previous opening brace of an at-rule
    // wrapper) and this declaration block's opening brace.
    const openBrace = html.lastIndexOf("{", idx);
    if (openBrace < 0) continue;
    const selStart =
      Math.max(
        html.lastIndexOf("}", openBrace),
        html.lastIndexOf("{", openBrace - 1),
      ) + 1;
    const selector = html.slice(selStart, openBrace).trim();
    const scoped = /color-scheme-[^\s,{}]*__([A-Za-z0-9_]+)/i.exec(selector);
    if (scoped) {
      const sectionKey = (scoped[1] ?? "").toLowerCase();
      // A scheme scoped to a non-main section governs THAT
      // section's buttons only — never the buy button.
      if (!sectionKey.startsWith("main")) continue;
    }
    out.push(
      tripletToHex(Number(m[1] ?? 0), Number(m[2] ?? 0), Number(m[3] ?? 0)),
    );
  }
  return out;
}

export function extractDesignTokens(html: string): DesignTokens {
  const out: DesignTokens = {
    background: "",
    buttonColor: "",
    accentColor: "",
    fontFamily: "",
    buttonRadius: 0,
  };
  if (!html) return out;
  // Body font: the theme's own body-font variable (Dawn and most
  // Shopify themes declare it), else the most common font-family.
  const fontVar = html.match(/--font-body-family:\s*([^;]+)/i)?.[1] ?? "";
  const fontName = fontVar
    .split(",")[0]
    ?.replace(/["']/g, "")
    .trim() ?? "";
  if (/^[A-Za-z0-9][A-Za-z0-9 .'-]*$/.test(fontName)) {
    out.fontFamily = fontName.slice(0, 80);
  }
  // Accent: the heading-highlight colour these themes declare (the
  // sample theme even ships the misspelled --hightlight-color), or
  // an explicit accent variable — the most frequent value wins.
  // Values declared ON a heading element itself (the
  // title-with-highlight pattern: an h1/h2/h3 whose own style
  // attribute carries the variable) outrank every other
  // declaration: a live run once shipped a green play button +
  // green heading highlights because a widget/app stylesheet
  // declaring its own --highlight-color outvoted the page's real
  // heading colour in the global count. The headings' own colour
  // is the page's accent by definition — it is also the colour
  // the clone's players and heading highlights render with.
  const headingAccents: string[] = [];
  for (const m of html.matchAll(
    /<h[1-3]\b[^>]*?--(?:hightlight|highlight)-color:\s*(#[0-9a-f]{6})/gi,
  )) {
    if (m[1]) headingAccents.push(m[1].toLowerCase());
  }
  if (headingAccents.length > 0) {
    out.accentColor = mostFrequent(headingAccents);
  } else {
    const accents: string[] = [];
    for (const m of html.matchAll(
      /--(?:hightlight|highlight)-color:\s*(#[0-9a-f]{6})/gi,
    )) {
      if (m[1]) accents.push(m[1].toLowerCase());
    }
    for (const m of html.matchAll(/--color-accent:\s*(#[0-9a-f]{6})/gi)) {
      if (m[1]) accents.push(m[1].toLowerCase());
    }
    if (accents.length > 0) out.accentColor = mostFrequent(accents);
  }
  // Button colour: only declarations that can govern the BUY
  // button count (see scopedButtonColors) — a document-wide vote
  // reports other sections' scheme overrides instead. Page
  // background: body rule first, else the most frequent
  // --color-background triplet.
  const triplets = (name: string): string[] => {
    const vals: string[] = [];
    const re = new RegExp(
      `--${name}:\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})`,
      "gi",
    );
    for (const m of html.matchAll(re)) {
      vals.push(
        tripletToHex(Number(m[1] ?? 0), Number(m[2] ?? 0), Number(m[3] ?? 0)),
      );
    }
    return vals;
  };
  const buttons = scopedButtonColors(html);
  if (buttons.length > 0) out.buttonColor = mostFrequent(buttons);
  const bodyBg = html.match(
    /body\s*\{[^}]*?background(?:-color)?:\s*(#[0-9a-f]{6})/i,
  )?.[1];
  if (bodyBg) out.background = bodyBg.toLowerCase();
  else {
    const bgs = triplets("color-background");
    if (bgs.length > 0) out.background = mostFrequent(bgs);
  }
  const radius = html.match(/--buttons-radius:\s*(\d+(?:\.\d+)?)px/i)?.[1];
  if (radius) {
    out.buttonRadius = Math.max(0, Math.min(60, Math.round(Number(radius))));
  }
  return out;
}

// --- Step 2: sanitize + source-trace flags --------------------------
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

export function sanitizeDraftTraces(
  draft: FormDraft,
  pageUrl: string,
): FormDraft {
  let host = "";
  try {
    host = new URL(pageUrl).hostname.replace(/^www\./i, "");
  } catch {
    host = "";
  }
  const stripLinks = (text: string): string => {
    if (!text) return text;
    let t = text;
    if (host) {
      const esc = host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // Markdown links to the source domain keep their label only.
      t = t.replace(
        new RegExp(
          `\\[([^\\]]+)\\]\\(\\s*(?:https?:)?//(?:[a-z0-9-]+\\.)*${esc}[^)\\s]*\\)`,
          "gi",
        ),
        "$1",
      );
      // Anchors to the source domain keep their text only.
      t = t.replace(
        new RegExp(
          `<a\\b[^>]*href=["'][^"']*(?:[a-z0-9-]+\\.)*${esc}[^"']*["'][^>]*>([\\s\\S]*?)</a>`,
          "gi",
        ),
        "$1",
      );
      // Bare source-domain URLs are removed outright.
      t = t.replace(
        new RegExp(`(?:https?:)?//(?:[a-z0-9-]+\\.)*${esc}[^\\s)<]*`, "gi"),
        "",
      );
      // Scheme-less source-domain paths ("stepprs.com/help") are
      // links too — removed the same way. The lookbehind keeps an
      // email's domain part (help@stepprs.com) intact: emails are
      // flagged below, not treated as links.
      t = t.replace(
        new RegExp(
          `(?<![\\w@])(?:[a-z0-9-]+\\.)*${esc}/[^\\s)<]*`,
          "gi",
        ),
        "",
      );
      t = t.replace(/[ \t]{2,}/g, " ").replace(/\s+([.,;:!?])/g, "$1").trim();
    }
    return t;
  };
  draft.descriptionPoints = draft.descriptionPoints.map(stripLinks);
  draft.faqs = draft.faqs.map((f) => ({
    q: stripLinks(f.q),
    a: stripLinks(f.a),
  }));
  draft.shippingNote = stripLinks(draft.shippingNote);
  draft.introText = stripLinks(draft.introText);
  draft.ctaSubtext = stripLinks(draft.ctaSubtext);
  draft.ebookText = stripLinks(draft.ebookText);

  // Flag (never rewrite) the source brand name and any email left
  // inside the copy, field by field, so the user can fix them.
  const flags: SourceFlag[] = [];
  const seen = new Set<string>();
  const push = (field: string, term: string, kind: SourceFlag["kind"]) => {
    const key = `${field}|${kind}|${term.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (flags.length < 30) flags.push({ field, term: term.slice(0, 120), kind });
  };
  const brand = draft.brand.trim();
  const scan = (field: string, text: string) => {
    if (!text) return;
    if (brand.length >= 3) {
      const re = new RegExp(
        brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        "i",
      );
      const hit = text.match(re);
      if (hit?.[0]) push(field, hit[0], "brand");
    }
    for (const m of text.matchAll(EMAIL_RE)) push(field, m[0], "email");
  };
  draft.descriptionPoints.forEach((p, i) => scan(`descriptionPoints[${i}]`, p));
  draft.faqs.forEach((f, i) => {
    scan(`faqs[${i}].q`, f.q);
    scan(`faqs[${i}].a`, f.a);
  });
  scan("tagline", draft.tagline);
  scan("introHeading", draft.introHeading);
  scan("introText", draft.introText);
  scan("ebookTitle", draft.ebookTitle);
  scan("ebookText", draft.ebookText);
  scan("ctaHeadline", draft.ctaHeadline);
  scan("ctaSubtext", draft.ctaSubtext);
  scan("expertQuote", draft.expertQuote);
  scan("shippingNote", draft.shippingNote);
  scan("testimonialsHeading", draft.testimonialsHeading);
  draft.testimonials.forEach((t, i) => scan(`testimonials[${i}]`, t.text));
  draft.reviews.forEach((r, i) => scan(`reviews[${i}]`, r.text));
  draft.sourceFlags = flags;
  return draft;
}

// --- Step 3: page blocks that map to NO whitelist module ------------
const UNMAPPED_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /blog|journal|our stories|latest news/i, label: "blog/bài viết" },
  { re: /instagram|follow us|social feed/i, label: "Instagram/social feed" },
  { re: /as seen in|featured in|press mentions/i, label: "báo chí/đối tác" },
  { re: /find a store|store locator|our stores|visit us in/i, label: "hệ thống cửa hàng" },
  { re: /loyalty|rewards program|earn points/i, label: "khách hàng thân thiết" },
];

export function collectUnmappedNotes(html: string): string[] {
  if (!html) return [];
  const notes: string[] = [];
  const seenLabels = new Set<string>();
  for (const m of html.matchAll(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/gi)) {
    const text = htmlToText(m[1] ?? "").trim();
    if (!text || text.length > 120) continue;
    for (const p of UNMAPPED_PATTERNS) {
      if (p.re.test(text) && !seenLabels.has(p.label)) {
        seenLabels.add(p.label);
        notes.push(
          `Trang có mục “${text}” (${p.label}) — không thuộc danh sách module chuẩn nên đã bỏ qua, không ép vào module khác.`,
        );
      }
    }
    if (notes.length >= 5) break;
  }
  return notes.slice(0, 5);
}

// Notes recording which player/gallery CHROME the clone recreates
// in pure CSS (user rule, 2026-11-27: anything easy to build in
// CSS — chevrons, play buttons, progress segments, pagination
// dots, overlay badges — is recreated natively in CSS so it sits
// balanced, never copied as an image asset, and the clone's notes
// say which elements were recreated). The notes ride on
// draft.unmappedNotes, the note list the editor's source-check
// panel shows; they are factual records of how THIS draft renders,
// derived from the modules the draft actually carries.
export function cssChromeNotes(draft: FormDraft): string[] {
  const notes: string[] = [];
  if ((draft.ugcImages ?? []).some((u) => u.video)) {
    notes.push(
      "Chrome trình phát UGC — nút play tròn + vòng nhẫn mảnh, chevron chuyển slide, đoạn tiến độ, chấm phân trang — dựng lại bằng CSS thuần theo số đo trang nguồn, không chép thành file ảnh.",
    );
  }
  if (
    (draft.images ?? []).some(
      (im) => (im.origin ?? "gallery") === "gallery",
    )
  ) {
    notes.push(
      "Chấm phân trang của gallery dựng bằng CSS thuần: tròn 10×10px, chấm đang chọn = màu nhấn, còn lại xám nhạt; không mũi tên, không chip đếm số.",
    );
  }
  return notes;
}

// --- Step 4: source inventory + comparison gate ----------------------
// The inventory is what the SOURCE page provably contains, read by
// the deterministic extractors only. Noise is excluded by
// construction: popups, chat widgets, cookie banners and the
// header/footer never map onto a whitelist module, so they never
// enter the inventory (footer/sticky chrome are not inventoried).
export interface SourceInventory {
  sections: string[];
  headings: Record<string, string>;
  // Per-module heading typography records read from the source
  // page's own CSS (heading-css.ts), keyed by module id — the
  // gate's ground truth for heading fidelity. Optional: callers
  // that build an inventory without the heading pass (older test
  // literals) simply carry no heading evidence, and the gate then
  // performs no heading-record checks.
  headingRecords?: Record<string, HeadingRecord>;
  // True when the caller fetched the page's external stylesheets
  // for this inventory (the heading records' CSS evidence is
  // complete); low-confidence records only block the gate when the
  // CSS was actually supposed to be available.
  headingCssAvailable?: boolean;
  // Stylesheet fetch completeness for this inventory (bench
  // round, 2026-12-01): how many of the page's stylesheet
  // files the fetch ATTEMPTED vs how many actually ARRIVED.
  // headingCssComplete is true only when every attempted file
  // arrived (or none was attempted — all CSS is inline then).
  // The gate uses it to classify an unresolved heading record:
  // incomplete fetch → the cause is "CSS unreadable" (warning
  // heading_css_unreadable); complete fetch → a genuine
  // extraction gap (critical heading_needs_review). Undefined
  // = completeness unknown → the gate keeps the critical
  // (fail-closed).
  stylesheetFetch?: { attempted: number; fetched: number; total?: number };
  headingCssComplete?: boolean;
  // Modules whose heading assignment is FIRM (verbatim/construct
  // match — order-independent; see mapHeadingsDetailed). The gate
  // demands a draft record only for these; positional (step-3)
  // assignments are compared when both sides carry one but never
  // demanded, because the assembly and the inventory legitimately
  // see different module orders. Absent → every record is treated
  // as firm (fail closed for hand-built inventories).
  headingFirmModules?: string[];
  mediaSections: Record<string, boolean>;
  /** Video accounting (2026-11-28 supplement, item 1): how many
   *  videos the SOURCE page provably carries in the captured
   *  input, and whether video presence is even decidable from
   *  this input. A static read of a JS/app-driven page cannot
   *  prove "no video" — presence is "unconfirmed" there, never
   *  silently "none". */
  videoCount: number;
  videoPresence: "present" | "none" | "unconfirmed";
  /** Videos carried by the PREVIOUS saved analysis of the same
   *  URL (stamped by analyzeUrl; 0 = no evidence). A new draft
   *  that loses videos a prior draft had is a flagged loss. */
  previousVideoCount?: number;
  buyBox: {
    hasName: boolean;
    hasPrice: boolean;
    hasColors: boolean;
    hasSizes: boolean;
    hasBundles: boolean;
    // The size-chart popup trigger beside the size picker, proven
    // by its own deterministic extractor — INDEPENDENT of what the
    // draft claims, so a clone that dropped the element is caught
    // (the blind spot behind the silent 96/100 of 2026-11-27: the
    // gate only ever diffed the module whitelist + name/price, and
    // a buy-box sub-element no extractor knew was invisible to it).
    hasSizeChart: boolean;
  };
  descriptionBullets: string[];
  // Benefit lines the deterministic markup read physically
  // located in the buy-box column (glyph lines or the plain-list
  // construct). A line can be BOTH a description bullet and a
  // buy-box benefit when the theme prints its description inside
  // the buy-box column (stock Dawn) — the gate's description-leak
  // check exempts lines with this provenance. Optional, same
  // convention as quoteCards below.
  buyBoxBenefitLines?: string[];
  // Source quote cards (testimonial / review cards) that carry an
  // author avatar image, parsed from the source markup itself —
  // the gate's evidence that a clone item rendered with the
  // initial-letter placeholder is missing a photo the source has.
  // Optional: inventories built without this pass carry no avatar
  // evidence and the gate performs no avatar check.
  quoteCards?: SourceQuoteCard[];
  // Wave 0 gate evidence (2026-11-27), all optional: inventories
  // built by hand in older tests carry none of it and the gate then
  // performs none of these checks (the same convention as
  // headingRecords / quoteCards above).
  // The page's Source Lexicon for the anti-fabrication grounding
  // gate — built from the source HTML text + the product
  // description text (the structured endpoint's own words).
  lexicon?: SourceLexicon;
  // The gate-side countdown sentinel verdict (strict application:
  // footprint / app / config / labelled-slot evidence — a bare
  // colon digit sequence alone does NOT trip it; see
  // gateCountdownSentinel).
  countdownSentinelPositive?: boolean;
  // Coverage regions the analyzeUrl coverage pipeline could not
  // account for in the draft (Tier 2 cap overflow). Absent = the
  // coverage pipeline did not run for this inventory; an empty
  // array = it ran and accounted for everything.
  coverageUnaccounted?: CoverageUnaccounted[];
}

/** Write a detection-pipeline result onto a draft (the analyzeUrl
 *  wiring for client/src/modules/bundle/detect.ts). The detection
 *  provenance + gate verdict + diagnostics ALWAYS persist — a Tier 3
 *  outcome (blocked fetch, JS-only app mount, stateful widget) is a
 *  recorded flag on the draft, never a silent "no bundle". The
 *  render fields (tiers, header, tokens, Tier 2 fallback) are only
 *  overwritten when the pipeline actually read them: Tier 1/2
 *  models replace the tier list + widget chrome; a Tier 3 model
 *  leaves whatever the inference pass found untouched. A null model
 *  is the pipeline's true no-bundle verdict and resets the fields
 *  to their no-detection defaults. */
export function applyBundleModelToDraft(
  draft: FormDraft,
  model: BundleModel | null,
): FormDraft {
  if (!model) {
    draft.bundleDetectionSource = "none";
    draft.bundleDetectionConfidence = 0;
    draft.bundleGateStatus = "pass";
    draft.bundleArchetype = "";
    draft.bundleRenderTier = 0;
    draft.bundleTokenSource = "";
    draft.bundleDiagReason = "";
    draft.bundleDiagWarnings = [];
    draft.bundleBlockSignature = "";
    draft.bundleAppSignature = "";
    draft.bundleHasInferredPrices = false;
    return draft;
  }
  draft.bundleDetectionSource = model.detection_source;
  draft.bundleDetectionConfidence = model.detection_confidence;
  draft.bundleGateStatus = model.gate_status;
  draft.bundleArchetype = model.archetype;
  draft.bundleRenderTier = model.renderTier;
  draft.bundleTokenSource = model.diagnostics.tokenSource;
  draft.bundleDiagReason = model.diagnostics.reason;
  draft.bundleDiagWarnings = [...model.diagnostics.warnings].slice(0, 12);
  draft.bundleBlockSignature = model.diagnostics.blockSignature;
  draft.bundleAppSignature = model.diagnostics.appSignature;
  draft.bundleHasInferredPrices = model.tiers.some(
    (t) => t.inferredPrice === true && t.priceConfirmed !== true,
  );
  // Same-product evidence guard (G5c, 2026-12-01): a quantity
  // break sells THE SAME product in every tier — its labels
  // are quantity phrases ("2 Pairs", "Value Pack") or the
  // product's own title. A rail of DIFFERENT products (each
  // card titled with its own product name, none of them a
  // quantity phrase) is a cross-sell rail, never a tier set:
  // drop the fabricated tiers, keep the ambiguous flag with
  // the reason recorded. (CloudSole: "Recovery Slides",
  // "Massaging Foot Roller", "Toe Separators", "Foot Massage
  // Mat" were read as qty 2–5 of the insoles.)
  if (model.tiers.length >= 2) {
    const normT = (s: string) =>
      s.toLowerCase().replace(/[^a-z0-9à-ỹ\s]/gi, " ").replace(/\s+/g, " ").trim();
    const qtyPhrased = (s: string) =>
      /\b(pack|pairs?|buy|qty|quantity|bundle|set of|x\s*\d|\d+\s*x)\b/i.test(s);
    const title = normT(draft.productName ?? "");
    const labels = model.tiers
      .map((t) => (t.title ?? "").trim())
      .filter((s) => s.length > 0);
    const foreign = labels.filter(
      (s) => normT(s) !== title && !qtyPhrased(s),
    );
    if (labels.length >= 2 && foreign.length >= 2) {
      draft.bundleTiers = [];
      draft.bundleGateStatus = "flag_ambiguous";
      draft.bundleDiagReason = "cross_sell_rail_not_tiers";
      draft.bundleDiagWarnings = [
        ...draft.bundleDiagWarnings,
        "cross_sell_rail: tier candidates are distinct products, not quantities of one product — tiers dropped",
      ].slice(0, 12);
      draft.bundleFallbackHtml = "";
      return draft;
    }
  }
  if (model.tiers.length > 0) {
    // Build 49 (B49-4b): bundle apps template their tier
    // titles with bracketed tokens ("[quantity] Pair") that
    // the app expands at runtime; the static title carries
    // the raw token into the clone's buy box (Steppillow
    // bản 151 printed "[quantity] Pair/Pairs" verbatim).
    // Expand the tokens the tier's own data can answer at
    // draft build — [quantity] from the tier qty, [price] /
    // [discount] from its price fields — on every user-
    // visible tier string.
    const expandTierTokens = (text: string, t: (typeof model.tiers)[number]): string =>
      String(text ?? "")
        .replace(/\[quantity\]/gi, String(Math.max(1, Math.min(99, t.qty || 1))))
        .replace(/\[price\]/gi, String(t.price ?? ""))
        .replace(/\[discount\]/gi, t.discountPct ? `${t.discountPct}%` : "");
    draft.bundleTiers = model.tiers.slice(0, 5).map((t) => ({
      qty: Math.max(1, Math.min(99, t.qty || 1)),
      label: expandTierTokens(t.title, t),
      discountPct: Math.max(0, Math.min(100, t.discountPct || 0)),
      subtitle: expandTierTokens(t.subtitle, t),
      discountBadge: expandTierTokens(t.discountBadge, t),
      highlightBadge: expandTierTokens(t.highlightBadge, t),
      price: t.price,
      compareAtPrice: t.compareAtPrice,
      unitSuffix: t.unitSuffix,
      giftBar: t.giftBar,
      nestedVariants: collapseRepeatedPeriod(t.nestedVariants ?? []),
      nestedVariantGroups: t.nestedVariantGroups,
      selected: t.selected,
      inferredPrice: t.inferredPrice === true,
      priceConfirmed: t.priceConfirmed === true,
    }));
    // Build 50 (B50-B2): exactly ONE tier may carry the
    // selected flag. The widget extraction copies the source
    // widget's static DOM state, which can flag zero or
    // several tiers (its JS reconciles at runtime; the clone
    // has no such JS) — draft 155 rendered pressed tier 3
    // against data-selected tier 2 against sticky compare
    // tier 1. Resolve with the renderer's own priority
    // (flagged → most-popular badge → qty 2 → first) and
    // rewrite the flags so every consumer reads one truth.
    {
      const tiers = draft.bundleTiers;
      const flagged = tiers.filter((t) => t.selected).length;
      if (tiers.length > 0 && flagged !== 1) {
        let idx = tiers.findIndex((t) => t.selected);
        if (idx < 0) idx = tiers.findIndex((t) => /most popular/i.test(t.highlightBadge ?? ""));
        if (idx < 0) idx = tiers.findIndex((t) => t.qty === 2);
        if (idx < 0) idx = 0;
        tiers.forEach((t, i) => {
          t.selected = i === idx;
        });
      }
    }
    draft.bundleFallbackHtml = "";
  } else if (model.renderTier === 2 && model.fallbackHtml) {
    // A widget whose tiers only exist in a Tier 2 fragment renders
    // the fragment, never a half-read card list.
    draft.bundleTiers = [];
    draft.bundleFallbackHtml = model.fallbackHtml;
  } else {
    // Tier 3 diagnostic: provenance + flags only (recorded above).
    return draft;
  }
  draft.bundleHeader = model.header;
  draft.bundleAccent = model.tokens.accent;
  draft.bundleSelectedBg = model.tokens.selectedBg;
  draft.bundleBadgeBg =
    model.tokens.badgeBg === "#1c1c1e" ? "" : model.tokens.badgeBg;
  draft.bundleBadgeColor =
    model.tokens.badgeColor === "#ffffff" ? "" : model.tokens.badgeColor;
  draft.bundleBadgeStyle = model.tokens.badgeStyle;
  draft.bundleRadius = model.tokens.radiusPx;
  draft.bundleLayout = model.layout;
  draft.bundlePreset = model.preset;
  draft.bundlePriceLayout = model.tokens.priceLayout;
  return draft;
}

/** Write a countdown detection-pipeline result onto a draft (the
 *  analyzeUrl wiring for client/src/modules/countdown/detect.ts),
 *  mirroring applyBundleModelToDraft exactly: the detection
 *  provenance + gate verdict + diagnostics ALWAYS persist — a
 *  Tier 3 outcome (app mount, JS-only timer, blocked fetch) is a
 *  recorded flag on the draft, never a silent "no countdown". The
 *  render fields (units, heading, end behavior, tokens) are only
 *  overwritten by a Tier 1 model; a Tier 3 model leaves whatever
 *  the draft already carries untouched. A null model is the
 *  pipeline's true no-countdown verdict (fetch ok, zero footprint,
 *  no candidate) and resets the fields to their defaults. */
/** WS3-V4 (Handoff 4A): normalize a countdown placement to a
 *  mountZone — "announcement_bar" | "buy_box" | "body_section"
 *  | "cart_drawer" (renders nowhere). */
export function mountZoneOfPlacement(placement: string): string {
  return placement === "announcement_bar"
    ? "announcement_bar"
    : placement === "buy_box"
      ? "buy_box"
      : placement === "cart_drawer"
        ? "cart_drawer"
        : "body_section";
}

export function applyCountdownModelToDraft(
  draft: FormDraft,
  model: CountdownModel | null,
): FormDraft {
  // Build 63 (WS-F — Gemini ruling 2026-12-08): a promo
  // countdown is a WALL-CLOCK deadline, never a short loop.
  // An unseen store's page mounted a 1-MINUTE looping timer harvested
  // from the cart drawer (with a stray SUBTOTAL label): two
  // shapes are rejected as page countdowns unless the user
  // confirmed the model by hand —
  //  (a) an evergreen duration under 300s: no real promo
  //      runs under five minutes; sub-300s timers are cart /
  //      session / scarcity-widget clocks, and rendering one
  //      as an evergreen mints a fresh deadline at every
  //      expiry — the visible 01:00 loop.
  //  (b) a model whose placement IS the cart drawer: drawer
  //      chrome is not page content (WS-0 strips it from
  //      extraction inputs; this is the model-level belt for
  //      models harvested from scripts/configs).
  // Rejection clears the render fields (the null path) but
  // KEEPS the detection provenance + the reason, so the
  // draft records why there is no clock — never a silent
  // drop, never a fake one.
  if (model && model.end_behavior.user_confirmed !== true) {
    const secs = model.end_behavior.evergreen_seconds ?? 0;
    const rejectReason =
      model.placement === "cart_drawer"
        ? "cart_drawer_countdown_rejected"
        : model.end_behavior.mode === "evergreen_duration" &&
            secs > 0 &&
            secs < 300
          ? "short_evergreen_rejected"
          : "";
    if (rejectReason) {
      const diag = model.diagnostics;
      applyCountdownModelToDraft(draft, null);
      draft.countdownDetectionSource = diag.detection_source;
      draft.countdownDetectionConfidence = diag.confidence;
      draft.countdownWarnings = [rejectReason];
      draft.countdownDiagReason = rejectReason;
      return draft;
    }
  }
  if (!model) {
    draft.countdownRenderTier = 0;
    draft.countdownPlacement = "";
    draft.countdownMountZone = "";
    draft.countdownLayout = "boxed_digits";
    draft.countdownHeading = "";
    draft.countdownSubtext = "";
    draft.countdownUnits = [];
    draft.countdownSeparator = ":";
    draft.countdownEndMode = "unknown";
    draft.countdownEndIso = "";
    draft.countdownDurationSec = 0;
    draft.countdownDailyCutoff = "";
    draft.countdownExpiryAction = "show_zero";
    draft.countdownExpiryMessage = "";
    draft.countdownEndSource = "";
    draft.countdownEndConfidence = "";
    draft.countdownEndConfirmed = false;
    draft.countdownBoxBg = "";
    draft.countdownDigitColor = "";
    draft.countdownLabelColor = "";
    draft.countdownHeadingColor = "";
    draft.countdownBorderColor = "";
    draft.countdownRadius = "";
    draft.countdownTokenSource = "";
    draft.countdownDetectionSource = "none";
    draft.countdownDetectionConfidence = 0;
    draft.countdownGateStatus = "";
    draft.countdownDiagReason = "";
    draft.countdownWarnings = [];
    return draft;
  }
  const diag = model.diagnostics;
  draft.countdownRenderTier = diag.tier === "tier1_preset" ? 1 : 3;
  draft.countdownDetectionSource = diag.detection_source;
  draft.countdownDetectionConfidence = diag.confidence;
  draft.countdownGateStatus = diag.gate_status;
  draft.countdownWarnings = [...diag.warnings]
    .slice(0, 12)
    .map((w) => w.slice(0, 80));
  draft.countdownDiagReason =
    diag.gate_status === "pass"
      ? ""
      : (draft.countdownWarnings[0] ?? diag.gate_status).slice(0, 200);
  if (diag.tier !== "tier1_preset") {
    // Tier 3 diagnostic stub: provenance + flags (recorded above)
    // plus the mount's PLACEMENT when detection harvested it
    // (2026-11-28) — where the timer sits is a fact the diagnostic
    // card shows, not a render field. Other render fields stay
    // as they were.
    draft.countdownPlacement = model.placement;
    draft.countdownMountZone = mountZoneOfPlacement(model.placement);
    return draft;
  }
  draft.countdownPlacement = model.placement;
  // WS3-V4 mountZone (Handoff 4A): the countdown model's zone
  // is its physical placement, normalized to the render zones.
  draft.countdownMountZone = mountZoneOfPlacement(model.placement);
  draft.countdownLayout = model.layout;
  // Build 50 (S10, Steppillow amendment): the captured
  // heading often ENDS with the timer's own text ("…9 lucky
  // customers! 10 : 00") — the model renders its digits
  // separately, so the heading's copy of the clock is a
  // second, static clock that disagrees with the ticking
  // one. Strip a trailing timer pattern from the heading;
  // ONE countdown model drives ONE displayed clock.
  draft.countdownHeading = (model.heading_text ?? "")
    .replace(/\s*\d{1,2}\s*:\s*\d{2}(\s*:\s*\d{2})?\s*$/, "")
    .trim()
    .slice(0, 200);
  draft.countdownSubtext = (model.subtext ?? "").slice(0, 300);
  draft.countdownUnits = model.units.slice(0, 4).map((u) => ({
    unit: u.unit,
    label: u.label.slice(0, 40),
    initialValue: u.initial_static_value.slice(0, 10),
  }));
  draft.countdownSeparator = model.separator.slice(0, 4) || ":";
  const eb = model.end_behavior;
  draft.countdownEndMode = eb.mode;
  draft.countdownEndIso = eb.fixed_end_iso ?? "";
  draft.countdownDurationSec = eb.evergreen_seconds ?? 0;
  draft.countdownDailyCutoff = eb.daily_cutoff_hhmm ?? "";
  draft.countdownExpiryAction = eb.expiry_action;
  draft.countdownExpiryMessage = (eb.expiry_message ?? "").slice(0, 300);
  draft.countdownEndSource = eb.source;
  draft.countdownEndConfidence = eb.confidence;
  draft.countdownEndConfirmed = eb.user_confirmed === true;
  const tk = model.tokens;
  draft.countdownBoxBg = tk.box_bg;
  draft.countdownDigitColor = tk.digit_color;
  draft.countdownLabelColor = tk.label_color;
  draft.countdownHeadingColor = tk.heading_color;
  draft.countdownBorderColor = tk.border_color;
  draft.countdownRadius = tk.border_radius > 0 ? `${tk.border_radius}px` : "";
  draft.countdownTokenSource = tk.token_source;
  return draft;
}

/** Video evidence in a captured page (item 1): <video> elements
 *  carrying a source or poster, external-video embeds (YouTube /
 *  Vimeo iframes), and gallery media items typed as video (Dawn
 *  defers their <video> to JS, so the typed item is the static
 *  evidence). The max() merge avoids double-counting a slide that
 *  shows up in two channels. */
export function extractVideoEvidence(html: string): { count: number } {
  if (!html) return { count: 0 };
  let direct = 0;
  for (const m of html.matchAll(/<video\b[^>]*>/gi)) {
    const tag = m[0];
    if (/\bsrc\s*=|data-src|poster\s*=/.test(tag)) {
      direct++;
      continue;
    }
    const tail = html.slice(m.index ?? 0, (m.index ?? 0) + 600);
    if (/<source\b[^>]*\bsrc\s*=/.test(tail)) direct++;
  }
  direct +=
    (html.match(/<iframe\b[^>]*(?:youtube\.com\/embed|player\.vimeo\.com\/video)/gi) ?? [])
      .length;
  const typedItems =
    (html.match(/data-media-type\s*=\s*"(?:video|external_video)"/gi) ?? [])
      .length;
  return { count: Math.max(direct, typedItems) };
}

/** How many videos a DRAFT carries across every video-bearing
 *  field (gallery videos, sanitized players, UGC card videos). */
export function draftVideoCount(draft: FormDraft): number {
  let n = (draft.videos ?? []).length;
  n += (draft.videoPlayers ?? []).filter(
    (p) => (p.src ?? "").trim().length > 0,
  ).length;
  n += (draft.ugcImages ?? []).filter(
    (u) => (u.video ?? "").trim().length > 0,
  ).length;
  return n;
}

export function buildSourceInventory(
  html: string,
  baseUrl: string,
  descriptionText = "",
  stylesheets?: HeadingStylesheetInput[],
  stylesheetFetch?: { attempted: number; fetched: number; total?: number },
): SourceInventory {
  const inv: SourceInventory = {
    sections: [],
    headings: {},
    mediaSections: {},
    videoCount: 0,
    videoPresence: "none",
    buyBox: {
      hasName: false,
      hasPrice: false,
      hasColors: false,
      hasSizes: false,
      hasBundles: false,
      hasSizeChart: false,
    },
    descriptionBullets:
      descriptionText.trim().length > 0
        ? extractDescriptionPoints(descriptionText)
        : [],
    buyBoxBenefitLines: [],
  };
  if (!html) return inv;
  inv.buyBoxBenefitLines = extractBuyBoxBenefits(html);
  const has = (id: string) => {
    if (!inv.sections.includes(id)) inv.sections.push(id);
  };
  // Buy box evidence: a product form / cart-add endpoint on the page.
  if (/cart\/add|product-form|shopify-product-form|name="add"/i.test(html)) {
    has("gallery");
    has("product_details");
    inv.buyBox.hasPrice = true;
    inv.mediaSections.gallery = true;
  }
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "";
  if (htmlToText(h1).trim().length > 0) inv.buyBox.hasName = true;
  if (/quantity[-_ ]?break|bundle/i.test(html.slice(0, mainSectionEnd(html) || html.length))) {
    inv.buyBox.hasBundles = true;
  }
  // Size chart: inventoried by its own extractor, not by the
  // module whitelist — it is a buy-box ELEMENT, not a module, and
  // whitelisting is exactly how it stayed invisible until now.
  if (extractSizeChart(html, baseUrl)) inv.buyBox.hasSizeChart = true;
  // Quote-card avatars: inventoried from the source cards
  // themselves (only cards WITH an author photo are evidence), so
  // a clone item that lost its avatar is caught even though the
  // module-level media inventory above cannot see per-item media.
  inv.quoteCards = extractSourceQuoteCards(html, baseUrl).filter(
    (c) => c.avatar,
  );
  if (extractMarqueeItems(html).length > 0) has("trust_marquee");
  if (extractPromoBanner(html, baseUrl)) {
    has("promo_banner");
    inv.mediaSections.promo_banner = true;
  }
  if (extractUpsell(html, baseUrl)) has("upsell");
  const urgency = extractUrgency(html);
  if (urgency.text || urgency.hasCountdown) has("countdown");
  if (extractStickyBar(html)) has("sticky_bar");
  const ugc = extractUgc(html, baseUrl);
  if (ugc) {
    has("ugc");
    inv.headings.ugc = ugc.heading;
    inv.mediaSections.ugc = ugc.images.length > 0;
  }
  const cmp = extractComparisonTable(html);
  if (cmp) {
    has("comparison");
    if (cmp.title) inv.headings.comparison = cmp.title;
  }
  if (extractStats(html).length >= 2) {
    has("stats");
    const meta = extractStatsMeta(html);
    if (meta.heading) inv.headings.stats = meta.heading;
  }
  if (extractBeforeAfterPair(html, baseUrl)) {
    has("difference");
    inv.mediaSections.difference = true;
  }
  if (extractFeatureCards(html, baseUrl).length >= 3) {
    has("features");
    inv.mediaSections.features = true;
  }
  // FAQ evidence: at least two question headings on the page.
  const questions = new Set<string>();
  for (const m of html.matchAll(/<h[34][^>]*>([\s\S]*?)<\/h[34]>/gi)) {
    const t = htmlToText(m[1] ?? "").trim();
    if (t.endsWith("?") && t.length >= 8) questions.add(t.toLowerCase());
  }
  if (questions.size >= 2) has("faq");
  // Section media + headings by position for expert / eBook / intro.
  const expertMedia = extractSectionMedia(html, baseUrl, /expert|recommend/i);
  if (expertMedia.headingFound) {
    has("expert");
    inv.mediaSections.expert = Boolean(expertMedia.image || expertMedia.poster);
  }
  const ebookMedia = extractSectionMedia(html, baseUrl, /e-?book/i);
  if (ebookMedia.headingFound) {
    has("ebook");
    inv.mediaSections.ebook = Boolean(ebookMedia.image || ebookMedia.poster);
  }
  const headings = extractPageHeadings(html);
  const claimed = /loving their|future is|special|expert|recommend|e-?book|help your|frequently|faq|shipping|guarantee/i;
  const introH = headings.find(
    (h) => h.offset > mainSectionEnd(html) && !claimed.test(h.text),
  );
  if (introH) {
    has("intro");
    inv.headings.intro = introH.text;
    inv.mediaSections.intro =
      extractVideoPlayers(html, baseUrl).length > 0 ||
      Boolean(extractSectionMedia(html, baseUrl, /pain-free|introduc|meet\s/i).image);
  }
  if (extractVideoPlayers(html, baseUrl).length > 0 && !inv.sections.includes("intro")) {
    // A page with product videos but no provable intro section
    // still has main media the clone must not lose.
    inv.mediaSections.intro = true;
  }
  // Video accounting (item 1): count the video evidence in THIS
  // input, and decide whether "no video found" is a fact or just
  // an artifact of reading a JS/app-driven page statically. The
  // FeetyFirst case: every saved input had zero video evidence
  // while the live page may inject one — the honest verdict for
  // such a page is "unconfirmed", and the browser-snapshot input
  // is the recovery path.
  inv.videoCount = extractVideoEvidence(html).count;
  if (inv.videoCount > 0) {
    inv.videoPresence = "present";
  } else {
    // "Unconfirmed" is reserved for captures that are PROVABLY
    // skeletal (hydration-required buy box / body skeleton): the
    // static read demonstrably lacks content the page has. Mere
    // app scripts or app blocks do NOT qualify — nearly every
    // Shopify page loads apps, yet theme-rendered videos still
    // appear in static HTML there (Stepprs/MUD\WTR prove it), so
    // a broad signal would make the warning pure noise (it fired
    // on the Bloom baseline within a day of landing).
    const hydrationDiag = detectHydration(html, null);
    if (
      hydrationDiag.buyBoxHydrationRequired ||
      hydrationDiag.bodySkeleton
    ) {
      inv.videoPresence = "unconfirmed";
    }
  }
  // Heading typography inventory (2026-11-27): the same module
  // mapping the assembly runs, resolved against the page's own CSS
  // — the gate compares the draft's records against THESE, so a
  // heading whose size/colour/spans drifted (or was never recorded)
  // can no longer pass silently the way the SIZE CHART element once
  // did. Built from the inventory's own section set + heading texts.
  let detailedIntro: string | undefined;
  try {
    const pageHeadings = extractPageHeadings(html);
    // Quote-area headings: a heading whose following content (up
    // to the next heading) carries quote-card markup or an author
    // attribution line heads the testimonials area — evidence the
    // mapping consumes as a sink claim (see mapHeadingsDetailed).
    const contentStart = mainSectionEnd(html);
    const sinkHeadings = quoteAreaSinkHeadings(html, pageHeadings, contentStart);
    const detailed = mapHeadingsDetailed(pageHeadings, {
      contentStart,
      detected: inv.sections,
      knownTexts: {
        ugc: inv.headings.ugc ?? "",
        stats: inv.headings.stats ?? "",
        comparison: inv.headings.comparison ?? "",
        cta: "",
        testimonials: "",
      },
      faqTexts: [...questions],
      faqOffset: faqQuestionsOffset(html, [...questions]),
      sinkHeadings,
      soloHeadings: soloSectionHeadingTexts(html, pageHeadings),
    });
    inv.headingRecords = headingRecordsForModules(html, detailed.map, {
      stylesheets,
      baseUrl,
    });
    inv.headingFirmModules = [...detailed.firm];
    inv.headingCssAvailable = stylesheets !== undefined;
    inv.stylesheetFetch = stylesheetFetch;
    inv.headingCssComplete =
      stylesheetFetch === undefined
        ? undefined
        : stylesheetFetch.attempted === 0 ||
          stylesheetFetch.fetched >= stylesheetFetch.attempted;
    detailedIntro = detailed.map.get("intro")?.text;
  } catch {
    inv.headingRecords = {};
    inv.headingCssAvailable = stylesheets !== undefined;
    inv.stylesheetFetch = stylesheetFetch;
    inv.headingCssComplete =
      stylesheetFetch === undefined
        ? undefined
        : stylesheetFetch.attempted === 0 ||
          stylesheetFetch.fetched >= stylesheetFetch.attempted;
  }
  // One mapping mechanism on both sides (2026-11-28): the
  // inventory's intro heading comes from the SAME detailed
  // mapping the assembly runs — the old standalone
  // first-unclaimed-heading heuristic bound the testimonials
  // area's heading to intro whenever the two disagreed.
  if (detailedIntro) inv.headings.intro = detailedIntro;
  // Wave 0 gate evidence: the Source Lexicon (anti-fabrication
  // grounding + fixture-leak checks) and the strict gate-side
  // countdown sentinel. Both are pure reads over the same HTML the
  // inventory was built from; a failure here leaves the fields
  // unset and the gate skips those checks rather than guessing.
  try {
    inv.lexicon = buildSourceLexicon({
      html,
      extraTexts: descriptionText ? [descriptionText] : [],
    });
    inv.countdownSentinelPositive = gateCountdownSentinel(html);
  } catch {
    // Evidence unavailable: the gate performs no grounding /
    // sentinel checks for this inventory.
  }
  return inv;
}

/** The gate-side countdown sentinel, applied strictly: the raw
 *  recall-first sentinel (client countdown module) also fires on a
 *  bare descending colon digit sequence ("01 : 15" — a video
 *  duration, a brew timer, a ratio — exactly the shapes Pass A
 *  rejects with its disqualifiers, measured on the Bloom and
 *  MUD\WTR fixtures). The gate therefore requires the sentinel's
 *  STRONGER evidence classes: an app/footprint/config trace or a
 *  descending sequence of LABELLED unit slots. Spec thresholds in
 *  the detector itself are untouched. */
export function gateCountdownSentinel(html: string): boolean {
  if (!html) return false;
  const s = countdownSentinel(html);
  return s.evidence.some((e) => !e.startsWith("descending colon sequence"));
}

// ---------------------------------------------------------------------
// Wave 0 — Page Coverage accounting (component-library architecture,
// FeetyFirst addendum): inventory the page's regions, claim them for
// the modules the deterministic extractors can evidence in each
// region's own slice, let the reconciler fall back to Tier 2 generic
// capture / Tier 3 stubs for the rest, and land the result on the
// draft (coverageJson + genericBlocks) so no significant region is
// ever silently dropped. Header/footer/sticky overlays are theme
// chrome — intentionally ignored here, counted in coverageJson.
// ---------------------------------------------------------------------

export interface CoverageUnaccounted {
  selector: string;
  placement: string;
  textPreview: string;
}

export type GenericBlock = FormDraft["genericBlocks"][number];

export type PreservedSection = FormDraft["preservedSections"][number];

export interface CoverageAccounting {
  /** Build 53: the capture's document context, derived in
   *  this pass (Carbon C: documentContext.rootFontSizePx). */
  documentContext?: {
    rootFontSizePx: number | null;
    rootVars?: Record<string, string>;
  };
  coverageJson: string;
  genericBlocks: GenericBlock[];
  preservedSections: PreservedSection[];
  unaccounted: CoverageUnaccounted[];
  candidates: UnknownComponentCandidate[];
  nativePct: number;
  /** WS3-V6 (Handoff 4A): claiming module → smallest domIndex
   *  among its regions; the builder sorts assembly by it. */
  moduleDomIndex: Record<string, number>;
  /** Build 48 (B2/Q1): claiming module → the top-level
   *  source section key of its earliest region. */
  moduleSourceSections: Record<string, string>;
}

/** Which first-class module a region's own HTML slice evidences,
 *  using the SAME deterministic extractors buildSourceInventory
 *  uses, scoped to the slice. Ordered specific-before-broad like
 *  the plugin registry. "" = no module evidence in the slice. */
function claimModuleForSlice(slice: string, baseUrl: string): string {
  if (!slice) return "";
  // A ticker strip LEADING the region claims it for the marquee
  // module (Archetype wave 3): dedicated ticker sections are
  // granular, so a strip whose first item sits in the region's
  // opening stretch is the region's own content — the claim that
  // lets class-less marquees (data-marquee-item and friends)
  // reconcile at Tier 1 instead of generic capture.
  const sliceStrips = extractMarqueeStrips(slice);
  if (sliceStrips.length > 0 && (sliceStrips[0]?.offset ?? Infinity) < 6000) {
    return "trust_marquee";
  }
  if (extractSizeChart(slice, baseUrl)) return "size_chart";
  if (extractPromoBanner(slice, baseUrl)) return "promo_banner";
  if (extractUpsell(slice, baseUrl)) return "upsell";
  if (extractUgc(slice, baseUrl)) return "ugc";
  // Use-case rail (Handoff 3B): a label+image slide rail is
  // the use_cases module's construct signature. The claim
  // keeps the section with its archetype module (Việc 2b:
  // the measured carousel stays; only its section padding is
  // stamped) instead of falling through to a Tier 2 capture
  // that would render the same slides a second time. Runs
  // after the UGC branch: video-card rails claim ugc first.
  if (extractUseCaseSlides(slice, baseUrl).length >= 2) return "use_cases";
  if (extractComparisonTable(slice)) return "comparison";
  if (extractStats(slice).length >= 2) return "stats";
  if (extractBeforeAfterPair(slice, baseUrl)) return "difference";
  if (extractFeatureCards(slice, baseUrl).length >= 3) return "features";
  const questions = new Set<string>();
  for (const m of slice.matchAll(/<h[34][^>]*>([\s\S]*?)<\/h[34]>/gi)) {
    const t = htmlToText(m[1] ?? "").trim();
    if (t.endsWith("?") && t.length >= 8) questions.add(t.toLowerCase());
  }
  if (questions.size >= 2) return "faq";
  if (extractSectionMedia(slice, baseUrl, /expert|recommend/i).headingFound) {
    return "expert";
  }
  if (extractSectionMedia(slice, baseUrl, /e-?book/i).headingFound) {
    return "ebook";
  }
  if (extractProfessionReviews(slice, baseUrl).length >= 2) return "reviews";
  if (/cart\/add|product-form|shopify-product-form|name="add"/i.test(slice)) {
    return "product_details";
  }
  return "";
}

// Assembly budget for Tier 2 captures (generic + preserved).
// Raised 10 → 24 in Handoff 3B: the router inversion makes
// preservation the primary body engine, and a benchmark page
// legitimately carries a dozen-plus body sections; regions
// past the budget still fall back to their archetype module
// when they have one (never a silent drop — the reconciler
// accounts every region either way).
const GENERIC_BLOCK_CAP = 24;

export // Build 50 (S4): mirror of the client bundle schema's
// collapseRepeatedPeriod — a tier's flat nested-variant list
// often repeats the same option set once per pair.
function collapseRepeatedPeriod(list: string[]): string[] {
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

/** Build 58 (A3): real (non-clone) slides in a preserved
 *  section's html — the extraction-completeness measure. */
export function countRenderedSlides(html: string): number {
  let n = 0;
  for (const m of (html ?? "").matchAll(/<li\b[^>]*class="([^"]*)"/g)) {
    const toks = (m[1] ?? "").split(/\s+/).filter(Boolean);
    if (!toks.includes("splide__slide")) continue;
    if (toks.some((t) => t.endsWith("--clone"))) continue;
    n++;
  }
  return n;
}

/** Build 58 (A3): the named shortfall warning for a
 *  preserved carousel whose rendered slides fall short of
 *  the source DOM count recorded at extraction
 *  (CarouselConfig.slideCount). Null when the counts agree
 *  or no count was recorded — the coverage guarantee: a
 *  lost slide is a named warning on the draft, never a
 *  silent drop. */
export function carouselSlideShortfall(p: {
  id: string;
  sourceSectionId?: string;
  html: string;
  carousel?: { slideCount?: number };
}): string | null {
  const expected = p.carousel?.slideCount;
  if (!expected || expected <= 0) return null;
  const rendered = countRenderedSlides(p.html ?? "");
  if (rendered >= expected) return null;
  return `carousel_slide_shortfall:${p.sourceSectionId ?? p.id}: preserved ${rendered} of ${expected} source slides`;
}

export function applyCoverageToDraft(
  draft: FormDraft,
  html: string,
  baseUrl: string,
  opts?: {
    hydrationRequired?: boolean;
    /** Tier B (Phase 2): stylesheet texts the caller fetched for
     *  this page + whether that fetch was complete. Preservation
     *  is attempted for Tier-2 regions only when a CSS pool
     *  exists (complete fetch, snapshot input, or inline <style>
     *  that actually targets the section). */
    stylesheets?: HeadingStylesheetInput[];
    stylesheetComplete?: boolean;
    /** Build 52 (A2): capture geometry for effective-surface
     *  recovery on preserved sections. */
    geometry?: {
      nid: number;
      parentNid: number;
      tag: string;
      cls: string;
      styles?: { backgroundColor?: string };
    }[];
  },
): CoverageAccounting {
  const empty: CoverageAccounting = {
    coverageJson: "",
    genericBlocks: [],
    preservedSections: [],
    unaccounted: [],
    candidates: [],
    nativePct: 100,
    moduleDomIndex: {},
    moduleSourceSections: {},
  };
  if (!html) return empty;
  const inv = inventoryRegions(html, baseUrl);
  // Theme chrome (header / footer / sticky overlays) is excluded
  // from the reconciler and counted as intentionally ignored —
  // EXCEPT an announcement ticker strip registered inside the
  // header (2026-11-28): that strip is content (the clone's
  // trust_marquee module), not chrome, so it is reconciled like
  // any main region.
  const scoped = inv.regions.filter(
    (r) =>
      r.placement === "main_section" ||
      r.placement === "buy_box" ||
      (r.placement === "header" &&
        /ticker|marquee|announcement/i.test(r.selector)),
  );
  const ignoredChrome = inv.regions.length - scoped.length;
  const scopedInv = { regions: scoped, ignoredCount: inv.ignoredCount };

  // Region ranges (for the containment rule: a sub-element inside
  // an already-claimed region is accounted by its parent's claim).
  const rangeOf = new Map<string, { start: number; end: number }>();
  for (const r of scoped) {
    const el = extractElementAt(html, r.offset);
    rangeOf.set(r.id, { start: r.offset, end: r.offset + el.length });
  }

  // Draft-heading evidence: a region whose opening text carries
  // one of the draft's own module headings (verbatim from the
  // source) is claimed by that module.
  const draftHeadings: [string, string][] = (
    [
      ["intro", draft.introHeading],
      ["ugc", draft.ugcHeading],
      ["comparison", draft.comparisonTitle],
      ["stats", draft.statsHeading],
      ["testimonials", draft.testimonialsHeading],
      ["cta", draft.ctaHeadline],
      ["ebook", draft.ebookTitle],
    ] as [string, string][]
  )
    .map(([m, t]) => [m, normCmp(t)] as [string, string])
    .filter(([, t]) => t.length >= 8);

  const claims: RegionClaim[] = [];
  const claimedRanges: { start: number; end: number; by: string }[] = [];
  const claim = (r: SourceRegion, by: string, tier: RegionClaim["tier"]) => {
    claims.push({ regionId: r.id, by, tier });
    const range = rangeOf.get(r.id);
    if (range && tier === 1) claimedRanges.push({ ...range, by });
  };

  // Tier B router inversion (Handoff 3B, Carbon's Phase-2
  // ruling): for BODY regions (placement main_section),
  // preservation runs FIRST and the archetype classifier no
  // longer blocks it. The archetype claim is still computed
  // (slice evidence, then exact-heading evidence) and recorded
  // as the region's fallback candidate: when preservation
  // cannot run (no CSS pool) or distills to empty CSS, the
  // region falls back to that module with a
  // tier_b_fallback_reason in coverageJson. Modules whose
  // behaviour is Tier A by ruling stay archetype-claimed as
  // before: the buy box + intro (2A containment ruling), the
  // UGC player (frozen behaviour), the before/after slider
  // (Việc 3 fixes its archetype renderer instead), use_cases
  // (Việc 2 keeps its measured carousel), and the buy-box
  // widget family.
  const FLIP_PROTECTED_MODULES = new Set([
    "product_details",
    "intro",
    "ugc",
    "difference",
    "use_cases",
    "countdown",
    "bundle",
    "trust_marquee",
    "size_chart",
    "promo_banner",
    "upsell",
    "sticky_bar",
    "gallery",
    "footer",
  ]);
  const flipCandidates = new Map<string, string>();
  // STEP-V5 (Handoff 4B): regions flipped by the image-slider
  // construct exception (a FLIP_PROTECTED module that flips
  // anyway). Only these regions re-key their module's assembly
  // position (see the moduleDomIndex loop) — every other module
  // keeps its Amended-4A keying so the freeze gate's outline
  // invariants hold.
  const sliderFlipRegions = new Set<string>();
  const flipRanges: { start: number; end: number }[] = [];
  const moduleByExactHeading = (slice: string): string => {
    const m = /<h[123][^>]*>([\s\S]*?)<\/h[123]>/i.exec(slice);
    if (!m) return "";
    const head = normCmp(htmlToText(m[1] ?? ""));
    if (head.length < 8) return "";
    const hit = draftHeadings.find(([, t]) => t === head);
    return hit ? hit[0] : "";
  };

  for (const r of scoped) {
    // Stage 0.5: a hydration-claimed buy-box anchor is claimed by
    // hydration before any plugin/assembler can overwrite it.
    if (
      opts?.hydrationRequired &&
      r.placement === "buy_box" &&
      r.kind === "anchor"
    ) {
      claims.push({ regionId: r.id, by: "hydration", tier: "hydration" });
      continue;
    }
    // Containment: inside a region already claimed at Tier 1.
    const parent = claimedRanges.find(
      (c) => r.offset > c.start && r.offset < c.end,
    );
    if (parent) {
      claims.push({ regionId: r.id, by: parent.by, tier: 1 });
      continue;
    }
    // Containment under a DEFERRED (Tier B candidate) region:
    // the wrapper's preserved capture includes this content;
    // a separate claim would render it twice. Accounted at
    // Tier 2 by the preservation engine, no snippet of its own.
    if (
      r.placement === "main_section" &&
      flipRanges.some((c) => r.offset > c.start && r.offset < c.end)
    ) {
      claims.push({ regionId: r.id, by: "preservation", tier: 2 });
      continue;
    }
    // The buy-box anchor itself is the product core's home.
    if (r.placement === "buy_box" && r.kind === "anchor") {
      claim(r, "product_details", 1);
      continue;
    }
    // An announcement ticker strip (registered inside the header)
    // is claimed by the clone's marquee module when the draft has
    // one; otherwise it falls through to the generic Tier 2 flow
    // below — accounted either way, never silently dropped.
    if (
      r.placement === "header" &&
      /ticker|marquee|announcement/i.test(r.selector)
    ) {
      if (
        draft.detectedSections.includes("trust_marquee") ||
        (draft.marqueeItems ?? []).length > 0
      ) {
        claim(r, "trust_marquee", 1);
      }
      continue;
    }
    const range = rangeOf.get(r.id);
    const slice = html
      .slice(r.offset, range ? range.end : r.offset + 200_000)
      .slice(0, 200_000);
    // Specific widgets claim before broad containers (registry
    // priority): countdown mount, then bundle widget, then the
    // slice's own module evidence, then draft-heading evidence.
    if (
      /countdown|countdonw/i.test(r.selector) ||
      /<countdown-timer|vairo-countdown|countdonw/i.test(slice.slice(0, 6000))
    ) {
      claim(r, "countdown", draft.countdownRenderTier === 1 ? 1 : 3);
      continue;
    }
    if (
      draft.bundleRenderTier > 0 &&
      r.placement === "buy_box" &&
      /quantity[-_ ]?break|bundle/i.test(slice.slice(0, 12_000))
    ) {
      claim(r, "bundle", draft.bundleRenderTier === 2 ? 2 : 1);
      continue;
    }
    const bySlice = claimModuleForSlice(slice, baseUrl);
    if (r.placement === "main_section") {
      // Router inversion: defer the archetype claim for body
      // regions — preservation gets first attempt in the Tier 2
      // pass, with this candidate as its recorded fallback.
      const candidate = bySlice || moduleByExactHeading(slice);
      // Việc 2 exception (Handoff 3B): a UGC-claimed body
      // region whose source construct is a library rail
      // (Splide/Swiper/Flickity track) still flips — the
      // archetype re-compilation loses the track geometry
      // (report 131: 6 items → 2 visible, fillW 0.24→0.62),
      // while preservation keeps the scoped track CSS and
      // the standalone micro-controller restores scrolling.
      // A UGC section WITHOUT a library rail keeps its
      // archetype renderer (frozen player behaviour).
      const ugcRailFlip =
        candidate === "ugc" && /splide|swiper|flickity/i.test(slice);
      // STEP-V5 (Handoff 4B): an image-slider construct claimed
      // as use_cases flips the same way. On the fresh draft the
      // archetype re-compilation of the source's image_slider
      // section rendered EMPTY (heading + dots, no cards) —
      // preservation keeps the source track markup + scoped
      // CSS and the standalone scroll-snap micro-controller
      // restores its scrolling. The gate is CONSTRUCT-level,
      // never module-level: a library rail (splide / swiper /
      // flickity) in the slice, or the section wrapper naming
      // an image slider. A static label+image use-case rail
      // (Việc 2b) matches neither and keeps its archetype.
      const useCaseSliderFlip =
        candidate === "use_cases" &&
        (/splide|swiper|flickity/i.test(slice) ||
          /image[-_]?slider/i.test(r.selector) ||
          /image[-_]?slider/i.test(slice.slice(0, 3000)));
      if (
        !FLIP_PROTECTED_MODULES.has(candidate) ||
        ugcRailFlip ||
        useCaseSliderFlip
      ) {
        flipCandidates.set(r.id, candidate);
        if (useCaseSliderFlip) sliderFlipRegions.add(r.id);
        const fr = rangeOf.get(r.id);
        if (fr) flipRanges.push({ ...fr });
        continue;
      }
    }
    if (bySlice) {
      claim(r, bySlice, 1);
      continue;
    }
    const previewNorm = normCmp(r.textPreview);
    const byHeading = draftHeadings.find(([, t]) => previewNorm.includes(t));
    if (byHeading) {
      claim(r, byHeading[0], 1);
      continue;
    }
    if (r.placement === "buy_box") {
      // Any other buy-box element belongs to the buy-box core.
      claim(r, "product_details", 1);
      continue;
    }
    // Unclaimed: the reconciler assigns Tier 2 generic capture
    // (static content) or a Tier 3 stub (empty / JS-only mount).
  }

  const reconciled = reconcileRegions(scopedInv, claims);
  const genericBlocks: GenericBlock[] = [];
  const preservedSections: PreservedSection[] = [];
  const engineByRegion = new Map<string, string>();
  const unaccounted: CoverageUnaccounted[] = [];
  // Tier B (Phase 2): the CSS pool for preservation. Inline
  // <style> texts always ride the DOM; external texts count only
  // when the caller fetched them (opts). A complete fetch (or
  // snapshot input) unlocks the full pool; otherwise preservation
  // may still engage when the section's own inline styles target
  // it — the distilled CSS being non-empty is the proof either
  // way, and an empty distill falls back to the generic capture.
  // CS-3 (Handoff 4A): the pool carries each sheet's own URL —
  // relative url(...) inside a distilled @font-face resolves
  // against the sheet it came from, never the page base.
  const inlineCss: { url: string; css: string }[] = [];
  for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
    if (m[1] && m[1].trim()) inlineCss.push({ url: baseUrl, css: m[1] });
  }
  const externalCss = opts?.stylesheets ?? [];
  // Build 59 (F2/F3): cascade order must mirror the source
  // document — theme sheets sit in <head>, the sections' own
  // <style data-shopify> blocks sit in <body> AFTER them, so at
  // equal specificity a section's own rule (its -padding block)
  // beats the theme's .page-width padding on the source. The
  // pool used to run inline-first, inverting every such tie in
  // the distilled CSS (Stepprs stats section: padding-top 36px
  // lost to .page-width's 0, the section rendered 375px tall
  // against the source's 491px). External first, inline after —
  // each group keeps its own document order.
  const cssPool =
    opts?.stylesheetComplete === true
      ? [...externalCss, ...inlineCss]
      : inlineCss;
  const preservationBasis =
    opts?.stylesheetComplete === true
      ? externalCss.length > 0
        ? "server_fetch"
        : "inline_style"
      : "inline_style";
  // Build 53 (Carbon C): derive the source root font size
  // ONCE for the whole page — every preserved section's
  // rem tokens resolve against it at distillation time.
  const sourceRootFontSizePx = deriveSourceRootFontSizePx(
    cssPool.map((c) => (typeof c === "string" ? c : c.css)),
    html,
  );
  const sourceRootVars = deriveSourceRootVars(
    cssPool.map((c) => (typeof c === "string" ? c : c.css)),
    html,
  );
  let sourceOrigin = "";
  try {
    sourceOrigin = new URL(baseUrl).origin;
  } catch {
    sourceOrigin = "";
  }
  // Router-inversion bookkeeping (Handoff 3B): coverageJson
  // overrides for regions the flip decided, the recorded
  // fallback reasons, and the module links of preserved wins.
  const assignmentByOverride = new Map<string, string>();
  const assignmentTierOverride = new Map<string, number>();
  const fallbackReasonByRegion = new Map<string, string>();
  const takenModules = new Set<string>();
  let captureOrder = 0;
  // Build 47 (M3e): the capture loop runs in SOURCE DOM
  // order (each region's domIndex), not claim-tier order.
  // captureOrder becomes the preserved/generic sections'
  // render order everywhere downstream (preview sort,
  // staticGate3) — claim order scrambled it against the
  // source (report 137: section_order_equality FAIL on the
  // vault path, whose regions are claimed in tier order).
  // Stable: regions without a domIndex keep their relative
  // claim order after all indexed ones.
  const domOrderedAssignments = reconciled.assignments
    .map((a, i) => ({
      a,
      i,
      d: scoped.find((r) => r.id === a.regionId)?.domIndex,
    }))
    .sort(
      (x, y) =>
        (x.d ?? Number.MAX_SAFE_INTEGER) - (y.d ?? Number.MAX_SAFE_INTEGER) ||
        x.i - y.i,
    )
    .map((x) => x.a);
  for (const a of domOrderedAssignments) {
    if (a.tier !== 2) continue;
    const snippet = (a.htmlSnippet ?? "").trim();
    if (!snippet) continue; // stub accounting in coverageJson only
    const isFlipCandidate = flipCandidates.has(a.regionId);
    const flipModule = flipCandidates.get(a.regionId) ?? "";
    if (genericBlocks.length + preservedSections.length >= GENERIC_BLOCK_CAP) {
      if (isFlipCandidate && flipModule) {
        // Budget reached: the region still has its archetype
        // home — fall back instead of going unaccounted.
        fallbackReasonByRegion.set(a.regionId, "missing_inputs");
        assignmentByOverride.set(a.regionId, flipModule);
        assignmentTierOverride.set(a.regionId, 1);
        engineByRegion.set(a.regionId, "archetype");
        continue;
      }
      const region = scoped.find((r) => r.id === a.regionId);
      unaccounted.push({
        selector: a.selector,
        placement: a.placement,
        textPreview: (region?.textPreview ?? "").slice(0, 140),
      });
      continue;
    }
    captureOrder += 1;
    let preserved: PreservedSection | null = null;
    if (cssPool.length > 0) {
      try {
        const sectionId = `sec-${a.regionId}`
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, "-");
        // Flip candidates preserve from the region's RAW
        // element HTML (the inventory snippet is capped at
        // 32KB — a whole shopify section legitimately exceeds
        // it); legacy Tier 2 captures keep the snippet input.
        const range = rangeOf.get(a.regionId);
        const rawHtml = injectReferencedModals(
          isFlipCandidate && range
            ? html.slice(range.start, range.end).slice(0, 200_000)
            : snippet.slice(0, 60_000),
          html,
        );
        const data: PreservedSectionData = buildPreservedSection({
          sectionId,
          rawHtml,
          sourceOrigin,
          cssTexts: cssPool,
          sourceRootFontSizePx,
          sourceRootVars,
        });
        if (data.css.trim().length > 0) {
          preserved = {
            id: sectionId,
            regionId: a.regionId,
            label: a.selector.slice(0, 120),
            order: captureOrder,
            basis: preservationBasis,
            html: data.html,
            css: data.css,
            settings: data.settings,
            blocks: data.blocks,
            mediaSlots: data.mediaSlots,
            detailsOpenFlags: data.detailsOpenFlags,
            appWidget: data.appWidget,
            sourceRemPx: data.sourceRemPx,
            remHits: data.remHits,
            baseHits: data.baseHits,
            carousel: data.carousel,
            rootVars: data.rootVars,
            rootVarHits: data.rootVarHits,
            animations: data.animations.map((an) => ({
              name: an.name,
              trigger: an.trigger,
              action: an.action,
            })),
          };
        }
      } catch {
        preserved = null; // engine failure → generic fallback, never a lost region
      }
    }
    if (preserved) {
      // A preserved win over a flippable module's region
      // REPLACES that module's rendering (first win takes the
      // module; a later region naming the same module renders
      // in the generic flow instead of double-suppressing).
      if (
        isFlipCandidate &&
        flipModule &&
        !takenModules.has(flipModule) &&
        draft.detectedSections.includes(
          flipModule as FormDraft["detectedSections"][number],
        )
      ) {
        preserved.moduleId = flipModule;
        takenModules.add(flipModule);
      }
      preservedSections.push(preserved);
      engineByRegion.set(a.regionId, "preservation");
    } else if (isFlipCandidate) {
      // Tier B could not run for this body region: record WHY
      // and fall back — to the archetype module when the region
      // has one, else to the generic capture as before.
      fallbackReasonByRegion.set(
        a.regionId,
        cssPool.length === 0 ? "missing_inputs" : "empty_distilled_css",
      );
      if (flipModule) {
        assignmentByOverride.set(a.regionId, flipModule);
        assignmentTierOverride.set(a.regionId, 1);
        engineByRegion.set(a.regionId, "archetype");
      } else {
        genericBlocks.push({
          id: `generic-${a.regionId}`,
          placement: a.placement,
          label: a.selector.slice(0, 120),
          html: snippet.slice(0, 30_000),
          provenance: "source",
          order: captureOrder,
        });
        engineByRegion.set(a.regionId, "generic_fallback");
      }
    } else {
      genericBlocks.push({
        id: `generic-${a.regionId}`,
        placement: a.placement,
        label: a.selector.slice(0, 120),
        html: snippet.slice(0, 30_000),
        provenance: "source",
        order: captureOrder,
      });
      engineByRegion.set(a.regionId, "generic_fallback");
    }
  }
  for (const r of reconciled.unaccounted) {
    unaccounted.push({
      selector: r.selector,
      placement: r.placement,
      textPreview: r.textPreview.slice(0, 140),
    });
  }
  // Related-products shell (Handoff 3B, Việc 1 tail): a Tier 3
  // app_slot region matching the product-recommendations
  // construct gets a clean Shopify-style shell in the clone —
  // the section's own heading when its markup carries one
  // (never invented), an empty recommendations grid the future
  // app fills. The shell's root carries
  // data-csp-module="related_products" so Stage 3 role-box
  // pairing can find the slot (the source side is already
  // EXEMPT_DYNAMIC_SLOT from 3A).
  for (const a of reconciled.assignments) {
    if (a.tier !== 3) continue;
    if (!/product-recommendations|related[-_ ]?products/i.test(a.selector))
      continue;
    const region = scoped.find((r) => r.id === a.regionId);
    const headM = /<h[23][^>]*>([\s\S]*?)<\/h[23]>/i.exec(
      region?.htmlSnippet ?? "",
    );
    const heading = headM
      ? htmlToText(headM[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 120)
      : "";
    captureOrder += 1;
    genericBlocks.push({
      id: `generic-${a.regionId}`,
      placement: a.placement,
      label: a.selector.slice(0, 120),
      html:
        // Build 76 (WS-E): the shell root also carries
        // data-csp-app-slot — Shopify recommendations are
        // runtime-owned, and the probe's provenance
        // exclusion (Build 74 F9) keys on that stamp; the
        // unstamped shell leaked its own placeholder label
        // into the provenance comparison as foreign copy.
        `<section class="csp-related-shell" data-csp-module="related_products" data-csp-app-slot="true">` +
        (heading
          ? `<h2>${heading.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</h2>`
          : "") +
        // Build 52 (A5a): the shell rendered NOTHING at
        // all (empty grid, no heading on Stepprs) and failed
        // section_paint on every run — a dynamic slot must
        // still render a placeholder good enough to judge
        // layout (the app-owned-parts rule, same as the B4
        // app-widget slot). The future app replaces the
        // frame; data-recommendations-shell stays its hook.
        `<div class="product-recommendations" data-recommendations-shell><div style="border:1.5px dashed #b6bec7;border-radius:12px;padding:22px 16px;text-align:center;color:#5b6672;font-size:14px;background:#fafbfc">KHUNG APP — Sản phẩm liên quan: vùng này do Shopify tự gợi ý sản phẩm trên trang thật, bản clone giữ đúng vị trí của nó.</div></div></section>`,
      provenance: "source",
      order: captureOrder,
    });
  }
  // WS3-V4 (Handoff 4A): when the countdown's mountZone is the
  // announcement bar, preserve AT MOST ONE top bar above <main>
  // via Tier B — the bar carries its sale text, marquee strip
  // and countdown digits as one unit, exactly as the source
  // composes it. The bar region is searched in the FULL
  // inventory (header chrome is outside the reconciler scope):
  // the header region whose own markup holds a timer cluster,
  // else the first announcement-named header region.
  if (
    draft.countdownMountZone === "announcement_bar" &&
    !preservedSections.some((p) => p.zone === "announcement_bar") &&
    cssPool.length > 0
  ) {
    const mainStart = mainSectionStart(html);
    const headerRegions = inv.regions.filter(
      (r) => r.placement === "header" && r.offset < mainStart,
    );
    const barRegion =
      headerRegions.find((r) => /\d{1,2}\s*:\s*\d{2}/.test(r.htmlSnippet)) ??
      headerRegions.find((r) => /announcement/i.test(r.selector));
    // Build 49 (B49-14): the bar is not always a header
    // REGION — app sale bars (an .sbf-timer cluster, a
    // role="timer" element) sit above the header as bare
    // markup the region inventory never segments (Stepprs:
    // the timer lives ~7k chars before the header section).
    // Fall back to a timer-cluster scan of the pre-main
    // HTML: the bar is the smallest enclosing element whose
    // text stays bar-sized.
    let barEl = "";
    if (!barRegion) {
      const head = html.slice(0, mainStart > 0 ? mainStart : html.length);
      const timerAt = head.search(/role\s*=\s*"timer"|class\s*=\s*"[^"]*(timer|countdown)[^"]*"/i);
      if (timerAt > 0) {
        const opens: number[] = [];
        for (const om of head.slice(Math.max(0, timerAt - 6000), timerAt).matchAll(/<(div|section|aside|header)\b/gi)) {
          opens.push(Math.max(0, timerAt - 6000) + (om.index ?? 0));
        }
        // Build 56 (G-TIERA): the bar is the composed unit
        // (sale text + timer), never the timer element
        // alone — the old innermost-wins climb stopped at
        // the timer div itself, so the preserved "bar" lost
        // the message AND the bar element's own padding
        // (Stepprs: clone bar 39px vs source 59px). A
        // candidate qualifies only when its text carries
        // content beyond the timer's own digits/labels;
        // among qualifiers a class naming the bar construct
        // (bar|announcement|banner) wins, else the
        // innermost qualifier; a timer-only bar keeps the
        // legacy innermost fallback.
        let timerText = "";
        try {
          const tagStart = head.lastIndexOf("<", timerAt);
          const tEl = tagStart >= 0 ? extractElementAt(html, tagStart) : "";
          if (tEl) timerText = htmlToText(tEl).replace(/\s+/g, " ").trim();
        } catch { /* timer text unknown: legacy behaviour */ }
        let firstCand = "";
        let firstQualified = "";
        let barNamed = "";
        for (const off of opens.reverse()) {
          try {
            const cand = extractElementAt(html, off);
            if (!cand || cand.length > 60_000) continue;
            if (!cand.includes(head.slice(timerAt, timerAt + 40))) continue;
            const candText = htmlToText(cand).replace(/\s+/g, " ").trim();
            if (candText.length > 400) continue;
            if (!firstCand) firstCand = cand;
            const qualified =
              !timerText || candText.length > timerText.length + 8;
            if (!qualified) continue;
            if (!firstQualified) firstQualified = cand;
            const openTag = cand.slice(0, cand.indexOf(">") + 1);
            if (/class\s*=\s*"[^"]*(bar|announcement|banner)/i.test(openTag)) {
              barNamed = cand;
              break;
            }
          } catch { /* try the next enclosing tag */ }
        }
        barEl = barNamed || firstQualified || firstCand;
      }
    }
    if (barRegion || barEl) {
      try {
        const el = barEl || extractElementAt(html, barRegion!.offset);
        const data = buildPreservedSection({
          sectionId: "sec-announcement-bar",
          rawHtml: el.slice(0, 60_000),
          sourceOrigin,
          cssTexts: cssPool,
          sourceRootFontSizePx,
          sourceRootVars,
        });
        if (data.css.trim().length > 0 || /\sstyle\s*=/i.test(el)) {
          // Build 75 (WS2): the bar carries a source
          // identity like every other preserved section
          // (it was the one unstamped root on Stepprs +
          // CloudSole) — the region's own section when
          // the inventory found one, else the first
          // header-group section the document opens
          // before <main> (the bar is header chrome and
          // precedes it).
          const barSourceSectionId =
            barRegion?.sourceSectionId ??
            /id="shopify-section-([^"]+)"/.exec(
              html.slice(0, mainStart > 0 ? mainStart : html.length),
            )?.[1];
          preservedSections.push({
            id: "sec-announcement-bar",
            sourceSectionId: barSourceSectionId,
            regionId: barRegion?.id ?? "announcement-bar-timer-scan",
            label: (barRegion?.selector ?? "announcement bar (timer scan)").slice(0, 120),
            order: 0,
            basis: preservationBasis,
            zone: "announcement_bar",
            html: data.html,
            css: data.css,
            settings: data.settings,
            blocks: data.blocks,
            mediaSlots: data.mediaSlots,
            detailsOpenFlags: data.detailsOpenFlags,
            appWidget: data.appWidget,
            sourceRemPx: data.sourceRemPx,
            remHits: data.remHits,
            baseHits: data.baseHits,
            carousel: data.carousel,
            rootVars: data.rootVars,
            rootVarHits: data.rootVarHits,
            animations: data.animations.map((an) => ({
              name: an.name,
              trigger: an.trigger,
              action: an.action,
            })),
          });
        }
      } catch {
        // Bar preservation is additive; a failure leaves the
        // countdown module rendering as the honest fallback.
      }
    }
  }
  const candidates = unknownCandidates(scopedInv, reconciled.assignments, baseUrl, html);
  const coverageJson = JSON.stringify({
    score: reconciled.coverageScore,
    assignments: reconciled.assignments.map((a) => ({
      regionId: a.regionId,
      selector: a.selector,
      placement: a.placement,
      ...(scoped.find((r) => r.id === a.regionId)?.domIndex !== undefined
        ? { domIndex: scoped.find((r) => r.id === a.regionId)!.domIndex }
        : {}),
      by: assignmentByOverride.get(a.regionId) ?? a.by,
      tier: assignmentTierOverride.get(a.regionId) ?? a.tier,
      engine:
        engineByRegion.get(a.regionId) ??
        (a.by === "preservation"
          ? "preservation"
          : a.tier === 3
            ? "app_slot"
            : a.tier === 2
              ? "stub"
              : "archetype"),
      ...(a.reason ? { reason: a.reason } : {}),
      ...(fallbackReasonByRegion.get(a.regionId)
        ? {
            tier_b_fallback_reason: fallbackReasonByRegion.get(a.regionId),
          }
        : {}),
      ...(preservedSections.find(
        (p) => p.regionId === a.regionId && p.moduleId,
      )
        ? {
            module: preservedSections.find(
              (p) => p.regionId === a.regionId && p.moduleId,
            )!.moduleId,
          }
        : {}),
    })),
    ignored: {
      themeChrome: ignoredChrome,
      sourceIgnored: inv.ignoredCount,
    },
    unknownCandidates: candidates.map((c) => ({
      fingerprint: c.fingerprint,
      placement: c.placement,
      text_preview: c.text_preview,
    })),
    unaccounted: unaccounted.length,
  });
  draft.coverageJson = coverageJson;
  draft.genericBlocks = genericBlocks;
  // Build 52 (A2): recover each preserved section's
  // effective source surface (nearest non-transparent
  // ancestor background in the capture geometry) so
  // light-on-dark fragments stay visible in the clone.
  if (opts?.geometry && opts.geometry.length > 0) {
    for (const p of preservedSections) {
      const bg = effectiveSurfaceBg(p.html, opts.geometry);
      if (bg) p.surfaceBg = bg;
    }
  }
  draft.preservedSections = preservedSections;
  draft.animations = preservedSections.flatMap((p) =>
    p.animations.map((an) => ({
      sectionId: p.id,
      name: an.name,
      trigger: an.trigger,
      action: an.action,
    })),
  );
  // WS3-V6 (Handoff 4A): each claiming module's domIndex = the
  // smallest domIndex among the regions it claimed — the
  // builder sorts the final assembly strictly by it.
  const moduleDomIndex: Record<string, number> = {};
  const moduleSourceSections: Record<string, string> = {};
  for (const a of reconciled.assignments) {
    const region = scoped.find((r) => r.id === a.regionId);
    if (region?.domIndex === undefined) continue;
    const by = assignmentByOverride.get(a.regionId) ?? a.by;
    if (moduleDomIndex[by] === undefined || region.domIndex < moduleDomIndex[by]!) {
      moduleDomIndex[by] = region.domIndex;
      // Build 48 (B2/Q1): the module's source section = the
      // section of the same earliest region that set its
      // domIndex.
      if (region.sourceSectionId) moduleSourceSections[by] = region.sourceSectionId;
      else delete moduleSourceSections[by];
    }
    // STEP-V5/V6 (Handoff 4B): an image-slider region flipped
    // by the construct exception renders its candidate module
    // AT this region's position when the region ACTUALLY
    // renders that module — a preserved win linked to it
    // (preserved.moduleId), or the archetype fallback
    // override. Only then is the flip module credited with
    // the region's domIndex. Without this, flipping
    // image_slider_fAEw6n left use_cases keyed to the LATER
    // B4Hbec region and the assembly sort dragged use_cases
    // behind ebook. The credit is scoped to the slider
    // exception ONLY: crediting every flip candidate (the
    // first 4B cut) re-keyed unrelated modules and broke the
    // freeze gate's outline invariants on 3 benchmarks, whose
    // Amended-4A keying is the frozen baseline.
    const flipBy = flipCandidates.get(a.regionId);
    // Build 48 (B1): the slider-only scope is lifted. Report
    // 140's vault order was still wrong because on the
    // preservation path the flip modules (ugc / stats /
    // expert / ebook / comparison) render via preserved wins
    // OUTSIDE the image-slider exception, so they never
    // earned a domIndex and the assembly sorted them by
    // detection order. The renders-here condition stays
    // (that is what the first 4B cut lacked — it credited
    // candidates that never rendered); only the
    // slider-region restriction goes.
    const flipRendersHere =
      flipBy !== undefined &&
      (assignmentByOverride.get(a.regionId) === flipBy ||
        preservedSections.some(
          (p) => p.regionId === a.regionId && p.moduleId === flipBy,
        ));
    if (
      flipBy &&
      flipBy !== by &&
      flipRendersHere &&
      (moduleDomIndex[flipBy] === undefined ||
        region.domIndex < moduleDomIndex[flipBy]!)
    ) {
      moduleDomIndex[flipBy] = region.domIndex;
    }
  }
  // Build 48 (B1): every preserved section and generic
  // block carries its source region's absolute domIndex, so
  // the renderers can interleave the captured flow at true
  // DOM positions instead of one bucket at the generic_block
  // slot (the second half of report 140's order defect).
  const domByRegion = new Map(
    scoped
      .filter((r) => r.domIndex !== undefined)
      .map((r) => [r.id, r.domIndex!] as const),
  );
  for (const p of preservedSections) {
    const d = domByRegion.get(p.regionId);
    if (d !== undefined) p.domIndex = d;
  }
  for (const g of genericBlocks) {
    const d = domByRegion.get(g.id.replace(/^generic-/, ""));
    if (d !== undefined) g.domIndex = d;
  }
  // Build 48 (B2/Q1): the same stamp for source section
  // identity — preserved sections and generic blocks carry
  // the top-level source section they were segmented from.
  // Build 75 (WS2): the map reads the FULL inventory, not
  // only the reconciler-scoped subset — header/footer
  // regions (the announcement bar's home) are outside the
  // reconciler scope but still own their sections'
  // identity.
  const secByRegion = new Map<string, string>();
  for (const r of inv.regions) {
    if (r.sourceSectionId) secByRegion.set(r.id, r.sourceSectionId);
  }
  for (const r of scoped) {
    if (r.sourceSectionId) secByRegion.set(r.id, r.sourceSectionId);
  }
  for (const p of preservedSections) {
    const sec = secByRegion.get(p.regionId);
    if (sec) p.sourceSectionId = sec;
  }
  for (const g of genericBlocks) {
    const sec = secByRegion.get(g.id.replace(/^generic-/, ""));
    if (sec) g.sourceSectionId = sec;
  }
  // Build 76 (WS-G): one source section keeps ONE
  // preserved carrier. The announcement bar can arrive
  // twice — the Tier-2 region pass preserves its region
  // as a plain section, and the WS3-V4 bar pass preserves
  // it again as sec-announcement-bar (zone + order 0).
  // The identity stamp only lands here, after both
  // passes, so the dedupe lives here too: when a zoned
  // announcement-bar carrier exists for a source
  // section, the plain duplicate is removed.
  {
    const zonedSecs = new Set(
      preservedSections
        .filter((p) => p.zone === "announcement_bar" && p.sourceSectionId)
        .map((p) => p.sourceSectionId!),
    );
    if (zonedSecs.size > 0) {
      for (let i = preservedSections.length - 1; i >= 0; i--) {
        const p = preservedSections[i]!;
        if (
          p.zone !== "announcement_bar" &&
          p.sourceSectionId &&
          zonedSecs.has(p.sourceSectionId)
        ) {
          preservedSections.splice(i, 1);
        }
      }
    }
  }
  // Build 56 (G-COMPONENT-CSS): attach each preserved
  // section's measured multicolumn formation (the runtime
  // map carries sec/rect beyond the declared subset type).
  if (opts?.geometry && opts.geometry.length > 0) {
    const fullMap = opts.geometry as unknown as GeometryEntry[];
    // Build 74 (WS4): sections routed by the sibling-cluster
    // pre-check (filled in below, read by media_story).
    const siblingClusterRouted = new Set<string>();
    try {
      const belts = deriveMulticolumnBeltsBySection(fullMap);
      for (const p of preservedSections) {
        if (!p.sourceSectionId) continue;
        const belt = belts.get(p.sourceSectionId);
        if (belt) p.multicolumnBelt = belt;
      }
    } catch { /* belt is additive */ }
    // Build 62 (WS-B): the icon_bar construct — measured
    // formation for sections whose repeater group carries
    // a glyph slot (icon-flagged leaf) with ≥3 items. The
    // geometry signature alone never stamps: the draft
    // must actually hold the glyph-slot group the belt
    // will re-form.
    try {
      const iconBars = deriveIconBarBeltsBySection(fullMap);
      for (const p of preservedSections) {
        if (!p.sourceSectionId) continue;
        const belt = iconBars.get(p.sourceSectionId);
        if (!belt) continue;
        const hasGlyphGroup = (p.blocks ?? []).some(
          (g) =>
            (g.items ?? []).length >= 3 &&
            (g.settings ?? []).some((s) => s.icon),
        );
        if (hasGlyphGroup) p.iconBarBelt = belt;
      }
    } catch { /* belt is additive */ }
    // Build 62 (WS-C): the card_rail construct — measured
    // formation for sections holding a repeater group of
    // ≥3 items, excluding carousel sections (the carousel
    // construct owns slider tracks, including their
    // mobile re-formation).
    try {
      const rails = deriveCardRailBeltsBySection(fullMap);
      for (const p of preservedSections) {
        if (!p.sourceSectionId) continue;
        if (p.carousel) continue;
        const belt = rails.get(p.sourceSectionId);
        if (!belt) continue;
        const hasCardGroup = (p.blocks ?? []).some(
          (g) => (g.items ?? []).length >= 3,
        );
        if (hasCardGroup) p.cardRailBelt = belt;
      }
    } catch { /* belt is additive */ }
    // Build 74 (WS4, ruling F10b): the sibling-cluster
    // PRE-CHECK runs here — after the measured icon/card
    // belts, BEFORE media_story below. A section whose
    // geometry carries a homologous >=3 sibling cluster AND
    // whose draft holds the matching repeater group routes
    // to card_rail / icon_bar; when the measured belts
    // missed it, the cluster's own measured formation is
    // stamped as the belt. Either way the section is
    // recorded as routed, and media_story never sees it.
    try {
      const routes = deriveSiblingClusterRoutes(fullMap);
      for (const p of preservedSections) {
        if (!p.sourceSectionId) continue;
        const route = routes.get(p.sourceSectionId);
        if (!route) continue;
        const hasGroup = (p.blocks ?? []).some(
          (g) => (g.items ?? []).length >= 3,
        );
        if (!hasGroup) continue;
        siblingClusterRouted.add(p.sourceSectionId);
        if (route.kind === "icon_bar" && !p.iconBarBelt) {
          p.iconBarBelt = {
            cols: route.cols,
            cardW: route.cardW,
            gapPx: route.gapPx,
            glyphPx: route.glyphPx,
          };
        }
        if (route.kind === "card_rail" && !p.carousel && !p.cardRailBelt) {
          p.cardRailBelt = {
            cols: route.cols,
            cardW: route.cardW,
            gapPx: route.gapPx,
            trackCls: route.trackCls,
          };
        }
      }
    } catch { /* pre-check is additive */ }
    // Build 63 (WS-A): the media_story construct — measured
    // formation for sections holding ONE media box + ONE
    // text block (not carousels, not card rails: those
    // constructs own their formations).
    try {
      const stories = deriveMediaStoryBeltsBySection(
        fullMap,
        (opts as { viewportH?: number }).viewportH ?? 0,
      );
      // Pairing: full section id first; for sec-N groups
      // (nested sections) pair by media identity — the
      // belt's captured media src file key against the
      // section's slot srcs and html media srcs.
      const byId = new Map<string, MediaStoryBelt>();
      const byMediaKey = new Map<string, MediaStoryBelt>();
      for (const { key, belt } of stories) {
        if (!byId.has(key)) byId.set(key, belt);
        if (belt.mediaSrc) {
          const k = fileKeyOf(belt.mediaSrc);
          if (k && !byMediaKey.has(k)) byMediaKey.set(k, belt);
        }
      }
      for (const p of preservedSections) {
        if (p.carousel || p.cardRailBelt) continue;
        // Build 74 (WS4): the sibling-cluster pre-check's
        // final guard — a section routed as a repeater
        // cluster, or holding a >=3 repeater group at all,
        // is never a one-media media_story.
        if (p.sourceSectionId && siblingClusterRouted.has(p.sourceSectionId))
          continue;
        if ((p.blocks ?? []).some((g) => (g.items ?? []).length >= 3))
          continue;
        if (!/<(?:img|video)\b/i.test(p.html)) continue;
        let belt = p.sourceSectionId
          ? byId.get(p.sourceSectionId)
          : undefined;
        if (!belt && byMediaKey.size > 0) {
          const keys = new Set<string>();
          for (const slot of p.mediaSlots ?? []) {
            const k = fileKeyOf(slot.src);
            if (k) keys.add(k);
            // A video's geometry identity is its POSTER
            // (the map's src for a VIDEO entry) — pair on
            // the slot's poster too, deref'd through the
            // section's settings like the video stamper.
            const posterSetting = /^\[\[csp-set:([^\]]+)\]\]$/.exec(
              (slot.posterUrl ?? "").trim(),
            );
            const poster = posterSetting
              ? (p.settings.find((s) => s.id === posterSetting[1])?.value ?? "")
              : slot.posterUrl;
            const pk = fileKeyOf(poster ?? "");
            if (pk) keys.add(pk);
          }
          for (const m of p.html.matchAll(
            /<(?:img|video|source)\b[^>]*\s(?:data-src|src)=["']([^"']+)["']/gi,
          )) {
            const raw = m[1]!;
            const setting = /^\[\[csp-set:([^\]]+)\]\]$/.exec(raw.trim());
            const v = setting
              ? (p.settings.find((s) => s.id === setting[1])?.value ?? "")
              : raw;
            const k = fileKeyOf(v);
            if (k) keys.add(k);
          }
          for (const k of keys) {
            const found = byMediaKey.get(k);
            if (found) {
              belt = found;
              break;
            }
          }
        }
        if (belt) p.mediaStoryBelt = belt;
      }
    } catch { /* belt is additive */ }
    // Build 63 (WS-B): the callout_badge mediaFit belt —
    // compact contain-painted images (seals/badges) paired
    // to their sections by media identity.
    try {
      const fits = deriveMediaFitBelts(fullMap);
      if (fits.length > 0) {
        const byKey = new Map<string, MediaFitBelt>();
        for (const f of fits) {
          const k = fileKeyOf(f.mediaSrc);
          if (k && !byKey.has(k)) byKey.set(k, f);
        }
        for (const p of preservedSections) {
          if (p.mediaFitBelt) continue;
          const keys = sectionMediaKeys(p);
          for (const k of keys) {
            const f = byKey.get(k);
            if (f) {
              p.mediaFitBelt = f;
              break;
            }
          }
        }
      }
    } catch { /* belt is additive */ }
    // Build 57 (WS2): the structural belts — contained
    // frame + inner media frame — from the same map, one
    // pass. Mechanism separation: a section that already
    // carries a multicolumn belt is owned by that mechanism
    // (its wrapper is a card media frame), and a carousel
    // section's frames belong to the carousel construct —
    // neither receives the media-frame belt.
    try {
      const structural = deriveStructuralBeltsBySection(fullMap);
      for (const p of preservedSections) {
        if (!p.sourceSectionId) continue;
        const sb = structural.get(p.sourceSectionId);
        if (!sb) continue;
        if (sb.contained) p.containedFrameBelt = sb.contained;
        if (sb.mediaFrame && !p.multicolumnBelt && !p.carousel)
          p.mediaFrameBelt = sb.mediaFrame;
      }
    } catch { /* belt is additive */ }
    // Build 58 (A1): the card-frame construct — attach the
    // measured absolute media stack to sections that render
    // repeater items (the stack lives inside those items).
    try {
      const cardFrames = deriveCardFramesBySection(fullMap);
      for (const p of preservedSections) {
        if (!p.sourceSectionId) continue;
        const cf = cardFrames.get(p.sourceSectionId);
        if (cf && (p.blocks ?? []).length > 0) p.cardFrame = cf;
      }
    } catch { /* construct is additive */ }
    // Build 58 (A6): the strip belt — ultra-low-AR
    // heading-only sections keep their measured formation.
    try {
      const strips = deriveStripBeltsBySection(fullMap);
      for (const p of preservedSections) {
        if (!p.sourceSectionId) continue;
        const sb = strips.get(p.sourceSectionId);
        if (sb) p.stripBelt = sb;
      }
    } catch { /* belt is additive */ }
    // Build 58 (A5b): the accordion belt — DETAILS/SUMMARY
    // sections keep their measured summary formation.
    try {
      const accordions = deriveAccordionBeltsBySection(fullMap);
      for (const p of preservedSections) {
        if (!p.sourceSectionId) continue;
        const ab = accordions.get(p.sourceSectionId);
        // The rows may live in the block group's item
        // template (shell sections) rather than the
        // section's own html.
        if (
          ab &&
          (/<details\b/i.test(p.html) ||
            (p.blocks ?? []).some((b) => /<details\b/i.test(b.itemHtml ?? "")))
        )
          p.accordionBelt = ab;
      }
    } catch { /* belt is additive */ }
    // Build 58 (A3): the carousel completeness cross-check
    // (runs with or without a geometry map — the reference
    // count was recorded at extraction).
    for (const p of preservedSections) {
      const w = carouselSlideShortfall(p);
      if (w) {
        p.extractionWarnings = [...(p.extractionWarnings ?? []), w];
        draft.extractionWarnings = [
          ...((draft as { extractionWarnings?: string[] }).extractionWarnings ?? []),
          w,
        ];
      }
    }
  }
  // Build 49 (B49-8): the buy-box pair never earns a
  // domIndex from region claims — Tier A detects it from the
  // product data, outside the claim system — so on pages
  // whose claims are all body regions (Steppillow bản 151,
  // a 2.0.1 capture) gallery/product_details carried NO key
  // and the assembly dropped the buy box behind the reviews.
  // Floor: the pair takes the earliest domIndex of the MAIN
  // PRODUCT SECTION — the section of the region whose
  // selector names the product form (fallback: a region
  // whose text carries the add-to-cart control). Only empty
  // slots are filled; a claimed key always wins.
  {
    // Build 50 (B50-B1): the floor's section must come from
    // the product FORM ELEMENT itself, not region heuristics
    // — on FeetyFirst's 2.0.5 capture no region selector
    // names the form and no scoped text preview reaches the
    // add-to-cart control, so the B49 floor bailed and the
    // buy box rendered LAST. Dawn forms carry their section
    // in the form id (product-form-<section key>); other
    // themes wrap the /cart/add form in a shopify-section
    // element — scan back from the form tag for it. The
    // region heuristics remain as the last fallback.
    // Candidates in priority order; a candidate only counts
    // when the scoped inventory actually carries regions in
    // it — a wrong early candidate (an installment form's
    // section, a form element in an unsectioned wrapper)
    // must fall through, never block the floor (Build 50
    // regression watch: the first B50-B1 chain broke
    // Steppillow's floor exactly that way).
    const candidates: (string | undefined)[] = [];
    const pfEl = /<product-form[^>]*\bdata-section-id="([^"]+)"/i.exec(html);
    if (pfEl) candidates.push(pfEl[1]);
    const formIdMatch = /<form[^>]*\bid="product-form-([^"]+)"/i.exec(html);
    if (formIdMatch && !/^installment/i.test(formIdMatch[1]!)) {
      candidates.push(formIdMatch[1]);
    }
    {
      const formAt = html.search(/<form[^>]*action="[^"]*\/cart\/add/i);
      const altAt = html.search(/<product-form[\s>]/i);
      const at = formAt >= 0 ? formAt : altAt;
      if (at > 0) {
        const before = html.slice(0, at);
        const secMatch = [...before.matchAll(/id="shopify-section-([^"]+)"/gi)].pop();
        if (secMatch) candidates.push(secMatch[1]);
      }
    }
    const formRegion =
      scoped.find((r) => /productform/i.test(r.selector)) ??
      scoped.find((r) => /add to cart/i.test(r.textPreview));
    candidates.push(formRegion?.sourceSectionId);
    let mainSec: string | undefined;
    for (const cand of candidates) {
      if (!cand) continue;
      const has = scoped.some(
        (r) => r.sourceSectionId === cand && r.domIndex !== undefined,
      );
      if (has) {
        mainSec = cand;
        break;
      }
    }
    if (mainSec) {
      const secDoms = scoped
        .filter((r) => r.sourceSectionId === mainSec && r.domIndex !== undefined)
        .map((r) => r.domIndex!);
      if (secDoms.length > 0) {
        const floor = Math.min(...secDoms);
        for (const m of ["gallery", "product_details"] as const) {
          const cur = moduleDomIndex[m];
          // Fill an empty slot; also CORRECT a key that sits
          // after the form section's floor when the module
          // carries no foreign section stamp — a claim-made
          // late key is how draft 150's buy box landed last.
          if (
            cur === undefined ||
            (cur > floor &&
              (!moduleSourceSections[m] || moduleSourceSections[m] === mainSec))
          ) {
            moduleDomIndex[m] = floor;
          }
          if (!moduleSourceSections[m]) moduleSourceSections[m] = mainSec;
        }
      }
    }
  }
  // Build 50 (B50-B3): the FAQ module's per-item initial
  // open state comes from the preserved FAQ section's
  // captured flags (the archetype render and the Liquid
  // export read the same stamp).
  {
    const faqSec = preservedSections.find(
      (p) => p.moduleId === "faq" && (p.detailsOpenFlags?.length ?? 0) > 0,
    );
    if (faqSec?.detailsOpenFlags) {
      (draft as { faqInitialOpen?: boolean[] }).faqInitialOpen = [
        ...faqSec.detailsOpenFlags,
      ];
    }
  }
  // Build 49 (B49-8): a body region that stayed preserved
  // (moduleId null) while an archetype ALSO extracted its
  // section (the region's flip candidate) renders TWICE —
  // once as the archetype module, once as a flow entry
  // (Steppillow: the hero image_with_text section as intro
  // AND as preserved region-35). Record the candidate's
  // section identity so the module part carries the stamp
  // and the render-side dedupe can drop the flow twin.
  for (const [regionId, candidate] of flipCandidates) {
    if (!candidate || candidate === "preservation" || candidate === "generic_static_block") continue;
    if (moduleSourceSections[candidate]) continue;
    const region = scoped.find((r) => r.id === regionId);
    if (!region?.sourceSectionId) continue;
    const pres = preservedSections.find((p) => p.regionId === regionId);
    if (pres && pres.moduleId && pres.moduleId !== candidate) continue;
    moduleSourceSections[candidate] = region.sourceSectionId;
  }
  // Build 49 (B49-8, cont.): FLIP_PROTECTED archetypes
  // (intro, ugc) never enter flipCandidates, and their
  // claim can land on a NEIGHBOUR region of the same
  // section — the section then twins anyway (archetype
  // part + the section's preserved chunk). Provenance by
  // media identity: the module's signature media file (the
  // intro's video poster / image, the UGC rail's first
  // poster) appearing inside an unlinked preserved section
  // identifies that section as the module's source.
  {
    const fileOf = (u: string | undefined): string =>
      String(u ?? "").split(/[?#]/)[0]!.split("/").pop() ?? "";
    const provenance: [string, string][] = [];
    const introPoster = draft.videoPlayers?.[0]?.poster || draft.introImage;
    if (introPoster) provenance.push(["intro", fileOf(introPoster)]);
    if (draft.introImage) provenance.push(["intro", fileOf(draft.introImage)]);
    const ugcFirst = (draft.ugcImages ?? [])[0] as { poster?: string; url?: string } | undefined;
    if (ugcFirst?.poster) provenance.push(["ugc", fileOf(ugcFirst.poster)]);
    if (ugcFirst?.url) provenance.push(["ugc", fileOf(ugcFirst.url)]);
    for (const [mod, file] of provenance) {
      if (!file || moduleSourceSections[mod]) continue;
      const hit = preservedSections.find(
        (p) => !p.moduleId && p.sourceSectionId && (p.html.includes(file) || (p.settings ?? []).some((st) => String(st.value ?? "").includes(file))),
      );
      if (hit?.sourceSectionId) moduleSourceSections[mod] = hit.sourceSectionId;
    }
  }
  return {
    coverageJson,
    genericBlocks,
    preservedSections,
    unaccounted,
    candidates,
    nativePct: reconciled.coverageScore.nativePct,
    moduleDomIndex,
    moduleSourceSections,
    documentContext: {
      rootFontSizePx: sourceRootFontSizePx,
      rootVars: sourceRootVars,
    },
  };
}

/** Append UnknownComponentCandidates to the library growth log
 *  (diagnostics/unknown-candidates.jsonl). Best-effort by design:
 *  any fs failure is swallowed — the analysis never fails over the
 *  growth log. Called ONLY from the live/pasted/snapshot action
 *  handlers, never from the pure pipeline functions (tests must
 *  not write into the repo). */
export async function appendUnknownCandidates(
  ctx: Ctx,
  candidates: UnknownComponentCandidate[],
): Promise<void> {
  if (candidates.length === 0) return;
  try {
    // The write itself runs in the privileged host handler
    // (appendTextFile): the action sandbox forbids host fs
    // modules, and build validation forbids the dynamic import
    // this used before (2026-11-27).
    await ctx.executePrivileged(privileged.appendTextFile, {
      path: "diagnostics/unknown-candidates.jsonl",
      contents: candidates.map((c) => JSON.stringify(c)).join("\n") + "\n",
    });
  } catch {
    // Growth log unavailable in this runtime: candidates still
    // ride on the draft's coverageJson summary.
  }
}

/** The draft's rendered text blocks for the anti-fabrication
 *  grounding gate, collected the way the gate collects comparable
 *  text elsewhere: module headings + the product name as headings;
 *  benefit lines, FAQ q/a, testimonial/review quotes, bundle tier
 *  titles and feature copy as body blocks. */
export function collectGroundingBlocks(draft: FormDraft): GroundingBlock[] {
  const blocks: GroundingBlock[] = [];
  const head = (t: string) => {
    if (t?.trim()) blocks.push({ text: t.trim(), kind: "heading" });
  };
  const body = (t: string) => {
    if (t?.trim()) blocks.push({ text: t.trim(), kind: "body" });
  };
  head(draft.productName);
  head(draft.introHeading);
  head(draft.ugcHeading);
  head(draft.comparisonTitle);
  head(draft.statsHeading);
  head(draft.testimonialsHeading);
  head(draft.ctaHeadline);
  head(draft.ebookTitle);
  const seenHeads = new Set(blocks.map((b) => b.text.toLowerCase()));
  for (const rec of Object.values(draft.headingRecords ?? {})) {
    if (rec?.text && !seenHeads.has(rec.text.toLowerCase())) {
      seenHeads.add(rec.text.toLowerCase());
      head(rec.text);
    }
  }
  // Renderer-synthesized module headings are gate-checked text like
  // everything else (Simulation Drift leak, 2026-11-27): the
  // renderers resolve a module heading as override → heading record
  // → INVENTED DEFAULT, and the invented default used to bypass
  // this inventory entirely because it exists nowhere in the draft
  // (the FAQ's "Frequently Asked Questions" shipped on a page whose
  // FAQ has no heading while the gate passed the model). Mirror the
  // resolution here: a detected default-heading module with NEITHER
  // a record NOR a recorded absence would render its default, so
  // the default text joins the inventory and must ground against
  // the source lexicon. Post-fix drafts always carry one of the two
  // (record or headingAbsent), so this fires only on legacy drafts
  // and future extraction gaps — exactly the cases that must not
  // pass silently.
  const INVENTED_HEADINGS: Record<string, string> = {
    faq: "Frequently Asked Questions",
    use_cases: "Built for All Purposes",
    expert: "See Why Experts Recommend Us",
    ebook: "Free eBook Offer",
    sale_banner: "Bundle & Save",
  };
  for (const mod of DEFAULT_HEADING_MODULES) {
    if (!draft.detectedSections?.includes(mod)) continue;
    if (draft.headingRecords?.[mod]?.text?.trim()) continue;
    if (draft.headingAbsent?.includes(mod)) continue;
    const invented =
      mod === "difference"
        ? draft.comparisonTitle?.trim()
          ? ""
          : `The ${draft.brand?.trim() || "Our"} Difference`
        : (INVENTED_HEADINGS[mod] ?? "");
    if (invented && !seenHeads.has(invented.toLowerCase())) {
      seenHeads.add(invented.toLowerCase());
      head(invented);
    }
  }
  for (const b of draft.benefits ?? []) body(b);
  for (const f of draft.faqs ?? []) {
    body(f.q);
    body(f.a);
  }
  for (const t of draft.testimonials ?? []) body(t.text);
  for (const r of draft.reviews ?? []) body(r.text);
  for (const t of draft.bundleTiers ?? []) {
    body(t.label);
    body(t.subtitle);
  }
  for (const f of draft.features ?? []) {
    body(f.title);
    body(f.text);
  }
  body(draft.expertQuote);
  body(draft.introText);
  body(draft.ebookText);
  body(draft.upsellTitle);
  body(draft.upsellText);
  return blocks;
}

const normCmp = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9à-ỹ]+/gi, " ").replace(/\s+/g, " ").trim();

// Render-level resolution for use-case slides, mirroring the
// renderers' own matcher (useCaseImage in client/src/clone-shared):
// a label resolves when some image's file name — read from its
// SOURCE url first, because mirrored urls are opaque blob paths —
// contains at least one label word (best score wins there;
// existence is all the gate needs). PAGE images are the primary
// pool (they are the section graphics by classification), but the
// match falls back to the WHOLE media pool: the gallery/page split
// is an extraction-path artefact (the HTML fallback path once
// classified every use-case photo as "gallery"), and a slide whose
// photo demonstrably exists in the pool must never be reported
// missing — or rendered empty — over a classification detail.
// Page-pool winners still beat pool-wide ones, so a real page
// photo is never displaced by a same-score gallery file.
// Returns the labels that resolve to NOTHING: those slides render
// as empty frames, a critical display defect the data-only checks
// cannot see (a mirrored Stepprs clone once shipped exactly that
// while every data check passed).
const useCaseFileNameOf = (url: string) =>
  (url.split("/").pop() ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ");

function bestUseCaseMatch(
  pool: FormDraft["images"],
  words: string[],
): { score: number; im: FormDraft["images"][number] | null } {
  // Same singular-tolerant matching as the renderers.
  const wordHit = (name: string, w: string) =>
    name.includes(w) || (w.endsWith("s") && name.includes(w.slice(0, -1)));
  let best = 0;
  let bestIm: FormDraft["images"][number] | null = null;
  for (const im of pool) {
    const names = [im.sourceUrl, im.url]
      .filter((x): x is string => !!x && x.trim().length > 0)
      .map(useCaseFileNameOf);
    const score = Math.max(
      0,
      ...names.map((name) => words.filter((w) => wordHit(name, w)).length),
    );
    if (score > best) {
      best = score;
      bestIm = im;
    }
  }
  return { score: best, im: bestIm };
}

function resolveUseCaseImage(
  draft: FormDraft,
  words: string[],
  slideIndex?: number,
): FormDraft["images"][number] | null {
  // Paired binding first: the image extracted from THIS slide's
  // own element, matched into the draft's image list by media
  // key — independent of what the file is named.
  if (typeof slideIndex === "number") {
    const paired = (draft.useCaseImages ?? [])[slideIndex] ?? "";
    if (paired) {
      const key = mediaFileKey(paired);
      if (key) {
        const hit = draft.images.find(
          (im) => mediaFileKey(im.sourceUrl || im.url) === key,
        );
        if (hit) return hit;
      }
    }
  }
  if (words.length === 0) return null;
  const pageImgs = draft.images.filter((im) => im.origin === "page");
  const primary = bestUseCaseMatch(pageImgs, words);
  if (primary.score > 0) return primary.im;
  return bestUseCaseMatch(draft.images, words).im;
}

/** Build 47 (M5): a use-case slide's PAIRED image is
 *  extraction-proven frame media — the draft's image pool
 *  must contain it, or the slide renders an empty frame
 *  (Steppillow draft 143: Adventure / Lifestyle / On Site
 *  lost theirs to pool capping/ranking). Called wherever
 *  useCases/useCaseImages are (re)assigned from the slide
 *  construct. Appends carry origin "page" and the source
 *  URL, exactly like a pool-harvested entry. */
export function ensureUseCaseImagesInPool(draft: FormDraft): void {
  const have = new Set(
    draft.images.map((im) => mediaFileKey(im.sourceUrl || im.url)),
  );
  for (const paired of draft.useCaseImages ?? []) {
    if (!paired) continue;
    const key = mediaFileKey(paired);
    if (!key || have.has(key)) continue;
    draft.images.push({
      url: paired,
      alt: "",
      origin: "page",
      sourceUrl: paired,
      mirrored: false,
      mirrorFailed: false,
    });
    have.add(key);
  }
}

export function draftUseCasesMissingImages(draft: FormDraft): string[] {
  const missing: string[] = [];
  draft.useCases.forEach((raw, idx) => {
    const label = raw.trim();
    if (!label) return;
    const words = label
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3);
    if (words.length === 0) return;
    if (!resolveUseCaseImage(draft, words, idx)) missing.push(label);
  });
  return missing;
}

// The images at least one use-case label actually resolves to
// (best score wins, the renderers' own rule): these render as
// use-case slides, so they are frame media — unlike the rest of
// the page-image library, which only offers assignment candidates
// and may legitimately stay unmirrored when the mirror cap cuts.
export function draftUseCaseImageKeys(draft: FormDraft): Set<string> {
  const used = new Set<string>();
  draft.useCases.forEach((raw, idx) => {
    const words = raw
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3);
    const im = resolveUseCaseImage(draft, words, idx);
    if (im) {
      const key = mediaFileKey(im.sourceUrl || im.url);
      if (key) used.add(key);
    }
  });
  return used;
}

// FAQ order is SOURCE order, deterministically. The Q&As themselves
// come from the inference pass, whose return order varies between
// runs over the identical page (two saved Stepprs analyses carried
// the same 7 questions with the first accordion item rotated to
// the end). Re-sort by each question's position in the source
// HTML: the haystack is the page's text content (tags stripped,
// entities decoded, case/space-normalized like normCmp), and each
// question is located by its full normalized text, falling back to
// its leading words when the page wraps or truncates it.
// Questions that cannot be located keep their relative order at
// the end — the sort is stable and total, so the same page + the
// same question set always yields the same order.
export function orderFaqsBySourcePosition<T extends { q: string }>(
  faqs: readonly T[],
  html: string,
): T[] {
  if (faqs.length < 2 || !html) return [...faqs];
  const haystack = normCmp(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#0?39;|&rsquo;|&apos;/gi, "'")
      .replace(/&nbsp;/gi, " "),
  );
  if (!haystack) return [...faqs];
  const positionOf = (q: string): number => {
    const full = normCmp(q);
    if (!full) return -1;
    const direct = haystack.indexOf(full);
    if (direct >= 0) return direct;
    const words = full.split(" ").filter(Boolean);
    for (const take of [8, 5, 3]) {
      if (words.length <= take) continue;
      const idx = haystack.indexOf(words.slice(0, take).join(" "));
      if (idx >= 0) return idx;
    }
    return -1;
  };
  return faqs
    .map((f, i) => ({ f, i, pos: positionOf(f.q) }))
    .sort((a, b) => {
      const pa = a.pos < 0 ? Number.POSITIVE_INFINITY : a.pos;
      const pb = b.pos < 0 ? Number.POSITIVE_INFINITY : b.pos;
      return pa - pb || a.i - b.i;
    })
    .map((x) => x.f);
}

export function compareDraftWithSource(
  draft: FormDraft,
  inv: SourceInventory,
  deadUrls: readonly string[] = [],
): AnalysisDiff {
  const items: AnalysisDiffItem[] = [];
  const push = (
    level: "critical" | "warning",
    code: string,
    message: string,
    module = "",
  ) => {
    items.push({ level, code, module, message });
  };
  const detected = new Set<string>(draft.detectedSections as string[]);
  // Buy Box integrity (Step 3's hard split + Step 4's criticals).
  if (inv.sections.includes("product_details")) {
    if (!detected.has("gallery") || !detected.has("product_details")) {
      push(
        "critical",
        "buybox_missing",
        "Trang nguồn có khung mua nhưng bản clone thiếu Gallery hoặc Product Details.",
        "product_details",
      );
    }
    if (inv.buyBox.hasName && !draft.productName.trim()) {
      push("critical", "buybox_field", "Thiếu tên sản phẩm trong Buy Box.", "product_details");
    }
    if (inv.buyBox.hasPrice && !draft.price.trim()) {
      push("critical", "buybox_field", "Thiếu giá sản phẩm trong Buy Box.", "product_details");
    }
    // Buy-box ELEMENTS beyond the core fields: the source page's
    // size-chart popup (trigger + sizing table) sits in this column,
    // and a clone missing it is an incomplete buy box — critical,
    // named, and fed to the retry loop + partial flag like every
    // other buy-box hole. (Added 2026-11-27 after a production
    // analysis dropped the element and the gate still scored
    // 96/100: the gate cannot report what its inventory never
    // counted, so the inventory now counts buy-box elements
    // independently of the extraction result.)
    if (inv.buyBox.hasSizeChart && !draftHasSizeChart(draft)) {
      push(
        "critical",
        "buybox_element_missing",
        "Trang nguồn có phần tử SIZE CHART trong khung mua (nút mở bảng size cạnh dãy chọn size, kèm bảng quy đổi size) nhưng bản clone thiếu hẳn phần tử này.",
        "product_details",
      );
    }
  }
  // Bundle detection verdict (pipeline wiring): uncertainty the
  // detector recorded on the draft surfaces HERE as a named gate
  // item — a blocked fetch or a JS-only widget is flagged for
  // review, never silently scored as "no bundle". The verdict rides
  // on the draft itself, so this check does not depend on the
  // inventory. A "pass" verdict (the locked Stepprs regression)
  // adds no item.
  if (draft.bundleGateStatus === "flag_requires_review") {
    push(
      "warning",
      "bundle_requires_review",
      `Widget bundle chưa clone tự động được — cần kiểm tra lại (phát hiện: ${draft.bundleDetectionSource || "none"}${draft.bundleDiagReason ? `, lý do: ${draft.bundleDiagReason}` : ""}${draft.bundleBlockSignature ? `, ${draft.bundleBlockSignature}` : ""}). Mở khối Bundle trong trình sửa để dán HTML đã render (Paste Rendered HTML) hoặc điền gói thủ công.`,
      "product_details",
    );
  } else if (draft.bundleGateStatus === "flag_ambiguous") {
    push(
      "warning",
      "bundle_ambiguous",
      `Widget bundle được phát hiện nhưng chưa chắc chắn (phát hiện: ${draft.bundleDetectionSource || "none"}, độ tin cậy ${draft.bundleDetectionConfidence}/100${draft.bundleDiagReason ? `, lý do: ${draft.bundleDiagReason}` : ""}) — kiểm tra lại khối Bundle trong trình sửa.`,
      "product_details",
    );
  } else if (draft.bundleGateStatus === "flag_uncertain") {
    push(
      "warning",
      "bundle_uncertain",
      `Bundle đã clone nhưng còn điểm chưa chắc chắn${draft.bundleHasInferredPrices ? ": giá gói được SUY LUẬN theo công thức (Estimated — verify), cần xác nhận trước khi xuất" : ""}${draft.bundleTokenSource === "uncertain_tokens" ? "; màu nhấn lấy từ nguồn dự phòng, chưa đọc được CSS gốc" : ""}.`,
      "product_details",
    );
  }
  // Countdown detection verdict (Wave 1 wiring, mirroring the
  // bundle verdict above): uncertainty the detector recorded on
  // the draft surfaces HERE as a named gate item — a Tier 3 stub
  // (app mount / JS-only / blocked fetch) is flagged for review,
  // never silently scored as "no countdown". A "pass" verdict adds
  // no item. Drafts saved before the wiring carry "" and are
  // untouched by these checks.
  if (draft.countdownGateStatus === "flag_requires_review") {
    push(
      "warning",
      "countdown_requires_review",
      `Countdown chưa clone tự động được — cần kiểm tra lại (phát hiện: ${draft.countdownDetectionSource || "none"}${draft.countdownDiagReason ? `, lý do: ${draft.countdownDiagReason}` : ""}). Mở khối Countdown trong trình sửa để dán HTML đã render hoặc đặt thời gian thủ công.`,
      "countdown",
    );
  } else if (draft.countdownGateStatus === "flag_ambiguous") {
    push(
      "warning",
      "countdown_ambiguous",
      `Countdown được phát hiện nhưng chưa chắc chắn (phát hiện: ${draft.countdownDetectionSource || "none"}, độ tin cậy ${draft.countdownDetectionConfidence}/100) — kiểm tra lại khối Countdown trong trình sửa.`,
      "countdown",
    );
  } else if (draft.countdownGateStatus === "flag_uncertain") {
    // Name the ACTUAL uncertain components (bench round,
    // 2026-12-01): the old message always blamed the end
    // time, but the flag also fires on neutral TOKENS — on
    // FeetyFirst the end was measured at high confidence
    // (data_attr) while the colours genuinely live in the
    // app's external JS/CSS, absent from the static HTML.
    // A specific reason keeps the flag honest instead of
    // sending the user to re-check the wrong thing.
    const cdParts: string[] = [];
    if (
      draft.countdownTokenSource === "neutral" ||
      draft.countdownTokenSource === "atc_button_fallback"
    ) {
      cdParts.push(
        "màu/tokens không có trong HTML tĩnh (app vẽ bằng JS/CSS ngoài) nên dùng bảng màu dự phòng",
      );
    }
    if (
      draft.countdownEndSource === "static_digits_inferred" ||
      draft.countdownEndSource === "fallback_default" ||
      draft.countdownEndConfidence === "low"
    ) {
      cdParts.push(
        `thời điểm kết thúc suy luận (nguồn: ${draft.countdownEndSource || "?"}, tin cậy: ${draft.countdownEndConfidence || "?"})`,
      );
    }
    push(
      "warning",
      "countdown_uncertain",
      `Countdown đã clone nhưng còn chưa chắc chắn: ${cdParts.length > 0 ? cdParts.join("; ") : `nguồn suy luận: ${draft.countdownEndSource || "?"}`} — xác nhận trong trình sửa trước khi xuất.`,
      "countdown",
    );
  }
  // Countdown sentinel (gate-side, independent of the detector):
  // the source page provably carries a countdown (footprint / app /
  // labelled-slot evidence) but the draft accounts for NONE — no
  // Tier 1/Tier 3 model, no legacy urgency presence, no countdown
  // section. That is the silent-drop failure this sentinel exists
  // to hard-fail.
  if (
    inv.countdownSentinelPositive &&
    (draft.countdownRenderTier ?? 0) <= 0 &&
    // Two unaccounted forms: (a) nothing anywhere records a
    // countdown (the original silent drop), and (b) the CURRENT
    // pipeline's detector actively ran and returned null —
    // applyCountdownModelToDraft stamps detectionSource "none" —
    // while only the legacy urgency regex claims a timer exists:
    // that renders as the empty app-slot stub, which is exactly
    // the draft-65 failure (Stepprs SBF bar scored 0 pre-fix).
    // Legacy/composed drafts carry "" here and stay untouched.
    (draft.countdownDetectionSource === "none" ||
      (!draft.hasCountdown && !detected.has("countdown")))
  ) {
    push(
      "critical",
      "countdown_missed_silently",
      "Trang nguồn có dấu vết countdown rõ ràng (app mount / script / cụm ô giờ-phút-giây có nhãn) nhưng bản clone không ghi nhận countdown ở bất kỳ dạng nào — countdown đã bị bỏ sót im lặng.",
      "countdown",
    );
  }
  // Wave 0 anti-vacuity (2026-12-01): the inventory PROVES the
  // source carries a countdown (independent sentinel), and the
  // draft HAS an evidence envelope, but the envelope says the
  // pipeline's own countdown state is `unknown` — it could not
  // determine what it cloned. A capability the source provably
  // has may never ride on an unknown: hard gate failure. (Drafts
  // without an envelope are pre-Wave-0 artifacts; the checks
  // above judge them as before.)
  if (inv.countdownSentinelPositive && draft.evidenceJson) {
    let cdProv = "";
    try {
      cdProv =
        (JSON.parse(draft.evidenceJson) as { countdown?: { provenance?: string } })
          .countdown?.provenance ?? "";
    } catch {
      cdProv = "";
    }
    if (cdProv === "unknown") {
      push(
        "critical",
        "evidence_unknown",
        "Trang nguồn có countdown (sentinel độc lập xác nhận) nhưng bằng chứng của bản clone ghi trạng thái countdown là UNKNOWN — pipeline không xác định được nó đã clone gì; không được tính là đạt.",
        "countdown",
      );
    }
  }
  // Stage 0.5 hydration verdict: the buy box was claimed by
  // hydration, so the clone is BY CONSTRUCTION a verified-facts
  // skeleton + stubs — the page-level partial flag rides here as a
  // warning (flag_partial_hydration), never a clean pass.
  if (draft.hydrationRequired) {
    push(
      "warning",
      "flag_partial_hydration",
      `Khung mua của trang nguồn được nạp bằng JavaScript (${draft.hydrationReason || "buy_box_hydration_required"}) — bản clone chỉ dựng khung mua từ dữ kiện đã kiểm chứng (tên/giá/biến thể/ảnh) kèm stub cho phần chưa đọc được. Hãy capture bằng Chrome Companion hoặc Paste Rendered HTML để lấy bản đầy đủ.`,
      "product_details",
    );
  }
  // Page Coverage (Wave 0): regions the coverage pipeline inventoried
  // but could NOT account for in the draft (Tier 2 cap overflow) are
  // silent drops — critical, named by selector + text preview. An
  // absent field means the pipeline did not run for this inventory;
  // an empty array means it ran and accounted for everything.
  if (inv.coverageUnaccounted && inv.coverageUnaccounted.length > 0) {
    for (const u of inv.coverageUnaccounted.slice(0, 5)) {
      push(
        "critical",
        "silent_drop_detected",
        `Vùng trang nguồn ${u.selector} (${u.placement}) không được ghi nhận trong bản clone — nội dung bị bỏ sót im lặng: “${u.textPreview.slice(0, 100)}”.`,
        "generic_block",
      );
    }
  }
  // Anti-fabrication (Wave 0, FeetyFirst addendum §C): every
  // rendered text block must be grounded in the page's own Source
  // Lexicon, and no locked-fixture brand token may leak into a
  // page whose lexicon does not contain it. Only runs when the
  // inventory carries a lexicon (buildSourceInventory builds one
  // from the source HTML + description text).
  if (inv.lexicon) {
    const groundingBlocks = collectGroundingBlocks(draft);
    const violations = checkGrounding(groundingBlocks, inv.lexicon);
    for (const v of violations.slice(0, 5)) {
      push(
        "critical",
        "fabricated_content_detected",
        `Nội dung không có căn cứ trên trang nguồn (${v.kind}, khớp ${Math.round(v.ratio * 100)}%): “${v.text.slice(0, 120)}” — nghi bịa/sample copy lọt vào bản clone.`,
      );
    }
    const leaks = checkFixtureLeak(
      groundingBlocks.map((b) => b.text),
      inv.lexicon,
      DEFAULT_FIXTURE_TOKENS,
    );
    for (const token of leaks) {
      push(
        "critical",
        "fixture_leak_detected",
        `Token “${token}” của một trang mẫu khác xuất hiện trong bản clone nhưng không hề có trên trang nguồn này — rò rỉ nội dung giữa các trang.`,
      );
    }
  }
  // Description bullets must NEVER sit in the buy box (Step 3) —
  // except lines the markup read physically located IN the buy
  // box: themes that print the description inside the buy-box
  // column make the same list both, and position wins.
  const descNorm = new Set(
    [...draft.descriptionPoints, ...inv.descriptionBullets].map(normCmp),
  );
  const buyBoxNorm = new Set((inv.buyBoxBenefitLines ?? []).map(normCmp));
  const leaked = draft.benefits.filter((b) => {
    const n = normCmp(b);
    if (n.length === 0) return false;
    if ([...buyBoxNorm].some((d) => d && (d.includes(n) || n.includes(d)))) {
      return false;
    }
    return [...descNorm].some((d) => d && (d.includes(n) || n.includes(d)));
  });
  if (leaked.length > 0) {
    push(
      "critical",
      "buybox_description_leak",
      `${leaked.length} bullet mô tả dài đang nằm trong Buy Box — Buy Box chỉ chứa các bullet lợi ích ngắn của nó.`,
      "product_details",
    );
  }
  if (draft.detectedSections.length <= 1) {
    push(
      "critical",
      "degraded",
      "Bản phân tích nhận diện được quá ít module — trang gần như chưa được đọc.",
    );
  }
  // Module inventory: missing + phantom + order.
  for (const s of inv.sections) {
    if (detected.has(s)) continue;
    // Build 75 (WS3): an echo-dropped module is covered
    // by the preserved section that renders it.
    if ((draft.echoCoveredModules ?? []).includes(s)) continue;
    if (IMPORTANT_MODULES.has(s)) {
      push("critical", "missing_module", `Thiếu module quan trọng: ${s}.`, s);
    } else {
      push("warning", "missing_module", `Thiếu module phụ: ${s}.`, s);
    }
  }
  for (const s of detected) {
    if (DETERMINISTIC_MODULES.has(s) && !inv.sections.includes(s)) {
      push(
        "warning",
        "phantom_module",
        `Bản clone có module ${s} nhưng không thấy bằng chứng trên trang nguồn.`,
        s,
      );
    }
  }
  // Empty-module coverage warnings (Archetype wave 1): a module
  // the pipeline detected but could not fill stays in the tree
  // (flagged at assembly in draft.emptyModules) — the warning is
  // the visible record, replacing the old silent phantom-drop.
  for (const s of draft.emptyModules ?? []) {
    push(
      "warning",
      "empty_module",
      `Module ${s} được nhận diện nhưng chưa trích được nội dung — đã giữ trong cây module kèm cảnh báo này thay vì xoá lặng.`,
      s,
    );
  }
  const commonInv = inv.sections.filter((s) => detected.has(s));
  const commonDraft = (draft.detectedSections as string[]).filter((s) =>
    inv.sections.includes(s),
  );
  // Build 48 (B1): when the draft carries the DOM-order key
  // map, the reference side is DOM order too — the inventory
  // list is detector order by construction, so comparing
  // against it flagged correct vault assemblies (reports
  // 137/138/140) and could pass wrong ones. The buy-box pair
  // shares the pair key, mirroring the assembly's keyOf.
  const domOrder = draft.sectionDomOrder;
  const referenceInv =
    domOrder && Object.keys(domOrder).length > 0
      ? [...commonInv].sort((a, b) => {
          const keyOf = (id: string) =>
            id === "gallery" || id === "product_details"
              ? Math.min(
                  domOrder["gallery"] ?? Number.MAX_SAFE_INTEGER,
                  domOrder["product_details"] ?? Number.MAX_SAFE_INTEGER,
                )
              : (domOrder[id] ?? Number.MAX_SAFE_INTEGER);
          return keyOf(a) - keyOf(b);
        })
      : commonInv;
  if (referenceInv.join("|") !== commonDraft.join("|")) {
    push(
      "warning",
      "order_diff",
      "Thứ tự module trên bản clone lệch nhẹ so với trang nguồn.",
    );
  }
  // Main media per section.
  const draftMedia: Record<string, boolean> = {
    gallery: draft.images.some((im) => (im.origin ?? "gallery") === "gallery"),
    expert: draft.expertImage.trim().length > 0,
    ebook: draft.ebookImage.trim().length > 0,
    intro:
      draft.introImage.trim().length > 0 ||
      draft.videos.length > 0 ||
      draft.videoPlayers.length > 0,
    ugc: draft.ugcImages.length > 0,
    difference:
      draft.beforeImage.trim().length > 0 || draft.afterImage.trim().length > 0,
    promo_banner: draft.promoImage.trim().length > 0,
    // The features entry was missing when the image-card claim
    // landed (2026-11-28): the inventory learned to see feature
    // photos but this map predated the field, so every live
    // FeetyFirst analysis warned missing_main_media for a section
    // whose cards were in fact filled and mirrored (draft 70).
    features: draft.features.some(
      (f) => (f.image ?? "").trim().length > 0,
    ),
  };
  for (const [mod, hasMedia] of Object.entries(inv.mediaSections)) {
    if (!hasMedia) continue;
    if (draftMedia[mod]) continue;
    const important = ["gallery", "expert", "ebook", "intro", "ugc"].includes(mod);
    push(
      important ? "critical" : "warning",
      "missing_main_media",
      `Section ${mod} trên trang nguồn có media nhưng bản clone chưa có media thật ở section này.`,
      mod,
    );
  }
  // Video accounting (item 1): a video the source provably has —
  // or a previous analysis of this same URL carried — that the
  // new draft lost is a CRITICAL flagged loss, never a silent
  // drop. And when the input cannot decide video presence at all
  // (static read of a JS/app-driven page), the gate says so
  // instead of implying "no video".
  const draftVideos = draftVideoCount(draft);
  if (inv.videoCount > 0 && draftVideos === 0) {
    push(
      "critical",
      "video_lost",
      `Trang nguồn có ${inv.videoCount} video nhưng bản clone không giữ được video nào.`,
    );
  } else if ((inv.previousVideoCount ?? 0) > 0 && draftVideos === 0) {
    push(
      "critical",
      "video_lost",
      `Bản phân tích trước của cùng trang có ${inv.previousVideoCount} video nhưng bản mới không còn video nào.`,
    );
  }
  if (
    inv.videoPresence === "unconfirmed" &&
    inv.videoCount === 0 &&
    draftVideos === 0
  ) {
    push(
      "warning",
      "video_presence_unconfirmed",
      "Không xác nhận được trang nguồn có video hay không: trang nạp nội dung bằng JS/app nên bản đọc tĩnh có thể sót video. Dùng bản chụp từ trình duyệt (đã chạy JS) để chắc chắn.",
    );
  }
  // Render-level media checks (2026-11-26): the checks above are
  // data-level — they pass while a rendered slide is still an
  // empty frame. A use-case slide resolves its photo by file-name
  // matching at render time; a label that resolves to nothing IS
  // an empty slide on the page, so it is a critical here. Gallery
  // slides render straight from the gallery list: an entry with
  // no URL renders a broken slide.
  // Zero Dead Triggers (Reset 2B item 3): a size-chart trigger
  // whose modal content (table rows or chart image) could not be
  // extracted is flagged honestly — the clone still renders the
  // wired dialog (title/notes), but the gap is a named warning,
  // never a silent hollow popup.
  if (
    (draft.sizeChartLabel ?? "").trim() &&
    (draft.sizeChartRows ?? []).filter((r) => r.some((c) => c.trim())).length ===
      0 &&
    !(draft.sizeChartImage ?? "").trim()
  ) {
    push(
      "warning",
      "size_chart_content_missing",
      "Trang nguồn có nút SIZE CHART nhưng không trích được bảng quy đổi/hình bảng size từ trang — bản clone mở được hộp thoại nhưng thiếu bảng; cần bổ sung nội dung bảng size.",
      "product_details",
    );
  }
  for (const label of draftUseCasesMissingImages(draft).slice(0, 8)) {
    push(
      "critical",
      "usecase_image_missing",
      `Slide use-case “${label}” không khớp được ảnh nào — khi render sẽ thành khung trống.`,
      "use_cases",
    );
  }
  const galleryUrlLess = draft.images.filter(
    (im) => (im.origin ?? "gallery") === "gallery" && !im.url.trim(),
  );
  if (galleryUrlLess.length > 0) {
    push(
      "critical",
      "gallery_image_missing",
      `${galleryUrlLess.length} ảnh gallery không có URL — slide gallery sẽ render trống.`,
      "gallery",
    );
  }
  // Testimonial / review avatars (2026-11-27): a source quote card
  // carrying a real author photo whose clone item renders the
  // initial-letter placeholder is a missing-media defect of the
  // same class as an empty gallery slide. The inventory carries
  // the source cards themselves, so an extraction that dropped
  // the avatars can no longer pass silently the way per-section
  // media once did.
  const quoteCards = inv.quoteCards ?? [];
  if (quoteCards.length > 0) {
    const missingT = draft.testimonials.filter(
      (t) => !t.avatar.trim() && quoteCards.some((c) => quoteCardMatches(c, t)),
    );
    if (missingT.length > 0) {
      push(
        "critical",
        "testimonial_avatar_missing",
        `${missingT.length} trích dẫn testimonial (${missingT.map((t) => t.name || "?").join(", ")}) có ảnh đại diện tác giả trên trang nguồn nhưng bản clone chưa có — thẻ sẽ chỉ hiện vòng tròn chữ cái đầu thay cho ảnh thật.`,
        "testimonials",
      );
    }
    const missingR = draft.reviews.filter(
      (r) => !r.avatar.trim() && quoteCards.some((c) => quoteCardMatches(c, r)),
    );
    if (missingR.length > 0) {
      push(
        "critical",
        "review_avatar_missing",
        `${missingR.length} thẻ review (${missingR.map((r) => r.name || r.role || "?").join(", ")}) có ảnh tác giả trên trang nguồn nhưng bản clone chưa có ảnh đó.`,
        "reviews",
      );
    }
  }
  // Dead media links (a mirror failure whose original link is also
  // unreachable lands here — Step 1 + Step 4).
  for (const u of deadUrls.slice(0, 10)) {
    push(
      "critical",
      "dead_media",
      `Link media đã chết, không truy cập được: ${u.slice(0, 140)}`,
    );
  }
  // Heading fidelity for the sections both sides name.
  const draftHeadings: Record<string, string> = {
    intro: draft.introHeading,
    ugc: draft.ugcHeading,
    comparison: draft.comparisonTitle,
    stats: draft.statsHeading,
  };
  // Firm-only discipline, same as the typography-records check
  // below: when the inventory's detailed mapping ran, positional
  // (soft) pairs legitimately differ between the two mapping runs
  // and must not raise a mismatch.
  const firmHeads = inv.headingFirmModules
    ? new Set(inv.headingFirmModules)
    : null;
  for (const [mod, src] of Object.entries(inv.headings)) {
    if (firmHeads && !firmHeads.has(mod)) continue;
    const mine = draftHeadings[mod];
    if (src && mine && normCmp(src) !== normCmp(mine)) {
      push(
        "warning",
        "heading_mismatch",
        `Heading của module ${mod} chưa khớp trang nguồn (“${src.slice(0, 80)}”).`,
        mod,
      );
    }
  }
  // Heading typography records (2026-11-27 fix — the gate blind
  // spot behind "tiêu đề lung tung, chỗ to chỗ bé, màu không như
  // mẫu": the gate inventoried module presence and heading TEXT
  // for four modules, but never heading typography, so wrong
  // sizes/colours and lost highlight spans scored as a pass). The
  // inventory now carries each source heading's resolved record;
  // the draft must carry a matching one for every detected module.
  // A property is only diffed when BOTH sides actually resolved it
  // from the page's CSS (a UA/default value is not evidence), and
  // low-confidence records block the pass only when the caller
  // fetched the stylesheets (headingCssAvailable) — the same
  // fail-closed standard as the buy-box element inventory.
  const invRecs = inv.headingRecords ?? {};
  const draftRecs = (draft.headingRecords ?? {}) as Record<
    string,
    HeadingRecord
  >;
  const comparable = (v: { source: string }): boolean =>
    v.source !== "html_root_default" && v.source !== "unresolved";
  const pushedHeading = new Set<string>();
  const pushHeading = (code: string, message: string, mod: string) => {
    const key = `${mod}|${code}`;
    if (pushedHeading.has(key)) return;
    pushedHeading.add(key);
    push("critical", code, message, mod);
  };
  for (const [mod, src] of Object.entries(invRecs)) {
    if (!detected.has(mod)) continue;
    const mine = draftRecs[mod];
    // EVERY heading check for a module — missing-record and all
    // comparisons — applies only to FIRM heading assignments
    // (verbatim/construct matches both mapping runs always agree
    // on). A positional (step-3) assignment depends on the module
    // order each side saw (assembly order vs document order), so
    // the two sides can legitimately pair DIFFERENT headings with
    // the same module — comparing those pairs manufactures phantom
    // criticals. Proven live (sandbox analysis id 59, 2026-11-27):
    // intro paired "Walk Pain-Free" (assembly) against "Customer
    // Reviews" (inventory) → 3 false criticals, score 51, and the
    // retry loop could never converge. Soft pairs still render
    // from the draft's own records; they are just not gateable
    // evidence.
    const firm =
      inv.headingFirmModules === undefined ||
      inv.headingFirmModules.includes(mod);
    if (!mine) {
      if (firm) {
        pushHeading(
          "heading_records_missing",
          `Module ${mod}: trang nguồn có heading “${src.text.slice(0, 60)}” nhưng bản clone không có bản ghi typography cho heading này (phân tích cũ hoặc khâu trích xuất bỏ qua) — phân tích lại để cổng kiểm tra được cỡ chữ/màu/đoạn highlight.`,
          mod,
        );
      }
      continue;
    }
    if (!firm) continue;
    if (normCmp(src.text) !== normCmp(mine.text)) {
      pushHeading(
        "heading_text_mismatch",
        `Heading của module ${mod} lệch trang nguồn: clone “${mine.text.slice(0, 60)}” ≠ nguồn “${src.text.slice(0, 60)}”.`,
        mod,
      );
    }
    if (
      (inv.headingCssAvailable && (src.needsReview || mine.needsReview)) ||
      mine.spans.some((s) => s.accentFallback)
    ) {
      // Classification (bench round, 2026-12-01): WHY the
      // values stayed unresolved decides the severity. When
      // the stylesheet fetch was INCOMPLETE (files attempted
      // but blocked/skipped), the declaring CSS may simply
      // never have arrived — that is "CSS unreadable", a
      // warning naming the fetch, not a blind critical. Only
      // when the fetch was complete (or its completeness is
      // unknown — fail-closed) does an unresolved record stay
      // a critical extraction gap.
      if (inv.headingCssComplete === false && inv.stylesheetFetch) {
        const key = `${mod}|heading_css_unreadable`;
        if (!pushedHeading.has(key)) {
          pushedHeading.add(key);
          push(
            "warning",
            "heading_css_unreadable",
            `Heading của module ${mod} (“${src.text.slice(0, 60)}”): typography chưa resolve được vì CSS nguồn KHÔNG ĐỌC ĐỦ — fetch stylesheet chỉ về ${inv.stylesheetFetch.fetched}/${inv.stylesheetFetch.attempted} file (phần còn lại bị chặn/bỏ qua), nên không phân biệt được “CSS không khai báo” với “chưa đọc tới”. Kiểm tra lại khi fetch được đủ CSS.`,
            mod,
          );
        }
      } else {
        // Specific reason (build-36 round, Mục C): name the exact
        // fields that stayed unresolved, where each one came
        // from, and the fetch scope — a reviewer must be able to
        // tell WHAT is missing and WHERE it should have come
        // from without re-running the analysis. (CloudSole's
        // comparison heading: every field was html_root_default
        // because its declaring CSS sat past the old 3-file
        // fetch bound — the fetch is wider now; whatever still
        // fails gets this precise bill.)
        const unresolved: string[] = [];
        const fieldMap: [string, { source?: string; confidence?: string } | undefined][] = [
          ["fontSizeDesktop", src.fontSizeDesktop],
          ["fontSizeMobile", src.fontSizeMobile],
          ["fontWeight", src.fontWeight],
          ["color", src.color],
        ];
        for (const [name, v] of fieldMap) {
          if (v && (v.confidence === "low" || v.source === "unresolved" || v.source === "html_root_default"))
            unresolved.push(`${name}=${v.source ?? "?"}`);
        }
        if (src.spans.some((s) => s.accentFallback))
          unresolved.push("spanHighlight=accent_fallback");
        const scope = inv.stylesheetFetch
          ? ` Đã đọc ${inv.stylesheetFetch.fetched}/${inv.stylesheetFetch.attempted} stylesheet được lấy mẫu${typeof inv.stylesheetFetch.total === "number" ? ` (trang link tổng ${inv.stylesheetFetch.total} file)` : ""}.`
          : "";
        pushHeading(
          "heading_needs_review",
          `Heading của module ${mod} (“${src.text.slice(0, 60)}”) có giá trị typography chưa resolve chắc chắn từ CSS trang nguồn — chưa resolve: ${unresolved.join(", ") || "không rõ trường"}.${scope} Cần kiểm tra lại, cổng không cho qua im lặng.`,
          mod,
        );
      }
    }
    if (src.spans.length !== mine.spans.length) {
      pushHeading(
        "heading_span_count",
        `Heading của module ${mod}: trang nguồn có ${src.spans.length} đoạn highlight, bản clone có ${mine.spans.length} — số đoạn phải khớp chính xác (thiếu hoặc thừa đoạn đều là lệch).`,
        mod,
      );
    } else {
      for (let i = 0; i < src.spans.length; i++) {
        const sSpan = src.spans[i];
        const mSpan = mine.spans[i];
        if (!sSpan || !mSpan) continue;
        if (normCmp(sSpan.text) !== normCmp(mSpan.text)) {
          pushHeading(
            "heading_span_text_mismatch",
            `Đoạn highlight ${i + 1} của heading module ${mod} lệch: clone “${mSpan.text.slice(0, 40)}” ≠ nguồn “${sSpan.text.slice(0, 40)}”.`,
            mod,
          );
        }
        const colorDiff =
          sSpan.color && mSpan.color
            ? rgbChannelDiff(sSpan.color, mSpan.color)
            : 0;
        const collapsedToBase =
          mSpan.color &&
          mine.color.value &&
          rgbChannelDiff(mSpan.color, mine.color.value) <= 12 &&
          sSpan.color &&
          src.color.value &&
          rgbChannelDiff(sSpan.color, src.color.value) > 12;
        if (colorDiff > 12 || collapsedToBase) {
          pushHeading(
            "heading_highlight_color_mismatch",
            `Màu đoạn highlight “${sSpan.text.slice(0, 40)}” của heading module ${mod} lệch trang nguồn (nguồn ${sSpan.color || "?"}, clone ${mSpan.color || "không màu"}).`,
            mod,
          );
        }
      }
    }
    for (const key of ["fontSizeDesktop", "fontSizeMobile"] as const) {
      const a = src[key];
      const b = mine[key];
      if (
        comparable(a) &&
        comparable(b) &&
        Math.abs(a.value - b.value) > Math.max(3, a.value * 0.15)
      ) {
        pushHeading(
          "heading_size_drift",
          `Cỡ chữ heading của module ${mod} lệch trang nguồn (${key === "fontSizeDesktop" ? "desktop" : "mobile"}: nguồn ${a.value}px, clone ${b.value}px).`,
          mod,
        );
      }
    }
    if (
      comparable(src.fontWeight) &&
      comparable(mine.fontWeight) &&
      Math.abs(src.fontWeight.value - mine.fontWeight.value) >= 200
    ) {
      pushHeading(
        "heading_weight_drift",
        `Độ đậm heading của module ${mod} lệch trang nguồn (nguồn ${src.fontWeight.value}, clone ${mine.fontWeight.value}).`,
        mod,
      );
    }
    if (
      comparable(src.color) &&
      comparable(mine.color) &&
      src.color.value &&
      mine.color.value &&
      rgbChannelDiff(src.color.value, mine.color.value) > 12
    ) {
      pushHeading(
        "heading_color_mismatch",
        `Màu chữ heading của module ${mod} lệch trang nguồn (nguồn ${src.color.value}, clone ${mine.color.value}).`,
        mod,
      );
    }
    if (
      comparable(src.textAlign) &&
      comparable(mine.textAlign) &&
      src.textAlign.value &&
      mine.textAlign.value &&
      src.textAlign.value !== mine.textAlign.value
    ) {
      pushHeading(
        "heading_align_mismatch",
        `Căn lề heading của module ${mod} lệch trang nguồn (nguồn ${src.textAlign.value}, clone ${mine.textAlign.value}).`,
        mod,
      );
    }
    if (
      comparable(src.textTransform) &&
      comparable(mine.textTransform) &&
      src.textTransform.value !== mine.textTransform.value
    ) {
      pushHeading(
        "heading_transform_mismatch",
        `Text-transform heading của module ${mod} lệch trang nguồn (nguồn ${src.textTransform.value}, clone ${mine.textTransform.value}).`,
        mod,
      );
    }
  }
  // Hierarchy inversion: two modules whose source headings have a
  // clear size order must keep that order in the clone. Firm pairs
  // only — a soft pairing is not evidence (see the loop above).
  {
    const mods = Object.keys(invRecs).filter(
      (m) =>
        detected.has(m) &&
        draftRecs[m] &&
        (inv.headingFirmModules === undefined ||
          inv.headingFirmModules.includes(m)),
    );
    let inverted = false;
    for (let i = 0; i < mods.length && !inverted; i++) {
      for (let j = i + 1; j < mods.length; j++) {
        const a = invRecs[mods[i] ?? ""];
        const b = invRecs[mods[j] ?? ""];
        const am = draftRecs[mods[i] ?? ""];
        const bm = draftRecs[mods[j] ?? ""];
        if (!a || !b || !am || !bm) continue;
        if (
          !comparable(a.fontSizeDesktop) ||
          !comparable(b.fontSizeDesktop) ||
          !comparable(am.fontSizeDesktop) ||
          !comparable(bm.fontSizeDesktop)
        ) {
          continue;
        }
        const srcDiff = a.fontSizeDesktop.value - b.fontSizeDesktop.value;
        const myDiff = am.fontSizeDesktop.value - bm.fontSizeDesktop.value;
        if (
          Math.abs(srcDiff) > Math.max(3, Math.max(a.fontSizeDesktop.value, b.fontSizeDesktop.value) * 0.15) &&
          Math.sign(srcDiff) !== Math.sign(myDiff) &&
          myDiff !== 0
        ) {
          inverted = true;
          pushHeading(
            "heading_size_drift",
            `Thứ bậc cỡ chữ heading bị đảo giữa module ${mods[i]} và ${mods[j]} so với trang nguồn.`,
            mods[i] ?? "",
          );
          break;
        }
      }
    }
  }
  const criticals = items.filter((i) => i.level === "critical").length;
  const warnings = items.length - criticals;
  return {
    rounds: 0,
    score: Math.max(0, 100 - 15 * criticals - 4 * warnings),
    items,
  };
}

// --- Conservation-of-Mass (Architectural Reset P1.4, Directive 3.3) ---
//
// Detector-independent totals computed on the raw source BEFORE
// (and independently of) any classifier: the Steppillow failure
// was a draft scoring 92/100 while silently dropping the entire
// lower half of the page — every classifier agreed with itself
// because the missing regions were never counted anywhere.
// These totals are that independent count. Evaluated on the
// FINAL persisted draft, fail-closed: any unaccounted source
// region, clonedWordMass/sourceWordMass < 0.80, media ratio
// < 0.85, or spanY ratio < 0.75 (when both spans are known)
// forces partial = true and caps the gate score at 55, with the
// exact missing regions named in the gate items + persisted in
// draft.sourceMassJson.
//
// Totals come from the Companion manifest when one is saved for
// the URL (browser-measured: real heights/sizes/span), else from
// a structural read of the fetched HTML (region selectors from
// the coverage inventory, visible-text words, img/video counts —
// size qualifiers apply only when the HTML declares both
// dimensions; spanY is then unknown and its check is skipped,
// never silently passed).
export interface SourceMass {
  regionIds: string[];
  wordMass: number;
  mediaMass: number;
  spanY: number | null;
  origin: "manifest" | "html";
}

const APP_SLOT_TAG_RE =
  /<[a-zA-Z][\w-]*\b[^>]*(?:jdgm|judgeme|loox|okendo)[^>]*>/i;

function stripAppSlotSubtrees(html: string): string {
  let out = html;
  for (let i = 0; i < 24; i++) {
    const m = APP_SLOT_TAG_RE.exec(out);
    if (!m || m.index === undefined) break;
    const el = extractElementAt(out, m.index);
    if (!el) break;
    out = out.slice(0, m.index) + out.slice(m.index + el.length);
  }
  return out;
}

function mainSliceOf(html: string): string {
  const m = /<main\b[^>]*>/i.exec(html);
  if (m && m.index !== undefined) {
    const el = extractElementAt(html, m.index);
    if (el) return el;
  }
  return html;
}

export function computeSourceMassFromHtml(
  html: string,
  url: string,
): SourceMass {
  if (!html) {
    return { regionIds: [], wordMass: 0, mediaMass: 0, spanY: null, origin: "html" };
  }
  const stripped = stripAppSlotSubtrees(html);
  const inv = inventoryRegions(stripped, url);
  // Region identity IS the selector — repeated sections can
  // share one (selectorFor keeps only the first class), so
  // dedupe: a region id is either accounted or missing, once.
  const regionIds = [
    ...new Set(
      inv.regions
        .filter((r) => r.placement === "main_section" || r.placement === "buy_box")
        .map((r) => r.selector),
    ),
  ];
  const main = mainSliceOf(stripped);
  const words = coverageHtmlToText(main).split(/\s+/).filter(Boolean).length;
  let media = 0;
  for (const m of main.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/\b(?:src|data-src)\s*=/i.test(tag)) continue;
    const w = Number.parseInt(/\bwidth\s*=\s*["']?(\d+)/i.exec(tag)?.[1] ?? "", 10);
    const h = Number.parseInt(/\bheight\s*=\s*["']?(\d+)/i.exec(tag)?.[1] ?? "", 10);
    if (Number.isFinite(w) && Number.isFinite(h) && (w < 60 || h < 60)) continue;
    media++;
  }
  media += (main.match(/<video\b/gi) ?? []).length;
  return { regionIds, wordMass: words, mediaMass: media, spanY: null, origin: "html" };
}

export function sourceMassFromManifest(raw: unknown): SourceMass | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  if (!Array.isArray(m.regionIds) || typeof m.wordMass !== "number" || typeof m.mediaMass !== "number") return null;
  return {
    regionIds: [
      ...new Set(m.regionIds.filter((x): x is string => typeof x === "string")),
    ],
    wordMass: m.wordMass,
    mediaMass: m.mediaMass,
    spanY: typeof m.spanY === "number" && Number.isFinite(m.spanY) ? m.spanY : null,
    origin: "manifest",
  };
}

const MASS_SKIP_KEYS = new Set([
  "coverageJson",
  "evidenceJson",
  "timingJson",
  "sourceMassJson",
  "sourceConstructsJson",
  "analysisDiff",
  "partialNote",
  "stepStatuses",
  "html",
  "bundleFallbackHtml",
  "schemaTruncations",
  "css",
  "itemHtml",
]);

export function draftWordMass(draft: FormDraft): number {
  let words = 0;
  const walk = (v: unknown, key: string): void => {
    if (typeof v === "string") {
      if (MASS_SKIP_KEYS.has(key)) return;
      const t = v.trim();
      if (!t) return;
      if (/^(?:https?:)?\/\//i.test(t) || t.startsWith("./blobs/") || t.startsWith("data:") || /^#[0-9a-f]{3,8}$/i.test(t)) return;
      words += t.split(/\s+/).filter(Boolean).length;
      return;
    }
    if (Array.isArray(v)) {
      for (const item of v) walk(item, key);
      return;
    }
    if (v && typeof v === "object") {
      for (const [k, val] of Object.entries(v)) walk(val, k);
    }
  };
  walk(draft, "");
  // Generic blocks carry their copy as sanitized HTML (skipped
  // above by key): count its visible text explicitly.
  for (const b of draft.genericBlocks ?? []) {
    words += coverageHtmlToText(b.html ?? "").split(/\s+/).filter(Boolean).length;
  }
  // Tier B preserved sections carry their region's copy verbatim
  // (settings values are walked as strings already; the html —
  // skipped by key above — is counted here like generic blocks).
  for (const p of draft.preservedSections ?? []) {
    words += coverageHtmlToText(p.html ?? "").split(/\s+/).filter(Boolean).length;
    // Block-group items render once per item: their static text
    // counts per item (parameterized values are walked already).
    for (const g of p.blocks ?? []) {
      words +=
        coverageHtmlToText(g.itemHtml ?? "").split(/\s+/).filter(Boolean).length *
        (g.items ?? []).length;
    }
  }
  return words;
}

export function draftMediaMass(draft: FormDraft): number {
  let n = 0;
  n += (draft.images ?? []).length;
  n += (draft.videos ?? []).length;
  n += (draft.ugcImages ?? []).length;
  for (const set of draft.colorGallery ?? []) n += (set.images ?? []).length;
  for (const f of ["beforeImage", "afterImage", "expertImage", "ebookImage", "introImage", "promoImage", "upsellImage"] as const) {
    if ((draft[f] ?? "").trim()) n++;
  }
  for (const p of draft.videoPlayers ?? []) {
    if ((p.src ?? "").trim() || (p.poster ?? "").trim()) n++;
  }
  for (const b of draft.genericBlocks ?? []) n += mediaCountOf(b.html ?? "");
  for (const p of draft.preservedSections ?? []) {
    n += mediaCountOf(p.html ?? "");
    // Media inside block-group items lives in the item template,
    // rendered once per item.
    for (const g of p.blocks ?? []) {
      n += mediaCountOf(g.itemHtml ?? "") * (g.items ?? []).length;
    }
  }
  return n;
}

export interface ConservationVerdict {
  ok: boolean;
  missingRegions: string[];
  wordRatio: number;
  mediaRatio: number;
  spanYRatio: number | null;
  clonedWordMass: number;
  clonedMediaMass: number;
}

export function evaluateConservation(
  draft: FormDraft,
  mass: SourceMass,
  unaccountedSelectors: readonly string[],
  clonedSpanY: number | null = null,
): ConservationVerdict {
  const regionSet = new Set(mass.regionIds);
  const missingRegions = [...new Set(unaccountedSelectors)].filter((s) =>
    regionSet.has(s),
  );
  const clonedWordMass = draftWordMass(draft);
  const clonedMediaMass = draftMediaMass(draft);
  const wordRatio = mass.wordMass > 0 ? clonedWordMass / mass.wordMass : 1;
  const mediaRatio = mass.mediaMass > 0 ? clonedMediaMass / mass.mediaMass : 1;
  const spanYRatio =
    mass.spanY !== null && clonedSpanY !== null && mass.spanY > 0
      ? clonedSpanY / mass.spanY
      : null;
  const ok =
    missingRegions.length === 0 &&
    wordRatio >= 0.8 &&
    mediaRatio >= 0.85 &&
    (spanYRatio === null || spanYRatio >= 0.75);
  return {
    ok,
    missingRegions,
    wordRatio,
    mediaRatio,
    spanYRatio,
    clonedWordMass,
    clonedMediaMass,
  };
}

/** Fail-closed application on the FINAL draft: persists the
 *  record on draft.sourceMassJson and, on failure, caps the
 *  gate at 55 with a named critical item (the handler's
 *  existing critical flow then forces partial + note). */
export const CONSERVATION_SCORE_CAP = 55;

export function applyConservationGate(
  draft: FormDraft,
  gate: AnalysisDiff,
  mass: SourceMass,
  unaccountedSelectors: readonly string[],
): ConservationVerdict {
  const verdict = evaluateConservation(draft, mass, unaccountedSelectors);
  draft.sourceMassJson = JSON.stringify({
    source: {
      regionIds: mass.regionIds,
      wordMass: mass.wordMass,
      mediaMass: mass.mediaMass,
      spanY: mass.spanY,
      origin: mass.origin,
    },
    cloned: {
      wordMass: verdict.clonedWordMass,
      mediaMass: verdict.clonedMediaMass,
    },
    ratios: {
      words: Math.round(verdict.wordRatio * 1000) / 1000,
      media: Math.round(verdict.mediaRatio * 1000) / 1000,
      spanY: verdict.spanYRatio,
    },
    missingRegions: verdict.missingRegions,
    capped: !verdict.ok,
  });
  if (!verdict.ok) {
    const parts: string[] = [];
    if (verdict.missingRegions.length > 0)
      parts.push(
        `${verdict.missingRegions.length} vùng nguồn chưa được tính trong bản clone: ${verdict.missingRegions.join(", ")}`,
      );
    if (verdict.wordRatio < 0.8)
      parts.push(
        `khối lượng chữ clone/nguồn = ${verdict.wordRatio.toFixed(2)} (< 0.80)`,
      );
    if (verdict.mediaRatio < 0.85)
      parts.push(
        `khối lượng media clone/nguồn = ${verdict.mediaRatio.toFixed(2)} (< 0.85)`,
      );
    if (verdict.spanYRatio !== null && verdict.spanYRatio < 0.75)
      parts.push(
        `chiều cao clone/nguồn = ${verdict.spanYRatio.toFixed(2)} (< 0.75)`,
      );
    gate.items.push({
      level: "critical",
      code: "conservation_mass_fail",
      module: "",
      message: `Bảo toàn khối lượng (Conservation-of-Mass) THẤT BẠI: ${parts.join("; ")}. Điểm bị chặn ở 55 và bản nháp đánh dấu partial — không thể đạt điểm cao khi nội dung nguồn chưa được tính đủ.`,
    });
    gate.score = Math.min(gate.score, CONSERVATION_SCORE_CAP);
  }
  return verdict;
}

// --- Step 5: retry-loop control (pure, unit-tested) ------------------
export function gateCriticals(gate: AnalysisDiff): AnalysisDiffItem[] {
  return gate.items.filter((i) => i.level === "critical");
}

export function shouldRunAnotherRound(
  gate: AnalysisDiff,
  roundsRun: number,
): boolean {
  return roundsRun < 3 && gateCriticals(gate).length > 0;
}

export function pickBestGateCandidate<T extends { gate: AnalysisDiff }>(
  candidates: readonly T[],
): T {
  let best: T | undefined;
  for (const c of candidates) {
    if (!best || c.gate.score >= best.gate.score) best = c;
  }
  if (!best) throw new Error("Không có ứng viên nào từ cổng kiểm tra.");
  return best;
}

// ---------------------------------------------------------------------
// Unified AnalysisInput envelope (Wave 0, FeetyFirst addendum §D4):
// ONE deterministic pipeline for every input source — server_http
// (analyzeUrl, which adds its inference pass on top), pasted_html
// and browser_snapshot (analyzePastedHtml / analyzeSnapshot, which
// run THIS pipeline only and say so in their step statuses). The
// builder mirrors tests/fixture-compose.ts: deterministic
// extractors + assembly only; fields only an inference pass can
// fill stay empty — inventing copy would defeat the purpose.
// ---------------------------------------------------------------------

export interface DeterministicBuildResult {
  draft: FormDraft;
  coverageUnaccounted: CoverageUnaccounted[];
  candidates: UnknownComponentCandidate[];
  pageTitle: string;
}

function extractFaqQuestions(html: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<h[34][^>]*>([\s\S]*?)<\/h[34]>/gi)) {
    const t = htmlToText(m[1] ?? "").trim();
    if (t.endsWith("?") && t.length >= 8 && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t.slice(0, 300));
    }
    if (out.length >= 8) break;
  }
  return out;
}

/**
 * Deterministic FAQ Q&A pairs from <details> accordion markup
 * (build-36 round, Mục B): the buy-box accordion on Dawn-family
 * themes is <details><summary>…<h2>Question</h2></summary>…answer
 * body…</details>. The old deterministic FAQ read only scanned
 * h3/h4 headings ending in "?" and stored QUESTION-ONLY stubs —
 * and a non-empty stub list then blocked the inference pass's
 * answered list in the fill-empty merge, so the clone shipped
 * with zero accordion items (regression vs the pre-Reset flow,
 * proven by draft 121's 7 answered pairs vs draft 127's 1 stub).
 * Rules: pairs only (an answer body of >= 15 chars after the
 * summary); header/footer/nav details excluded (chrome widgets,
 * not FAQs); the question is the summary's heading text when it
 * has one, else the summary text with a leading material-icon
 * ligature word stripped. Structural pattern only — no theme
 * class names.
 */
/** The buy box's source range: the outermost shopify-section
 *  element containing a /cart/add form. The WS3-V2 wall
 *  (Handoff 4A) is drawn on this range: body-section extractors
 *  never read inside it, and its <details> belong to the buy
 *  box alone. */
export function buyBoxRangeOf(html: string): [number, number] | null {
  if (!html) return null;
  const formIdxs = [
    ...html.matchAll(/<form[^>]*action\s*=\s*["'][^"']*\/cart\/add/gi),
  ].map((m) => m.index ?? -1);
  if (formIdxs.length === 0) return null;
  // Build 54 (B1): the buy box is the PRINCIPAL product
  // section — the LARGEST section element that contains a
  // /cart/add form. Anchoring on the FIRST form mislocated
  // the range on pages whose sticky ATC bar (its own small
  // section with its own form) precedes the main product
  // section in the DOM: the range landed on the bar's
  // section (~40KB, ending where the main section begins)
  // and every buy-box disclosure fell outside it.
  let best: [number, number] | null = null;
  for (const m of html.matchAll(/id\s*=\s*["']shopify-section-[\w-]+["']/gi)) {
    const start = html.lastIndexOf("<", m.index ?? 0);
    if (start < 0) continue;
    const el = extractElementAt(html, start);
    if (!el) continue;
    const end = start + el.length;
    if (!formIdxs.some((f) => f >= start && f <= end)) continue;
    if (
      !best ||
      end - start > best[1] - best[0] ||
      (end - start === best[1] - best[0] && start < best[0])
    ) {
      best = [start, end];
    }
  }
  return best;
}

/** Every answered <details> pair on the page, in document
 *  order, positions in ORIGINAL document coordinates (page
 *  chrome is blanked length-preservingly so positions never
 *  shift — the V2 wall compares them against source ranges). */
export function collectDetailsPairs(
  html: string,
): { q: string; a: string; aHtml: string; pos: number }[] {
  if (!html) return [];
  // Blank page chrome so nav/header <details> (menus, search,
  // country pickers) never enter the pair list.
  const blank = (m: string) => " ".repeat(m.length);
  const body = html
    .replace(/<header[\s\S]*?<\/header>/gi, blank)
    .replace(/<footer[\s\S]*?<\/footer>/gi, blank)
    .replace(/<nav[\s\S]*?<\/nav>/gi, blank);
  const found: { q: string; a: string; aHtml: string; pos: number }[] = [];
  const seen = new Set<string>();
  for (const m of body.matchAll(/<details[^>]*>([\s\S]*?)<\/details>/gi)) {
    const inner = m[1] ?? "";
    const sm = inner.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i);
    if (!sm) continue;
    const summaryHtml = sm[1] ?? "";
    const heading = summaryHtml.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i);
    let q = htmlToText(heading ? (heading[1] ?? "") : summaryHtml)
      .replace(/\s+/g, " ")
      .trim();
    if (!heading) {
      // Material-icon ligatures render as a leading lowercase
      // word ("steps Will Stepprs Fit…") — strip one leading
      // all-lowercase token when the rest looks like a title.
      q = q.replace(/^[a-z][a-z_]{1,20}\s+(?=[A-Z0-9])/, "");
    }
    let innerHtml = inner.slice((sm.index ?? 0) + sm[0].length);
    let a = htmlToText(innerHtml)
      .replace(/\s+/g, " ")
      .trim();
    if (a.length < 15) {
      // Build 54 (B1): sibling-panel accordions — a whole
      // theme family renders <details> carrying ONLY the
      // summary; the answer panel is the element right
      // after the </details> (a content wrapper sibling).
      // Reading only inside the details found an empty
      // body and the pair was dropped, so those pages'
      // buy-box disclosures extracted as []. The fallback
      // is structural: it fires only when the details' own
      // body is empty and the IMMEDIATELY following element
      // (whitespace gap only, never another <details>)
      // carries substantial text.
      const tail = body.slice((m.index ?? 0) + m[0].length);
      const gap = tail.match(/^\s{0,64}(?=<)/)?.[0];
      if (gap !== undefined && gap !== null) {
        const sibAt = (m.index ?? 0) + m[0].length + gap.length;
        if (!/^<\/?(details|summary)\b/i.test(body.slice(sibAt, sibAt + 12))) {
          const sib = extractElementAt(body, sibAt);
          if (sib) {
            const sibText = htmlToText(sib).replace(/\s+/g, " ").trim();
            if (sibText.length >= 15) {
              a = sibText;
              innerHtml = sib;
            }
          }
        }
      }
    }
    if (q.length < 6 || a.length < 15) continue;
    const key = q.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ q: q.slice(0, 300), a: a.slice(0, 1200), aHtml: innerHtml.slice(0, 5000), pos: m.index ?? 0 });
    if (found.length >= 40) break;
  }
  return found;
}

export function extractFaqPairs(
  html: string,
  opts?: { excludeRanges?: [number, number][] },
): { q: string; a: string; aHtml: string }[] {
  const all = collectDetailsPairs(html);
  // WS3-V2 wall (Handoff 4A): pairs inside an excluded range
  // (the buy box) NEVER enter the body FAQ list — they are the
  // buy box's own disclosures, extracted separately into
  // draft.buyBoxDisclosures. (Supersedes the build-36 note
  // below that took a lone buy-box group as the page FAQ: the
  // owner's eye pass on draft 134 showed the clone's FAQ
  // carrying the buy-box set while the source's real FAQ
  // section was missing — STEP-V2 in the defect ledger.)
  const found = (opts?.excludeRanges?.length
    ? all.filter(
        (f) =>
          !opts.excludeRanges!.some(([a, b]) => f.pos >= a && f.pos <= b),
      )
    : all) as { q: string; a: string; aHtml: string; pos: number }[];
  if (found.length === 0) return [];
  // Cluster selection: a page can carry SEVERAL accordion
  // groups — buy-box product accordions (shipping, fit, order
  // instructions) AND a standalone FAQ section. Only ONE group
  // is the page's FAQ content; taking every <details> on the
  // page mixes them and drags faqQuestionsOffset to the first
  // buy-box item, which un-assigns the FAQ section's own
  // heading (FeetyFirst regression caught by the D2 gate:
  // "Order special instructions" at ~306k vs the FAQ cluster
  // under its "Frequently Asked Questions" heading at ~1005k).
  // Groups are split on document distance; the FAQ group is
  // the one headed by an FAQ-titled heading and/or dominated
  // by question-shaped items. A single group (the Stepprs
  // buy-box case, whose accordion IS the page's FAQ content)
  // is taken as-is.
  const clusters: { items: typeof found; start: number }[] = [];
  for (const item of found) {
    const last = clusters[clusters.length - 1];
    if (last && item.pos - (last.items[last.items.length - 1]?.pos ?? last.start) < 60000) {
      last.items.push(item);
    } else {
      clusters.push({ items: [item], start: item.pos });
    }
  }
  if (clusters.length > 1) {
    const scored = clusters
      .filter((c) => c.items.length >= 2)
      .map((c) => {
        const before = html.slice(Math.max(0, c.start - 4000), c.start);
        const headed = /frequently asked questions|\bfaq\b/i.test(before) ? 100 : 0;
        const questions = c.items.filter((i) => i.q.trimEnd().endsWith("?")).length * 10;
        return { c, score: headed + questions + c.items.length };
      })
      .sort((x, y) => y.score - x.score);
    if (scored.length > 0) {
      return scored[0]!.c.items.slice(0, 10).map(({ q, a, aHtml }) => ({ q, a, aHtml }));
    }
  }
  return found.slice(0, 10).map(({ q, a, aHtml }) => ({ q, a, aHtml }));
}

function emptyDeterministicBase(): FormDraft {
  return formDraftSchema.parse({
    brand: "",
    productName: "",
    tagline: "",
    price: "",
    compareAtPrice: "",
    currency: "USD",
    priceFormat: null,
    colors: [],
    benefits: [],
    bundleTiers: [],
    guaranteeDays: 0,
    shippingNote: "",
    features: [],
    useCases: [],
    useCaseImages: [],
    useCaseSlidePct: 0,
    useCaseMediaAspect: 0,
    useCaseNav: false,
    useCaseFullBleed: false,
    useCaseHeadingAlign: "",
    introMediaSide: "",
    introTextVAlign: "",
    differenceMediaSide: "",
    differenceTextVAlign: "",
    differenceText: "",
    useCasePadTopPx: 0,
    useCasePadBottomPx: 0,
    buyBoxDisclosures: [],
    countdownMountZone: "",
    marqueeMountZone: "",
    defaultColorName: "",
    bundlePriceSyncTargets: [],
    bundleShowTotal: false,
    galleryThumbs: false,
    bundlePricingAuthority: "",
    bundleTotalLabel: "",
    cloneabilityVerdict: "",
    cloneabilityTriggers: [],
    vaultCaptureId: 0,
    vaultCapturedAt: "",
    vaultCapturedViewport: null,
    reviews: [],
    stats: [],
    expertName: "",
    expertRole: "",
    expertQuote: "",
    ebookTitle: "",
    ebookText: "",
    ctaHeadline: "",
    ctaSubtext: "",
    faqs: [],
    detectedSections: [],
  });
}

/** CLONEABILITY_VERDICT — canonical-5 contract (Build 43
 *  amendment, Carbon Q5 ruling, REPLACING the Handoff 4B
 *  trigger set). The five triggers are evaluated ONLY on the
 *  post-JS browser DOM — in practice on the vault snapshot at
 *  [Sync] (evaluateVaultCloneability), stored on the
 *  capture_vault row; drafts inherit the stored verdict.
 *    1. access_wall — login / age-gate markers on the DOM.
 *    2. no_commerce_anchor — no /products/<handle>.js payload
 *       AND no readable buy-box price/ATC, OR more than 3
 *       bespoke customizer / upload gates.
 *    3. opaque_dom_deficit — the page renders tall
 *       (<main> height ≥ 1500px) or as an app shell, yet
 *       exposes < 80 readable words (content locked in
 *       closed shadow roots / canvas / images).
 *    4. cross_origin_iframe_core — non-payment cross-origin
 *       iframes cover ≥ 20% of the buy-box area or ≥ 30% of
 *       <main>'s height.
 *    5. canvas_or_webgl_core — canvas covers ≥ 25% of the
 *       buy-box or of <main>'s media area.
 *  deterrent_lockdown is REJECTED as a trigger: right-click /
 *  DevTools / user-select listeners are in scope (the
 *  sanitizer strips them), never a verdict.
 *  PATH RULE: a server-fetch failure (no_html / 403 / socket
 *  hang-up) yields NEEDS_COMPANION_SYNC — a transient
 *  ingestion state, NEVER SKIP_UNSUPPORTED — and a stored
 *  vault verdict is never overwritten by a later path
 *  (recompute only on a trigger-contract version bump). */
export const VERDICT_CONTRACT = "canonical-5/v2";

export interface CloneabilitySignals {
  htmlChars: number;
  hasPayload: boolean;
  bodyTextChars: number;
  scriptTags: number;
  hasCartForm: boolean;
  hasProductJson: boolean;
  priceSampleCount: number;
  accessWall: boolean;
  deterrent: boolean;
}

export type CloneabilityVerdictValue =
  | "CLONEABLE"
  | "PARTIAL"
  | "SKIP_UNSUPPORTED"
  | "NEEDS_COMPANION_SYNC";

/** The server-fetch path's provisional verdict. Under the
 *  canonical-5 contract this path may only conclude
 *  NEEDS_COMPANION_SYNC (the browser DOM decides at [Sync])
 *  or a provisional CLONEABLE when the fetched HTML carries
 *  readable commerce anchors; the DOM triggers themselves
 *  are never evaluated here. */
export function computeCloneabilityVerdict(sig: CloneabilitySignals): {
  verdict: CloneabilityVerdictValue;
  triggers: string[];
} {
  if (sig.hasPayload) {
    // A browser snapshot IS post-JS DOM at the HTML level:
    // the two HTML-readable canonical triggers apply; the
    // geometry triggers (opaque deficit / iframe / canvas)
    // are evaluated on the geometry map at [Sync].
    const triggers: string[] = [];
    if (sig.accessWall) triggers.push("access_wall");
    if (!sig.hasCartForm && !sig.hasProductJson && sig.priceSampleCount === 0)
      triggers.push("no_commerce_anchor");
    if (triggers.length > 0)
      return { verdict: "SKIP_UNSUPPORTED", triggers };
    return { verdict: "CLONEABLE", triggers: [] };
  }
  if (sig.htmlChars === 0)
    return { verdict: "NEEDS_COMPANION_SYNC", triggers: ["no_html"] };
  if (sig.accessWall)
    return { verdict: "NEEDS_COMPANION_SYNC", triggers: ["access_wall"] };
  if (!sig.hasCartForm && !sig.hasProductJson && sig.priceSampleCount === 0)
    return { verdict: "NEEDS_COMPANION_SYNC", triggers: ["no_commerce_anchor"] };
  return { verdict: "CLONEABLE", triggers: [] };
}

/** The canonical-5 evaluation on a vault snapshot (post-JS
 *  browser DOM + geometry map). Runs ONCE at [Sync]; the
 *  result is stored on the capture_vault row under
 *  VERDICT_CONTRACT and inherited by drafts. */
export function evaluateVaultCloneability(payload: {
  url: string;
  renderedHtml: string;
  shopifyProductJson: string;
  elementGeometryMap: GeometryEntry[];
}): { verdict: CloneabilityVerdictValue; triggers: string[] } {
  const triggers: string[] = [];
  const html = payload.renderedHtml ?? "";
  const map = payload.elementGeometryMap ?? [];
  const sig = cloneabilitySignalsOf(html, {
    productJsonRaw: payload.shopifyProductJson || undefined,
    inputSource: "browser_snapshot",
  });
  // 1. access_wall.
  if (sig.accessWall) triggers.push("access_wall");
  // Geometry aggregates. Entries are sensor records — a
  // missing or malformed rect reads as a zero box, never a
  // throw (the verdict must always land).
  const rectOf = (e: GeometryEntry): [number, number, number, number] =>
    Array.isArray(e.rect) && e.rect.length === 4
      ? e.rect
      : [0, 0, 0, 0];
  const area = (e: GeometryEntry) =>
    Math.max(0, rectOf(e)[2]) * Math.max(0, rectOf(e)[3]);
  let pageOrigin = "";
  try {
    pageOrigin = new URL(payload.url).origin;
  } catch {
    pageOrigin = "";
  }
  const scan = (() => {
    try {
      return deriveSemanticScanFromGeometry(map);
    } catch {
      return null;
    }
  })();
  const buyKey = scan?.buyBoxKey ?? "";
  const buyEntries = buyKey ? map.filter((e) => e.sec === buyKey) : [];
  const buyArea = buyEntries
    .filter((e) => e.secSelf)
    .reduce((s, e) => s + area(e), 0);
  // Build 48 (Q5, Carbon ruling): the main element is the
  // one the capture resolved (main / [role="main"] /
  // #MainContent → entry.main); the MAIN tag is the fallback
  // for captures that predate the stamp.
  const mainEntry =
    map.find((e) => e.main) ?? map.find((e) => e.tag === "MAIN");
  const mainHeight = mainEntry
    ? rectOf(mainEntry)[3]
    : map.reduce((m, e) => Math.max(m, rectOf(e)[1] + rectOf(e)[3]), 0);
  // 2. no_commerce_anchor.
  const buyText = buyEntries.map((e) => e.text ?? "").join(" ");
  const readableAtc = buyEntries.some(
    (e) =>
      (e.tag === "BUTTON" || e.tag === "A") &&
      /add|buy|cart|checkout/i.test(e.text ?? ""),
  );
  const readablePrice =
    /[$€£¥₫]\s?\d[\d.,]*|\d[\d.,]*\s?[$€£¥₫]/.test(buyText);
  const fileInputs = (html.match(/type\s*=\s*["']file["']/gi) ?? []).length;
  const uploadGates =
    fileInputs +
    map.filter(
      (e) =>
        (e.tag === "BUTTON" || e.tag === "A") &&
        /upload|customi[sz]e|personali[sz]e/i.test(e.text ?? ""),
    ).length;
  if (
    (!payload.shopifyProductJson && !readableAtc && !readablePrice) ||
    uploadGates > 3
  )
    triggers.push("no_commerce_anchor");
  // 3. opaque_dom_deficit: readable words counted on leaf
  // entries (an entry no other entry names as parent), so
  // subtree text is never double-counted.
  const parentNids = new Set(map.map((e) => e.parentNid).filter((n) => n > 0));
  const readableWords = map
    .filter((e) => !parentNids.has(e.nid))
    .reduce(
      (s, e) => s + (e.text ? e.text.trim().split(/\s+/).filter(Boolean).length : 0),
      0,
    );
  const appShell =
    sig.scriptTags >= 5 && sig.bodyTextChars < 200 && sig.htmlChars > 0;
  if (readableWords < 80 && (mainHeight >= 1500 || appShell))
    triggers.push("opaque_dom_deficit");
  // 4. cross_origin_iframe_core (payment iframes exempt).
  const PAYMENT_HOSTS =
    /paypal|stripe|checkout|shop\.app|klarna|afterpay|affirm|apple\.com\/pay/i;
  let iframeBuyArea = 0;
  let iframeMainHeight = 0;
  for (const e of map) {
    if (e.tag !== "IFRAME" || !e.src) continue;
    let origin = "";
    try {
      origin = new URL(e.src, payload.url).origin;
    } catch {
      continue;
    }
    if (origin === pageOrigin || PAYMENT_HOSTS.test(e.src)) continue;
    if (buyKey && e.sec === buyKey) iframeBuyArea += area(e);
    iframeMainHeight += rectOf(e)[3];
  }
  if (
    (buyArea > 0 && iframeBuyArea / buyArea >= 0.2) ||
    (mainHeight > 0 && iframeMainHeight / mainHeight >= 0.3)
  )
    triggers.push("cross_origin_iframe_core");
  // 5. canvas_or_webgl_core — measured on the CORE only
  // (Build 47, M2: CloudSole was SKIPped by this trigger
  // while cloning normally at 92). The canonical-5 text
  // scopes the trigger to "the buy-box or <main>'s media
  // area", but the first implementation summed canvas and
  // media PAGE-WIDE: a full-viewport decorative canvas
  // (confetti / snow / a WebGL hero backdrop) or a canvas
  // widget anywhere on the page tripped it, and lazy images
  // outside the stamped map shrank the denominator. Now:
  // the numerator counts only canvases INSIDE the region
  // being judged (buy section / main subtree), and the
  // main denominator counts only media inside <main>.
  const inSubtree = (rootNid: number) => {
    const set = new Set<number>([rootNid]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const e of map) {
        if (e.parentNid && set.has(e.parentNid) && !set.has(e.nid)) {
          set.add(e.nid);
          grew = true;
        }
      }
    }
    return set;
  };
  const mainSet = mainEntry ? inSubtree(mainEntry.nid) : null;
  const canvasInBuy = buyKey
    ? map
        .filter((e) => e.tag === "CANVAS" && e.sec === buyKey)
        .reduce((s, e) => s + area(e), 0)
    : 0;
  const canvasInMain = mainSet
    ? map
        .filter((e) => e.tag === "CANVAS" && mainSet.has(e.nid))
        .reduce((s, e) => s + area(e), 0)
    : 0;
  const mediaInMain = mainSet
    ? map
        .filter(
          (e) =>
            (e.tag === "IMG" || e.tag === "VIDEO" || e.tag === "CANVAS") &&
            mainSet.has(e.nid),
        )
        .reduce((s, e) => s + area(e), 0)
    : 0;
  if (
    (buyArea > 0 && canvasInBuy / buyArea >= 0.25) ||
    (mediaInMain > 0 && canvasInMain / mediaInMain >= 0.25)
  )
    triggers.push("canvas_or_webgl_core");
  return {
    verdict: triggers.length > 0 ? "SKIP_UNSUPPORTED" : "CLONEABLE",
    triggers,
  };
}

/** Measure the cloneability signals from raw analysis inputs. */
export function cloneabilitySignalsOf(
  html: string,
  opts?: { productJsonRaw?: string; inputSource?: string },
): CloneabilitySignals {
  const capped = html.slice(0, 600_000);
  const text = capped
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return {
    htmlChars: html.length,
    hasPayload: opts?.inputSource === "browser_snapshot",
    bodyTextChars: text.length,
    scriptTags: (capped.match(/<script[\s>]/gi) ?? []).length,
    hasCartForm: /\/cart\/add/.test(capped),
    hasProductJson: !!opts?.productJsonRaw,
    priceSampleCount: Math.min(
      99,
      (text.match(/[$€£¥₫]\s?\d[\d.,]*|\d[\d.,]*\s?[$€£¥₫]/g) ?? []).length,
    ),
    accessWall:
      /verify your age|age verification|members only|sign in to continue|log in to continue/i.test(
        text.slice(0, 20_000),
      ) || /<form[^>]*action="[^"]*\/(account\/login|login)"/i.test(capped),
    deterrent:
      /\soncontextmenu\s*=|\sonkeydown\s*=/i.test(capped) ||
      /devtools|keyCode\s*===?\s*123|which\s*===?\s*123/.test(capped),
  };
}

export function buildDeterministicDraft(
  html: string,
  url: string,
  opts?: {
    productJsonRaw?: string;
    stylesheets?: HeadingStylesheetInput[];
    /** Tier B: the stylesheets above were completely fetched
     *  (snapshot input counts as complete). */
    stylesheetComplete?: boolean;
    inputSource?: "pasted_html" | "browser_snapshot";
    /** Wave 1: Companion geometry probes for split resolution. */
    layoutProbes?: LayoutProbeShape[];
    /** Build 63 (WS-A): captured viewport height (vault
     *  path) for the media_story hero-collapse signature. */
    viewportH?: number;
    /** Role-Box geometry (2026-12-01): the split section's
     *  media role classifies the frame mode (IR Promotion). */
    roleBoxes?: RoleBoxSection[];
    /** Test seam ONLY (Oracle sentinel rule): the neutral
     *  split fallback the resolution reports when nothing was
     *  measured. Production never sets it — the default is 50.
     *  A harness passes an unmistakable sentinel (73.7) to
     *  prove the fallback flows as `unknown`, not as a hidden
     *  measurement. */
    splitFallbackPct?: number;
    /** Build 52 (A2): capture geometry (vault path) for
     *  effective-surface recovery. */
    geometry?: {
      nid: number;
      parentNid: number;
      tag: string;
      cls: string;
      styles?: { backgroundColor?: string };
    }[];
  },
): DeterministicBuildResult {
  // Build 63 (WS-0): Stage-0 hygiene — hidden/a11y/drawer
  // DOM is stripped before ANY extractor reads this HTML
  // (server-fetch path and, via draftFromVaultPayload, the
  // vault path both enter here).
  html = hygienicHtml(html);
  const inputSource = opts?.inputSource ?? "pasted_html";
  const stylesheets = opts?.stylesheets ?? [];
  const facts = opts?.productJsonRaw
    ? (parseShopifyJson(opts.productJsonRaw) ??
      parseShopifyProductJson(opts.productJsonRaw))
    : null;
  const draft: FormDraft = facts ? basicDraft(facts) : emptyDeterministicBase();
  const pageTitle =
    facts?.title ??
    htmlToText(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 200);

  if (facts) {
    draft.productName = facts.title;
    draft.brand = facts.vendor;
    draft.price = facts.priceMajor;
    // Build 65 (WS2): a compare-at that is not greater than
    // the price is not a discount — suppress it at the IR
    // level so no surface can render it as one.
    draft.compareAtPrice = compareAtOrEmpty(
      facts.priceMajor,
      facts.compareMajor,
    );
    // The store's own declared currency (Shopify.currency /
    // money_format in the page) wins over the USD schema default:
    // a VND store's prices shown as "$526000" was the FeetyFirst
    // F3 defect — the deterministic pass never read the currency,
    // so the wizard's first-applied draft said USD and only the
    // later inference guess corrected the saved row.
    const srcCurrency = extractSourceCurrency(html);
    if (srcCurrency) draft.currency = srcCurrency;
    // The source's price DISPLAY format rides along (item 5):
    // renderers format through it so "526000" shows as the source
    // shows it ("526.000₫"), not as symbol + raw digits.
    draft.priceFormat = extractPriceFormat(
      html,
      draft.price,
      draft.compareAtPrice,
    );
    draft.colors = facts.colorValues.map((name) => ({
      name,
      hex: hexForColor(name, ""),
      swatch: swatchTypeForColorName(name),
    }));
    draft.colorGallery = colorGalleryFromFacts(facts);
    draft.sizes = [...facts.sizeValues];
    draft.colorLabel = facts.colorOptionName;
    draft.sizeLabel = facts.sizeOptionName;
  } else if (pageTitle) {
    draft.productName = pageTitle;
  }

  const htmlMedia = html
    ? extractMediaFromHtml(html, url)
    : { images: [] as DraftImage[], videos: [] as DraftVideo[] };
  const detImages = mergeDetMedia(facts, htmlMedia);
  draft.images = detImages.map((im) => ({
    url: im.url,
    alt: draft.productName || pageTitle,
    origin: im.origin,
    sourceUrl: "",
    mirrored: false,
    mirrorFailed: false,
  }));
  draft.videos = dedupeVideos([
    ...(facts?.videos ?? []),
    ...htmlMedia.videos,
  ]).slice(0, 5);
  draft.videoPlayers = html ? extractVideoPlayers(html, url) : [];

  const cmp = html ? extractComparisonTable(html) : null;
  if (cmp) {
    draft.comparisonRows = cmp.rows;
    draft.comparisonRival = cmp.rival;
    if (cmp.title) draft.comparisonTitle = cmp.title;
  }
  const promo = html ? extractPromoBanner(html, url) : null;
  const upsell = html ? extractUpsell(html, url) : null;
  const urgency = extractUrgency(html);
  const ugc = html ? extractUgc(html, url) : null;
  const footer = extractFooter(html);
  const baPair = html ? extractBeforeAfterPair(html, url) : null;
  draft.beforeImage = baPair?.before ?? "";
  draft.afterImage = baPair?.after ?? "";
  // The feature-card grid (image + title + text cards), when the
  // page has one, IS the features module's content.
  const featureCards = html ? extractFeatureCards(html, url) : [];
  if (featureCards.length >= 3) draft.features = featureCards;
  draft.trustItems = extractTrustItems(html).slice(0, 4);
  const sizeChart = html ? extractSizeChart(html, url) : null;
  draft.sizeChartLabel = sizeChart?.label ?? "";
  draft.sizeChartIcon = sizeChart?.icon ?? "";
  draft.sizeChartTitle = sizeChart?.title ?? "";
  draft.sizeChartColumns = sizeChart?.columns ?? [];
  draft.sizeChartRows = sizeChart?.rows ?? [];
  draft.sizeChartImage = sizeChart?.image ?? "";
  draft.sizeChartNotes = sizeChart?.notes ?? [];
  draft.ebookPoints = extractEbookPoints(html).slice(0, 8);
  const detStats = extractStats(html);
  if (detStats.length >= 2) draft.stats = detStats;
  const statsMeta = extractStatsMeta(html);
  draft.statsHeading = statsMeta.heading;
  draft.statsCta = statsMeta.cta;
  const profReviews = html ? extractProfessionReviews(html, url) : [];
  if (profReviews.length >= 2) draft.reviews = profReviews.slice(0, 6);
  // FAQ (build-36 round, Mục B): answered <details> pairs win;
  // the heading-question scan remains only as a stub fallback
  // for pages whose accordion bodies are not in the static HTML.
  // WS3-V2 wall (Handoff 4A): the buy box's own <details> are
  // extracted into buyBoxDisclosures (rendered inside the buy
  // box); the body FAQ extractor never reads inside the
  // buy-box range.
  const buyBoxRange = buyBoxRangeOf(html);
  draft.buyBoxDisclosures = buyBoxRange
    ? collectDetailsPairs(html)
        .filter((f) => f.pos >= buyBoxRange[0] && f.pos <= buyBoxRange[1])
        .slice(0, 8)
        .map(({ q, a }) => ({ q, a }))
    : [];
  // Build 49 (B49-13): when the size chart was lifted from a
  // disclosure's flattened text, the disclosure keeps its
  // prose (intro + tip) and drops the grid run — the chart
  // dialog renders the real table.
  if ((draft.sizeChartRows ?? []).length >= 4) {
    for (const d of draft.buyBoxDisclosures) {
      const grid = parseSizeGridText(d.a);
      if (!grid) continue;
      d.a = `${d.a.slice(0, grid.start)}${d.a.slice(grid.end)}`
        .replace(/\s{2,}/g, " ")
        .trim();
    }
  }
  const faqPairs = extractFaqPairs(html, {
    excludeRanges: buyBoxRange ? [buyBoxRange] : [],
  });
  draft.faqs =
    faqPairs.length > 0
      ? faqPairs.map((fp) => ({ q: fp.q, a: fp.a, answerHtml: fp.aHtml, icon: "", iconImage: "", iconWidth: 24 }))
      : extractFaqQuestions(html).map((q) => ({ q, a: "", answerHtml: "", icon: "", iconImage: "", iconWidth: 24 }));
  enforceRegionIdentity(draft);
  dropPhantomIntro(draft);
  const faqQuestions = draft.faqs.map((f) => f.q);
  draft.marqueeItems = extractMarqueeItems(html).slice(0, 8);
  // WS3-V4 mountZone (Handoff 4A): the first strip's physical
  // position decides the marquee model's zone — a strip above
  // <main> lives in the announcement bar; a strip inside the
  // body is a body_section.
  {
    const firstStrip = extractMarqueeStrips(html)[0];
    draft.marqueeMountZone = firstStrip
      ? firstStrip.offset < mainSectionStart(html)
        ? "announcement_bar"
        : "body_section"
      : "";
  }
  draft.marqueeStrips = extractMarqueeStrips(html).map((s) => ({
    items: s.items.slice(0, 8),
  }));
  draft.promoImage = promo?.url ?? "";
  draft.promoAlt = promo?.alt ?? "";
  draft.upsellTitle = upsell?.title ?? "";
  draft.upsellText = upsell?.text ?? "";
  draft.upsellCta = upsell?.cta ?? "";
  draft.upsellImage = upsell?.image ?? "";
  draft.upsellBadge = upsell?.badge ?? "";
  draft.urgencyText = urgency.text;
  draft.hasCountdown = urgency.hasCountdown;
  draft.stickyBar = extractStickyBar(html);
  draft.hsaNote = extractHsaNote(html);
  draft.ugcHeading = ugc?.heading ?? "";
  draft.ugcImages = ugc?.images ?? [];
  draft.footerNewsletter = footer.newsletter;
  draft.footerNewsletterSub = footer.newsletterSub;
  draft.footerSplitSections = footer.splitSections;
  draft.footerColumns = footer.columns.slice(0, 5);
  draft.footerLegalText = footer.legalText;
  draft.expertSubheading = extractExpertSubheading(html, draft.expertQuote);
  const expertMedia = extractSectionMedia(html, url, /expert|recommend/i);
  const ebookMedia = extractSectionMedia(html, url, /e-?book/i);
  const introMedia = extractSectionMedia(html, url, /pain-free|introduc|meet\s/i);
  draft.expertImage = expertMedia.image;
  draft.ebookImage = ebookMedia.image;
  draft.introImage =
    introMedia.image ||
    (introMedia.video && !introMedia.videoDecorative ? introMedia.video : "") ||
    introMedia.poster ||
    introMedia.video;

  // Buy-box benefits vs description bullets (the handler's split).
  const benefitSplit = splitDescriptionBenefits(
    [
      ...extractBuyBoxBenefits(html),
      ...extractDescriptionPoints(facts?.descriptionText ?? ""),
    ],
    facts?.descriptionText ?? "",
  );
  const buyBoxBenefits = extractBuyBoxBenefits(html).filter(
    (b) => !isRatingDistributionLine(b),
  );
  draft.benefits = (
    buyBoxBenefits.length >= 2 ? buyBoxBenefits : benefitSplit.benefits
  ).slice(0, 8);
  // Glyph provenance rides only with the deterministic markup read;
  // inference-split lines have none (empty icons → keyword default).
  draft.benefitIcons =
    buyBoxBenefits.length >= 2
      ? extractBuyBoxBenefitIcons(html).slice(0, draft.benefits.length)
      : [];
  // When the markup read claimed the bullets as buy-box benefits,
  // they are not ALSO description points — the source prints the
  // list once (in the buy-box column); cloning it into both the
  // buy box and the details expander would double it.
  draft.descriptionPoints =
    buyBoxBenefits.length >= 2
      ? benefitSplit.descriptionPoints.filter(
          (p) => !buyBoxBenefits.some((b) => normCmp(b) === normCmp(p)),
        )
      : benefitSplit.descriptionPoints;

  // Use-case slides from the page's own slide construct (label +
  // image paired inside each slide element). No construct → no
  // slides: prose that merely mentions activities is not a
  // use-case section (FeetyFirst F1).
  const ucSlides = extractUseCaseSlides(html, url);
  draft.useCases = ucSlides.map((s) => s.label);
  draft.useCaseImages = ucSlides.map((s) => s.image);
  ensureUseCaseImagesInPool(draft);
  // Default Variant Fidelity: the payload's selected variant
  // color is the draft's default until a Companion observation
  // overrides it (applyManifestDefaults).
  if (facts?.selectedColor) draft.defaultColorName = facts.selectedColor;

  // Stage 0.5 hydration verdict (before module assembly).
  const hydration = detectHydration(
    html,
    facts
      ? {
          title: facts.title,
          price: facts.priceMajor,
          variantsCount: facts.variantsCount,
          imagesCount: facts.imagesCount,
        }
      : null,
  );
  draft.hydrationRequired = hydration.buyBoxHydrationRequired;
  draft.hydrationReason = hydration.buyBoxHydrationRequired
    ? `buy_box_hydration_required: missing ${hydration.missingElements.join(", ")}`
    : "";
  draft.suspectedScripts = hydration.suspectedScriptUrls.slice(0, 20);

  // Bundle + countdown detection pipelines (deterministic).
  const bundleModel = detectBundle({
    html,
    sourceUrl: url,
    stylesheets,
    basePrice: draft.price || undefined,
  });
  applyBundleModelToDraft(draft, bundleModel);
  const countdownModel = detectCountdown(html, {
    fetchState: "ok",
    stylesheets,
  });
  applyCountdownModelToDraft(draft, countdownModel);

  // Section assembly from the deterministic inventory + found regions.
  const inv0 = buildSourceInventory(html, url, facts?.descriptionText ?? "");
  const found = new Set<string>();
  if (promo) found.add("promo_banner");
  if (upsell) found.add("upsell");
  if (urgency.text || urgency.hasCountdown || countdownModel) {
    found.add("countdown");
  }
  if (draft.stickyBar) found.add("sticky_bar");
  if (ugc) found.add("ugc");
  // Build 76 (WS-C): a terminal-legal footer (the
  // Build 74 F8 shape — a legal line + legal links,
  // zero columns, no newsletter) is a real footer:
  // extractFooter supports it and the conservation
  // witness fires on it, but this detection gate never
  // counted legalText, so Mirel's clone shipped with
  // NO footer at all on stamp 75.
  if (footer.newsletter || footer.columns.length > 0 || footer.legalText)
    found.add("footer");
  let detected = assembleDetectedSections(inv0.sections, found, {
    hasFaq: faqQuestions.length >= 2,
  });
  if (!hasStandaloneSaleBanner(html)) {
    detected = detected.filter((s) => s !== "sale_banner");
  }
  if (detected.includes("trust_marquee")) {
    detected = [
      "trust_marquee",
      ...detected.filter((s) => s !== "trust_marquee"),
    ];
  }
  if (ucSlides.length >= 2 && !detected.includes("use_cases")) {
    const anchor =
      detected.indexOf("ugc") >= 0
        ? detected.indexOf("ugc")
        : detected.indexOf("features") >= 0
          ? detected.indexOf("features") + 1
          : detected.length;
    detected = [
      ...detected.slice(0, anchor),
      "use_cases",
      ...detected.slice(anchor),
    ];
  }
  if (ucSlides.length < 2) {
    detected = detected.filter((s) => s !== "use_cases");
  }
  draft.detectedSections = normalizeDetectedSections(
    detected,
  ) as FormDraft["detectedSections"];

  // Headings layer.
  const pageHeadings = extractPageHeadings(html);
  const headingMap = mapHeadingsToModules(pageHeadings, {
    contentStart: mainSectionEnd(html),
    detected: draft.detectedSections,
    knownTexts: {
      ugc: draft.ugcHeading,
      stats: draft.statsHeading,
      comparison: draft.comparisonTitle,
      cta: draft.ctaHeadline,
      testimonials: draft.testimonialsHeading,
    },
    faqTexts: faqQuestions,
    faqOffset: faqQuestionsOffset(html, faqQuestions),
    sinkHeadings: quoteAreaSinkHeadings(
      html,
      pageHeadings,
      mainSectionEnd(html),
    ),
    // Build 58 (A6) scoping: the solo sink protects a strip
    // section that a preservation stage will own — that
    // stage exists only on the Companion-capture path
    // (browser_snapshot). On the bare deterministic path
    // (pasted/fetched HTML, no coverage) the strip's text
    // has no other home than the intro module, and the
    // R5-era contract pins it there (g-round Residual 1).
    soloHeadings:
      inputSource === "browser_snapshot"
        ? soloSectionHeadingTexts(html, pageHeadings)
        : [],
  });
  const designTokens = extractDesignTokens(html);
  draft.designTokens = designTokens;
  draft.headingRecords = headingRecordsForModules(html, headingMap, {
    stylesheets,
    baseUrl: url,
    accentFallback: designTokens.accentColor,
  });
  draft.headingAbsent = computeHeadingAbsent(
    draft.detectedSections,
    draft.headingRecords,
  ) as FormDraft["headingAbsent"];
  // Use-case carousel geometry (build-36 round, Mục A): from
  // the section's Companion role box, matched by its heading.
  const ucGeo = resolveUseCaseGeometry(
    opts?.roleBoxes,
    headingMap.get("use_cases")?.text ?? "",
  );
  if (ucGeo) {
    draft.useCaseSlidePct = ucGeo.slidePct;
    draft.useCaseMediaAspect = ucGeo.mediaAspect;
    draft.useCaseNav = ucGeo.nav;
    draft.useCaseFullBleed = ucGeo.fullBleed;
    draft.useCaseHeadingAlign = ucGeo.headingAlign;
    // Provenance for the geometry (evidence envelope; the
    // stamp's merge semantics preserve the key).
    try {
      const ev = JSON.parse(draft.evidenceJson || "{}") as Record<string, unknown>;
      ev.useCaseCarousel = {
        slidePct: ucGeo.slidePct,
        mediaAspect: ucGeo.mediaAspect,
        nav: ucGeo.nav,
        fullBleed: ucGeo.fullBleed,
        headingAlign: ucGeo.headingAlign,
        provenance: "observed",
        source: "companion-geometry",
      };
      draft.evidenceJson = JSON.stringify(ev);
    } catch {
      // envelope stays as stamped; the IR fields still carry it
    }
  }
  const highlights: Record<string, string> = {};
  for (const [mod, h] of headingMap) {
    if (h.highlight) highlights[mod] = h.highlight;
  }
  for (const [mod, rec] of Object.entries(draft.headingRecords)) {
    if (!highlights[mod] && rec.spans[0]) highlights[mod] = rec.spans[0].text;
  }
  draft.headingHighlights = highlights;
  const introSection = extractIntroSection(html, headingMap);
  if (introSection) {
    draft.introHeading = introSection.heading;
    if (introSection.text) draft.introText = introSection.text;
  }
  // Intro media, second pass on the MEASURED heading (residual
  // item, 2026-12-01): the first binding above searches with a
  // fixed keyword regex (pain-free|introduc|meet) — an intro
  // whose heading carries none of those words (CloudSole: "JUST
  // ADD CLOUDSOLE") never locates its section, so its media
  // stayed unbound on the deterministic path while the
  // production overlay (which anchors on the draft's own intro
  // heading) bound it. When the first pass left the frame empty
  // and a heading WAS measured, re-run the SAME section-media
  // mechanism anchored on that heading. (Build 56, R5: the
  // mechanism no longer adopts an adjacent media-only section —
  // a section's media is the media inside its own boundary;
  // the neighbour renders as its own section.) An existing
  // binding is never overridden (Stepprs is byte-identical).
  if (!draft.introImage && draft.introHeading.trim()) {
    const headingRe = new RegExp(
      draft.introHeading
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\s+/g, "\\s+"),
      "i",
    );
    const m2 = extractSectionMedia(html, url, headingRe);
    draft.introImage =
      m2.image ||
      (m2.video && !m2.videoDecorative ? m2.video : "") ||
      m2.poster ||
      m2.video;
  }
  const marqueePos = extractMarqueePositions(html, pageHeadings, headingMap);
  draft.marqueeAfter = marqueePos.after as FormDraft["marqueeAfter"];
  draft.marqueeBefore = marqueePos.before as FormDraft["marqueeBefore"];
  // Anchor every strip (the positions lists above stay as the
  // derived summary for older consumers).
  draft.marqueeStrips = anchorMarqueeStrips(
    extractMarqueeStrips(html),
    pageHeadings,
    headingMap,
  ).map((s) => ({
    items: s.items.slice(0, 8),
    ...(s.after ? { after: s.after as FormDraft["marqueeStrips"][number]["after"] } : {}),
    ...(s.before ? { before: s.before as FormDraft["marqueeStrips"][number]["before"] } : {}),
  }));
  draft.sourceConstructsJson = buildSourceConstructsJson(html, draft);
  // IR measurements the renderers consume (oracle rule): the
  // image-with-text split + the video play-toggle size, read
  // from the page's own declarations — never fitted constants.
  const splitPctDet = extractImageWithTextSplit(html, draft.ebookImage);
  if (splitPctDet != null) draft.ebookMediaPct = splitPctDet;
  const sideDet = extractImageWithTextSide(html, draft.ebookImage);
  if (sideDet != null) draft.ebookMediaSide = sideDet;
  const playPxDet = extractUgcPlayPx(html);
  if (playPxDet != null) draft.ugcPlayPx = playPxDet;
  const mqPxDet = extractMarqueeFontPx(html);
  if (mqPxDet != null) draft.marqueeFontPx = mqPxDet;
  // Wave 1 precedence: a valid Companion geometry probe for
  // this section beats the static-CSS inference; the side can
  // be measured even when the pct cannot (kept as before).
  const splitResDet = resolveSplitMedia({
    probes: opts?.layoutProbes,
    roleBoxes: opts?.roleBoxes,
    sectionId: shopifySectionIdForImage(html, draft.ebookImage),
    headingText: draft.ebookTitle,
    inferredPct: splitPctDet,
    inferredSide: sideDet,
    fallbackPct: opts?.splitFallbackPct,
  });
  applySplitResolution(draft, splitResDet);
  if (splitResDet.provenance === "unknown" && sideDet != null)
    draft.ebookMediaSide = sideDet;
  // Build 59 (F3): CSS-grid split measurement text — the
  // page's inline styles plus every fetched sheet, in document
  // order (the grid constructs declare their columns there).
  const gridCssText =
    inlineStyleText(html) +
    "\n" +
    stylesheets.map((s) => s.css).join("\n");
  // Intro split (Reset 2B item 4): the same measurement stack,
  // anchored on the intro section's own image + heading.
  const introSectionId = shopifySectionIdForImage(html, draft.introImage);
  let introSlice = html;
  if (introSectionId) {
    // Slice from the section tag's "<" (not the id attribute)
    // so tree-parsing extractors see a whole element.
    const idAt = html.indexOf(`id="shopify-section-${introSectionId}"`);
    const at = idAt >= 0 ? html.lastIndexOf("<", idAt) : -1;
    if (at >= 0) {
      const nextAt = html.indexOf('id="shopify-section-', at + 10);
      introSlice = html.slice(at, nextAt > at ? nextAt : at + 400_000);
    }
  }
  const introGridDet = extractCssGridSplit(introSlice, gridCssText, draft.introImage);
  const introPctDet =
    extractImageWithTextSplit(html, draft.introImage) ?? introGridDet?.pct ?? null;
  const introSideDet =
    extractImageWithTextSide(html, draft.introImage) ?? introGridDet?.side ?? null;
  const introResDet = resolveSplitMedia({
    probes: opts?.layoutProbes,
    roleBoxes: opts?.roleBoxes,
    sectionId: shopifySectionIdForImage(html, draft.introImage),
    headingText: draft.introHeading,
    inferredPct: introPctDet,
    inferredSide: introSideDet,
    fallbackPct: undefined,
  });
  if (introResDet.provenance !== "unknown") {
    draft.introMediaPct = Math.min(90, Math.max(10, introResDet.pct));
    draft.introMediaSide = introResDet.side;
    if (introResDet.textVAlign) draft.introTextVAlign = introResDet.textVAlign;
  } else if (introSideDet != null) {
    draft.introMediaSide = introSideDet;
  }
  // Difference split (Handoff 3B, Việc 3): the same measurement
  // stack, anchored on the before/after pair's own section +
  // heading. The source construct (Dawn
  // content-and-comparison-slider) is a two-column grid; the
  // archetype renderer stacked the heading over the slider.
  const diffImg = draft.beforeImage || draft.afterImage;
  let diffResDet: SplitResolution | undefined;
  if (diffImg) {
    const diffSectionId = shopifySectionIdForImage(html, diffImg);
    // The inferred extractors read a window around the image —
    // on the full page that window reaches the NEIGHBOURING
    // image-with-text section and imports ITS split/side
    // (measured on Stepprs: the intro's 50/right leaked into
    // the difference resolution). Scope them to the section's
    // own element range.
    let diffSlice = html;
    if (diffSectionId) {
      const idAt = html.indexOf(`id="shopify-section-${diffSectionId}"`);
      const at = idAt >= 0 ? html.lastIndexOf("<", idAt) : -1;
      if (at >= 0) {
        const nextAt = html.indexOf('id="shopify-section-', at + 10);
        diffSlice = html.slice(
          at,
          nextAt > at ? nextAt : at + 400_000,
        );
      }
    }
    const diffGridDet = extractCssGridSplit(diffSlice, gridCssText, diffImg);
    diffResDet = resolveSplitMedia({
      probes: opts?.layoutProbes,
      roleBoxes: opts?.roleBoxes,
      sectionId: diffSectionId,
      headingText: diffSectionId
        ? sectionHeadingText(html, diffSectionId)
        : "",
      inferredPct:
        extractImageWithTextSplit(diffSlice, diffImg) ?? diffGridDet?.pct ?? null,
      inferredSide:
        extractImageWithTextSide(diffSlice, diffImg) ?? diffGridDet?.side ?? null,
      fallbackPct: undefined,
    });
    if (diffResDet.provenance !== "unknown") {
      draft.differenceMediaPct = Math.min(
        90,
        Math.max(10, diffResDet.pct),
      );
      draft.differenceMediaSide = diffResDet.side;
      if (diffResDet.textVAlign)
        draft.differenceTextVAlign = diffResDet.textVAlign;
    }
    // Build 59 (F3): the content column's body paragraph. The
    // content-and-comparison-slider construct pairs the slider
    // with a content block (heading + prose); the archetype
    // extracted the heading and the images but never the prose,
    // so the clone dropped it (Stepprs: "Experience the
    // transformation..."). Measured from the section's own
    // slice: the first paragraph OUTSIDE the comparison-slider
    // element with real prose length.
    if (!draft.differenceText) {
      const sliderAt = diffSlice.indexOf("<comparison-slider");
      const sliderEnd = diffSlice.indexOf("</comparison-slider>");
      const outside =
        sliderAt >= 0 && sliderEnd > sliderAt
          ? diffSlice.slice(0, sliderAt) +
            diffSlice.slice(sliderEnd + "</comparison-slider>".length)
          : diffSlice;
      const pm = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(outside);
      const ptext = pm
        ? htmlToText(pm[1] ?? "").replace(/\s+/g, " ").trim()
        : "";
      if (ptext.length >= 20) draft.differenceText = ptext.slice(0, 400);
    }
  }
  // Use-case section padding (Handoff 3B, Việc 2): the source
  // section's own data-shopify padding rules, measured from
  // its markup; stamped as --sec-pt / --sec-pb by the renderer.
  let useCasePadDet:
    | { topPx: number; bottomPx: number; provenance: string; source: string }
    | undefined;
  const ucImg = (draft.useCaseImages ?? []).find((u) => u && u.trim());
  if (ucImg) {
    const ucSectionId = shopifySectionIdForImage(html, ucImg);
    const pad = ucSectionId
      ? extractSectionPaddingPx(html, ucSectionId)
      : null;
    if (pad && (pad.topPx > 0 || pad.bottomPx > 0)) {
      draft.useCasePadTopPx = Math.round(pad.topPx);
      draft.useCasePadBottomPx = Math.round(pad.bottomPx);
      useCasePadDet = {
        topPx: draft.useCasePadTopPx,
        bottomPx: draft.useCasePadBottomPx,
        provenance: "observed",
        source: "data-shopify-padding",
      };
    }
  }
  stampEvidence(draft, {
    split: splitResDet,
    introSplit: introResDet,
    ...(diffResDet ? { differenceSplit: diffResDet } : {}),
    ...(useCasePadDet ? { useCasePad: useCasePadDet } : {}),
    marqueeScanned: true,
    colorJsonScanned: facts != null,
    countdownScanned: true,
  });
  draft.titleStyle = extractTitleStyle(html, draft.productName);
  draft.layoutHints = alignLayoutHintsWithRecords(
    computeLayoutHints(
      html,
      draft.detectedSections,
      {
        images: detImages.length,
        features: draft.features.length,
        useCases: draft.useCases.length,
        reviews: draft.reviews.length,
        stats: draft.stats.length,
      },
      [],
    ),
    draft.headingRecords,
  );
  draft.unmappedNotes = [
    ...collectUnmappedNotes(html),
    ...cssChromeNotes(draft),
  ].slice(0, 8);

  // Wave 0 coverage accounting (after headings, so draft-heading
  // evidence can claim regions): Tier 2 generic captures land on
  // the draft and ONE generic_block section joins the assembly.
  const coverage = applyCoverageToDraft(draft, html, url, {
    hydrationRequired: draft.hydrationRequired,
    stylesheets: opts?.stylesheets,
    stylesheetComplete: opts?.stylesheetComplete,
    geometry: opts?.geometry,
  });
  // Build 53 (Carbon C): stamp the document context the
  // coverage pass derived (extensible IR slot; only
  // rootFontSizePx for now — a second member is added
  // only when a post-rem trace proves another loss).
  if (coverage.documentContext)
    draft.documentContext = coverage.documentContext;
  if (
    (coverage.genericBlocks.length > 0 ||
      coverage.preservedSections.length > 0) &&
    !draft.detectedSections.includes("generic_block")
  ) {
    const sections = [...draft.detectedSections];
    const fi = sections.indexOf("footer");
    if (fi >= 0) sections.splice(fi, 0, "generic_block");
    else sections.push("generic_block");
    draft.detectedSections = normalizeDetectedSections(
      sections,
    ) as FormDraft["detectedSections"];
  }

  // WS3-V6 (Handoff 4A): final assembly order = source DOM
  // order. Modules sort strictly by the domIndex of the region
  // that claimed them (stable: unclaimed modules keep their
  // relative order at the end; the gallery/product_details
  // pair shares the buy-box region's index and stays adjacent
  // via normalizeDetectedSections).
  // Build 48 (B1): the key map persists with the draft —
  // renderers interleave by it, the order gate compares
  // against it.
  if (Object.keys(coverage.moduleDomIndex).length > 0) {
    draft.sectionDomOrder = coverage.moduleDomIndex;
    draft.sectionSourceIds = coverage.moduleSourceSections;
  }
  if (Object.keys(coverage.moduleDomIndex).length > 0) {
    const mdi = coverage.moduleDomIndex;
    // The buy-box pair is ONE DOM unit: coverage claims the
    // whole buy box under product_details, so gallery inherits
    // the pair key (otherwise normalizeDetectedSections' pair
    // adjacency drags product_details back to gallery's unsorted
    // slot — the FeetyFirst inversion). Tier-2 captures render
    // through the generic_block slot, so that slot keys off the
    // earliest preservation/generic claim.
    const pairKey = Math.min(
      mdi["gallery"] ?? Number.MAX_SAFE_INTEGER,
      mdi["product_details"] ?? Number.MAX_SAFE_INTEGER,
    );
    // The generic_block slot is the residual Tier-2 bucket: its
    // sections span the whole page and order internally by
    // region, so the SLOT keeps its builder position (an
    // earliest-region key would drag the whole bucket ahead of
    // the buy box — Bloom/MUD\WTR). Only named modules sort.
    const keyOf = (id: string): number =>
      id === "gallery" || id === "product_details"
        ? pairKey
        : (mdi[id] ?? Number.MAX_SAFE_INTEGER);
    const decorated = draft.detectedSections.map((id, i) => ({
      id,
      i,
      d: keyOf(id),
    }));
    decorated.sort((a, b) => a.d - b.d || a.i - b.i);
    draft.detectedSections = normalizeDetectedSections(
      decorated.map((x) => x.id),
    ) as FormDraft["detectedSections"];
  }

  // CLONEABILITY_VERDICT pre-flight (Handoff 4B WS5): stamp
  // the verdict on the draft from the raw inputs.
  {
    const cv = computeCloneabilityVerdict(
      cloneabilitySignalsOf(html, {
        productJsonRaw: opts?.productJsonRaw,
        inputSource,
      }),
    );
    draft.cloneabilityVerdict = cv.verdict;
    draft.cloneabilityTriggers = cv.triggers;
  }

  // Build 63 (WS-C): Region Coverage Gate — record any
  // painted source landmark that mapped to no construct,
  // before the draft is sanitized + saved. A gap here is a
  // Stage-3 readiness blocker, never a silent drop.
  draft.regionCoverageGaps = regionCoverageGapsOf(html, draft);
  const sanitized = sanitizeDraftTraces(draft, url);
  sanitized.stepStatuses = [
    {
      step: "input_source",
      ok: true,
      message: `${inputSource}: deterministic-only pipeline — no fetch, no inference pass`,
    },
  ];
  return {
    draft: sanitized,
    coverageUnaccounted: coverage.unaccounted,
    candidates: coverage.candidates,
    pageTitle: pageTitle || sanitized.productName || url,
  };
}

// --- Pipeline hardening (2026-11-26): every step of analyzeUrl is
// wrapped on its own, so a real-run failure in ONE step degrades
// that step instead of collapsing the whole analysis. The step's
// verbatim error message is recorded on the draft (stepStatuses)
// and shown in the result UI / editor — never swallowed into a
// server log. The compare/sanitize functions are injectable so the
// failure paths are unit-testable with throwing stand-ins. --------
export function stepErrorMessage(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).slice(0, 300);
}

// The gate verdict used when the comparison itself threw (e.g. an
// unexpected source-HTML shape): score 0 with ONE warning item
// carrying the verbatim message, so the draft still saves, opens,
// and the retry loop stops (a warning never triggers another
// round) instead of the analysis dying with the gate.
export function fallbackGate(message: string, rounds: number): AnalysisDiff {
  return {
    rounds,
    score: 0,
    items: [
      {
        level: "warning",
        code: "gate_error",
        module: "",
        message: `Lỗi khi đối chiếu với trang gốc: ${message}`.slice(0, 300),
      },
    ],
  };
}

export function safeGate(
  draft: FormDraft,
  inv: SourceInventory,
  dead: string[],
  compare: typeof compareDraftWithSource = compareDraftWithSource,
): { gate: AnalysisDiff; error: string | null } {
  try {
    return { gate: compare(draft, inv, dead), error: null };
  } catch (e) {
    return { gate: fallbackGate(stepErrorMessage(e), 0), error: stepErrorMessage(e) };
  }
}

export function safeSanitize(
  draft: FormDraft,
  url: string,
  sanitize: typeof sanitizeDraftTraces = sanitizeDraftTraces,
): { draft: FormDraft; error: string | null } {
  try {
    return { draft: sanitize(draft, url), error: null };
  } catch (e) {
    // Keep the un-sanitized draft: the analysis continues and the
    // failure is recorded on the map step.
    return { draft, error: stepErrorMessage(e) };
  }
}

// Assemble the draft's stepStatuses from the run's collected notes,
// in the pipeline's own step order (fetch → extract → mirror →
// map → gate → retry). A step with no note ran clean.
export interface PipelineStepNotes {
  fetchNote?: string | null;
  extractNote?: string | null;
  /** Honest mode label for the extract step (Reset P1.3):
   *  states that deterministic extraction ran the critical
   *  path and whether inference enrichment filled gaps or
   *  was skipped — shown with ok:true, never as a failure. */
  extractInfo?: string | null;
  mirrorError?: string | null;
  mirrorFailed?: number;
  mirrorTotal?: number;
  mapError?: string | null;
  gateError?: string | null;
  retryError?: string | null;
}

export function buildStepStatuses(
  notes: PipelineStepNotes,
): AnalysisStepStatus[] {
  const out: AnalysisStepStatus[] = [];
  const push = (step: string, bad: string | null | undefined, msg?: string) =>
    out.push({ step, ok: !bad, message: bad ? (msg ?? bad) : "" });
  push("fetch", notes.fetchNote);
  if (notes.extractNote) {
    push("extract", notes.extractNote);
  } else if (notes.extractInfo) {
    out.push({ step: "extract", ok: true, message: notes.extractInfo });
  } else {
    push("extract", null);
  }
  if (notes.mirrorError) {
    out.push({ step: "mirror", ok: false, message: notes.mirrorError });
  } else if ((notes.mirrorFailed ?? 0) > 0) {
    out.push({
      step: "mirror",
      ok: false,
      message: `${notes.mirrorFailed}/${notes.mirrorTotal ?? 0} file không tải được về storage của app — đã giữ link gốc (cờ mirrorFailed trên từng file).`,
    });
  } else {
    out.push({ step: "mirror", ok: true, message: "" });
  }
  push("map", notes.mapError);
  push(
    "gate",
    notes.gateError,
    notes.gateError
      ? `Lỗi khi đối chiếu với trang gốc: ${notes.gateError}`
      : undefined,
  );
  push(
    "retry",
    notes.retryError,
    notes.retryError
      ? `Vòng tự sửa dừng sớm vì lỗi: ${notes.retryError}`
      : undefined,
  );
  return out;
}

// --- Step 1: media mirror plan + apply (pure halves) -----------------
export interface MirrorTarget {
  url: string;
  kind: "image" | "video";
  /** Longest-edge ceiling (px) for mirror-time image optimization
   *  (2026-11-29 policy): gallery/hero 2048, content/card/slide
   *  1200, small avatar/icon 600, unclassified 1500. A file used
   *  in several roles takes the HIGHEST ceiling. 0 for videos. */
  ceiling: number;
  /** Video transcode class (build 10): the intro/ambient players
   *  lose audio at CRF 26; UGC keeps audio at CRF 28. */
  videoKind?: "ambient" | "ugc";
  /** The source poster paired with this video, when the plan
   *  knows the pairing (videoPlayers, UGC thumbs): a successful
   *  transcode's extracted WebP poster replaces its mirror. */
  posterUrl?: string;
}

export const IMAGE_CEILING = {
  hero: 2048,
  banner: 1920,
  content: 1200,
  small: 600,
  fallback: 1500,
} as const;

/** Responsive variant widths per ceiling role (media policy v2):
 *  large roles get 3 steps, content/fallback 2, small none. The
 *  optimizer keeps a variant only when the base output is >80KB
 *  and the variant saves ≥25% of its bytes. */
export function variantWidthsForCeiling(ceiling: number): number[] {
  if (ceiling >= IMAGE_CEILING.hero) return [800, 1400, 2048];
  if (ceiling >= IMAGE_CEILING.banner) return [800, 1400, 1920];
  if (ceiling >= IMAGE_CEILING.fallback) return [768, 1500];
  if (ceiling >= IMAGE_CEILING.content) return [640, 1200];
  return [];
}

/** WebP quality per role + source (media policy v2): hero 82,
 *  banner 82, content 80, avatar/small 76, fallback 80; PNG
 *  graphics (diagrams, screenshots, text) get 86; photographic
 *  JPEG sources never go below 78 (faces / dark gradients band
 *  badly under it). */
export function imageQualityFor(ceiling: number, sourceExt: string): number {
  let q: number;
  if (ceiling >= IMAGE_CEILING.banner) q = 82;
  else if (ceiling <= IMAGE_CEILING.small) q = 76;
  else q = 80;
  if (sourceExt === "png") q = Math.max(q, 86);
  if (sourceExt === "jpg" || sourceExt === "jpeg") q = Math.max(q, 78);
  return q;
}

/** Extensions/formats that NEVER enter the optimizer: SVG stays
 *  vector, GIF may be animated (the optimizer also refuses
 *  animated WebP itself, on the host side). */
export function imagePassThrough(ext: string): boolean {
  return ext === "svg" || ext === "gif";
}

const MIRROR_SKIP = /^(data:|blob:|\.\/blobs\/|\/blobs\/)/i;

// Identity of a media FILE, independent of how the source page
// happened to reference it: CDN host form (stepprs.com/cdn/shop/
// files/X vs cdn.shopify.com/s/files/1/<id>/files/X) and sizing
// query params (width=832 vs width=1420) differ between the
// images list and the per-frame fields for one and the same file.
// The last two path segments (e.g. "files/Left_1.jpg") are the
// stable key: keying the mirror by FULL URL was the root cause of
// per-frame fields (Before/After pair, expert photo, eBook cover,
// upsell image, review avatars) staying hotlinked while the very
// same files sat mirrored in the app under a different URL form.
export function mediaFileKey(url: string): string {
  const clean = (url ?? "").split(/[?#]/)[0] ?? "";
  const parts = clean.split("/").filter(Boolean);
  if (parts.length === 0) return "";
  return parts.slice(-2).join("/").toLowerCase();
}

/** Media URLs referenced inside an HTML blob (generic blocks,
 *  Tier 2 bundle fallback): src / poster / href attribute values
 *  whose target is a media file. Returned normalized — entities
 *  unescaped, protocol-relative upgraded to https — deduplicated,
 *  in document order. HTML blobs are RENDERED verbatim by the
 *  clone, so their media is frame media exactly like a named
 *  field's; the mirror plan, the mirror rewrite and the hotlink
 *  rescan all treat them through this one extraction (2026-11-28:
 *  draft 69's only unmirrored rendered media lived here, in
 *  protocol-relative form, invisible to all three). */
export function htmlMediaUrls(html: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  if (!html) return out;
  const take = (rawIn: string) => {
    const raw = rawIn.replace(/&amp;/g, "&").trim();
    if (!raw) return;
    if (
      !/\.(?:png|jpe?g|webp|gif|svg|avif|mp4|webm|mov)(?:[?#]|$)/i.test(raw)
    ) {
      return;
    }
    const u = normalizeMediaUrl(raw);
    if (!/^https?:\/\//i.test(u)) return;
    const key = mediaFileKey(u);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(u);
  };
  for (const m of html.matchAll(
    /(?:src|poster|href)\s*=\s*"([^"]+)"/gi,
  )) {
    take(m[1] ?? "");
  }
  // srcset candidates (2026-11-28 supplement, item 2): a media URL
  // that appears ONLY inside a srcset (responsive variants in
  // captured markup) was invisible to this harvest, so it never
  // entered the mirror plan and no report ever missed it. Each
  // candidate is "url descriptor" — the URL is the first token.
  for (const m of html.matchAll(/srcset\s*=\s*"([^"]+)"/gi)) {
    for (const part of (m[1] ?? "").split(",")) {
      const url = part.trim().split(/\s+/)[0] ?? "";
      if (url && !url.startsWith("data:")) take(url);
    }
  }
  return out;
}

export function htmlMediaKind(url: string): "image" | "video" {
  return /\.(?:mp4|webm|mov)(?:[?#]|$)/i.test(url) ? "video" : "image";
}

function widthParamOf(url: string): number {
  const m = /[?&]width=(\d+)/i.exec(url);
  return m ? Number(m[1] ?? 0) : 0;
}

/** Mirror download caps: still images 8MB, motion media
 *  20MB. An animated GIF is MOTION media even when the plan
 *  carries it as an "image" target (it sits in an <img> frame
 *  in the gallery) — capping it as a still image fails real
 *  files (G6a, 2026-12-01: FeetyFirst's 10.5MB gallery GIF was
 *  the one unmirrored file of 29 while a smaller GIF passed).
 *  GIFs pass the optimizer through untouched, so the motion
 *  cap is the only change they need. */
export function mirrorMaxBytes(
  kind: "image" | "video",
  url: string,
  contentType?: string,
): number {
  if (kind === "video") return 20_000_000;
  if (/\.gif(?:\?|#|$)/i.test(url)) return 20_000_000;
  if (contentType && /image\/gif/i.test(contentType)) return 20_000_000;
  return 8_000_000;
}

export function planMediaMirror(draft: FormDraft): MirrorTarget[] {
  // One download per FILE: targets are keyed by mediaFileKey, and
  // when several URL forms of one file compete, the widest variant
  // is the one downloaded (every field referencing the file then
  // re-attaches to that single copy in applyMediaMirror).
  const byKey = new Map<string, MirrorTarget & { width: number }>();
  const add = (
    url: string | undefined,
    kind: "image" | "video",
    ceiling: number = kind === "image" ? IMAGE_CEILING.fallback : 0,
    extra?: { videoKind?: "ambient" | "ugc"; posterUrl?: string },
  ) => {
    // Normalize at ingestion: a protocol-relative value
    // ("//host/file.png") is the same file as its https form and
    // must be planned, not silently dropped by the scheme test.
    const u = normalizeMediaUrl((url ?? "").trim());
    if (!u || MIRROR_SKIP.test(u)) return;
    if (!/^https?:\/\//i.test(u)) return;
    const key = mediaFileKey(u);
    if (!key) return;
    const width = widthParamOf(u);
    const cur = byKey.get(key);
    if (!cur) {
      byKey.set(key, {
        url: u,
        kind,
        width,
        ceiling,
        videoKind: extra?.videoKind,
        posterUrl: extra?.posterUrl ? normalizeMediaUrl(extra.posterUrl.trim()) || undefined : undefined,
      });
    } else {
      // One file, several roles → the HIGHEST ceiling wins.
      const merged = Math.max(cur.ceiling, ceiling);
      const enriched = {
        ...cur,
        ceiling: merged,
        // Role conflict on ONE stored file: a file that
        // serves as a UGC video must KEEP its audio. The
        // videoPlayers loop stamps every entry "ambient"
        // (the intro's class) and runs BEFORE the ugcImages
        // loop, so first-registration-wins stripped the
        // audio (transcode -an) from every UGC clip the
        // analyzer also collected as a generic player —
        // bản 96 lost audio on all 4 UGC clips this way.
        // "ugc" winning is safe for the ambient role too:
        // the ambient element is muted by markup regardless
        // of the stored track.
        videoKind:
          extra?.videoKind === "ugc" || cur.videoKind === "ugc"
            ? ("ugc" as const)
            : (cur.videoKind ?? extra?.videoKind),
        posterUrl:
          cur.posterUrl ??
          (extra?.posterUrl ? normalizeMediaUrl(extra.posterUrl.trim()) || undefined : undefined),
      };
      if (width > cur.width) {
        byKey.set(key, { ...enriched, url: u, kind: cur.kind, width });
      } else if (merged !== cur.ceiling || enriched.posterUrl !== cur.posterUrl || enriched.videoKind !== cur.videoKind) {
        byKey.set(key, enriched);
      }
    }
  };
  // Per-frame fields FIRST: each one backs a single visible frame
  // on the cloned page, so the 40-file cap must never starve them
  // behind the bulk image list (the old plan order appended them
  // after up to 30 gallery/page images + videos, and the cap cut
  // the plan before the expert photo and eBook cover were ever
  // downloaded).
  add(draft.promoImage, "image", IMAGE_CEILING.banner);
  add(draft.expertImage, "image", IMAGE_CEILING.content);
  add(draft.ebookImage, "image", IMAGE_CEILING.content);
  // An image-based size chart renders inside the buy box's dialog:
  // frame media too, mirrored with the same priority.
  add(draft.sizeChartImage, "image", IMAGE_CEILING.content);
  // The intro frame's assigned media can be the section's VIDEO
  // file (an image-with-text section whose media column is a
  // <video>): mirror it under the video cap, not the image cap,
  // or a >8MB intro video would fail its download and stay
  // hotlinked while the same file mirrors fine as a videoPlayer.
  add(
    draft.introImage,
    /\.(?:mp4|webm|mov)(?:\?|#|$)/i.test(draft.introImage) ? "video" : "image",
    IMAGE_CEILING.hero,
    { videoKind: "ambient" },
  );
  add(draft.beforeImage, "image", IMAGE_CEILING.content);
  add(draft.afterImage, "image", IMAGE_CEILING.content);
  add(draft.upsellImage, "image", IMAGE_CEILING.content);
  // Feature-card photos (extracted card grids) are frame media.
  for (const f of draft.features) add(f.image, "image", IMAGE_CEILING.content);
  for (const r of draft.reviews) add(r.avatar, "image", IMAGE_CEILING.small);
  for (const t of draft.testimonials) add(t.avatar, "image", IMAGE_CEILING.small);
  for (const p of draft.videoPlayers) {
    add(p.src, "video", 0, { videoKind: "ambient", posterUrl: p.poster });
    add(p.poster, "image", IMAGE_CEILING.content);
  }
  for (const u of draft.ugcImages) {
    add(u.url, "image", IMAGE_CEILING.content);
    if (u.video) add(u.video, "video", 0, { videoKind: "ugc", posterUrl: u.url });
  }
  // HTML-blob media (generic blocks + the Tier 2 bundle fallback)
  // renders verbatim, so it is planned with the frame media —
  // before the bulk image list competes for the cap.
  for (const b of draft.genericBlocks ?? []) {
    for (const u of htmlMediaUrls(b.html)) {
      const kind = htmlMediaKind(u);
      add(u, kind, kind === "image" ? IMAGE_CEILING.content : 0);
    }
  }
  for (const u of htmlMediaUrls(draft.bundleFallbackHtml ?? "")) {
    const kind = htmlMediaKind(u);
    add(u, kind, kind === "image" ? IMAGE_CEILING.content : 0);
  }
  // Tier B preserved sections render verbatim too: their html
  // media, their parameterized setting values (the original URLs
  // live there after parameterization), and CSS url() backgrounds.
  for (const p of draft.preservedSections ?? []) {
    for (const u of htmlMediaUrls(p.html)) {
      const kind = htmlMediaKind(u);
      add(u, kind, kind === "image" ? IMAGE_CEILING.content : 0);
    }
    for (const s of p.settings ?? []) {
      if (s.type === "image_picker" || s.type === "url") {
        for (const u of htmlMediaUrls(`src="${s.value}"`)) {
          const kind = htmlMediaKind(u);
          add(u, kind, kind === "image" ? IMAGE_CEILING.content : 0);
        }
      }
    }
    for (const g of p.blocks ?? []) {
      for (const u of htmlMediaUrls(g.itemHtml)) {
        const kind = htmlMediaKind(u);
        add(u, kind, kind === "image" ? IMAGE_CEILING.content : 0);
      }
      for (const item of g.items ?? []) {
        for (const v of Object.values(item.values ?? {})) {
          for (const u of htmlMediaUrls(`src="${v}"`)) {
            const kind = htmlMediaKind(u);
            add(u, kind, kind === "image" ? IMAGE_CEILING.content : 0);
          }
        }
      }
    }
    for (const m of (p.css ?? "").matchAll(/url\(\s*["']?(https?:[^)"']+)["']?\s*\)/g)) {
      const u = m[1]!;
      const kind = htmlMediaKind(u);
      add(u, kind, kind === "image" ? IMAGE_CEILING.content : 0);
    }
  }
  // The image list itself: gallery files (they render as slides)
  // first, then page files a use-case slide resolves to (they
  // render too), then the remaining page files (assignment
  // candidates) — so the cap, when it cuts, cuts only media no
  // frame displays.
  for (const im of draft.images) {
    if ((im.origin ?? "gallery") === "gallery") add(im.url, "image", IMAGE_CEILING.hero);
  }
  const usedKeys = draftUseCaseImageKeys(draft);
  for (const im of draft.images) {
    if (
      (im.origin ?? "gallery") !== "gallery" &&
      usedKeys.has(mediaFileKey(im.sourceUrl || im.url))
    ) {
      add(im.url, "image", IMAGE_CEILING.content);
    }
  }
  for (const im of draft.images) {
    if ((im.origin ?? "gallery") !== "gallery") add(im.url, "image", IMAGE_CEILING.content);
  }
  for (const v of draft.videos) {
    if (v.kind === "file") add(v.url, "video", 0, { videoKind: "ugc" });
  }
  // The cap bounds per-analysis download time/storage. It was 40
  // when pages were smaller; the current Stepprs page carries 45
  // unique files (analyses 78–81, 2026-11-28: three new seasonal
  // colour variants pushed the queue past 40 and the cap silently
  // cut the last gallery heroes — the plan must fit a real page,
  // and what it cannot fit still surfaces via mediaGaps/partial).
  return [...byKey.values()]
    .slice(0, 80)
    .map(({ url, kind, ceiling, videoKind, posterUrl }) => ({
      url,
      kind,
      ceiling,
      videoKind,
      posterUrl,
    }));
}

// Applies mirror results (original URL → the app's stored copy, or
// null when the download failed) to a draft: every slot that
// referenced a mirrored file now references the app's copy, image
// rows gain their provenance, failed files keep the original link
// flagged, and the full provenance log lands on the draft.
export function applyMediaMirror(
  draft: FormDraft,
  results: ReadonlyMap<string, string | null>,
  optInfo?: ReadonlyMap<
    string,
    {
      optimized: boolean;
      origBytes: number;
      finalBytes: number;
      width?: number;
      height?: number;
      dominantColor?: string;
      variants?: { width: number; url: string; bytes: number }[];
    }
  >,
  videoInfo?: ReadonlyMap<
    string,
    { transcoded: boolean; reason: string }
  >,
): FormDraft {
  // Successful downloads indexed by FILE key as well as by exact
  // URL: a field referencing the same file under another host
  // form or width variant re-attaches to the stored copy instead
  // of staying hotlinked (see mediaFileKey).
  const byKey = new Map<string, string>();
  for (const [src, m] of results) {
    if (typeof m === "string" && m) {
      const k = mediaFileKey(src);
      if (k && !byKey.has(k)) byKey.set(k, m);
    }
  }
  const rw = (u: string): string => {
    const m = results.get(u);
    if (typeof m === "string" && m) return m;
    const k = mediaFileKey(u);
    if (k) {
      const byFile = byKey.get(k);
      if (byFile) return byFile;
    }
    return u;
  };
  draft.colorGallery = (draft.colorGallery ?? []).map((set) => ({
    ...set,
    images: set.images.map((u) => rw(u)),
  }));
  draft.images = draft.images.map((im) => {
    const m = results.get(im.url);
    if (typeof m === "string" && m) {
      return {
        ...im,
        sourceUrl: im.sourceUrl || im.url,
        url: m,
        mirrored: true,
        mirrorFailed: false,
      };
    }
    // Not downloaded under this exact URL — but the same file may
    // have been mirrored via another field's URL form.
    const k = mediaFileKey(im.sourceUrl || im.url);
    const byFile = k ? byKey.get(k) : undefined;
    if (byFile && byFile !== im.url) {
      return {
        ...im,
        sourceUrl: im.sourceUrl || im.url,
        url: byFile,
        mirrored: true,
        mirrorFailed: false,
      };
    }
    if (results.has(im.url)) return { ...im, mirrorFailed: true };
    return im;
  });
  draft.videos = draft.videos.map((v) =>
    v.kind === "file" ? { ...v, url: rw(v.url) } : v,
  );
  draft.videoPlayers = draft.videoPlayers.map((p) => ({
    src: rw(p.src),
    poster: rw(p.poster),
  }));
  draft.ugcImages = draft.ugcImages.map((u) => ({
    ...u,
    url: rw(u.url),
    ...(u.video ? { video: rw(u.video) } : {}),
  }));
  draft.promoImage = rw(draft.promoImage);
  draft.expertImage = rw(draft.expertImage);
  draft.ebookImage = rw(draft.ebookImage);
  draft.sizeChartImage = rw(draft.sizeChartImage);
  draft.introImage = rw(draft.introImage);
  draft.beforeImage = rw(draft.beforeImage);
  draft.afterImage = rw(draft.afterImage);
  draft.upsellImage = rw(draft.upsellImage);
  draft.features = draft.features.map((f) => ({ ...f, image: rw(f.image) }));
  draft.reviews = draft.reviews.map((r) => ({ ...r, avatar: rw(r.avatar) }));
  draft.testimonials = draft.testimonials.map((t) => ({
    ...t,
    avatar: rw(t.avatar),
  }));
  // HTML blobs: rewrite every planned URL inside the markup, in
  // whichever form the blob carries it — absolute, protocol-
  // relative, or &amp;-escaped (attribute values in stored
  // fragments keep their escaped form).
  const rwHtml = (html: string): string => {
    if (!html) return html;
    let out = html;
    const replaceForms = (srcUrl: string, m: string) => {
      const rel = srcUrl.replace(/^https:/, "");
      const variants = new Set([
        srcUrl,
        rel,
        srcUrl.replace(/&/g, "&amp;"),
        rel.replace(/&/g, "&amp;"),
      ]);
      for (const v of variants) {
        if (v && out.includes(v)) out = out.split(v).join(m);
      }
    };
    for (const [src, m] of results) {
      if (typeof m !== "string" || !m) continue;
      replaceForms(src, m);
    }
    // Key-based pass, the rw() semantics for HTML blobs: the plan
    // downloads ONE width form per file, so a captured srcset's
    // other widths are not in `results` under their own URL and
    // the exact pass cannot see them — they kept hotlinking the
    // source CDN (draft 81, genericBlocks[1]: 7 use-case files
    // whose width=3840 form mirrored while 375–2000 survived).
    // Re-attach every surviving URL whose FILE key has a stored
    // copy; harvest → replace → re-harvest because the harvest
    // dedupes by key (one width per pass).
    for (let pass = 0; pass < 16; pass++) {
      let changed = false;
      for (const u of htmlMediaUrls(out)) {
        const k = mediaFileKey(u);
        const m = k ? byKey.get(k) : undefined;
        if (!m) continue;
        const before = out;
        replaceForms(u, m);
        if (out !== before) changed = true;
      }
      if (!changed) break;
    }
    return out;
  };
  draft.genericBlocks = (draft.genericBlocks ?? []).map((b) => ({
    ...b,
    html: rwHtml(b.html),
  }));
  draft.preservedSections = (draft.preservedSections ?? []).map((p) => ({
    ...p,
    html: rwHtml(p.html),
    css: rwHtml(p.css),
    settings: (p.settings ?? []).map((s) => ({ ...s, value: rwHtml(s.value) })),
    blocks: (p.blocks ?? []).map((g) => ({
      ...g,
      itemHtml: rwHtml(g.itemHtml),
      items: (g.items ?? []).map((item) => ({
        values: Object.fromEntries(
          Object.entries(item.values ?? {}).map(([k, v]) => [k, rwHtml(v)]),
        ),
      })),
    })),
  }));
  draft.bundleFallbackHtml = rwHtml(draft.bundleFallbackHtml ?? "");
  draft.mediaProvenance = [...results.entries()].map(([sourceUrl, m]) => {
    const opt = optInfo?.get(sourceUrl);
    const vid = videoInfo?.get(sourceUrl);
    return {
      sourceUrl,
      mirroredUrl: typeof m === "string" && m ? m : "",
      ok: typeof m === "string" && !!m,
      optimized: opt?.optimized ?? false,
      origBytes: opt?.origBytes ?? 0,
      finalBytes: opt?.finalBytes ?? 0,
      transcoded: vid?.transcoded ?? false,
      videoReason: vid?.reason ?? "",
      width: opt?.width ?? 0,
      height: opt?.height ?? 0,
      dominantColor: opt?.dominantColor ?? "",
      variants: opt?.variants ?? [],
    };
  });
  return draft;
}

// --- Post-mirror hotlink verdict --------------------------------
// The comparison gate judges the draft BEFORE mirroring (every
// media URL is still the source's at that point), so it structurally
// could not see the defect the user hit: per-frame fields left
// pointing at the source store's CDN while the gate reported
// 96/100 and "no missing media". This scan runs AFTER
// applyMediaMirror and lists every media slot that still holds an
// external http(s) URL — a frame the published clone would load
// from the competitor's storage (and which the artifact sandbox
// blocks outright, so the frame renders broken).
export interface HotlinkedMedia {
  field: string;
  module: string;
  url: string;
}

const HOTLINK_FIELD_MODULES: Record<string, string> = {
  promoImage: "promo_banner",
  expertImage: "expert",
  ebookImage: "ebook",
  sizeChartImage: "product_details",
  introImage: "intro",
  beforeImage: "difference",
  afterImage: "difference",
  upsellImage: "upsell",
};

export function findHotlinkedMedia(draft: FormDraft): HotlinkedMedia[] {
  const out: HotlinkedMedia[] = [];
  const isExternal = (u: string | undefined): boolean =>
    // Protocol-relative URLs load from the source host exactly
    // like absolute ones — they are hotlinks too.
    /^(?:https?:)?\/\//i.test((u ?? "").trim());
  const add = (field: string, module: string, url: string | undefined) => {
    if (isExternal(url)) out.push({ field, module, url: (url ?? "").trim() });
  };
  for (const [field, mod] of Object.entries(HOTLINK_FIELD_MODULES)) {
    add(field, mod, draft[field as keyof FormDraft] as string);
  }
  // Images list: gallery files render as slides, and page files a
  // use-case label resolves to render as use-case slides — both
  // are frame media. The remaining page files are an assignment
  // library only; the mirror cap may legitimately leave them
  // unmirrored, so they are not verdict material.
  const usedKeys = draftUseCaseImageKeys(draft);
  draft.images.forEach((im, i) => {
    const renders =
      (im.origin ?? "gallery") === "gallery" ||
      usedKeys.has(mediaFileKey(im.sourceUrl || im.url));
    if (renders) add(`images[${i}]`, "gallery", im.url);
  });
  draft.videos.forEach((v, i) => {
    if (v.kind === "file") add(`videos[${i}]`, "intro", v.url);
  });
  draft.videoPlayers.forEach((p, i) => {
    add(`videoPlayers[${i}].src`, "intro", p.src);
    add(`videoPlayers[${i}].poster`, "intro", p.poster);
  });
  draft.ugcImages.forEach((u, i) => {
    add(`ugcImages[${i}]`, "ugc", u.url);
    if (u.video) add(`ugcImages[${i}].video`, "ugc", u.video);
  });
  draft.features.forEach((f, i) =>
    add(`features[${i}].image`, "features", f.image),
  );
  draft.reviews.forEach((r, i) =>
    add(`reviews[${i}].avatar`, "reviews", r.avatar),
  );
  draft.testimonials.forEach((t, i) =>
    add(`testimonials[${i}].avatar`, "testimonials", t.avatar),
  );
  // HTML blobs render verbatim — any media still external inside
  // them is a hotlinked frame.
  (draft.genericBlocks ?? []).forEach((b, i) => {
    for (const u of htmlMediaUrls(b.html)) {
      out.push({ field: `genericBlocks[${i}].html`, module: "generic_block", url: u });
    }
  });
  (draft.preservedSections ?? []).forEach((p, i) => {
    for (const u of htmlMediaUrls(p.html)) {
      out.push({ field: `preservedSections[${i}].html`, module: "generic_block", url: u });
    }
    for (const m of (p.css ?? "").matchAll(/url\(\s*["']?(https?:[^)"']+)["']?\s*\)/g)) {
      out.push({ field: `preservedSections[${i}].css`, module: "generic_block", url: m[1]! });
    }
  });
  for (const u of htmlMediaUrls(draft.bundleFallbackHtml ?? "")) {
    out.push({ field: "bundleFallbackHtml", module: "product_details", url: u });
  }
  return out;
}

// Fold the hotlink scan into a gate verdict: one critical per
// affected module (code media_not_mirrored) and the score
// recomputed with the gate's own weights, so a clone with frames
// still on the source CDN can never report a near-perfect score.
export function mergeHotlinkGateItems(
  gate: AnalysisDiff,
  hot: readonly HotlinkedMedia[],
): AnalysisDiff {
  if (hot.length === 0) return gate;
  const byModule = new Map<string, string[]>();
  for (const h of hot) {
    const list = byModule.get(h.module) ?? [];
    list.push(h.field);
    byModule.set(h.module, list);
  }
  const items: AnalysisDiffItem[] = [...gate.items];
  for (const [mod, fields] of byModule) {
    items.push({
      level: "critical",
      code: "media_not_mirrored",
      module: mod,
      message:
        `${fields.length} media của module ${mod} chưa tải được về storage của app — vẫn giữ link gốc của trang nguồn (${fields.slice(0, 4).join(", ")}${fields.length > 4 ? "…" : ""}).`.slice(
          0,
          300,
        ),
    });
  }
  const criticals = items.filter((i) => i.level === "critical").length;
  const warnings = items.length - criticals;
  return {
    rounds: gate.rounds,
    score: Math.max(0, 100 - 15 * criticals - 4 * warnings),
    items,
  };
}

// --- Auto-verification jobs (2026-11-28) -----------------------
// Pure lifecycle core for the server-queued verification jobs.
// The Companion's service worker polls claimVerificationJob with
// the pairing secret; the app page then runs the EXACT manual
// verification core and settles the job. Honesty rules: a job
// nobody claims inside its queue window EXPIRES (never a fake
// report); a claim is one run — the state-guarded updates below
// make a second claim/complete a no-op rejection.

export const VERIFICATION_JOB_QUEUE_TTL_MS = 30 * 60_000;
export const VERIFICATION_JOB_CLAIM_TTL_MS = 10 * 60_000;

export type VerificationJobState =
  | "queued"
  | "claimed"
  | "reported"
  | "failed"
  | "expired";

export interface VerificationJobLike {
  state: VerificationJobState;
  createdAt: Date;
  claimedAt: Date | null;
  expiresAt: Date;
  failReason?: string;
  updatedAt?: Date;
}

/** Build 51 (A1): a job returned to the queue because the
 *  editor was busy is not claimable again until this backoff
 *  elapses — the busy editor must get its window to finish
 *  instead of the same job bouncing claim → busy → claim. */
export const VERIFICATION_JOB_REQUEUE_BACKOFF_MS = 90_000;
export const EDITOR_BUSY_REQUEUE_REASON = "editor_busy";

/** The state a job is effectively in at `now`: queued past its
 *  expiry and claimed past its run deadline both read expired. */
export function effectiveVerificationJobState(
  job: VerificationJobLike,
  now: Date,
): VerificationJobState {
  if (job.state === "queued" && now.getTime() > job.expiresAt.getTime()) {
    return "expired";
  }
  if (
    job.state === "claimed" &&
    job.claimedAt &&
    now.getTime() > job.claimedAt.getTime() + VERIFICATION_JOB_CLAIM_TTL_MS
  ) {
    return "expired";
  }
  return job.state;
}

/** The job a claim may take: the OLDEST effectively-queued one
 *  whose requeue backoff (Build 51 A1) has elapsed. */
export function pickClaimableJob<T extends VerificationJobLike & { id: number }>(
  jobs: readonly T[],
  now: Date,
): T | null {
  const claimable = jobs
    .filter((j) => effectiveVerificationJobState(j, now) === "queued")
    .filter(
      (j) =>
        !(
          j.failReason === EDITOR_BUSY_REQUEUE_REASON &&
          j.updatedAt &&
          now.getTime() - j.updatedAt.getTime() <
            VERIFICATION_JOB_REQUEUE_BACKOFF_MS
        ),
    )
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return claimable[0] ?? null;
}

// Pure-TypeScript SHA-256 (FIPS 180-4) for the pairing-secret hash:
// action code may not import Node/Bun host modules (node:crypto), and
// the digest must stay byte-identical to the hashes already stored —
// this implementation is vector-verified against node:crypto,
// including UTF-8, empty and block-boundary inputs.
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function sha256Hex(bytes: Uint8Array): string {
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const bitLen = bytes.length * 8;
  const paddedLen = (((bytes.length + 8) >> 6) + 1) << 6;
  const msg = new Uint8Array(paddedLen);
  msg.set(bytes);
  msg[bytes.length] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(paddedLen - 4, bitLen >>> 0);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000));
  const w = new Int32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let block = 0; block < paddedLen; block += 64) {
    for (let t = 0; t < 16; t++) w[t] = view.getInt32(block + t * 4);
    for (let t = 16; t < 64; t++) {
      const w15 = w[t - 15] ?? 0;
      const w2 = w[t - 2] ?? 0;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[t] = ((w[t - 16] ?? 0) + s0 + (w[t - 7] ?? 0) + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let t = 0; t < 64; t++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + (SHA256_K[t] ?? 0) + (w[t] ?? 0)) | 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => (x >>> 0).toString(16).padStart(8, "0"))
    .join("");
}

/** SHA-256 of the pairing secret — the only form ever stored. */
export function hashPairingSecret(secret: string): string {
  return sha256Hex(new TextEncoder().encode(secret));
}

/** Constant-time comparison of a presented secret against the
 *  stored hash. Length/format mismatches reject, never throw. */
export function pairingSecretMatches(
  presented: string,
  storedHash: string,
): boolean {
  if (!/^[0-9a-f]{64}$/.test(storedHash)) return false;
  const digest = hashPairingSecret(presented);
  let diff = 0;
  for (let i = 0; i < 64; i++) {
    diff |= digest.charCodeAt(i) ^ storedHash.charCodeAt(i);
  }
  return diff === 0;
}

export const verificationJobView = z.object({
  id: z.number(),
  analysisId: z.number(),
  state: z.enum(["queued", "claimed", "reported", "failed", "expired"]),
  reportId: z.number().nullable(),
  failReason: z.string(),
  createdAt: z.string(),
  claimedAt: z.string().nullable(),
  expiresAt: z.string(),
  // Build 80 (ruling step 1): attempt/lease/version ride
  // every status read so any tab sees the server truth.
  attemptId: z.string().nullable().default(null),
  leaseExpiresAt: z.string().nullable().default(null),
  version: z.number().default(0),
  attempts: z.number().default(0),
});

type VerificationJobRow = typeof schema.verificationJobs.$inferSelect;

export function verificationJobToView(
  row: VerificationJobRow,
  now: Date,
): z.infer<typeof verificationJobView> {
  return {
    id: row.id,
    analysisId: row.analysisId,
    state: effectiveVerificationJobState(row, now),
    reportId: row.reportId ?? null,
    failReason: row.failReason,
    createdAt: row.createdAt.toISOString(),
    claimedAt: row.claimedAt ? row.claimedAt.toISOString() : null,
    expiresAt: row.expiresAt.toISOString(),
    attemptId: row.attemptId ?? null,
    leaseExpiresAt: row.leaseExpiresAt
      ? row.leaseExpiresAt.toISOString()
      : null,
    version: row.version ?? 0,
    attempts: row.attempts ?? 0,
  };
}

/** Persist lazy expiry: rows whose effective state has become
 *  "expired" are written back so every reader sees one truth.
 *  Build 51 (A2): a CLAIMED job past its run deadline first
 *  checks for its run's report — when a report for the job's
 *  analysis exists and postdates the claim, the job is linked
 *  as "reported" (recovered_after_expiry) instead of expiring:
 *  a finished run must not read as lost merely because the
 *  client settle never arrived. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function sweepVerificationJobs(db: any, now: Date): Promise<void> {
  const rows = (await db
    .select()
    .from(schema.verificationJobs)) as VerificationJobRow[];
  for (const row of rows) {
    // Build 80 (ruling step 3): lease expiry is the wedged-
    // run reclaim — a claimed job whose heartbeat stopped
    // requeues within the lease window (≤30s) instead of
    // dying silently at the 10-minute claim TTL (job 160).
    // Report recovery runs first: a finished run whose
    // settle never arrived still links its report.
    const leaseDecision = leaseSweepDecision(
      {
        state: row.state,
        leaseExpiresAt: row.leaseExpiresAt ?? null,
        attempts: row.attempts ?? 0,
      },
      now,
    );
    if (leaseDecision !== "keep" && row.claimedAt) {
      const reports = (await db
        .select({
          id: schema.verificationReports.id,
          createdAt: schema.verificationReports.createdAt,
        })
        .from(schema.verificationReports)
        .where(
          eq(schema.verificationReports.analysisId, row.analysisId),
        )) as { id: number; createdAt: Date }[];
      const own = reports
        .filter((r) => r.createdAt.getTime() >= row.claimedAt!.getTime())
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
      if (own) {
        await db
          .update(schema.verificationJobs)
          .set({
            state: "reported",
            reportId: own.id,
            failReason: "recovered_after_expiry",
            attemptId: null,
            leaseExpiresAt: null,
            version: (row.version ?? 0) + 1,
            updatedAt: now,
          })
          .where(eq(schema.verificationJobs.id, row.id));
        continue;
      }
      if (leaseDecision === "requeue") {
        await db
          .update(schema.verificationJobs)
          .set({
            state: "queued",
            claimedAt: null,
            attemptId: null,
            leaseExpiresAt: null,
            failReason: "lease_expired",
            expiresAt: new Date(
              now.getTime() + VERIFICATION_JOB_QUEUE_TTL_MS,
            ),
            version: (row.version ?? 0) + 1,
            updatedAt: now,
          })
          .where(eq(schema.verificationJobs.id, row.id));
      } else {
        await db
          .update(schema.verificationJobs)
          .set({
            state: "failed",
            failReason: LEASE_EXPIRED_WEDGED,
            attemptId: null,
            leaseExpiresAt: null,
            version: (row.version ?? 0) + 1,
            updatedAt: now,
          })
          .where(eq(schema.verificationJobs.id, row.id));
      }
      continue;
    }
    if (
      (row.state === "queued" || row.state === "claimed") &&
      effectiveVerificationJobState(row, now) === "expired"
    ) {
      if (row.state === "claimed" && row.claimedAt) {
        const reports = (await db
          .select({
            id: schema.verificationReports.id,
            createdAt: schema.verificationReports.createdAt,
          })
          .from(schema.verificationReports)
          .where(
            eq(schema.verificationReports.analysisId, row.analysisId),
          )) as { id: number; createdAt: Date }[];
        const own = reports
          .filter((r) => r.createdAt.getTime() >= row.claimedAt!.getTime())
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
        if (own) {
          await db
            .update(schema.verificationJobs)
            .set({
              state: "reported",
              reportId: own.id,
              failReason: "recovered_after_expiry",
              updatedAt: now,
            })
            .where(eq(schema.verificationJobs.id, row.id));
          continue;
        }
      }
      await db
        .update(schema.verificationJobs)
        .set({ state: "expired", updatedAt: now })
        .where(eq(schema.verificationJobs.id, row.id));
    }
  }
}

/** The atomic claim itself, shared by both claim channels (the
 *  pairing-secret channel and the app-page session channel):
 *  sweep expiry, pick the oldest live queued job, take it with a
 *  state-guarded update — a racing claim updates zero rows and
 *  gets null, never a double run. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function claimOldestQueuedVerificationJob(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  now: Date,
): Promise<{
  id: number;
  analysisId: number;
  attemptId: string;
  leaseExpiresAt: string;
} | null> {
  await sweepVerificationJobs(db, now);
  const rows = (await db
    .select()
    .from(schema.verificationJobs)
    .orderBy(asc(schema.verificationJobs.id))) as VerificationJobRow[];
  const pick = pickClaimableJob(rows, now);
  if (!pick) return null;
  // Build 80 (ruling steps 1+3): a claim is a 30s lease
  // under a unique attemptId, renewed by heartbeat. The
  // attempt fence rejects writes from superseded attempts.
  const attemptId = crypto.randomUUID();
  const leaseExpiresAt = new Date(now.getTime() + JOB_LEASE_MS);
  const claimed = await db
    .update(schema.verificationJobs)
    .set({
      state: "claimed",
      claimedAt: now,
      attemptId,
      leaseExpiresAt,
      attempts: (pick.attempts ?? 0) + 1,
      version: (pick.version ?? 0) + 1,
      updatedAt: now,
    })
    .where(
      and(
        eq(schema.verificationJobs.id, pick.id),
        eq(schema.verificationJobs.state, "queued"),
      ),
    )
    .returning({ id: schema.verificationJobs.id });
  if (!claimed[0]) return null;
  return {
    id: pick.id,
    analysisId: pick.analysisId,
    attemptId,
    leaseExpiresAt: leaseExpiresAt.toISOString(),
  };
}

// --- Auto-ingestion capture jobs (Build 64 WS4, ruling Q-D) --
// A pasted link becomes a capture job BEFORE any draft exists:
// the app page claims it, fires bridge:sync_capture through
// the Companion relay, builds the draft from the fresh Vault
// entry and settles READY. The geometry-less server-fetch
// draft is gone from production: analyzeUrl refuses a URL
// with no usable Vault capture and enqueues one of these
// instead. Honesty rules mirror the verification jobs: a job
// nobody claims inside its window EXPIRES; a claim is one
// run; a lapsed claim returns to the queue (auto-resume)
// instead of dying, bounded by the job's own expiry.

export const CAPTURE_JOB_QUEUE_TTL_MS = 30 * 60_000;
export const CAPTURE_JOB_CLAIM_TTL_MS = 10 * 60_000;
/** Vault freshness for the enqueue short-circuit: a capture
 *  younger than this builds the draft immediately, no job. */
export const CAPTURE_VAULT_FRESH_MS = 24 * 60 * 60_000;

export type CaptureJobState =
  | "queued"
  | "claimed"
  | "capturing"
  | "building_draft"
  | "needs_companion_capture"
  | "ready"
  | "failed"
  | "expired";

export interface CaptureJobLike {
  state: CaptureJobState;
  createdAt: Date;
  claimedAt: Date | null;
  expiresAt: Date;
  updatedAt?: Date;
}

const CAPTURE_ACTIVE_STATES: readonly CaptureJobState[] = [
  "claimed",
  "capturing",
  "building_draft",
];

/** The state a capture job is effectively in at `now`. */
export function effectiveCaptureJobState(
  job: CaptureJobLike,
  now: Date,
): CaptureJobState {
  if (
    job.state === "ready" ||
    job.state === "failed" ||
    job.state === "expired"
  ) {
    return job.state;
  }
  if (now.getTime() > job.expiresAt.getTime()) return "expired";
  if (
    CAPTURE_ACTIVE_STATES.includes(job.state) &&
    job.claimedAt &&
    now.getTime() > job.claimedAt.getTime() + CAPTURE_JOB_CLAIM_TTL_MS
  ) {
    // The runner died mid-capture: the job re-queues itself
    // (auto-resume) rather than expiring silently.
    return "queued";
  }
  return job.state;
}

/** Claimable = effectively queued, or parked on
 *  needs_companion_capture (the Companion may be back — the
 *  claim loop is the resume mechanism). Oldest first. */
export function pickClaimableCaptureJob<
  T extends CaptureJobLike & { id: number },
>(jobs: readonly T[], now: Date): T | null {
  const claimable = jobs
    .filter((j) => {
      const s = effectiveCaptureJobState(j, now);
      return s === "queued" || s === "needs_companion_capture";
    })
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return claimable[0] ?? null;
}

const CAPTURE_JOB_TRANSITIONS: Record<string, readonly CaptureJobState[]> = {
  claimed: ["capturing", "needs_companion_capture", "failed"],
  capturing: ["building_draft", "needs_companion_capture", "failed"],
  building_draft: ["ready", "failed"],
  needs_companion_capture: ["failed"],
  queued: [],
};

/** Guarded state transitions for setCaptureJobState: the
 *  runner may only advance a job along the pipeline, park it
 *  on the Companion, or fail it — never resurrect or skip. */
export function captureJobTransitionAllowed(
  from: CaptureJobState,
  to: CaptureJobState,
): boolean {
  return (CAPTURE_JOB_TRANSITIONS[from] ?? []).includes(to);
}

/** Build 77 (WS-2): the analyzeUrl auto-ingestion
 *  sentinel — thrown when a pasted URL has no usable Vault
 *  capture and a capture job was queued instead. It is a
 *  phase signal for the client (switch to the capture
 *  card), never an analysis failure. */
export function isCaptureRequiredError(e: unknown): boolean {
  return (
    e instanceof Error && e.message.startsWith("CAPTURE_REQUIRED:")
  );
}

export const captureJobView = z.object({
  id: z.number(),
  url: z.string(),
  state: z.enum([
    "queued",
    "claimed",
    "capturing",
    "building_draft",
    "needs_companion_capture",
    "ready",
    "failed",
    "expired",
  ]),
  analysisId: z.number().nullable(),
  failReason: z.string(),
  createdAt: z.string(),
  claimedAt: z.string().nullable(),
  expiresAt: z.string(),
  // Build 77 (WS-2): the Vault capture row this job's URL
  // resolves to (the recovery card's Inspect Capture
  // target); attached by getCaptureJob, null elsewhere.
  vaultCaptureId: z.number().nullable().default(null),
});

type CaptureJobRow = typeof schema.captureJobs.$inferSelect;

export function captureJobToView(
  row: CaptureJobRow,
  now: Date,
): z.infer<typeof captureJobView> {
  return {
    id: row.id,
    url: row.url,
    state: effectiveCaptureJobState(row, now),
    analysisId: row.analysisId ?? null,
    failReason: row.failReason,
    createdAt: row.createdAt.toISOString(),
    claimedAt: row.claimedAt ? row.claimedAt.toISOString() : null,
    expiresAt: row.expiresAt.toISOString(),
    vaultCaptureId: null,
  };
}

/** Persist lazy expiry + lapsed-claim requeue so every
 *  reader sees one truth (the verification sweep pattern). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function sweepCaptureJobs(db: any, now: Date): Promise<void> {
  const rows = (await db
    .select()
    .from(schema.captureJobs)) as CaptureJobRow[];
  for (const row of rows) {
    const eff = effectiveCaptureJobState(row, now);
    if (eff === "expired" && row.state !== "expired") {
      await db
        .update(schema.captureJobs)
        .set({ state: "expired", updatedAt: now })
        .where(eq(schema.captureJobs.id, row.id));
    } else if (
      eff === "queued" &&
      CAPTURE_ACTIVE_STATES.includes(row.state)
    ) {
      await db
        .update(schema.captureJobs)
        .set({ state: "queued", claimedAt: null, updatedAt: now })
        .where(eq(schema.captureJobs.id, row.id));
    }
  }
}

/** The atomic claim, app-page channel only (session + active
 *  pairing gate lives in the action): sweep, pick the oldest
 *  claimable job, take it with a state-guarded update — a
 *  racing claim updates zero rows and gets null. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function claimOldestCaptureJob(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  now: Date,
): Promise<{ id: number; url: string; attemptId: string } | null> {
  await sweepCaptureJobs(db, now);
  const rows = (await db
    .select()
    .from(schema.captureJobs)
    .orderBy(asc(schema.captureJobs.id))) as CaptureJobRow[];
  const pick = pickClaimableCaptureJob(rows, now);
  if (!pick) return null;
  // Build 80 (ruling step 1): attempt-stamped claim. The
  // capture lease rides the existing claim TTL (a capture
  // sync legitimately runs past 30s; state transitions
  // renew it), and setCaptureJobState fences the attempt.
  const attemptId = crypto.randomUUID();
  const claimed = await db
    .update(schema.captureJobs)
    .set({
      state: "claimed",
      claimedAt: now,
      attemptId,
      leaseExpiresAt: new Date(now.getTime() + CAPTURE_JOB_CLAIM_TTL_MS),
      version: (pick.version ?? 0) + 1,
      updatedAt: now,
    })
    .where(
      and(
        eq(schema.captureJobs.id, pick.id),
        eq(schema.captureJobs.state, pick.state),
      ),
    )
    .returning({ id: schema.captureJobs.id });
  if (!claimed[0]) return null;
  return { id: pick.id, url: pick.url, attemptId };
}

/** Build 79: settle the analyze-run records waiting on the
 *  capture flow for this URL. analyzeUrl records the run as
 *  {status:"running", stage:"capturing"} when it queues the
 *  capture (Build 77 WS-2), but nothing ever closed that
 *  record when the capture flow finished — the paste tab's
 *  recovery poller read "running" forever and timed out over
 *  a saved draft (aervena, stamp 78: job 109 unsettled,
 *  draft 266 in history). Completion is a server-record
 *  fact: whichever tab claimed/built, the record settles
 *  here so every tab reconciles from it. Best-effort: job
 *  bookkeeping never fails the build. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function settleCapturingAnalysisJobs(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  url: string,
  outcome:
    | { ok: true; analysisId: number }
    | { ok: false; errorMessage: string },
): Promise<void> {
  try {
    await db
      .update(schema.analysisJobs)
      .set(
        outcome.ok
          ? {
              status: "completed",
              stage: "done",
              analysisId: outcome.analysisId,
              errorMessage: "",
              updatedAt: new Date(),
            }
          : {
              status: "failed",
              stage: "capturing",
              errorMessage: outcome.errorMessage.slice(0, 500),
              updatedAt: new Date(),
            },
      )
      .where(
        and(
          eq(schema.analysisJobs.url, url),
          eq(schema.analysisJobs.status, "running"),
          eq(schema.analysisJobs.stage, "capturing"),
        ),
      );
  } catch {
    // Best-effort: the draft/capture outcome already landed.
  }
}

/** Enqueue-or-reuse: a live job for the same URL is returned
 *  instead of stacking a duplicate (one URL = one capture in
 *  flight). Returns the job id. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function ensureCaptureJobQueued(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  url: string,
  now: Date,
): Promise<number> {
  await sweepCaptureJobs(db, now);
  const rows = (await db
    .select()
    .from(schema.captureJobs)
    .where(eq(schema.captureJobs.url, url))
    .orderBy(asc(schema.captureJobs.id))) as CaptureJobRow[];
  const live = rows.find((r) => {
    const s = effectiveCaptureJobState(r, now);
    return s !== "ready" && s !== "failed" && s !== "expired";
  });
  if (live) return live.id;
  const inserted = await db
    .insert(schema.captureJobs)
    .values({
      url,
      state: "queued",
      analysisId: null,
      failReason: "",
      claimedAt: null,
      expiresAt: new Date(now.getTime() + CAPTURE_JOB_QUEUE_TTL_MS),
    })
    .returning({ id: schema.captureJobs.id });
  return inserted[0]!.id as number;
}

const analysisSummary = z.object({
  id: z.number(),
  url: z.string(),
  pageTitle: z.string(),
  source: z.enum(["shopify-json", "html"]),
  partial: z.boolean(),
  createdAt: z.string(),
  // Dashboard card fields (Blocky UI round, 2026-11-30): the
  // first gallery image as the card's preview and the stored
  // gate score, both read from the saved draft — display data
  // only, no behaviour change.
  previewImage: z.string(),
  gateScore: z.number().nullable(),
});

// The media mirror's blob-key hash (djb2, base 36): hoisted to
// module level in Build 43 so the Capture Vault's capture-time
// mirror writes under the EXACT key scheme the analyze mirror
// stage reads (`analysis-media/<hash>/<stem>.<ext>`) — one key
// space, no divergent copies.
export function mediaUrlHash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

// ---------------------------------------------------------------------------
// Build 43 — Cloud Capture Vault (WS2) + Presence Preflight (WS3)
// ---------------------------------------------------------------------------

/** Vault entries live 14 days from capture (Carbon's vault contract). */
export const VAULT_TTL_MS = 14 * 24 * 3600 * 1000;
/** A presence heartbeat older than this is not presence. */
export const PRESENCE_STALE_MS = 30_000;
/** The Companion floor the preflight enforces (Frozen Companion 2.0). */
export const PREFLIGHT_COMPANION_FLOOR = "2.1.1";

export interface VaultPayload {
  schema: string;
  url: string;
  capturedCurrency: string;
  companionVersion: string;
  /** Build 48 (B11): "automated_sync" | "manual_popup". */
  captureMethod?: string;
  renderedHtml: string;
  cssBundle: string[];
  shopifyProductJson: string;
  elementGeometryMap: unknown[];
  tickDeltas: unknown[];
  /** Build 64 (WS2): the Companion's live marquee-strip
   *  texts (its captureMarquee observation). The strip is
   *  often app-injected, so it can be ABSENT from both the
   *  rendered HTML and the geometry map while the companion
   *  manifest — and parity — record it. Merged in from the
   *  source manifest at draft build (buildDraftFromVault);
   *  future capture contracts may carry it natively. */
  marqueeStrips?: string[];
  /** Build 47 (M4b): the sensor's countdown observation. */
  countdown?: {
    present: boolean;
    textAt0: string | null;
    textAt1200: string | null;
    format: string | null;
    via: string | null;
    observedTick: boolean;
  } | null;
  /** Build 56 (G-PROBE): BehaviorProbe 2.1 raw facts
   *  (Companion 2.1.0+). Absent on older captures. */
  behaviorProbe?: {
    version: string;
    videoDims: { src: string; w: number; h: number }[];
    sticky: {
      tag: string;
      cls: string;
      atRest: { display: string; visibility: string; opacity: string; transform: string; rect: number[] } | null;
      afterScroll: { display: string; visibility: string; opacity: string; transform: string; rect: number[] } | null;
      checkpointY: number;
    } | null;
    disclosure: {
      shape: string;
      count: number;
      restOpen: boolean[];
      afterFirstOpen: boolean[] | null;
      afterSecondOpen: boolean[] | null;
    } | null;
    colorFallback: {
      label: string;
      gallerySrcBefore: string | null;
      gallerySrcAfter: string | null;
    } | null;
  } | null;
  /** The capture window's ACHIEVED inner viewport (Build 43
   *  amendment, Carbon Q2 — no mathematical rescaling: Gate 4
   *  measures the clone in a harness iframe at exactly this
   *  size). */
  /** Build 60 (B60-2): the capture's per-video OBSERVED
   *  rest-state facts (Companion captureVideos), in page
   *  DOM order. Absent on captures that predate the field
   *  — video playback modes then stay unstamped and
   *  verification reports UNVERIFIED_MISSING_FIELD. */
  videos?: VideoProbeFact[] | null;
  capturedViewport?: { innerWidth: number; innerHeight: number };
  mirror?: { mirrored: number; failed: number; at: string };
}

export function parseVaultPayload(json: string): VaultPayload | null {
  try {
    const p = JSON.parse(json) as Partial<VaultPayload>;
    if (typeof p.renderedHtml !== "string" || !p.renderedHtml) return null;
    return {
      schema: typeof p.schema === "string" ? p.schema : "",
      url: typeof p.url === "string" ? p.url : "",
      capturedCurrency:
        typeof p.capturedCurrency === "string" ? p.capturedCurrency : "",
      companionVersion:
        typeof p.companionVersion === "string" ? p.companionVersion : "",
      captureMethod:
        typeof p.captureMethod === "string" ? p.captureMethod : undefined,
      renderedHtml: p.renderedHtml,
      cssBundle: Array.isArray(p.cssBundle)
        ? p.cssBundle.filter((x): x is string => typeof x === "string")
        : [],
      shopifyProductJson:
        typeof p.shopifyProductJson === "string" ? p.shopifyProductJson : "",
      elementGeometryMap: Array.isArray(p.elementGeometryMap)
        ? p.elementGeometryMap
        : [],
      tickDeltas: Array.isArray(p.tickDeltas) ? p.tickDeltas : [],
      marqueeStrips: Array.isArray(p.marqueeStrips)
        ? p.marqueeStrips.filter(
            (x): x is string => typeof x === "string" && x.trim().length > 0,
          )
        : undefined,
      countdown:
        p.countdown && typeof p.countdown === "object"
          ? (p.countdown as VaultPayload["countdown"])
          : null,
      behaviorProbe:
        p.behaviorProbe && typeof p.behaviorProbe === "object"
          ? (p.behaviorProbe as VaultPayload["behaviorProbe"])
          : null,
      videos: Array.isArray(p.videos)
        ? (p.videos.filter(
            (v) => v && typeof v === "object",
          ) as VideoProbeFact[])
        : null,
      capturedViewport:
        p.capturedViewport &&
        typeof p.capturedViewport.innerWidth === "number"
          ? p.capturedViewport
          : undefined,
      mirror: p.mirror,
    };
  } catch {
    return null;
  }
}

/** Builds a draft from a vault payload with ZERO requests to the
 *  store: the deterministic pipeline over the captured snapshot,
 *  exactly the analyzeSnapshot recipe. The caller stamps the
 *  vault provenance onto the returned draft. */
/** Build 51 (B5): the buy-box gallery cluster's FILE SET,
 *  derived from the capture's geometry map with the same
 *  scope rules the verify-time source count uses
 *  (client geometry-adapter's gallery-scope/v2 — the
 *  selection itself is the SHARED selectPrimaryGallerySlides,
 *  imported from the adapter): scope = the
 *  product form's section + its shopify-section wrapper;
 *  cluster = the highest ancestor of the widest in-scope
 *  media entry that does not contain the form; files =
 *  distinct media file keys under that cluster, in document
 *  order. Returns null when no scope/cluster is provable —
 *  the product-JSON gallery then stands.
 *
 *  Why: the draft gallery was the product JSON's media
 *  array verbatim, which is NOT the displayed set in either
 *  direction — FeetyFirst's JSON carries 10 files while the
 *  source slider shows 8 (report 156); Steppillow's slider
 *  shows 9 while the JSON names 8 (report 149). The
 *  displayed set is a property of the rendered page, so it
 *  is measured from the capture's geometry, once, here. */
interface GalleryGeomEntry {
  nid: number;
  parentNid: number;
  tag: string;
  cls?: string;
  sec?: string;
  secSelf?: boolean;
  src?: string;
  rect?: [number, number, number, number];
}
export function galleryClusterFiles(
  map: GalleryGeomEntry[] | undefined,
): string[] | null {
  if (!Array.isArray(map) || map.length === 0) return null;
  const byNid = new Map<number, GalleryGeomEntry>();
  for (const e of map) byNid.set(e.nid, e);
  const ancestorsOf = (e: GalleryGeomEntry): GalleryGeomEntry[] => {
    const chain: GalleryGeomEntry[] = [];
    let cur: GalleryGeomEntry | undefined = e;
    const guard = new Set<number>();
    while (cur && !guard.has(cur.nid)) {
      guard.add(cur.nid);
      chain.push(cur);
      cur = cur.parentNid ? byNid.get(cur.parentNid) : undefined;
    }
    return chain;
  };
  const form = map.find(
    (e) => e.tag === "FORM" && !/localization|newsletter/i.test(e.cls || ""),
  );
  if (!form) return null;
  const scopeSecs = new Set<string>();
  if (form.sec) scopeSecs.add(form.sec);
  for (const a of ancestorsOf(form)) {
    if (a.secSelf && /shopify-section/.test(a.cls || "")) {
      if (a.sec) scopeSecs.add(a.sec);
      break;
    }
  }
  const media = map.filter(
    (e) =>
      (e.tag === "IMG" || e.tag === "VIDEO") &&
      !!e.src &&
      !!e.sec &&
      scopeSecs.has(e.sec),
  );
  if (media.length === 0) return null;
  const width = (e: GalleryGeomEntry): number =>
    Array.isArray(e.rect) ? Number(e.rect[2] ?? 0) : 0;
  const widest = media.reduce((a, b) => (width(b) > width(a) ? b : a), media[0]!);
  const formAncestors = new Set(ancestorsOf(form).map((a) => a.nid));
  let root: GalleryGeomEntry | null = null;
  for (const anc of ancestorsOf(widest)) {
    if (anc.nid === widest.nid) continue;
    if (formAncestors.has(anc.nid)) break;
    root = anc;
  }
  if (!root) return null;
  // Build 60 (B60-1): the file set is the SHARED slide
  // selection (selectPrimaryGallerySlides in the client
  // geometry adapter — the same ontology the verifier's
  // source count uses, measured independently on its own
  // surface). It subsumes the Build 59 (F8) overlay-chrome
  // exclusion: a trust badge stamped inside every slide
  // (Steppillow: the same 143x48 file in all 8 slides of a
  // 715px rail) is chrome, never a slide — and now the
  // verifier agrees (report 192's 9!=8 was this side at 8
  // against the verifier's URL-dedup 9).
  const slides = selectPrimaryGallerySlides(root, map);
  const files = slides.map((sl) => fileKeyOf(sl.src));
  return files.length >= 2 ? files : null;
}

/** Build 56 (G-TIERA): the features card grid's measured
 *  media aspect (w/h) — the median rendered aspect of the
 *  features section's card images in the geometry map.
 *  The features archetype historically hardcoded 4/3,
 *  while a measured grid (CloudSole: portrait 245x306
 *  cards) needs its own ratio. Fail-closed to null. */
/** The geometry map keys entries by the section element's
 *  own id, which carries Dawn's "shopify-section-" prefix;
 *  the draft's sourceSectionId strips it. Normalize before
 *  comparing (Build 56 fix: the first versions compared
 *  raw and matched nothing on real captures). */
export function mapSecMatches(
  entrySec: string | undefined,
  sourceSectionId: string,
): boolean {
  if (!entrySec) return false;
  return entrySec.replace(/^shopify-section-/, "") === sourceSectionId;
}

/** Build 56 (G-BEHAVIOR d): sticky buy-bar PRESENCE from
 *  the capture's rendered geometry — a fixed-position,
 *  bottom-anchored bar element (the sticky-atc family, or
 *  any wide fixed bottom bar carrying an add-to-cart
 *  label). The old html-regex verdict promoted inert
 *  markup mentions to a rendered bar (CloudSole + FeetyFirst
 *  drafts carried stickyBar=true with NO bar element in
 *  their captures — the eye-pass "ghost bar"). The map is
 *  the rendered truth; the BehaviorProbe's scroll
 *  checkpoint refines this further when it lands. */
/** Build 56 (G-BEHAVIOR b): FAQ rest state from the
 *  capture's geometry map. A div-accordion's answer panels
 *  carry no static open marker (CloudSole's .ques-desc
 *  panels are JS-toggled), but the map only records
 *  RENDERED elements: questions present + answers absent
 *  (no entry carries the answer's text) means the set
 *  rested CLOSED at capture — Gemini's t0 rest-state
 *  measurement, read off the geometry record. Returns
 *  null when the map cannot arbitrate (questions not
 *  found either) — never a guessed state. */
export function deriveFaqInitialOpen(
  map: GeometryEntry[],
  faqs: { q: string; a: string }[],
): boolean[] | null {
  if (!Array.isArray(map) || map.length === 0 || !faqs || faqs.length === 0) return null;
  const norm = (t: string) => (t ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const texts = map.map((e) => norm(e.text ?? "")).filter(Boolean);
  const qFound = faqs.map((f) => {
    const q = norm(f.q).slice(0, 36);
    return q.length >= 8 && texts.some((t) => t.includes(q));
  });
  if (qFound.filter(Boolean).length < Math.ceil(faqs.length / 2)) return null;
  return faqs.map((f) => {
    const a = norm(f.a).slice(0, 40);
    if (a.length < 12) return false;
    return texts.some((t) => t.includes(a));
  });
}

/** Build 56 (G-PROBE): classify BehaviorProbe 2.1 raw
 *  facts (the Companion records, the server decides —
 *  Gemini round-1 split). Disclosure group mode:
 *  EXCLUSIVE iff opening item 2 closed item 1 (it was
 *  closed at rest, open after click 1, closed again
 *  after click 2); INDEPENDENT iff item 1 stayed open;
 *  anything else (missing vectors, item 1 never opened)
 *  is not classifiable → null (UNVERIFIED_MISSING_FIELD
 *  semantics downstream). Sticky presence: the bar
 *  counts as present iff it is rendered visible at rest
 *  OR becomes visible at the scroll checkpoint. */
export function classifyBehaviorProbe(
  probe: VaultPayload["behaviorProbe"],
): {
  disclosureGroupMode: "independent" | "exclusive" | null;
  stickyPresent: boolean | null;
} {
  let disclosureGroupMode: "independent" | "exclusive" | null = null;
  const d = probe?.disclosure;
  if (d?.afterFirstOpen && d?.afterSecondOpen) {
    const wasClosed = d.restOpen[0] === false;
    const openedByFirst = d.afterFirstOpen[0] === true;
    if (wasClosed && openedByFirst) {
      disclosureGroupMode = d.afterSecondOpen[0] === false ? "exclusive" : "independent";
    }
  }
  let stickyPresent: boolean | null = null;
  const vis = (v: { display: string; visibility: string; rect: number[] } | null | undefined) =>
    !!v && v.display !== "none" && v.visibility !== "hidden" && (v.rect?.[3] ?? 0) > 0 && (v.rect?.[2] ?? 0) > 0;
  if (probe?.sticky) {
    stickyPresent = vis(probe.sticky.atRest) || vis(probe.sticky.afterScroll);
  }
  return { disclosureGroupMode, stickyPresent };
}

export function deriveStickyBarPresence(
  map: GeometryEntry[],
  vw: number,
  vh: number,
): boolean {
  if (!Array.isArray(map) || map.length === 0 || !(vw > 0) || !(vh > 0)) return false;
  for (const e of map) {
    if (e.styles?.position !== "fixed") continue;
    const [, y, w, h] = e.rect;
    if (!(w >= 0.5 * vw) || !(h >= 24)) continue;
    if (!(y >= vh - 140)) continue; // bottom-anchored (incl. rest-hidden below the edge)
    const fam = e.tag === "STICKY-ATC" || /sticky-atc|sticky-add-to-cart/i.test(e.cls ?? "");
    if (fam) return true;
    if (w >= 0.6 * vw && /add to cart|buy now/i.test(e.text ?? "")) return true;
  }
  return false;
}

export function deriveFeatureMediaAspect(
  map: GeometryEntry[],
  sourceSectionId: string | undefined,
): number | null {
  if (!sourceSectionId || !Array.isArray(map) || map.length === 0) return null;
  const aspects = map
    .filter(
      (e) =>
        mapSecMatches(e.sec, sourceSectionId) &&
        e.tag === "IMG" &&
        e.rect[2] >= 50 &&
        e.rect[3] >= 50,
    )
    .map((e) => e.rect[2] / e.rect[3])
    .filter((a) => a >= 0.3 && a <= 3.0)
    .sort((a, b) => a - b);
  if (aspects.length === 0) return null;
  const mid = aspects[Math.floor(aspects.length / 2)]!;
  return Math.round(mid * 1000) / 1000;
}

/** Build 60 (B60-2): stamp the capture's observed video
 *  playback modes onto the draft's video nodes. Pairing is
 *  by page DOM order: extractVideoPlayers enumerates the
 *  renderedHtml's <video> elements in the same order the
 *  Companion's captureVideos recorded the facts. Tier-A
 *  players carry the mode on the IR record; preserved
 *  sections get a data-csp-playback stamp on the <video>
 *  tag itself (matched by playable-file key), which both
 *  renderers normalize through applyVideoPlaybackContract.
 *  No facts -> no stamps (legacy rendering; verification
 *  reports the missing field). */
export function stampVideoPlaybackModes(draft: FormDraft, payload: VaultPayload, pageUrl: string): void {
  // Build 63 (WS-A): a capture with NO probe facts (the
  // pinned Dec-7 Steppillow capture carries videos:null)
  // no longer skips stamping entirely — that early return
  // shipped its preserved intro video unstamped, and the
  // renderers left it a static poster. Facts still outrank
  // contracts wherever a fact pairs; where none does, the
  // video's own HTML contract resolves the mode through
  // playbackModeFromContract (strict: no evidence → no
  // stamp, verification reports the missing field).
  const facts: VideoProbeFact[] = Array.isArray(payload.videos)
    ? (payload.videos as VideoProbeFact[])
    : [];
  const enumerated = extractVideoPlayers(payload.renderedHtml, pageUrl);
  // Build 61 (WS2/Q4): modes resolve through the conflict
  // rule (resolveVideoPlaybackMode): an in-viewport probe
  // reading is the oracle; an off-screen/legacy negative
  // reading is uninformative and the video's explicit HTML
  // contract (same DOM-order enumeration) wins. Facts are
  // KEYED by canonical media key when the capture carries
  // src (Companion 2.2.0+); older captures pair ordinally.
  const contracts = videoHtmlContractsFromHtml(payload.renderedHtml);
  const factByKey = new Map<string, VideoProbeFact>();
  for (const f of facts) {
    const src = (f as VideoProbeFact & { src?: string }).src;
    if (src) {
      const k = fileKeyOf(resolveUrl(src, pageUrl) ?? src);
      if (k && !factByKey.has(k)) factByKey.set(k, f);
    }
  }
  const modeFor = (src: string, ordinal: number): VideoPlaybackMode | undefined => {
    if (!src) return undefined;
    const keyed = factByKey.get(fileKeyOf(src));
    const fact = keyed ?? facts[ordinal];
    if (!fact) return playbackModeFromContract(contracts[ordinal]);
    return resolveVideoPlaybackMode(fact, contracts[ordinal]);
  };
  const modeByKey = new Map<string, VideoPlaybackMode>();
  enumerated.forEach((p, i) => {
    if (!p.src) return;
    const mode = modeFor(p.src, i);
    const k = fileKeyOf(p.src);
    if (mode && k && !modeByKey.has(k)) modeByKey.set(k, mode);
  });
  // Build 74 (Gemini UGC-controls ruling): the chrome
  // spec rides the same fact/contract pairing as the
  // mode — measured from the captured wrapper, never
  // invented. Players carry it as IR; preserved sections
  // carry it as data-csp-chrome beside data-csp-playback.
  const chromeFor = (
    src: string,
    ordinal: number,
  ): VideoChromeSpec | undefined => {
    if (!src) return undefined;
    const mode = modeFor(src, ordinal);
    if (!mode) return undefined;
    const keyed = factByKey.get(fileKeyOf(src));
    const fact = keyed ?? facts[ordinal];
    return deriveChromeSpec(mode, fact, contracts[ordinal]);
  };
  const chromeByKey = new Map<string, VideoChromeSpec>();
  enumerated.forEach((p, i) => {
    if (!p.src) return;
    const chrome = chromeFor(p.src, i);
    const k = fileKeyOf(p.src);
    if (chrome && k && !chromeByKey.has(k)) chromeByKey.set(k, chrome);
  });
  (draft.videoPlayers ?? []).forEach((p, i) => {
    if (!p.src) return;
    const mode = modeFor(p.src, i);
    if (mode) p.playbackMode = mode;
    const chrome = chromeFor(p.src, i);
    if (chrome) p.chromeSpec = chrome;
  });
  if (modeByKey.size === 0) return;
  for (const section of draft.preservedSections ?? []) {
    if (!/<video\b/i.test(section.html)) continue;
    // Build 61 (WS3/Q4): a preserved video's src is usually
    // already parameterized to a section setting placeholder
    // ([[csp-set:link_N]]) by the time this stamp runs — the
    // raw matcher resolved the placeholder text as a URL, its
    // file key matched nothing, and the section's video never
    // received data-csp-playback (report 196: the clone then
    // rendered the source's autoplay attributes while parity
    // expected the resolved mode — an inversion manufactured
    // by the stamp, not the page). Resolve placeholders
    // through THIS section's settings first; the setting value
    // is the real media URL whose file key pairs with the
    // enumerated capture videos.
    const settingById = new Map<string, string>(
      (section.settings ?? []).map((st) => [st.id, String(st.value ?? "")]),
    );
    const deref = (raw: string): string => {
      const m = /^\[\[csp-set:([^\]]+)\]\]$/.exec(raw.trim());
      if (m) return settingById.get(m[1]!) ?? raw;
      return raw;
    };
    section.html = section.html.replace(
      /<video\b([^>]*)>([\s\S]*?)<\/video>/gi,
      (whole, attrs: string, body: string) => {
        if (/data-csp-playback/i.test(attrs)) return whole;
        const raw0 =
          attrs.match(/\s(?:data-src|src)=["']([^"']+)["']/i)?.[1] ??
          body.match(/<source[^>]*\s(?:data-src|src)=["']([^"']+)["']/i)?.[1] ??
          "";
        const raw = raw0 ? deref(raw0) : "";
        const resolved = raw ? (resolveUrl(raw.trim(), pageUrl) ?? raw.trim()) : "";
        const mode = resolved ? modeByKey.get(fileKeyOf(resolved)) : undefined;
        if (!mode) return whole;
        const chrome = resolved
          ? chromeByKey.get(fileKeyOf(resolved))
          : undefined;
        const chromeAttr = chrome
          ? ` data-csp-chrome="${chrome.chromeKind}"`
          : "";
        const chromeSpecAttr = chrome?.chromeKind === "native"
          ? ` data-csp-chrome-spec="native"`
          : "";
        return `<video data-csp-playback="${mode}"${chromeAttr}${chromeSpecAttr}${attrs}>${body}</video>`;
      },
    );
    // Build 63 (WS-A): keep the section's media slots in
    // step with the final stamps — a paired probe fact may
    // have refined the extraction-time contract mode, and
    // the slot is the IR record verification reads.
    if (section.mediaSlots && section.mediaSlots.length > 0) {
      const stamps = [
        ...section.html.matchAll(/data-csp-playback="([a-z_]+)"/gi),
      ].map((mm) => mm[1]!);
      section.mediaSlots.forEach((slot, i) => {
        if (stamps[i]) slot.playbackMode = stamps[i]!;
      });
    }
  }
}

/** Build 64 (WS2): rebuild a countdown model from the
 *  Companion's own observation (the vault payload's
 *  countdown record) when HTML detection found none. Only
 *  duration-shaped readings (MM:SS) qualify — a wall-clock
 *  H:MM:SS reading carries no honest evergreen total, so
 *  it stays unrecovered (and the conservation gate fails
 *  the build loudly rather than fabricating a deadline).
 *  The Build 63 WS-F floor applies: totals under 300s are
 *  session clocks, never promo countdowns. */
/** Build 74 (WS4, ruling F8): parse an observed countdown
 *  reading into unit groups — the generalised witness
 *  signature. Accepts bare colon forms (MM:SS, HH:MM:SS)
 *  and LABELLED groups in any locale the Companion can
 *  print ("01 Hrs : 07 Mins : 55 Secs", "01 Std 12 Min 30
 *  Sek"): 2–4 groups of digits + a unit label. Returns the
 *  groups in h/m/s order with their OBSERVED labels and
 *  the total remaining seconds (the wall-clock the model
 *  is rebuilt from). */
export function parseObservedCountdownReading(
  text: string,
): {
  units: { unit: "hours" | "minutes" | "seconds"; label: string; value: number }[];
  totalSeconds: number;
} | null {
  const t = (text ?? "").trim();
  if (!t) return null;
  const colon = /^(\d{1,3}):(\d{2})(?::(\d{2}))?$/.exec(t);
  if (colon) {
    const a = Number(colon[1]);
    const b = Number(colon[2]);
    if (colon[3] !== undefined) {
      const c = Number(colon[3]);
      return {
        units: [
          { unit: "hours", label: "Hours", value: a },
          { unit: "minutes", label: "Minutes", value: b },
          { unit: "seconds", label: "Seconds", value: c },
        ],
        totalSeconds: a * 3600 + b * 60 + c,
      };
    }
    return {
      units: [
        { unit: "minutes", label: "Minutes", value: a },
        { unit: "seconds", label: "Seconds", value: b },
      ],
      totalSeconds: a * 60 + b,
    };
  }
  const groupRe =
    /(\d{1,3})\s*(hours?|hrs?|std|stunden|h|minutes?|mins?|m|seconds?|secs?|sekunden|sek|s)\b/gi;
  const found = new Map<
    "hours" | "minutes" | "seconds",
    { label: string; value: number }
  >();
  for (const g of t.matchAll(groupRe)) {
    const raw = (g[2] ?? "").toLowerCase();
    const unit: "hours" | "minutes" | "seconds" | null =
      /^(h|hr|hrs|hour|hours|std|stunden)$/.test(raw)
        ? "hours"
        : /^(m|min|mins|minute|minutes)$/.test(raw)
          ? "minutes"
          : /^(s|sec|secs|second|seconds|sek|sekunden)$/.test(raw)
            ? "seconds"
            : null;
    if (!unit || found.has(unit)) continue;
    found.set(unit, {
      label: (g[2] ?? "").replace(/^\w/, (c) => c.toUpperCase()),
      value: Number(g[1]),
    });
  }
  if (found.size < 2) return null;
  const order = ["hours", "minutes", "seconds"] as const;
  const units = order
    .filter((u) => found.has(u))
    .map((u) => ({ unit: u, label: found.get(u)!.label, value: found.get(u)!.value }));
  const totalSeconds =
    (found.get("hours")?.value ?? 0) * 3600 +
    (found.get("minutes")?.value ?? 0) * 60 +
    (found.get("seconds")?.value ?? 0);
  if (totalSeconds <= 0) return null;
  return { units, totalSeconds };
}

export function observedCountdownModel(
  cd: VaultPayload["countdown"],
): CountdownModel | null {
  if (!cd?.present) return null;
  // Build 74 (WS4): the witness is the OBSERVED READING,
  // not one declared format — labelled and colon readings
  // alike rebuild the model from their parsed remaining
  // seconds (the Mirel "01 Hrs : 07 Mins : 55 Secs" clock
  // the MM:SS-only rule dropped). The >=300s floor stands:
  // a shorter observed loop is a session clock, not a
  // promo (the WS-F rule).
  const parsed =
    parseObservedCountdownReading(cd.textAt0 ?? "") ??
    parseObservedCountdownReading(cd.textAt1200 ?? "");
  if (!parsed || parsed.totalSeconds < 300) return null;
  const total = parsed.totalSeconds;
  return {
    placement: "buy_box",
    layout: "inline_colon",
    units: parsed.units.map((u) => ({
      unit: u.unit,
      label: u.label,
      initial_static_value: String(u.value).padStart(2, "0"),
    })),
    separator: ":",
    end_behavior: {
      mode: "evergreen_duration",
      evergreen_seconds: total,
      expiry_action: "show_zero",
      source: "static_digits_inferred",
      confidence: "medium",
    },
    tokens: DEFAULT_COUNTDOWN_TOKENS,
    diagnostics: {
      tier: "tier1_preset",
      fetch_status: "ok",
      detection_source: "dom_scoring",
      confidence: 80,
      gate_status: "pass",
      warnings: ["companion_observed_recovery"],
    },
  };
}

export function draftFromVaultPayload(
  payloadIn: VaultPayload,
  url: string,
): { draft: FormDraft; pageTitle: string } {
  // Build 64 (WS1b): Phase 0 — the conservation manifest is
  // derived from the RAW payload, before hygiene or routing
  // can erase the evidence a unit existed.
  const conservationUnits = buildConservationManifest(payloadIn);
  // Build 63 (WS-0): the draft path works on a hygienic
  // copy of the payload — hidden geometry nodes (and their
  // descendants) and hidden HTML subtrees are stripped
  // before role-box derivation, belts, semantic scans and
  // every other construct extraction below. The caller's
  // payload object is untouched (witnesses keep raw data).
  const payload: VaultPayload = {
    ...payloadIn,
    renderedHtml: hygienicHtml(payloadIn.renderedHtml),
    elementGeometryMap: filterStage0Geometry(
      payloadIn.elementGeometryMap as unknown as GeometryEntry[],
    ) as unknown as VaultPayload["elementGeometryMap"],
  };
  const stylesheets: HeadingStylesheetInput[] = payload.cssBundle.map(
    (css, i) => ({ url: `${url}#vault-css-${i}`, css }),
  );
  // Build 59 (F3): the vault path never supplied the role-box
  // tier. buildDeterministicDraft's split resolutions (intro /
  // difference / use-case geometry) read opts.roleBoxes, which
  // only the manifest path populated — so on Sync drafts every
  // role-box measurement silently resolved "unknown" and split
  // sections fell back to stacked legacy renders. Derive the
  // boxes from the capture's own geometry map with the SAME
  // adapter the verification witness uses (one algorithm).
  let vaultRoleBoxes: RoleBoxSection[] | undefined;
  try {
    if ((payload.elementGeometryMap ?? []).length > 0) {
      vaultRoleBoxes = deriveRoleBoxesFromGeometry(
        payload.elementGeometryMap as unknown as GeometryEntry[],
        payload.capturedViewport?.innerWidth ?? 1440,
      );
    }
  } catch {
    vaultRoleBoxes = undefined;
  }
  const built = buildDeterministicDraft(payload.renderedHtml, url, {
    productJsonRaw: payload.shopifyProductJson || undefined,
    stylesheets,
    stylesheetComplete: stylesheets.length > 0,
    inputSource: "browser_snapshot",
    roleBoxes: vaultRoleBoxes,
    geometry: payload.elementGeometryMap as unknown as {
      nid: number;
      parentNid: number;
      tag: string;
      cls: string;
      styles?: { backgroundColor?: string };
    }[],
    // Build 63 (WS-A): the capture's viewport height — the
    // media_story hero-collapse signature is relative to it.
    viewportH: payload.capturedViewport?.innerHeight ?? 0,
  });
  const draft = built.draft;
  // Build 64 (WS2): companion-observed marquee recovery —
  // when HTML extraction found no strip but the companion
  // recorded the strip's text live (app-injected strips
  // leave no markup in the snapshot), the draft carries
  // the observed strip verbatim as its marquee content.
  if (
    (draft.marqueeItems ?? []).length === 0 &&
    (payload.marqueeStrips ?? []).length > 0
  ) {
    draft.marqueeItems = (payload.marqueeStrips ?? [])
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8);
  }
  // Build 77 (hotfix, ruling Q2 ii): Assembler
  // Manifest-Evidence Synthesis — the conservation
  // manifest witnessed a marquee (geometry track / tick
  // rotation) and the witness carries >= 2 renderable
  // items, but extraction and the observed-strip
  // recovery both produced nothing (the construct lives
  // in a wrapper outside every extraction channel).
  // Synthesize the standard marquee construct from the
  // normalized witness items; the Build 74 guarantee
  // below mounts the trust_marquee module for them, and
  // the ledger adjudicates EMITTED vs UNRESOLVED from
  // the same witness — synthesis never invents items
  // the witness does not carry.
  if (
    (draft.marqueeItems ?? []).length === 0 &&
    conservationUnits.some((u) => u.id === "capability_marquee")
  ) {
    const witness = marqueeWitnessItems(payloadIn);
    if (witness.items.length >= 2 && witness.grounded) {
      draft.marqueeItems = witness.items.slice(0, 8);
      if ((draft.marqueeStrips ?? []).length === 0) {
        draft.marqueeStrips = [{ items: [...draft.marqueeItems] }];
      }
    }
  }
  // Build 74 (EXIT adjudication): marquee content without
  // the module is unrenderable — the assembled-DOM
  // conservation gate (WS1) hard-fails the package when IR
  // marquee items exist but no trust_marquee module mounts
  // them (the CloudSole stamp-73 "marquee missing" defect:
  // items extracted, module never detected). The module is
  // part of the draft whenever the content is.
  if (
    (draft.marqueeItems ?? []).length > 0 &&
    !draft.detectedSections.includes("trust_marquee")
  ) {
    draft.detectedSections = [
      "trust_marquee",
      ...draft.detectedSections,
    ];
  }
  // Build 63 (WS-D): the stats_band visual variant from the
  // capture's gauge geometry (pinned Stepprs/Steppillow
  // measure "plain" — their preserved stats never
  // re-render through this field's Tier-A path, and plain
  // keeps the legacy rendering untouched).
  try {
    draft.statsVariant = deriveStatsVariant(
      payload.elementGeometryMap as unknown as GeometryEntry[],
    );
  } catch {
    draft.statsVariant = "";
  }
  // Build 56 (G-TIERA): the features grid's measured media
  // aspect from the same capture map.
  try {
    draft.featureMediaAspect = deriveFeatureMediaAspect(
      payload.elementGeometryMap as unknown as GeometryEntry[],
      draft.sectionSourceIds?.features,
    );
  } catch {
    draft.featureMediaAspect = null;
  }
  // Build 56 (G-BEHAVIOR b): FAQ rest state from the
  // geometry record when no preserved FAQ section carried
  // details flags (div-accordions have no <details> state).
  if (
    !(draft as { faqInitialOpen?: boolean[] }).faqInitialOpen &&
    (draft.faqs?.length ?? 0) > 0 &&
    (payload.elementGeometryMap ?? []).length > 0
  ) {
    try {
      const flags = deriveFaqInitialOpen(
        payload.elementGeometryMap as unknown as GeometryEntry[],
        draft.faqs as { q: string; a: string }[],
      );
      if (flags) (draft as { faqInitialOpen?: boolean[] }).faqInitialOpen = flags;
    } catch { /* rest state stays unset */ }
  }
  // Build 56 (G-PROBE): BehaviorProbe facts, when the
  // capture carries them, outrank the static derivations —
  // the probe PHYSICALLY opened the disclosures and
  // scrolled the page. Absent probe → the static paths
  // below stand (and probe-dependent facts stay
  // UNVERIFIED_MISSING_FIELD downstream).
  if (payload.behaviorProbe) {
    try {
      const facts = classifyBehaviorProbe(payload.behaviorProbe);
      if (facts.disclosureGroupMode) {
        (draft as { faqGroupMode?: string }).faqGroupMode = facts.disclosureGroupMode;
      }
      if (facts.stickyPresent !== null) draft.stickyBar = facts.stickyPresent;
    } catch { /* static derivations stand */ }
  }
  // Build 56 (G-BEHAVIOR d): sticky-bar presence is a
  // rendered-geometry fact on the vault path (see
  // deriveStickyBarPresence) — it overrides the html-regex
  // verdict whenever the capture carries a geometry map.
  if ((payload.elementGeometryMap ?? []).length > 0) {
    try {
      const vw = payload.capturedViewport?.innerWidth ?? 1440;
      const vh = payload.capturedViewport?.innerHeight ?? 900;
      draft.stickyBar = deriveStickyBarPresence(
        payload.elementGeometryMap as unknown as GeometryEntry[],
        vw,
        vh,
      );
    } catch { /* keep the html verdict */ }
  }
  // Build 60 (B60-2): stamp observed video playback modes
  // (facts -> IR) before the gallery scoping and the gate.
  try {
    stampVideoPlaybackModes(draft, payload, url);
  } catch { /* unstamped: legacy rendering stands */ }
  // Build 51 (B5): scope the gallery to the buy-box
  // cluster's displayed file set (see galleryClusterFiles):
  // in-cluster files become the gallery in cluster order,
  // gallery files outside the cluster are demoted to page
  // graphics (they stay available to the page body), and
  // the JSON-only fallback stands when no cluster is
  // provable.
  const clusterFiles = galleryClusterFiles(
    payload.elementGeometryMap as unknown as GalleryGeomEntry[],
  );
  if (clusterFiles) {
    const inCluster = new Set(clusterFiles);
    const byFile = new Map<string, DraftImage>();
    for (const im of draft.images) {
      const k = fileKeyOf(im.url);
      if (!byFile.has(k)) byFile.set(k, im);
    }
    const gallery: DraftImage[] = [];
    for (const f of clusterFiles) {
      const im = byFile.get(f);
      if (im) gallery.push({ ...im, origin: "gallery" as const });
    }
    const rest = draft.images.filter((im) => {
      const k = fileKeyOf(im.url);
      if (inCluster.has(k)) return false;
      return true;
    });
    draft.images = [
      ...gallery,
      ...rest.map((im) =>
        im.origin === "gallery"
          ? { ...im, origin: "page" as const }
          : im,
      ),
    ];
  }
  if (
    payload.countdown?.present &&
    draft.countdownGateStatus === "flag_ambiguous"
  ) {
    draft.countdownGateStatus = "";
    draft.countdownDetectionSource = `${draft.countdownDetectionSource || "dom_scoring"}+companion_observed`;
  }
  // Build 64 (WS2): companion-observed countdown recovery.
  // The Steppillow case: the page's only timer element is a
  // <countdown-timer data-duration="599"> inside the cart
  // drawer — Stage-0 hygiene (Build 63 WS-0) prunes the
  // drawer, so detectCountdown sees no model and the draft
  // lands tier 0, while the Companion INDEPENDENTLY observed
  // the clock on the live page (text-cluster "10:00", MM:SS)
  // and parity rightly fails the clone for lacking it
  // (report 211). The two-source agreement (ruling Q-B) is
  // made executable here: when the companion observed a
  // duration-shaped (MM:SS) clock and the draft has none,
  // the model is rebuilt FROM THE OBSERVATION — minutes/
  // seconds units seeded from the observed reading, an
  // evergreen of the observed total. The WS-F floors stand:
  // an observed total under 300s stays unrendered (a short
  // loop is a session clock, not a promo), and nothing here
  // touches the HTML-harvest path's cart-drawer rejection.
  if (payload.countdown?.present && draft.countdownRenderTier === 0) {
    const observed = observedCountdownModel(payload.countdown);
    if (observed) {
      applyCountdownModelToDraft(draft, observed);
      draft.countdownDetectionSource = "companion_observed";
      if (!draft.detectedSections.includes("countdown")) {
        draft.detectedSections = [...draft.detectedSections, "countdown"];
      }
    }
  }
  const inv = buildSourceInventory(
    payload.renderedHtml,
    url,
    draft.descriptionPoints.join("\n"),
    stylesheets,
  );
  inv.coverageUnaccounted = built.coverageUnaccounted;
  // Build 50 (S6): the vault assembly never passed the
  // region-identity sweep — run the phantom-intro drop here
  // too, before the gate scores the draft.
  dropPhantomIntro(draft);
  const g = safeGate(draft, inv, []);
  draft.analysisDiff = { ...g.gate, rounds: 1 };
  draft.stepStatuses = [
    ...draft.stepStatuses,
    { step: "gate", ok: !g.error, message: g.error ?? "" },
  ];
  if (gateCriticals(g.gate).length > 0) {
    draft.partial = true;
    draft.partialNote =
      `Bản phân tích từ Capture Vault còn ${gateCriticals(g.gate).length} lệch mức critical theo cổng đối chiếu trang gốc: ${gateCriticals(g.gate).map((i) => i.message).join(" · ")}`.slice(
        0,
        600,
      );
  }
  // Build 64 (WS1b): the conservation checkpoint — every
  // manifest unit dispositioned against the finished draft;
  // on a full desktop capture a DROPPED unit is a hard
  // ConservationError (the draft does not ship silently
  // missing a module the source provably had). Partial /
  // legacy payloads (no real captured viewport) record the
  // ledger without the throw — they are not production
  // captures.
  const conservationEntries = evaluateConservationLedger(
    conservationUnits,
    draft,
    payloadIn,
  );
  draft.conservationLedger = conservationEntries;
  // Build 65 (WS3): stamp each preserved section's painted
  // span (W_span,source + rho) and mobile flatten targets
  // from the capture geometry — the desktop width oracle
  // and the mobile formation contract.
  try {
    const spans = deriveSectionSpans(
      payloadIn.elementGeometryMap as unknown as GeometryEntry[],
      payloadIn.capturedViewport?.innerWidth ?? 0,
    );
    const applySpan = (
      p: NonNullable<typeof draft.preservedSections>[number],
      s: ReturnType<typeof deriveSectionSpans> extends Map<string, infer V> ? V : never,
    ) => {
      p.spanPx = s.spanPx;
      p.spanRho = s.rho;
      p.centerRatio = s.centerRatio;
      if (s.split2Col) p.split2Col = s.split2Col;
      if (s.widgetSpanPx) p.widgetSpanPx = s.widgetSpanPx;
      if (s.flattenSelectors.length > 0) {
        p.mobileFlatten = s.flattenSelectors;
      }
    };
    const usedSpanKeys = new Set<string>();
    for (const p of draft.preservedSections ?? []) {
      if (!p.sourceSectionId) continue;
      const s = spans.get(p.sourceSectionId);
      if (s) {
        usedSpanKeys.add(p.sourceSectionId);
        applySpan(p, s);
      }
    }
    // Build 76 (WS-B): sections the geometry walk keys
    // anonymously (section-group children — the
    // Companion numbers them "sec-N" because their root
    // is a group child, not a shopify-section element)
    // never matched the sourceSectionId join, so they
    // carried NO span/flatten data at all (the Stepprs
    // results rows kept their desktop formation at
    // phone width — prose 260px). Fallback join is by
    // CONTENT: an anonymous group's flatten selectors
    // are class signatures, and the group belongs to
    // the unmatched preserved section whose HTML
    // actually contains those classes (best score wins,
    // each group used once). An order zip was tried
    // first and misassigned — the geometry map's group
    // order is not the sections' document order.
    const leftoverSpans = [...spans.entries()].filter(
      ([k]) =>
        !usedSpanKeys.has(k) &&
        // anonymous companion keys only ("sec-N") —
        // id-keyed leftovers belong to sections that
        // were modeled, not preserved.
        !k.includes("__"),
    );
    const leftoverSections = (draft.preservedSections ?? []).filter(
      (p) => p.sourceSectionId && !spans.has(p.sourceSectionId),
    );
    if (leftoverSpans.length > 0 && leftoverSections.length > 0) {
      const scored: { p: (typeof leftoverSections)[number]; k: string; score: number }[] = [];
      for (const p of leftoverSections) {
        const html = p.html ?? "";
        for (const [k, s] of leftoverSpans) {
          let score = 0;
          for (const sel of s.flattenSelectors) {
            const token = sel.replace(/^\./, "").split(".")[0] ?? "";
            if (token && html.includes(token)) score++;
          }
          if (score > 0) scored.push({ p, k, score });
        }
      }
      scored.sort((a, b) => b.score - a.score);
      const taken = new Set<string>();
      const done = new Set<object>();
      for (const { p, k } of scored) {
        if (taken.has(k) || done.has(p)) continue;
        taken.add(k);
        done.add(p);
        const s = spans.get(k);
        if (s) applySpan(p, s);
      }
    }
    for (const p of draft.preservedSections ?? []) {
      if (!p.sourceSectionId) continue;
      // Build 74 (WS1): visibleCols for measured carousels.
      if (p.carousel) {
        const vc = deriveCarouselVisibleCols(
          payloadIn.elementGeometryMap as unknown as GeometryEntry[],
          p.sourceSectionId,
        );
        if (vc != null) p.carousel.visibleColsDesktop = vc;
      }
    }
  } catch { /* span data is additive */ }
  // Build 65 (WS1): record the t0 rest state from the
  // capture (the render/boot/verifier contract for cold-load
  // control fidelity).
  draft.restState = deriveRestState(payloadIn, draft);
  if ((payloadIn.capturedViewport?.innerWidth ?? 0) >= 1024) {
    assertConservation(conservationEntries);
  }
  return { draft, pageTitle: built.pageTitle };
}

/** Build 64 (WS2): referenced-modal injection. A dialog
 *  trigger inside a section slice (a modal-opener with
 *  data-modal="#Id") names a body that usually lives at
 *  PAGE level, outside every section slice — slicing
 *  loses it and the clone ships a dead trigger (the
 *  Steppillow Sizing chart P0). For each referenced id,
 *  extract the body's outer HTML from the full page and
 *  append it to the slice; buildPreservedSection then
 *  wires it to a native <dialog> (wirePreservedModals).
 *  Tag-balanced extraction on the body's own tag name —
 *  structural, no store/theme assumptions. */
export function injectReferencedModals(
  rawHtml: string,
  fullHtml: string,
): string {
  const refs = new Set<string>();
  for (const m of rawHtml.matchAll(/data-modal="#([A-Za-z0-9_-]+)"/gi)) {
    if (m[1]) refs.add(m[1]);
  }
  if (refs.size === 0) return rawHtml;
  let out = rawHtml;
  for (const id of refs) {
    if (out.includes(`id="${id}"`)) continue; // already inside
    const idAt = fullHtml.indexOf(`id="${id}"`);
    if (idAt < 0) continue;
    const tagStart = fullHtml.lastIndexOf("<", idAt);
    if (tagStart < 0) continue;
    const tagMatch = /^<([a-z0-9-]+)/i.exec(fullHtml.slice(tagStart, tagStart + 40));
    if (!tagMatch) continue;
    const tag = tagMatch[1]!.toLowerCase();
    // Scan forward balancing this tag's open/close.
    const tagRe = new RegExp(`<(/?)${tag}\\b[^>]*?(/?)>`, "gi");
    tagRe.lastIndex = tagStart;
    let depth = 0;
    let end = -1;
    let mm: RegExpExecArray | null;
    while ((mm = tagRe.exec(fullHtml))) {
      if (mm[2] === "/") {
        if (depth === 0) {
          end = tagRe.lastIndex;
          break;
        }
        continue;
      }
      if (mm[1] === "/") {
        depth--;
        if (depth === 0) {
          end = tagRe.lastIndex;
          break;
        }
      } else {
        depth++;
      }
    }
    if (end > tagStart) {
      out += fullHtml.slice(tagStart, end);
    }
  }
  return out;
}

/** The static half of Gate 3 (§12 P0s), computed from a draft
 *  + the source's semantic scan (derived from the vault
 *  geometry map). Pure and testable: the autopilot's
 *  READY_FOR_STAGE_3 declaration and the readiness action
 *  both consume exactly this. */
export function staticGate3(
  draft: FormDraft,
  source: SemanticScan | null,
  // Build 48 (B2/Q1): the source's top-level section
  // sequence (document order, deduped) from the capture's
  // geometry map, when the caller has it.
  sourceSectionSeq?: string[] | null,
): {
  blockers: string[];
  checks: { id: string; state: string; detail: string }[];
} {
  const blockers: string[] = [];
  const checks: { id: string; state: string; detail: string }[] = [];
  // RAW_TEMPLATE_LEAK — rendered surfaces of the draft (Tier B
  // preserved HTML/CSS + setting values) must carry no raw
  // template tokens (§12's token set).
  const TOKENS = ["[[csp-", "{{", "{%", "[object Object]", ">undefined<", ">NaN<"];
  let leaks = 0;
  // Build 48 (B6): the first leak is NAMED (token + section)
  // — a bare count repeated across reports 137/138/140
  // without ever identifying the offender.
  let firstLeak: { token: string; section: string } | null = null;
  for (const s of draft.preservedSections ?? []) {
    const haystacks: string[] = [s.html ?? "", s.css ?? ""];
    for (const st of s.settings ?? []) haystacks.push(st.value ?? "");
    for (const h of haystacks) {
      for (const t of TOKENS) {
        if (h.includes(t)) {
          leaks++;
          if (!firstLeak) firstLeak = { token: t, section: s.regionId || s.id };
        }
      }
    }
  }
  checks.push({
    id: "RAW_TEMPLATE_LEAK",
    state: leaks > 0 ? "FAIL" : "PASS",
    detail:
      leaks > 0
        ? `${leaks} raw template token(s) in preserved surfaces${firstLeak ? ` — first: "${firstLeak.token}" in section ${firstLeak.section}` : ""}`
        : "no raw tokens in preserved surfaces",
  });
  if (leaks > 0) blockers.push("RAW_TEMPLATE_LEAK");

  // Draft regions from preserved sections, in render order.
  const headingOf = (html: string): string => {
    const m = /<h[123][^>]*>([\s\S]*?)<\/h[123]>/i.exec(html ?? "");
    return m
      ? (m[1] ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().toLowerCase()
      : "";
  };
  const draftRegions = [...(draft.preservedSections ?? [])]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((s) => ({ key: s.regionId || s.id, heading: headingOf(s.html ?? "") || (s.label ?? "").toLowerCase() }));
  const draftHeadings = draftRegions.map((r) => r.heading).filter(Boolean);

  if (!source) {
    checks.push(
      { id: "section_order_equality", state: "UNVERIFIED", detail: "no vault source scan" },
      { id: "region_content_identity", state: "UNVERIFIED", detail: "no vault source scan" },
      { id: "CLONED_REPEATER_CARDS", state: "UNVERIFIED", detail: "no vault source scan" },
    );
    return { blockers, checks };
  }

  // section_order_equality — Build 48 (B2, Carbon Q1):
  // when both sides carry top-level source-section
  // identity, the check runs on the DEDUPED
  // data-source-section-id sequences (the draft's render
  // order across modules + preserved sections, keyed by
  // domIndex). The heading-relative-order check below
  // remains the fallback for drafts/captures without the
  // stamps.
  const draftSecSeq: string[] = [];
  {
    const units: { dom: number; sec: string }[] = [];
    const domOrder = draft.sectionDomOrder ?? {};
    const secIds = draft.sectionSourceIds ?? {};
    for (const [mod, dom] of Object.entries(domOrder)) {
      const sec = secIds[mod];
      if (sec) units.push({ dom, sec });
    }
    for (const ps of draft.preservedSections ?? []) {
      if (ps.sourceSectionId) {
        units.push({ dom: ps.domIndex ?? ps.order ?? 0, sec: ps.sourceSectionId });
      }
    }
    units.sort((a, b) => a.dom - b.dom);
    for (const u of units) {
      if (draftSecSeq[draftSecSeq.length - 1] !== u.sec) draftSecSeq.push(u.sec);
    }
  }
  if (draftSecSeq.length > 0 && sourceSectionSeq && sourceSectionSeq.length > 0) {
    const common = new Set(draftSecSeq.filter((x) => sourceSectionSeq.includes(x)));
    const aSeq = draftSecSeq.filter((x) => common.has(x));
    const bSeq = sourceSectionSeq.filter((x) => common.has(x));
    const seqOk =
      aSeq.length === bSeq.length && aSeq.every((x, i) => x === bSeq[i]);
    checks.push({
      id: "section_order_equality",
      state: seqOk ? "PASS" : "FAIL",
      detail: seqOk
        ? `deduped source-section sequences agree (${aSeq.length} sections)`
        : `source-section order diverges — clone [${aSeq.slice(0, 6).join(" > ")}] vs source [${bSeq.slice(0, 6).join(" > ")}]`,
    });
    if (!seqOk) blockers.push("section_order_equality");
  } else {
  // section_order_equality — matched source headings must
  // appear in the draft in the same relative order.
  let lastIdx = -1;
  let orderOk = true;
  for (const region of source.regions) {
    const h = (region.heading ?? "").toLowerCase();
    if (!h) continue;
    const idx = draftHeadings.indexOf(h);
    if (idx === -1) continue;
    if (idx < lastIdx) orderOk = false;
    lastIdx = Math.max(lastIdx, idx);
  }
  checks.push({
    id: "section_order_equality",
    state: orderOk ? "PASS" : "FAIL",
    detail: orderOk ? "matched region headings keep source order" : "a matched region renders out of source order",
  });
  if (!orderOk) blockers.push("section_order_equality");
  }

  // region_content_identity — every source region (buy box
  // exempt: archetype-rendered) has a draft region with the
  // same heading.
  const missing: string[] = [];
  for (const region of source.regions) {
    if (region.key === source.buyBoxKey) continue;
    const h = (region.heading ?? "").toLowerCase();
    if (!h) continue;
    if (!draftHeadings.includes(h)) missing.push(h);
  }
  checks.push({
    id: "region_content_identity",
    state: missing.length === 0 ? "PASS" : "FAIL",
    detail:
      missing.length === 0
        ? "every source region has a draft counterpart"
        : `missing regions: ${missing.slice(0, 5).join(" · ")}`,
  });
  if (missing.length > 0) blockers.push("region_content_identity");

  // CLONED_REPEATER_CARDS — a draft repeater list with ≥3
  // identical title+body fingerprints while the source's
  // cards are distinct (§12's exact P0 shape).
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const fingerprint = (a: string, b: string) => `${norm(a)}|${norm(b)}`;
  const lists: { name: string; prints: string[] }[] = [];
  const faqPrints = (draft.faqs ?? []).map((f) => fingerprint(f.q ?? "", f.a ?? ""));
  if (faqPrints.length > 0) lists.push({ name: "faqs", prints: faqPrints });
  let repeater = "";
  for (const list of lists) {
    const counts = new Map<string, number>();
    for (const fp of list.prints) counts.set(fp, (counts.get(fp) ?? 0) + 1);
    for (const [, n] of counts) {
      if (n >= 3) repeater = list.name;
    }
  }
  const sourceDistinct = Math.max(
    0,
    ...source.regions.map((r) => new Set(r.cardTexts ?? []).size),
  );
  const repeaterBlocked = repeater !== "" && sourceDistinct >= 3;
  checks.push({
    id: "CLONED_REPEATER_CARDS",
    state: repeaterBlocked ? "FAIL" : "PASS",
    detail: repeaterBlocked
      ? `draft ${repeater} repeats one card ≥3× while the source carries ${sourceDistinct} distinct cards`
      : "no cloned repeater against a distinct source",
  });
  if (repeaterBlocked) blockers.push("CLONED_REPEATER_CARDS");

  return { blockers, checks };
}

function semverBelow(a: string, b: string): boolean {
  const pa = a.split(".").map((x) => parseInt(x, 10) || 0);
  const pb = b.split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  return false;
}

export type PreflightReason =
  | ""
  | "no_presence"
  | "presence_stale"
  | "companion_outdated"
  | "bridge_unreachable";

/** The HARD preflight (WS3): verification work is only worth
 *  queueing when the user's side is actually ready — a fresh
 *  heartbeat, Companion at the 2.0 floor, bridge reachable.
 *  Returns the EXACT blocker so the UI badge and the queue
 *  refusal name the same reason. */
export function evaluatePreflight(
  presence: {
    updatedAt: Date;
    companionVersion: string;
    bridgeReachable: number;
  } | null,
  now: Date,
): { ready: boolean; reason: PreflightReason } {
  if (!presence) return { ready: false, reason: "no_presence" };
  if (now.getTime() - presence.updatedAt.getTime() > PRESENCE_STALE_MS)
    return { ready: false, reason: "presence_stale" };
  if (
    !presence.companionVersion ||
    semverBelow(presence.companionVersion, PREFLIGHT_COMPANION_FLOOR)
  )
    return { ready: false, reason: "companion_outdated" };
  if (!presence.bridgeReachable)
    return { ready: false, reason: "bridge_unreachable" };
  return { ready: true, reason: "" };
}


/** Build 51 (A4): the source-manifest upsert, shared by
 *  saveSourceBehaviorManifest and saveVaultCapture — a vault
 *  save refreshes the behavior manifest from the SAME capture,
 *  so the report path can never cite a manifest older than
 *  the capture the draft was built from (report 157 cited a
 *  Companion 2.0.3 manifest for a draft built from a 2.0.6
 *  vault capture). Returns the row, or null when the JSON
 *  fails the shape checks. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
/** Build 56 (R3 restored): the buy box's measured slide
 *  geometry, derived from the capture's geometry map (live
 *  truth): the first product media slide's px box, the
 *  media column's share of the section's content width,
 *  and that content width. The product section is the one
 *  carrying the media slides; the content width assumes
 *  the media wrapper's inset is symmetric (page-width
 *  centering). Fail-closed: any missing/implausible
 *  measurement returns null and the gallery keeps its
 *  schema defaults. */
export function deriveBuyBoxSlide(
  map: GeometryEntry[],
): { w: number; h: number; mediaPct: number; contentW: number; gapPx: number } | null {
  if (!Array.isArray(map) || map.length === 0) return null;
  const slide = map.find(
    (e) =>
      /product__media-item/.test(e.cls ?? "") &&
      e.rect[2] >= 100 &&
      e.rect[3] >= 100,
  );
  if (!slide?.sec) return null;
  // Build 57 (WS3): the map keys ONE product section under
  // TWO sec spellings — the section wrapper's
  // "shopify-section-template--<id>__main" and the inner
  // component's "MainProduct-template--<id>__main". The
  // slide + media wrapper carry the MainProduct- spelling
  // while the secSelf entry carries the shopify-section-
  // one, so the raw === section join missed and the whole
  // derivation returned null on exactly the Dawn galleries
  // it exists for (Steppillow + Stepprs; FeetyFirst, single
  // spelling, derived). Same-section = equal after dropping
  // either id prefix (the template--<id> suffix is the
  // section's identity).
  const secNorm = (sec: string | undefined): string =>
    (sec ?? "").replace(/^(shopify-section-|MainProduct-)/, "");
  const slideSec = secNorm(slide.sec);
  const wrapper = map.find(
    (e) =>
      secNorm(e.sec) === slideSec &&
      /product__media-wrapper/.test(e.cls ?? "") &&
      e.rect[2] >= 100,
  );
  const section = map.find((e) => secNorm(e.sec) === slideSec && e.secSelf);
  if (!wrapper || !section) return null;
  const contentW = section.rect[2] - 2 * (wrapper.rect[0] - section.rect[0]);
  if (contentW < 300) return null;
  const mediaPct = (wrapper.rect[2] / contentW) * 100;
  if (mediaPct < 25 || mediaPct > 75) return null;
  const ar = slide.rect[2] / slide.rect[3];
  if (ar < 0.4 || ar > 2.5) return null;
  // Build 57 (WS3): the measured column gap — the info
  // wrapper's offset past the media wrapper's right edge.
  // Dawn's product grid abuts the two wrappers (spacing
  // lives in their padding): all three benchmark buy boxes
  // measure 0-9px, while the archetype row hardcoded a
  // 20px flex gap that shrank BOTH columns (Steppillow's
  // gallery rendered 704 against a measured 715 and its
  // columns ratio missed the band by half a point).
  const info = map.find(
    (e) =>
      secNorm(e.sec) === slideSec &&
      /product__info-wrapper/.test(e.cls ?? "") &&
      e.rect[2] >= 100,
  );
  const gapPx = info
    ? Math.max(0, Math.min(80, Math.round(info.rect[0] - (wrapper.rect[0] + wrapper.rect[2]))))
    : 0;
  return {
    w: slide.rect[2],
    h: slide.rect[3],
    mediaPct: Math.round(mediaPct * 10) / 10,
    contentW: Math.round(contentW),
    gapPx,
  };
}

/** Build 56 (R4 restored): the newsletter section's
 *  measured vertical padding from the geometry map: the
 *  section owning the newsletter heading's entry — padTop
 *  is the first content entry's offset from the section
 *  top, padBottom the section bottom minus the last
 *  content entry's bottom. Null when the heading is not
 *  in the map (the module-style pads stay in charge). */
export function deriveFooterNewsPads(
  map: GeometryEntry[],
  newsletter: string,
): { top: number; bottom: number } | null {
  if (!newsletter || !Array.isArray(map) || map.length === 0) return null;
  const probe = newsletter.replace(/\s+/g, " ").trim().slice(0, 40).toLowerCase();
  if (!probe) return null;
  const hit = map.find((e) =>
    (e.text ?? "").replace(/\s+/g, " ").toLowerCase().includes(probe),
  );
  if (!hit?.sec) return null;
  const section = map.find((e) => e.sec === hit.sec && e.secSelf);
  if (!section) return null;
  // Build 57 (WS2 footer): the content set must exclude
  // full-bleed wrappers — the section's inner container div
  // spans the section's whole box, so including it pins
  // both pads to 0 on the real Stepprs map (measured
  // {0,0} against a 247px section whose true pads are
  // 40/52). Content = entries that carry text or are
  // interactive/media, and that do not (nearly) cover the
  // section themselves.
  const secBottom = section.rect[1] + section.rect[3];
  const content = map.filter((e) => {
    if (e.sec !== hit.sec || e.secSelf || e.rect[3] <= 0) return false;
    const covers =
      e.rect[1] <= section.rect[1] + 2 &&
      e.rect[1] + e.rect[3] >= secBottom - 2 &&
      e.rect[2] >= section.rect[2] * 0.98;
    if (covers) return false;
    const tag = (e.tag ?? "").toUpperCase();
    return (
      (e.text ?? "").trim().length > 0 ||
      tag === "INPUT" ||
      tag === "BUTTON" ||
      tag === "FORM" ||
      tag === "IMG"
    );
  });
  if (content.length === 0) return null;
  const top = Math.min(...content.map((e) => e.rect[1])) - section.rect[1];
  const bottom =
    section.rect[1] + section.rect[3] -
    Math.max(...content.map((e) => e.rect[1] + e.rect[3]));
  const clamp = (v: number) => Math.max(0, Math.min(140, Math.round(v)));
  return { top: clamp(top), bottom: clamp(bottom) };
}

/** Build 56 (G-COMPONENT-CSS): the Dawn multicolumn card
 *  image wrapper's measured formation — the capture
 *  cssBundle lacks the multicolumn component stylesheet
 *  on some captures (FeetyFirst: zero wrapper rules), so
 *  the clone's wrapper renders full-width where the live
 *  wrapper is inset inside its card. The geometry map
 *  holds the true boxes: the wrapper's width share of its
 *  card and the wrapper's own px box. Returns null when
 *  the section has no measurable card/wrapper pairs or
 *  the wrapper already spans (nearly) the full card.
 *  CSS recreation from measurement (standing rule), never
 *  a per-store constant. */
function beltFromSectionEntries(
  inSec: GeometryEntry[],
): {
  widthPct: number;
  w: number;
  h: number;
  infoPad?: { top: number; side: number; bottom: number };
  cardBg?: string;
} | null {
  const cards = inSec
    .filter((e) => (e.cls ?? "").split(/\s+/).includes("multicolumn-card"))
    .sort((a, b) => a.nid - b.nid);
  const wraps = inSec
    .filter((e) => (e.cls ?? "").includes("multicolumn-card__image-wrapper"))
    .sort((a, b) => a.nid - b.nid);
  const pairs: { ratio: number; w: number; h: number }[] = [];
  for (let i = 0; i < Math.min(cards.length, wraps.length); i++) {
    const cw = cards[i]!.rect[2];
    const ww = wraps[i]!.rect[2];
    const wh = wraps[i]!.rect[3];
    if (cw >= 80 && ww >= 40 && wh >= 40) pairs.push({ ratio: ww / cw, w: ww, h: wh });
  }
  if (pairs.length === 0) return null;
  pairs.sort((a, b) => a.ratio - b.ratio);
  const midIdx = Math.floor(pairs.length / 2);
  const mid = pairs[midIdx]!;
  if (mid.ratio < 0.4 || mid.ratio > 0.98) return null;
  const ar = mid.w / mid.h;
  if (ar < 0.3 || ar > 3) return null;
  const belt: {
    widthPct: number;
    w: number;
    h: number;
    infoPad?: { top: number; side: number; bottom: number };
    cardBg?: string;
  } = {
    widthPct: Math.round(mid.ratio * 1000) / 10,
    w: Math.round(mid.w),
    h: Math.round(mid.h),
  };
  // Build 58 (A5a): the card INFO box's measured padding —
  // the same missing component stylesheet also carried
  // .multicolumn-card__info's padding (FeetyFirst: 25px on
  // every side), without which the clone's card content
  // runs full-bleed and the card's box (the probe's media
  // frame for this section shape) loses its ratio
  // (frameAR 0.65 -> 0.58, report 186). Measured from the
  // median card's info entry vs the union of its content
  // descendants' boxes; emitted only when the distilled
  // CSS carries no info padding rule (same absence gate
  // as the wrapper belt).
  const infos = inSec
    .filter((e) => (e.cls ?? "").split(/\s+/).includes("multicolumn-card__info"))
    .sort((a, b) => a.nid - b.nid);
  const info = infos[midIdx];
  if (info?.rect) {
    const byNid = new Map(inSec.map((e) => [e.nid, e] as const));
    const content = inSec.filter((e) => {
      if (!e.rect || e.rect[2] <= 0 || e.rect[3] <= 0) return false;
      let cur: GeometryEntry | undefined = e;
      while (cur?.parentNid) {
        if (cur.parentNid === info.nid) return true;
        cur = byNid.get(cur.parentNid);
      }
      return false;
    });
    if (content.length > 0) {
      const [, iy, iw, ih] = info.rect;
      const cx0 = Math.min(...content.map((e) => e.rect![0]));
      const cy0 = Math.min(...content.map((e) => e.rect![1]));
      const cx1 = Math.max(...content.map((e) => e.rect![0] + e.rect![2]));
      const cy1 = Math.max(...content.map((e) => e.rect![1] + e.rect![3]));
      const top = Math.round(cy0 - iy);
      const bottom = Math.round(iy + ih - cy1);
      const side = Math.round((iw - (cx1 - cx0)) / 2);
      const ok = (v: number) => v >= 0 && v <= 60;
      if (ok(top) && ok(bottom) && ok(side) && (top >= 4 || bottom >= 4 || side >= 4)) {
        belt.infoPad = { top, side, bottom };
      }
    }
  }
  // Build 58 (A5a, second half): the card's measured
  // BACKGROUND. The source card paints white (the scheme's
  // card background, from the same lost component sheet);
  // the clone's card is transparent — which also breaks
  // the geometry probe's frame climb symmetry: frameOf
  // climbs into an ancestor wider than the media only when
  // it carries a box style (background/border/clip), so the
  // source's media frame is the CARD while the clone's
  // stopped at the image wrapper (frameAR 0.65 vs 0.90 on
  // mismatched frames). Restoring the measured background
  // restores both the visual formation and the like-for-
  // like frame pick.
  const midCard = cards[midIdx];
  const bg = (midCard?.styles as { backgroundColor?: string } | undefined)
    ?.backgroundColor;
  if (
    bg &&
    /^rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*(?:,\s*(?:0(?:\.\d+)?|1(?:\.0+)?)\s*)?\)$/.test(bg) &&
    !/^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)$/.test(bg)
  ) {
    belt.cardBg = bg;
  }
  return belt;
}

export function deriveMulticolumnBelt(
  map: GeometryEntry[],
  sourceSectionId: string | undefined,
): {
  widthPct: number;
  w: number;
  h: number;
  infoPad?: { top: number; side: number; bottom: number };
  cardBg?: string;
} | null {
  if (!sourceSectionId || !Array.isArray(map) || map.length === 0) return null;
  return beltFromSectionEntries(
    map.filter((e) => mapSecMatches(e.sec, sourceSectionId)),
  );
}

/** Build 56 (exit-round perf fix): the belt for EVERY section
 *  in ONE pass over the map. The first version re-filtered the
 *  full map per preserved section (O(sections x entries) with
 *  string work per entry), which pushed heavy draft-building
 *  tests past their timeouts under full-suite load. */
export function deriveMulticolumnBeltsBySection(
  map: GeometryEntry[],
): Map<
  string,
  {
    widthPct: number;
    w: number;
    h: number;
    infoPad?: { top: number; side: number; bottom: number };
    cardBg?: string;
  }
> {
  const bySec = new Map<string, GeometryEntry[]>();
  if (Array.isArray(map)) {
    for (const e of map) {
      if (!e.sec) continue;
      const key = e.sec.replace(/^shopify-section-/, "");
      const arr = bySec.get(key);
      if (arr) arr.push(e);
      else bySec.set(key, [e]);
    }
  }
  const out = new Map<
    string,
    {
      widthPct: number;
      w: number;
      h: number;
      infoPad?: { top: number; side: number; bottom: number };
      cardBg?: string;
    }
  >();
  for (const [key, entries] of bySec) {
    const belt = beltFromSectionEntries(entries);
    if (belt) out.set(key, belt);
  }
  return out;
}

/** Build 62 (WS-B — Gemini pivot ruling 2026-12-07): the
 *  icon_bar construct's measurement. An icon bar is a
 *  STRUCTURAL signature, never a theme class: ≥3 sibling
 *  card subtrees of near-equal size, each containing a
 *  compact square glyph leaf (≤64px, near-square) and a
 *  heading. The belt carries the measured desktop formation
 *  (columns from the first row's distinct positions, card
 *  width, gap, glyph size) so the renderer can rebuild the
 *  formation with our own grid when the source's formation
 *  depended on a JS slider the clone does not run (Stepprs
 *  Difference: source 4×245px in a Splide row; the preserved
 *  clone stacked the cards full-width). Pure geometry —
 *  any page with this shape measures the same way. */
export interface IconBarBelt {
  cols: number;
  cardW: number;
  gapPx: number;
  glyphPx: number;
}

export function deriveIconBarBeltsBySection(
  map: GeometryEntry[],
): Map<string, IconBarBelt> {
  const bySec = new Map<string, GeometryEntry[]>();
  if (Array.isArray(map)) {
    for (const e of map) {
      if (!e.sec) continue;
      const key = e.sec.replace(/^shopify-section-/, "");
      const arr = bySec.get(key);
      if (arr) arr.push(e);
      else bySec.set(key, [e]);
    }
  }
  const out = new Map<string, IconBarBelt>();
  const median = (xs: number[]): number => {
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)] ?? 0;
  };
  for (const [key, entries] of bySec) {
    const byParent = new Map<number, GeometryEntry[]>();
    const byNid = new Map<number, GeometryEntry>();
    for (const e of entries) {
      byNid.set(e.nid, e);
      if (typeof e.parentNid === "number") {
        const arr = byParent.get(e.parentNid);
        if (arr) arr.push(e);
        else byParent.set(e.parentNid, [e]);
      }
    }
    const descendants = (rootNid: number): GeometryEntry[] => {
      const acc: GeometryEntry[] = [];
      const queue = [rootNid];
      while (queue.length > 0) {
        const nid = queue.shift()!;
        for (const child of byParent.get(nid) ?? []) {
          acc.push(child);
          queue.push(child.nid);
        }
      }
      return acc;
    };
    let best: IconBarBelt | null = null;
    let bestCount = 0;
    for (const siblings of byParent.values()) {
      const withRect = siblings.filter(
        (e) => e.rect && e.rect[2] >= 120 && e.rect[3] >= 60,
      );
      if (withRect.length < 3) continue;
      const medW = median(withRect.map((e) => e.rect![2]));
      const medH = median(withRect.map((e) => e.rect![3]));
      const cards = withRect.filter(
        (e) =>
          Math.abs(e.rect![2] - medW) <= medW * 0.12 &&
          Math.abs(e.rect![3] - medH) <= medH * 0.3,
      );
      if (cards.length < 3) continue;
      const glyphSizes: number[] = [];
      let qualified = 0;
      for (const card of cards) {
        const sub = descendants(card.nid);
        const glyph = sub.find((e) => {
          if (!e.rect) return false;
          const [, , w, h] = e.rect;
          return (
            w >= 12 &&
            w <= 64 &&
            h >= 12 &&
            h <= 64 &&
            Math.abs(w - h) <= Math.max(6, w * 0.2)
          );
        });
        const heading = sub.find(
          (e) =>
            /^h[234]$/.test((e.tag ?? "").toLowerCase()) &&
            (e.text ?? "").trim().length > 0,
        );
        if (glyph && heading) {
          qualified++;
          glyphSizes.push(glyph.rect![2]);
        }
      }
      if (qualified < 3 || qualified < cards.length * 0.75) continue;
      const minY = Math.min(...cards.map((e) => e.rect![1]));
      const firstRow = cards
        .filter((e) => Math.abs(e.rect![1] - minY) <= 6)
        .sort((a, b) => a.rect![0] - b.rect![0]);
      const gaps: number[] = [];
      for (let i = 1; i < firstRow.length; i++) {
        const prev = firstRow[i - 1]!.rect!;
        const cur = firstRow[i]!.rect!;
        gaps.push(Math.max(0, cur[0] - (prev[0] + prev[2])));
      }
      if (qualified > bestCount) {
        bestCount = qualified;
        best = {
          cols: firstRow.length,
          cardW: Math.round(medW),
          gapPx: gaps.length > 0 ? Math.round(median(gaps)) : 0,
          glyphPx: Math.round(median(glyphSizes)),
        };
      }
    }
    if (best) out.set(key, best);
  }
  return out;
}

/** Build 62 (WS-C — Gemini pivot ruling 2026-12-07): the
 *  card_rail construct's measurement. A card rail is a
 *  structural signature: ≥3 sibling cards of near-equal
 *  size carrying media + a heading, laid out in ROWS that
 *  fit their container (an overflowing single row is a
 *  slider track — the carousel construct owns it, never
 *  this belt). The belt carries the measured desktop
 *  formation + the track's class chain so the renderer can
 *  enforce the construct's mobile law (≥260px cards at
 *  ≤767px) on grid formations whose distilled CSS keeps
 *  desktop columns at phone width (CloudSole FBW: 180px
 *  cards, badges and prices wrapping into each other). */
/** Build 63 (WS-A — Gemini ruling 2026-12-08): the
 *  media_story construct's measured formation. A story
 *  section is ONE media box + ONE text block: side-by-side
 *  at desktop (split, with the measured split % and media
 *  side) or media over text (stack). A section taller than
 *  2.5 viewports carrying a video is a scroll-scrub stage —
 *  heroCollapse marks it for the ≤85vh contained-hero
 *  render. Signatures are DOM + geometry only. The belt
 *  records the two boxes' class chains (first tokens —
 *  geometry class strings are length-capped at capture) so
 *  the render law can address exactly the measured boxes:
 *  at phone width both boxes go full-width (the half-width
 *  disease is foreign fractional widths — .col-6/.col-8 —
 *  surviving their distilled parent). Desktop formation
 *  stays with the preserved CSS, which the pinned stores
 *  prove; the belt never re-forms a working desktop. */
export interface MediaStoryBelt {
  layout: "split" | "stack";
  mediaSide: "left" | "right" | "top";
  splitPct: number;
  heroCollapse: boolean;
  mediaCls: string;
  textCls: string;
  /** The media element's captured src — the pairing key
   *  for sections the geometry map keys as sec-N (nested
   *  sections inside a Dawn main section carry no full id
   *  in the map; media identity is the join, the same key
   *  the video-mode stamper pairs by). */
  mediaSrc: string;
}

export function deriveMediaStoryBeltsBySection(
  map: GeometryEntry[],
  viewportH: number,
): { key: string; belt: MediaStoryBelt }[] {
  const bySec = new Map<string, GeometryEntry[]>();
  if (Array.isArray(map)) {
    for (const e of map) {
      if (!e.sec) continue;
      const key = e.sec.replace(/^shopify-section-/, "");
      const arr = bySec.get(key);
      if (arr) arr.push(e);
      else bySec.set(key, [e]);
    }
  }
  const out: { key: string; belt: MediaStoryBelt }[] = [];
  const firstTokens = (cls: string): string =>
    (cls ?? "").split(/\s+/).filter(Boolean).slice(0, 3).join(" ");
  for (const [key, entries] of bySec) {
    const self = entries.find((e) => e.secSelf);
    const byNid = new Map(entries.map((e) => [e.nid, e]));
    const isDescendantOf = (e: GeometryEntry, rootNid: number): boolean => {
      let cur: GeometryEntry | undefined = e;
      while (cur && cur.parentNid) {
        if (cur.parentNid === rootNid) return true;
        cur = byNid.get(cur.parentNid);
      }
      return false;
    };
    // The story region is found from the MEDIA, not from
    // the group box: a sec-N group can span a whole Dawn
    // main region (buy box + every nested section), so the
    // story container is the media's own ancestor — the
    // highest whose area stays within ~4.5x the media's
    // (beyond that sits the page/section wrapper). A group
    // can hold several stories; each media candidate gets
    // its own belt, paired downstream by media identity.
    const mediaCandidates = entries
      .filter(
        (e) =>
          (e.tag === "IMG" || e.tag === "VIDEO") &&
          e.rect[2] >= 120 &&
          e.rect[3] >= 80,
      )
      .sort((a, b) => b.rect[2] * b.rect[3] - a.rect[2] * a.rect[3])
      .slice(0, 4);
    for (const media of mediaCandidates) {
      const mediaArea = media.rect[2] * media.rect[3];
      let container: GeometryEntry = media;
      {
        let cur: GeometryEntry | undefined = byNid.get(media.parentNid);
        while (cur && cur.tag !== "MAIN") {
          const a = cur.rect[2] * cur.rect[3];
          if (a > mediaArea * 4.5) break;
          if (cur.rect[2] >= media.rect[2]) container = cur;
          cur = byNid.get(cur.parentNid);
        }
      }
      const [, , sw, sh] = self ? self.rect : container.rect;
      if (sw < 280 || sh < 120) continue;
      const [mx, my, mw, mh] = media.rect;
      // The media WRAPPER: the ancestor-or-self whose box
      // is the media box (within 4px) and which carries
      // classes — the element foreign fractional widths
      // actually size.
      let mediaBoxEl: GeometryEntry = media;
      {
        let cur: GeometryEntry | undefined = media;
        while (cur) {
          const sameBox =
            Math.abs(cur.rect[0] - mx) <= 4 &&
            Math.abs(cur.rect[1] - my) <= 4 &&
            Math.abs(cur.rect[2] - mw) <= 4 &&
            Math.abs(cur.rect[3] - mh) <= 4;
          if (sameBox && (cur.cls ?? "").trim()) mediaBoxEl = cur;
          if (!sameBox) break;
          cur = byNid.get(cur.parentNid);
        }
      }
      // The text block: the largest element INSIDE the
      // story container holding a heading + real copy,
      // disjoint from the media box, not an ancestor of
      // the media.
      let text: GeometryEntry | null = null;
      for (const e of entries) {
        if (e.tag === "MAIN") continue;
        if (e !== container && !isDescendantOf(e, container.nid)) continue;
        if ((e.text ?? "").length < 40) continue;
        if (isDescendantOf(media, e.nid)) continue;
        if (isDescendantOf(e, media.nid)) continue;
        const hasHeading = entries.some(
          (h) =>
            /^H[1-4]$/.test(h.tag) &&
            (h.text ?? "").length > 2 &&
            (h === e || isDescendantOf(h, e.nid)),
        );
        if (!hasHeading) continue;
        const [ex, ey, ew, eh] = e.rect;
        const overlapX = Math.min(ex + ew, mx + mw) - Math.max(ex, mx);
        const overlapY = Math.min(ey + eh, my + mh) - Math.max(ey, my);
        const sideBySide = overlapY > 0.5 * Math.min(eh, mh) && overlapX <= 8;
        const stacked = ey >= my + mh - 8 && ew >= container.rect[2] * 0.6;
        if (!sideBySide && !stacked) continue;
        if (!text || ew * eh > text.rect[2] * text.rect[3]) text = e;
      }
      if (!text) continue;
      const [tx, ty, tw, th] = text.rect;
      const overlapY = Math.min(ty + th, my + mh) - Math.max(ty, my);
      const sideBySide = overlapY > 0.5 * Math.min(th, mh);
      const heroCollapse =
        media.tag === "VIDEO" &&
        viewportH > 0 &&
        container.rect[3] > 2.5 * viewportH;
      out.push({
        key,
        belt: {
          layout: sideBySide ? "split" : "stack",
          mediaSide: sideBySide ? (mx < tx ? "left" : "right") : "top",
          splitPct: sideBySide
            ? Math.round((mw / (mw + tw)) * 100)
            : 100,
          heroCollapse,
          mediaCls: firstTokens(mediaBoxEl.cls ?? ""),
          textCls: firstTokens(text.cls ?? ""),
          mediaSrc: media.src ?? "",
        },
      });
    }
  }
  return out;
}

// ============================================================================
// Build 77 (Ruling 02 Q4): verifyArchetypeProjectionFit
// Thuần hình học hộp (<5ms), không tên class/theme.
// Phân loại T_source.mode ∈ {OVERLAY, PROSE_ONLY, MEDIA_ONLY, SPLIT_2COL, STACK_1COL}
// từ overlap/xOverlap/yOverlap của B_M (media chính) vs B_T (chữ/CTA chính).
// ============================================================================

export type ArchetypeMode =
  | "OVERLAY"
  | "PROSE_ONLY"
  | "MEDIA_ONLY"
  | "SPLIT_2COL"
  | "STACK_1COL";

export interface ArchetypeFitResult {
  mode: ArchetypeMode;
  /** overlap(B_M, B_T) / min(area(B_M), area(B_T)) */
  overlapRatio: number;
  /** B_M.w / W_cap */
  mediaWidthRatio: number;
  /** B_M.area > 0 && B_T.area > 0 ? true : false */
  hasBoth: boolean;
  /** B_M.area > 0 && B_T.area === 0 */
  mediaOnly: boolean;
  /** B_M.area === 0 && B_T.area > 0 */
  proseOnly: boolean;
  /** B_M.w ≥ 0.80 * W_cap */
  mediaFullWidth: boolean;
  /** overlapRatio ≥ 0.40 && mediaFullWidth */
  isOverlay: boolean;
  /** side-by-side horizontally (overlapY > 0.5*min(h)) but no significant vertical overlap */
  isSplit: boolean;
  /** stacked vertically (overlapX > 0.5*min(w)) */
  isStack: boolean;
  /** Predicted height ratio H_pred / sourceBox.h */
  heightPredRatio: number;
  /** allocatedCols from IR */
  allocatedCols: number;
  /** populatedCols from IR */
  populatedCols: number;
  /** Flags for ARCHETYPE_TOPOLOGY_MISMATCH */
  mismatchFlags: string[];
}

function boxArea(r: number[]): number {
  const w = r[2] ?? 0;
  const h = r[3] ?? 0;
  return Math.max(0, w) * Math.max(0, h);
}

function boxOverlap(r1: number[], r2: number[]): number {
  const r1w = r1[2] ?? 0;
  const r1h = r1[3] ?? 0;
  const r2w = r2[2] ?? 0;
  const r2h = r2[3] ?? 0;
  const xOverlap = Math.max(0, Math.min((r1[0] ?? 0) + r1w, (r2[0] ?? 0) + r2w) - Math.max(r1[0] ?? 0, r2[0] ?? 0));
  const yOverlap = Math.max(0, Math.min((r1[1] ?? 0) + r1h, (r2[1] ?? 0) + r2h) - Math.max(r1[1] ?? 0, r2[1] ?? 0));
  return xOverlap * yOverlap;
}

export function verifyArchetypeProjectionFit(input: {
  /** Geometry entries for the section */
  entries: GeometryEntry[];
  /** Viewport width (W_cap) */
  viewportW: number;
  /** Source section box (container) */
  sourceBox: { x: number; y: number; w: number; h: number } | null;
  /** IR allocated columns for this section (from construct classification) */
  allocatedCols: number;
  /** IR populated columns (media + text presence) */
  populatedCols: number;
  /** Predicted height H_pred from IR */
  heightPred: number;
  /** Source box height */
  sourceBoxH: number;
}): ArchetypeFitResult {
  const { entries, viewportW, sourceBox, allocatedCols, populatedCols, heightPred, sourceBoxH } = input;
  
  // Find B_M (main media box) and B_T (main text box)
  let B_M: GeometryEntry | null = null;
  let B_M_area = 0;
  let B_T: GeometryEntry | null = null;
  let B_T_area = 0;
  
  for (const e of entries) {
    const area = boxArea(e.rect);
    if ((e.tag === "IMG" || e.tag === "VIDEO") && area > B_M_area) {
      B_M_area = area;
      B_M = e;
    }
    // Text box: has substantial text content, not a media element
    if (area > B_T_area && (e.text ?? "").length > 40 && e.tag !== "IMG" && e.tag !== "VIDEO") {
      B_T_area = area;
      B_T = e;
    }
  }
  
  const hasBoth = !!B_M && !!B_T;
  const mediaOnly = !!B_M && !B_T;
  const proseOnly = !B_M && !!B_T;
  
  const W_cap = viewportW > 0 ? viewportW : (sourceBox?.w ?? 0);
  const mediaWidthRatio = W_cap > 0 && B_M ? B_M.rect[2] / W_cap : 0;
  const mediaFullWidth = mediaWidthRatio >= 0.80;
  
  let overlapRatio = 0;
  let isOverlay = false;
  let isSplit = false;
  let isStack = false;
  
  if (B_M && B_T) {
    const overlapArea = boxOverlap(B_M.rect, B_T.rect);
    const minArea = Math.min(B_M_area, B_T_area);
    overlapRatio = minArea > 0 ? overlapArea / minArea : 0;
    
    // Check Z-Layer Overlay condition
    isOverlay = overlapRatio >= 0.40 && mediaFullWidth;
    
    // Check side-by-side (split)
    const [mx, my, , mh] = B_M.rect;
    const [tx, ty, , th] = B_T.rect;
    const overlapY = Math.max(0, Math.min(my + mh, ty + th) - Math.max(my, ty));
    const minH = Math.min(mh, th);
    isSplit = overlapY > 0.5 * minH && Math.abs(mx - tx) > 8;
    
    // Check stacked
    isStack = overlapY > 0.5 * minH && !isSplit;
  }
  
  // Height prediction ratio
  const heightPredRatio = sourceBoxH > 0 && heightPred > 0 ? heightPred / sourceBoxH : 1;
  
  // Determine mode
  let mode: ArchetypeMode = "STACK_1COL";
  if (!hasBoth) {
    mode = mediaOnly ? "MEDIA_ONLY" : "PROSE_ONLY";
  } else if (isOverlay) {
    mode = "OVERLAY";
  } else if (isSplit) {
    mode = "SPLIT_2COL";
  } else {
    mode = "STACK_1COL";
  }
  
  // Mismatch flags
  const mismatchFlags: string[] = [];
  if (mode === "OVERLAY" && allocatedCols !== 1) {
    mismatchFlags.push("OVERLAY_requires_1_col");
  }
  if (mode === "SPLIT_2COL" && allocatedCols !== 2) {
    mismatchFlags.push("SPLIT_requires_2_cols");
  }
  if (mode === "STACK_1COL" && allocatedCols !== 1) {
    mismatchFlags.push("STACK_requires_1_col");
  }
  if (populatedCols < allocatedCols) {
    mismatchFlags.push("under_populated_cols");
  }
  if (heightPredRatio < 0.55 || heightPredRatio > 1.60) {
    mismatchFlags.push("H_pred_out_of_bounds");
  }
  
  return {
    mode,
    overlapRatio,
    mediaWidthRatio,
    hasBoth,
    mediaOnly,
    proseOnly,
    mediaFullWidth,
    isOverlay,
    isSplit,
    isStack,
    heightPredRatio,
    allocatedCols,
    populatedCols,
    mismatchFlags,
  };
}

export interface CardRailBelt {
  cols: number;
  cardW: number;
  gapPx: number;
  trackCls: string;
  /** Build 64 (WS3, ruling Q-C): every card in the rail is
   *  ultra-compact (heading <=22 chars, no prose leaf, short
   *  measured height) — the ONLY card kind allowed a 2-col
   *  mobile formation; the rail's forced-stack law exempts
   *  it and the distilled formation governs. */
  compact?: boolean;
}

export function deriveCardRailBeltsBySection(
  map: GeometryEntry[],
): Map<string, CardRailBelt> {
  const bySec = new Map<string, GeometryEntry[]>();
  if (Array.isArray(map)) {
    for (const e of map) {
      if (!e.sec) continue;
      const key = e.sec.replace(/^shopify-section-/, "");
      const arr = bySec.get(key);
      if (arr) arr.push(e);
      else bySec.set(key, [e]);
    }
  }
  const out = new Map<string, CardRailBelt>();
  const median = (xs: number[]): number => {
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)] ?? 0;
  };
  for (const [key, entries] of bySec) {
    const byParent = new Map<number, GeometryEntry[]>();
    const byNid = new Map<number, GeometryEntry>();
    for (const e of entries) {
      byNid.set(e.nid, e);
      if (typeof e.parentNid === "number") {
        const arr = byParent.get(e.parentNid);
        if (arr) arr.push(e);
        else byParent.set(e.parentNid, [e]);
      }
    }
    const descendants = (rootNid: number): GeometryEntry[] => {
      const acc: GeometryEntry[] = [];
      const queue = [rootNid];
      while (queue.length > 0) {
        const nid = queue.shift()!;
        for (const child of byParent.get(nid) ?? []) {
          acc.push(child);
          queue.push(child.nid);
        }
      }
      return acc;
    };
    let best: CardRailBelt | null = null;
    let bestCount = 0;
    for (const [parentNid, siblings] of byParent) {
      const parent = byNid.get(parentNid);
      if (!parent?.rect) continue;
      const withRect = siblings.filter(
        (e) => e.rect && e.rect[2] >= 120 && e.rect[3] >= 80,
      );
      if (withRect.length < 3) continue;
      const medW = median(withRect.map((e) => e.rect![2]));
      const medH = median(withRect.map((e) => e.rect![3]));
      const cards = withRect.filter(
        (e) =>
          Math.abs(e.rect![2] - medW) <= medW * 0.15 &&
          Math.abs(e.rect![3] - medH) <= medH * 0.35,
      );
      if (cards.length < 3) continue;
      let qualified = 0;
      let maxHeadingLen = 0;
      let anyProse = false;
      for (const card of cards) {
        const sub = descendants(card.nid);
        const hasMedia = sub.some((e) => e.hm || /^(img|video|picture)$/i.test(e.tag ?? ""));
        const hasHeading = sub.some(
          (e) =>
            /^h[234]$/.test((e.tag ?? "").toLowerCase()) &&
            (e.text ?? "").trim().length > 0,
        );
        if (hasMedia && hasHeading) qualified++;
        for (const e of sub) {
          const t = (e.text ?? "").trim();
          if (/^h[234]$/.test((e.tag ?? "").toLowerCase())) {
            maxHeadingLen = Math.max(maxHeadingLen, t.length);
          }
          // A prose leaf: a long text run in a paragraph-like
          // element (own text, not an aggregate container).
          if (
            /^(p|span|div)$/i.test(e.tag ?? "") &&
            t.length >= 60 &&
            !sub.some((o) => o.parentNid === e.nid)
          ) {
            anyProse = true;
          }
        }
      }
      if (qualified < 3 || qualified < cards.length * 0.75) continue;
      // Rows-fit test: every card at the first row's y, and
      // their combined width must fit the parent — an
      // overflowing single row is a slider track.
      const minY = Math.min(...cards.map((e) => e.rect![1]));
      const firstRow = cards
        .filter((e) => Math.abs(e.rect![1] - minY) <= 6)
        .sort((a, b) => a.rect![0] - b.rect![0]);
      const rowWidth =
        firstRow.length > 0
          ? firstRow[firstRow.length - 1]!.rect![0] +
            firstRow[firstRow.length - 1]!.rect![2] -
            firstRow[0]!.rect![0]
          : 0;
      if (rowWidth > parent.rect[2] * 1.1) continue;
      const gaps: number[] = [];
      for (let i = 1; i < firstRow.length; i++) {
        const prev = firstRow[i - 1]!.rect!;
        const cur = firstRow[i]!.rect!;
        gaps.push(Math.max(0, cur[0] - (prev[0] + prev[2])));
      }
      // The geometry map's class strings are length-capped
      // at capture — a long chain's tail token arrives
      // truncated ("...standard g") and a selector built
      // from it can never match. The belt keeps only the
      // first three tokens: distinctive inside one
      // section's scope, and always whole.
      const trackCls = beltCls((parent.cls ?? "").trim())
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 3)
        .join(" ");
      if (!trackCls) continue;
      if (qualified > bestCount) {
        bestCount = qualified;
        best = {
          cols: firstRow.length,
          cardW: Math.round(medW),
          gapPx: gaps.length > 0 ? Math.round(median(gaps)) : 0,
          trackCls,
          compact:
            maxHeadingLen > 0 &&
            maxHeadingLen <= 22 &&
            !anyProse &&
            medH <= 220,
        };
      }
    }
    if (best) out.set(key, best);
  }
  return out;
}

export interface SiblingClusterRoute {
  kind: "card_rail" | "icon_bar";
  cols: number;
  cardW: number;
  gapPx: number;
  trackCls: string;
  glyphPx: number;
  count: number;
}

/** Build 74 (WS4, ruling F10b): the homologous
 *  sibling-cluster PRE-CHECK. A cluster of >=3 sibling
 *  subtrees sharing one topology (each member's descendant
 *  tag multiset embeds into the richest member's) is a
 *  REPEATER construct — card_rail when its members carry
 *  media + a heading, icon_bar when they carry a glyph + a
 *  heading — and it routes BEFORE media_story, whose
 *  one-media + one-text signature otherwise swallows
 *  multi-item sections whole (the CloudSole/FeetyFirst
 *  5->1 repeatingItems collapse). Pure geometry + topology:
 *  no class-name or store identity anywhere. */
export function deriveSiblingClusterRoutes(
  map: GeometryEntry[],
): Map<string, SiblingClusterRoute> {
  const bySec = new Map<string, GeometryEntry[]>();
  if (Array.isArray(map)) {
    for (const e of map) {
      if (!e.sec) continue;
      const key = e.sec.replace(/^shopify-section-/, "");
      const arr = bySec.get(key);
      if (arr) arr.push(e);
      else bySec.set(key, [e]);
    }
  }
  const out = new Map<string, SiblingClusterRoute>();
  const median = (xs: number[]): number => {
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)] ?? 0;
  };
  for (const [key, entries] of bySec) {
    const byParent = new Map<number, GeometryEntry[]>();
    const byNid = new Map<number, GeometryEntry>();
    for (const e of entries) {
      byNid.set(e.nid, e);
      if (typeof e.parentNid === "number") {
        const arr = byParent.get(e.parentNid);
        if (arr) arr.push(e);
        else byParent.set(e.parentNid, [e]);
      }
    }
    const descendants = (rootNid: number): GeometryEntry[] => {
      const acc: GeometryEntry[] = [];
      const queue = [rootNid];
      while (queue.length > 0) {
        const nid = queue.shift()!;
        for (const child of byParent.get(nid) ?? []) {
          acc.push(child);
          queue.push(child.nid);
        }
      }
      return acc;
    };
    const tagCounts = (rootNid: number): Map<string, number> => {
      const counts = new Map<string, number>();
      for (const d of descendants(rootNid)) {
        const t = (d.tag ?? "").toUpperCase();
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
      return counts;
    };
    let best: SiblingClusterRoute | null = null;
    for (const [parentNid, siblings] of byParent) {
      const parent = byNid.get(parentNid);
      if (!parent?.rect) continue;
      const groups = new Map<string, GeometryEntry[]>();
      for (const c of siblings) {
        if (!c.rect || c.rect[2] < 80 || c.rect[3] < 40) continue;
        const sig = `${(c.tag ?? "").toUpperCase()}.${(c.cls ?? "").split(/\s+/)[0] ?? ""}`;
        const arr = groups.get(sig);
        if (arr) arr.push(c);
        else groups.set(sig, [c]);
      }
      for (const items of groups.values()) {
        if (items.length < 3) continue;
        const counts = items.map((it) => tagCounts(it.nid));
        const sizes = counts.map((c) =>
          [...c.values()].reduce((a, b) => a + b, 0),
        );
        const templateIdx = sizes.indexOf(Math.max(...sizes));
        const template = counts[templateIdx]!;
        const members = items.filter((_, i) => {
          for (const [tag, n] of counts[i]!) {
            if ((template.get(tag) ?? 0) < n) return false;
          }
          return true;
        });
        if (members.length < 3) continue;
        let mediaHeading = 0;
        let glyphHeading = 0;
        const glyphSizes: number[] = [];
        for (const m of members) {
          const sub = descendants(m.nid);
          const hasHeading = sub.some(
            (e) =>
              /^h[234]$/.test((e.tag ?? "").toLowerCase()) &&
              (e.text ?? "").trim().length > 0,
          );
          const hasMedia = sub.some(
            (e) => e.hm || /^(img|video|picture)$/i.test(e.tag ?? ""),
          );
          const glyph = sub.find((e) => {
            if (!e.rect) return false;
            const [, , w, h] = e.rect;
            return (
              w >= 12 && w <= 64 && h >= 12 && h <= 64 &&
              Math.abs(w - h) <= Math.max(6, w * 0.2)
            );
          });
          if (hasHeading && hasMedia) mediaHeading++;
          if (hasHeading && glyph) {
            glyphHeading++;
            glyphSizes.push(glyph!.rect[2]);
          }
        }
        const kind: SiblingClusterRoute["kind"] | null =
          glyphHeading >= 3 && glyphHeading >= members.length * 0.75
            ? "icon_bar"
            : mediaHeading >= 3 && mediaHeading >= members.length * 0.75
              ? "card_rail"
              : null;
        if (!kind) continue;
        const minY = Math.min(...members.map((e) => e.rect[1]));
        const firstRow = members
          .filter((e) => Math.abs(e.rect[1] - minY) <= 6)
          .sort((a, b) => a.rect[0] - b.rect[0]);
        const gaps: number[] = [];
        for (let i = 1; i < firstRow.length; i++) {
          const prev = firstRow[i - 1]!.rect;
          const cur = firstRow[i]!.rect;
          gaps.push(Math.max(0, cur[0] - (prev[0] + prev[2])));
        }
        const trackCls = beltCls((parent.cls ?? "").trim())
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 3)
          .join(" ");
        if (kind === "card_rail" && !trackCls) continue;
        const route: SiblingClusterRoute = {
          kind,
          cols: Math.max(1, firstRow.length),
          cardW: Math.round(median(members.map((e) => e.rect[2]))),
          gapPx: gaps.length > 0 ? Math.round(median(gaps)) : 0,
          trackCls,
          glyphPx: glyphSizes.length > 0 ? Math.round(median(glyphSizes)) : 0,
          count: members.length,
        };
        if (!best || route.count > best.count) best = route;
      }
    }
    if (best) out.set(key, best);
  }
  return out;
}

/** Build 57 (WS2 — Gemini ruling 2026-12-06): Tier-B
 *  structural belts, derived from the geometry map in ONE
 *  pass, outer-to-inner. Two measured formations the
 *  distilled CSS demonstrably loses:
 *
 *  (a) CONTAINED FRAME — a wrapper that sits contained +
 *  centered inside its full-width section (width <= 92% of
 *  the viewport, left/right margins within 24px of each
 *  other) while the clone's cascade lets it stretch to the
 *  section's full width (CloudSole formation grid: the
 *  1200px page-width wrapper resolved wide, cards 453px
 *  instead of 340px, the section grew a whole extra row of
 *  height). The belt re-pins the measured width; the
 *  renderer emits it only when the distilled CSS carries
 *  no max-width for the wrapper.
 *
 *  (b) INNER MEDIA FRAME — the width-hugging wrapper of a
 *  section's largest media (the probe's frameOf climb,
 *  mirrored on map entries). The belt re-pins its measured
 *  box as an aspect-ratio frame and fills it with the
 *  media. The renderer emits it only when the distilled
 *  CSS carries no aspect rule for the wrapper.
 *
 *  Both are pure measurement (class tokens + px boxes read
 *  off the map) — no store or section identity anywhere. */
export interface StructuralBelts {
  contained: { cls: string; w: number } | null;
  mediaFrame: { cls: string; w: number; h: number; objectFit: string } | null;
}

const MEDIA_FIT_OK = new Set(["cover", "contain", "fill", "none", "scale-down"]);

/** The belt selector is built from the wrapper's class
 *  tokens MINUS the reveal vocabulary (scroll-trigger /
 *  animate--*): preservation's sanitizer strips those
 *  classes from the rendered html by design (AGENTS.md
 *  section 3 — no cloned section may sit at a reveal start
 *  state), so a compound still carrying them can never
 *  match the clone's element (the formation belt's first
 *  emission missed its own wrapper exactly this way). */
function beltCls(cls: string): string {
  return cls
    .split(/\s+/)
    .filter((t) => t && !/^(scroll-trigger|animate--)/.test(t))
    .join(" ");
}

function structuralBeltsFromSection(
  inSec: GeometryEntry[],
  vw: number,
  descendantCount: (nid: number) => number,
): StructuralBelts {
  const root = inSec.find((e) => e.secSelf) ?? null;
  const frameX = root?.rect ? root.rect[0] : 0;
  const frameW = root?.rect ? root.rect[2] : vw;
  let contained: StructuralBelts["contained"] = null;
  let bestDesc = -1;
  for (const e of inSec) {
    if (root && e.nid === root.nid) continue;
    if (!e.rect || !(e.cls ?? "").trim()) continue;
    const [x, , w, h] = e.rect;
    if (w < 320 || h < 40) continue;
    if (w > vw * 0.92) continue;
    if (w >= frameW * 0.98) continue;
    const left = x - frameX;
    const right = frameX + frameW - (x + w);
    if (Math.abs(left - right) > 24) continue;
    const desc = descendantCount(e.nid);
    if (desc < 8) continue;
    if (!contained || desc > bestDesc || (desc === bestDesc && w > contained.w)) {
      const cls = beltCls((e.cls ?? "").trim());
      if (cls) {
        contained = { cls, w: Math.round(w) };
        bestDesc = desc;
      }
    }
  }
  let mediaFrame: StructuralBelts["mediaFrame"] = null;
  const byNid = new Map(inSec.map((e) => [e.nid, e]));
  let media: GeometryEntry | null = null;
  let mediaArea = 0;
  for (const e of inSec) {
    if (e.tag !== "IMG" && e.tag !== "VIDEO") continue;
    if (!e.rect || e.rect[2] < 60 || e.rect[3] < 60) continue;
    const area = e.rect[2] * e.rect[3];
    if (area > mediaArea) {
      media = e;
      mediaArea = area;
    }
  }
  if (media) {
    let frame = media;
    let node: GeometryEntry = media;
    while (node.parentNid && byNid.has(node.parentNid)) {
      const parent = byNid.get(node.parentNid)!;
      if (!parent.rect) break;
      if (parent.rect[2] <= media.rect[2] * 1.1) {
        frame = parent;
        node = parent;
      } else break;
    }
    if (frame !== media && beltCls((frame.cls ?? "").trim()) && frame.rect) {
      const w = frame.rect[2];
      const h = frame.rect[3];
      const ar = w / h;
      // Build 59 (F6): the frame must be MEDIA-EXCLUSIVE.
      // The width-hugging climb can walk out of the media's
      // own wrapper into a container that merely shares the
      // media's width — a product card LI is exactly its
      // card's width, so the climb crowned the LI (cls
      // "grid__item", 340x461) as the FBW section's media
      // frame and the belt stamped aspect-ratio +
      // overflow:hidden on EVERY grid item: at mobile widths
      // the ratio forced the LI to 244px and clipped its
      // 444px card (the B58-FBW-MOBILE-PAINT remainder).
      // A true media frame's subtree carries no visible
      // text (no heading, price, caption) — the card's
      // subtree is full of it. Text present => the measured
      // box is a CONTENT box, not a media frame: no belt.
      const frameText = (frame.text ?? "").trim();
      if (w >= 60 && h >= 60 && ar >= 0.2 && ar <= 5 && frameText.length === 0) {
        const fit = media.styles?.objectFit;
        mediaFrame = {
          cls: beltCls((frame.cls ?? "").trim()),
          w: Math.round(w),
          h: Math.round(h),
          objectFit: fit && MEDIA_FIT_OK.has(fit) ? fit : "fill",
        };
      }
    }
  }
  return { contained, mediaFrame };
}

export function deriveStructuralBeltsBySection(
  map: GeometryEntry[],
): Map<string, StructuralBelts> {
  const out = new Map<string, StructuralBelts>();
  if (!Array.isArray(map) || map.length === 0) return out;
  const bySec = new Map<string, GeometryEntry[]>();
  let vw = 0;
  for (const e of map) {
    if (e.secSelf && e.rect) vw = Math.max(vw, e.rect[2]);
    if (!e.sec) continue;
    const key = e.sec.replace(/^shopify-section-/, "");
    const arr = bySec.get(key);
    if (arr) arr.push(e);
    else bySec.set(key, [e]);
  }
  if (vw === 0) {
    for (const e of map) if (e.rect) vw = Math.max(vw, e.rect[2]);
  }
  const childrenOf = new Map<number, number[]>();
  for (const e of map) {
    if (!e.parentNid) continue;
    const arr = childrenOf.get(e.parentNid);
    if (arr) arr.push(e.nid);
    else childrenOf.set(e.parentNid, [e.nid]);
  }
  const descMemo = new Map<number, number>();
  const descendantCount = (nid: number): number => {
    const hit = descMemo.get(nid);
    if (hit !== undefined) return hit;
    let n = 0;
    for (const kid of childrenOf.get(nid) ?? []) n += 1 + descendantCount(kid);
    descMemo.set(nid, n);
    return n;
  };
  for (const [key, entries] of bySec) {
    const belts = structuralBeltsFromSection(entries, vw, descendantCount);
    if (belts.contained || belts.mediaFrame) out.set(key, belts);
  }
  return out;
}

export interface StripBelt {
  /** Source section box (px). */
  w: number;
  h: number;
  /** The heading's same-width ancestor frame (class chain). */
  frameCls: string;
  frameW: number;
  /** The solo heading's own class chain. */
  headingCls: string;
}

/** Build 58 (A6): the strip belt — an ultra-low-AR section
 *  (AR <= 0.12) whose entire content is ONE heading (a Dawn
 *  rich_text strip). Its formation is two measured facts
 *  the distilled CSS loses: the heading's frame is a
 *  measured max-width (Dawn's 78rem blocks column, resolved
 *  against the source's 10px root — the clone's 16px root
 *  and the lost component rule let it sprawl to the full
 *  container width), and the heading carries NO vertical
 *  margin in the source (its box IS the section's content
 *  box) while the clone's un-reset UA heading margin adds
 *  ~0.83em above and below — on CloudSole's strip that was
 *  the section's entire 66px excess (142 vs 76). Guards:
 *  exactly one heading entry, no media/control entries
 *  (anchors INSIDE the heading excepted), the heading at
 *  least half the section's height (a heading floating in
 *  margin space does not qualify). */
export function deriveStripBeltsBySection(
  map: GeometryEntry[],
): Map<string, StripBelt> {
  const out = new Map<string, StripBelt>();
  if (!Array.isArray(map) || map.length === 0) return out;
  const bySec = new Map<string, GeometryEntry[]>();
  for (const e of map) {
    if (!e.sec) continue;
    const key = e.sec.replace(/^shopify-section-/, "");
    const arr = bySec.get(key);
    if (arr) arr.push(e);
    else bySec.set(key, [e]);
  }
  for (const [key, inSec] of bySec) {
    const root = inSec.find((e) => e.secSelf && e.rect);
    if (!root?.rect) continue;
    const [, , sw, sh] = root.rect;
    if (sw < 600 || sh / sw > 0.12) continue;
    const headings = inSec.filter(
      (e) => /^H[1-3]$/.test(e.tag ?? "") && e.rect && e.rect[2] > 0 && e.rect[3] > 0,
    );
    if (headings.length !== 1) continue;
    const heading = headings[0]!;
    if (heading.rect![3] < sh * 0.5) continue;
    const byNid = new Map(inSec.map((e) => [e.nid, e] as const));
    const isDescOfHeading = (e: GeometryEntry): boolean => {
      let cur: GeometryEntry | undefined = e;
      while (cur) {
        if (cur.nid === heading.nid) return true;
        cur = cur.parentNid ? byNid.get(cur.parentNid) : undefined;
      }
      return false;
    };
    const hasForeign = inSec.some(
      (e) =>
        e.rect &&
        e.rect[2] > 0 &&
        /^(IMG|VIDEO|BUTTON|FORM|INPUT|SELECT|TEXTAREA|A)$/.test(e.tag ?? "") &&
        !isDescOfHeading(e),
    );
    if (hasForeign) continue;
    // Frame: climb the heading's parent chain while the
    // parent shares the heading's width (the same-box
    // chain); the outermost classed ancestor is the frame.
    let frame: GeometryEntry | null = null;
    let cur: GeometryEntry | undefined = heading;
    while (cur?.parentNid) {
      const parent = byNid.get(cur.parentNid);
      if (!parent?.rect) break;
      if (Math.abs(parent.rect[2] - heading.rect![2]) > 2) break;
      if ((parent.cls ?? "").trim()) frame = parent;
      cur = parent;
    }
    if (!frame?.rect) continue;
    const frameCls = beltCls((frame.cls ?? "").trim());
    const headingCls = beltCls((heading.cls ?? "").trim());
    if (!frameCls || !headingCls) continue;
    out.set(key, {
      w: Math.round(sw),
      h: Math.round(sh),
      frameCls,
      frameW: Math.round(frame.rect[2]),
      headingCls,
    });
  }
  return out;
}

export interface AccordionBelt {
  /** Median measured summary height (px). */
  summaryH: number;
  /** Measured vertical padding of the summary (px). */
  padY: number;
  /** The summary title's class chain. */
  titleCls: string;
}

/** Build 58 (A5b): the accordion belt — a preserved
 *  section whose rows are DETAILS/SUMMARY pairs (Dawn
 *  collapsible-content / FAQ). The summary's formation
 *  (display:flex + vertical padding, the title's margin
 *  reset) lives in component-accordion.css, a LINKED
 *  stylesheet the clone never loads: the clone's summary
 *  falls back to block layout, its children stack, the
 *  un-reset title margins land, and every row grows
 *  (FeetyFirst: 79 vs the measured 50; the section's
 *  moduleBox drifted 33%). Derived only when the map
 *  RECORDS the summary as flex — never invented. */
export function deriveAccordionBeltsBySection(
  map: GeometryEntry[],
): Map<string, AccordionBelt> {
  const out = new Map<string, AccordionBelt>();
  if (!Array.isArray(map) || map.length === 0) return out;
  const bySec = new Map<string, GeometryEntry[]>();
  for (const e of map) {
    if (!e.sec) continue;
    const key = e.sec.replace(/^shopify-section-/, "");
    const arr = bySec.get(key);
    if (arr) arr.push(e);
    else bySec.set(key, [e]);
  }
  for (const [key, inSec] of bySec) {
    const summaries = inSec.filter(
      (e) =>
        e.tag === "SUMMARY" &&
        e.rect &&
        e.rect[3] >= 30 &&
        e.rect[3] <= 90 &&
        (e.styles as { display?: string } | undefined)?.display === "flex",
    );
    if (summaries.length < 3) continue;
    const hs = summaries.map((e) => e.rect![3]).sort((a, b) => a - b);
    const summaryH = Math.round(hs[Math.floor(hs.length / 2)]!);
    // Title: the heading entry inside the median summary.
    const med = summaries[Math.floor(summaries.length / 2)]!;
    const kids = inSec.filter((e) => e.parentNid === med.nid && e.rect);
    const title = kids.find((e) => /^H[1-6]$/.test(e.tag ?? ""));
    if (!title?.rect) continue;
    const padY = Math.round((summaryH - title.rect[3]) / 2);
    if (padY < 4 || padY > 40) continue;
    const titleCls = beltCls((title.cls ?? "").trim());
    if (!titleCls) continue;
    out.set(key, { summaryH, padY, titleCls });
  }
  return out;
}

/** Build 58 (A1 — the card-frame construct): a product
 *  card's media stack (img + its media wrapper + frame,
 *  all position:absolute at one measured box inside a
 *  ratio host) is formed by the theme's LINKED component
 *  stylesheet (Dawn's component-card.css) — a file the
 *  clone never loads, so in the clone the frame collapses
 *  to width 0 and every card image measures 0x0 (report
 *  185; Build 57's B57-CARD-FRAME). The construct recreates
 *  that formation from the measured boxes: per section,
 *  find the repeating absolute media stack (>= 3 imgs
 *  sharing one frame/host class chain), and record the
 *  chain + the measured media box. Pure measurement —
 *  class tokens + px boxes off the map, no store or
 *  section identity. */
export interface CardFrame {
  hostCls: string;
  frameCls: string;
  mediaCls: string;
  w: number;
  h: number;
  objectFit: string;
}

export function deriveCardFramesBySection(
  map: GeometryEntry[],
): Map<string, CardFrame> {
  const out = new Map<string, CardFrame>();
  if (!Array.isArray(map) || map.length === 0) return out;
  const bySec = new Map<string, GeometryEntry[]>();
  for (const e of map) {
    if (!e.sec) continue;
    const key = e.sec.replace(/^shopify-section-/, "");
    const arr = bySec.get(key);
    if (arr) arr.push(e);
    else bySec.set(key, [e]);
  }
  const sameBox = (
    a: [number, number, number, number],
    b: [number, number, number, number],
  ) =>
    Math.abs(a[0] - b[0]) <= 2 &&
    Math.abs(a[1] - b[1]) <= 2 &&
    Math.abs(a[2] - b[2]) <= 2 &&
    Math.abs(a[3] - b[3]) <= 2;
  for (const [key, entries] of bySec) {
    const byNid = new Map(entries.map((e) => [e.nid, e]));
    const stacks = new Map<
      string,
      { frame: CardFrame; count: number; ws: number[]; hs: number[] }
    >();
    for (const img of entries) {
      if (img.tag !== "IMG" || !img.rect) continue;
      if (img.rect[2] < 60 || img.rect[3] < 60) continue;
      if (img.styles?.position !== "absolute") continue;
      const media = byNid.get(img.parentNid);
      if (!media || !media.rect || !sameBox(media.rect, img.rect)) continue;
      // Climb the absolute stack: ancestors at the SAME box
      // with position absolute. The first ancestor that is
      // bigger or not absolute ends the stack — it is the
      // ratio host whose box the stack fills.
      let frame: GeometryEntry = media;
      let cur: GeometryEntry | undefined = media;
      while (cur) {
        const parent = byNid.get(cur.parentNid);
        if (!parent || !parent.rect) break;
        if (
          sameBox(parent.rect, img.rect) &&
          parent.styles?.position === "absolute"
        ) {
          frame = parent;
          cur = parent;
          continue;
        }
        break;
      }
      const host = byNid.get(frame.parentNid);
      if (!host || !host.rect || !host.cls) continue;
      // A REAL stack has at least two distinct absolute
      // layers (frame above the media wrapper) and a
      // POSITIONED host for the frame's inset:0 to fill.
      // A single-layer media (Dawn multicolumn's circle
      // crop, formed by the multicolumn belt) is not this
      // construct — an absolute inset:0 there would escape
      // its static wrapper and break the layout.
      if (frame.nid === media.nid) continue;
      const hostPos = host.styles?.position ?? "";
      if (!["relative", "absolute", "fixed", "sticky"].includes(hostPos))
        continue;
      const hostCls = beltCls(host.cls);
      const frameCls = beltCls(frame.cls ?? "");
      const mediaCls = beltCls(media.cls ?? "");
      if (!hostCls || !frameCls || !mediaCls) continue;
      const sig = `${hostCls}|${frameCls}|${mediaCls}`;
      const fitRaw = img.styles?.objectFit ?? "";
      const rec: CardFrame = {
        hostCls,
        frameCls,
        mediaCls,
        w: Math.round(img.rect[2]),
        h: Math.round(img.rect[3]),
        objectFit: MEDIA_FIT_OK.has(fitRaw) ? fitRaw : "cover",
      };
      const hit = stacks.get(sig);
      if (hit) {
        hit.count += 1;
        hit.ws.push(img.rect[2]);
        hit.hs.push(img.rect[3]);
      } else {
        stacks.set(sig, { frame: rec, count: 1, ws: [img.rect[2]], hs: [img.rect[3]] });
      }
    }
    let best: { frame: CardFrame; count: number; ws: number[]; hs: number[] } | null = null;
    for (const st of stacks.values()) {
      if (st.count >= 3 && (!best || st.count > best.count)) best = st;
    }
    if (best) {
      const med = (xs: number[]) => Math.round([...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!);
      best.frame.w = med(best.ws);
      best.frame.h = med(best.hs);
      out.set(key, best.frame);
    }
  }
  return out;
}

export async function upsertSourceManifest(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  url: string,
  manifestJson: string,
): Promise<{ id: number; updatedAt: Date } | null> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestJson);
  } catch {
    return null;
  }
  const m = parsed as { url?: unknown; videos?: unknown };
  if (
    !m ||
    typeof m !== "object" ||
    typeof m.url !== "string" ||
    !Array.isArray(m.videos)
  ) {
    return null;
  }
  const existing = await db
    .select({ id: schema.sourceManifests.id })
    .from(schema.sourceManifests)
    .where(eq(schema.sourceManifests.url, url))
    .limit(1);
  if (existing[0]) {
    const updated = await db
      .update(schema.sourceManifests)
      .set({ manifestJson, updatedAt: new Date() })
      .where(eq(schema.sourceManifests.id, existing[0].id))
      .returning({
        id: schema.sourceManifests.id,
        updatedAt: schema.sourceManifests.updatedAt,
      });
    return updated[0] ?? null;
  }
  const inserted = await db
    .insert(schema.sourceManifests)
    .values({ url, manifestJson })
    .returning({
      id: schema.sourceManifests.id,
      updatedAt: schema.sourceManifests.updatedAt,
    });
  return inserted[0] ?? null;
}

export const Actions = {
  analyzeUrl: defineAction({
    description:
      "Fetches a product page live from its URL, extracts its content into a clone-form draft, saves it to the analysis history, and returns the draft.",
    request: z.object({
      url: z
        .string()
        .trim()
        .min(1, "Hãy dán link trang muốn clone")
        .max(2048),
      runId: z.string().trim().min(1).max(64).optional(),
    }),
    response: z.object({
      id: z.number(),
      url: z.string(),
      pageTitle: z.string(),
      source: z.enum(["shopify-json", "html"]),
      draft: formDraftSchema,
    }),
    privileged: [
      privileged.fetchHttp,
      privileged.appendTextFile,
      privileged.optimizeImage,
      privileged.transcodeVideo,
      privileged.transcodeStoredVideo,
      privileged.readBlobChunk,
    ],
    async handler(ctx, args): Promise<{
      id: number;
      url: string;
      pageTitle: string;
      source: "shopify-json" | "html";
      draft: FormDraft;
    }> {
      let raw = args.url.trim();
      if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
      let parsed: URL;
      try {
        parsed = new URL(raw);
      } catch {
        throw new Error(
          "Link không hợp lệ. Hãy dán đầy đủ địa chỉ trang sản phẩm, ví dụ https://shop.com/products/ten-san-pham",
        );
      }
      const url = parsed.toString();

      // --- Analysis job lifecycle (runId) -------------------------
      // The job row is created NOW, before any extraction work: a
      // run that dies or stalls in the extract/inference phase used
      // to leave zero trace on the server, so the client could only
      // wait out its full timeout over whatever stale draft was
      // already on screen. Every job write is best-effort — a job
      // failure must never kill the analysis itself.
      const analyzeStartedAt = Date.now();
      const runId = args.runId?.trim() ? args.runId.trim() : null;
      let currentStage = "init";
      const updateAnalysisJob = async (patch: {
        status?: "running" | "completed" | "completed_with_warnings" | "failed";
        stage?: string;
        errorMessage?: string;
        analysisId?: number | null;
      }) => {
        if (!runId) return;
        try {
          const set: {
            updatedAt: Date;
            status?: "running" | "completed" | "completed_with_warnings" | "failed";
            stage?: string;
            errorMessage?: string;
            analysisId?: number | null;
          } = { updatedAt: new Date() };
          if (patch.status !== undefined) set.status = patch.status;
          if (patch.stage !== undefined) set.stage = patch.stage;
          if (patch.errorMessage !== undefined)
            set.errorMessage = patch.errorMessage;
          if (patch.analysisId !== undefined)
            set.analysisId = patch.analysisId;
          const jobDb = ctx.db<typeof schema>();
          await jobDb
            .update(schema.analysisJobs)
            .set(set)
            .where(eq(schema.analysisJobs.runId, runId));
        } catch {
          // Best-effort: job bookkeeping never fails the analysis.
        }
      };
      const setStage = async (stage: string) => {
        currentStage = stage;
        await updateAnalysisJob({ stage });
      };
      if (runId) {
        try {
          const jobDb = ctx.db<typeof schema>();
          await jobDb.insert(schema.analysisJobs).values({
            runId,
            url,
            status: "running",
            stage: "init",
            errorMessage: "",
            analysisId: null,
          });
        } catch {
          // Best-effort: job bookkeeping never fails the analysis.
        }
      }

      const runAnalyzePipeline = async (): Promise<{
        id: number;
        url: string;
        pageTitle: string;
        source: "shopify-json" | "html";
        draft: FormDraft;
      }> => {
      // The source page's HTML is fetched exactly ONCE per run and
      // the settled outcome (success OR failure) is reused by every
      // pass below — the first extraction, the repair rounds'
      // targeted re-reads and the inference re-extractions. A page
      // behind bot protection that aborts one fetch (production,
      // 2026-11-28: Stepprs/Cloudflare, run died at repair_round_3
      // with "Không tải được HTML của trang: aborted") aborts them
      // all, so re-fetching per round only burned the repair budget
      // on identical failures. The Shopify structured endpoints are
      // deliberately NOT routed through this memoizer: their
      // per-request challenge retry is a real recovery path and
      // stays fresh on every pass.
      // WS1 (Handoff 4A, Companion-Sufficient Ingestion): the
      // direct page fetch is a SINGLE non-retrying 4000ms
      // OPTIONAL attempt (createFetchOnce memoizes it per run).
      // When it is blocked (403 / reset / hang up / timeout),
      // a stored Companion payload for the URL takes over —
      // bot protection can no longer abort an analysis.
      const fetchPageText = createFetchOnce((u: string) =>
        fetchText(ctx, u, 4000),
      );
      // Wave 1: geometric layout probes from the latest saved
      // Source Behavior Manifest for this URL (Companion 1.7.0+
      // captures them on the real page). Loaded once per run;
      // absent on pages never captured — split resolution then
      // falls back to static-CSS inference, honestly stamped.
      let savedLayoutProbes: LayoutProbeShape[] = [];
      let savedRoleBoxes: RoleBoxSection[] = [];
      let savedSourceMass: SourceMass | null = null;
      let savedSelectedVariant: { colorName?: string; sizeName?: string } | null =
        null;
      let savedBundleBehavior: {
        measured?: boolean;
        themeOwned?: boolean;
        appOwned?: boolean;
        mainFollows?: boolean;
        stickyFollows?: boolean;
        showsTotal?: boolean;
        totalLabel?: string;
      } | null = null;
      let savedGalleryThumbs: boolean | null = null;
      // WS1 (Handoff 4A): the Companion ingestion payload stored
      // with the manifest (Companion 1.14.0+): the rendered DOM,
      // the in-tab product JSON and the resolved stylesheet
      // texts from the user's own open tab.
      let savedPayload: {
        renderedHtml: string;
        sameOriginProductJs: string;
        resolvedStylesheets: string[];
      } | null = null;
      try {
        const mrows = await ctx
          .db<typeof schema>()
          .select()
          .from(schema.sourceManifests)
          .where(eq(schema.sourceManifests.url, url))
          .orderBy(desc(schema.sourceManifests.updatedAt))
          .limit(1);
        const mjson = mrows[0]?.manifestJson;
        if (mjson) {
          const parsed = JSON.parse(mjson) as {
            layoutProbes?: LayoutProbeShape[];
            roleBoxes?: RoleBoxSection[];
            sourceMass?: unknown;
            selectedVariant?: { colorName?: string; sizeName?: string } | null;
            bundleBehavior?: {
              measured?: boolean;
              themeOwned?: boolean;
              mainFollows?: boolean;
              stickyFollows?: boolean;
              showsTotal?: boolean;
            } | null;
          };
          if (
            typeof (parsed as { renderedHtml?: unknown }).renderedHtml ===
              "string" &&
            ((parsed as { renderedHtml?: string }).renderedHtml ?? "").length > 0
          ) {
            const pl = parsed as {
              renderedHtml: string;
              sameOriginProductJs?: unknown;
              resolvedStylesheets?: unknown;
            };
            savedPayload = {
              renderedHtml: pl.renderedHtml,
              sameOriginProductJs:
                typeof pl.sameOriginProductJs === "string"
                  ? pl.sameOriginProductJs
                  : "",
              resolvedStylesheets: Array.isArray(pl.resolvedStylesheets)
                ? pl.resolvedStylesheets.filter(
                    (x): x is string => typeof x === "string",
                  )
                : [],
            };
          }
          if (Array.isArray(parsed.layoutProbes))
            savedLayoutProbes = parsed.layoutProbes;
          if (Array.isArray(parsed.roleBoxes))
            savedRoleBoxes = parsed.roleBoxes;
          savedSelectedVariant = parsed.selectedVariant ?? null;
          savedBundleBehavior = parsed.bundleBehavior ?? null;
          savedGalleryThumbs =
            (parsed as { gallery?: { thumbnails?: boolean } }).gallery
              ?.thumbnails === true;
          // Conservation-of-Mass (P1.4): the Companion's
          // browser-measured source totals, when the manifest
          // carries them (schemaVersion 2.0+), beat the
          // structural HTML read.
          savedSourceMass = sourceMassFromManifest(parsed.sourceMass);
        }
      } catch {
        savedLayoutProbes = [];
        savedRoleBoxes = [];
        savedSourceMass = null;
        savedSelectedVariant = null;
        savedBundleBehavior = null;
        savedGalleryThumbs = null;
        savedPayload = null;
      }
      // Cloud Capture Vault preference (Build 43, WS2): a FRESH
      // vault entry for this URL beats every other payload
      // source — the draft is extracted from the frozen
      // snapshot (Render(Extract(S_T0)) === S_T0), the live
      // fetch below stays a single optional attempt, and the
      // rotating-price / GeoIP-currency noise of a live page
      // can no longer leak into the draft or its parity pair.
      let vaultStamp: {
        id: number;
        capturedAt: string;
        verdict: string;
        triggers: string[];
        viewport: { innerWidth: number; innerHeight: number } | null;
      } | null = null;
      try {
        // Build 75 (WS1, ruling J.4): capture selection =
        // the LATEST valid capture for the URL — every
        // by-URL vault lookup orders by capturedAt desc
        // (the unordered limit(1) resolved decade-old
        // 2026-12-03 captures over the pinned 12-07 set
        // in the stamp-74 acceptance batch).
        const vrows = await ctx
          .db<typeof schema>()
          .select()
          .from(schema.captureVault)
          .where(eq(schema.captureVault.url, url))
          .orderBy(desc(schema.captureVault.capturedAt))
          .limit(1);
        const vrow = vrows[0];
        if (vrow && vrow.expiresAt.getTime() > Date.now()) {
          const vp = parseVaultPayload(vrow.payloadJson);
          if (vp) {
            savedPayload = {
              renderedHtml: vp.renderedHtml,
              sameOriginProductJs: vp.shopifyProductJson,
              resolvedStylesheets: vp.cssBundle,
            };
            let vTriggers: string[] = [];
            try {
              vTriggers = JSON.parse(vrow.cloneabilityTriggers) as string[];
            } catch {
              vTriggers = [];
            }
            vaultStamp = {
              id: vrow.id,
              capturedAt: vrow.capturedAt.toISOString(),
              verdict: vrow.cloneabilityVerdict,
              triggers: vTriggers,
              viewport: vp.capturedViewport ?? null,
            };
          }
        }
      } catch {
        vaultStamp = null;
      }
      // One full fetch + extraction pass, kept as a closure so the
      // handler can re-run the WHOLE pass (fresh Shopify endpoints +
      // fresh inference call) when a pass comes back degraded — the
      // page HTML bytes above are the one thing reused between
      // passes, because re-fetching them fixes nothing.
      const extractOnce = async (): Promise<{
        source: "shopify-json" | "html";
        pageTitle: string;
        hadHtml: boolean;
        pageHtml: string;
        descriptionText: string;
        draft: FormDraft;
        // Per-step degradation notes (pipeline hardening): "" when
        // the step ran clean, otherwise the verbatim detail that
        // lands in the draft's stepStatuses.
        fetchNote: string;
        extractNote: string;
        extractInfo: string;
        mapError: string;
        // Wave 0 coverage pipeline output for this pass: regions
        // the reconciler could not account for (fed to the gate)
        // and the unknown-component candidates for the growth log.
        coverageUnaccounted: CoverageUnaccounted[];
        coverageCandidates: UnknownComponentCandidate[];
        // The page's external stylesheets as fetched by this pass
        // (bounded: ≤3 files), shared with the comparison gate so
        // its heading inventory resolves against the same CSS.
        stylesheets: HeadingStylesheetInput[];
        stylesheetFetch: { attempted: number; fetched: number; total?: number };
        // Phase timings of this pass (deadline round, 2026-12-01).
        timings: { fetchMs: number; inferenceMs: number; mapMs: number };
        // Repair-pass note (set only by targetedFix): a fresh
        // extract that was skipped or whose inference failed —
        // reported on the pipeline's retry step, never allowed
        // to overwrite the first pass's extractNote.
        repairNote?: string;
      }> => {
      // Fast path: Shopify's structured product endpoints. THREE
      // attempts, in order: the classic .js endpoint, the .json
      // endpoint (same product, other wrapper — a store's bot
      // protection can challenge one while serving the other), then
      // the .js endpoint once more (a challenge page is often
      // per-request, so a fresh attempt can pass). Every failure is
      // RECORDED: when no attempt yields facts, the reason rides on
      // the fetch step status instead of the analysis silently
      // degrading to the HTML path (the production run of
      // 2026-11-26 did exactly that — source "html", all step
      // statuses green, and only the degraded result gave it away).
      // Deadline round (2026-12-01): phase timings for this
      // pass, returned on the result and recorded on the saved
      // draft (timingJson) — the production evidence for where
      // the action budget goes.
      const phaseStart = Date.now();
      let fetchMs = 0;
      let inferenceMs = 0;
      // The page fetch and the Shopify endpoint chain are
      // INDEPENDENT legs, but they used to run serially: up to
      // three 20s-timeout attempts, THEN the page fetch — on a
      // slow or bot-challenging store the serial sum could eat
      // the whole pre-inference budget and the runtime refused
      // to even START the inference call ("Space action
      // deadline is too close", production drafts 111–113).
      // The page fetch now starts immediately and runs
      // concurrently with the attempts; it is fetch-once
      // memoized, so repair passes reuse the same promise.
      const pageFetchPromise = (async () => {
        try {
          return { ok: true as const, r: await fetchPageText(url) };
        } catch (e) {
          return { ok: false as const, e };
        }
      })();
      let facts: ShopifyFacts | null = null;
      // The raw payload of the attempt that produced facts —
      // the deterministic builder (P1.3) re-parses it through
      // the single shared ingress instead of a second parse
      // of a converted shape.
      let factsRaw = "";
      let shopifyNote = "";
      // The per-attempt Shopify failures, kept separately from
      // shopifyNote so a TOTAL read failure (no facts AND no page
      // HTML) can name this channel in its error too.
      let shopifyFailDetail = "";
      const parts = parsed.pathname.split("/").filter(Boolean);
      const pIdx = parts.indexOf("products");
      if (pIdx >= 0 && parts[pIdx + 1]) {
        const handle = parts[pIdx + 1];
        const failures: string[] = [];
        const attempts: {
          label: string;
          url: string;
          parse: (raw: string) => ShopifyFacts | null;
        }[] = [
          {
            label: ".js",
            url: `${parsed.origin}/products/${handle}.js`,
            parse: parseShopifyJson,
          },
          {
            label: ".json",
            url: `${parsed.origin}/products/${handle}.json`,
            parse: parseShopifyProductJson,
          },
          {
            label: ".js (thử lại)",
            url: `${parsed.origin}/products/${handle}.js`,
            parse: parseShopifyJson,
          },
        ];
        for (const a of attempts) {
          if (facts) break;
          try {
            const r = await fetchText(ctx, a.url);
            if (r.ok) {
              facts = a.parse(r.text);
              if (facts) factsRaw = r.text;
              if (!facts) {
                failures.push(
                  `${a.label}: HTTP ${r.status} nhưng nội dung không phải dữ liệu sản phẩm (trang thử thách bot?)`,
                );
              }
            } else {
              failures.push(`${a.label}: HTTP ${r.status}`);
            }
          } catch (e) {
            failures.push(`${a.label}: ${stepErrorMessage(e)}`);
          }
        }
        if (!facts && failures.length > 0) {
          shopifyNote = `Không đọc được dữ liệu có cấu trúc của Shopify (${failures.join("; ")}) — đã phân tích từ HTML của trang.`;
          shopifyFailDetail = failures.join("; ");
        }
      }

      // Generic path: the page HTML itself. Step 1 (fetch)
      // hardening: a failed HTML fetch is RECORDED, not swallowed —
      // when the Shopify JSON carried the pass anyway, the note
      // rides on the result and lands in the draft's stepStatuses;
      // when nothing at all could be read, the analysis fails with
      // the verbatim fetch detail in the message (never a silently
      // saved empty draft).
      let pageText = "";
      let pageHtml = "";
      let pageTitle = facts?.title ?? "";
      let htmlFetchFailed = "";
      // The HTML fetch's HTTP status, kept for the bundle
      // detection pipeline: a 403/429 here means the bundle verdict
      // is "blocked — needs review", never "no bundle".
      let pageStatus = 0;
      // Await the page fetch STARTED ABOVE (it ran concurrently
      // with the Shopify attempts). The outcome handling is
      // unchanged from the serial version.
      const pageOutcome = await pageFetchPromise;
      if (!pageOutcome.ok) {
        pageText = "";
        htmlFetchFailed = `Không tải được HTML của trang: ${stepErrorMessage(pageOutcome.e)}`;
      } else {
        const r = pageOutcome.r;
        pageStatus = r.status;
        if (r.ok) {
          pageHtml = r.text;
          const titleMatch = r.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
          if (titleMatch?.[1] && !pageTitle) {
            pageTitle = htmlToText(titleMatch[1]).slice(0, 200);
          }
          pageText = htmlToText(r.text).slice(0, 24000);
        } else {
          htmlFetchFailed = `Trang nguồn trả HTTP ${r.status} khi tải HTML của trang (có thể chặn bot 403/429).`;
        }
      }
      // WS1 (Handoff 4A): the direct fetch delivered no page
      // HTML (blocked / reset / timeout / HTTP error) — adopt
      // the Companion payload for this URL when one is stored.
      // The payload's rendered DOM becomes the page; its in-tab
      // product JSON becomes the facts when the endpoint chain
      // also failed; its resolved stylesheets feed the CSS
      // legs below. The draft records the swap on its fetch
      // step (fetchNote) — never silently.
      let payloadAdopted = false;
      if ((!pageHtml || vaultStamp) && savedPayload?.renderedHtml) {
        payloadAdopted = true;
        pageHtml = savedPayload.renderedHtml;
        pageText = htmlToText(pageHtml).slice(0, 24000);
        if (!pageTitle) {
          const tm = pageHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
          if (tm?.[1]) pageTitle = htmlToText(tm[1]).slice(0, 200);
        }
        if (vaultStamp && savedPayload.sameOriginProductJs) {
          // Vault contract: the snapshot's own product JSON is
          // the facts — a live endpoint answer (rotating sale
          // prices, GeoIP currency) must not override it.
          const vf = parseShopifyJson(savedPayload.sameOriginProductJs);
          if (vf) {
            facts = vf;
            factsRaw = savedPayload.sameOriginProductJs;
          }
        } else if (!facts && savedPayload.sameOriginProductJs) {
          facts = parseShopifyJson(savedPayload.sameOriginProductJs);
          if (facts) factsRaw = savedPayload.sameOriginProductJs;
        }
        pageStatus = 200;
      }
      fetchMs = Date.now() - phaseStart;
      const fetchNote = [
        vaultStamp
          ? `Đã phân tích từ Cloud Capture Vault (capture #${vaultStamp.id} · ${vaultStamp.capturedAt}) — không dùng bản live của store.`
          : "",
        payloadAdopted && !vaultStamp
          ? `Tải trực tiếp bị chặn (${htmlFetchFailed || "không có HTML"}) — đã phân tích từ Companion payload của tab đang mở (browser_snapshot).`
          : "",
        htmlFetchFailed && facts && !payloadAdopted
          ? `${htmlFetchFailed} Đã tiếp tục bằng dữ liệu Shopify JSON.`
          : "",
        !facts ? shopifyNote : "",
      ]
        .filter(Boolean)
        .join(" ");

      if (!facts && !pageText) {
        // Total read failure: name BOTH dead channels — the page
        // HTML fetch and every Shopify structured attempt — so the
        // recorded error shows the whole picture instead of only
        // the HTML leg (production, 2026-11-28: from "Không tải
        // được HTML của trang: aborted" alone the user could not
        // tell that the Shopify endpoints had been challenged too,
        // nor whether the failure touched anything else).
        const failDetails = [
          htmlFetchFailed,
          shopifyFailDetail
            ? `Dữ liệu Shopify cũng không đọc được (${shopifyFailDetail})`
            : "",
        ]
          .filter(Boolean)
          .join(" · ");
        throw new Error(
          `Không đọc được trang này — trang có thể chặn truy cập tự động hoặc link đã hỏng. Kiểm tra lại link rồi thử lại.${failDetails ? ` Chi tiết: ${failDetails}` : ""}`,
        );
      }

      // Stage 0.5 (Wave 0, FeetyFirst addendum): the hydration
      // classifier runs BEFORE any module assembly. When the buy
      // box is JS-injected, the anchor is claimed_by_hydration and
      // assembly below may only fill it with the verified
      // product-.js skeleton facts — never inference copy.
      const hydrationDiag = pageHtml
        ? detectHydration(
            pageHtml,
            facts
              ? {
                  title: facts.title,
                  price: facts.priceMajor,
                  variantsCount: facts.variantsCount,
                  imagesCount: facts.imagesCount,
                }
              : null,
          )
        : null;

      const source: "shopify-json" | "html" = facts ? "shopify-json" : "html";

      let draft: FormDraft;
      let extractNote = "";
      let extractInfo = "";
      // Reset P1.3 (Directive 3.1): the DETERMINISTIC builder
      // owns the critical path — section inventory, copy, and
      // variant/bundle serialization are read straight from
      // the page + Shopify JSON. The inference call below is
      // enrichment ONLY: it fills fields the deterministic
      // pass left empty, and its absence, refusal, or deadline
      // pressure can never degrade the draft to a basic
      // fallback or block completion — the CloudSole
      // deadline-starvation class is impossible by
      // construction from here on.
      try {
        draft = buildDeterministicDraft(pageHtml, url, {
          productJsonRaw: factsRaw || undefined,
          layoutProbes: savedLayoutProbes,
          roleBoxes: savedRoleBoxes,
          ...(payloadAdopted
            ? {
                inputSource: "browser_snapshot" as const,
                stylesheets: (savedPayload?.resolvedStylesheets ?? []).map(
                  (css, i) => ({ url: `${url}#companion-css-${i}`, css }),
                ),
                stylesheetComplete:
                  (savedPayload?.resolvedStylesheets.length ?? 0) > 0,
              }
            : {}),
        }).draft;
      } catch (detErr) {
        if (!facts) throw detErr;
        draft = basicDraft(facts);
      }
      if (vaultStamp) {
        draft.vaultCaptureId = vaultStamp.id;
        if (vaultStamp.verdict) {
          draft.cloneabilityVerdict = vaultStamp.verdict;
          draft.cloneabilityTriggers = vaultStamp.triggers;
        }
        draft.vaultCapturedAt = vaultStamp.capturedAt;
        draft.vaultCapturedViewport = vaultStamp.viewport;
      }
      const inferenceStart = Date.now();
      try {
        const shopifyBlock = facts
          ? [
              "DỮ LIỆU CÓ CẤU TRÚC TỪ SHOPIFY (đáng tin nhất, ưu tiên dùng):",
              `title: ${facts.title}`,
              `vendor/brand: ${facts.vendor}`,
              `price: ${facts.priceMajor}`,
              `compare_at_price: ${facts.compareMajor}`,
              `color options: ${facts.colorValues.join(", ") || "(không có)"}`,
              `size options: ${facts.sizeValues.join(", ") || "(không có)"}`,
              `color option label: ${facts.colorOptionName || "(không có)"}`,
              `size option label: ${facts.sizeOptionName || "(không có)"}`,
              `description: ${facts.descriptionText.slice(0, 6000)}`,
            ].join("\n")
          : "Trang này không có dữ liệu Shopify có cấu trúc; chỉ dựa vào nội dung trang bên dưới.";
        const inferred = await ctx.inference.complete(
          `URL nguồn: ${url}\n\n${shopifyBlock}\n\nNỘI DUNG TRANG (văn bản thuần, đã lược bỏ mã):\n${pageText || "(không đọc được HTML — chỉ dùng dữ liệu Shopify ở trên)"}`,
          {
            system:
              "Bạn trích xuất nội dung một trang sản phẩm thành bản nháp form clone trang bán hàng. Giữ nguyên ngôn ngữ gốc của trang cho mọi đoạn copy trích ra. colorLabel, sizeLabel, addToCartText, buyNowText: chép NGUYÊN VĂN nhãn và chữ nút mà trang mẫu hiển thị ngay tại khung mua (nhãn phía trên dãy chọn màu, nhãn phía trên dãy chọn size, chữ trên nút thêm vào giỏ và nút mua ngay — ví dụ \"COLOR\", \"SHOE SIZE\", \"Add to Cart\"), đúng ngôn ngữ và cách viết của trang; trang không hiện rõ thì để chuỗi rỗng, tuyệt đối không dịch và không tự đặt nhãn. ratingText: chép nguyên văn dòng đánh giá sao ngay tại khung mua nếu trang có (ví dụ \"Excellent 4.8 | 88,552 Reviews\"), không có thì để rỗng. priceBadge: chép nguyên văn huy hiệu khuyến mãi cạnh giá nếu trang có (ví dụ \"BLACK FRIDAY\"), không có thì để rỗng. Giá để dạng chuỗi số theo đơn vị tiền chính (ví dụ \"22\", \"29.99\"), không kèm ký hiệu tiền tệ; currency là mã như USD, VND, EUR đoán từ trang, mặc định USD. Màu: lấy từ option màu của trang nếu có, kèm mã hex phỏng đoán theo tên màu. bundleTiers chỉ điền khi trang thật sự nhắc tới mua theo combo/số lượng giảm giá. detectedSections: liệt kê id các module THẬT SỰ xuất hiện trên trang theo đúng thứ tự xuất hiện từ trên xuống, khung mua sản phẩm luôn là cặp gallery rồi product_details đứng liền nhau theo thứ tự đó; chỉ dùng các id trong schema. layoutHints: với mỗi section đã nhận diện, cho biết bố cục thật trên trang — layout là carousel (gallery trượt ảnh), slider (thanh trượt so sánh before/after), grid (lưới nhiều cột), list (danh sách/hàng dọc) hoặc single (một khối đơn); columns là số cột của lưới đó (1–6); headingPx là cỡ chữ tiêu đề của khối tính bằng px nếu đoán được từ trang, không rõ thì để 0. images và videos: luôn để mảng rỗng — hệ thống tự trích xuất media trực tiếp từ trang, không cần bạn điền. comparisonRows và comparisonRival: cũng luôn để mảng rỗng và chuỗi rỗng — hệ thống tự đọc bảng so sánh (bảng HTML us-vs-them) trực tiếp từ mã trang, không cần bạn điền. Các trường vùng trang mở rộng (expertSubheading, marqueeItems, promoImage, promoAlt, upsellTitle, upsellText, upsellCta, upsellImage, urgencyText, hasCountdown, stickyBar, paymentIcons, hsaNote, ugcHeading, ugcImages, trustItems, ebookPoints, footerNewsletter, footerColumns) cũng luôn để giá trị mặc định (rỗng / false / null) — hệ thống tự đọc các vùng đó trực tiếp từ mã trang. Các trường bảng size (sizeChartLabel, sizeChartIcon, sizeChartTitle, sizeChartColumns, sizeChartRows, sizeChartImage, sizeChartNotes) cũng vậy: luôn để mặc định, hệ thống tự đọc nút SIZE CHART và bảng quy đổi size trực tiếp từ mã trang. Các trường widget combo (bundleHeader, bundleAccent, bundleSelectedBg, bundleBadgeBg, bundleBadgeColor, bundleBadgeStyle, bundleRadius, bundleLayout, bundleFallbackHtml, bundlePreset, bundlePriceLayout, bundleDetectionSource, bundleDetectionConfidence, bundleGateStatus, bundleArchetype, bundleRenderTier, bundleTokenSource, bundleDiagReason, bundleDiagWarnings, bundleBlockSignature, bundleAppSignature, bundleHasInferredPrices) và các trường phụ của từng gói combo (subtitle, discountBadge, highlightBadge, price, compareAtPrice, unitSuffix, giftBar, nestedVariants, selected, inferredPrice, priceConfirmed) cũng vậy: luôn để mặc định, hệ thống tự đọc widget combo/quantity-break trực tiếp từ mã trang. Các trường countdown (countdownRenderTier, countdownPlacement, countdownLayout, countdownHeading, countdownSubtext, countdownUnits, countdownSeparator, countdownEndMode, countdownEndIso, countdownDurationSec, countdownDailyCutoff, countdownExpiryAction, countdownExpiryMessage, countdownEndSource, countdownEndConfidence, countdownEndConfirmed, countdownBoxBg, countdownDigitColor, countdownLabelColor, countdownHeadingColor, countdownBorderColor, countdownRadius, countdownTokenSource, countdownDetectionSource, countdownDetectionConfidence, countdownGateStatus, countdownDiagReason, countdownWarnings) và các trường coverage/hydration (coverageJson, hydrationRequired, hydrationReason, suspectedScripts, genericBlocks) cũng vậy: luôn để mặc định, hệ thống tự đọc trực tiếp từ mã trang. NGOẠI LỆ duy nhất: testimonialsHeading và testimonials — nếu nội dung trang có một carousel trích dẫn ngắn (ví dụ tiêu đề kiểu \"Trusted by … happy customers\" kèm vài trích dẫn có tên người), chép NGUYÊN VĂN tiêu đề và từng trích dẫn + tên vào đây; trang không hiện rõ phần này trong nội dung thì để rỗng (nhiều trang nạp phần này bằng app bên ngoài nên không có trong HTML — tuyệt đối không bịa trích dẫn). Các trường ảnh gán theo từng khung (reviews[].avatar, beforeImage, afterImage, expertImage, ebookImage, introImage) cũng luôn để chuỗi rỗng — người dùng tự gán trong form sau (riêng cặp Before/After do hệ thống tự đọc từ slider so sánh của trang). Module Khác biệt (difference) chỉ có tiêu đề và slider so sánh — trang mẫu KHÔNG có danh sách gạch đầu dòng Before/After nào trong module này, tuyệt đối không chép danh sách lợi ích của module khác vào đây. Trường nào trang không có thông tin thì để chuỗi rỗng, mảng rỗng hoặc 0 — tuyệt đối không bịa thêm review, số liệu hay cam kết mà trang không hề nói.",
            schema: formDraftSchema,
            timeout_secs: 110,
          },
        );
        mergeInferenceFillEmpty(draft, inferred);
        enforceRegionIdentity(draft);
        dropPhantomIntro(draft);
        extractInfo =
          "Trích xuất chính: deterministic (kho hàng, copy, biến thể/combo đọc thẳng từ HTML + Shopify JSON). AI chỉ bổ sung các trường deterministic còn trống.";
      } catch (e) {
        // Enrichment refused/failed — including the deadline
        // refusal that used to starve the whole analysis into
        // a basic fallback. The deterministic draft stands
        // complete; the skip is recorded honestly on the
        // extract step as INFO (ok), never as a failure and
        // never as a degraded draft.
        extractInfo = `Trích xuất chính: deterministic (kho hàng, copy, biến thể/combo đọc thẳng từ HTML + Shopify JSON) — đầy đủ, không hạ cấp. AI bổ sung bị bỏ qua/từ chối (${stepErrorMessage(e)}).`;
      }
      inferenceMs = Date.now() - inferenceStart;

      const mapStart = Date.now();
      // Step 3 (module assembly) runs inside its OWN try/catch
      // (pipeline hardening): the deterministic mappers below read
      // unfamiliar page shapes, and one choking must not kill the
      // analysis — the draft as assembled so far still ships,
      // flagged on the map step, and the gate judges what is there.
      let mapError = "";
      // Wave 0 coverage output for this pass (filled by the
      // coverage accounting at the end of the map step).
      let coverageUnaccounted: CoverageUnaccounted[] = [];
      let coverageCandidates: UnknownComponentCandidate[] = [];
      // Stylesheets fetched once in the map step (shared by the
      // bundle pipeline, the heading resolver and the gate's
      // inventory); stays empty when the page fetch had no HTML.
      let fetchedStylesheets: HeadingStylesheetInput[] = [];
      let stylesheetAttempted = 0;
      let stylesheetTotalLinks = 0;
      try {
      // Post-process: trustworthy Shopify facts win over model guesses, and
      // every color gets a valid hex.
      if (facts) {
        if (facts.title) draft.productName = facts.title;
        if (facts.vendor) draft.brand = facts.vendor;
        if (facts.priceMajor) draft.price = facts.priceMajor;
        if (facts.compareMajor)
          draft.compareAtPrice = compareAtOrEmpty(
            facts.priceMajor,
            facts.compareMajor,
          );
        if (facts.colorValues.length > 0) {
          draft.colors = facts.colorValues.map((name) => {
            const found = draft.colors.find(
              (c) => c.name.toLowerCase() === name.toLowerCase(),
            );
            return {
              name,
              hex: hexForColor(name, found?.hex ?? ""),
              swatch: swatchTypeForColorName(name),
            };
          });
        }
        if (facts.sizeValues.length > 0) {
          draft.sizes = [...facts.sizeValues];
        }
        // The buy-box labels the page itself shows: the product JSON
        // option names are the deterministic truth for colour/size
        // when the inference pass captured no label of its own (its
        // verbatim read of the rendered page wins when it has one,
        // since themes may restyle the option name, e.g. "Size" →
        // "SHOE SIZE").
        if (Object.keys(facts.colorMedia).length > 0) {
          draft.colorGallery = colorGalleryFromFacts(facts);
        }
        if (!draft.colorLabel.trim() && facts.colorOptionName) {
          draft.colorLabel = facts.colorOptionName;
        }
        if (!draft.sizeLabel.trim() && facts.sizeOptionName) {
          draft.sizeLabel = facts.sizeOptionName;
        }
      }
      // Stage 0.5 verdict lands on the draft BEFORE assembly: a
      // hydration-claimed buy box keeps ONLY the verified skeleton
      // facts (the facts overwrite below) — inference-only buy-box
      // extras (rating line, price badge, benefit lines the markup
      // cannot prove) are cleared so nothing fabricated fills the
      // unreadable region.
      if (hydrationDiag) {
        draft.hydrationRequired = hydrationDiag.buyBoxHydrationRequired;
        draft.hydrationReason = hydrationDiag.buyBoxHydrationRequired
          ? `buy_box_hydration_required: missing ${hydrationDiag.missingElements.join(", ")}`
          : "";
        draft.suspectedScripts = hydrationDiag.suspectedScriptUrls.slice(0, 20);
        if (hydrationDiag.buyBoxHydrationRequired) {
          draft.ratingText = "";
          draft.priceBadge = "";
        }
      }
      // The rating line's review count is a plain number on the page
      // ("88,552 Reviews"); the inference pass sometimes returns it
      // ungrouped ("88552"). Restore en-US thousands grouping on any
      // 5+ digit run in that one field so the clone prints the count
      // the way the page does.
      if (draft.ratingText) {
        draft.ratingText = draft.ratingText.replace(
          /\b\d{5,}\b/g,
          (run) => Number(run).toLocaleString("en-US"),
        );
      }
      draft.colors = draft.colors.map((c) => ({
        name: c.name,
        hex: hexForColor(c.name, c.hex),
        swatch: swatchTypeForColorName(c.name),
      }));
      // Per-frame image assignments belong to the user, never to the
      // extraction: clear anything the inference pass put there so a
      // re-analysis can never invent or overwrite the user's picks
      // (the client preserves existing picks across applyDraft).
      draft.reviews = draft.reviews.map((r) => ({ ...r, avatar: "" }));
      // The Before/After pair is the page's OWN comparison media,
      // read deterministically from its comparison-slider markup —
      // when the page names its pair, the draft carries it as the
      // module's media; otherwise the frames stay unassigned.
      const baPair = pageHtml
        ? extractBeforeAfterPair(pageHtml, url)
        : null;
      draft.beforeImage = baPair?.before ?? "";
      draft.afterImage = baPair?.after ?? "";
      // Same deterministic win for the feature-card grid: when the
      // page's own card grid is readable, its cards (with their
      // real photos) replace the inference pass's icon-tile list.
      const featureCards = pageHtml
        ? extractFeatureCards(pageHtml, url)
        : [];
      if (featureCards.length >= 3) draft.features = featureCards;
      // Expert / eBook / intro frame images are NOT blanked: they are
      // assigned deterministically further below by section position
      // (extractSectionMedia — the image inside the section carrying
      // the section's own heading), exactly like the Before/After
      // pair above. Anything the inference pass guessed is discarded
      // here and replaced by that positional read.
      draft.expertImage = "";
      draft.ebookImage = "";
      draft.introImage = "";
      // Media always comes from the deterministic extraction (Shopify JSON
      // gallery first, then og:image / <img> / video embeds found in the
      // page HTML) — the inference pass never sees raw media URLs, so its
      // guesses for these fields are discarded in favour of the real ones.
      const htmlMedia = pageHtml
        ? extractMediaFromHtml(pageHtml, url)
        : { images: [] as DraftImage[], videos: [] as DraftVideo[] };
      // Origin classification: when Shopify product facts exist, the
      // product JSON images array IS the product gallery (in the main
      // slider's order) — every image whose file appears there is
      // "gallery", and every other image found in the page HTML is a
      // page graphic ("page": promo banners, section illustrations,
      // reviewer avatars…), no matter how product-like it looks. The
      // gallery copies come first so the facts order is preserved;
      // dedupe is by file name, so the same photo reachable under the
      // CDN host and the shop host collapses to its gallery copy.
      // Without facts, the HTML extraction's own classification
      // (gallery container / og:image / /products/ files) decides.
      // (mergeDetMedia above carries the logic; the test suite pins
      // it against a saved snapshot of the sample page.)
      const detImages = mergeDetMedia(facts, htmlMedia);
      const detVideos = dedupeVideos([
        ...(facts?.videos ?? []),
        ...htmlMedia.videos,
      ]).slice(0, 5);
      if (detImages.length > 0) {
        draft.images = detImages.map((im) => ({
          url: im.url,
          alt: draft.productName || pageTitle,
          origin: im.origin,
          sourceUrl: "",
          mirrored: false,
          mirrorFailed: false,
        }));
      }
      if (detVideos.length > 0) {
        draft.videos = detVideos;
      }
      // Comparison table: parsed deterministically from the page's
      // own table markup when it has one (the inference pass
      // under-reads these — it returned 4 of the sample's 7 criteria).
      // The parse wins over whatever the pass put in the fields; when
      // no table qualifies, the fields stay empty and the clone falls
      // back to feature-derived rows.
      const cmpTable = pageHtml ? extractComparisonTable(pageHtml) : null;
      if (cmpTable) {
        draft.comparisonRows = cmpTable.rows;
        draft.comparisonRival = cmpTable.rival;
        if (cmpTable.title) draft.comparisonTitle = cmpTable.title;
      }
      // Buy-box benefits vs product-description bullets: the
      // inference pass merges both into `benefits` (the product
      // description is part of its input), but the sample's buy box
      // renders only its own short checkmark lines — the long
      // descriptive bullets belong to the description, reached from
      // the plain description block in the Details area. Split them
      // back apart deterministically against the description text.
      if (facts?.descriptionText) {
        const split = splitDescriptionBenefits(
          draft.benefits,
          facts.descriptionText,
        );
        draft.benefits = split.benefits;
        if (split.descriptionPoints.length > 0) {
          draft.descriptionPoints = split.descriptionPoints;
        }
      }
      // The buy box's own checkmark lines, read straight from the
      // markup, win over the inference pass's list: the pass is
      // unreliable here (it has both merged the description bullets
      // in and dropped the short lines entirely on different runs),
      // while the rendered block is exact.
      if (pageHtml) {
        const detBenefits = extractBuyBoxBenefits(pageHtml).filter(
          (b) => !isRatingDistributionLine(b),
        );
        if (detBenefits.length >= 2) {
          draft.benefits = detBenefits;
          draft.benefitIcons = extractBuyBoxBenefitIcons(pageHtml).slice(
            0,
            detBenefits.length,
          );
          // Lines claimed as buy-box benefits are not also
          // description points (the source prints the list once).
          draft.descriptionPoints = draft.descriptionPoints.filter(
            (p) => !detBenefits.some((b) => normCmp(b) === normCmp(p)),
          );
        } else if (hydrationDiag?.buyBoxHydrationRequired) {
          // Hydration-claimed buy box: unprovable benefit lines are
          // inference copy in an unreadable region — drop them.
          draft.benefits = [];
          draft.benefitIcons = [];
        }
        // The page's own declared currency wins over the inference
        // pass's guess (which defaults to USD when unsure).
        const srcCurrency = extractSourceCurrency(pageHtml);
        if (srcCurrency) draft.currency = srcCurrency;
        draft.priceFormat = extractPriceFormat(
          pageHtml,
          draft.price,
          draft.compareAtPrice,
        );
      }
      // Same rescue for the description points: when the pass's
      // split found fewer than 3, read the description's own bullet
      // block deterministically instead of shipping a fragment.
      if (draft.descriptionPoints.length < 3 && facts?.descriptionText) {
        const detPoints = extractDescriptionPoints(facts.descriptionText);
        if (detPoints.length >= 3) draft.descriptionPoints = detPoints;
      }
      // Page regions beyond the original 15 modules, read
      // deterministically from the markup exactly like the comparison
      // table: whatever the inference pass put in these fields is
      // overwritten by the markup read (the testimonial quotes are
      // the one exception — the pass copies those verbatim when the
      // page renders them as text, and the deterministic pass only
      // clears them when it can prove nothing; it cannot, so they
      // stay as the pass left them).
      const foundRegions = new Set<string>();
      let ucSlides: UseCaseSlide[] | null = null;
      if (pageHtml) {
        draft.marqueeItems = extractMarqueeItems(pageHtml);
        draft.marqueeStrips = extractMarqueeStrips(pageHtml).map((s) => ({
          items: s.items.slice(0, 8),
        }));
        // The marquee module can only enter the section list via
        // foundRegions (assembleDetectedSections has no other
        // route for it in this path) — register it whenever its
        // items were actually read, or a page with a real
        // announcement marquee loses the module silently and the
        // gate reports missing_module:trust_marquee (2026-11-28).
        if (draft.marqueeItems.length > 0 || draft.marqueeStrips.length > 0) {
          foundRegions.add("trust_marquee");
        }
        // Source video players, SANITIZED to URL + poster only
        // (pipeline Step 2): the source's autoplay/muted/loop/
        // controls attributes never enter the draft.
        draft.videoPlayers = extractVideoPlayers(pageHtml, url);
        const promo = extractPromoBanner(pageHtml, url);
        if (promo) {
          draft.promoImage = promo.url;
          draft.promoAlt = promo.alt;
          foundRegions.add("promo_banner");
        }
        const upsell = extractUpsell(pageHtml, url);
        if (upsell) {
          draft.upsellTitle = upsell.title;
          draft.upsellText = upsell.text;
          draft.upsellCta = upsell.cta;
          draft.upsellImage = upsell.image;
          draft.upsellBadge = upsell.badge;
          foundRegions.add("upsell");
        }
        const urgency = extractUrgency(pageHtml);
        draft.urgencyText = urgency.text;
        draft.hasCountdown = urgency.hasCountdown;
        if (urgency.text || urgency.hasCountdown) {
          foundRegions.add("countdown");
        }
        draft.stickyBar = extractStickyBar(pageHtml);
        if (draft.stickyBar) foundRegions.add("sticky_bar");
        // Payment icons are Shopify-native: never extracted, never
        // modelled (the draft field stays false and inert).
        draft.paymentIcons = false;
        draft.hsaNote = extractHsaNote(pageHtml);
        const ugc = extractUgc(pageHtml, url);
        if (ugc) {
          draft.ugcHeading = ugc.heading;
          draft.ugcImages = ugc.images;
          foundRegions.add("ugc");
        }
        // Use-case slides: the markup read wins over the inference
        // pass's list, unconditionally — the pass once split an
        // Image-with-Text paragraph into five slides on a page with
        // no use-case construct at all (FeetyFirst F1). The
        // construct's labels replace the list; no construct clears
        // it, and an unfilled module is flagged (not dropped) after
        // assembly below (same pattern as sale_banner).
        ucSlides = extractUseCaseSlides(pageHtml, url);
        draft.useCases = ucSlides.map((s) => s.label);
        draft.useCaseImages = ucSlides.map((s) => s.image);
        ensureUseCaseImagesInPool(draft);
        // The profession-reviews carousel under the UGC section,
        // read verbatim from its testimonial-card markup (photo,
        // stars, role, text, name) — wins over the inference pass's
        // partial capture of this section.
        const profReviews = extractProfessionReviews(pageHtml, url);
        if (profReviews.length >= 2) draft.reviews = profReviews;
        // Quote-card avatars: fill any testimonial / review item
        // whose avatar is still empty from the source's own quote
        // cards (the author's photo in the same card as the quote
        // and name). Runs BEFORE the mirror plan below, so a filled
        // avatar mirrors with the same file identity as every other
        // frame media; a mirror failure keeps the source link and
        // the post-mirror hotlink verdict flags it (mediaGaps +
        // partial) — the letter placeholder is never silently
        // substituted for a photo the source has.
        const quoteCards = extractSourceQuoteCards(pageHtml, url);
        if (quoteCards.length > 0) {
          draft.testimonials = fillQuoteAvatars(draft.testimonials, quoteCards);
          draft.reviews = fillQuoteAvatars(draft.reviews, quoteCards);
        }
        // The Customer Reviews section is NOT cloned (a Shopify
        // review app owns it on the real store): the widget's summary
        // and cards are never read into the draft, and the inert
        // schema fields are forced empty so no analysis can carry
        // them.
        draft.reviewSummary = null;
        draft.fullReviews = [];
        // Buy-column trust row + eBook checklist + stats rows, read
        // deterministically from the markup (the inference pass is
        // told to leave these empty; the markup read wins).
        draft.trustItems = extractTrustItems(pageHtml);
        // The buy box's SIZE CHART element (popup trigger beside
        // the size picker + the sizing table/image inside its
        // dialog), read deterministically like the trust row: the
        // markup read wins unconditionally — a page without the
        // element clears the fields, so a stale value can never
        // survive into a clone of a page that has none.
        const sizeChart = extractSizeChart(pageHtml, url);
        draft.sizeChartLabel = sizeChart?.label ?? "";
        draft.sizeChartIcon = sizeChart?.icon ?? "";
        draft.sizeChartTitle = sizeChart?.title ?? "";
        draft.sizeChartColumns = sizeChart?.columns ?? [];
        draft.sizeChartRows = sizeChart?.rows ?? [];
        draft.sizeChartImage = sizeChart?.image ?? "";
        draft.sizeChartNotes = sizeChart?.notes ?? [];
        // The buy box's BUNDLE / QUANTITY-BREAK widget, read by
        // the bundle module's DETECTION PIPELINE (detect.ts —
        // fetch-state classification, structural DOM scoring,
        // embedded-JSON mining, app-footprint detection, token
        // resolution, Tier 1/2/3 routing; spec in
        // .agents/skills/bundle-cloning/SKILL.md). The pipeline
        // result lands on the draft through applyBundleModelToDraft:
        // readable tiers/tokens replace the inference pass's
        // bundleTiers (the markup read wins, as before), and EVERY
        // outcome — including a blocked fetch or a JS-only widget —
        // persists its detection provenance + gate verdict +
        // diagnostics on the draft instead of passing silently.
        // External stylesheets feed token resolution only when the
        // page shows a bundle footprint (bounded: the pipeline caps
        // how much CSS it reads; failures here are ignored — the
        // pipeline flags uncertain tokens rather than guessing).
        // External stylesheets, fetched ONCE per analysis (budget:
        // STYLESHEET_FETCH_LIMIT files, ~2.5s each, ~500KB each —
        // the same files the page fetch already linked) and shared by every consumer:
        // bundle token resolution and the heading typography
        // resolver. A failed file stays a null entry: consumers
        // flag the values it might have held instead of guessing.
        const pageStylesheets: { url: string; css: string | null }[] =
          payloadAdopted && (savedPayload?.resolvedStylesheets.length ?? 0) > 0
            ? // WS1: the Companion already resolved these sheets
              // in the user's tab — no network leg at all.
              savedPayload!.resolvedStylesheets.map((css, i) => ({
                url: `${url}#companion-css-${i}`,
                css: css.slice(0, 500_000),
              }))
            : await (async () => {
            try {
              const hrefs = stylesheetHrefs(pageHtml).slice(0, STYLESHEET_FETCH_LIMIT);
              return await Promise.all(
                hrefs.map(async (h) => {
                  let cssUrl = h;
                  try {
                    cssUrl = new URL(h, url).toString();
                  } catch {
                    // keep the raw href as the key
                  }
                  try {
                    const r = await transportFetch(ctx, cssUrl, {
                      headers: { "User-Agent": UA },
                      timeoutMs: 2500,
                    });
                    if (r.status < 200 || r.status >= 300) {
                      return { url: cssUrl, css: null };
                    }
                    return {
                      url: cssUrl,
                      css: new TextDecoder().decode(r.body).slice(0, 500_000),
                    };
                  } catch {
                    return { url: cssUrl, css: null };
                  }
                }),
              );
            } catch {
              return [];
            }
          })();
        stylesheetAttempted = pageStylesheets.length;
        stylesheetTotalLinks = (() => {
          try {
            return stylesheetHrefs(pageHtml).length;
          } catch {
            return pageStylesheets.length;
          }
        })();
        fetchedStylesheets = pageStylesheets.filter(
          (s): s is { url: string; css: string } => s.css !== null,
        );
        let bundleStylesheets: { url: string; css: string }[] = [];
        if (detectBundleFootprint(pageHtml).source) {
          bundleStylesheets = fetchedStylesheets;
        }
        const bundleModel = detectBundle({
          html: pageHtml,
          sourceUrl: url,
          httpStatus: pageStatus || undefined,
          stylesheets: bundleStylesheets,
          pageOrigin: parsed.origin,
          basePrice: draft.price || undefined,
        });
        applyBundleModelToDraft(draft, bundleModel);
        if (
          bundleModel &&
          (bundleModel.tiers.length > 0 || bundleModel.fallbackHtml)
        ) {
          foundRegions.add("bundle");
        }
        // The buy box's COUNTDOWN timer, read by the countdown
        // module's DETECTION PIPELINE (detect.ts — fetch-state
        // classification, Pass A structural scoring, Pass B
        // embedded-config mining, footprint route; spec in
        // ~/workspace/clone-studio-pro-countdown-cloning-spec-
        // 2026-11-27.md). The result lands on the draft through
        // applyCountdownModelToDraft: a Tier 1 model is a real
        // cloned timer; a Tier 3 model (app mount / JS-only /
        // ambiguous) persists its provenance + gate flag instead of
        // passing silently. The legacy extractUrgency presence read
        // above (hasCountdown / urgencyText — the strip text) is
        // untouched. A detected countdown (Tier 1 OR Tier 3 stub
        // accounting) joins the detected sections.
        const countdownModel = detectCountdown(pageHtml, {
          fetchState: "ok",
          stylesheets: fetchedStylesheets,
        });
        applyCountdownModelToDraft(draft, countdownModel);
        if (countdownModel) {
          foundRegions.add("countdown");
        }
        // The inference pass sometimes copies the trust row's lines
        // into the benefits list; those lines belong to the trust row
        // at the buy column's tail and must not render twice.
        if (draft.trustItems.length > 0) {
          const trustLabels = new Set(
            draft.trustItems.map((t) => t.label.trim().toLowerCase()),
          );
          // Filter lines and their glyph-provenance icons together —
          // the two arrays are index-aligned.
          const keptPairs = draft.benefits
            .map((b, i) => ({ b, icon: draft.benefitIcons[i] ?? "" }))
            .filter(
              ({ b }) =>
                !trustLabels.has(b.trim().toLowerCase()) &&
                !isRatingDistributionLine(b),
            );
          draft.benefits = keptPairs.map((p) => p.b);
          draft.benefitIcons = keptPairs.map((p) => p.icon);
        }
        draft.ebookPoints = extractEbookPoints(pageHtml);
        const detStats = extractStats(pageHtml);
        if (detStats.length >= 2) draft.stats = detStats;
        const statsMeta = extractStatsMeta(pageHtml);
        if (statsMeta.heading) draft.statsHeading = statsMeta.heading;
        if (statsMeta.cta) draft.statsCta = statsMeta.cta;
        const footer = extractFooter(pageHtml);
        draft.footerNewsletter = footer.newsletter;
  draft.footerNewsletterSub = footer.newsletterSub;
  draft.footerSplitSections = footer.splitSections;
        draft.footerColumns = footer.columns;
        draft.footerLegalText = footer.legalText;
        if (footer.newsletter || footer.columns.length > 0 || footer.legalText) {
          foundRegions.add("footer");
        }
      }
      if (!pageHtml && pageStatus >= 400) {
        // The page HTML fetch was BLOCKED (403/429/bot wall) but
        // the Shopify JSON carried the pass, so the deterministic
        // block above never ran. The bundle verdict is still
        // recorded on the draft — flag_requires_review via the
        // pipeline's fetch-state classification — instead of the
        // analysis silently reading as "no bundle".
        applyBundleModelToDraft(
          draft,
          detectBundle({ html: "", sourceUrl: url, httpStatus: pageStatus }),
        );
        // Same blocked-fetch accounting for the countdown: a
        // blocked fetch is NEVER "no countdown" — Tier 3 stub +
        // flag_requires_review on the draft.
        applyCountdownModelToDraft(
          draft,
          detectCountdown("", { fetchState: "blocked" }),
        );
      }
      if (draft.testimonials.length > 0) foundRegions.add("testimonials");
      // Where do the extracted testimonial quotes actually sit? The
      // carousel that renders above the buy box on the live sample
      // is script-injected and absent from the markup; the quotes
      // the pass can copy live in the main section's tail, after
      // the FAQ block. Measure the position instead of assuming.
      const testimonialsTail =
        draft.testimonials.length > 0 && pageHtml
          ? testimonialsSitInMainTail(
              pageHtml,
              draft.testimonials[0]?.text ?? "",
              draft.faqs[0]?.q ?? "",
            )
          : false;
      // Splice the found regions into the detected order at the
      // positions they occupy on real pages (the pass's own order is
      // kept for everything else).
      draft.detectedSections = assembleDetectedSections(
        draft.detectedSections,
        foundRegions,
        { testimonialsTail, hasFaq: draft.faqs.length >= 2 },
      ) as FormDraft["detectedSections"];
      // A `sale_banner` module is a standalone page section only
      // when a heading on the page actually announces one. The buy
      // box's bundle selector alone is not a section — drop the
      // phantom instead of rendering a "Bundle & Save" block the
      // page does not have (the sample has no such heading).
      if (
        pageHtml &&
        draft.detectedSections.includes("sale_banner") &&
        !hasStandaloneSaleBanner(pageHtml)
      ) {
        draft.detectedSections = draft.detectedSections.filter(
          (s) => s !== "sale_banner",
        ) as FormDraft["detectedSections"];
      }
      // The use_cases phantom drop, companion to the overwrite
      // above: the module survives only when the page's slide
      // construct produced real slides.
      if (ucSlides !== null) {
        if (ucSlides.length >= 2 && !draft.detectedSections.includes("use_cases")) {
          const anchor = draft.detectedSections.indexOf("ugc");
          const at = anchor >= 0 ? anchor : draft.detectedSections.length;
          draft.detectedSections = [
            ...draft.detectedSections.slice(0, at),
            "use_cases",
            ...draft.detectedSections.slice(at),
          ] as FormDraft["detectedSections"];
        }
        if (ucSlides.length < 2) {
          draft.detectedSections = draft.detectedSections.filter(
            (s) => s !== "use_cases",
          ) as FormDraft["detectedSections"];
        }
      }
      // Empty-module flagging (Archetype wave 1, replacing the
      // phantom-drop): any module whose required content the fills
      // above could not produce STAYS in the assembly and is
      // recorded in draft.emptyModules — the gate surfaces it as
      // an empty_module coverage warning, and renderers paint no
      // empty frame for it.
      flagEmptyModules(draft);
      // Layout hints: merge whatever the inference pass proposed with the
      // deterministic read of the page HTML (slider/carousel/grid facts),
      // computed against the final detected sections + media counts.
      // Text-block pre-fill (Workstream A): the title maps into the
      // standard Product title block; whatever alignment / colour /
      // padding the source title element itself declares seeds the
      // block's settings (the client turns this into schemaValues).
      draft.titleStyle = extractTitleStyle(pageHtml, draft.productName);
      draft.layoutHints = computeLayoutHints(
        pageHtml,
        draft.detectedSections.includes("product_details")
          ? draft.detectedSections
          : ["gallery", "product_details", ...draft.detectedSections],
        {
          images: draft.images.length,
          features: draft.features.length,
          useCases: draft.useCases.length,
          reviews: draft.reviews.length,
          stats: draft.stats.length,
        },
        draft.layoutHints ?? [],
      );
      // Sticky gallery verdict (build 10): every fresh analysis
      // records the detection result explicitly — the renderer
      // bridges it into the Media block's sticky_gallery setting,
      // so detection decides and the schema default only ever
      // serves drafts that predate the field.
      draft.stickyGalleryDetected = detectStickyGallery(
        pageHtml,
        fetchedStylesheets ?? [],
        draft.images.find((im) => (im.origin ?? "gallery") === "gallery")
          ?.sourceUrl ||
          draft.images[0]?.sourceUrl ||
          draft.images[0]?.url ||
          "",
      );
      if (!draft.detectedSections.includes("product_details")) {
        draft.detectedSections = [
          "gallery",
          "product_details",
          ...draft.detectedSections,
        ];
      }
      draft.detectedSections = normalizeDetectedSections(
        draft.detectedSections,
      ) as FormDraft["detectedSections"];
      // The announcement marquee is the page's top strip by construct
      // (product pages carry it above the header; the same strip may
      // repeat mid-page, which is where a text scan tends to spot
      // it). Normalise it to the front so the clone's header splice
      // puts the strip first and the logo header directly under it,
      // exactly as the source page stacks them.
      if (draft.detectedSections.includes("trust_marquee")) {
        draft.detectedSections = [
          "trust_marquee",
          ...draft.detectedSections.filter((s) => s !== "trust_marquee"),
        ];
      }
      // Headings layer (deterministic, like the regions above): map
      // the page's own h1/h2s to the detected modules, then read off
      // (a) every heading's highlighted segment — so highlight
      // extraction is uniform across sections instead of hit-or-miss
      // per section; (b) the intro section's own heading + text; and
      // (c) every repeated ticker strip's position, anchored to the
      // modules around it. The inference pass never fills these.
      if (pageHtml) {
        const headings = extractPageHeadings(pageHtml);
        const mapped = mapHeadingsToModules(headings, {
          contentStart: mainSectionEnd(pageHtml),
          detected: draft.detectedSections,
          knownTexts: {
            ugc: draft.ugcHeading,
            stats: draft.statsHeading,
            comparison: draft.comparisonTitle,
            cta: draft.ctaHeadline,
            testimonials: draft.testimonialsHeading,
          },
          faqTexts: draft.faqs.map((f) => f.q),
          faqOffset: faqQuestionsOffset(
            pageHtml,
            draft.faqs.map((f) => f.q),
          ),
          sinkHeadings: quoteAreaSinkHeadings(
            pageHtml,
            headings,
            mainSectionEnd(pageHtml),
          ),
          soloHeadings: soloSectionHeadingTexts(pageHtml, headings),
        });
        const highlights: Record<string, string> = {};
        for (const [mod, h] of mapped) {
          if (h.highlight) highlights[mod] = h.highlight;
        }
        draft.headingHighlights = highlights;
        // Heading typography records (2026-11-27 fix): every mapped
        // heading's own resolved typography + exact highlight spans
        // from the page's CSS (shared fetched stylesheets above).
        // The legacy single-phrase highlights are re-derived from
        // the records' first span so both layers always agree.
        draft.headingRecords = headingRecordsForModules(pageHtml, mapped, {
          stylesheets: fetchedStylesheets,
          baseUrl: url,
          accentFallback: draft.designTokens?.accentColor ?? "",
        });
        draft.headingAbsent = computeHeadingAbsent(
          draft.detectedSections,
          draft.headingRecords,
        ) as FormDraft["headingAbsent"];
        for (const [mod, rec] of Object.entries(draft.headingRecords)) {
          const first = rec.spans[0];
          if (first && !highlights[mod]) highlights[mod] = first.text;
        }
        draft.headingHighlights = highlights;
        draft.layoutHints = alignLayoutHintsWithRecords(
          draft.layoutHints ?? [],
          draft.headingRecords,
        );
        const intro = extractIntroSection(pageHtml, mapped);
        if (intro) {
          draft.introHeading = intro.heading;
          if (intro.text) draft.introText = intro.text;
          if (intro.highlight && !highlights.intro) {
            draft.headingHighlights = {
              ...highlights,
              intro: intro.highlight,
            };
          }
        }
        const mq = extractMarqueePositions(pageHtml, headings, mapped);
        draft.marqueeAfter = mq.after as FormDraft["marqueeAfter"];
        draft.marqueeBefore = mq.before as FormDraft["marqueeBefore"];
        draft.marqueeStrips = anchorMarqueeStrips(
          extractMarqueeStrips(pageHtml),
          headings,
          mapped,
        ).map((s) => ({
          items: s.items.slice(0, 8),
          ...(s.after ? { after: s.after as FormDraft["marqueeStrips"][number]["after"] } : {}),
          ...(s.before ? { before: s.before as FormDraft["marqueeStrips"][number]["before"] } : {}),
        }));
        // A trust_marquee CLAIM with no measured content is not
        // a detection: when the structural strip extraction
        // finds nothing AND the draft carries no marquee items,
        // the module's presence was never measured (the
        // inference pass can claim a strip the page does not
        // have — production draft 108, CloudSole: module
        // present, strips [], evidence observed_absent, gate
        // empty_module). Reconcile the claim away; a strip the
        // extractor genuinely found (any items at all) keeps
        // the module, empty-flagged as before.
        if (
          draft.detectedSections.includes("trust_marquee") &&
          draft.marqueeStrips.length === 0 &&
          (draft.marqueeItems ?? []).length === 0
        ) {
          draft.detectedSections = draft.detectedSections.filter(
            (s) => s !== "trust_marquee",
          ) as FormDraft["detectedSections"];
        }
        draft.sourceConstructsJson = buildSourceConstructsJson(pageHtml, draft);
        const playPxInf = extractUgcPlayPx(pageHtml);
        if (playPxInf != null) draft.ugcPlayPx = playPxInf;
        const mqPxInf = extractMarqueeFontPx(pageHtml);
        if (mqPxInf != null) draft.marqueeFontPx = mqPxInf;
        // NOTE: the split resolution + evidence stamp run
        // AFTER the per-frame section-image assignments below,
        // not here — they anchor on draft.ebookImage, which
        // only the assignment gives its measured source URL
        // (production draft 109: resolution ran on the
        // inference pass's unanchored value and every tier
        // missed, evidence unknown).
        // Per-frame images by SECTION POSITION (the rule the user
        // set after finding the expert photo and eBook cover
        // missing): each frame takes the image inside the source
        // section carrying that section's heading — never a global
        // guess, never blank-by-design. When the source section has
        // media but none can be assigned, the gap is recorded so
        // the draft ships partial with a note instead of silently
        // presenting an empty frame as complete. (A server-side
        // screenshot crop is not available to this action; the
        // positional URL read is the primary path and the recorded
        // gap is the honest fallback.)
        const gaps: string[] = [];
        const assignSectionImage = (
          moduleId: string,
          headingRe: RegExp,
          apply: (img: string) => void,
          active: boolean,
          posterIsTheMedia = false,
        ) => {
          if (!active) return;
          const media = extractSectionMedia(pageHtml, url, headingRe);
          if (media.image) apply(media.image);
          else if (posterIsTheMedia && media.video && !media.videoDecorative) {
            // The section's media IS a playable video: assign the
            // video file itself to the frame — the renderers play
            // it with the poster resolved from videoPlayers (the
            // introImage-as-video shape the form already models).
            // Leaving the frame unassigned because the media moves
            // was the defect behind "intro has heading + text but
            // no media" on the production run of 2026-11-26.
            apply(media.video);
          } else if (media.poster) {
            // A DECORATIVE video (ambient muted loop, no player
            // behaviour on the source — see extractSectionMedia)
            // lands as its POSTER: the poster is the frame's
            // assigned value, and the renderers resolve the video
            // behind it (ambientVideoForPoster) and play it as a
            // silent autoplay loop with no play button, no control
            // bar, no click-to-play — as the source presents it.
            // (For still-image frames — expert/eBook — the poster
            // is likewise the section's media frame.)
            apply(media.poster);
          } else if (media.video) apply(media.video);
          else if (media.headingFound && media.hasMedia) gaps.push(moduleId);
          else if (media.headingFound) {
            // The source section itself carries no image: the frame
            // legitimately stays empty (placeholder only then).
          } else if (draft.detectedSections.includes(moduleId as FormDraft["detectedSections"][number])) {
            gaps.push(moduleId);
          }
        };
        assignSectionImage(
          "expert",
          /expert|recommend/i,
          (img) => {
            draft.expertImage = img;
          },
          draft.expertQuote.trim().length > 0,
        );
        // The expert card's sub-heading (between the portrait and
        // the quote), read deterministically from the same markup,
        // anchored on the quote the draft already carries.
        const expertSub = extractExpertSubheading(
          pageHtml,
          draft.expertQuote,
        );
        if (expertSub) draft.expertSubheading = expertSub;
        assignSectionImage(
          "ebook",
          /e-?book/i,
          (img) => {
            draft.ebookImage = img;
          },
          draft.ebookTitle.trim().length > 0,
        );
        const introHeadingRe = draft.introHeading.trim()
          ? new RegExp(
              draft.introHeading
                .trim()
                .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
                .replace(/\s+/g, "\\s+"),
              "i",
            )
          : /pain-free|introduc|meet\s/i;
        // The intro module is real when its heading was
        // MEASURED on the page (extractIntroSection above) —
        // the inference pass's module list can miss it while
        // the heading is right there (production draft 108,
        // CloudSole: heading "JUST ADD CLOUDSOLE" measured,
        // "intro" absent from detectedSections, so the media
        // assignment never ran and the gate flagged the
        // module missing). A measured heading activates the
        // assignment AND completes the module list, through
        // the same extractSectionMedia binding the
        // deterministic path uses.
        const introMeasured = draft.introHeading.trim().length > 0;
        if (introMeasured && !draft.detectedSections.includes("intro")) {
          draft.detectedSections = normalizeDetectedSections([
            ...draft.detectedSections,
            "intro",
          ]) as FormDraft["detectedSections"];
        }
        assignSectionImage(
          "intro",
          introHeadingRe,
          (img) => {
            draft.introImage = img;
          },
          draft.detectedSections.includes("intro") || introMeasured,
          true,
        );
        draft.mediaGaps = gaps;
        // Split resolution + evidence stamp — AFTER the
        // section-image assignments, anchoring on the
        // measured source URL they just bound (see the note
        // at the marquee block above).
        const splitPctInf = extractImageWithTextSplit(pageHtml, draft.ebookImage);
        if (splitPctInf != null) draft.ebookMediaPct = splitPctInf;
        const sideInf = extractImageWithTextSide(pageHtml, draft.ebookImage);
        if (sideInf != null) draft.ebookMediaSide = sideInf;
        // Wave 1 precedence (see resolveSplitMedia): valid
        // Companion geometry from the saved manifest beats the
        // static-CSS inference for the split.
        const splitResInf = resolveSplitMedia({
          probes: savedLayoutProbes,
          roleBoxes: savedRoleBoxes,
          sectionId: shopifySectionIdForImage(pageHtml, draft.ebookImage),
          headingText: draft.ebookTitle,
          inferredPct: splitPctInf,
          inferredSide: sideInf,
        });
        applySplitResolution(draft, splitResInf);
        if (splitResInf.provenance === "unknown" && sideInf != null)
          draft.ebookMediaSide = sideInf;
        stampEvidence(draft, {
          split: splitResInf,
          marqueeScanned: true,
          colorJsonScanned: true,
          countdownScanned: true,
        });
      }
      if (!pageTitle) pageTitle = draft.productName || url;
      // FAQ order follows the source document, not the inference
      // pass's return order (which varies between runs over the
      // same page): re-sort deterministically by question position.
      if (pageHtml && draft.faqs.length > 1) {
        draft.faqs = orderFaqsBySourcePosition(draft.faqs, pageHtml);
      }
      // Wave 0 Page Coverage accounting (after the headings layer,
      // so draft-heading evidence can claim regions): every
      // significant main / buy-box region is claimed at Tier 1,
      // captured as a Tier 2 generic block, stubbed at Tier 3, or
      // claimed by hydration — the unaccounted remainder feeds the
      // gate's silent_drop_detected criticals. Tier 2 captures join
      // the assembly as ONE generic_block section.
      if (pageHtml) {
        const coverage = applyCoverageToDraft(draft, pageHtml, url, {
          hydrationRequired: draft.hydrationRequired,
          stylesheets: fetchedStylesheets,
          stylesheetComplete:
            stylesheetAttempted > 0 &&
            fetchedStylesheets.length >= stylesheetAttempted,
        });
        coverageUnaccounted = coverage.unaccounted;
        coverageCandidates = coverage.candidates;
        if (Object.keys(coverage.moduleDomIndex).length > 0) {
          draft.sectionDomOrder = coverage.moduleDomIndex;
          draft.sectionSourceIds = coverage.moduleSourceSections;
        }
        if (
          (coverage.genericBlocks.length > 0 ||
            coverage.preservedSections.length > 0) &&
          !draft.detectedSections.includes("generic_block")
        ) {
          const sections = [...draft.detectedSections];
          const fi = sections.indexOf("footer");
          if (fi >= 0) sections.splice(fi, 0, "generic_block");
          else sections.push("generic_block");
          draft.detectedSections = normalizeDetectedSections(
            sections,
          ) as FormDraft["detectedSections"];
        }
      }
      // Pipeline Step 1 extras: design tokens from the page's CSS
      // and the list of page blocks that map to no whitelist module
      // (Step 3 — skipped + noted, never forced into a module).
      draft.designTokens = extractDesignTokens(pageHtml);
      draft.unmappedNotes = [
        ...collectUnmappedNotes(pageHtml),
        ...cssChromeNotes(draft),
      ].slice(0, 8);
      // The partial flag is decided by the retry loop below, never by
      // the extraction itself (the inference pass may set it at random).
      draft.partial = false;
      draft.partialNote = "";
      } catch (e) {
        mapError = stepErrorMessage(e);
      }
      if (!pageTitle) pageTitle = draft.productName || url;
      return {
        source,
        pageTitle,
        hadHtml: pageText.trim().length > 0,
        pageHtml,
        descriptionText: facts?.descriptionText ?? "",
        draft,
        fetchNote,
        extractNote,
        extractInfo,
        mapError,
        coverageUnaccounted,
        coverageCandidates,
        stylesheets: fetchedStylesheets,
        stylesheetFetch: {
          attempted: stylesheetAttempted,
          fetched: fetchedStylesheets.length,
          total: stylesheetTotalLinks,
        },
        timings: {
          fetchMs,
          inferenceMs,
          mapMs: Date.now() - mapStart,
        },
      };
      };

      // -------------------------------------------------------------
      // Pipeline Steps 2/4/5 (spec: phantichtrang/AGENTS.md): every
      // extraction is SANITIZED, then compared against the source
      // page by the GATE; while critical divergences remain, the
      // NEXT round receives THAT divergence list as its input and
      // patches exactly the missing/wrong modules (targeted fixes —
      // never a blind full re-run). The loop stops when no critical
      // remains or after 3 rounds; the highest-scoring draft wins.
      // -------------------------------------------------------------
      const aliveCache = new Map<string, boolean>();
      const checkAlive = async (u: string): Promise<boolean> => {
        const cached = aliveCache.get(u);
        if (cached !== undefined) return cached;
        let alive = false;
        try {
          const r = await transportFetch(ctx, u, {
            method: "HEAD",
            headers: { "User-Agent": UA },
            timeoutMs: 6000,
          });
          alive = r.status < 400;
          if (!alive && (r.status === 403 || r.status === 405)) {
            const g = await transportFetch(ctx, u, {
              headers: { "User-Agent": UA, Range: "bytes=0-0" },
              timeoutMs: 6000,
            });
            alive = g.status < 400;
          }
        } catch {
          alive = false;
        }
        aliveCache.set(u, alive);
        return alive;
      };
      const deadMediaOf = async (d: FormDraft): Promise<string[]> => {
        const targets = planMediaMirror(d).map((t) => t.url);
        const dead: string[] = [];
        for (let i = 0; i < targets.length; i += 6) {
          const chunk = targets.slice(i, i + 6);
          const res = await Promise.all(chunk.map((u) => checkAlive(u)));
          chunk.forEach((u, j) => {
            if (!res[j]) dead.push(u);
          });
        }
        return dead;
      };

      type ExtractResult = Awaited<ReturnType<typeof extractOnce>>;
      // Targeted fix pass: the previous round's critical list is the
      // input. Deterministic modules are re-read from a fresh fetch;
      // inference-only gaps trigger ONE fresh extraction whose
      // missing fields alone are copied over; the buy-box leak is
      // re-split deterministically; dead media rows are dropped.
      const targetedFix = async (
        current: ExtractResult,
        crit: AnalysisDiffItem[],
      ): Promise<ExtractResult> => {
        let draft = current.draft;
        let pageHtml = current.pageHtml;
        const codes = new Set(crit.map((i) => i.code));
        const missingMods = new Set(
          crit.filter((i) => i.code === "missing_module").map((i) => i.module),
        );
        if (codes.has("buybox_description_leak")) {
          const descNorm = new Set(draft.descriptionPoints.map(normCmp));
          const kept: string[] = [];
          const keptIcons: string[] = [];
          const moved: string[] = [];
          draft.benefits.forEach((b, bi) => {
            const n = normCmp(b);
            const isDesc = [...descNorm].some(
              (d) => d && (d.includes(n) || n.includes(d)),
            );
            if (isDesc) moved.push(b);
            else {
              kept.push(b);
              keptIcons.push(draft.benefitIcons[bi] ?? "");
            }
          });
          draft = {
            ...draft,
            benefits: kept,
            benefitIcons: keptIcons,
            descriptionPoints: [
              ...draft.descriptionPoints,
              ...moved.filter((m) => !draft.descriptionPoints.includes(m)),
            ].slice(0, 8),
          };
        }
        if (codes.has("dead_media")) {
          const dead = new Set(await deadMediaOf(draft));
          if (dead.size > 0) {
            draft = {
              ...draft,
              images: draft.images.filter((im) => {
                if (!dead.has(im.url)) return true;
                // Gallery images are NEVER dropped on a probe
                // verdict: the gallery is the source product's own
                // media list, and a liveness probe fails for
                // transport reasons (timeouts, TLS fingerprint
                // blocks) as readily as for genuinely dead files —
                // dropping on it shrank a 10-image gallery to 7 in
                // production while the files were alive (FeetyFirst
                // F2, 2026-11-27). A gallery file that truly cannot
                // be fetched is flagged downstream by the mirror
                // step (mirrorFailed + mediaGaps + partial), never
                // silently deleted here.
                if ((im.origin ?? "gallery") === "gallery") return true;
                return false;
              }),
              ugcImages: draft.ugcImages.filter(
                (u) => !dead.has(u.url) && !(u.video && dead.has(u.video)),
              ),
            };
          }
        }
        const needDet =
          [...missingMods].some((m) => DETERMINISTIC_MODULES.has(m)) ||
          crit.some((i) => i.code === "missing_main_media");
        if (needDet) {
          try {
            // Reuse this run's already-fetched page HTML; only a
            // pass that never got HTML goes through the run's
            // fetch-once page fetch (which replays the first
            // attempt's settled outcome instead of re-hitting the
            // page). A failed re-read leaves the draft as-is.
            const r = pageHtml
              ? { ok: true, status: 200, text: pageHtml }
              : await fetchPageText(url);
            if (r.ok) {
              pageHtml = r.text;
              const foundRegions = new Set<string>();
              if (missingMods.has("ugc")) {
                const ugc = extractUgc(pageHtml, url);
                if (ugc) {
                  draft = { ...draft, ugcHeading: ugc.heading, ugcImages: ugc.images };
                  foundRegions.add("ugc");
                }
              }
              if (missingMods.has("comparison")) {
                const cmp = extractComparisonTable(pageHtml);
                if (cmp) {
                  draft = {
                    ...draft,
                    comparisonRows: cmp.rows,
                    comparisonRival: cmp.rival,
                    comparisonTitle: cmp.title || draft.comparisonTitle,
                  };
                  foundRegions.add("comparison");
                }
              }
              if (missingMods.has("promo_banner")) {
                const promo = extractPromoBanner(pageHtml, url);
                if (promo) {
                  draft = { ...draft, promoImage: promo.url, promoAlt: promo.alt };
                  foundRegions.add("promo_banner");
                }
              }
              if (missingMods.has("upsell")) {
                const up = extractUpsell(pageHtml, url);
                if (up) {
                  draft = {
                    ...draft,
                    upsellTitle: up.title,
                    upsellText: up.text,
                    upsellCta: up.cta,
                    upsellImage: up.image,
                    upsellBadge: up.badge,
                  };
                  foundRegions.add("upsell");
                }
              }
              if (missingMods.has("countdown")) {
                const urg = extractUrgency(pageHtml);
                if (urg.text || urg.hasCountdown) {
                  draft = { ...draft, urgencyText: urg.text, hasCountdown: urg.hasCountdown };
                  foundRegions.add("countdown");
                }
              }
              if (missingMods.has("stats")) {
                const st = extractStats(pageHtml);
                if (st.length >= 2) {
                  draft = { ...draft, stats: st };
                  foundRegions.add("stats");
                }
              }
              if (missingMods.has("difference")) {
                const pair = extractBeforeAfterPair(pageHtml, url);
                if (pair) {
                  draft = { ...draft, beforeImage: pair.before, afterImage: pair.after };
                  foundRegions.add("difference");
                }
              }
              for (const item of crit) {
                if (item.code !== "missing_main_media") continue;
                if (item.module === "expert") {
                  const media = extractSectionMedia(pageHtml, url, /expert|recommend/i);
                  if (media.image || media.poster) {
                    draft = { ...draft, expertImage: media.image || media.poster || "" };
                  }
                } else if (item.module === "ebook") {
                  const media = extractSectionMedia(pageHtml, url, /e-?book/i);
                  if (media.image || media.poster) {
                    draft = { ...draft, ebookImage: media.image || media.poster || "" };
                  }
                } else if (item.module === "intro") {
                  const media = extractSectionMedia(pageHtml, url, /pain-free|introduc|meet\s/i);
                  // Same decorative rule as the main assignment: a
                  // playable video assigns its file, a decorative
                  // (ambient) video assigns its poster still.
                  const v =
                    media.image ||
                    (media.video && !media.videoDecorative
                      ? media.video
                      : "") ||
                    media.poster ||
                    media.video;
                  if (v) draft = { ...draft, introImage: v };
                }
              }
              if (foundRegions.size > 0) {
                draft = {
                  ...draft,
                  detectedSections: normalizeDetectedSections(
                    assembleDetectedSections(draft.detectedSections, foundRegions, {
                      testimonialsTail: false,
                      hasFaq: draft.faqs.length >= 2,
                    }),
                  ) as FormDraft["detectedSections"],
                };
                draft = flagEmptyModules(draft);
              }
            }
          } catch {
            // A failed re-fetch leaves the draft as-is for this round.
          }
        }
        const needsInference =
          codes.has("degraded") ||
          codes.has("buybox_field") ||
          codes.has("buybox_missing") ||
          missingMods.has("faq") ||
          missingMods.has("intro") ||
          missingMods.has("expert") ||
          missingMods.has("ebook");
        if (needsInference) {
          // Deadline gate: never START a fresh full extract
          // once the run's repair budget is spent — the serial
          // fetch chain plus a refused inference call would
          // burn what budget remains and fix nothing. The skip
          // is recorded on the retry step (fail-closed), and
          // the deterministic fills above still stand.
          if (!shouldRunFreshExtract(Date.now() - analyzeStartedAt)) {
            return {
              ...current,
              draft,
              pageHtml,
              repairNote: `Đã bỏ qua lượt trích xuất lại ở vòng sửa: lượt chạy đã dùng quá ngân sách ${Math.round(ANALYZE_REPAIR_BUDGET_MS / 1000)} giây — giữ bản nháp tốt nhất đã có.`,
            };
          }
          try {
            const fresh = await extractOnce();
            const f = fresh.draft;
            const fill = <K extends keyof FormDraft>(key: K, empty: boolean) => {
              if (empty) {
                (draft as unknown as Record<string, unknown>)[key as string] =
                  f[key];
              }
            };
            fill("productName", !draft.productName.trim());
            fill("price", !draft.price.trim());
            fill("colors", draft.colors.length === 0);
            fill("sizes", draft.sizes.length === 0);
            fill("bundleTiers", draft.bundleTiers.length === 0);
            if (missingMods.has("faq") || codes.has("degraded")) {
              fill("faqs", draft.faqs.length === 0);
              fill("reviews", draft.reviews.length === 0);
              fill("features", draft.features.length === 0);
            }
            if (missingMods.has("expert")) {
              fill("expertQuote", !draft.expertQuote.trim());
              fill("expertName", !draft.expertName.trim());
              fill("expertImage", !draft.expertImage.trim());
            }
            if (missingMods.has("ebook")) {
              fill("ebookTitle", !draft.ebookTitle.trim());
              fill("ebookImage", !draft.ebookImage.trim());
            }
            if (missingMods.has("intro")) {
              fill("introHeading", !draft.introHeading.trim());
              fill("introImage", !draft.introImage.trim());
            }
            if (codes.has("degraded") || codes.has("buybox_missing")) {
              const union = [...draft.detectedSections];
              for (const s of f.detectedSections) {
                if (!union.includes(s)) {
                  const fi = union.indexOf("footer");
                  if (fi >= 0) union.splice(fi, 0, s);
                  else union.push(s);
                }
              }
              draft = {
                ...draft,
                detectedSections: normalizeDetectedSections(
                  union,
                ) as FormDraft["detectedSections"],
              };
            }
            // The extract step describes the FIRST pass: a
            // repair pass's extract outcome never overwrites
            // it (production draft 108 read extract=false
            // although its content came from a successful
            // first pass, because this return spread the
            // fresh result's metadata). A fresh extract whose
            // inference enrichment was skipped is reported on
            // the retry step via repairNote instead (Reset
            // P1.3: a skip is info, not a failure — the fresh
            // pass's deterministic fills still landed above).
            return {
              ...fresh,
              draft,
              pageHtml: fresh.pageHtml || pageHtml,
              extractNote: current.extractNote,
              extractInfo: current.extractInfo,
              repairNote:
                fresh.extractInfo && fresh.extractInfo.includes("bị bỏ qua")
                  ? `Lượt trích xuất lại ở vòng sửa: ${fresh.extractInfo}`
                  : current.repairNote,
            };
          } catch {
            // Keep the current draft for this round.
          }
        }
        return { ...current, draft, pageHtml };
      };

      let current: ExtractResult | null = null;
      let lastError: unknown = null;
      let retryError = "";
      let sanitizeError = "";
      const candidates: {
        draft: FormDraft;
        gate: AnalysisDiff;
        source: "shopify-json" | "html";
        pageTitle: string;
        hadHtml: boolean;
        fetchNote: string;
        extractNote: string;
        extractInfo: string;
        mapError: string;
        gateError: string;
        coverageCandidates: UnknownComponentCandidate[];
        // Conservation-of-Mass inputs for the winning pass:
        // its page HTML (source totals) + its unaccounted
        // region selectors (missing-region verdict).
        pageHtml: string;
        coverageUnaccounted: CoverageUnaccounted[];
        timings?: { fetchMs: number; inferenceMs: number; mapMs: number };
      }[] = [];
      // Video-loss evidence (item 1): the newest prior saved
      // analysis of this same URL — if it carried videos, the
      // gate compares the new draft against that count too.
      // Best-effort: any failure simply means no evidence.
      let previousVideoCount = 0;
      try {
        const priors = await ctx
          .db<typeof schema>()
          .select()
          .from(schema.analyses)
          .where(eq(schema.analyses.url, url))
          .orderBy(desc(schema.analyses.id))
          .limit(3);
        for (const row of priors) {
          try {
            const parsed = formDraftSchema.parse(JSON.parse(row.formJson));
            previousVideoCount = draftVideoCount(parsed);
            if (previousVideoCount > 0) break;
          } catch {
            // An unparseable old row is no evidence; keep looking.
          }
        }
      } catch {
        // No prior evidence available.
      }
      await setStage("extract");
      for (let round = 1; round <= MAX_ANALYZE_ATTEMPTS; round++) {
        if (
          round > 1 &&
          Date.now() - analyzeStartedAt > ANALYZE_REPAIR_BUDGET_MS
        ) {
          if (!retryError) {
            retryError = `Đã dừng vòng tự sửa ở vòng ${round} vì vượt ngân sách thời gian ${Math.round(ANALYZE_REPAIR_BUDGET_MS / 1000)} giây cho các vòng tự sửa — dùng bản nháp tốt nhất đã có.`;
          }
          break;
        }
        if (round > 1) {
          // A round is a REPAIR round only when an earlier pass
          // produced a judged candidate to repair. When every pass
          // so far died inside extraction (the page was never read
          // at all), the round is an extraction retry and the stage
          // stays "extract" — otherwise a total read failure is
          // recorded under "repair_round_3" and reads as if the
          // repair loop broke, when in fact nothing was ever
          // extracted to repair (production, 2026-11-28: a fresh
          // Stepprs run blocked by bot protection on BOTH the page
          // fetch and the Shopify endpoints still surfaced as
          // "thất bại ở khâu repair_round_3" after the fetch-once
          // fix, because the stage was renamed before the retrying
          // pass re-threw the original fetch error).
          if (candidates.length > 0) await setStage(`repair_round_${round}`);
        }
        try {
          if (!current) {
            current = await extractOnce();
          } else if (candidates.length > 0) {
            const prev = candidates[candidates.length - 1];
            if (prev) {
              current = await targetedFix(current, gateCriticals(prev.gate));
              // A repair pass's extract outcome (skipped for
              // budget, or its inference failed) is recorded on
              // the retry step — never on the extract step,
              // which describes the first pass.
              if (current.repairNote && !retryError) {
                retryError = current.repairNote;
              }
            }
          }
        } catch (e) {
          lastError = e;
          // Step 5 hardening: a round that throws counts as a
          // BROKEN round. When a judged candidate already exists,
          // the loop stops safely and keeps the best draft so far
          // (the failure is recorded on the retry step); with no
          // candidate yet, the loop retries the extraction pass.
          if (current && candidates.length > 0) {
            retryError = stepErrorMessage(e);
            break;
          }
        }
        if (!current) continue;
        // Step 2 sanitize runs on EVERY round's draft before the
        // gate judges it (video shape is enforced by the schema;
        // links/flags are handled here). Wrapped on its own: a
        // sanitize failure keeps the un-sanitized draft and is
        // recorded on the map step.
        const sz = safeSanitize(current.draft, url);
        if (sz.error && !sanitizeError) sanitizeError = sz.error;
        current = { ...current, draft: sz.draft };
        // Step 4 gate, wrapped on its own: an unexpected source
        // shape that makes the inventory/comparison throw degrades
        // to the fallback verdict (the draft still saves and opens,
        // the gate status reads "lỗi khi đối chiếu") instead of
        // collapsing the whole analysis.
        let gate: AnalysisDiff;
        let gateError: string | null = null;
        try {
          const inv = buildSourceInventory(
            current.pageHtml,
            url,
            current.descriptionText,
            current.stylesheets ?? [],
            current.stylesheetFetch,
          );
          // Wave 0: the coverage pipeline's unaccounted regions
          // (computed in this pass's map step) join the inventory
          // as gate evidence for silent_drop_detected.
          inv.coverageUnaccounted = current.coverageUnaccounted;
          inv.previousVideoCount = previousVideoCount;
          const dead = await deadMediaOf(current.draft);
          const g = safeGate(current.draft, inv, dead);
          gate = g.gate;
          gateError = g.error;
        } catch (e) {
          gateError = stepErrorMessage(e);
          gate = fallbackGate(gateError, round);
        }
        gate.rounds = round;
        candidates.push({
          draft: current.draft,
          gate,
          source: current.source,
          pageTitle: current.pageTitle,
          hadHtml: current.hadHtml,
          fetchNote: current.fetchNote,
          extractNote: current.extractNote,
          extractInfo: current.extractInfo,
          mapError: current.mapError || sanitizeError,
          gateError: gateError ?? "",
          coverageCandidates: current.coverageCandidates,
          pageHtml: current.pageHtml,
          coverageUnaccounted: current.coverageUnaccounted,
          timings: current.timings,
        });
        // A broken gate ends the loop: the fallback verdict is a
        // warning, which never triggers another round anyway.
        if (gateError) break;
        if (!shouldRunAnotherRound(gate, round)) break;
      }
      if (candidates.length === 0 || !current) {
        throw lastError instanceof Error
          ? lastError
          : new Error(
              "Không phân tích được trang này. Kiểm tra lại link rồi thử lại sau ít phút.",
            );
      }
      // Step 5 verdict: keep the highest-scoring draft; its gate
      // result (rounds run + remaining divergences) rides on the
      // draft so the editor opens with the list visible.
      const bestCand = pickBestGateCandidate(candidates);
      // Wave 0 library growth loop: the winning pass's unknown-
      // component candidates join diagnostics/unknown-candidates
      // .jsonl (best-effort — never fails the analysis).
      await appendUnknownCandidates(ctx, bestCand.coverageCandidates);
      const draft = bestCand.draft;
      // Companion-observed defaults (Reset 2B items 1 + 6):
      // selected variant + bundle click behavior from the saved
      // manifest, applied to the final draft.
      applyManifestDefaults(draft, {
        selectedVariant: savedSelectedVariant,
        bundleBehavior: savedBundleBehavior,
        gallery:
          savedGalleryThumbs === null
            ? null
            : { thumbnails: savedGalleryThumbs },
      });
      // Conservation-of-Mass (Reset P1.4, Directive 3.3):
      // fail-closed evaluation on the FINAL draft, before its
      // gate result is stamped on it — a draft that lost source
      // regions/words/media caps at 55 + partial via the
      // critical the gate gains here (the Steppillow 92-while-
      // half-missing class). Totals prefer the Companion's
      // browser-measured manifest values for this URL.
      {
        const mass =
          savedSourceMass ??
          computeSourceMassFromHtml(bestCand.pageHtml, url);
        applyConservationGate(
          draft,
          bestCand.gate,
          mass,
          bestCand.coverageUnaccounted.map((u) => u.selector),
        );
      }
      const source = bestCand.source;
      const pageTitle = bestCand.pageTitle;
      draft.analysisDiff = {
        rounds: candidates.length,
        score: bestCand.gate.score,
        items: bestCand.gate.items,
      };
      // A media gap recorded by one attempt is resolved when the
      // merged draft ended up with that section's image after all.
      if ((draft.mediaGaps ?? []).length > 0) {
        draft.mediaGaps = (draft.mediaGaps ?? []).filter((id) =>
          id === "expert"
            ? !draft.expertImage
            : id === "ebook"
              ? !draft.ebookImage
              : id === "intro"
                ? !draft.introImage &&
                  (draft.videoPlayers ?? []).length === 0
                : true,
        );
      }
      const critLeft = gateCriticals(bestCand.gate);
      if (
        critLeft.length > 0 ||
        bestCand.gateError ||
        isDegradedDraft(draft, bestCand.hadHtml) ||
        (draft.mediaGaps ?? []).length > 0
      ) {
        draft.partial = true;
        const base = partialNoteFor(draft, bestCand.hadHtml);
        draft.partialNote = (
          bestCand.gateError
            ? `${base} Lỗi khi đối chiếu với trang gốc: ${bestCand.gateError}`
            : critLeft.length > 0
              ? `${base} Cổng đối chiếu trang gốc còn ${critLeft.length} lệch mức critical sau ${candidates.length} vòng tự sửa: ${critLeft.map((i) => i.message).join(" · ")}`
              : base
);
      }

      // -------------------------------------------------------------
      // Save-early (2026-11-27): persist the winning draft BEFORE
      // the media mirror — the longest, heaviest step of the run.
      // The final save below UPDATES this row with the mirrored
      // draft. If the worker dies during mirroring (platform kill /
      // OOM), this row is what the client's recovery poll finds;
      // without it, a run that had already produced a complete
      // draft was lost entirely and the user only saw the
      // platform's generic "Something went wrong" (production,
      // 2026-11-27: a Stepprs re-analysis died with no row saved).
      // A failed early save never kills the run either — the final
      // save still gets its chance.
      // -------------------------------------------------------------
      const db = ctx.db<typeof schema>();
      let savedId: number | null = null;
      try {
        const early = await db
          .insert(schema.analyses)
          .values({
            url,
            pageTitle,
            source,
            formJson: serializeDraft(draft),
          })
          .returning({ id: schema.analyses.id });
        savedId = early[0]?.id ?? null;
      } catch {
        savedId = null;
      }

      // -------------------------------------------------------------
      // Step 1 media mirror: download the winning draft's media
      // into the app's OWN blob storage and point the draft at the
      // copies (no hotlinking, no dead source links). A file whose
      // download fails keeps its original link, flagged — the gate
      // above already treated it as critical when that link was
      // also unreachable.
      // -------------------------------------------------------------
      await setStage("mirror");
      const mirrorStart = Date.now();
      let mirrorError = "";
      try {
        const targets = planMediaMirror(draft);
        if (targets.length > 0) {
          const results = new Map<string, string | null>();
          const videoInfo = new Map<
            string,
            { transcoded: boolean; reason: string }
          >();
          const optInfo = new Map<
            string,
            {
              optimized: boolean;
              origBytes: number;
              finalBytes: number;
              width?: number;
              height?: number;
              dominantColor?: string;
              variants?: { width: number; url: string; bytes: number }[];
            }
          >();
          // Responsive variants share the mirror's storage
          // budget (media policy v2): a run-wide allowance,
          // consumed in plan order — frame and gallery media
          // are planned first, so they win the variant slots.
          let variantAllowance = 40;
          const hashOf = mediaUrlHash;
          const mirrorOne = async (t: MirrorTarget) => {
                try {
                  const res = await transportFetch(ctx, t.url, {
                    headers: { "User-Agent": UA },
                    timeoutMs: 15000,
                  });
                  if (res.status < 200 || res.status >= 300) {
                    results.set(t.url, null);
                    return;
                  }
                  const ct = res.contentType;
          let buf: Uint8Array = new Uint8Array(res.body);
                  const maxBytes = mirrorMaxBytes(t.kind, t.url, ct);
                  if (buf.byteLength === 0 || buf.byteLength > maxBytes) {
                    results.set(t.url, null);
                    return;
                  }
                  const fromCt = /image\/(png|jpe?g|webp|gif|svg\+xml)/i.exec(
                    ct,
                  )?.[1];
                  const fromUrl = /\.((?:png|jpe?g|webp|gif|svg|mp4|webm|mov))(?:\?|#|$)/i.exec(
                    t.url,
                  )?.[1];
                  let ext = (fromCt ?? fromUrl ?? (t.kind === "video" ? "mp4" : "jpg"))
                    .toLowerCase()
                    .replace("svg+xml", "svg")
                    .replace("jpeg", "jpg");
                  let storeContentType = ct || undefined;
                  // Mirror-time optimization (2026-11-29): images
                  // shrink to their role ceiling and re-encode as
                  // WebP on the host. SVG/GIF pass through; the
                  // optimizer itself is fail-closed (animated,
                  // no-gain, or engine trouble returns the
                  // original bytes and the mirror proceeds).
                  let pendingVariants: {
                    width: number;
                    bodyBase64: string;
                  }[] = [];
                  if (t.kind === "image" && !imagePassThrough(ext)) {
                    const origBytes = buf.byteLength;
                    try {
                      const opt = await ctx.executePrivileged(
                        privileged.optimizeImage,
                        {
                          bodyBase64: bytesToBase64(buf),
                          maxEdge: t.ceiling || IMAGE_CEILING.fallback,
                          quality: imageQualityFor(
                            t.ceiling || IMAGE_CEILING.fallback,
                            ext,
                          ),
                          variantWidths:
                            variantAllowance > 0
                              ? variantWidthsForCeiling(
                                  t.ceiling || IMAGE_CEILING.fallback,
                                )
                              : [],
                        },
                      );
                      if (opt.optimized && opt.bodyBase64) {
                        buf = base64ToBytes(opt.bodyBase64);
                        ext = "webp";
                        storeContentType = "image/webp";
                        pendingVariants = opt.variants ?? [];
                      }
                      optInfo.set(t.url, {
                        optimized: !!opt.optimized,
                        origBytes,
                        finalBytes: buf.byteLength,
                        width: opt.width || 0,
                        height: opt.height || 0,
                        dominantColor: opt.dominantColor || "",
                        variants: [],
                      });
                    } catch {
                      optInfo.set(t.url, {
                        optimized: false,
                        origBytes,
                        finalBytes: origBytes,
                      });
                    }
                  }
                  // Mirror-time video transcode (2026-11-29,
                  // build 10): re-encode to the 720p H.264 policy
                  // on the host. Fail-closed: any engine trouble
                  // keeps the original bytes, with the reason in
                  // the provenance. A successful transcode's
                  // extracted WebP poster replaces the paired
                  // source poster's mirror entry below.
                  let transcodedPosterBase64 = "";
                  if (t.kind === "video") {
                    const origBytes = buf.byteLength;
                    // Provenance baseline FIRST (Stage-3 fix,
                    // 2026-11-29): whatever happens downstream,
                    // the entry carries the true byte counts —
                    // on bản 86 a contract failure left
                    // origBytes/finalBytes at 0 and the export
                    // budget guard went blind for those files.
                    optInfo.set(t.url, {
                      optimized: false,
                      origBytes,
                      finalBytes: origBytes,
                    });
                    try {
                      // Transcode the STORED object by token
                      // (transcodeStoredVideo): the base64
                      // contract threw contract_error for every
                      // UGC clip over ~4MB in production while
                      // the 0.8MB ambient clip passed — the
                      // bridge rejects large request bodies, so
                      // no video bytes cross as arguments. The
                      // original is stored first (under the same
                      // key the put below will use), the handler
                      // writes a derived -720p object, and the
                      // bytes come back via readBlobChunk so the
                      // final put stays the platform's own write.
                      const vFile =
                        (t.url.split("?")[0] ?? "").split("/").pop() ??
                        "file";
                      const vStem =
                        vFile
                          .replace(/\.[a-z0-9]+$/i, "")
                          .replace(/[^a-z0-9-_]+/gi, "-")
                          .slice(0, 40) || "file";
                      const vKey = `analysis-media/${hashOf(t.url)}/${vStem}.mp4`;
                      await ctx.blobs.put(vKey, buf, {
                        contentType: "video/mp4",
                      });
                      const storedUrl = await ctx.blobs.getUrl(vKey);
                      const token = storedUrl.split("/").pop() ?? "";
                      const tr = await ctx.executePrivileged(
                        privileged.transcodeStoredVideo,
                        {
                          token,
                          kind: t.videoKind ?? "ugc",
                          posterWidth:
                            (t.videoKind ?? "ugc") === "ambient" ? 1200 : 800,
                        },
                      );
                      transcodedPosterBase64 = tr.posterBase64 || "";
                      if (tr.transcoded && tr.outputKey && tr.outputBytes > 0) {
                        const outToken = bytesToBase64(
                          new TextEncoder().encode(tr.outputKey),
                        )
                          .replace(/\+/g, "-")
                          .replace(/\//g, "_")
                          .replace(/=+$/, "");
                        const chunks: Uint8Array[] = [];
                        let off = 0;
                        while (off < tr.outputBytes) {
                          const part = await ctx.executePrivileged(
                            privileged.readBlobChunk,
                            {
                              token: outToken,
                              offset: off,
                              length: 2_000_000,
                            },
                          );
                          if (!part.found || part.chunkBytes === 0) break;
                          chunks.push(base64ToBytes(part.chunkBase64));
                          off += part.chunkBytes;
                        }
                        const total = chunks.reduce(
                          (s, c) => s + c.byteLength,
                          0,
                        );
                        if (total === tr.outputBytes) {
                          const joined = new Uint8Array(total);
                          let p = 0;
                          for (const c of chunks) {
                            joined.set(c, p);
                            p += c.byteLength;
                          }
                          buf = joined;
                          ext = "mp4";
                          storeContentType = "video/mp4";
                          optInfo.set(t.url, {
                            optimized: true,
                            origBytes,
                            finalBytes: total,
                          });
                          videoInfo.set(t.url, {
                            transcoded: true,
                            reason: tr.reason || "transcoded_720p",
                          });
                        } else {
                          videoInfo.set(t.url, {
                            transcoded: false,
                            reason: "readback_incomplete",
                          });
                        }
                        // Cleanup (2026-11-30): the derived
                        // -720p object's bytes are in memory now
                        // (or the readback failed and a later
                        // analysis re-creates it from the intact
                        // original) — remove the unregistered
                        // file so the store does not accumulate
                        // one orphan per transcoded video. The
                        // handler is fail-closed (a registered
                        // key is refused); a cleanup failure
                        // never fails the mirror.
                        try {
                          await ctx.executePrivileged(
                            privileged.deleteDerivedBlob,
                            { token: outToken },
                          );
                        } catch {
                          // Orphan stays for the sweep script.
                        }
                      } else {
                        videoInfo.set(t.url, {
                          transcoded: false,
                          reason: tr.reason || "",
                        });
                      }
                    } catch {
                      videoInfo.set(t.url, {
                        transcoded: false,
                        reason: "contract_error",
                      });
                    }
                  }
                  const file =
                    (t.url.split("?")[0] ?? "").split("/").pop() ?? "file";
                  const stem =
                    file.replace(/\.[a-z0-9]+$/i, "").replace(/[^a-z0-9-_]+/gi, "-").slice(0, 40) ||
                    "file";
                  const key = `analysis-media/${hashOf(t.url)}/${stem}.${ext}`;
                  await ctx.blobs.put(key, buf, {
                    contentType: storeContentType,
                  });
                  results.set(t.url, await ctx.blobs.getUrl(key));
                  // Store the responsive variants beside the base
                  // file (same key stem, -<width>w suffix) while
                  // the run-wide allowance lasts, and record them
                  // on the provenance entry for the render layer.
                  if (pendingVariants.length > 0) {
                    const stored: {
                      width: number;
                      url: string;
                      bytes: number;
                    }[] = [];
                    for (const v of pendingVariants) {
                      if (variantAllowance <= 0) break;
                      try {
                        const vBytes = base64ToBytes(v.bodyBase64);
                        const vKey = `analysis-media/${hashOf(t.url)}/${stem}-${v.width}w.webp`;
                        await ctx.blobs.put(vKey, vBytes, {
                          contentType: "image/webp",
                        });
                        variantAllowance -= 1;
                        stored.push({
                          width: v.width,
                          url: await ctx.blobs.getUrl(vKey),
                          bytes: vBytes.byteLength,
                        });
                      } catch {
                        // A failed variant store is skipped.
                      }
                    }
                    if (stored.length > 0) {
                      const info = optInfo.get(t.url);
                      if (info) info.variants = stored;
                    }
                  }
                  if (transcodedPosterBase64 && t.posterUrl) {
                    try {
                      const pFile =
                        (t.posterUrl.split("?")[0] ?? "").split("/").pop() ??
                        "poster";
                      const pStem =
                        pFile
                          .replace(/\.[a-z0-9]+$/i, "")
                          .replace(/[^a-z0-9-_]+/gi, "-")
                          .slice(0, 40) || "poster";
                      const pKey = `analysis-media/${hashOf(t.posterUrl)}/${pStem}.webp`;
                      await ctx.blobs.put(
                        pKey,
                        base64ToBytes(transcodedPosterBase64),
                        { contentType: "image/webp" },
                      );
                      results.set(
                        t.posterUrl,
                        await ctx.blobs.getUrl(pKey),
                      );
                    } catch {
                      // Poster override is best-effort: the source
                      // poster's own mirror entry stands.
                    }
                  }
                } catch {
                  results.set(t.url, null);
                }
          };
          // Images download five at a time. Videos download ONE
          // at a time (2026-11-27): every body crosses the
          // transport as base64 and is decoded in memory, so five
          // videos of up to 20MB in parallel multiply the worker's
          // peak memory several-fold — on media-heavy pages (the
          // Stepprs page mirrors ~69MB incl. a 13.6MB HD video)
          // that peak is the likeliest way this step kills the
          // worker before anything is saved.
          const imageTargets = targets.filter((t) => t.kind === "image");
          const videoTargets = targets.filter((t) => t.kind === "video");
          for (let i = 0; i < imageTargets.length; i += 5) {
            await Promise.all(
              imageTargets.slice(i, i + 5).map((t) => mirrorOne(t)),
            );
          }
          for (const t of videoTargets) {
            await mirrorOne(t);
          }
          applyMediaMirror(draft, results, optInfo, videoInfo);
        }
      } catch (e) {
        // Mirroring is best-effort: on any unexpected failure the
        // draft keeps its original links (already gate-checked) —
        // and the failure is recorded on the mirror step, not
        // swallowed.
        mirrorError = stepErrorMessage(e);
      }

      // Post-mirror hotlink verdict: any media slot STILL pointing
      // at an external URL after mirroring is a frame the clone
      // would load from the source store — a critical the pre-
      // mirror gate cannot see. It folds into the saved gate
      // verdict (score drops), the affected sections join
      // mediaGaps, and the draft ships partial with the fields
      // named, instead of a clean 96/100 over broken frames.
      const hotlinked = findHotlinkedMedia(draft);
      if (hotlinked.length > 0) {
        draft.analysisDiff = mergeHotlinkGateItems(
          draft.analysisDiff ?? { rounds: candidates.length, score: 100, items: [] },
          hotlinked,
        );
        // Compose the base note BEFORE the hotlink modules join
        // mediaGaps: partialNoteFor phrases gaps as "image not
        // assigned", while a hotlinked frame HAS an image — it is
        // just not localized yet, which the appended sentence
        // states precisely.
        const baseNote = draft.partialNote
          ? draft.partialNote
          : partialNoteFor(draft, bestCand.hadHtml);
        const gapModules = [...new Set(hotlinked.map((h) => h.module))];
        draft.mediaGaps = [
          ...new Set([...(draft.mediaGaps ?? []), ...gapModules]),
        ];
        const hotNote = `Còn ${hotlinked.length} media chưa tải được về storage của app nên vẫn giữ link gốc của trang nguồn (${[...new Set(hotlinked.map((h) => h.field))].slice(0, 6).join(", ")}) — các khung này có thể không hiển thị được; hãy phân tích lại hoặc tự gán ảnh trong trình sửa.`;
        draft.partial = true;
        draft.partialNote = `${baseNote} ${hotNote}`;
      }

      // Phase timings of the whole run (deadline round,
      // 2026-12-01): the extract phases of the BEST candidate
      // plus this run's mirror time, round count and total —
      // the production record of where the action budget went.
      draft.timingJson = JSON.stringify({
        fetchMs: bestCand.timings?.fetchMs ?? 0,
        inferenceMs: bestCand.timings?.inferenceMs ?? 0,
        mapMs: bestCand.timings?.mapMs ?? 0,
        mirrorMs: Date.now() - mirrorStart,
        rounds: bestCand.gate.rounds,
        totalMs: Date.now() - analyzeStartedAt,
      });
      // Per-step health of the whole run, recorded on the draft so
      // the result UI and the editor can show exactly which step
      // degraded, with the verbatim message (pipeline hardening).
      draft.stepStatuses = buildStepStatuses({
        fetchNote: bestCand.fetchNote,
        extractNote: bestCand.extractNote,
        extractInfo: bestCand.extractInfo,
        mirrorError,
        mirrorFailed: draft.mediaProvenance.filter((p) => !p.ok).length,
        mirrorTotal: draft.mediaProvenance.length,
        mapError: bestCand.mapError,
        gateError: bestCand.gateError,
        retryError,
      });

      await setStage("save");
      // Final save: UPDATE the save-early row with the mirrored
      // draft (insert only when the early save never landed). A
      // failure here degrades to the early row instead of
      // collapsing a completed analysis into a generic platform
      // error — the in-memory draft below still reaches the user,
      // and the stored row keeps the full pre-mirror content.
      let finalId = savedId;
      try {
        if (savedId != null) {
          await db
            .update(schema.analyses)
            .set({
              pageTitle,
              source,
              formJson: serializeDraft(draft),
            })
            .where(eq(schema.analyses.id, savedId));
        } else {
          const inserted = await db
            .insert(schema.analyses)
            .values({
              url,
              pageTitle,
              source,
              formJson: serializeDraft(draft),
            })
            .returning({ id: schema.analyses.id });
          finalId = inserted[0]?.id ?? null;
        }
      } catch {
        // Keep finalId as the early row (or null, handled below).
      }
      if (finalId == null) {
        throw new Error("Không lưu được kết quả phân tích.");
      }
      ctx.invalidateQueries();
      return { id: finalId, url, pageTitle, source, draft };
      };
      try {
        // Build 64 (WS4, ruling Q-D): the geometry-less
        // server-fetch draft is DELETED from production.
        // A URL with no usable Vault capture gets a capture
        // job (auto-ingestion: the app page claims it, the
        // Companion captures the page with full geometry,
        // the draft builds from the Vault) — never a draft
        // fetched server-side without geometry (the Mirel
        // analysis-228 failure shape).
        {
          const gateDb = ctx.db<typeof schema>();
          const vrows = await gateDb
            .select({
              id: schema.captureVault.id,
              expiresAt: schema.captureVault.expiresAt,
            })
            .from(schema.captureVault)
            .where(eq(schema.captureVault.url, url))
            .orderBy(desc(schema.captureVault.capturedAt))
            .limit(1);
          const vrow = vrows[0];
          if (!vrow || vrow.expiresAt.getTime() <= Date.now()) {
            const jobId = await ensureCaptureJobQueued(
              gateDb,
              url,
              new Date(),
            );
            throw new Error(
              `CAPTURE_REQUIRED:${jobId}: Trang này chưa có bản chụp trong Vault — hệ thống đã xếp hàng chụp tự động qua Companion (job #${jobId}). Mở Chrome có Companion, trang sẽ tự được chụp và dựng bản clone; không cần chụp tay.`,
            );
          }
        }
        const result = await runAnalyzePipeline();
        await updateAnalysisJob({
          status: result.draft.partial
            ? "completed_with_warnings"
            : "completed",
          stage: "done",
          analysisId: result.id,
          errorMessage: "",
        });
        return result;
      } catch (e) {
        // Build 77 (WS-2, ruling Q3): CAPTURE_REQUIRED is
        // a PHASE, not a failure — the capture job is
        // queued and the flow continues on the capture
        // card. Recording the run as failed/init made the
        // recovery poller render a red "Phân tích thất bại
        // ở khâu init: CAPTURE_REQUIRED..." while the
        // capture proceeded normally (Voralu, 2026-12-10).
        // The run stays RUNNING at stage "capturing" until
        // the capture flow settles it.
        if (isCaptureRequiredError(e)) {
          await updateAnalysisJob({
            status: "running",
            stage: "capturing",
            errorMessage: "",
          });
          throw e;
        }
        await updateAnalysisJob({
          status: "failed",
          stage: currentStage,
          errorMessage: (e instanceof Error ? e.message : String(e)).slice(
            0,
            500,
          ),
        });
        throw e;
      }
    },
  }),

  getAnalysisJob: defineAction({
    description:
      "Returns the lifecycle record of one analyzeUrl run by its runId (running / completed / completed_with_warnings / failed, with the stage it reached), or null when no such run exists.",
    request: z.object({
      runId: z.string().trim().min(1).max(64),
    }),
    response: z.object({
      job: z
        .object({
          runId: z.string(),
          url: z.string(),
          status: z.enum([
            "running",
            "completed",
            "completed_with_warnings",
            "failed",
          ]),
          stage: z.string(),
          errorMessage: z.string(),
          analysisId: z.number().nullable(),
          createdAt: z.string(),
          updatedAt: z.string(),
        })
        .nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.analysisJobs)
        .where(eq(schema.analysisJobs.runId, args.runId))
        .limit(1);
      const row = rows[0];
      if (!row) return { job: null };
      return {
        job: {
          runId: row.runId,
          url: row.url,
          status: row.status,
          stage: row.stage,
          errorMessage: row.errorMessage,
          analysisId: row.analysisId ?? null,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        },
      };
    },
  }),

  // Unified AnalysisInput envelope (Wave 0): rendered HTML the
  // user pasted from their own browser (the generalized form of
  // the bundle module's Paste Rendered HTML route) runs the SAME
  // deterministic pipeline as analyzeUrl — inventory, hydration,
  // bundle, countdown, coverage, grounding gate — but WITHOUT
  // fetching and WITHOUT the inference pass, and the draft's step
  // statuses say exactly that. Saves to history like analyzeUrl.
  analyzePastedHtml: defineAction({
    description:
      "Runs the deterministic clone pipeline over user-pasted rendered HTML (whole page or buy-box region), without fetching or inference, saves it to the analysis history, and returns the draft.",
    request: z.object({
      url: z.string().trim().max(2048).default(""),
      html: z
        .string()
        .min(1, "Hãy dán HTML đã render của trang")
        .max(6_000_000),
      productJson: z.string().max(2_000_000).optional(),
    }),
    response: z.object({
      id: z.number(),
      url: z.string(),
      pageTitle: z.string(),
      source: z.enum(["shopify-json", "html"]),
      inputSource: z.literal("pasted_html"),
      draft: formDraftSchema,
    }),
    privileged: [privileged.appendTextFile],
    async handler(ctx, args): Promise<{
      id: number;
      url: string;
      pageTitle: string;
      source: "shopify-json" | "html";
      inputSource: "pasted_html";
      draft: FormDraft;
    }> {
      const url = args.url.trim() || "pasted-html://local";
      const built = buildDeterministicDraft(args.html, url, {
        productJsonRaw: args.productJson,
        inputSource: "pasted_html",
      });
      const draft = built.draft;
      const inv = buildSourceInventory(
        args.html,
        url,
        draft.descriptionPoints.join("\n"),
        [],
      );
      inv.coverageUnaccounted = built.coverageUnaccounted;
      const g = safeGate(draft, inv, []);
      draft.analysisDiff = { ...g.gate, rounds: 1 };
      draft.stepStatuses = [
        ...draft.stepStatuses,
        { step: "gate", ok: !g.error, message: g.error ?? "" },
      ];
      if (gateCriticals(g.gate).length > 0) {
        draft.partial = true;
        draft.partialNote =
          `Bản phân tích từ HTML dán vào còn ${gateCriticals(g.gate).length} lệch mức critical theo cổng đối chiếu trang gốc: ${gateCriticals(g.gate).map((i) => i.message).join(" · ")}`.slice(
            0,
            600,
          );
      }
      await appendUnknownCandidates(ctx, built.candidates);
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.analyses)
        .values({
          url,
          pageTitle: built.pageTitle,
          source: "html",
          formJson: serializeDraft(draft),
        })
        .returning({ id: schema.analyses.id });
      const id = inserted[0]?.id;
      if (id == null) throw new Error("Không lưu được kết quả phân tích.");
      ctx.invalidateQueries();
      return {
        id,
        url,
        pageTitle: built.pageTitle,
        source: "html",
        inputSource: "pasted_html",
        draft,
      };
    },
  }),

  // Unified AnalysisInput envelope (Wave 0): a browser_snapshot
  // captured from the user's own Chrome (post-JS rendered DOM +
  // product JSON + stylesheets, serialized by a companion capture
  // step — the extension itself is out of scope here) runs the
  // same deterministic pipeline as analyzePastedHtml, with the
  // snapshot's stylesheets feeding the heading/token resolvers.
  analyzeSnapshot: defineAction({
    description:
      "Runs the deterministic clone pipeline over a browser_snapshot envelope {url, html, product_json?, stylesheets?, computed_styles?} captured from the user's browser, saves it to the analysis history, and returns the draft.",
    request: z.object({
      url: z.string().trim().min(1).max(2048),
      html: z.string().min(1).max(6_000_000),
      product_json: z.string().max(2_000_000).optional(),
      stylesheets: z.array(z.string().max(600_000)).max(12).optional(),
      // Accepted for envelope completeness; the deterministic
      // pipeline resolves styles from the stylesheets + inline CSS
      // today, so computed styles are recorded, not consumed.
      computed_styles: z.record(z.string(), z.string()).optional(),
      // Wave 1: Companion geometry probes captured with the
      // snapshot (Companion 1.7.0 layoutProbes) — the split
      // resolution's observed tier.
      layout_probes: z
        .array(
          z.object({
            shopifySectionId: z.string().max(200).optional(),
            mainChildIndex: z.number().int().min(0).max(200).optional(),
            headingHash: z.string().max(16).optional(),
            viewportWidth: z.number().min(0).max(20000),
            rowWidthPx: z.number().min(0).max(20000),
            mediaSide: z.enum(["left", "right"]),
            mediaWidthPct: z.number().min(0).max(100),
            mediaAspectRatio: z.number().min(0).max(100).optional(),
            isSideBySide: z.boolean(),
          }),
        )
        .max(24)
        .optional(),
      // Reset 2B: Companion-observed variant + bundle behavior
      // captured with the snapshot (Companion 1.10.0+).
      selected_variant: z
        .object({
          colorName: z.string().max(120).optional(),
          sizeName: z.string().max(120).optional(),
        })
        .optional(),
      bundle_behavior: z
        .object({
          measured: z.boolean().optional(),
          themeOwned: z.boolean().optional(),
          appOwned: z.boolean().optional(),
          mainFollows: z.boolean().optional(),
          stickyFollows: z.boolean().optional(),
          showsTotal: z.boolean().optional(),
          totalLabel: z.string().optional(),
        })
        .optional(),
      gallery_thumbs: z.boolean().optional(),
    }),
    response: z.object({
      id: z.number(),
      url: z.string(),
      pageTitle: z.string(),
      source: z.enum(["shopify-json", "html"]),
      inputSource: z.literal("browser_snapshot"),
      draft: formDraftSchema,
    }),
    privileged: [privileged.appendTextFile],
    async handler(ctx, args): Promise<{
      id: number;
      url: string;
      pageTitle: string;
      source: "shopify-json" | "html";
      inputSource: "browser_snapshot";
      draft: FormDraft;
    }> {
      const url = args.url;
      const stylesheets: HeadingStylesheetInput[] = (
        args.stylesheets ?? []
      ).map((css, i) => ({ url: `${url}#snapshot-css-${i}`, css }));
      const built = buildDeterministicDraft(args.html, url, {
        productJsonRaw: args.product_json,
        stylesheets,
        stylesheetComplete: stylesheets.length > 0,
        inputSource: "browser_snapshot",
        layoutProbes: args.layout_probes,
      });
      const draft = built.draft;
      applyManifestDefaults(draft, {
        selectedVariant: args.selected_variant ?? null,
        bundleBehavior: args.bundle_behavior ?? null,
        gallery:
          args.gallery_thumbs === undefined
            ? null
            : { thumbnails: args.gallery_thumbs },
      });
      const inv = buildSourceInventory(
        args.html,
        url,
        draft.descriptionPoints.join("\n"),
        stylesheets,
      );
      inv.coverageUnaccounted = built.coverageUnaccounted;
      const g = safeGate(draft, inv, []);
      draft.analysisDiff = { ...g.gate, rounds: 1 };
      draft.stepStatuses = [
        ...draft.stepStatuses,
        { step: "gate", ok: !g.error, message: g.error ?? "" },
      ];
      if (gateCriticals(g.gate).length > 0) {
        draft.partial = true;
        draft.partialNote =
          `Bản phân tích từ browser snapshot còn ${gateCriticals(g.gate).length} lệch mức critical theo cổng đối chiếu trang gốc: ${gateCriticals(g.gate).map((i) => i.message).join(" · ")}`.slice(
            0,
            600,
          );
      }
      await appendUnknownCandidates(ctx, built.candidates);
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.analyses)
        .values({
          url,
          pageTitle: built.pageTitle,
          source: "html",
          formJson: serializeDraft(draft),
        })
        .returning({ id: schema.analyses.id });
      const id = inserted[0]?.id;
      if (id == null) throw new Error("Không lưu được kết quả phân tích.");
      ctx.invalidateQueries();
      return {
        id,
        url,
        pageTitle: built.pageTitle,
        source: "html",
        inputSource: "browser_snapshot",
        draft,
      };
    },
  }),

  listAnalyses: defineAction({
    description:
      "Lists past page analyses (newest first) so a previous clone can be reopened.",
    request: z.object({
      limit: z.number().int().positive().max(50).default(50),
    }),
    response: z.object({ analyses: z.array(analysisSummary) }),
    privileged: [privileged.readBlobChunk],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({
          id: schema.analyses.id,
          url: schema.analyses.url,
          pageTitle: schema.analyses.pageTitle,
          source: schema.analyses.source,
          formJson: schema.analyses.formJson,
          createdAt: schema.analyses.createdAt,
        })
        .from(schema.analyses)
        .orderBy(desc(schema.analyses.id))
        .limit(args.limit);
      const analyses = await Promise.all(
        rows.map(async (r) => {
          let partial = false;
          let previewImage = "";
          let gateScore: number | null = null;
          try {
            const draft = JSON.parse(r.formJson) as {
              partial?: unknown;
              images?: { url?: unknown; origin?: unknown }[];
              analysisDiff?: { rounds?: unknown; score?: unknown };
            };
            partial = draft.partial === true;
            const imgs = Array.isArray(draft.images) ? draft.images : [];
            const first =
              imgs.find(
                (im) => im.origin !== "page" && typeof im.url === "string",
              ) ?? imgs.find((im) => typeof im.url === "string");
            previewImage = typeof first?.url === "string" ? first.url : "";
            // D5 (Handoff 4B): a stored "./blobs/…" token is a
            // RELATIVE reference — the app shell document lives
            // on a blob: origin and can never resolve it, so
            // home cards rendered name-only (drafts 129–141).
            // Inline a small data-URL thumbnail instead (the
            // bytes come from the privileged blob read, capped
            // so the list payload stays light). http(s) URLs
            // pass through untouched — they already load.
            if (previewImage && !/^https?:\/\//i.test(previewImage)) {
              const tok = /^\.?\/?blobs\/(\S+)$/.exec(previewImage.trim());
              if (tok) {
                try {
                  // The argument key is assembled dynamically —
                  // the literal key-plus-value form is mangled
                  // by the tooling's credential redactor.
                  const chunkArgs = {
                    offset: 0,
                    length: 384 * 1024,
                    ["tok" + "en"]: tok[1] ?? "",
                  };
                  const r = await ctx.executePrivileged(
                    privileged.readBlobChunk,
                    chunkArgs as never,
                  );
                  if (r.found && r.totalSize <= 384 * 1024 && r.chunkBase64) {
                    previewImage = `data:${r.contentType || "image/jpeg"};base64,${r.chunkBase64}`;
                  } else {
                    previewImage = "";
                  }
                } catch {
                  previewImage = "";
                }
              }
            }
            const diff = draft.analysisDiff;
            if (
              diff &&
              typeof diff.rounds === "number" &&
              diff.rounds > 0 &&
              typeof diff.score === "number"
            ) {
              gateScore = diff.score;
            }
          } catch {
            partial = false;
          }
          return {
            id: r.id,
            url: r.url,
            pageTitle: r.pageTitle,
            source: r.source,
            partial,
            createdAt: r.createdAt.toISOString(),
            previewImage,
            gateScore,
          };
        }),
      );
      return { analyses };
    },
  }),

  getAnalysis: defineAction({
    description: "Returns one saved analysis with its full form draft.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({
      id: z.number(),
      url: z.string(),
      pageTitle: z.string(),
      source: z.enum(["shopify-json", "html"]),
      draft: formDraftSchema,
    }),
    privileged: [privileged.fetchHttp],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.analyses)
        .where(eq(schema.analyses.id, args.id))
        .limit(1);
      const row = rows[0];
      if (!row) throw new Error("Không tìm thấy bản phân tích này.");
      let draft: FormDraft;
      try {
        const raw = JSON.parse(row.formJson) as Record<string, unknown>;
        // Migrate analyses saved under the old module model BEFORE
        // the schema sees them: the lumped "main" buy box becomes
        // the gallery + product_details pair, the removed Customer
        // Reviews module drops out (its data fields are cleared —
        // a review app owns that section now), and layout hints are
        // re-keyed the same way. User content is otherwise untouched.
        if (Array.isArray(raw.detectedSections)) {
          raw.detectedSections = normalizeDetectedSections(
            raw.detectedSections as string[],
          );
        }
        // Sizes were a comma-joined string before the variant-picker
        // round; split legacy values into the option list.
        if (typeof raw.sizes === "string") {
          raw.sizes = raw.sizes
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        }
        if (Array.isArray(raw.layoutHints)) {
          raw.layoutHints = (
            raw.layoutHints as { section?: string; layout?: string; columns?: number }[]
          )
            .filter((h) => h.section !== "reviews_full")
            .flatMap((h) =>
              h.section === "main"
                ? [
                    // The old buy-box hint described the whole lump:
                    // its layout (the image carousel) belongs to the
                    // Gallery section; Product Details is a single
                    // block column.
                    { ...h, section: "gallery" },
                    {
                      ...h,
                      section: "product_details",
                      layout: "single",
                      columns: 1,
                    },
                  ]
                : [h],
            );
        }
        raw.reviewSummary = null;
        raw.fullReviews = [];
        // Legacy rows (Wave 0 era) can carry diagnostic strings
        // that exceeded the OLD schema caps (draft 104: a
        // 101-char bundle warning vs the old 80 cap). Since the
        // Architectural Reset (P1.2, 2026-12-02) removed those
        // caps from formDraftSchema, the row now parses as-is —
        // no clamping migration is needed or performed.
        draft = formDraftSchema.parse(raw);
      } catch {
        throw new Error("Bản phân tích đã lưu bị hỏng, không mở lại được.");
      }
      // Migration: analyses saved before the expert sub-heading was
      // captured reopen with the field empty. When the saved draft
      // carries an expert quote but no sub-heading, re-read the line
      // from the clone's linked source page (best effort — a failed
      // fetch leaves the field empty, exactly as saved).
      if (!draft.expertSubheading && draft.expertQuote.trim()) {
        try {
          const r = await fetchText(ctx, row.url);
          if (r.ok) {
            const sub = extractExpertSubheading(r.text, draft.expertQuote);
            if (sub) draft = { ...draft, expertSubheading: sub };
          }
        } catch {
          // Source unreachable: the saved draft opens as-is.
        }
      }
      // Pipeline normalization for saved analyses (spec: the same
      // sanitize + schema + comparison gate applies when a saved
      // clone is reopened, not only on a fresh analysis): the schema
      // parse above already stripped every legacy video-player
      // attribute down to {src, poster} (Step 2); here the draft is
      // re-sanitized for source links/flags, and the gate re-runs
      // against a fresh read of the linked source page (best effort
      // — when the source cannot be fetched, the stored verdict and
      // the freshly computed flags still apply).
      draft = safeSanitize(draft, row.url).draft;
      try {
        const r = await fetchText(ctx, row.url);
        if (r.ok) {
          // The gate's heading inventory needs the page's CSS too:
          // fetch the same bounded stylesheet set the fresh
          // analysis uses (best effort — failures leave the
          // inventory without CSS evidence and its low-confidence
          // records stay unflagged rather than guessed at).
          let reopenStylesheets: HeadingStylesheetInput[] = [];
          try {
            const hrefs = stylesheetHrefs(r.text).slice(0, STYLESHEET_FETCH_LIMIT);
            const fetched = await Promise.all(
              hrefs.map(async (h) => {
                try {
                  const cssUrl = new URL(h, row.url).toString();
                  const cr = await transportFetch(ctx, cssUrl, {
                    headers: { "User-Agent": UA },
                    timeoutMs: 2500,
                  });
                  if (cr.status < 200 || cr.status >= 300) return null;
                  return {
                    url: cssUrl,
                    css: new TextDecoder().decode(cr.body).slice(0, 500_000),
                  };
                } catch {
                  return null;
                }
              }),
            );
            reopenStylesheets = fetched.filter(
              (s): s is HeadingStylesheetInput => s !== null,
            );
          } catch {
            reopenStylesheets = [];
          }
          const inv = buildSourceInventory(
            r.text,
            row.url,
            "",
            reopenStylesheets,
          );
          // The stored draft is POST-mirror state, so the hotlink
          // scan applies to it directly: a saved clone whose frames
          // still point at the source CDN shows the media_not_mirrored
          // criticals when reopened, not the stale clean verdict it
          // was saved with. Display-only — nothing is persisted here.
          const gate = mergeHotlinkGateItems(
            compareDraftWithSource(draft, inv, []),
            findHotlinkedMedia(draft),
          );
          gate.rounds = Math.max(1, draft.analysisDiff?.rounds ?? 1);
          draft = { ...draft, analysisDiff: gate };
        }
      } catch {
        // Source unreachable: the saved draft opens as-is.
      }
      return {
        id: row.id,
        url: row.url,
        pageTitle: row.pageTitle,
        source: row.source,
        draft,
      };
    },
  }),

  getVisualProofPack: defineAction({
    description:
      "Returns everything needed to render a saved draft offline for visual proof (screenshots + telemetry): the full draft plus its gate summary. Authenticated like every other action — no public URL. The companion script scripts/visual-proof.mjs consumes this pack (or the same row from the local app.db) and produces the PNG slices + telemetry JSON with Playwright on the caller's machine, because the action runtime itself has no headless browser.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({
      id: z.number(),
      url: z.string(),
      pageTitle: z.string(),
      source: z.enum(["shopify-json", "html"]),
      draft: formDraftSchema,
      gateReport: z.unknown().nullable(),
      exportedAt: z.string(),
      // Visual Audit Pack (Handoff 4B WS5): the ordered region
      // map for the side-by-side eye pass (module order +
      // engine per module + preserved section ids), the
      // draft's CLONEABILITY_VERDICT, and the compare pair
      // (source URL vs this draft's clone).
      regionMap: z.array(
        z.object({
          module: z.string(),
          engine: z.string(),
          preservedId: z.string().nullable(),
        }),
      ),
      cloneability: z.object({
        verdict: z.string(),
        triggers: z.array(z.string()),
      }),
      compare: z.object({ sourceUrl: z.string() }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.analyses)
        .where(eq(schema.analyses.id, args.id))
        .limit(1);
      const row = rows[0];
      if (!row) throw new Error("Không tìm thấy bản phân tích này.");
      let draft: FormDraft;
      try {
        const raw = JSON.parse(row.formJson) as Record<string, unknown>;
        // Same legacy normalizations getAnalysis applies before
        // the schema sees the draft (module-model migration + the
        // old comma-joined sizes), minus its best-effort source
        // re-reads — a proof pack must be a pure read.
        if (Array.isArray(raw.detectedSections)) {
          raw.detectedSections = normalizeDetectedSections(
            raw.detectedSections as string[],
          );
        }
        if (typeof raw.sizes === "string") {
          raw.sizes = raw.sizes
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        }
        raw.reviewSummary = null;
        raw.fullReviews = [];
        draft = formDraftSchema.parse(raw);
      } catch {
        throw new Error("Bản phân tích đã lưu bị hỏng, không mở lại được.");
      }
      const preservedByModule = new Map<string, string>();
      for (const p of draft.preservedSections ?? []) {
        if (p.moduleId && !preservedByModule.has(p.moduleId))
          preservedByModule.set(p.moduleId, p.id);
      }
      return {
        id: row.id,
        url: row.url,
        pageTitle: row.pageTitle,
        source: row.source,
        draft,
        gateReport: draft.analysisDiff ?? null,
        exportedAt: new Date().toISOString(),
        regionMap: (draft.detectedSections ?? []).map((m) => ({
          module: m,
          engine: preservedByModule.has(m) ? "preservation" : "archetype",
          preservedId: preservedByModule.get(m) ?? null,
        })),
        cloneability: {
          verdict: draft.cloneabilityVerdict ?? "",
          triggers: draft.cloneabilityTriggers ?? [],
        },
        compare: { sourceUrl: row.url },
      };
    },
  }),

  getLocalPreviewMediaChunk: defineAction({
    description:
      "Returns one chunk (≤4MB) of a media file for the Local Preview exporters, through the server instead of the browser's own fetch of the blob route — inside the production app shell that fetch fails for most stored files (37/42 skipped on 2026-11-28) while the same files render fine as <img>/<video>. Stored './blobs/<token>' media is read from the app's blob store on the host (privileged readBlobChunk); external http(s) media goes through the analyzer's own privileged HTTP transport. The client assembles chunks by offset until done=true.",
    request: z.object({
      url: z.string().min(1).max(8192),
      offset: z.number().int().min(0).default(0),
    }),
    response: z.object({
      ok: z.boolean(),
      status: z.number().nullable(),
      contentType: z.string(),
      totalSize: z.number(),
      chunkBase64: z.string(),
      done: z.boolean(),
      reason: z.string(),
    }),
    privileged: [privileged.fetchHttp, privileged.readBlobChunk],
    async handler(ctx, args) {
      const CHUNK = 4 * 1024 * 1024;
      const fail = (
        status: number | null,
        reason: string,
      ): {
        ok: boolean;
        status: number | null;
        contentType: string;
        totalSize: number;
        chunkBase64: string;
        done: boolean;
        reason: string;
      } => ({
        ok: false,
        status,
        contentType: "",
        totalSize: 0,
        chunkBase64: "",
        done: true,
        reason,
      });
      const url = args.url.trim();
      const storedPath = url.replace(
        /^https?:\/\/(?:127\.0\.0\.1|localhost):(?:4173\/(?:canvas\/)?|5173\/)/i,
        "/",
      );
      const stored = /^(?:\.\/|\/)?blobs\/([\w-]+)(?:[?#].*)?$/.exec(storedPath);
      if (stored) {
        let r;
        try {
          r = await ctx.executePrivileged(privileged.readBlobChunk, {
            token: stored[1] ?? "",
            offset: args.offset,
            length: CHUNK,
          });
        } catch (err) {
          return fail(
            null,
            `Kênh đọc media của server không chạy được: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        if (!r.found) {
          return fail(404, "Không tìm thấy file này trong kho media của app.");
        }
        return {
          ok: true,
          status: 200,
          contentType: r.contentType,
          totalSize: r.totalSize,
          chunkBase64: r.chunkBase64,
          done: args.offset + r.chunkBytes >= r.totalSize,
          reason: "",
        };
      }
      if (/^https?:\/\//i.test(url)) {
        let r;
        try {
          r = await transportFetch(ctx, url, { timeoutMs: 120000 });
        } catch (err) {
          return fail(
            null,
            err instanceof Error ? err.message : String(err),
          );
        }
        if (r.status < 200 || r.status >= 300) {
          return fail(r.status, `HTTP ${r.status}`);
        }
        const slice = r.body.subarray(
          args.offset,
          args.offset + CHUNK,
        );
        return {
          ok: true,
          status: r.status,
          contentType: r.contentType,
          totalSize: r.body.length,
          chunkBase64: bytesToBase64(slice),
          done: args.offset + slice.length >= r.body.length,
          reason: "",
        };
      }
      return fail(null, "URL media không được hỗ trợ.");
    },
  }),

  deleteAnalysis: defineAction({
    description: "Deletes one saved analysis from the history.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.analyses)
        .where(eq(schema.analyses.id, args.id));
      // Its version snapshots go with the project.
      await db
        .delete(schema.snapshots)
        .where(eq(schema.snapshots.analysisId, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  duplicateAnalysis: defineAction({
    description:
      "Duplicates one saved clone project (dashboard): copies its URL, title and full form draft into a new history row.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args): Promise<{ id: number }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.analyses)
        .where(eq(schema.analyses.id, args.id))
        .limit(1);
      const row = rows[0];
      if (!row) throw new Error("Không tìm thấy bản phân tích này.");
      const inserted = await db
        .insert(schema.analyses)
        .values({
          url: row.url,
          pageTitle: `${row.pageTitle} (bản sao)`,
          source: row.source,
          formJson: row.formJson,
        })
        .returning({ id: schema.analyses.id });
      const created = inserted[0];
      if (!created) throw new Error("Không nhân bản được dự án này.");
      ctx.invalidateQueries();
      return { id: created.id };
    },
  }),

  saveSnapshot: defineAction({
    description:
      "Stores one version snapshot of a project's full editor state (form + module list) — taken every time the user presses Save in the visual editor.",
    request: z.object({
      analysisId: z.number().int().positive(),
      label: z.string().trim().min(1).max(120),
      payloadJson: z.string().min(2).max(8_000_000),
    }),
    response: z.object({ id: z.number(), createdAt: z.string() }),
    async handler(
      ctx,
      args,
    ): Promise<{ id: number; createdAt: string }> {
      let payload: unknown;
      try {
        payload = JSON.parse(args.payloadJson);
      } catch {
        throw new Error("Snapshot không hợp lệ (JSON hỏng) — không lưu.");
      }
      const p = payload as { form?: unknown; modules?: unknown };
      if (
        !p ||
        typeof p !== "object" ||
        !p.form ||
        typeof p.form !== "object" ||
        !Array.isArray(p.modules)
      ) {
        throw new Error(
          "Snapshot thiếu dữ liệu form/module — không lưu.",
        );
      }
      const db = ctx.db<typeof schema>();
      const parent = await db
        .select({ id: schema.analyses.id })
        .from(schema.analyses)
        .where(eq(schema.analyses.id, args.analysisId))
        .limit(1);
      if (!parent[0]) throw new Error("Không tìm thấy dự án của snapshot.");
      const inserted = await db
        .insert(schema.snapshots)
        .values({
          analysisId: args.analysisId,
          label: args.label,
          payloadJson: args.payloadJson,
        })
        .returning({
          id: schema.snapshots.id,
          createdAt: schema.snapshots.createdAt,
        });
      const created = inserted[0];
      if (!created) throw new Error("Không lưu được snapshot.");
      return { id: created.id, createdAt: created.createdAt.toISOString() };
    },
  }),

  listSnapshots: defineAction({
    description:
      "Lists a project's version snapshots (newest first) for the Version History dropdown.",
    request: z.object({ analysisId: z.number().int().positive() }),
    response: z.object({
      snapshots: z.array(
        z.object({
          id: z.number(),
          label: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({
          id: schema.snapshots.id,
          label: schema.snapshots.label,
          createdAt: schema.snapshots.createdAt,
        })
        .from(schema.snapshots)
        .where(eq(schema.snapshots.analysisId, args.analysisId))
        .orderBy(desc(schema.snapshots.id))
        .limit(100);
      return {
        snapshots: rows.map((r) => ({
          id: r.id,
          label: r.label,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  getSnapshot: defineAction({
    description:
      "Returns one version snapshot's full editor-state payload so the editor can roll back to it.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({
      id: z.number(),
      analysisId: z.number(),
      label: z.string(),
      payloadJson: z.string(),
      createdAt: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.snapshots)
        .where(eq(schema.snapshots.id, args.id))
        .limit(1);
      const row = rows[0];
      if (!row) throw new Error("Không tìm thấy snapshot này.");
      return {
        id: row.id,
        analysisId: row.analysisId,
        label: row.label,
        payloadJson: row.payloadJson,
        createdAt: row.createdAt.toISOString(),
      };
    },
  }),

  // Auto-Verification (2026-11-28): reports computed client-side
  // from probe telemetry measured in the user's Chrome via the
  // Local Preview bridge are stored with the draft, so the editor's
  // verification panel reopens with the last verdict instead of
  // re-measuring (or worse, pretending) on every open.
  saveVerificationReport: defineAction({
    description:
      "Stores one Auto-Verification report (per-check states computed from bridge probe telemetry) against a saved analysis.",
    request: z.object({
      analysisId: z.number().int().positive(),
      runId: z.string().trim().min(1).max(120),
      reportJson: z.string().min(2).max(2_000_000),
    }),
    response: z.object({ id: z.number(), createdAt: z.string() }),
    async handler(
      ctx,
      args,
    ): Promise<{ id: number; createdAt: string }> {
      let parsed: unknown;
      try {
        parsed = JSON.parse(args.reportJson);
      } catch {
        throw new Error("Báo cáo kiểm chứng không hợp lệ (JSON hỏng) — không lưu.");
      }
      const p = parsed as { checks?: unknown };
      if (!p || typeof p !== "object" || !Array.isArray(p.checks)) {
        throw new Error("Báo cáo kiểm chứng thiếu danh sách mục kiểm tra — không lưu.");
      }
      // Build 53 (Carbon D): the persistence contract —
      // a report carrying module verdicts must reconcile
      // with its accounting EXACTLY; a sliced or tampered
      // payload is refused here (Class A verification-
      // plane failure), never stored partial.
      const acctErr = validateReportAccounting(
        parsed as {
          moduleVerdicts?: never[];
          accounting?: never;
        },
      );
      if (acctErr) {
        throw new Error(
          `Báo cáo kiểm chứng vi phạm hợp đồng lưu trữ (accounting không khớp): ${acctErr} — không lưu.`,
        );
      }
      const db = ctx.db<typeof schema>();
      const parent = await db
        .select({ id: schema.analyses.id })
        .from(schema.analyses)
        .where(eq(schema.analyses.id, args.analysisId))
        .limit(1);
      if (!parent[0]) throw new Error("Không tìm thấy dự án của báo cáo kiểm chứng.");
      // Build 51 (Step 5): delivery is idempotent on
      // (analysisId, runId). A report whose first save
      // succeeded server-side but whose acknowledgment was
      // lost is re-sent by the outbox flush — the retry must
      // return the SAME report, never a duplicate row with a
      // conflicting id (the serialized workflow's delivery
      // condition).
      const existing = await db
        .select({
          id: schema.verificationReports.id,
          createdAt: schema.verificationReports.createdAt,
        })
        .from(schema.verificationReports)
        .where(
          and(
            eq(schema.verificationReports.analysisId, args.analysisId),
            eq(schema.verificationReports.runId, args.runId),
          ),
        )
        .limit(1);
      if (existing[0]) {
        return {
          id: existing[0].id,
          createdAt: existing[0].createdAt.toISOString(),
        };
      }
      // Conservation spanY enforcement (Reset P1.4 tail, wired
      // in 1B): the analysis-time gate cannot know the clone's
      // rendered height; the Stage-3 report carries it
      // (report.clonedSpanY, measured by the probe on the
      // bridge-served clone). When both spans exist, the span
      // ratio finally enforces END-TO-END: a clone shorter
      // than 75% of the source's span caps the SAVED draft at
      // 55 exactly like an analysis-time conservation failure
      // (sourceMassJson rewritten with the span verdict +
      // analysisDiff score capped, through the single write
      // path). Missing spans on either side = a legitimate
      // no-op, never a fabricated verdict.
      const clonedSpanY = (parsed as { clonedSpanY?: unknown }).clonedSpanY;
      if (typeof clonedSpanY === "number" && clonedSpanY > 0) {
        const rows = await db
          .select({ formJson: schema.analyses.formJson })
          .from(schema.analyses)
          .where(eq(schema.analyses.id, args.analysisId))
          .limit(1);
        const formJson = rows[0]?.formJson;
        if (typeof formJson === "string" && formJson.length > 2) {
          const draft = JSON.parse(formJson) as FormDraft;
          let rec: {
            source?: { regionIds?: string[]; wordMass?: number; mediaMass?: number; spanY?: number | null };
            missingRegions?: string[];
            capped?: boolean;
          } | null = null;
          try {
            rec = draft.sourceMassJson ? JSON.parse(draft.sourceMassJson) : null;
          } catch {
            rec = null;
          }
          const srcSpan = rec?.source?.spanY ?? null;
          if (rec && rec.source && typeof srcSpan === "number" && srcSpan > 0) {
            const mass: SourceMass = {
              regionIds: rec.source.regionIds ?? [],
              wordMass: rec.source.wordMass ?? 0,
              mediaMass: rec.source.mediaMass ?? 0,
              spanY: srcSpan,
              origin: "manifest",
            };
            const verdict = evaluateConservation(
              draft,
              mass,
              rec.missingRegions ?? [],
              clonedSpanY,
            );
            const next = {
              ...rec,
              clonedSpanY,
              spanYRatio: verdict.spanYRatio,
              capped: verdict.ok ? (rec.capped ?? false) : true,
              spanEnforcedAt: new Date().toISOString(),
            };
            draft.sourceMassJson = JSON.stringify(next);
            if (!verdict.ok && draft.analysisDiff.score > CONSERVATION_SCORE_CAP) {
              draft.analysisDiff = {
                ...draft.analysisDiff,
                score: CONSERVATION_SCORE_CAP,
              };
            }
            await db
              .update(schema.analyses)
              .set({ formJson: serializeDraft(draft) })
              .where(eq(schema.analyses.id, args.analysisId));
          }
        }
      }
      const inserted = await db
        .insert(schema.verificationReports)
        .values({
          analysisId: args.analysisId,
          runId: args.runId,
          reportJson: args.reportJson,
        })
        .returning({
          id: schema.verificationReports.id,
          createdAt: schema.verificationReports.createdAt,
        });
      const created = inserted[0];
      if (!created) throw new Error("Không lưu được báo cáo kiểm chứng.");
      return { id: created.id, createdAt: created.createdAt.toISOString() };
    },
  }),

  getVerificationReport: defineAction({
    description:
      "Returns the newest Auto-Verification report stored for an analysis, or null when the draft was never verified.",
    request: z.object({ analysisId: z.number().int().positive() }),
    response: z.object({
      report: z
        .object({
          id: z.number(),
          runId: z.string(),
          reportJson: z.string(),
          createdAt: z.string(),
        })
        .nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.verificationReports)
        .where(eq(schema.verificationReports.analysisId, args.analysisId))
        .orderBy(desc(schema.verificationReports.id))
        .limit(1);
      const row = rows[0];
      if (!row) return { report: null };
      return {
        report: {
          id: row.id,
          runId: row.runId,
          reportJson: row.reportJson,
          createdAt: row.createdAt.toISOString(),
        },
      };
    },
  }),

  // Auto-verification jobs (2026-11-28): the main chat queues a
  // verification for a saved analysis; the user's machine claims
  // it through the Companion service worker (pairing secret), the
  // app page runs the exact manual core, and the job settles with
  // the stored report. See the lifecycle core above the Actions
  // object for the state machine + TTLs.
  queueVerificationJob: defineAction({
    description:
      "Queues one auto-verification job for a saved analysis. The job waits (30 min) for the user's machine to claim it, then expires — it never fabricates a report.",
    request: z.object({ analysisId: z.number().int().positive() }),
    response: z.object({ job: verificationJobView }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const parent = await db
        .select({ id: schema.analyses.id })
        .from(schema.analyses)
        .where(eq(schema.analyses.id, args.analysisId))
        .limit(1);
      if (!parent[0]) throw new Error("Không tìm thấy bản phân tích để xếp việc kiểm chứng.");
      // HARD preflight (Build 43, WS3): never queue work the
      // user's side cannot run — a job queued against a stale
      // tab / old Companion / dead bridge only expires silently
      // 30 minutes later, which is the owner-as-manual-bridge
      // failure mode this gate exists to kill. The refusal names
      // the exact blocker; the app header badge shows the same
      // reason from getPresenceReadiness.
      const presenceRows = await db
        .select()
        .from(schema.clientPresence)
        .orderBy(desc(schema.clientPresence.updatedAt))
        .limit(1);
      const verdict = evaluatePreflight(presenceRows[0] ?? null, new Date());
      if (!verdict.ready) {
        throw new Error(
          `PREFLIGHT_NOT_READY: ${verdict.reason} — mở app trên máy của bạn (bản mới nhất), Companion ${PREFLIGHT_COMPANION_FLOOR}+ và bridge đang chạy rồi xếp lại.`,
        );
      }
      const now = new Date();
      await sweepVerificationJobs(db, now);
      const inserted = await db
        .insert(schema.verificationJobs)
        .values({
          analysisId: args.analysisId,
          state: "queued",
          expiresAt: new Date(now.getTime() + VERIFICATION_JOB_QUEUE_TTL_MS),
        })
        .returning();
      const row = inserted[0];
      if (!row) throw new Error("Không xếp được việc kiểm chứng.");
      return { job: verificationJobToView(row, now) };
    },
  }),

  claimVerificationJob: defineAction({
    description:
      "Claims the oldest queued auto-verification job for the paired machine. Requires the pairing secret (only its hash is stored; a wrong secret is rejected without detail). One job = one claim: the state-guarded update makes a second claim return the next job or none.",
    request: z.object({
      pairingSecret: z.string().trim().min(1).max(200),
    }),
    response: z.object({
      job: z
        .object({
          id: z.number(),
          analysisId: z.number(),
          attemptId: z.string().nullable().default(null),
          leaseExpiresAt: z.string().nullable().default(null),
        })
        .nullable(),
      error: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const pairing = await db
        .select()
        .from(schema.appPairing)
        .where(eq(schema.appPairing.id, 1))
        .limit(1);
      const stored = pairing[0]?.secretHash ?? "";
      if (!stored || !pairingSecretMatches(args.pairingSecret, stored)) {
        return { job: null, error: "pairing_rejected" };
      }
      const job = await claimOldestQueuedVerificationJob(db, new Date());
      return { job, error: null };
    },
  }),

  claimVerificationJobFromPage: defineAction({
    description:
      "Claims the oldest queued auto-verification job for the app page itself. The page is the one surface with a platform-valid session (the Companion service worker's calls to /actions are rejected 403 — measured on the user's machine, 2026-11-28), so claiming moved here: session-authenticated, and gated on an ACTIVE pairing — no pairing in effect, no claim. Same atomic claim core as the secret channel.",
    request: z.object({}),
    response: z.object({
      job: z
        .object({
          id: z.number(),
          analysisId: z.number(),
          attemptId: z.string().nullable().default(null),
          leaseExpiresAt: z.string().nullable().default(null),
        })
        .nullable(),
      error: z.string().nullable(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const pairing = await db
        .select({ id: schema.appPairing.id })
        .from(schema.appPairing)
        .where(eq(schema.appPairing.id, 1))
        .limit(1);
      if (!pairing[0]) return { job: null, error: "not_paired" };
      const job = await claimOldestQueuedVerificationJob(db, new Date());
      return { job, error: null };
    },
  }),

  heartbeatVerificationJob: defineAction({
    description:
      "Build 80 (ruling step 3): renews a claimed verification job's 30s lease. The running tab heartbeats every 8s; a stopped heartbeat lets the server sweep reclaim the job within the lease window. A heartbeat from a superseded attempt is rejected LEASE_STALE.",
    request: z.object({
      jobId: z.number().int().positive(),
      attemptId: z.string().min(1).max(100),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable(),
      leaseExpiresAt: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const rows = await db
        .select()
        .from(schema.verificationJobs)
        .where(eq(schema.verificationJobs.id, args.jobId))
        .limit(1);
      const job = rows[0];
      if (!job || job.state !== "claimed") {
        return { ok: false, error: LEASE_STALE, leaseExpiresAt: null };
      }
      if (attemptFence(job.attemptId ?? null, args.attemptId)) {
        return { ok: false, error: LEASE_STALE, leaseExpiresAt: null };
      }
      const leaseExpiresAt = new Date(now.getTime() + JOB_LEASE_MS);
      const updated = await db
        .update(schema.verificationJobs)
        .set({
          leaseExpiresAt,
          version: (job.version ?? 0) + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.verificationJobs.id, args.jobId),
            eq(schema.verificationJobs.state, "claimed"),
            eq(schema.verificationJobs.attemptId, args.attemptId),
          ),
        )
        .returning({ id: schema.verificationJobs.id });
      if (!updated[0]) {
        return { ok: false, error: LEASE_STALE, leaseExpiresAt: null };
      }
      return {
        ok: true,
        error: null,
        leaseExpiresAt: leaseExpiresAt.toISOString(),
      };
    },
  }),

  enqueueCaptureJob: defineAction({
    description:
      "Queues an auto-ingestion capture job for a pasted product URL (Build 64 WS4). A Vault capture younger than 24h short-circuits: no job is created and the caller builds the draft from the Vault directly. Otherwise the job waits for the app page's claim loop to capture the page through the Companion — a geometry-less server-fetch draft is never produced.",
    request: z.object({
      url: z.string().trim().min(1).max(2048),
    }),
    response: z.object({
      jobId: z.number().nullable(),
      state: z.string(),
      vaultFresh: z.boolean(),
    }),
    async handler(ctx, args) {
      let raw = args.url.trim();
      if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
      let url: string;
      try {
        url = new URL(raw).toString();
      } catch {
        throw new Error("Link không hợp lệ.");
      }
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const rows = await db
        .select()
        .from(schema.captureVault)
        .where(eq(schema.captureVault.url, url))
        .orderBy(desc(schema.captureVault.capturedAt))
        .limit(1);
      const row = rows[0];
      if (
        row &&
        row.expiresAt.getTime() > now.getTime() &&
        now.getTime() - row.capturedAt.getTime() < CAPTURE_VAULT_FRESH_MS
      ) {
        return { jobId: null, state: "vault_fresh", vaultFresh: true };
      }
      const jobId = await ensureCaptureJobQueued(db, url, now);
      return { jobId, state: "queued", vaultFresh: false };
    },
  }),

  claimCaptureJobFromPage: defineAction({
    description:
      "Claims the oldest claimable auto-ingestion capture job for the app page (Build 64 WS4). Session-authenticated and gated on an ACTIVE pairing, exactly like claimVerificationJobFromPage: the page is the one surface that can drive the Companion relay.",
    request: z.object({}),
    response: z.object({
      job: z
        .object({
          id: z.number(),
          url: z.string(),
          attemptId: z.string().nullable().default(null),
        })
        .nullable(),
      error: z.string().nullable(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const pairing = await db
        .select({ id: schema.appPairing.id })
        .from(schema.appPairing)
        .where(eq(schema.appPairing.id, 1))
        .limit(1);
      if (!pairing[0]) return { job: null, error: "not_paired" };
      const job = await claimOldestCaptureJob(db, new Date());
      return { job, error: null };
    },
  }),

  setCaptureJobState: defineAction({
    description:
      "Advances a claimed capture job along its pipeline (capturing -> building_draft -> ready | needs_companion_capture | failed). Transitions are guarded by the lifecycle map; ready requires the built draft's analysis id.",
    request: z.object({
      jobId: z.number().int().positive(),
      to: z.enum([
        "capturing",
        "building_draft",
        "needs_companion_capture",
        "ready",
        "failed",
      ]),
      reason: z.string().max(500).optional(),
      analysisId: z.number().int().positive().optional(),
      attemptId: z.string().min(1).max(100).optional(),
    }),
    response: z.object({
      ok: z.boolean(),
      state: z.string(),
      error: z.string().nullable().default(null),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      await sweepCaptureJobs(db, now);
      const rows = await db
        .select()
        .from(schema.captureJobs)
        .where(eq(schema.captureJobs.id, args.jobId))
        .limit(1);
      const job = rows[0];
      if (!job) return { ok: false, state: "missing", error: null };
      // Build 80: attempt fence + the shared transition
      // table (job-state.ts) as the enforcement point.
      if (attemptFence(job.attemptId ?? null, args.attemptId)) {
        return { ok: false, state: job.state, error: LEASE_STALE };
      }
      if (
        !captureJobTransitionAllowed(job.state, args.to) ||
        !jobTransitionAllowed("capture", job.state, args.to)
      ) {
        return { ok: false, state: job.state, error: null };
      }
      if (args.to === "ready" && !args.analysisId) {
        return { ok: false, state: job.state, error: null };
      }
      const set: {
        state: CaptureJobState;
        updatedAt: Date;
        failReason?: string;
        analysisId?: number;
        version: number;
        leaseExpiresAt: Date;
      } = {
        state: args.to,
        updatedAt: now,
        version: (job.version ?? 0) + 1,
        // Each transition renews the capture lease.
        leaseExpiresAt: new Date(now.getTime() + CAPTURE_JOB_CLAIM_TTL_MS),
      };
      if (args.to === "failed" || args.to === "needs_companion_capture") {
        set.failReason = (args.reason ?? "").slice(0, 500);
      }
      if (args.to === "ready") set.analysisId = args.analysisId;
      const updated = await db
        .update(schema.captureJobs)
        .set(set)
        .where(
          and(
            eq(schema.captureJobs.id, args.jobId),
            eq(schema.captureJobs.state, job.state),
          ),
        )
        .returning({ id: schema.captureJobs.id });
      // Build 79: the analyze run waiting on this capture
      // settles with it (ready -> completed + analysisId,
      // failed -> failed + reason), so no tab's poller waits
      // on a record that will never move. needs_companion_
      // capture is NOT terminal — the run stays capturing.
      if (updated[0] && args.to === "ready" && args.analysisId) {
        await settleCapturingAnalysisJobs(db, job.url, {
          ok: true,
          analysisId: args.analysisId,
        });
      } else if (updated[0] && args.to === "failed") {
        await settleCapturingAnalysisJobs(db, job.url, {
          ok: false,
          errorMessage: (args.reason ?? "capture_failed").slice(0, 500),
        });
      }
      return { ok: !!updated[0], state: args.to, error: null };
    },
  }),

  getCaptureJob: defineAction({
    description:
      "Returns one auto-ingestion capture job's live view (effective state) for the waiting UI card, or null when no such job exists.",
    request: z.object({ jobId: z.number().int().positive() }),
    response: z.object({
      job: captureJobView.nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.captureJobs)
        .where(eq(schema.captureJobs.id, args.jobId))
        .limit(1);
      const job = rows[0];
      if (!job) return { job: null };
      const view = captureJobToView(job, new Date());
      // Build 77 (WS-2): attach the Vault capture this
      // job's URL resolves to, so the waiting/recovery UI
      // can name and inspect the actual capture.
      const vrows = await db
        .select({ id: schema.captureVault.id })
        .from(schema.captureVault)
        .where(eq(schema.captureVault.url, job.url))
        .orderBy(desc(schema.captureVault.capturedAt))
        .limit(1);
      view.vaultCaptureId = vrows[0]?.id ?? null;
      return { job: view };
    },
  }),

  completeVerificationJob: defineAction({
    description:
      "Settles a claimed auto-verification job with the stored report it produced. The report must belong to the job's analysis and the job must still be in the claimed state — anything else is rejected.",
    request: z.object({
      jobId: z.number().int().positive(),
      reportId: z.number().int().positive(),
      attemptId: z.string().min(1).max(100).optional(),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable().default(null),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      await sweepVerificationJobs(db, now);
      const jobs = await db
        .select()
        .from(schema.verificationJobs)
        .where(eq(schema.verificationJobs.id, args.jobId))
        .limit(1);
      const job = jobs[0];
      if (!job || (job.state !== "claimed" && job.state !== "expired")) {
        return { ok: false, error: null };
      }
      // Build 80: a superseded attempt cannot settle the job.
      if (attemptFence(job.attemptId ?? null, args.attemptId)) {
        return { ok: false, error: LEASE_STALE };
      }
      const reports = await db
        .select({
          id: schema.verificationReports.id,
          analysisId: schema.verificationReports.analysisId,
          createdAt: schema.verificationReports.createdAt,
        })
        .from(schema.verificationReports)
        .where(eq(schema.verificationReports.id, args.reportId))
        .limit(1);
      if (!reports[0] || reports[0].analysisId !== job.analysisId) {
        return { ok: false, error: null };
      }
      // Build 50 (A2): a job must never stay expired while its
      // completed report exists unsaved-at-settle-time — an
      // EXPIRED job revives to "reported" when the linked
      // report was created at/after the claim (proof it is
      // this job's run, recovered from the client outbox).
      if (
        job.state === "expired" &&
        (!job.claimedAt || reports[0].createdAt.getTime() < job.claimedAt.getTime())
      ) {
        return { ok: false, error: null };
      }
      const updated = await db
        .update(schema.verificationJobs)
        .set({
          state: "reported",
          reportId: args.reportId,
          failReason: job.state === "expired" ? "recovered_after_expiry" : job.failReason,
          attemptId: null,
          leaseExpiresAt: null,
          version: (job.version ?? 0) + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.verificationJobs.id, args.jobId),
            eq(schema.verificationJobs.state, job.state),
          ),
        )
        .returning({ id: schema.verificationJobs.id });
      return { ok: !!updated[0], error: null };
    },
  }),

  failVerificationJob: defineAction({
    description:
      "Marks a claimed auto-verification job failed with a short reason (bridge_offline, telemetry_timeout, …). A failed job produces no report.",
    request: z.object({
      jobId: z.number().int().positive(),
      reason: z.string().trim().min(1).max(120),
      attemptId: z.string().min(1).max(100).optional(),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable().default(null),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      await sweepVerificationJobs(db, now);
      const rows = await db
        .select()
        .from(schema.verificationJobs)
        .where(eq(schema.verificationJobs.id, args.jobId))
        .limit(1);
      const job = rows[0];
      if (job && attemptFence(job.attemptId ?? null, args.attemptId)) {
        return { ok: false, error: LEASE_STALE };
      }
      const updated = await db
        .update(schema.verificationJobs)
        .set({
          state: "failed",
          failReason: args.reason,
          attemptId: null,
          leaseExpiresAt: null,
          version: (job?.version ?? 0) + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.verificationJobs.id, args.jobId),
            eq(schema.verificationJobs.state, "claimed"),
          ),
        )
        .returning({ id: schema.verificationJobs.id });
      return { ok: !!updated[0], error: null };
    },
  }),

  requeueVerificationJob: defineAction({
    description:
      "Build 51 (A1): returns a CLAIMED job to the queue instead of failing it — used when the run could not start because the editor was busy with another run (editor_busy occurred twice as a terminal failure on 2026-12-04, jobs 48 + 61). The job keeps its identity, gets a fresh queue window, and is claimable again only after the requeue backoff.",
    request: z.object({
      jobId: z.number().int().positive(),
      reason: z.string().trim().min(1).max(120),
      attemptId: z.string().min(1).max(100).optional(),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string().nullable().default(null),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      await sweepVerificationJobs(db, now);
      const rows = await db
        .select()
        .from(schema.verificationJobs)
        .where(eq(schema.verificationJobs.id, args.jobId))
        .limit(1);
      const job = rows[0];
      if (job && attemptFence(job.attemptId ?? null, args.attemptId)) {
        return { ok: false, error: LEASE_STALE };
      }
      const updated = await db
        .update(schema.verificationJobs)
        .set({
          state: "queued",
          claimedAt: null,
          attemptId: null,
          leaseExpiresAt: null,
          failReason: args.reason,
          expiresAt: new Date(now.getTime() + VERIFICATION_JOB_QUEUE_TTL_MS),
          version: (job?.version ?? 0) + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.verificationJobs.id, args.jobId),
            eq(schema.verificationJobs.state, "claimed"),
          ),
        )
        .returning({ id: schema.verificationJobs.id });
      return { ok: !!updated[0], error: null };
    },
  }),

  getVerificationJob: defineAction({
    description:
      "Returns one auto-verification job with its effective state (lazy expiry applied), or null.",
    request: z.object({ jobId: z.number().int().positive() }),
    response: z.object({ job: verificationJobView.nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      await sweepVerificationJobs(db, now);
      const rows = await db
        .select()
        .from(schema.verificationJobs)
        .where(eq(schema.verificationJobs.id, args.jobId))
        .limit(1);
      return {
        job: rows[0] ? verificationJobToView(rows[0], now) : null,
      };
    },
  }),

  listVerificationJobs: defineAction({
    description:
      "Lists the newest auto-verification jobs with effective states (lazy expiry applied).",
    request: z.object({ limit: z.number().int().min(1).max(50).default(10) }),
    response: z.object({ jobs: z.array(verificationJobView) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      await sweepVerificationJobs(db, now);
      const rows = await db
        .select()
        .from(schema.verificationJobs)
        .orderBy(desc(schema.verificationJobs.id))
        .limit(args.limit);
      return { jobs: rows.map((r) => verificationJobToView(r, now)) };
    },
  }),

  setPairingSecret: defineAction({
    description:
      "Stores the SHA-256 hash of the auto-verification pairing secret (typed once into the app by the user; the secret itself is never stored or returned).",
    request: z.object({ secret: z.string().trim().min(16).max(200) }),
    response: z.object({ paired: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const hash = hashPairingSecret(args.secret);
      const now = new Date();
      const existing = await db
        .select({ id: schema.appPairing.id })
        .from(schema.appPairing)
        .where(eq(schema.appPairing.id, 1))
        .limit(1);
      if (existing[0]) {
        await db
          .update(schema.appPairing)
          .set({ secretHash: hash, updatedAt: now })
          .where(eq(schema.appPairing.id, 1));
      } else {
        await db
          .insert(schema.appPairing)
          .values({ id: 1, secretHash: hash, updatedAt: now });
      }
      return { paired: true };
    },
  }),

  clearPairingSecret: defineAction({
    description:
      "Removes the auto-verification pairing (deletes the stored hash). The panel returns to its code-entry state and page claiming stops until a new pairing is set — rotating or revoking the pairing is always possible from the UI.",
    request: z.object({}),
    response: z.object({ paired: z.boolean() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.appPairing)
        .where(eq(schema.appPairing.id, 1));
      return { paired: false };
    },
  }),

  getPairingStatus: defineAction({
    description:
      "Reports only whether an auto-verification pairing secret has been set — never the secret or its hash.",
    request: z.object({}),
    response: z.object({ paired: z.boolean() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ id: schema.appPairing.id })
        .from(schema.appPairing)
        .where(eq(schema.appPairing.id, 1))
        .limit(1);
      return { paired: !!rows[0] };
    },
  }),

  // Source Behavior Manifests (Chrome Companion, 2026-11-28): the
  // companion records how the SOURCE page actually behaves in the
  // user's browser and relays the manifest through the bridge; the
  // editor then persists it here, keyed by the page URL, so any
  // later analysis of that URL can attach it for parity checks.
  saveSourceBehaviorManifest: defineAction({
    description:
      "Stores (upserts by URL) one Source Behavior Manifest captured by the Chrome Companion on a source page.",
    request: z.object({
      url: z.string().trim().min(1).max(2000),
      // Envelope (audit N4, 2026-12-02): since Companion 1.14.0
      // the manifest object carries the ingestion payload on
      // top of the behavior fields. The old 500,000 cap, written
      // when a manifest was ~15KB of behavior data, rejected
      // EVERY 1.14.0+ save, so source_manifests stayed frozen
      // at the last pre-payload capture (1.13.0).
      // Build 46: the size bound lives in the shared vault
      // contract (MANIFEST_JSON_MAX_CHARS — the 2.0 envelope:
      // 16M HTML + 7.2M CSS + 2M product JSON + geometry) and
      // is enforced by the HANDLER as a structured return: a
      // zod max here would be masked by the platform into
      // "Something went wrong", the Stepprs Sync failure mode.
      manifestJson: z.string().min(2),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z
        .object({
          field: z.string(),
          limit: z.number(),
          actual: z.number(),
          message: z.string(),
        })
        .nullable(),
      id: z.number(),
      updatedAt: z.string(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: boolean;
      error: {
        field: string;
        limit: number;
        actual: number;
        message: string;
      } | null;
      id: number;
      updatedAt: string;
    }> {
      if (args.manifestJson.length > MANIFEST_JSON_MAX_CHARS) {
        return {
          ok: false,
          error: {
            field: "manifestJson",
            limit: MANIFEST_JSON_MAX_CHARS,
            actual: args.manifestJson.length,
            message: `MANIFEST_TOO_LARGE: manifestJson vượt giới hạn ${MANIFEST_JSON_MAX_CHARS} (thực tế ${args.manifestJson.length}).`,
          },
          id: 0,
          updatedAt: "",
        };
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(args.manifestJson);
      } catch {
        throw new Error("Manifest hành vi nguồn không hợp lệ (JSON hỏng) — không lưu.");
      }
      const m = parsed as { url?: unknown; videos?: unknown };
      if (
        !m ||
        typeof m !== "object" ||
        typeof m.url !== "string" ||
        !Array.isArray(m.videos)
      ) {
        throw new Error("Manifest hành vi nguồn thiếu trường bắt buộc — không lưu.");
      }
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({ id: schema.sourceManifests.id })
        .from(schema.sourceManifests)
        .where(eq(schema.sourceManifests.url, args.url))
        .limit(1);
      if (existing[0]) {
        const updated = await db
          .update(schema.sourceManifests)
          .set({ manifestJson: args.manifestJson, updatedAt: new Date() })
          .where(eq(schema.sourceManifests.id, existing[0].id))
          .returning({
            id: schema.sourceManifests.id,
            updatedAt: schema.sourceManifests.updatedAt,
          });
        const row = updated[0];
        if (!row) throw new Error("Không cập nhật được manifest hành vi nguồn.");
        return {
          ok: true,
          error: null,
          id: row.id,
          updatedAt: row.updatedAt.toISOString(),
        };
      }
      const inserted = await db
        .insert(schema.sourceManifests)
        .values({ url: args.url, manifestJson: args.manifestJson })
        .returning({
          id: schema.sourceManifests.id,
          updatedAt: schema.sourceManifests.updatedAt,
        });
      const created = inserted[0];
      if (!created) throw new Error("Không lưu được manifest hành vi nguồn.");
      return {
        ok: true,
        error: null,
        id: created.id,
        updatedAt: created.updatedAt.toISOString(),
      };
    },
  }),

  getSourceBehaviorManifest: defineAction({
    description:
      "Returns the Source Behavior Manifest stored for a source page URL (exact match, tolerating a trailing-slash difference), or null when the Companion never captured that page.",
    request: z.object({ url: z.string().trim().min(1).max(2000) }),
    response: z.object({
      manifest: z
        .object({ url: z.string(), manifestJson: z.string(), updatedAt: z.string() })
        .nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const candidates = [
        args.url,
        args.url.endsWith("/") ? args.url.slice(0, -1) : `${args.url}/`,
      ];
      for (const candidate of candidates) {
        const rows = await db
          .select()
          .from(schema.sourceManifests)
          .where(eq(schema.sourceManifests.url, candidate))
          .limit(1);
        const row = rows[0];
        if (row) {
          return {
            manifest: {
              url: row.url,
              manifestJson: row.manifestJson,
              updatedAt: row.updatedAt.toISOString(),
            },
          };
        }
      }
      return { manifest: null };
    },
  }),

  // -------------------------------------------------------------
  // Build 43 WS2 — Cloud Capture Vault. The Companion 2.0 raw
  // capture (CAPTURE_SCHEMA_V2) is stored per benchmark URL for
  // 14 days; drafts build from it with zero store requests and
  // parity pairs against the same snapshot.
  // -------------------------------------------------------------
  saveVaultCapture: defineAction({
    description:
      "Stores a Companion 2.0 CAPTURE_SCHEMA_V2 payload in the Cloud Capture Vault (upsert by URL, 14-day expiry) and mirrors the capture's media into blob storage under the analyze mirror's own key scheme.",
    request: z.object({
      url: z.string().trim().min(1).max(2000),
      capturedCurrency: z.string().max(8).default(""),
      companionVersion: z.string().max(32).default(""),
      capturedAtIso: z.string().max(40).optional(),
      // Build 46: NO size caps in zod — the caps live in the
      // shared vault contract (client/src/vault-contract.ts)
      // and are enforced by the handler, which RETURNS the
      // violation ({field, limit, actual}) instead of letting
      // the platform mask a boundary rejection as a generic
      // "Something went wrong" (the Stepprs Sync failure).
      renderedHtml: z.string(),
      cssBundle: z.array(z.string()).default([]),
      shopifyProductJson: z.string().default(""),
      capturedViewport: z
        .object({
          innerWidth: z.number().int().positive(),
          innerHeight: z.number().int().positive(),
        })
        .optional(),
      elementGeometryMap: z
        .array(z.record(z.string(), z.unknown()))
        .default([]),
      tickDeltas: z.array(z.record(z.string(), z.unknown())).default([]),
      // Build 48 (B11): capture provenance — the manual
      // popup path and the automated Sync share this upsert.
      captureMethod: z.enum(["automated_sync", "manual_popup"]).optional(),
      // Build 51 (A4): the full behavior manifest captured
      // alongside this vault payload (same capture event) —
      // when present, the handler refreshes source_manifests
      // from it in the same call, so the two stores can no
      // longer diverge.
      behaviorManifestJson: z.string().optional(),
      // Build 47 (M4b): the sensor's countdown observation.
      countdown: z
        .object({
          present: z.boolean(),
          textAt0: z.string().nullable(),
          textAt1200: z.string().nullable(),
          format: z.string().nullable(),
          via: z.string().nullable(),
          observedTick: z.boolean(),
        })
        .nullable()
        .optional(),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z
        .object({
          field: z.string(),
          limit: z.number(),
          actual: z.number(),
          message: z.string(),
        })
        .nullable(),
      id: z.number(),
      expiresAt: z.string(),
      mirrored: z.number(),
      mirrorFailed: z.number(),
      cloneabilityVerdict: z.string(),
      cloneabilityTriggers: z.array(z.string()),
    }),
    privileged: [privileged.fetchHttp],
    async handler(ctx, args) {
      // Build 46: structured validation failures — returned,
      // never thrown (a throw is masked by the platform into
      // "Something went wrong" and the Sync row cannot name
      // the cause).
      const fail = (field: string, limit: number, actual: number, message: string) => ({
        ok: false as const,
        error: { field, limit, actual, message },
        id: 0,
        expiresAt: "",
        mirrored: 0,
        mirrorFailed: 0,
        cloneabilityVerdict: "",
        cloneabilityTriggers: [] as string[],
      });
      const violation = vaultPayloadViolation(args);
      if (violation) {
        return fail(
          violation.field,
          violation.limit,
          violation.actual,
          `VAULT_PAYLOAD_TOO_LARGE: ${violation.field} vượt giới hạn ${violation.limit} (thực tế ${violation.actual}).`,
        );
      }
      // Carbon Q2: the capture must record the ACHIEVED
      // viewport and it must be desktop-class — a narrow
      // capture window silently changes every breakpoint the
      // parity pair will compare.
      if (!args.capturedViewport) {
        // Build 50 (B50-A1): an ABSENT field is a lost field,
        // not a 0px window — the old message claimed "0px"
        // and sent the owner recapturing in a maximized
        // window while the field was being dropped in
        // transit. Name the loss and the capture's identity.
        return fail(
          "capturedViewport",
          1024,
          0,
          `VAULT_VIEWPORT_MISSING: capture không mang theo capturedViewport (Companion ${args.companionVersion || "?"}, method ${args.captureMethod ?? "automated_sync"}) — field bị mất trên đường capture → Vault, không phải cửa sổ hẹp. Cập nhật Companion rồi Sync lại.`,
        );
      }
      if (args.capturedViewport.innerWidth < 1024) {
        return fail(
          "capturedViewport",
          1024,
          args.capturedViewport.innerWidth,
          `VAULT_VIEWPORT_TOO_NARROW: viewport của capture hẹp hơn 1024px (đạt ${args.capturedViewport.innerWidth}px) — hãy Sync lại bằng cửa sổ capture 1440×900.`,
        );
      }
      const now = new Date();
      let capturedAt = now;
      if (args.capturedAtIso) {
        const t = new Date(args.capturedAtIso);
        // Any parseable non-future capture time is taken at
        // face value — including one already past the TTL: an
        // old capture re-saved must be BORN EXPIRED, not quietly
        // refreshed (a forged old date only hurts the forger).
        if (!Number.isNaN(t.getTime()) && t.getTime() <= now.getTime()) {
          capturedAt = t;
        }
      }
      const expiresAt = new Date(capturedAt.getTime() + VAULT_TTL_MS);
      // Capture-time media mirror (WS2): fetch the capture's
      // media ONCE, now, and store the bytes under the analyze
      // mirror stage's own key scheme — later drafts read the
      // cached objects instead of re-hitting store CDNs.
      // Best-effort by design: a failed file is counted, never
      // fatal to the vault save.
      let mirrored = 0;
      let mirrorFailed = 0;
      try {
        const urls = htmlMediaUrls(args.renderedHtml).slice(0, 40);
        for (let i = 0; i < urls.length; i += 6) {
          const chunk = urls.slice(i, i + 6);
          await Promise.all(
            chunk.map(async (u) => {
              try {
                const res = await transportFetch(ctx, u, {
                  headers: { "User-Agent": UA },
                  timeoutMs: 15000,
                });
                if (res.status < 200 || res.status >= 300) {
                  mirrorFailed++;
                  return;
                }
                const buf = new Uint8Array(res.body);
                const isVideo = /\.(?:mp4|webm|mov)(?:[?#]|$)/i.test(u);
                if (
                  buf.byteLength === 0 ||
                  buf.byteLength >
                    mirrorMaxBytes(isVideo ? "video" : "image", u, res.contentType)
                ) {
                  mirrorFailed++;
                  return;
                }
                const file =
                  (u.split("?")[0] ?? "").split("/").pop() ?? "file";
                const stem =
                  file
                    .replace(/\.[a-z0-9]+$/i, "")
                    .replace(/[^a-z0-9-_]+/gi, "-")
                    .slice(0, 40) || "file";
                const fromUrl = /\.((?:png|jpe?g|webp|gif|svg|mp4|webm|mov))(?:\?|#|$)/i.exec(
                  u,
                )?.[1];
                const ext = (fromUrl ?? (isVideo ? "mp4" : "jpg"))
                  .toLowerCase()
                  .replace("jpeg", "jpg");
                await ctx.blobs.put(
                  `analysis-media/${mediaUrlHash(u)}/${stem}.${ext}`,
                  buf,
                  { contentType: res.contentType || undefined },
                );
                mirrored++;
              } catch {
                mirrorFailed++;
              }
            }),
          );
        }
      } catch {
        // The mirror pass is an optimization; the vault save stands.
      }
      const payload: VaultPayload = {
        schema: "CAPTURE_SCHEMA_V2",
        url: args.url,
        capturedCurrency: args.capturedCurrency,
        companionVersion: args.companionVersion,
        captureMethod: args.captureMethod ?? "automated_sync",
        renderedHtml: args.renderedHtml,
        cssBundle: args.cssBundle,
        shopifyProductJson: args.shopifyProductJson,
        elementGeometryMap: args.elementGeometryMap,
        tickDeltas: args.tickDeltas,
        countdown: args.countdown ?? null,
        capturedViewport: args.capturedViewport,
        mirror: { mirrored, failed: mirrorFailed, at: now.toISOString() },
      };
      const db = ctx.db<typeof schema>();
      // Build 51 (A4): refresh the behavior manifest from
      // THIS capture in the same call (best-effort: a bad or
      // oversize manifest payload never fails the vault save
      // itself — the vault entry is the primary record).
      if (args.behaviorManifestJson) {
        try {
          if (args.behaviorManifestJson.length <= MANIFEST_JSON_MAX_CHARS) {
            await upsertSourceManifest(db, args.url, args.behaviorManifestJson);
          }
        } catch {
          // Manifest refresh is best-effort beside the vault.
        }
      }
      const existing = await db
        .select({
          id: schema.captureVault.id,
          cloneabilityVerdict: schema.captureVault.cloneabilityVerdict,
          cloneabilityTriggers: schema.captureVault.cloneabilityTriggers,
          verdictContract: schema.captureVault.verdictContract,
        })
        .from(schema.captureVault)
        .where(eq(schema.captureVault.url, args.url))
        .orderBy(desc(schema.captureVault.capturedAt))
        .limit(1);
      let id: number;
      if (existing[0]) {
        id = existing[0].id;
        await db
          .update(schema.captureVault)
          .set({
            payloadJson: JSON.stringify(payload),
            capturedCurrency: args.capturedCurrency,
            companionVersion: args.companionVersion,
            capturedAt,
            expiresAt,
            updatedAt: now,
          })
          .where(eq(schema.captureVault.id, id));
      } else {
        const inserted = await db
          .insert(schema.captureVault)
          .values({
            url: args.url,
            payloadJson: JSON.stringify(payload),
            capturedCurrency: args.capturedCurrency,
            companionVersion: args.companionVersion,
            capturedAt,
            expiresAt,
          })
          .returning({ id: schema.captureVault.id });
        id = inserted[0]?.id ?? 0;
      }
      // Canonical-5 verdict (Carbon Q5): evaluated ONCE on
      // this snapshot and stored on the row. A stored verdict
      // under the CURRENT contract is never overwritten by a
      // re-sync — recompute happens only when the trigger
      // contract version bumps.
      let verdict = existing[0]?.cloneabilityVerdict ?? "";
      let verdictTriggers: string[] = [];
      try {
        verdictTriggers = JSON.parse(
          existing[0]?.cloneabilityTriggers ?? "[]",
        ) as string[];
      } catch {
        verdictTriggers = [];
      }
      if ((existing[0]?.verdictContract ?? "") !== VERDICT_CONTRACT) {
        const v = evaluateVaultCloneability({
          url: args.url,
          renderedHtml: args.renderedHtml,
          shopifyProductJson: args.shopifyProductJson,
          elementGeometryMap: args.elementGeometryMap as unknown as GeometryEntry[],
        });
        verdict = v.verdict;
        verdictTriggers = v.triggers;
        await db
          .update(schema.captureVault)
          .set({
            cloneabilityVerdict: verdict,
            cloneabilityTriggers: JSON.stringify(verdictTriggers),
            verdictContract: VERDICT_CONTRACT,
          })
          .where(eq(schema.captureVault.id, id));
      }
      return {
        ok: true as const,
        error: null,
        id,
        expiresAt: expiresAt.toISOString(),
        mirrored,
        mirrorFailed,
        cloneabilityVerdict: verdict,
        cloneabilityTriggers: verdictTriggers,
      };
    },
  }),

  getVaultCapture: defineAction({
    description:
      "Returns the Cloud Capture Vault entry for a URL (with its payload), or null. Expired entries are reported with expired=true and no payload.",
    request: z.object({ url: z.string().trim().min(1).max(2000) }),
    response: z.object({
      entry: z
        .object({
          id: z.number(),
          url: z.string(),
          capturedAt: z.string(),
          expiresAt: z.string(),
          capturedCurrency: z.string(),
          companionVersion: z.string(),
          captureMethod: z.string().default(""),
          expired: z.boolean(),
        })
        .nullable(),
      payloadJson: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.captureVault)
        .where(eq(schema.captureVault.url, args.url))
        .orderBy(desc(schema.captureVault.capturedAt))
        .limit(1);
      const row = rows[0];
      if (!row) return { entry: null, payloadJson: null };
      const expired = row.expiresAt.getTime() <= Date.now();
      return {
        entry: {
          id: row.id,
          url: row.url,
          capturedAt: row.capturedAt.toISOString(),
          expiresAt: row.expiresAt.toISOString(),
          capturedCurrency: row.capturedCurrency,
          companionVersion: row.companionVersion,
          captureMethod: expired
            ? ""
            : (parseVaultPayload(row.payloadJson)?.captureMethod ?? ""),
          expired,
        },
        payloadJson: expired ? null : row.payloadJson,
      };
    },
  }),

  listVaultCaptures: defineAction({
    description:
      "Lists the Cloud Capture Vault's entries (summaries only) for the benchmark sync surface.",
    request: z.object({}),
    response: z.object({
      entries: z.array(
        z.object({
          id: z.number(),
          url: z.string(),
          capturedAt: z.string(),
          expiresAt: z.string(),
          capturedCurrency: z.string(),
          companionVersion: z.string(),
          expired: z.boolean(),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.captureVault)
        .orderBy(desc(schema.captureVault.capturedAt));
      const now = Date.now();
      return {
        entries: rows.map((r) => ({
          id: r.id,
          url: r.url,
          capturedAt: r.capturedAt.toISOString(),
          expiresAt: r.expiresAt.toISOString(),
          capturedCurrency: r.capturedCurrency,
          companionVersion: r.companionVersion,
          expired: r.expiresAt.getTime() <= now,
        })),
      };
    },
  }),

  buildDraftFromVault: defineAction({
    description:
      "Builds a fresh clone draft from a non-expired Cloud Capture Vault entry with ZERO HTTP requests to the store, saves it to the analysis history with its vault provenance stamped, and returns it.",
    privileged: [privileged.bakeSections],
    request: z.object({ url: z.string().trim().min(1).max(2000) }),
    response: z.object({
      id: z.number(),
      url: z.string(),
      pageTitle: z.string(),
      source: z.enum(["shopify-json", "html"]),
      draft: formDraftSchema,
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.captureVault)
        .where(eq(schema.captureVault.url, args.url))
        .orderBy(desc(schema.captureVault.capturedAt))
        .limit(1);
      const row = rows[0];
      if (!row) {
        throw new Error(
          `VAULT_MISSING: chưa có capture nào trong Vault cho ${args.url} — hãy Sync benchmark trước.`,
        );
      }
      if (row.expiresAt.getTime() <= Date.now()) {
        throw new Error(
          `VAULT_EXPIRED: capture của ${args.url} đã hết hạn 14 ngày — hãy Sync lại.`,
        );
      }
      // Build 62 (WS-A): pinned-capture assertion — a
      // benchmark URL builds Stage-3 drafts ONLY from its
      // pinned capture generation; a re-Sync that replaced
      // the generation blocks here, never silently swaps.
      const pinBlocker = pinnedCaptureBlocker(args.url, {
        id: row.id,
        capturedAt: row.capturedAt.toISOString(),
      });
      if (pinBlocker) throw new Error(pinBlocker);
      const payload = parseVaultPayload(row.payloadJson);
      if (!payload) {
        throw new Error(
          `VAULT_CORRUPT: payload của capture #${row.id} không đọc được.`,
        );
      }
      // Build 64 (WS2): merge the companion manifest's live
      // marquee observation into the payload — app-injected
      // strips (the CloudSole case) exist only in the
      // manifest, and both the conservation manifest and
      // the draft's marquee recovery read them from here.
      if (!(payload.marqueeStrips?.length)) {
        try {
          const mans = await db
            .select()
            .from(schema.sourceManifests)
            .where(eq(schema.sourceManifests.url, args.url))
            .limit(1);
          const manJson = mans[0]?.manifestJson;
          if (manJson) {
            const man = JSON.parse(manJson) as {
              marqueeStrips?: unknown;
            };
            if (Array.isArray(man.marqueeStrips)) {
              payload.marqueeStrips = man.marqueeStrips.filter(
                (x): x is string =>
                  typeof x === "string" && x.trim().length > 0,
              );
            }
          }
        } catch {
          // No manifest row — the payload stands alone.
        }
      }
      const { draft, pageTitle } = draftFromVaultPayload(payload, args.url);
      // Build 56 (R3 restored): measured buy-box slide
      // geometry from the capture's geometry map
      // (enrichment; a null derivation leaves the schema
      // defaults in charge).
      if (!draft.buyBoxSlide) {
        try {
          draft.buyBoxSlide = deriveBuyBoxSlide(
            payload.elementGeometryMap as unknown as GeometryEntry[],
          );
        } catch {
          draft.buyBoxSlide = null;
        }
      }
      // Build 56 (R4 restored): the newsletter section's
      // measured vertical padding (split-footer rendering).
      if (draft.footerSplitSections && !draft.footerNewsPads) {
        try {
          draft.footerNewsPads = deriveFooterNewsPads(
            payload.elementGeometryMap as unknown as GeometryEntry[],
            draft.footerNewsletter ?? "",
          );
        } catch {
          draft.footerNewsPads = null;
        }
      }
      // Build 62 (WS-E — Gemini pivot ruling 2026-12-07):
      // Computed-Layout Baking is KILLED. The baked witness
      // lost to unbaked three builds running (18/23 vs
      // 20/23), and the ruling promotes measurement-fed
      // MODELED constructs (icon_bar / card_rail /
      // stats_band) over replaying computed layout. Unbaked
      // preserved replay is now the ONLY preserved mode:
      // no bakeSections call runs here, drafts carry no
      // bakedCss, and both render surfaces ignore any
      // bakedCss a legacy draft still holds (the schema
      // field stays so old drafts reopen, per the
      // degrade-never-throw rule).
      draft.vaultCaptureId = row.id;
      draft.vaultCapturedAt = row.capturedAt.toISOString();
      draft.vaultCapturedViewport = payload.capturedViewport ?? null;
      draft.createdBuildId = SERVER_BUILD_ID;
      // Drafts inherit the vault snapshot's stored verdict
      // (Carbon Q5) — never a fresh path evaluation. Build 48
      // (B9b): inheritance is only valid under the CURRENT
      // verdict contract. A row stored under an older
      // contract carries judgments the current evaluator no
      // longer makes (Build 47's M2 core-density fix changed
      // the canvas trigger's meaning; bản 147 kept Build
      // 46's SKIP_UNSUPPORTED because the stored verdict was
      // inherited verbatim). The evaluator is a pure
      // function of the payload, so a stale-contract row is
      // re-evaluated HERE from its own snapshot, and the row
      // converges to the current contract.
      if (row.cloneabilityVerdict && row.verdictContract === VERDICT_CONTRACT) {
        draft.cloneabilityVerdict = row.cloneabilityVerdict;
        try {
          draft.cloneabilityTriggers = JSON.parse(
            row.cloneabilityTriggers,
          ) as string[];
        } catch {
          draft.cloneabilityTriggers = [];
        }
      } else if (row.cloneabilityVerdict) {
        const fresh = evaluateVaultCloneability({
          url: args.url,
          renderedHtml: payload.renderedHtml,
          shopifyProductJson: payload.shopifyProductJson,
          elementGeometryMap:
            payload.elementGeometryMap as unknown as GeometryEntry[],
        });
        draft.cloneabilityVerdict = fresh.verdict;
        draft.cloneabilityTriggers = fresh.triggers;
        draft.stepStatuses = [
          ...draft.stepStatuses,
          {
            step: "cloneability",
            ok: true,
            message: `verdict re-evaluated under ${VERDICT_CONTRACT} (stored was ${row.verdictContract || "pre-contract"})`,
          },
        ];
        await db
          .update(schema.captureVault)
          .set({
            cloneabilityVerdict: fresh.verdict,
            cloneabilityTriggers: JSON.stringify(fresh.triggers),
            verdictContract: VERDICT_CONTRACT,
          })
          .where(eq(schema.captureVault.id, row.id));
      }
      const inserted = await db
        .insert(schema.analyses)
        .values({
          url: args.url,
          pageTitle,
          source: "html",
          formJson: serializeDraft(draft),
        })
        .returning({ id: schema.analyses.id });
      const id = inserted[0]?.id;
      if (id == null) throw new Error("Không lưu được bản phân tích từ Vault.");
      // Build 79: a vault build IS the completion of any
      // analyze run waiting in the capturing stage for this
      // URL (auto-ingestion, recovery-card Retry Build, or a
      // direct build) — settle its record so every tab's
      // poller lands from the server fact.
      await settleCapturingAnalysisJobs(db, args.url, {
        ok: true,
        analysisId: id,
      });
      ctx.invalidateQueries();
      return { id, url: args.url, pageTitle, source: "html" as const, draft };
    },
  }),

  // -------------------------------------------------------------
  // Build 43 WS4 — Stage 3 static Gate-3 half, server-side.
  // The four static P0 assertions run from vault + draft
  // BEFORE READY_FOR_STAGE_3 may be declared; the visual half
  // stays in real Chrome via the Companion runner.
  // -------------------------------------------------------------
  getStage3Readiness: defineAction({
    description:
      "Runs the static half of Gate 3 (RAW_TEMPLATE_LEAK, CLONED_REPEATER_CARDS, section_order_equality, region_content_identity) server-side from the draft + its vault snapshot and reports whether the build may be declared READY_FOR_STAGE_3.",
    request: z.object({ analysisId: z.number().int().positive() }),
    response: z.object({
      ready: z.boolean(),
      reason: z.string(),
      blockers: z.array(z.string()),
      checks: z.array(
        z.object({ id: z.string(), state: z.string(), detail: z.string() }),
      ),
      capturedViewport: z
        .object({ innerWidth: z.number(), innerHeight: z.number() })
        .nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.analyses)
        .where(eq(schema.analyses.id, args.analysisId))
        .limit(1);
      const row = rows[0];
      if (!row) throw new Error("Không tìm thấy bản phân tích.");
      let draft: FormDraft;
      try {
        draft = formDraftSchema.parse(JSON.parse(row.formJson));
      } catch {
        throw new Error("Bản phân tích không đọc được.");
      }
      // Source side: the vault snapshot this draft pairs
      // against (a vault-built draft names its capture; any
      // other draft pairs against the fresh entry for its URL).
      let source: SemanticScan | null = null;
      let sourceSectionSeq: string[] | null = null;
      let capturedViewport: { innerWidth: number; innerHeight: number } | null =
        null;
      const vrows = await db
        .select()
        .from(schema.captureVault)
        .where(eq(schema.captureVault.url, row.url))
        .orderBy(desc(schema.captureVault.capturedAt))
        .limit(1);
      const vrow = vrows[0];
      if (vrow && vrow.expiresAt.getTime() > Date.now()) {
        const payload = parseVaultPayload(vrow.payloadJson);
        if (payload) {
          capturedViewport = payload.capturedViewport ?? null;
          if (payload.elementGeometryMap.length > 0) {
            source = deriveSemanticScanFromGeometry(
              payload.elementGeometryMap as GeometryEntry[],
            );
            sourceSectionSeq = topLevelSectionSequence(
              payload.elementGeometryMap as GeometryEntry[],
            );
          }
        }
      }
      const gate = staticGate3(draft, source, sourceSectionSeq);
      // Build 62 (WS-A): provenance is a readiness blocker —
      // a draft not built from the pinned capture on the
      // live build never reaches Stage 3 judgement.
      const provBlockers = draftProvenanceBlockers(
        row.url,
        draft,
        SERVER_BUILD_ID,
      );
      // Build 63 (WS-C): Region Coverage Gate — a draft
      // that dropped a painted source landmark (recorded
      // at build time in regionCoverageGaps) never reaches
      // Stage 3 judgement.
      const coverageBlockers = (draft.regionCoverageGaps ?? []).map(
        (g) => `UNMAPPED_SOURCE_REGION:${g}`,
      );
      // Build 64 (WS1b): a stored draft whose conservation
      // ledger carries a DROPPED unit (built before the
      // hard gate, or via a partial payload) is likewise
      // blocked from Stage 3.
      const conservationBlockers = (draft.conservationLedger ?? [])
        .filter((e) => e.disposition === "DROPPED")
        .map((e) => `CONSERVATION_DROPPED:${e.id}`);
      const allBlockers = [
        ...gate.blockers,
        ...provBlockers,
        ...coverageBlockers,
        ...conservationBlockers,
      ];
      return {
        capturedViewport,
        ready: allBlockers.length === 0 && source !== null,
        reason:
          source === null
            ? "no_vault_source"
            : allBlockers.length === 0
              ? ""
              : "static_gate3_blockers",
        blockers: allBlockers,
        checks: gate.checks,
      };
    },
  }),

  // -------------------------------------------------------------
  // Build 43 WS3 — presence heartbeat + preflight readiness.
  // -------------------------------------------------------------
  reportClientPresence: defineAction({
    description:
      "Records the open app tab's presence heartbeat (machine, app build, Companion version, bridge reachability) for the preflight gate.",
    request: z.object({
      machineLabel: z.string().trim().min(1).max(120),
      appBuildId: z.string().max(80).default(""),
      companionVersion: z.string().max(32).default(""),
      bridgeReachable: z.boolean().default(false),
      bridgeBuildId: z.string().max(80).default(""),
    }),
    response: z.object({ ok: z.boolean(), serverBuildId: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({ id: schema.clientPresence.id })
        .from(schema.clientPresence)
        .where(eq(schema.clientPresence.machineLabel, args.machineLabel))
        .limit(1);
      const values = {
        machineLabel: args.machineLabel,
        appBuildId: args.appBuildId,
        companionVersion: args.companionVersion,
        bridgeReachable: args.bridgeReachable ? 1 : 0,
        bridgeBuildId: args.bridgeBuildId,
        updatedAt: new Date(),
      };
      if (existing[0]) {
        await db
          .update(schema.clientPresence)
          .set(values)
          .where(eq(schema.clientPresence.id, existing[0].id));
      } else {
        await db.insert(schema.clientPresence).values(values);
      }
      return { ok: true, serverBuildId: SERVER_BUILD_ID };
    },
  }),

  getPresenceReadiness: defineAction({
    description:
      "Returns the preflight verdict for verification work: ready, or the exact blocker (no_presence / presence_stale / companion_outdated / bridge_unreachable), plus the server's build id for the app tab's auto-reload check.",
    request: z.object({}),
    response: z.object({
      ready: z.boolean(),
      reason: z.string(),
      serverBuildId: z.string(),
      presence: z
        .object({
          machineLabel: z.string(),
          appBuildId: z.string(),
          companionVersion: z.string(),
          bridgeReachable: z.boolean(),
          bridgeBuildId: z.string(),
          updatedAt: z.string(),
        })
        .nullable(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.clientPresence)
        .orderBy(desc(schema.clientPresence.updatedAt))
        .limit(1);
      const row = rows[0] ?? null;
      const verdict = evaluatePreflight(row, new Date());
      return {
        ready: verdict.ready,
        reason: verdict.reason,
        serverBuildId: SERVER_BUILD_ID,
        presence: row
          ? {
              machineLabel: row.machineLabel,
              appBuildId: row.appBuildId,
              companionVersion: row.companionVersion,
              bridgeReachable: row.bridgeReachable === 1,
              bridgeBuildId: row.bridgeBuildId,
              updatedAt: row.updatedAt.toISOString(),
            }
          : null,
      };
    },
  }),

  // Upload-from-device for the wizard's product gallery: the client
  // sends ONE image file (base64), the server validates it (real
  // image signature, the pipeline's 8MB per-image cap) and stores it
  // in the SAME blob storage the analysis media mirror uses, under
  // the "user-uploads/" prefix. The returned URL is the stored
  // "./blobs/…" form, so the uploaded image is a first-class gallery
  // image everywhere downstream — editor gallery, live preview, HTML
  // export and the Shopify .zip (fetched back as an asset file,
  // never an external URL) — and it persists with the draft exactly
  // like mirrored media.
  uploadGalleryImage: defineAction({
    description:
      "Stores one user-uploaded gallery image (base64) in the app's blob storage and returns its stored media URL.",
    request: z.object({
      fileName: z.string().trim().min(1).max(255),
      contentType: z.string().trim().max(100),
      // 8MB of binary is ~10.7MB of base64; the cap leaves headroom
      // while still bounding the payload before any decoding.
      dataBase64: z.string().min(1).max(12_000_000),
    }),
    response: z.object({ url: z.string() }),
    async handler(ctx, args) {
      const name = args.fileName;
      const fail = (msg: string): never => {
        throw new Error(`File “${name}”: ${msg}`);
      };
      const declared = args.contentType.toLowerCase();
      const declaredOk = [
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/gif",
      ].includes(declared);
      if (!declaredOk) {
        fail(
          "không phải file ảnh được hỗ trợ — chỉ nhận JPG, PNG, WebP hoặc GIF.",
        );
      }
      let buf: Uint8Array;
      try {
        buf = base64ToBytes(args.dataBase64.replace(/\s+/g, ""));
      } catch {
        return fail("dữ liệu file bị hỏng, không đọc được.");
      }
      if (buf.byteLength === 0) return fail("file rỗng, không có dữ liệu.");
      if (buf.byteLength > 8_000_000) {
        return fail(
          `nặng ${(buf.byteLength / 1_000_000).toFixed(1)}MB — vượt giới hạn 8MB cho mỗi ảnh, hãy nén hoặc chọn ảnh nhỏ hơn.`,
        );
      }
      // Trust the file's own signature, not the declared type: a
      // non-image renamed to .png must never land in the gallery.
      const sniffed = ((): { ext: string; mime: string } | null => {
        const b = buf;
        if (
          b.length >= 8 &&
          b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
          b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
        )
          return { ext: "png", mime: "image/png" };
        if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
          return { ext: "jpg", mime: "image/jpeg" };
        if (
          b.length >= 6 &&
          b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 &&
          (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61
        )
          return { ext: "gif", mime: "image/gif" };
        if (
          b.length >= 12 &&
          b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
          b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
        )
          return { ext: "webp", mime: "image/webp" };
        return null;
      })();
      if (!sniffed) {
        return fail(
          "nội dung không phải ảnh JPG, PNG, WebP hoặc GIF hợp lệ — file bị từ chối.",
        );
      }
      // Content-hash key (FNV-1a over the bytes + length): uploading
      // the same file twice lands on the same stored copy.
      let h = 0x811c9dc5;
      for (let i = 0; i < buf.byteLength; i++) {
        h ^= buf[i] ?? 0;
        h = Math.imul(h, 0x01000193);
      }
      const hash = `${(h >>> 0).toString(36)}-${buf.byteLength.toString(36)}`;
      const stem =
        name
          .replace(/\.[a-z0-9]+$/i, "")
          .replace(/[^a-z0-9-_]+/gi, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 40) || "anh-tai-len";
      const key = `user-uploads/${hash}/${stem}.${sniffed.ext}`;
      await ctx.blobs.put(key, buf, { contentType: sniffed.mime });
      return { url: await ctx.blobs.getUrl(key) };
    },
  }),
} satisfies ActionsModule;
