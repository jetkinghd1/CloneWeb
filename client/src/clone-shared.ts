// Shared form model for Clone Studio Pro: the editable clone form, the 15
// modules, the InsoleAir sample preset, and the pure helpers the UI and the
// in-app self-checks both run against.

import type { PriceFormat } from "./price-format";
import type { VideoChromeSpec } from "./video-playback";
import type { ApiResponse } from "./api";
import type { api } from "./api";
import { DEFAULT_ICON_WIDTH, defaultIconFor } from "./icons";
import {
  librarySchemaForNode,
  schemaDefaultValues,
  type SchemaValues,
} from "./schema-library";
import type {
  BundlePreset,
  BundleTextStyle,
} from "./modules/bundle/schema";
import {
  DEFAULT_COUNTDOWN_TOKENS,
  defaultCountdownUnits,
  type CountdownConfidence,
  type CountdownDetectionSource,
  type CountdownEndMode,
  type CountdownEndSource,
  type CountdownExpiryAction,
  type CountdownGateStatus,
  type CountdownLayout,
  type CountdownModel,
  type CountdownPlacement,
  type CountdownTokenSource,
  type CountdownUnitKind,
} from "./modules/countdown/schema";

export type Draft = ApiResponse<typeof api, "analyzeUrl">["draft"];

/** One bundle tier on the form: the three legacy fields every clone
 *  carries, plus the Universal Bundle Cloning fields the bundle
 *  scraper captures (all optional — see client/src/modules/bundle/
 *  schema.ts, BundleFormShape mirrors this shape). */
export interface BundleTierForm {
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
  /** Build 58 (A2): the tier's nested <select> groups, when
   *  the source widget's pickers are <select> elements. */
  nestedVariantGroups?: { options: string[]; selected: string }[];
  selected?: boolean;
  // Inferred-price guardrail flags from the detection pipeline:
  // an inferred price renders "Estimated — verify" until the user
  // confirms it. Optional: tiers saved before the wiring round
  // carry neither and count as scraped.
  inferredPrice?: boolean;
  priceConfirmed?: boolean;
}

/** One countdown unit on the form (CountdownModel.units projected
 *  flat): the unit kind, its verbatim label and the source's static
 *  digit string. A unit the user switches OFF in the Inspector is
 *  removed from this list — the list IS the on/off state. */
export interface CountdownUnitForm {
  unit: string;
  label: string;
  initialValue: string;
}

/** One Tier 2 generic capture on the form: a significant source
 *  region no library plugin claimed, kept as sanitized HTML (the
 *  analyzer sanitizes at capture; renderers purify again). */
export interface GenericBlockForm {
  id: string;
  placement: string;
  label: string;
  html: string;
  provenance: string;
  order?: number;
  /** Build 48 (B1): source region domIndex (render interleave key). */
  domIndex?: number;
  /** Build 48 (B2/Q1): see PreservedSectionForm. */
  sourceSectionId?: string;
}

/** Tier B preserved section (Reset Phase 2): sanitized DOM +
 *  distilled scoped CSS + parameterized settings, carried
 *  verbatim from the server draft. Placeholders [[csp-set:<id>]]
 *  and [[csp-block:<id>]] resolve through settings at render /
 *  export time. */
export interface PreservedSettingForm {
  id: string;
  type: "text" | "richtext" | "image_picker" | "url" | "color";
  label: string;
  value: string;
  /** Build 59 (F1): icon-font ligature leaf — renderers
   *  substitute the recreated SVG glyph for the raw name. */
  icon?: boolean;
}

export interface PreservedSectionForm {
  id: string;
  regionId: string;
  label: string;
  order: number;
  basis: string;
  /** Tier B router inversion (Handoff 3B): the archetype
   *  module this preserved section replaces at render time,
   *  when the router linked them. Absent = generic flow. */
  moduleId?: string;
  /** Build 48 (B1): source region domIndex (render interleave key). */
  domIndex?: number;
  /** Build 48 (B2/Q1): top-level source section key this
   *  preserved section belongs to (capture-sec form). */
  sourceSectionId?: string;
  /** Build 75 (WS3): a VERIFIED source auto-advance
   *  behaviour for this section's carousel — the only
   *  condition under which the clone may rotate at rest
   *  (ruling J.3). Absent = no rotation at rest. */
  autoplayVerified?: boolean;
  /** WS3-V4 (Handoff 4A): "announcement_bar" for the ONE
   *  preserved top bar above <main>; absent = body flow. */
  zone?: string;
  html: string;
  css: string;
  settings: PreservedSettingForm[];
  blocks: {
    id: string;
    label: string;
    settings: { id: string; type: PreservedSettingForm["type"]; label: string; icon?: boolean }[];
    itemHtml: string;
    items: { values: Record<string, string> }[];
  }[];
  animations: { name: string; trigger: string; action: string }[];
  /** Build 50 (B50-B3): per-item <details> open state from
   *  the source section, enforced at render. */
  detailsOpenFlags?: boolean[];
  /** Build 53 (Carbon C): the source root font size this
   *  section's rem tokens were resolved against at
   *  distillation; renderers stamp data-source-rem on the
   *  wrapper. Absent = resolution did not run. */
  sourceRemPx?: number;
  rootVars?: Record<string, string>;
  rootVarHits?: number;
  /** Build 53: rem tokens resolved in this section. */
  remHits?: number;
  /** Build 54 (A1): base rules emitted scoped onto this
   *  section's wrapper — witness count. */
  baseHits?: number;
  bakedCss?: string;
  bakeHits?: number;
  neutralizedCount?: number;
  // Build 56 (G-COMPONENT-CSS): measured Dawn multicolumn
  // wrapper formation (width share of the card + the
  // wrapper's px box) for CSS recreation when the
  // distilled CSS lacks the component rules.
  multicolumnBelt?: {
    widthPct: number;
    w: number;
    h: number;
    /** Build 58 (A5a): the card info box's measured
     *  padding (same lost component stylesheet). */
    infoPad?: { top: number; side: number; bottom: number };
    /** Build 58 (A5a): the card's measured background. */
    cardBg?: string;
  } | null;
  /** Build 62 (WS-B): the icon_bar construct's measured
   *  formation — see deriveIconBarBeltsBySection in
   *  server/src/actions.ts. */
  iconBarBelt?: {
    cols: number;
    cardW: number;
    gapPx: number;
    glyphPx: number;
  } | null;
  /** Build 62 (WS-C): the card_rail construct's measured
   *  formation — see deriveCardRailBeltsBySection in
   *  server/src/actions.ts. */
  cardRailBelt?: {
    cols: number;
    cardW: number;
    gapPx: number;
    trackCls: string;
    /** Build 64 (WS3): ultra-compact rail exemption. */
    compact?: boolean;
  } | null;
  /** Build 65 (WS3): the section's painted span on the
   *  source (W_span,source) and its ratio to the capture
   *  width (rho) — the desktop width oracle: the clone's
   *  section max-width derives from the span, never from a
   *  hardcoded cap. Absent = unmeasured. */
  spanPx?: number;
  spanRho?: number;
  /** Build 74 (WS3, ruling F2): the rest of the
   *  layoutFrame — span centre ratio, the [intro|widget]
   *  split, and a narrower centred widget span. */
  centerRatio?: number;
  split2Col?: { selector: string; fr: [number, number] } | null;
  widgetSpanPx?: number;
  /** Build 65 (WS3): class signatures of multi-column
   *  containers the mobile formation flattens to one
   *  column (icon/pill rows exempt at derivation). */
  mobileFlatten?: string[] | null;
  /** Build 63 (WS-A): the media_story media slot — the
   *  section's videos carried first-class through the IR
   *  (see MediaSlot in server/src/preservation.ts). */
  mediaSlots?: {
    kind: "video";
    src: string;
    posterUrl: string;
    playbackMode: string;
  }[] | null;
  /** Build 63 (WS-A): the media_story construct's measured
   *  formation — see deriveMediaStoryBeltsBySection in
   *  server/src/actions.ts. */
  mediaStoryBelt?: {
    layout: "split" | "stack";
    mediaSide: "left" | "right" | "top";
    splitPct: number;
    heroCollapse: boolean;
    mediaCls: string;
    textCls: string;
    mediaSrc: string;
  } | null;
  /** Build 63 (WS-B): the callout_badge mediaFit belt —
   *  see deriveMediaFitBelts in server/src/actions.ts. */
  mediaFitBelt?: {
    cls: string;
    fit: "contain";
    mediaSrc: string;
  } | null;
  /** Build 57 (WS2): measured contained wrapper (class
   *  tokens + px width) whose distilled CSS lost its
   *  max-width — see deriveStructuralBeltsBySection in
   *  server/src/actions.ts. */
  containedFrameBelt?: { cls: string; w: number } | null;
  /** Build 57 (WS2): measured media-frame wrapper (class
   *  tokens + px box + the media's computed object-fit). */
  mediaFrameBelt?: {
    cls: string;
    w: number;
    h: number;
    objectFit: string;
  } | null;
  /** Build 58 (A1): the measured card media stack (host /
   *  frame / media class chains + the media's px box) whose
   *  formation lives in a linked component stylesheet the
   *  clone never loads — see deriveCardFramesBySection in
   *  server/src/actions.ts. */
  cardFrame?: {
    hostCls: string;
    frameCls: string;
    mediaCls: string;
    w: number;
    h: number;
    objectFit: string;
  } | null;
  /** Build 58 (A6): the strip belt — an ultra-low-AR
   *  heading-only section's measured formation (frame
   *  max-width + the solo heading's margin-free box); see
   *  deriveStripBeltsBySection in server/src/actions.ts. */
  stripBelt?: {
    w: number;
    h: number;
    frameCls: string;
    frameW: number;
    headingCls: string;
  } | null;
  /** Build 58 (A5b): the accordion belt — a DETAILS/
   *  SUMMARY section's measured summary formation; see
   *  deriveAccordionBeltsBySection in
   *  server/src/actions.ts. */
  accordionBelt?: {
    summaryH: number;
    padY: number;
    titleCls: string;
  } | null;
  /** Build 58 (A3): named completeness warnings for this
   *  section (carousel slide shortfall). */
  extractionWarnings?: string[];
  /** Build 56 (G-CAROUSEL): measured Splide carousel
   *  configuration (server/src/preservation.ts
   *  CarouselConfig) — the construct's present flag +
   *  parameters. Absent = no measured carousel. */
  carousel?: {
    /** Build 58 (A3): real slides in the source DOM. */
    slideCount?: number;
    perViewDesktop: number;
    /** Build 74 (WS1): geometry-measured visible columns
     *  at rest (see preservation.ts CarouselConfig). */
    visibleColsDesktop?: number;
    perViewMobile: number;
    perMoveDesktop: number;
    gapDesktopPx: number;
    gapMobilePx: number;
    /** Build 62 (WS-C): measured track side padding per
     *  breakpoint (see preservation.ts CarouselConfig). */
    sidePaddingDesktopPx?: number;
    sidePaddingMobilePx?: number;
    autoplay: boolean;
    autoplayMs: number;
    initialOffsetPx: number;
    loop: boolean;
    destroyDesktop: boolean;
    arrows: boolean;
    dots: boolean;
  };
  /** Build 50 (B50-B5): app-widget shell — render the slot,
   *  not the empty shell. */
  appWidget?: string;
  /** Build 52 (A2): the section's effective surface color
   *  on the source (nearest non-transparent ancestor
   *  background, measured from the capture geometry). The
   *  renderer paints it as the scope's base background so
   *  light-on-dark content stays visible when the surface
   *  element itself was cut away by segmentation. */
  surfaceBg?: string;
}

export interface MediaProvenanceEntry {
  sourceUrl: string;
  mirroredUrl: string;
  ok: boolean;
  optimized?: boolean;
  origBytes?: number;
  finalBytes?: number;
  transcoded?: boolean;
  videoReason?: string;
  width?: number;
  height?: number;
  dominantColor?: string;
  variants?: { width: number; url: string; bytes: number }[];
}

export interface MediaImage {
  url: string;
  alt: string;
  included: boolean;
  // Media-mirror provenance (pipeline Step 1): when the analyzer
  // copied this file into the app's own storage, `url` is the app's
  // copy, `sourceUrl` is the original source-page URL, `mirrored`
  // is true, and `mirrorFailed` marks a copy that failed (the form
  // then keeps the original link). Optional: hand-added images and
  // clones saved before mirroring carry none of this.
  sourceUrl?: string;
  mirrored?: boolean;
  mirrorFailed?: boolean;
  // Where the image sat on the source page, as classified by the
  // analyzer: "gallery" = the product's own media gallery (Shopify
  // product JSON images, in main-slider order), "page" = any other
  // graphic on the page (promo banners, section illustrations,
  // reviewer avatars…). Only gallery images may feed the wizard
  // step-2 strip, the buy-box gallery and the exported clone_gallery.
  // Optional for backward compatibility: images saved before origin
  // tagging (or added by hand) carry no tag and count as gallery —
  // see isGalleryImage.
  origin?: "gallery" | "page";
}

export interface MediaVideo {
  url: string;
  kind: string;
  included: boolean;
  // Poster image the user assigns to this video ("" = none). Shown as
  // the <video> poster for file videos in the preview and the export.
  poster: string;
}

// Per-module section settings, mirroring the settings groups a
// Blocky-style editor (and Shopify's own Theme Editor) exposes for
// every section: a "Tiêu đề" group (heading size as a desktop/mobile
// px pair), a "Bố cục" group (media position + text alignment for
// media+text modules) and a "Kiểu section" group (background colour +
// vertical padding). Stored on the form keyed by module id; defaults
// reproduce the app's previous appearance exactly, so existing clones
// look unchanged until the user edits a setting.
export interface ModuleStyle {
  titlePxDesktop: number;
  titlePxMobile: number;
  mediaSide: "left" | "right" | "stack";
  align: "left" | "center" | "right";
  bg: string;
  padTop: number;
  padBottom: number;
  // Title-group colours from the visual editor (Blocky's Title
  // colour / Highlight color). Optional: unset keeps the default
  // heading colour and no highlighted words.
  titleColor?: string;
  highlightColor?: string;
  // Heading weight + line-height, carried per module so a clone can
  // match the source theme's heading metrics (measured on the
  // Stepprs/Dawn sample: weight 700, line-height 1.3 for its h0
  // section headings). Optional: unset keeps the app's long-standing
  // 800 / 1.2 rendering.
  titleWeight?: number;
  titleLineHeight?: number;
  // The Heading sub-section's own spacing (the heading is a separate
  // section standing above the module's content, with its own gap
  // above/below). Optional: unset = no extra margin.
  headPadTop?: number;
  headPadBottom?: number;
}

// Heading metrics measured on the reference sample (Stepprs, a Dawn
// theme, --font-heading-scale 1.0, 1rem = 10px): every section
// heading uses Dawn's h0 scale — 4.25rem desktop / 3.25rem mobile —
// at the theme's heading weight 700 and line-height 1 + 0.3 = 1.3.
// The h0-headed modules below carry exactly that measured spec
// (42/32px); "Customer Reviews" is a plain h2 on the sample
// (2.4rem / 2rem → 24/20px). Modules with no sample heading of their
// own keep the app's previous sizes.
const H0_SPEC = { titleWeight: 700, titleLineHeight: 1.3 } as const;
const MODULE_STYLE_DEFAULTS: Record<string, ModuleStyle> = {
  gallery: { titlePxDesktop: 0, titlePxMobile: 0, mediaSide: "stack", align: "left", bg: "", padTop: 16, padBottom: 16 },
  product_details: { titlePxDesktop: 42, titlePxMobile: 32, mediaSide: "stack", align: "left", bg: "", padTop: 16, padBottom: 16, ...H0_SPEC },
  trust_marquee: { titlePxDesktop: 0, titlePxMobile: 0, mediaSide: "stack", align: "left", bg: "", padTop: 10, padBottom: 10 },
  intro: { titlePxDesktop: 42, titlePxMobile: 32, mediaSide: "left", align: "left", bg: "", padTop: 16, padBottom: 16, ...H0_SPEC },
  difference: { titlePxDesktop: 42, titlePxMobile: 32, mediaSide: "left", align: "left", bg: "", padTop: 16, padBottom: 16, ...H0_SPEC },
  features: { titlePxDesktop: 42, titlePxMobile: 32, mediaSide: "stack", align: "left", bg: "", padTop: 16, padBottom: 16, ...H0_SPEC },
  use_cases: { titlePxDesktop: 42, titlePxMobile: 32, mediaSide: "stack", align: "left", bg: "", padTop: 16, padBottom: 16, ...H0_SPEC },
  reviews: { titlePxDesktop: 42, titlePxMobile: 32, mediaSide: "stack", align: "left", bg: "", padTop: 16, padBottom: 16, ...H0_SPEC },
  stats: { titlePxDesktop: 38, titlePxMobile: 32, mediaSide: "stack", align: "center", bg: "", padTop: 16, padBottom: 16 },
  sale_banner: { titlePxDesktop: 42, titlePxMobile: 32, mediaSide: "stack", align: "left", bg: "", padTop: 16, padBottom: 16, ...H0_SPEC },
  comparison: { titlePxDesktop: 42, titlePxMobile: 32, mediaSide: "stack", align: "left", bg: "", padTop: 16, padBottom: 16, ...H0_SPEC },
  expert: { titlePxDesktop: 42, titlePxMobile: 32, mediaSide: "stack", align: "left", bg: "", padTop: 16, padBottom: 16, ...H0_SPEC },
  ebook: { titlePxDesktop: 42, titlePxMobile: 32, mediaSide: "left", align: "left", bg: "", padTop: 16, padBottom: 16, ...H0_SPEC },
  guarantee: { titlePxDesktop: 26, titlePxMobile: 20, mediaSide: "stack", align: "left", bg: "", padTop: 16, padBottom: 16 },
  faq: { titlePxDesktop: 34, titlePxMobile: 28, mediaSide: "stack", align: "left", bg: "", padTop: 16, padBottom: 16 },
  cta: { titlePxDesktop: 42, titlePxMobile: 32, mediaSide: "stack", align: "center", bg: "", padTop: 16, padBottom: 16, ...H0_SPEC },
  promo_banner: { titlePxDesktop: 0, titlePxMobile: 0, mediaSide: "stack", align: "left", bg: "", padTop: 16, padBottom: 16 },
  testimonials: { titlePxDesktop: 30, titlePxMobile: 26, mediaSide: "stack", align: "center", bg: "", padTop: 16, padBottom: 16 },
  upsell: { titlePxDesktop: 24, titlePxMobile: 20, mediaSide: "left", align: "left", bg: "", padTop: 16, padBottom: 16 },
  countdown: { titlePxDesktop: 0, titlePxMobile: 0, mediaSide: "stack", align: "center", bg: "", padTop: 16, padBottom: 16 },
  generic_block: { titlePxDesktop: 0, titlePxMobile: 0, mediaSide: "stack", align: "left", bg: "", padTop: 16, padBottom: 16 },
  ugc: { titlePxDesktop: 42, titlePxMobile: 32, mediaSide: "stack", align: "left", bg: "", padTop: 16, padBottom: 16, ...H0_SPEC },
  sticky_bar: { titlePxDesktop: 0, titlePxMobile: 0, mediaSide: "stack", align: "left", bg: "", padTop: 8, padBottom: 8 },
  footer: { titlePxDesktop: 20, titlePxMobile: 18, mediaSide: "stack", align: "left", bg: "", padTop: 16, padBottom: 16 },
};

export function defaultModuleStyle(id: string): ModuleStyle {
  return (
    MODULE_STYLE_DEFAULTS[id] ?? {
      titlePxDesktop: 34,
      titlePxMobile: 28,
      mediaSide: "stack",
      align: "left",
      bg: "",
      padTop: 16,
      padBottom: 16,
    }
  );
}

export function defaultModuleStyles(): Record<string, ModuleStyle> {
  const out: Record<string, ModuleStyle> = {};
  for (const m of MODULES) out[m.id] = { ...defaultModuleStyle(m.id) };
  return out;
}

// The effective style for one module: whatever the user stored, with
// any missing/zero field falling back to the module's default — so a
// clone saved before per-module settings existed (or a module the
// user never touched) renders exactly as it always did.
export function moduleStyleFor(form: CloneForm, id: string): ModuleStyle {
  const d = defaultModuleStyle(id);
  const s = form.moduleStyles?.[id];
  if (!s) return d;
  return {
    titlePxDesktop:
      s.titlePxDesktop > 0 ? s.titlePxDesktop : d.titlePxDesktop,
    titlePxMobile: s.titlePxMobile > 0 ? s.titlePxMobile : d.titlePxMobile,
    mediaSide: s.mediaSide ?? d.mediaSide,
    align: s.align ?? d.align,
    bg: typeof s.bg === "string" ? s.bg : d.bg,
    padTop: Number.isFinite(s.padTop) ? s.padTop : d.padTop,
    padBottom: Number.isFinite(s.padBottom) ? s.padBottom : d.padBottom,
    // Title-group colours + heading metrics MUST pass through: the
    // editor writes them onto the stored style, and a merge that
    // dropped them here silently discarded every colour the user
    // picked (and erased it from storage on the next patch, which
    // spreads this function's result).
    titleColor: s.titleColor ?? d.titleColor,
    highlightColor: s.highlightColor ?? d.highlightColor,
    titleWeight: s.titleWeight ?? d.titleWeight,
    titleLineHeight: s.titleLineHeight ?? d.titleLineHeight,
    headPadTop: s.headPadTop ?? d.headPadTop,
    headPadBottom: s.headPadBottom ?? d.headPadBottom,
  };
}

// One source <video> player, SANITIZED by the analyzer (pipeline
// Step 2): only the file URL and its poster survive — the source's
// autoplay / muted / loop / controls attributes never enter the
// form, and every clone player runs the app's default player
// configuration. Kept on the form so renderers can find a video's
// poster by file URL.
export interface VideoPlayerAttrs {
  src: string;
  poster: string;
  /** Build 60 (B60-2): the source's OBSERVED playback mode
   *  (ambient_autoplay | click_to_play), derived from the
   *  capture's BehaviorProbe facts. Absent when the capture
   *  holds no probe video facts — renderers then use the
   *  standard click-to-play behaviour. */
  playbackMode?: "ambient_autoplay" | "click_to_play";
  /** Build 74 (Gemini UGC-controls ruling): the
   *  Source-Measured Video Chrome spec for this slot —
   *  native controls iff the source exhibits them,
   *  otherwise the measured custom sub-slots. */
  chromeSpec?: VideoChromeSpec;
}

// Look up the source player a clone video corresponds to — by its
// file URL first, then by poster. Undefined when the source markup
// said nothing about this video (renderers then use the standard
// click-to-play behaviour).
export function playerForVideo(
  form: CloneForm,
  url?: string,
  poster?: string,
): VideoPlayerAttrs | undefined {
  const players = form.videoPlayers ?? [];
  // Step 2 sanitize, enforced again at lookup: even a legacy
  // stored entry that still carries source attributes comes back
  // as URL + poster only. Build 74: the DERIVED IR fields
  // (playbackMode, chromeSpec — measured by the pipeline,
  // never raw source attributes) ride through the lookup,
  // or renderers could never consume them.
  const strip = (p: VideoPlayerAttrs): VideoPlayerAttrs => {
    const out: VideoPlayerAttrs = { src: p.src, poster: p.poster };
    if (p.playbackMode !== undefined) out.playbackMode = p.playbackMode;
    if (p.chromeSpec !== undefined) out.chromeSpec = p.chromeSpec;
    return out;
  };
  if (url) {
    const bySrc = players.find((p) => p.src && p.src === url);
    if (bySrc) return strip(bySrc);
  }
  if (poster) {
    const byPoster = players.find((p) => p.poster && p.poster === poster);
    if (byPoster) return strip(byPoster);
  }
  if (url) {
    const byPoster2 = players.find((p) => p.poster && p.poster === url);
    if (byPoster2) return strip(byPoster2);
  }
  return undefined;
}

// The video file behind an assigned DECORATIVE media, when there is
// one. The analyzer represents a decorative (ambient) source video
// by assigning its POSTER still to the frame (see assignSectionImage
// in the analyzer): the frame's value is an image, but the media
// itself is the video whose poster that is. Renderers resolve it
// here — the poster matching a known player's poster, with a video
// file behind it — and render the AMBIENT construct the user ruled
// (2026-11-27, correcting the same day's static-poster ruling): a
// silent autoplay loop with NO player chrome (no play button, no
// controls, no control bar). An assigned value that is itself a
// video file is a PLAYABLE intro (click-to-play) and an image that
// matches no player's poster is a plain still — both return
// undefined here and keep their existing rendering.
//
// "Is this a video file" is ALWAYS decided by isVideoMediaUrl,
// never by a raw extension regex on the stored string: mirrored
// media is stored as an opaque "./blobs/<base64>" token whose
// visible text carries NO extension (the file name lives inside
// the decoded blob key), so a raw /\.(mp4|…)/ test silently fails
// on every real mirrored file. That is exactly how a real analyzer
// draft's intro shipped as a static poster while hand-shaped
// fixtures with extension-carrying URLs passed (2026-11-27).
export function ambientVideoForPoster(
  form: CloneForm,
  assigned: string,
): VideoPlayerAttrs | undefined {
  const a = assigned.trim();
  if (!a || isVideoMediaUrl(a)) return undefined;
  const player = playerForVideo(form, undefined, a);
  if (player && isVideoMediaUrl(player.src)) return player;
  return undefined;
}

// --- Heading typography records (2026-11-27) -----------------------
// One record per module heading, resolved by the analyzer from the
// source page's own CSS (server/src/heading-css.ts): the heading's
// sizes at Desktop 1280 / Mobile 390, weight, line-height, colour,
// alignment, letter-spacing, text-transform, and its highlight
// spans at exact offsets with their own colours. Renderers paint
// each heading from ITS record; the comparison gate diffs records.
// Mirrors the server types of the same names — keep in sync.
export type HeadingValueSource =
  | "inline_style"
  | "section_style"
  | "head_style"
  | "stylesheet_css"
  | "inherited_ancestor"
  | "html_root_default"
  | "global_accent_fallback"
  | "unresolved";

export interface HeadingResolvedValue<T> {
  value: T;
  source: HeadingValueSource;
  confidence: "high" | "medium" | "low";
  matchedSelector?: string;
  rawExpr?: string;
  resolvedVars?: string[];
}

export interface HeadingSpan {
  text: string;
  start: number;
  end: number;
  occurrence: number;
  color: string;
  gradient: string;
  weight: number;
  italic: boolean;
  background: string;
  accentFallback: boolean;
}

export interface HeadingRecord {
  text: string;
  tag: string;
  offset: number;
  fontFamily: HeadingResolvedValue<string>;
  fontSizeDesktop: HeadingResolvedValue<number>;
  fontSizeMobile: HeadingResolvedValue<number>;
  fontSizeRaw: string;
  fontWeight: HeadingResolvedValue<number>;
  lineHeight: HeadingResolvedValue<number>;
  color: HeadingResolvedValue<string>;
  textAlign: HeadingResolvedValue<string>;
  letterSpacing: HeadingResolvedValue<string>;
  textTransform: HeadingResolvedValue<string>;
  spans: HeadingSpan[];
  needsReview: boolean;
  trace: { rootFontSizePx: number; cssAvailable: boolean; notes: string[] };
}

export interface CloneForm {
  sourceUrl: string;
  supplierUrl: string;
  images: MediaImage[];
  videos: MediaVideo[];
  brand: string;
  // The source page's OWN buy-box labels, captured during analysis
  // (Shopify product JSON option names for colour/size; the page's
  // own add-to-cart / buy-now button text when the extraction read
  // it). The cloned page renders in the SOURCE page's language —
  // never the tool's UI language — so every app-generated label on
  // the page resolves through pageLabels() below: the captured label
  // when present, an English default matching typical source wording
  // otherwise. Optional: clones saved before this capture render with
  // the English defaults.
  colorLabel?: string;
  sizeLabel?: string;
  addToCartText?: string;
  buyNowText?: string;
  // The buy box's own rating line and price badge, captured verbatim
  // from the source page (e.g. "Excellent 4.8 | 88,552 Reviews",
  // "BLACK FRIDAY"). Rendered only when the analysis captured them —
  // never invented. Optional: older clones render without them.
  ratingText?: string;
  priceBadge?: string;
  // Optional store logo (wizard step 3). When set, the page header
  // shows the logo image; when empty, the header falls back to the
  // brand name as text. User-supplied only — never extracted, and
  // applyDraft preserves it across re-analyses like supplierUrl.
  logoUrl: string;
  // Brand & Store Settings (user-entered in the editor's Brand
  // panel, never extracted): the store's support email — the
  // Replace All target for source emails flagged in the copy — and
  // an optional target checkout URL. When checkoutUrl is set, the
  // exported buy buttons and sticky bar link to it; when empty, the
  // Shopify OS 2.0 export wires the native {% form 'product',
  // product %} instead. applyDraft preserves both across
  // re-analyses (the draft schema has no such fields).
  supportEmail?: string;
  checkoutUrl?: string;
  productName: string;
  tagline: string;
  price: string;
  compareAtPrice: string;
  currency: string;
  /** The source page's price display format (item 5); null = no
   *  evidence, renderers keep the legacy symbol-prefix look. */
  priceFormat?: PriceFormat | null;
  accentHex: string;
  colors: {
    name: string;
    hex: string;
    // How this colour's round swatch renders in the buy box, mirroring
    // the sample page's own swatch construct: "color" = a plain disc
    // filled with the hex (Orange, Black, Grey…); "image" = the
    // colourway's own product photo cropped into the circle, for
    // pattern/theme colourways no single hex can represent (Freedom,
    // Spooky, Santa…). Optional: unset derives from the name via
    // swatchTypeForColorName, so clones saved before this field still
    // render correctly.
    swatch?: "color" | "image";
  }[];
  // Per-color gallery sets (build 10 swatch sync): when the
  // analysis proved variant ↔ media mapping, each color carries
  // its own gallery image list (mirrored URLs); picking that
  // color's swatch switches the buy-box gallery to its set.
  // Empty/absent = the gallery is one shared set for all colors.
  colorGallery?: { color: string; images: string[] }[];
  // Sticky-gallery detection verdict from the analysis (build
  // 10): true/false = the source page's media column was / was
  // not pinned; null/absent = never evaluated (older drafts —
  // the Media block's schema default applies, untouched).
  stickyGalleryDetected?: boolean | null;
  // The variant picker's options as a LIST (one entry per size) —
  // the SIZE block is a variant-picker construct: the panel edits
  // one row per option (add / remove / reorder), the canvas renders
  // the even pill grid. Never a comma-joined string.
  sizes: string[];
  benefits: {
    text: string;
    icon: string;
    iconImage: string;
    iconWidth: number;
  }[];
  bundleTiers: BundleTierForm[];
  // The bundle widget's own chrome (Universal Bundle Cloning —
  // client/src/modules/bundle): header line, real CSS tokens read
  // off the source widget, layout, and the Tier 2 fallback fragment
  // for exotic layouts. Optional: clones saved before the bundle
  // module round carry none and render through the module's legacy
  // derivations.
  bundleHeader?: string;
  bundleAccent?: string;
  bundleSelectedBg?: string;
  bundleBadgeBg?: string;
  bundleBadgeColor?: string;
  bundleBadgeStyle?: "floating" | "inline";
  bundleRadius?: number;
  bundleLayout?: "stack" | "grid";
  bundleFallbackHtml?: string;
  // Detection-pipeline provenance (wiring round, 2026-11-27): how
  // the bundle was detected, the confidence + gate verdict, the
  // archetype/preset it routed to, and the Tier 3 diagnostics.
  // Written by the analyzer (and by the editor's Paste Rendered
  // HTML recovery); optional — clones saved before the wiring
  // carry none and behave as the legacy path.
  bundlePreset?: BundlePreset;
  bundlePriceLayout?: "stacked" | "inline";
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
  // Widget-wide typography for the bundle block (font size / bold /
  // italic / letter spacing / line height per text element),
  // edited from the Bundle Typography inspector group. Partial —
  // the bundle module normalizes it against its defaults, so
  // clones saved before the Typography round carry none and render
  // exactly as before.
  bundleTypography?: {
    title?: Partial<BundleTextStyle>;
    subtitle?: Partial<BundleTextStyle>;
    price?: Partial<BundleTextStyle>;
    badge?: Partial<BundleTextStyle>;
  };
  // Universal Countdown Cloning fields (client/src/modules/countdown),
  // flat on the form exactly like the bundle* fields: the detection
  // pipeline's model projected through formFieldsFromCountdownModel,
  // read back through countdownModelFromForm. Optional: clones saved
  // before the wiring round carry none and keep the LEGACY countdown
  // rendering (countdownRenderTier 0 / unset).
  countdownRenderTier?: number;
  countdownPlacement?: string;
  countdownLayout?: string;
  countdownHeading?: string;
  countdownSubtext?: string;
  countdownUnits?: CountdownUnitForm[];
  countdownSeparator?: string;
  countdownEndMode?: string;
  countdownEndIso?: string;
  countdownDurationSec?: number;
  countdownDailyCutoff?: string;
  countdownExpiryAction?: string;
  countdownExpiryMessage?: string;
  countdownEndSource?: string;
  countdownEndConfidence?: string;
  countdownEndConfirmed?: boolean;
  countdownBoxBg?: string;
  countdownDigitColor?: string;
  countdownLabelColor?: string;
  countdownHeadingColor?: string;
  countdownBorderColor?: string;
  countdownRadius?: number;
  countdownTokenSource?: string;
  countdownDetectionSource?: string;
  countdownDetectionConfidence?: number;
  countdownGateStatus?: string;
  countdownDiagReason?: string;
  countdownWarnings?: string[];
  /** Build 58 (A3): named extraction-completeness warnings
   *  (e.g. a carousel region whose preserved slides fall
   *  short of the source DOM count) — surfaced on the
   *  draft, never silently dropped. */
  extractionWarnings?: string[];
  // Wave 0 coverage / hydration / generic-capture results carried
  // from the analysis draft (all optional, same rule as above).
  // coverageJson is the Library Coverage payload as a JSON string:
  // {score{total,tier1,tier2,tier3,hydration,ignored,nativePct},
  // assignments, unknownCandidates} — parse via coverageFromForm.
  coverageJson?: string;
  // Wave 0 evidence envelope (JSON string) — see server schema.
  evidenceJson?: string;
  // Phase timings of the producing analysis run (JSON string).
  timingJson?: string;
  // Architectural Reset P1.2/P1.4 (server schema fields, carried
  // through the form so an editor save never drops them):
  // schemaTruncations = the audit list of any trim a save was
  // forced into (empty in the uncapped regime); sourceMassJson =
  // the Conservation-of-Mass record (source totals + verdict).
  schemaTruncations?: string[];
  sourceMassJson?: string;
  hydrationRequired?: boolean;
  hydrationReason?: string;
  suspectedScripts?: string[];
  // Tier 2 generic captures: significant source regions no library
  // plugin claimed, preserved as sanitized scoped HTML.
  genericBlocks?: GenericBlockForm[];
  /** Build 48 (B1): module id -> source region domIndex. */
  sectionDomOrder?: Record<string, number>;
  /** Build 48 (B2/Q1): module id -> top-level source section key,
   *  stamped from the claiming region; renderers emit it as
   *  data-source-section-id for probe-side aggregation. */
  sectionSourceIds?: Record<string, string>;
  // Tier B preserved sections (Phase 2) + the animation record.
  preservedSections?: PreservedSectionForm[];
  animations?: { sectionId: string; name: string; trigger: string; action: string }[];
  guaranteeDays: string;
  shippingNote: string;
  // Feature tiles are an ICON + TEXT construct (like the buy box's
  // trust row): a named Material icon slot, a title and a description.
  // The optional image is set ONLY when the analyzer extracted a
  // real image-card grid (each card's own photo); it is never an
  // invented frame — a previous build's invented frames were
  // rejected, extracted photos are a different thing.
  features: {
    title: string;
    text: string;
    icon: string;
    iconWidth: number;
    image: string;
  }[];
  useCases: {
    label: string;
    image: string;
    focusX?: number;
    focusY?: number;
  }[];
  reviews: {
    name: string;
    role: string;
    text: string;
    stars: number;
    avatar: string;
  }[];
  // Per-frame images the user assigns in the form ("" = not assigned;
  // the preview/export then fall back to extracted media or frames).
  beforeImage: string;
  afterImage: string;
  expertImage: string;
  ebookImage: string;
  introImage: string;
  stats: { value: string; label: string }[];
  // The stats section's own heading + closing button text, verbatim
  // from the source page (e.g. "The Future Is Foot Pain-Free" /
  // "CLAIM OFFER"). Optional: clones saved before the capture render
  // the rings without them.
  statsHeading?: string;
  /** Build 63 (WS-D): the stats_band visual variant
   *  measured from the capture (ring|bar|plain; "" =
   *  unmeasured → legacy ring rendering). */
  statsVariant?: string;
  statsCta?: string;
  expertName: string;
  expertRole: string;
  expertQuote: string;
  // The expert card's sub-heading from the source page, rendered
  // between the portrait and the quote. Optional: clones saved
  // before the capture carry none and render nothing there.
  expertSubheading?: string;
  ebookTitle: string;
  ebookText: string;
  // Measured media-column width (%) of the source's image-with-
  // text section, read by the analyzer from the section's own
  // declared styles. Absent = not measurable on that page; the
  // renderer then uses the archetype's neutral split.
  ebookMediaPct?: number;
  // Measured media position of the same section (Dawn declares
  // it via the grid --reverse modifier). Absent = the
  // archetype's default flow (media left).
  ebookMediaSide?: "left" | "right";
  // The INTRO section's measured split (Reset 2B item 4) — same
  // contract as the ebook pair, anchored on the intro section.
  introMediaPct?: number;
  introMediaSide?: string;
  // Measured text-column vertical alignment of the split
  // sections (build-36 round, Mục A): "center" | "top" | "".
  introTextVAlign?: string;
  // The DIFFERENCE section's measured split (Handoff 3B,
  // Việc 3) — same contract as the intro pair, anchored on
  // the before/after section. Unmeasured → legacy layout.
  differenceMediaPct?: number;
  differenceMediaSide?: string;
  differenceTextVAlign?: string;
  /** Build 59 (F3): the difference section's content-column
   *  prose, rendered under its heading when present. */
  differenceText?: string;
  // WS3 (Handoff 4A): the buy box's own <details> disclosures
  // (V2 — rendered inside the buy box, never the body FAQ),
  // and the mountZone tags for the countdown / marquee models
  // (V4 — "announcement_bar" | "buy_box" | "body_section" | "").
  buyBoxDisclosures?: { q: string; a: string }[];
  countdownMountZone?: string;
  marqueeMountZone?: string;
  // Build 53 (Carbon C): the source document's context —
  // an extensible slot; Build 53 carries ONLY
  // rootFontSizePx (the derived source root size the
  // preserved sections' rem tokens were resolved against
  // at distillation time). A second member is added only
  // when a post-rem trace proves another loss. null =
  // a root rule existed but was unresolvable (fail-closed:
  // sections shipped unresolved). Absent = pre-Build-53
  // draft.
  documentContext?: {
    rootFontSizePx: number | null;
    rootVars?: Record<string, string>;
  };
  // The USE-CASES section's measured vertical padding
  // (Handoff 3B, Việc 2), stamped as --sec-pt / --sec-pb on
  // the module wrapper. 0 = unmeasured.
  useCasePadTopPx?: number;
  useCasePadBottomPx?: number;
  // Use-case carousel geometry (build-36 round, Mục A),
  // Companion role-box measured; 0/false/"" = unmeasured.
  useCaseSlidePct?: number;
  useCaseMediaAspect?: number;
  useCaseNav?: boolean;
  useCaseFullBleed?: boolean;
  useCaseHeadingAlign?: string;
  // Default Variant Fidelity (Reset 2B item 1): the source's
  // initially-selected color (payload selected variant or
  // Companion-observed swatch). Absent/"" = unmeasured.
  defaultColorName?: string;
  // Build 65 (WS1): the source's t0 REST STATE — the indices
  // every purchase/gallery control rests at on cold load,
  // recorded from the capture (never inferred at render).
  // null entries = that channel was not observed in the
  // capture; the rest-state boot leaves it alone.
  restState?: {
    initialTierIndex: number | null;
    initialVariantId: number | null;
    initialOptionIndices: (number | null)[];
    initialGallerySlideIndex: number | null;
    initialCarouselSlideIndex: number | null;
    /** Build 74 (WS2): how many rest channels the source
     *  model HAS (tier + gallery + option groups) — the
     *  Phase-0 gate's expected population. */
    channelsExpected?: number;
  } | null;
  // Bundle price propagation (Reset 2B item 6), Companion-
  // measured: "main" | "sticky" surfaces that follow tier clicks.
  bundlePriceSyncTargets?: string[];
  bundleShowTotal?: boolean;
  // STEP-V3 (Handoff 4B): pricing authority + literal Total
  // label, carried from the draft (Companion-measured).
  bundlePricingAuthority?: string;
  bundleTotalLabel?: string;
  // CLONEABILITY_VERDICT (Handoff 4B WS5), carried from the draft.
  cloneabilityVerdict?: string;
  cloneabilityTriggers?: string[];
  // Capture Vault provenance (Build 43, WS2), carried from the draft.
  vaultCaptureId?: number;
  vaultCapturedAt?: string;
  /** Build 75 (WS1): the vault capture's viewport, when
   *  the draft was built from one. */
  vaultCapturedViewport?: { innerWidth: number; innerHeight: number } | null;
  ctaHeadline: string;
  ctaSubtext: string;
  faqs: {
    q: string;
    a: string;
    icon: string;
    iconImage: string;
    iconWidth: number;
  }[];
  // The comparison table's rows as parsed from the source page's own
  // table markup (criterion verbatim + the Yes/No the page shows for
  // the product's column and the competitor column). When present,
  // the comparison module renders THESE rows; when empty, it falls
  // back to rows derived from the features list. Optional: clones
  // saved before the field existed render via the fallback.
  comparisonRows?: { label: string; ours: boolean; theirs: boolean }[];
  // The competitor column's header verbatim from the source table
  // (e.g. "Others"); empty falls back to "Regular".
  comparisonRival?: string;
  // The comparison section's own heading verbatim from the source
  // page (the heading above its table); empty falls back to a
  // constructed "<brand> vs. <rival>" title.
  comparisonTitle?: string;
  // Product-description bullet points, split out of the buy-box
  // benefits by the analyzer: the buy box shows only its own short
  // lines; these render inside the buy column's "View full details"
  // expander, where the sample keeps its description.
  descriptionPoints?: string[];
  // The buy column's trust row (icon + label items under the buy
  // buttons), captured verbatim from the source page's icon-with-text
  // blocks. Empty/unset → NO trust row renders (Zero-Default
  // Contract: never borrow another page's items).
  trustItems?: { icon: string; label: string }[];
  // The buy box's SIZE CHART element, captured from the source
  // page by the analyzer (popup trigger beside the size picker +
  // the sizing table / chart image inside its dialog). Optional:
  // clones saved before the capture — and pages with no such
  // element — carry none and render no block.
  sizeChartLabel?: string;
  sizeChartIcon?: string;
  sizeChartTitle?: string;
  sizeChartColumns?: string[];
  sizeChartRows?: string[][];
  sizeChartImage?: string;
  // Footnote lines under the sizing table inside the source dialog
  // (e.g. the cutting-lines note + the between-sizes advice),
  // verbatim from the page, editable like the table cells.
  sizeChartNotes?: string[];
  // The eBook card's checklist lines, verbatim from the source page.
  ebookPoints?: string[];
  // --- Visual-editor structure state (all optional: clones saved
  // before these fields existed render exactly as before) ---
  // Per-module heading TEXT override (the Heading sub-section's own
  // words); empty/unset keeps the module's derived heading.
  moduleHeadings?: Record<string, string>;
  // Buy-box block visibility, keyed by block id ("details:sizes",
  // "gallery:media", "faq:row-0"…): eye-hidden blocks and deleted
  // blocks. Both live on the form so the editor's Undo history (form
  // snapshots) restores them, and every renderer/exporter honours
  // them identically.
  hiddenBlocks?: string[];
  deletedBlocks?: string[];
  // The Product Details column's block order (block keys: rating,
  // title, price, benefits, colors, sizes, bundle, cta, trust).
  // Unset = DETAILS_BLOCK_ORDER.
  detailsOrder?: string[];
  // "Edit code" overrides, keyed by node id (a module id,
  // "gallery:media", "details:<block>", "<module>:heading",
  // "faq:row-<i>"): the user's own code for that node, used by the
  // canvas, the previews and the exports instead of the generated
  // code until reset.
  codeOverrides?: Record<string, string>;
  // Global custom CSS from the editor inspector's "Custom CSS"
  // accordion (shopify-theme-editor-ui skill, step 4): applied live
  // in the previews and shipped in the exports (a <style> block in
  // the template's header section and in the preview HTML's head).
  customCss?: string;
  // FAQ disclosure settings (Shopify's Disclosures block shape):
  // open the first row by default, and the summary icon style.
  faqOpenFirst?: boolean;
  /** Build 50 (B50-B3): per-item initial open state measured
   *  from the source FAQ section; wins over faqOpenFirst. */
  faqInitialOpen?: boolean[];
  // Build 56 (G-BEHAVIOR b): disclosure group behaviour —
  // "exclusive" (opening one row closes the others) is set
  // only from measured evidence (the source's shared
  // details name, or the BehaviorProbe's 2-click test);
  // unset = independent rows.
  faqGroupMode?: "independent" | "exclusive";
  faqIconStyle?: "caret" | "plus";
  // Gallery frame corner radius (px), from the Gallery section's
  // Media group. Unset = the long-standing 12px.
  galleryRadius?: number;
  // --- Page regions beyond the original 15 modules, mirrored from
  // the analyzer draft (all optional: clones saved before these
  // fields existed render without the new modules). Text is the
  // source page's own, verbatim, in the page's own language.
  // Announcement marquee messages; empty → the marquee falls back to
  // the derived guarantee/shipping/checkout items.
  marqueeItems?: string[];
  // Marquee text size MEASURED from the source page's declared
  // ticker styles (Stage-3 repair, 2026-11-30, oracle rule);
  // absent → the renderer applies the library standard (19px).
  marqueeFontPx?: number;
  // Promo/giveaway banner image above the buy box.
  promoImage?: string;
  promoAlt?: string;
  // Mirror provenance carried from the analysis (media policy
  // v2): per-file pixel size, dominant colour and responsive
  // variants, keyed by the source URL with the mirrored copy it
  // produced. The render layer reads it for width/height,
  // srcset and loading-frame colours; absent on hand-made or
  // pre-v2 drafts (every lookup then simply misses).
  mediaProvenance?: MediaProvenanceEntry[];
  // Short testimonial carousel (heading + quote cards with dots).
  testimonialsHeading?: string;
  testimonials?: { name: string; text: string; avatar: string }[];
  // In-buy-box cross-sell card.
  upsellTitle?: string;
  upsellText?: string;
  upsellCta?: string;
  upsellImage?: string;
  // The cross-sell card's own badge pill text, verbatim from the
  // source card — rendered as the card's badge, never as a section
  // eyebrow or a tree label.
  upsellBadge?: string;
  // Source <video> players, sanitized by the analyzer to just
  // file URL + poster (pipeline Step 2); renderers look a video's
  // poster up here and always use the app's default player config.
  videoPlayers?: VideoPlayerAttrs[];
  // Countdown / urgency strip: verbatim urgency line + whether the
  // page carries a countdown-timer app block (an app part).
  urgencyText?: string;
  hasCountdown?: boolean;
  // Whether the source page carries a sticky add-to-cart bar
  // (deterministic read). The sticky_bar module now stays in the
  // tree even when this is false (Archetype wave 1: flag, don't
  // drop) — the renderer paints the bar only when this is true.
  // Absent on legacy forms: presence of the module then implies
  // the bar was warranted under the old drop rule.
  stickyBar?: boolean;
  // Payment icons are Shopify-native (the theme renders them from
  // the shop's enabled providers), so the clone NEVER models or
  // renders a payment-icons row. The field stays in the data shape
  // only so old saved clones still parse; it is inert — the analyzer
  // no longer sets it and no renderer reads it.
  paymentIcons?: boolean;
  // Optional HSA/FSA eligibility note.
  hsaNote?: string;
  // UGC gallery: heading verbatim + the section's own media. On the
  // sample this section is a VIDEO slider: `url` is the video's
  // poster face and `video` carries the source video file itself,
  // rendered as a real <video> (poster only as its poster attribute).
  ugcHeading?: string;
  ugcImages?: { url: string; alt: string; video?: string }[];
  // Measured play-toggle diameter (px) of the source's video
  // player chrome, read by the analyzer from the page's declared
  // player CSS when present. Absent = the library's standard
  // chrome size applies.
  ugcPlayPx?: number;
  // The intro section's own heading + body text, verbatim from the
  // source page (e.g. "Walk Pain-Free"); empty keeps the intro on
  // the tagline, as clones saved before this capture do.
  introHeading?: string;
  introText?: string;
  // Per-module highlighted phrase inside the module's heading,
  // extracted from the source page's own highlight markup (the
  // words it wraps in <strong> under title-with-highlight, or
  // colours inline). Renderers wrap exactly this phrase in the
  // accent. Keyed by module id.
  headingHighlights?: Record<string, string>;
  // Per-module heading typography records from the source page
  // (see the HeadingRecord types above). Absent on clones saved
  // before records existed — every consumer falls back to the
  // legacy behaviour for those.
  headingRecords?: Record<string, HeadingRecord>;
  // Modules the analyzer checked and found NO source heading for
  // (server: headingAbsent on the draft). For these, renderers emit
  // NO heading — the invented module defaults below may never fill
  // an extracted module. Absent on clones saved before the field
  // existed (legacy behaviour there, flagged by the gate instead).
  headingAbsent?: string[];
  // Repeated marquee strips: the module ids an extra strip directly
  // follows (marqueeAfter) or directly precedes (marqueeBefore) on
  // the source page. Empty = the strip appears only at the top.
  marqueeAfter?: string[];
  marqueeBefore?: string[];
  // Every ticker strip on the source page, in DOM order, each with
  // its OWN items and anchor (Archetype wave 1). The first strip's
  // items are marqueeItems; strips after the first render as
  // anchored repeats carrying their own items. Absent on clones
  // saved before the field existed — the renderers then fall back
  // to the marqueeAfter/marqueeBefore lists with shared items.
  marqueeStrips?: {
    items: string[];
    after?: string;
    before?: string;
  }[];
  // User-renamed module labels (the settings panel's Rename action),
  // keyed by module id; unset keeps the standard section name.
  moduleLabels?: Record<string, string>;
  // Full review-app section: summary (average / total / breakdown)
  // and its individual review cards.
  reviewSummary?: {
    average: string;
    total: number;
    basedOn: string;
    rows: { stars: number; pct: number; count: number }[];
  } | null;
  fullReviews?: { name: string; title: string; text: string; stars: number }[];
  // Footer: newsletter heading verbatim + link columns.
  footerNewsletter?: string;
  // Build 56 (R4 restored): newsletter subheading copy,
  // the split-sections evidence, and the newsletter
  // section's measured vertical padding (geometry map).
  footerNewsletterSub?: string;
  footerSplitSections?: boolean;
  footerNewsPads?: { top: number; bottom: number } | null;
  // Build 56 (R3 restored): the source buy box's measured
  // slide box (geometry map): slide px size, the media
  // column's share of the section content width, and that
  // content width. Evidence-tagged IR — the gallery's box
  // follows the measurement, never a per-store constant.
  // Null = the capture carried no measurable product
  // media slide.
  // Build 56 (G-TIERA): the features grid's measured media
  // aspect (w/h); null = unmeasured (archetype default).
  featureMediaAspect?: number | null;
  buyBoxSlide?: {
    w: number;
    h: number;
    mediaPct: number;
    contentW: number;
    // Build 57 (WS3): measured column gap; absent on
    // pre-57 drafts (renderer falls back to its constant).
    gapPx?: number;
  } | null;
  footerColumns?: { heading: string; links: string[] }[];
  /** Build 74 (WS4, ruling F8): the footer's legal line
   *  (© line + legal link labels) — a footer whose only
   *  content is legal signals is a REAL footer (0 columns
   *  is valid); this slot carries it so the construct
   *  exists in the draft and renders. */
  footerLegalText?: string;
  layoutHints: LayoutHint[];
  // Per-module section settings (Blocky-style groups: Tiêu đề / Bố
  // cục / Kiểu section), keyed by module id. See ModuleStyle above.
  moduleStyles: Record<string, ModuleStyle>;
  // Values for the Base Section Library schemas (schema-library.ts):
  // per library node id ("product_details", "gallery",
  // "product_information"), the user's overrides over the schema's
  // declared defaults — the template DATA the schema-driven Right
  // Inspector edits. Optional: clones saved before the library
  // existed render every library setting at its schema default.
  schemaValues?: Record<
    string,
    Record<string, string | number | boolean>
  >;
  // Buy-box gallery settings: how the main image fits its frame, and
  // whether a thumbnail strip shows under it. Thumbnails default OFF
  // to match the sample page's format (dots + swipe only).
  galleryFit: "cover" | "contain";
  galleryThumbs: boolean;
  // Buy-box benefits text size (desktop / mobile px), edited from the
  // visual editor's Benefits block panel — Blocky's text-size sliders
  // for that block. Optional: unset means the preview's long-standing
  // 15px, so clones saved before this field render unchanged.
  benefitsTextPxDesktop?: number;
  benefitsTextPxMobile?: number;
  // Buy-box title colour, edited from the visual editor's Title block
  // panel (Blocky's "Title colour"). Optional: unset means the
  // preview's default near-black, so existing clones render unchanged.
  titleColor?: string;
  // Poster image for the intro module when its assigned media is a
  // video file (Blocky's Video group: poster control). Optional.
  introPoster?: string;
  // GIF pasted/uploaded by the USER into the intro module's media
  // frame (the intro GIF slot): when set, the frame renders this
  // animated image INSTEAD of any video or still. User-only —
  // extraction never fills it and applyDraft preserves it across
  // re-analyses, exactly like the logo.
  introGif?: string;
  // --- 5-step pipeline results carried from the analysis draft ---
  // Design tokens read from the source page's CSS (Step 1).
  designTokens?: {
    background: string;
    buttonColor: string;
    accentColor: string;
    fontFamily: string;
    buttonRadius: number;
  };
  // Source brand names / emails flagged inside the copy (Step 2).
  sourceFlags?: { field: string; term: string; kind: "brand" | "email" }[];
  // Page blocks skipped because they map to no whitelist module
  // (Step 3), noted for the user.
  unmappedNotes?: string[];
  // The comparison gate's verdict (Steps 4–5): rounds run, match
  // score, remaining divergences with levels. The editor opens
  // with this list visible.
  analysisDiff?: {
    rounds: number;
    score: number;
    items: { level: "critical" | "warning"; code: string; module: string; message: string }[];
  };
  // Per-step health of the analysis run that produced this form
  // (pipeline hardening): one entry per step, ok=false with the
  // verbatim error message when that step degraded. Shown in the
  // analysis result and in the editor's gate box.
  stepStatuses?: { step: string; ok: boolean; message: string }[];
  // Reviews "Rating summary" lines (Blocky's Customer Reviews panel:
  // Average text "4.80 out of 5", Summary text "Based on … reviews").
  // User-entered only — never extracted or invented; the module shows
  // them above the review cards only when filled.
  reviewsAverageText?: string;
  reviewsSummaryText?: string;
}

// Vietnamese labels for the analysis pipeline's per-step health
// entries (draft.stepStatuses), shared by the analysis result UI
// and the editor's gate box so both name the steps identically.
export const STEP_STATUS_LABELS: Record<string, string> = {
  fetch: "Bước 1 · Tải trang nguồn (HTML/JSON)",
  extract: "Trích xuất nội dung",
  mirror: "Bước 2 · Tải media về storage",
  map: "Bước 3 · Lắp ráp module",
  gate: "Bước 4 · Đối chiếu với trang gốc",
  retry: "Bước 5 · Vòng tự sửa",
};

export function stepStatusLabel(step: string): string {
  return STEP_STATUS_LABELS[step] ?? step;
}

// --- Stored-media URL inventory ----------------------------------
// Mirrored media is stored as document-relative blob URLs
// ("./blobs/<token>", the token being the base64url-encoded blob
// key). Per AGENTS.md ("Canvas Preview & Asset Path Rules") the
// editor canvas renders in the app document itself, so these
// relative paths resolve raw exactly like the form preview;
// only standalone documents built by buildEditorPreviewHtml pin
// a <base> and absolutize them. These two pure helpers are the
// inventory of what counts as a stored-media URL (and which of
// them are videos).

// Every distinct stored-media URL referenced anywhere in the form
// (image fields, gallery/page image lists, video players, UGC
// cards, avatars, per-frame fields…), sorted for a stable key.
export function collectMediaUrls(form: unknown): string[] {
  const found = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      const s = v.trim();
      if (/^\.\/blobs\/\S+$/.test(s) || /^blobs\/\S+$/.test(s)) found.add(s);
      return;
    }
    if (Array.isArray(v)) {
      for (const item of v) walk(item);
      return;
    }
    if (v && typeof v === "object") {
      for (const item of Object.values(v)) walk(item);
    }
  };
  walk(form);
  return [...found].sort();
}

// True when a stored-media URL points at a video file. The blob
// token base64url-decodes to the blob key, which keeps the source
// file name — its extension is the reliable signal; when the token
// does not decode, fall back to an extension in the raw string.
export function isVideoMediaUrl(url: string): boolean {
  const token = url.replace(/^\.\/blobs\//, "").replace(/^blobs\//, "");
  try {
    const b64 = token.replace(/-/g, "+").replace(/_/g, "/");
    const key = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="));
    return /\.(mp4|webm|mov|m4v)$/i.test(key);
  } catch {
    return /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(url);
  }
}

// --- Media resolution per surface (đợt 2 renderer merge) --------
// The ONE renderer emits the stored media token verbatim on the
// editor and standalone surfaces: in the app the token resolves
// against the app document (the shadow host lives in it); in the
// standalone package it resolves against the package's own
// ./blobs/ files. Only the Shopify export rewrites a token, to
// the packaged asset's Liquid asset_url ref. Classification
// (image vs video) NEVER reads the stored string's extension —
// isVideoMediaUrl decodes the blob key.
export type MediaResolveMode = "editor" | "standalone" | "shopify";

export function resolveMediaUrl(
  url: string,
  mode: MediaResolveMode,
  shopifyFileName?: string,
): string {
  if (mode === "shopify") {
    return shopifyFileName ? `{{ '${shopifyFileName}' | asset_url }}` : url;
  }
  return url;
}

// --- Analyze-call recovery (client hardening, 2026-11-26) ---------
// A full analysis regularly runs ~1 minute; the platform's
// confirmation window for the analyzeUrl call can give up first
// ("The app could not confirm the result…") while the server keeps
// running and DOES save the analysis. Such an error is NOT an
// analysis failure: the client switches to polling the history
// until the run's row appears, and only reports a real error when
// the whole wait window passes with no row.

// Compare URLs the way the server stores them (it parses and
// re-serializes the pasted link before saving), so a history row
// can be matched back to the link the user just analyzed.
export function normalizeUrlForCompare(raw: string): string {
  let s = raw.trim();
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    return new URL(s).toString();
  } catch {
    return s;
  }
}

// True when an analyze-call error means "the platform could not
// confirm the result in time" (or the transport timed out /
// aborted) rather than a verdict from the server: the run may
// still be going, so the caller must poll, not report an error.
// The SDK's two generic substitutes belong here too: "Something
// went wrong. Please try again." is what the client receives when
// the worker died mid-run without a readable verdict (crash /
// platform kill — production, 2026-11-27: a Stepprs re-analysis
// surfaced exactly this and the run's outcome was genuinely
// unknown), and "The app is busy right now…" is its 429/5xx twin.
// A real server verdict always carries the server's own sentence,
// so neither generic wording can be one.
export function isUnconfirmedResultError(message: string): boolean {
  return /could not confirm|timed?\s?out|timeout|abort|failed to fetch|network\s?error|load failed|something went wrong\. please try again|app is busy right now/i.test(
    message,
  );
}

export interface AnalysisSummaryLite {
  id: number;
  url: string;
  createdAt: string;
}

// The history row saved by THIS run: same URL as pasted, newer
// than the baseline captured at click time (a 60s clock-skew
// allowance on the stored timestamp).
export function findRecoveredAnalysis<T extends AnalysisSummaryLite>(
  analyses: readonly T[],
  url: string,
  baseline: { maxId: number; startedAt: number } | null,
): T | null {
  const target = normalizeUrlForCompare(url);
  return (
    analyses.find(
      (a) =>
        normalizeUrlForCompare(a.url) === target &&
        (!baseline ||
          (a.id > baseline.maxId &&
            Date.parse(a.createdAt) >= baseline.startedAt - 60_000)),
    ) ?? null
  );
}

// Poll the history until the run's row appears or the wait window
// (maxPolls × delayMs, ~4 minutes by default) runs out. A failed
// poll says nothing about the server run and never stops the wait.
// `sleep`/`isCancelled` are injectable so the loop is unit-testable
// without real timers.
// The lifecycle record of one analyze run, as the recovery poll
// needs it (a lite projection of the server's getAnalysisJob row).
export interface AnalysisJobLite {
  status: string;
  stage: string;
  errorMessage: string;
  analysisId: number | null;
}

// Build 77 (WS-2): the auto-ingestion sentinel. A run whose
// job record carries it is CAPTURING, not failed — the
// message is a precondition signal ("no Vault capture yet,
// one is queued"), and it must never render as a red
// analysis error while the capture flow is active. (Rows
// recorded by pre-Build-77 code carry status "failed" with
// this message; the guard below keeps their display honest
// without a data migration.)
export function isCaptureRequiredMessage(message: string): boolean {
  return /^CAPTURE_REQUIRED:\d+:/.test((message ?? "").trim());
}

// Build 77 (WS-2): the capture failure the recovery card
// renders — a specific {stage, code, message, unitIds}
// parsed from the job's recorded failReason, replacing the
// dead-end generic error on this path.
export interface CaptureFailure {
  stage: "capturing" | "building_draft";
  code: string;
  message: string;
  unitIds: string[];
}

export function parseCaptureFailure(
  failReason: string,
  jobState?: string,
): CaptureFailure {
  const reason = (failReason ?? "").trim();
  if (jobState === "expired") {
    return {
      stage: "capturing",
      code: "EXPIRED",
      message:
        reason ||
        "Hàng chờ chụp đã hết hạn (30 phút không có máy nào nhận việc).",
      unitIds: [],
    };
  }
  if (reason.startsWith("build_failed:")) {
    const detail = reason.slice("build_failed:".length).trim();
    const dropped = /DROPPED[^:]*:\s*(.+)$/.exec(detail);
    if (dropped) {
      const unitIds = (dropped[1] ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      return {
        stage: "building_draft",
        code: "CONSERVATION_DROPPED",
        message: detail,
        unitIds,
      };
    }
    return {
      stage: "building_draft",
      code: "BUILD_FAILED",
      message: detail || "Dựng bản clone thất bại.",
      unitIds: [],
    };
  }
  if (reason === "companion_absent" || reason.includes("needs_companion")) {
    return {
      stage: "capturing",
      code: "NEEDS_COMPANION",
      message:
        "Chưa thấy Companion: hãy mở Chrome có Companion, hệ thống sẽ tự chụp tiếp.",
      unitIds: [],
    };
  }
  if (reason.startsWith("sync_channel_error")) {
    return {
      stage: "capturing",
      code: "SYNC_CHANNEL_ERROR",
      message: reason,
      unitIds: [],
    };
  }
  return {
    stage: "capturing",
    code: reason ? reason.split(":")[0]!.toUpperCase().slice(0, 40) : "CAPTURE_FAILED",
    message: reason || "Chụp tự động thất bại, không rõ lý do.",
    unitIds: [],
  };
}

// True only when a result arriving late still belongs to the run
// the UI is currently waiting on: both ids present and equal. A
// superseded run's success/error (race: run A still in flight when
// the user submits run B) must never be applied over run B.
export function shouldApplyRunResult(
  activeRunId: string | null,
  resultRunId: string | null,
): boolean {
  return (
    activeRunId !== null && resultRunId !== null && activeRunId === resultRunId
  );
}

// A saved analysis younger than this counts as a landing the
// user may have missed. The wizard opens ONLY in
// applyFreshAnalysis (mutation success / recovery): if the app
// remounts while a run is in flight — the user reloads the page,
// or the shell swaps in a freshly published build (builds 12–14
// shipped the same morning) — the in-flight mutation and its
// landing die with the old mount, while the server still saves
// the row. The remounted app then seeds that row into the form
// and the result panel, but the wizard never opens and the
// panel offers no way back into steps 2/3 (user report,
// 2026-11-30, build 14: panel showed "Đã đọc xong · 96/100"
// for bản 91, wizard absent). When the seed load finds the
// newest analysis this fresh, it completes the interrupted
// landing by opening wizard step 2; older rows seed silently,
// exactly as before.
export const FRESH_LANDING_WINDOW_MS = 15 * 60_000;

export function isFreshAnalysisLanding(
  createdAt: string,
  nowMs: number,
): boolean {
  const t = Date.parse(createdAt);
  if (!Number.isFinite(t)) return false;
  const age = nowMs - t;
  // 60s clock-skew allowance, mirroring findRecoveredAnalysis.
  return age >= -60_000 && age <= FRESH_LANDING_WINDOW_MS;
}

export async function pollForRecoveredAnalysis<
  T extends AnalysisSummaryLite,
>(opts: {
  url: string;
  baseline: { maxId: number; startedAt: number } | null;
  list: () => Promise<readonly T[]>;
  maxPolls?: number;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  isCancelled?: () => boolean;
  // Optional run-lifecycle fetcher: when supplied, each tick asks
  // the server how THIS run ended before scanning the history — a
  // failed job stops the wait immediately with the failing stage,
  // and a completed job's saved analysisId counts as found even
  // before the history list reflects it. Without it the behaviour
  // is exactly the original history-only poll.
  job?: () => Promise<AnalysisJobLite | null>;
}): Promise<{
  found: T | null;
  polls: number;
  jobFailed: { stage: string; errorMessage: string } | null;
}> {
  const maxPolls = opts.maxPolls ?? 48;
  const delayMs = opts.delayMs ?? 5000;
  const sleep =
    opts.sleep ??
    ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let polls = 0;
  while (polls < maxPolls) {
    if (opts.isCancelled?.()) return { found: null, polls, jobFailed: null };
    await sleep(delayMs);
    if (opts.isCancelled?.()) return { found: null, polls, jobFailed: null };
    polls += 1;
    // While a job record says this run is STILL RUNNING, a history
    // row for the URL is not the run's result: analyzeUrl saves an
    // early row BEFORE the media mirror (crash protection), and
    // that row still carries the pre-mirror draft — source-CDN
    // links everywhere, the pre-mirror gate verdict (score 0),
    // no step statuses. Accepting it mid-run handed the user an
    // unmirrored clone that was never refreshed when the final
    // save landed (production, 2026-11-28: the user's Local
    // Preview export shipped from exactly that state — 37 source
    // URLs, gate score 0 — while the saved draft 67 was fully
    // mirrored at score 81). So with a job fetcher present, the
    // history shortcut only applies when there is NO job record
    // (legacy runs) — a live record gates the wait until it turns
    // terminal.
    let jobRunning = false;
    if (opts.job) {
      let job: AnalysisJobLite | null = null;
      try {
        job = await opts.job();
      } catch {
        // Skip this tick, like a failed history poll: a failed job
        // fetch is not evidence about the run.
        continue;
      }
      let captureFlowRecord = false;
      if (job?.status === "failed") {
        // Build 77 (WS-2): a "failed" record whose message
        // is the CAPTURE_REQUIRED sentinel is a capturing
        // run mis-recorded by older code — never surface it
        // as this run's failure. The sentinel path saved no
        // early row (the throw precedes the pipeline), so
        // the history scan below stays valid: the capture
        // flow's own saved row is this run's landing.
        if (!isCaptureRequiredMessage(job.errorMessage)) {
          return {
            found: null,
            polls,
            jobFailed: { stage: job.stage, errorMessage: job.errorMessage },
          };
        }
        captureFlowRecord = true;
      }
      // Build 79: a record still in the capturing stage is
      // the same shape in its honest form — the draft is
      // built by the capture flow (possibly in another tab)
      // and saved through buildDraftFromVault, never through
      // this run's pipeline, so no early row exists and the
      // history scan is the landing detector. Gating on it
      // blinded the poller for the full window while the
      // saved draft sat in history (aervena, stamp 78:
      // draft 266 saved at +86s, false timeout at 5 min).
      if (job?.status === "running" && job.stage === "capturing") {
        captureFlowRecord = true;
      }
      if (
        job &&
        (job.status === "completed" ||
          job.status === "completed_with_warnings") &&
        job.analysisId != null
      ) {
        return {
          found: {
            id: job.analysisId,
            url: opts.url,
            createdAt: new Date().toISOString(),
          } as T,
          polls,
          jobFailed: null,
        };
      }
      jobRunning = job != null && !captureFlowRecord;
    }
    if (jobRunning) continue;
    try {
      const rows = await opts.list();
      const found = findRecoveredAnalysis(rows, opts.url, opts.baseline);
      if (found) return { found, polls, jobFailed: null };
    } catch {
      // Keep waiting: a failed poll is not evidence about the run.
    }
  }
  // Build 79: final reconciliation before any timeout
  // verdict — one last history check by URL. A draft saved
  // during the window (by any tab, through any path) is the
  // landing; the timeout message must never claim "chưa
  // thấy bản phân tích được lưu" over a row that exists.
  if (!opts.isCancelled?.()) {
    try {
      const rows = await opts.list();
      const found = findRecoveredAnalysis(rows, opts.url, opts.baseline);
      if (found) return { found, polls, jobFailed: null };
    } catch {
      // The timeout verdict stands on the polls already made.
    }
  }
  return { found: null, polls, jobFailed: null };
}

// The honest error shown when the wait window passes with no row:
// it states how long the user actually waited.
export function recoveryTimeoutMessage(waitedMs: number): string {
  const mins = Math.max(1, Math.round(waitedMs / 60_000));
  return `Đã chờ ${mins} phút nhưng vẫn chưa thấy bản phân tích của link này được lưu — máy chủ có thể vẫn đang xử lý, hoặc lượt chạy đã lỗi thật. Đợi thêm ít phút rồi tải lại trang: nếu phân tích đã xong, bản clone sẽ tự hiện trong mục “Các trang đã clone” bên dưới; nếu vẫn không có, hãy bấm Phân tích lại.`;
}

// The labels the cloned PAGE itself shows for the buy-box controls,
// in the source page's own language: the label captured from the
// source page when the analysis read one, otherwise an English
// default matching typical source wording (Stepprs shows "COLOR"
// and "SHOE SIZE"). The tool's own UI never uses these — they exist
// so no tool-language string ever leaks into the rendered page.
export function pageLabels(form: CloneForm): {
  color: string;
  size: string;
  addToCart: string;
  buyNow: string;
} {
  const pick = (v: string | undefined, dflt: string) =>
    v && v.trim() ? v.trim() : dflt;
  // Build 75 (WS5, owner ruling 2026-11-29): the buy
  // button's label is a CONSTANT — a price suffix the
  // source's dynamic button carried ("ADD TO CART —
  // $39.95", FeetyFirst) is stripped here, the single
  // label source for the buy button and the sticky bar
  // on every surface.
  const atc = pick(form.addToCartText, "Add to Cart").replace(
    /\s*[—–\-|·•]?\s*(?:[$€£¥]\s?\d[\d.,]*(?:\s?(?:USD|AUD|EUR|GBP|CAD))?|\d[\d.,]*\s*(?:[$€£¥]|USD|AUD|EUR|GBP|CAD))\s*$/i,
    "",
  ).trim();
  return {
    color: pick(form.colorLabel, "COLOR"),
    size: pick(form.sizeLabel, "SHOE SIZE"),
    addToCart: atc || "Add to Cart",
    buyNow: pick(form.buyNowText, "Buy Now"),
  };
}

export interface ModuleState {
  id: string;
  enabled: boolean;
}

// How a section was laid out on the analyzed source page, as extracted by
// the server (carousel/slider/grid/list, column count, heading size).
export interface LayoutHint {
  section: string;
  layout: string;
  columns: number;
  // Mobile heading size (px). From the inference pass this is a
  // guess; when the deterministic pass measured the heading on the
  // page itself (Dawn heading scale classes), headingPxDesktop
  // carries the measured desktop size alongside it and the pair wins.
  headingPx: number;
  headingPxDesktop?: number;
}

export type ModuleId = Draft["detectedSections"][number];

export const MODULES: { id: ModuleId; label: string; hint: string }[] = [
  { id: "gallery", label: "Gallery", hint: "Slider ảnh sản phẩm (section riêng, đứng đầu khung mua)" },
  { id: "product_details", label: "Product Details", hint: "Cột chi tiết: đánh giá, tiêu đề, giá, màu/size, combo, nút mua" },
  { id: "trust_marquee", label: "Dải chữ chạy tin cậy", hint: "Marquee cam kết chạy ngang" },
  { id: "promo_banner", label: "Banner khuyến mãi đầu trang", hint: "Ảnh banner ngang (giveaway) phía trên khung mua" },
  { id: "testimonials", label: "Carousel trích dẫn ngắn", hint: "Trích dẫn khách hàng dạng carousel, 1 thẻ/lượt, có chấm" },
  { id: "upsell", label: "Thẻ bán chéo trong khung mua", hint: "Thẻ sản phẩm liên quan: ảnh trái + chữ phải + nút" },
  { id: "countdown", label: "Dải đếm ngược & cam kết", hint: "Đồng hồ đếm ngược clone thật (Universal Countdown Cloning) + dòng cam kết nguyên văn" },
  // Wave 0 generic capture: "generic_block" joins the server's
  // MODULE_IDS / detectedSections enum with the countdown wiring
  // round; the cast keeps this list compiling against drafts saved
  // before that enum lands (the id is a real member once it does).
  { id: "generic_block" as ModuleId, label: "Generic block (chưa nhận diện)", hint: "Vùng trang chưa có plugin nhận diện — giữ lại nguyên khối HTML đã sanitize (Tier 2)" },
  { id: "intro", label: "Giới thiệu mở đầu", hint: "Tagline lớn + khung video" },
  { id: "difference", label: "Khác biệt Before / After", hint: "Slider kéo so sánh 2 ảnh (kiểu Shopify)" },
  { id: "features", label: "Tính năng nổi bật", hint: "Lưới các tính năng chính" },
  { id: "use_cases", label: "Dùng cho ai", hint: "Carousel thẻ dọc 4:5, 3 thẻ trên màn hình rộng" },
  { id: "ugc", label: "Thư viện UGC", hint: "Video carousel: thẻ lớn + lộ mép, mũi tên hai mép, poster có nút play bấm mới phát" },
  { id: "reviews", label: "Reviews theo nghề", hint: "Thẻ đánh giá của khách" },
  { id: "stats", label: "Số liệu nổi bật", hint: "Hàng con số ấn tượng" },
  { id: "sale_banner", label: "Banner khuyến mãi", hint: "Combo / giảm giá theo số lượng" },
  { id: "comparison", label: "Bảng so sánh", hint: "Sản phẩm của bạn vs loại thường" },
  { id: "expert", label: "Chuyên gia khuyên dùng", hint: "Một cột hẹp ở giữa: tiêu đề, ảnh 1:1, trích dẫn bên dưới" },
  { id: "ebook", label: "Tặng eBook", hint: "Quà tặng kèm khi mua" },
  { id: "guarantee", label: "Cam kết & giao hàng", hint: "Đổi trả + vận chuyển" },
  { id: "faq", label: "Câu hỏi thường gặp", hint: "Accordion FAQ" },
  { id: "cta", label: "Kêu gọi mua cuối trang", hint: "Headline + nút mua chốt" },
  { id: "sticky_bar", label: "Thanh mua dính", hint: "Thanh mua cố định ở đáy khi cuộn trang" },
  { id: "footer", label: "Chân trang & newsletter", hint: "Ô đăng ký email + các cột link cuối trang" },
];

export function defaultModules(): ModuleState[] {
  return MODULES.map((m) => ({ id: m.id, enabled: true }));
}

// Item constructors with the icon slot defaulted (Shopify's Icon block
// width default is 32px). `defaultIconFor` fills the glyph from the
// item's own words when the text is already known (sample, analysis).
export function benefitItem(text = ""): CloneForm["benefits"][number] {
  return {
    text,
    icon: defaultIconFor(text),
    iconImage: "",
    iconWidth: 20,
  };
}

export function featureItem(
  title = "",
  text = "",
  image = "",
): CloneForm["features"][number] {
  return {
    title,
    text,
    icon: defaultIconFor(`${title} ${text}`),
    iconWidth: DEFAULT_ICON_WIDTH,
    image,
  };
}

export function faqItem(q = "", a = ""): CloneForm["faqs"][number] {
  return {
    q,
    a,
    icon: defaultIconFor(`${q} ${a}`),
    iconImage: "",
    iconWidth: 24,
  };
}

// ---------------------------------------------------------------------
// Module → Shopify construct mapping. Governing principle for every
// module in this app: before a module is built, the corresponding part
// of the reference page is mapped to its proper Shopify construct
// (section/block type + its settings + its behaviour), and the app's
// module IS that construct — the form exposes the construct's settings
// (image pickers for image settings, icon pickers for icon settings),
// the preview renders the construct's behaviour, and the export stamps
// the construct name into the generated section. Shown to the user as a
// table in the app; `appPart` flags what stays an app/code part.
// ---------------------------------------------------------------------
export interface ShopifyConstruct {
  module: string;
  construct: string;
  settings: string;
  behaviour: string;
  appPart: string;
}

export const SHOPIFY_MAP: ShopifyConstruct[] = [
  { module: "Gallery", construct: "Product media (block of Product information)", settings: "Carousel, chấm phân trang tròn trong khung, media fit Cover/Contain, bo góc", behaviour: "Kéo/vuốt + chấm để chuyển ảnh; chọn màu ở Product Details nhảy gallery tới ảnh của màu đó", appPart: "—" },
  { module: "Product Details", construct: "Details (block group of Product information)", settings: "Rating, tiêu đề, khối giá, lợi ích, variant picker (swatch + lưới pill size), combo, nút mua, hàng icon tin cậy, block mô tả dạng chữ thường", behaviour: "Chọn màu/size cập nhật gallery + trạng thái chọn; giá luôn là giá sản phẩm", appPart: "Ô chọn combo trong khung mua clone theo Universal Bundle Cloning — xem hàng “Bundle / combo” bên dưới" },
  { module: "Dải chữ chạy tin cậy", construct: "Announcement bar / Marquee (section)", settings: "Các mục chữ lặp lại", behaviour: "Tự cuộn ngang liên tục", appPart: "—" },
  { module: "Giới thiệu mở đầu", construct: "Media with text (section)", settings: "Khối media (video/ảnh) + rich text, từ khoá tô màu nhấn", behaviour: "Phát video nhúng / hiện ảnh đã gán", appPart: "—" },
  { module: "Khác biệt Before / After", construct: "Comparison slider (custom section)", settings: "Ảnh Before, ảnh After, tiêu đề, đoạn text", behaviour: "Thanh trượt range 0–100 kéo để lộ dần ảnh After", appPart: "Dawn/Horizon không có block gốc — app tự sinh code tương đương" },
  { module: "Tính năng nổi bật", construct: "Multicolumn (section)", settings: "Mỗi cột: icon hoặc ảnh, tiêu đề, text", behaviour: "Lưới cột (tối đa 4 cột trên desktop)", appPart: "—" },
  { module: "Dùng cho ai", construct: "Slideshow (section)", settings: "Mỗi slide: ảnh dọc 4:5 + chú thích", behaviour: "Carousel 3 thẻ trên desktop, vuốt/bấm trên mobile", appPart: "—" },
  { module: "Reviews theo nghề", construct: "Testimonials — slideshow of quote blocks", settings: "Avatar, trích dẫn, tên, nghề, số sao", behaviour: "Lưới/carousel thẻ review", appPart: "—" },
  { module: "Số liệu nổi bật", construct: "Multicolumn — number + label blocks", settings: "Mỗi khối: con số + nhãn", behaviour: "Hàng ngang các khối số liệu", appPart: "—" },
  { module: "Bundle / combo (trong khung mua)", construct: "Custom Liquid block (Universal Bundle Cloning — client/src/modules/bundle)", settings: "Header, màu nhấn + token CSS thật của widget gốc; từng gói: title, subtitle, discount badge, highlight badge, price, compare-at, unit suffix, gift bar, variant lồng trong gói", behaviour: "Clone giao diện thật của widget gốc (badge nổi nowrap, bấm đổi gói đổi viền/radio/nền thật); chọn gói chỉ đổi trạng thái hiển thị — logic giá & checkout nối sau trên Shopify", appPart: "Xuất Shopify thành 1 block custom-liquid độc lập, CSS khóa 100% dưới #bundle-{{ block.id }}; sau này hoặc thay bằng App Block của app bundle thật, hoặc gắn logic giỏ hàng vào chính block này" },
  { module: "Banner khuyến mãi", construct: "App slot — BUNDLE APP SLOT in the exported template", settings: "Thẻ combo ví dụ tĩnh để giữ bố cục", behaviour: "Khối tĩnh, không có logic chọn gói hay tính giá", appPart: "APP — app bundle thay thế toàn bộ khối này khi lên Shopify" },
  { module: "Bảng so sánh", construct: "Table (inside a custom section)", settings: "Hàng tiêu chí, cột của bạn tô nổi bật, dấu ✓/✗", behaviour: "Bảng tĩnh dễ quét mắt", appPart: "—" },
  { module: "Chuyên gia khuyên dùng", construct: "Image with text — centered single-column variant", settings: "Tiêu đề, ảnh 1:1, trích dẫn, tên, chức danh", behaviour: "Một cột hẹp tối đa ~600px ở giữa trang", appPart: "—" },
  { module: "Tặng eBook", construct: "Image with text (section)", settings: "Ảnh bìa, tiêu đề, danh sách gạch đầu dòng, nút", behaviour: "Hai cột: bìa + nội dung", appPart: "Gửi eBook tự động sau mua là app/email flow" },
  { module: "Cam kết & giao hàng", construct: "Icons with text (blocks)", settings: "Mỗi khối: icon + tiêu đề + text", behaviour: "Hàng thẻ cam kết", appPart: "—" },
  { module: "Câu hỏi thường gặp", construct: "Collapsible tabs / disclosure rows", settings: "Mỗi hàng: icon, câu hỏi, câu trả lời", behaviour: "Bấm để mở/đóng từng hàng (accordion)", appPart: "—" },
  { module: "Kêu gọi mua cuối trang", construct: "Banner (section)", settings: "Tiêu đề, text, nút mua", behaviour: "Khối chốt trang căn giữa", appPart: "Ô đăng ký email (newsletter) thuộc footer của theme, không nằm trong template sản phẩm" },
  { module: "Dải đếm ngược & cam kết", construct: "Custom Liquid block (Universal Countdown Cloning — client/src/modules/countdown)", settings: "Vị trí, layout (boxed/inline/pill), heading, subtext, từng unit + nhãn, hành vi kết thúc (cố định / evergreen / reset hằng ngày) và token CSS thật của timer gốc", behaviour: "Clone đồng hồ đếm ngược THẬT: tự tick trên canvas/preview/export, evergreen lưu deadline theo từng khách (localStorage), chạy hành động khi hết giờ (ẩn / về 0 / hiện thông báo / chạy lại)", appPart: "Xuất Shopify thành 1 block custom-liquid độc lập, CSS khóa 100% dưới #countdown-{{ block.id }}; Tier 3 (app mount / JS-only / fetch bị chặn) xuất thẻ chẩn đoán thay vì đồng hồ giả" },
  { module: "Generic block (chưa nhận diện)", construct: "Custom Liquid block (Tier 2 generic capture — Wave 0 coverage)", settings: "Nhãn khối + HTML đã sanitize của vùng trang gốc, CSS scoped theo khối", behaviour: "Render tĩnh nguyên khối đã giữ lại; không có tương tác riêng", appPart: "Cổng phủ thư viện gắn cờ flag_unrecognized_component — ứng viên để thư viện học thêm construct mới" },
  { module: "Thư viện UGC", construct: "Video carousel (section)", settings: "Tiêu đề nguyên văn (kèm đoạn highlight) + các video của khách (poster + nút play)", behaviour: "1 thẻ lớn gần trọn bề ngang, thẻ kề lộ mép hai bên, mũi tên ‹ › ở hai mép, chấm dưới thẻ; kéo/vuốt chuyển thẻ; bấm nút play mới phát video ngay trong thẻ, không tự chạy", appPart: "—" },
  { module: "Reviews đầy đủ", construct: "Review app block (Judge.me / Loox…)", settings: "—", behaviour: "KHÔNG clone: mục Customer Reviews thuộc app review của Shopify, bản clone bỏ hẳn section này", appPart: "APP — toàn bộ mục review do app reviews đảm nhiệm trên store thật" },
  { module: "Banner khuyến mãi đầu trang", construct: "Image banner (section)", settings: "Ảnh banner ngang + alt", behaviour: "Ảnh tĩnh toàn bề ngang phía trên khung mua", appPart: "—" },
  { module: "Carousel trích dẫn ngắn", construct: "Slideshow of quote blocks (section)", settings: "Tiêu đề + từng trích dẫn: avatar, nội dung, tên", behaviour: "Carousel 1 thẻ/lượt, có chấm, tự chuyển", appPart: "Nhiều trang nạp phần này bằng app reviews — khi HTML không có, module không xuất hiện" },
  { module: "Thẻ bán chéo trong khung mua", construct: "Featured product card (block)", settings: "Ảnh, tiêu đề, mô tả, chữ nút + link sản phẩm liên quan", behaviour: "Thẻ ngang bấm được trong cột mua", appPart: "—" },
  { module: "Thanh mua dính", construct: "Sticky add-to-cart bar (theme/app component)", settings: "Ảnh nhỏ + tên + giá + nút mua", behaviour: "Cố định ở đáy màn hình khi cuộn qua khung mua", appPart: "Trên store thật thường là tính năng theme/app — bản clone xuất markup sticky tương đương" },
  { module: "Chân trang & newsletter", construct: "Email signup + footer link columns (theme sections)", settings: "Tiêu đề newsletter + các cột link", behaviour: "Khối cuối trang: ô email + cột link", appPart: "Gửi email thật do theme/Shopify xử lý khi gắn lên store" },
];

// Migrate a module list saved under an older module model to the
// current one: the lumped "main" buy box expands into the adjacent
// gallery + product_details pair, and the removed Customer Reviews
// module (reviews_full — a Shopify review app owns that section now)
// drops out. Positions and enabled flags are otherwise preserved.
export function migrateModules(modules: ModuleState[]): ModuleState[] {
  const out: ModuleState[] = [];
  for (const m of modules) {
    if (m.id === "reviews_full") continue;
    if (m.id === "main") {
      if (!out.some((x) => x.id === "gallery"))
        out.push({ id: "gallery", enabled: m.enabled });
      if (!out.some((x) => x.id === "product_details"))
        out.push({ id: "product_details", enabled: m.enabled });
      continue;
    }
    if (!out.some((x) => x.id === m.id)) out.push(m);
  }
  return out;
}

// Reorder + enable the module list to mirror the sections detected on the
// analyzed page: detected modules come first, in page order, enabled; the
// rest keep their default order and stay available but off.
export function modulesFromDetected(detected: string[]): ModuleState[] {
  const seen = new Set<string>();
  const out: ModuleState[] = [];
  for (const id of migrateModules(
    detected.map((id) => ({ id, enabled: true })),
  )) {
    if (MODULES.some((m) => m.id === id.id) && !seen.has(id.id)) {
      seen.add(id.id);
      out.push({ id: id.id, enabled: true });
    }
  }
  for (const m of MODULES) {
    if (!seen.has(m.id)) out.push({ id: m.id, enabled: false });
  }
  return out;
}

// Canonical name→hex table — mirrors the server's COLOR_HEX in
// server/src/actions.ts EXACTLY (same names, same hexes). Both
// extraction paths and this fallback resolve a known color name to the
// table hex, so the same color can never come back with two different
// hexes on two runs.
// ---------------------------------------------------------------------
// Editor structure model (Shopify Theme Editor shape): the left tree
// is built from these pure helpers so the editor UI and the test
// suite walk the SAME structure. Every module expands into a Heading
// sub-section + a Content sub-section; the buy box follows item 1's
// split instead (Gallery section, then the Product Details section
// whose child blocks nest in groups, like Shopify's Details > Header
// subgroup and Buy buttons group).
// ---------------------------------------------------------------------

// The buy-column trust row renders ONLY the items the analysis
// captured from the source page itself. There is deliberately NO
// default set: the previous fallback (a fixed trio copied from
// one reference page) leaked that page's promises into every
// clone whose own trust row failed to extract — a Zero-Default
// Contract violation (AGENTS.md §7), removed 2026-11-28 after the
// FeetyFirst clone rendered Stepprs-flavoured commitments its
// source never made. Empty extraction → no row renders.
export function trustItemsFor(
  form: CloneForm,
): { icon: string; label: string }[] {
  return (form.trustItems ?? []).filter((t) => t.label.trim());
}

// The Benefits block's items: the form's benefit bullets MINUS any
// whose text is one of the trust row's labels. Some source pages
// (and older analyses) carry the trust lines inside the benefits
// list; those lines belong to the trust row at the buy column's tail
// and must never render twice in the same buy box.
export function buyBoxBenefits(
  form: CloneForm,
): CloneForm["benefits"] {
  const trustLabels = new Set(
    trustItemsFor(form).map((t) => t.label.trim().toLowerCase()),
  );
  return form.benefits.filter(
    (b) => !trustLabels.has(b.text.trim().toLowerCase()),
  );
}

// The clone's size-chart element, normalised for the renderers:
// null when the source page has no such element (or the user
// cleared it) — every surface then renders no Size Chart block.
// The label defaults to the construct's standard wording when the
// page's trigger carried only an icon.
export function sizeChartFor(form: CloneForm): {
  label: string;
  icon: string;
  title: string;
  columns: string[];
  rows: string[][];
  image: string;
  notes: string[];
} | null {
  const label = (form.sizeChartLabel ?? "").trim();
  const rows = (form.sizeChartRows ?? []).filter((r) => r.some((c) => c.trim()));
  const image = (form.sizeChartImage ?? "").trim();
  if (!label && rows.length === 0 && !image) return null;
  return {
    label: label || "SIZE CHART",
    icon: (form.sizeChartIcon ?? "").trim() || "straighten",
    title: (form.sizeChartTitle ?? "").trim(),
    columns: (form.sizeChartColumns ?? []).map((c) => c.trim()),
    rows,
    image,
    notes: (form.sizeChartNotes ?? []).map((n) => n.trim()).filter(Boolean),
  };
}

// ---------------------------------------------------------------------
// Universal Countdown Cloning — form wiring (mirrors the bundle
// wiring in client/src/modules/bundle/schema.ts): the detection
// pipeline's CountdownModel persists on the form as flat
// countdown* fields, and these two projections are the ONLY
// model <-> form mappings — the analyzer writes the draft through
// the same field names and the editor's Paste Rendered HTML
// recovery patches the form through formFieldsFromCountdownModel.
// ---------------------------------------------------------------------

/** The full flat countdown field set (the LOCKED draft contract),
 *  in its required form: what formFieldsFromCountdownModel returns
 *  and what a fresh analysis's draft carries. */
export interface CountdownFormFields {
  countdownRenderTier: number;
  countdownPlacement: string;
  countdownLayout: string;
  countdownHeading: string;
  countdownSubtext: string;
  countdownUnits: CountdownUnitForm[];
  countdownSeparator: string;
  countdownEndMode: string;
  countdownEndIso: string;
  countdownDurationSec: number;
  countdownDailyCutoff: string;
  countdownExpiryAction: string;
  countdownExpiryMessage: string;
  countdownEndSource: string;
  countdownEndConfidence: string;
  countdownEndConfirmed: boolean;
  countdownBoxBg: string;
  countdownDigitColor: string;
  countdownLabelColor: string;
  countdownHeadingColor: string;
  countdownBorderColor: string;
  countdownRadius: number;
  countdownTokenSource: string;
  countdownDetectionSource: string;
  countdownDetectionConfidence: number;
  countdownGateStatus: string;
  countdownDiagReason: string;
  countdownWarnings: string[];
}

const CD_UNIT_ORDER: CountdownUnitKind[] = [
  "days",
  "hours",
  "minutes",
  "seconds",
];
const CD_PLACEMENTS: CountdownPlacement[] = [
  "buy_box",
  "announcement_bar",
  "section_banner",
  "cart_drawer",
];
const CD_LAYOUTS: CountdownLayout[] = [
  "boxed_digits",
  "inline_colon",
  "minimal_pill",
];
const CD_END_MODES: CountdownEndMode[] = [
  "fixed_datetime",
  "evergreen_duration",
  "daily_reset",
  "unknown",
];
const CD_END_SOURCES: CountdownEndSource[] = [
  "data_attr",
  "inline_script_ast",
  "embedded_json",
  "static_digits_inferred",
  "fallback_default",
];
const CD_CONFIDENCES: CountdownConfidence[] = ["high", "medium", "low"];
const CD_EXPIRY_ACTIONS: CountdownExpiryAction[] = [
  "hide",
  "show_zero",
  "show_message",
  "restart",
];
const CD_TOKEN_SOURCES: CountdownTokenSource[] = [
  "inline_css",
  "stylesheet_css",
  "atc_button_fallback",
  "neutral",
];
const CD_DETECTION_SOURCES: CountdownDetectionSource[] = [
  "dom_scoring",
  "embedded_json",
  "app_mount_only",
  "script_footprint_only",
  "none",
];
const CD_GATE_STATUSES: CountdownGateStatus[] = [
  "pass",
  "flag_uncertain",
  "flag_ambiguous",
  "flag_requires_review",
];

function pickEnum<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  fallback: T,
): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** The default / empty countdown form state: tier 0 (LEGACY — no
 *  cloned model, the module keeps its pre-wiring app-slot
 *  rendering), neutral tokens, H/M/S units and an UNKNOWN end
 *  behavior at low confidence from the fallback default — an empty
 *  state never fabricates an end time silently. */
export function countdownFormDefaults(): CountdownFormFields {
  const t = DEFAULT_COUNTDOWN_TOKENS;
  return {
    countdownRenderTier: 0,
    countdownPlacement: "buy_box",
    countdownLayout: "boxed_digits",
    countdownHeading: "",
    countdownSubtext: "",
    countdownUnits: defaultCountdownUnits().map((u) => ({
      unit: u.unit,
      label: u.label,
      initialValue: u.initial_static_value,
    })),
    countdownSeparator: ":",
    countdownEndMode: "unknown",
    countdownEndIso: "",
    countdownDurationSec: 0,
    countdownDailyCutoff: "",
    countdownExpiryAction: "show_zero",
    countdownExpiryMessage: "",
    countdownEndSource: "fallback_default",
    countdownEndConfidence: "low",
    countdownEndConfirmed: false,
    countdownBoxBg: t.box_bg,
    countdownDigitColor: t.digit_color,
    countdownLabelColor: t.label_color,
    countdownHeadingColor: t.heading_color,
    countdownBorderColor: t.border_color,
    countdownRadius: t.border_radius,
    countdownTokenSource: t.token_source,
    countdownDetectionSource: "none",
    countdownDetectionConfidence: 0,
    countdownGateStatus: "pass",
    countdownDiagReason: "",
    countdownWarnings: [],
  };
}

/** Normalize the editable form into the render-ready CountdownModel
 *  (the countdown mirror of bundleDataFromForm). Units keep the
 *  model's strictly descending order; unknown unit kinds drop. The
 *  container background has no flat form field of its own — it is
 *  the countdown module's section background (moduleStyles), with
 *  the neutral token default behind it. */
export function countdownModelFromForm(form: CloneForm): CountdownModel {
  const t = DEFAULT_COUNTDOWN_TOKENS;
  const units = (form.countdownUnits ?? [])
    .filter((u) => CD_UNIT_ORDER.includes(u.unit as CountdownUnitKind))
    .map((u) => ({
      unit: u.unit as CountdownUnitKind,
      label: u.label,
      initial_static_value: u.initialValue || "00",
    }))
    .sort(
      (a, b) => CD_UNIT_ORDER.indexOf(a.unit) - CD_UNIT_ORDER.indexOf(b.unit),
    );
  const tier = form.countdownRenderTier ?? 0;
  const warnings = [...(form.countdownWarnings ?? [])];
  return {
    placement: pickEnum(form.countdownPlacement, CD_PLACEMENTS, "buy_box"),
    layout: pickEnum(form.countdownLayout, CD_LAYOUTS, "boxed_digits"),
    heading_text: (form.countdownHeading ?? "").trim() || undefined,
    subtext: (form.countdownSubtext ?? "").trim() || undefined,
    units: units.length > 0 ? units : defaultCountdownUnits(),
    separator: form.countdownSeparator ?? ":",
    end_behavior: {
      mode: pickEnum(form.countdownEndMode, CD_END_MODES, "unknown"),
      fixed_end_iso: (form.countdownEndIso ?? "").trim() || undefined,
      evergreen_seconds:
        (form.countdownDurationSec ?? 0) > 0
          ? form.countdownDurationSec
          : undefined,
      daily_cutoff_hhmm: (form.countdownDailyCutoff ?? "").trim() || undefined,
      expiry_action: pickEnum(
        form.countdownExpiryAction,
        CD_EXPIRY_ACTIONS,
        "show_zero",
      ),
      expiry_message: (form.countdownExpiryMessage ?? "").trim() || undefined,
      source: pickEnum(
        form.countdownEndSource,
        CD_END_SOURCES,
        "fallback_default",
      ),
      confidence: pickEnum(form.countdownEndConfidence, CD_CONFIDENCES, "low"),
      user_confirmed: form.countdownEndConfirmed === true,
    },
    tokens: {
      container_bg:
        (form.moduleStyles?.["countdown"]?.bg ?? "").trim() || t.container_bg,
      box_bg: (form.countdownBoxBg ?? "").trim() || t.box_bg,
      digit_color: (form.countdownDigitColor ?? "").trim() || t.digit_color,
      label_color: (form.countdownLabelColor ?? "").trim() || t.label_color,
      heading_color:
        (form.countdownHeadingColor ?? "").trim() || t.heading_color,
      border_color: (form.countdownBorderColor ?? "").trim() || t.border_color,
      border_radius:
        typeof form.countdownRadius === "number" && form.countdownRadius >= 0
          ? form.countdownRadius
          : t.border_radius,
      token_source: pickEnum(
        form.countdownTokenSource,
        CD_TOKEN_SOURCES,
        "neutral",
      ),
    },
    diagnostics: {
      tier: tier === 3 ? "tier3_hydration_stub" : "tier1_preset",
      fetch_status:
        (form.countdownDiagReason ?? "") === "fetch_blocked" ||
        warnings.includes("fetch_blocked")
          ? "blocked"
          : "ok",
      detection_source: pickEnum(
        form.countdownDetectionSource,
        CD_DETECTION_SOURCES,
        "none",
      ),
      confidence: form.countdownDetectionConfidence ?? 0,
      gate_status: pickEnum(form.countdownGateStatus, CD_GATE_STATUSES, "pass"),
      warnings,
    },
  };
}

/** Project a CountdownModel back onto the flat form fields — the
 *  editor applies it with a single onPatch (Paste Rendered HTML
 *  recovery), so a paste upgrades the countdown and its gate flags
 *  together and touches nothing else on the form. */
export function formFieldsFromCountdownModel(
  model: CountdownModel,
): CountdownFormFields {
  const eb = model.end_behavior;
  const t = model.tokens;
  const d = model.diagnostics;
  return {
    countdownRenderTier: d.tier === "tier3_hydration_stub" ? 3 : 1,
    countdownPlacement: model.placement,
    countdownLayout: model.layout,
    countdownHeading: model.heading_text ?? "",
    countdownSubtext: model.subtext ?? "",
    countdownUnits: model.units.map((u) => ({
      unit: u.unit,
      label: u.label,
      initialValue: u.initial_static_value,
    })),
    countdownSeparator: model.separator,
    countdownEndMode: eb.mode,
    countdownEndIso: eb.fixed_end_iso ?? "",
    countdownDurationSec: eb.evergreen_seconds ?? 0,
    countdownDailyCutoff: eb.daily_cutoff_hhmm ?? "",
    countdownExpiryAction: eb.expiry_action,
    countdownExpiryMessage: eb.expiry_message ?? "",
    countdownEndSource: eb.source,
    countdownEndConfidence: eb.confidence,
    countdownEndConfirmed: eb.user_confirmed === true,
    countdownBoxBg: t.box_bg,
    countdownDigitColor: t.digit_color,
    countdownLabelColor: t.label_color,
    countdownHeadingColor: t.heading_color,
    countdownBorderColor: t.border_color,
    countdownRadius: t.border_radius,
    countdownTokenSource: t.token_source,
    countdownDetectionSource: d.detection_source,
    countdownDetectionConfidence: d.confidence,
    countdownGateStatus: d.gate_status,
    countdownDiagReason:
      d.fetch_status === "blocked"
        ? "fetch_blocked"
        : d.tier === "tier3_hydration_stub"
          ? "countdown_not_cloneable"
          : "",
    countdownWarnings: [...d.warnings],
  };
}

/** True when the form's countdown end behavior is an unconfirmed
 *  estimate (inferred / default source, or low confidence) — the
 *  Inspector's "End time estimated — verify" banner condition,
 *  mirroring countdownIsUncertain's end-behavior half. */
export function countdownEndUncertain(form: CloneForm): boolean {
  if (form.countdownEndConfirmed === true) return false;
  return (
    form.countdownEndConfidence === "low" ||
    form.countdownEndSource === "static_digits_inferred" ||
    form.countdownEndSource === "fallback_default"
  );
}

// ---------------------------------------------------------------------
// Wave 0 — Library Coverage + generic captures
// ---------------------------------------------------------------------

export interface CoverageScore {
  total: number;
  tier1: number;
  tier2: number;
  tier3: number;
  hydration: number;
  ignored: number;
  nativePct: number;
}

export interface CoverageData {
  score: CoverageScore;
  assignments: unknown[];
  unknownCandidates: unknown[];
}

/** Wave 0 evidence envelope: the provenance each core IR value
 *  carries through the pipeline, so a fallback can never again
 *  masquerade as a measurement. observed = measured on the real
 *  page (Companion geometry / verbatim DOM content);
 *  inferred = derived from the page's static CSS/declarations;
 *  unknown = neutral fallback, NOT a measurement;
 *  observed_absent = an independent structural scan ran over the
 *  fetched page and the construct is genuinely not there. */
export type Provenance =
  | "observed"
  | "inferred"
  | "unknown"
  | "observed_absent";

/** Wave 1 (2026-12-01): one geometric split-media measurement
 *  from the Companion, taken on the REAL source page in the
 *  user's Chrome (offsetWidth geometry — immune to the static
 *  CSS-declaration failure mode). Anchored by the Shopify
 *  section id when the section carries one, else by the main
 *  child index + a hash of the section's normalized heading. */
export interface LayoutProbe {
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

export interface DraftEvidence {
  splitMedia?: {
    pct: number;
    side: string;
    provenance: Provenance;
    source: string;
    aspect?: number;
    /** Frame MODE (2026-12-01, IR Promotion): how the
     *  source's media frame treats its content — adapt
     *  (frame follows the content ratio), stretch (frame
     *  outgrows the content, void), fixed (content cropped
     *  to the frame's own ratio). Classified from the
     *  Companion's role-box media role; varies by store, so
     *  it is an evidence-tagged IR value the split-media
     *  renderer consumes. Absent = unmeasured → adapt. */
    frameMode?: "adapt" | "stretch" | "fixed";
    /** The source frame's own aspect (W/H) when measured —
     *  the fixed mode's crop ratio. */
    frameAspect?: number;
  };
  marquee?: { count: number; provenance: Provenance; source: string };
  colorGallery?: {
    sets: number;
    provenance: Provenance;
    source: string;
  };
  countdown?: {
    present: boolean;
    provenance: Provenance;
    source: string;
  };
  /** Handoff 3B: the difference section's split + the
   *  use-case section's padding, same envelope contract. */
  differenceSplitMedia?: {
    pct: number;
    side: string;
    provenance: Provenance;
    source: string;
    textVAlign?: string;
  };
  useCaseSectionPad?: {
    topPx: number;
    bottomPx: number;
    provenance: Provenance;
    source: string;
  };
}

/** Parse the form's evidenceJson; null when absent/corrupt
 *  (legacy drafts carry no envelope — consumers must treat that
 *  as unknown, never as measured). */
export function parseEvidence(form: CloneForm): DraftEvidence | null {
  const raw = (form.evidenceJson ?? "").trim();
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as DraftEvidence;
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

/** Parse the form's coverageJson (the Library Coverage payload the
 *  analyzer stored as a JSON string). Null when absent or malformed
 *  — the editor then shows no coverage line at all. */
export function coverageFromForm(form: CloneForm): CoverageData | null {
  const raw = (form.coverageJson ?? "").trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CoverageData>;
    const s = parsed.score;
    if (!s || typeof s !== "object") return null;
    const num = (v: unknown) =>
      typeof v === "number" && Number.isFinite(v) ? v : 0;
    return {
      score: {
        total: num(s.total),
        tier1: num(s.tier1),
        tier2: num(s.tier2),
        tier3: num(s.tier3),
        hydration: num(s.hydration),
        ignored: num(s.ignored),
        nativePct: num(s.nativePct),
      },
      assignments: Array.isArray(parsed.assignments) ? parsed.assignments : [],
      unknownCandidates: Array.isArray(parsed.unknownCandidates)
        ? parsed.unknownCandidates
        : [],
    };
  } catch {
    return null;
  }
}

/** The form's Tier 2 generic captures with non-empty HTML. */
export function genericBlocksFor(form: CloneForm): GenericBlockForm[] {
  return (form.genericBlocks ?? []).filter((g) => (g.html ?? "").trim());
}

// The Product Details column's blocks, in the sample's own order.
// `key` is the stable block key used in selection ids
// ("details:<key>"), visibility lists and the details order.
export const DETAILS_BLOCK_ORDER = [
  "rating",
  "title",
  "text",
  "price",
  "benefits",
  "colors",
  "sizes",
  "sizechart",
  "bundle",
  "cta",
  "trust",
] as const;
export type DetailsBlockKey = (typeof DETAILS_BLOCK_ORDER)[number];

export const DETAILS_BLOCK_LABEL_EN: Record<string, string> = {
  rating: "Rating",
  title: "Title",
  text: "Text",
  price: "Price",
  benefits: "Benefits",
  colors: "COLOR",
  sizes: "SHOE SIZE",
  sizechart: "Size Chart",
  bundle: "Bundle",
  cta: "Buy Buttons",
  trust: "Trust Row",
  description: "Description",
};

// Is this block present in the clone's data at all? (An absent block
// — e.g. no sizes on the page — gets no tree row and renders
// nothing.) Tier blocks and FAQ rows are addressed separately.
export function detailsBlockPresent(form: CloneForm, key: string): boolean {
  switch (key) {
    case "rating":
      return !!(form.ratingText ?? "").trim();
    case "title":
      return true;
    case "text":
      // The short description is its OWN standard Text block
      // (blocks/text.liquid), split out of the title block —
      // present only when the clone actually carries one.
      return !!(form.tagline ?? "").trim();
    case "price":
      return true;
    case "benefits":
      return form.benefits.some((b) => b.text.trim());
    case "colors":
      return form.colors.some((c) => c.name.trim());
    case "sizes":
      return form.sizes.some((s) => s.trim());
    case "sizechart":
      return sizeChartFor(form) !== null;
    case "bundle":
      // Tier 1 tiers, or a Tier 2 fallback fragment with no
      // readable tiers (Universal Bundle Cloning).
      return (
        form.bundleTiers.some((t) => t.label.trim()) ||
        (form.bundleFallbackHtml ?? "").trim().length > 0
      );
    case "cta":
      return true;
    case "trust":
      return true;
    // NO "description" case: the description-bullet block was
    // removed from the block model entirely (user ruling
    // 2026-11-26, at the analysis/assembly level) — the raw
    // bullets stay in the form's data but no block exists for
    // them, so detailsBlockPresent("description") is always
    // false and nothing can render or re-add the block.
    default:
      return false;
  }
}

// The details blocks in their effective order (the user's reorder
// wins; unknown keys drop, missing keys append in default order).
export function detailsBlockOrder(form: CloneForm): string[] {
  const stored = (form.detailsOrder ?? []).filter((k) =>
    (DETAILS_BLOCK_ORDER as readonly string[]).includes(k),
  );
  const out = [...stored];
  for (const k of DETAILS_BLOCK_ORDER) if (!out.includes(k)) out.push(k);
  return out;
}

// ---------------------------------------------------------------------
// Text blocks (Workstream A): the resolved settings + CSS effect of
// the standard text-block frame (schema-library.ts). ONE resolver
// feeds every surface — the editor canvas, the generated preview
// HTML, the standalone export and the OS 2.0 export — so clicking
// "Center" in the Right Inspector changes all of them at once.
// ---------------------------------------------------------------------

/** Editor node ids bound to the shared text-block frame. */
export const TEXT_BLOCK_NODES = ["details:title", "details:text", "details:price"] as const;

/** Clone-level defaults over the schema defaults: a cloned buy-box
 *  title/price spans its column, so Width starts at Fill — which is
 *  also what makes the schema's Alignment row visible (its own
 *  visible_if requires a non-Fit width), exactly as on the source
 *  pages these clones come from. The Text block keeps the schema's
 *  Fit default unless the analyzer measured otherwise. */
const TEXT_BLOCK_CLONE_DEFAULTS: Record<string, SchemaValues> = {
  "details:title": { width: "100%" },
  "details:price": { width: "100%" },
};

/** The node's effective text-block values: schema defaults, then
 *  clone defaults, then the user's stored overrides. */
export function textBlockValues(
  form: CloneForm,
  nodeId: string,
): SchemaValues {
  const schema = librarySchemaForNode(nodeId);
  if (!schema) return { ...(form.schemaValues?.[nodeId] ?? {}) };
  return {
    ...schemaDefaultValues(schema),
    ...(TEXT_BLOCK_CLONE_DEFAULTS[nodeId] ?? {}),
    ...(form.schemaValues?.[nodeId] ?? {}),
  };
}

// ---------------------------------------------------------------------
// Library values — ONE resolver for every schema-bound node (global
// inspector cleanup, 2026-11-27). The Right Inspector, the canvas,
// the generated previews and both exporters all read a node's
// effective {% schema %} values through here, so a control can
// never show one value while a renderer uses another. Layering:
// schema defaults → clone defaults → legacy-field bridges (only
// for keys the user has not set through the schema panel) → the
// user's stored schemaValues overrides.
// ---------------------------------------------------------------------

/** Clone-level defaults for the Media Slider (gallery) node: the
 *  clone's gallery construct IS a carousel (the schema's own info
 *  line: "Carousel is always used on mobile"), and its pagination
 *  starts as dots on both viewports — the user's standing gallery
 *  standard — until the user changes the schema settings, which
 *  from this round on are the single source of truth. */
const GALLERY_CLONE_DEFAULTS: SchemaValues = {
  media_presentation: "carousel",
  slideshow_controls_style: "dots",
  slideshow_mobile_controls_style: "dots",
  // No prev/next arrows overlaid on the image: the user's
  // standing gallery standard (2026-11-25) and the reference
  // pages' own rendering (Stepprs' main-gallery arrows carry
  // desktop-hidden + mobile-hidden — present in markup, never
  // shown). The theme schema's own default is "arrow", which is
  // why this must live in the clone defaults: without it every
  // fresh clone showed visible arrows the source never shows
  // (proof pack draft 64, 2026-11-28). The user can still pick
  // Arrows/Chevrons in the Inspector — a stored value wins.
  icons_style: "none",
};

/** The gallery's effective Media Slider values. The legacy form
 *  fields (galleryFit / galleryThumbs / galleryRadius) survive only
 *  as a bridge for clones saved before the schema panel existed:
 *  they seed media_fit / media_radius / the pagination styles when
 *  the user has never set those schema ids; any schema-panel edit
 *  wins outright and the legacy fields stop mattering. */
export function galleryValues(form: CloneForm): SchemaValues {
  const schema = librarySchemaForNode("gallery");
  const stored = form.schemaValues?.["gallery"] ?? {};
  const bridged: SchemaValues = {};
  if (stored.media_fit === undefined) {
    bridged.media_fit = form.galleryFit === "contain" ? "contain" : "cover";
  }
  if (stored.media_radius === undefined) {
    bridged.media_radius =
      typeof form.galleryRadius === "number" ? form.galleryRadius : 12;
  }
  if (form.galleryThumbs === true) {
    if (stored.slideshow_controls_style === undefined) {
      bridged.slideshow_controls_style = "thumbnails";
    }
    if (stored.slideshow_mobile_controls_style === undefined) {
      bridged.slideshow_mobile_controls_style = "thumbnails";
    }
  }
  // Sticky gallery by detection (build 10), precedence fixed in
  // đợt 2 (2026-11-30): the static detector can only produce
  // POSITIVE evidence — it found a sticky rule on a gallery
  // ancestor. A negative result means "not observed", and not
  // observed is not evidence of absence: the detector scans
  // fetched stylesheets with a heuristic and misses real sticky
  // galleries (Stepprs draft 92: source gallery IS sticky,
  // detector said false, and the false verdict silently killed
  // the schema default — the Stage-3 defect "gallery không
  // dính"). So only a positive detection seeds the setting;
  // otherwise the schema default (sticky on) stands until the
  // user overrides it in the Inspector (a stored schema value
  // always wins).
  if (
    stored.sticky_gallery === undefined &&
    form.stickyGalleryDetected === true
  ) {
    bridged.sticky_gallery = true;
  }
  return {
    ...(schema ? schemaDefaultValues(schema) : {}),
    ...GALLERY_CLONE_DEFAULTS,
    ...bridged,
    ...stored,
  };
}

/** The effective {% schema %} values of ANY library-bound node —
 *  the single resolver the inspector and every renderer share.
 *  Cross-scope visible_if (the gallery's extend_media reads the
 *  product-information section's content_width) resolves against
 *  the section's values, exactly like the editor's panel does. */
export function libraryValuesFor(
  form: CloneForm,
  nodeId: string,
): SchemaValues {
  if (
    nodeId === "details:title" ||
    nodeId === "details:text" ||
    nodeId === "details:price"
  ) {
    return textBlockValues(form, nodeId);
  }
  if (nodeId === "gallery") return galleryValues(form);
  const schema = librarySchemaForNode(nodeId);
  if (!schema) return { ...(form.schemaValues?.[nodeId] ?? {}) };
  const section = librarySchemaForNode("product_information");
  const base =
    nodeId !== "product_information" && section
      ? {
          ...schemaDefaultValues(section),
          ...(form.schemaValues?.["product_information"] ?? {}),
        }
      : {};
  return {
    ...base,
    ...schemaDefaultValues(schema),
    ...(form.schemaValues?.[nodeId] ?? {}),
  };
}

export interface TextBlockCss {
  textAlign: "left" | "center" | "right";
  /** Schema Text color; "" = inherit the renderer's own colour. */
  color: string;
  /** Background colour when the Background toggle is on ("" = none). */
  backgroundColor: string;
  cornerRadius: number;
  paddingTop: number;
  paddingBottom: number;
  paddingLeft: number;
  paddingRight: number;
  /** CSS max-width for the Max width setting ("" = no constraint). */
  maxWidth: string;
  /** Fill the column (Width = 100%) vs shrink to content (Fit). */
  fill: boolean;
  /** Font size in px implied by the Typography preset; 0 = the
   *  renderer keeps its own size scale (preset "rte"/Default, or a
   *  Custom preset whose size is the theme default). */
  presetFontPx: number;
  uppercase: boolean;
  /** Custom-preset Font (a CSS var() family from the schema's font
   *  options); "" = the renderer's own family. */
  fontFamily: string;
  /** Custom-preset Line height as a CSS multiplier; "" = default. */
  lineHeight: string;
  /** Custom-preset Letter spacing; "" = default. */
  letterSpacing: string;
  /** Custom-preset Wrap (text-wrap value); "" = default. */
  textWrap: string;
}

/** Typography preset → px scale (the v3 theme's heading scale at
 *  1rem = 16px: h1 40 / h2 34 / h3 28 / h4 24 / h5 20 / h6 17,
 *  paragraph 16). */
const PRESET_FONT_PX: Record<string, number> = {
  paragraph: 16,
  h1: 40,
  h2: 34,
  h3: 28,
  h4: 24,
  h5: 20,
  h6: 17,
};

export function textBlockCss(values: SchemaValues): TextBlockCss {
  const num = (v: unknown, d = 0) =>
    typeof v === "number" && Number.isFinite(v) ? v : d;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const preset = str(values.type_preset) || "rte";
  let presetFontPx = PRESET_FONT_PX[preset] ?? 0;
  if (preset === "custom") {
    const fs = str(values.font_size);
    const rem = /^(\d+(?:\.\d+)?)rem$/.exec(fs);
    presetFontPx = rem ? Math.round(Number(rem[1]) * 16) : 0;
  }
  const align = str(values.alignment);
  return {
    textAlign: align === "center" || align === "right" ? align : "left",
    color: str(values.text_color).trim(),
    backgroundColor:
      values.background === true ? str(values.background_color).trim() : "",
    cornerRadius: values.background === true ? num(values.corner_radius) : 0,
    paddingTop: num(values["padding-block-start"]),
    paddingBottom: num(values["padding-block-end"]),
    paddingLeft: num(values["padding-inline-start"]),
    paddingRight: num(values["padding-inline-end"]),
    maxWidth:
      values.max_width === "narrow"
        ? "420px"
        : values.max_width === "normal"
          ? "640px"
          : "",
    fill: str(values.width) === "100%",
    presetFontPx,
    uppercase: preset === "custom" && str(values.case) === "uppercase",
    fontFamily: preset === "custom" ? str(values.font).trim() : "",
    lineHeight:
      preset === "custom"
        ? str(values.line_height) === "tight"
          ? "1.1"
          : str(values.line_height) === "loose"
            ? "1.6"
            : ""
        : "",
    letterSpacing:
      preset === "custom"
        ? str(values.letter_spacing) === "tight"
          ? "-0.02em"
          : str(values.letter_spacing) === "loose"
            ? "0.04em"
            : ""
        : "",
    textWrap:
      preset === "custom" &&
      (str(values.wrap) === "pretty" || str(values.wrap) === "balance")
        ? str(values.wrap)
        : "",
  };
}

/** Convenience: the resolved CSS effect of one text block node. */
export function textBlockCssFor(form: CloneForm, nodeId: string): TextBlockCss {
  return textBlockCss(textBlockValues(form, nodeId));
}

// A block is out of the page when it is eye-hidden OR deleted; both
// lists live on the form so Undo restores either operation.
export function blockHidden(form: CloneForm, blockId: string): boolean {
  return (
    (form.hiddenBlocks ?? []).includes(blockId) ||
    (form.deletedBlocks ?? []).includes(blockId)
  );
}

export function blockDeleted(form: CloneForm, blockId: string): boolean {
  return (form.deletedBlocks ?? []).includes(blockId);
}

// The heading text a module renders when the user has not overridden
// it ("" = the module carries no visible heading of its own, or its
// heading is dynamic copy edited elsewhere — the tagline, the UGC
// heading…). Used by the Heading sub-section's panel + code export.
export function defaultHeadingFor(form: CloneForm, id: string): string {
  // The analyzer's heading record carries the source section's own
  // heading verbatim; for the modules whose fallback below is an
  // invented default (not a captured field), the record wins over
  // the invention — that invention ("See Why Experts Recommend
  // Us") is exactly what users saw instead of the source's words.
  const rec = form.headingRecords?.[id];
  if (
    rec?.text.trim() &&
    ["difference", "expert", "use_cases", "ebook", "faq"].includes(id)
  ) {
    return rec.text.trim();
  }
  // Recorded absence beats invention: the analyzer checked this
  // module's source section and it carries NO heading, so the
  // module renders none. (The defaults in the switch below remain
  // only for forms that never went through analysis — the built-in
  // sample and hand-built modules — and for legacy drafts the gate
  // flags instead.) For difference, a captured comparison title is
  // source text and still applies.
  if (form.headingAbsent?.includes(id)) {
    return id === "difference"
      ? form.comparisonTitle?.trim() || ""
      : "";
  }
  switch (id) {
    case "faq":
      return "Frequently Asked Questions";
    case "use_cases":
      return "Built for All Purposes";
    case "difference":
      return `The ${form.brand || "Our"} Difference`;
    case "comparison":
      return (
        form.comparisonTitle?.trim() ||
        `${form.brand || "Ours"} vs. ${form.comparisonRival?.trim() || "Regular"}`
      );
    case "expert":
      return "See Why Experts Recommend Us";
    case "ebook":
      return "Free eBook Offer";
    case "stats":
      return form.statsHeading?.trim() ?? "";
    case "intro":
      return form.tagline;
    case "ugc":
      return form.ugcHeading?.trim() ?? "";
    case "testimonials":
      return form.testimonialsHeading?.trim() ?? "";
    case "cta":
      return form.ctaHeadline;
    case "sale_banner":
      return "Bundle & Save";
    case "footer":
      return form.footerNewsletter?.trim() ?? "";
    default:
      return "";
  }
}

export function headingTextFor(form: CloneForm, id: string): string {
  const o = form.moduleHeadings?.[id]?.trim();
  return o ? o : defaultHeadingFor(form, id);
}

// One node of the editor's left tree. `id` is the selection id the
// editor uses everywhere ("features", "features:heading",
// "details:sizes", "faq:row-2"…). `blockId` is set on nodes that
// carry per-block visibility ("details:sizes", "gallery:media",
// "faq:row-2").
export interface EditorTreeNode {
  id: string;
  label: string;
  kind: "module" | "heading" | "content" | "group" | "block" | "missing";
  moduleId: string;
  blockId?: string;
  children?: EditorTreeNode[];
}

const MODULE_LABEL_EN_TREE: Record<string, string> = {
  gallery: "Gallery",
  product_details: "Product Details",
  trust_marquee: "Trust Marquee",
  promo_banner: "Promo Banner",
  testimonials: "Testimonials",
  upsell: "Cross-Sell Card",
  countdown: "Countdown & Urgency",
  generic_block: "Generic Block",
  intro: "Intro",
  difference: "Before / After",
  features: "Key Features",
  use_cases: "Use Cases",
  ugc: "UGC Gallery",
  reviews: "Reviews by Profession",
  stats: "Key Stats",
  sale_banner: "Sale Banner",
  comparison: "Comparison Table",
  expert: "Expert Recommendation",
  ebook: "Free eBook",
  guarantee: "Guarantee & Shipping",
  faq: "FAQ",
  cta: "Final CTA",
  sticky_bar: "Sticky Buy Bar",
  footer: "Footer & Newsletter",
};

export function moduleLabelEnTree(id: string): string {
  return MODULE_LABEL_EN_TREE[id] ?? id;
}

// The cross-sell module's tree label comes from the card's own
// content (it is a cross-sell card, not a bundle module): a kids
// card reads "Kids Cross-Sell"; anything else stays generic.
export function upsellTreeLabel(form: CloneForm): string {
  const t = `${form.upsellTitle ?? ""} ${form.upsellText ?? ""}`;
  if (/kid|child/i.test(t)) return "Kids Cross-Sell";
  return "Cross-Sell Card";
}

// Modules whose Content row splits into separate Title + Text
// blocks in the editor tree (spec:
// nghien-cuu-content-title-text-2026-11-28.md §2/§4.1 — only the
// modules listed here own a real title/text field pair; every
// other module keeps the single Content row. "intro" joined the
// founding four later: its pair is introHeading / introText.)
export const TITLE_TEXT_MODULES: readonly string[] = [
  "ebook",
  "upsell",
  "cta",
  "expert",
  "intro",
];

// Pure helper for the UGC panel's per-card video control: returns a
// NEW array where only the item at `index` gets `video` set (an
// empty/undefined value removes the video); every other item keeps
// its object reference and the input array is never mutated.
export function withUgcVideo(
  images: CloneForm["ugcImages"],
  index: number,
  video: string | undefined,
): NonNullable<CloneForm["ugcImages"]> {
  return (images ?? []).map((im, i) => {
    if (i !== index) return im;
    const next = { ...im };
    if (video) next.video = video;
    else delete next.video;
    return next;
  });
}

// Build the editor's left tree from the form + module list. Pure:
// the editor renders exactly this, and the suite pins its shape.
export function buildEditorTree(
  form: CloneForm,
  modules: ModuleState[],
): EditorTreeNode[] {
  const nodes: EditorTreeNode[] = [];
  const present = new Set(modules.map((m) => m.id));
  for (const mod of modules) {
    const id = mod.id;
    if (id === "gallery") {
      nodes.push({
        id: "gallery",
        label: "Gallery",
        kind: "module",
        moduleId: "gallery",
        children: [
          {
            id: "gallery:heading",
            label: "Heading",
            kind: "heading",
            moduleId: "gallery",
            blockId: "gallery:heading",
          },
          {
            id: "gallery:content",
            label: "Content",
            kind: "content",
            moduleId: "gallery",
            blockId: "gallery:content",
          },
          // UI Round P3 (2026-12-07): the tree is TWO levels —
          // Section → editable Block. The Media Slider used to
          // nest under the Content wrapper (depth 3); it is a
          // direct child of the section now.
          {
            id: "gallery:media",
            label: "Media Slider",
            kind: "block",
            moduleId: "gallery",
            blockId: "gallery:media",
          },
        ],
      });
      continue;
    }
    if (id === "product_details") {
      const block = (key: string): EditorTreeNode => ({
        id: `details:${key}`,
        label: DETAILS_BLOCK_LABEL_EN[key] ?? key,
        kind: "block",
        moduleId: "product_details",
        blockId: `details:${key}`,
      });
      const order = detailsBlockOrder(form).filter((k) =>
        detailsBlockPresent(form, k),
      );
      const inOrder = (keys: string[]) =>
        order.filter((k) => keys.includes(k)).map(block);
      // UI Round P3 (2026-12-07): tier rows carry the tier's
      // OWN label (the real combo name from the source widget)
      // — never the generic "Tier: ..." prefix that made every
      // row read the same.
      const tiers: EditorTreeNode[] = form.bundleTiers
        .map((t, i) => ({ t, i }))
        .filter(({ t }) => t.label.trim())
        .map(({ t, i }) => ({
          id: `details:tier-${i}`,
          label: t.label,
          kind: "block" as const,
          moduleId: "product_details",
          blockId: `details:tier-${i}`,
        }));
      // UI Round P3: TWO-LEVEL tree — the Header / Details /
      // Bundle group wrappers are gone; every editable block is
      // a direct child of the section. The Bundle row itself
      // stays (it is the selection target for bundle settings);
      // its tiers are its siblings, not its children.
      const detailsChildren: EditorTreeNode[] = [
        ...inOrder(["rating", "title", "text", "price"]),
        ...inOrder(["benefits", "colors", "sizes", "sizechart"]),
      ];
      if (order.includes("bundle")) {
        detailsChildren.push({
          id: "details:bundle",
          label: "Bundle",
          kind: "block",
          moduleId: "product_details",
          blockId: "details:bundle",
        });
        detailsChildren.push(...tiers);
      }
      detailsChildren.push(...inOrder(["cta", "trust"]));
      nodes.push({
        id: "product_details",
        label: "Product Details",
        kind: "module",
        moduleId: "product_details",
        children: [
          {
            id: "product_details:heading",
            label: "Heading",
            kind: "heading",
            moduleId: "product_details",
            blockId: "product_details:heading",
          },
          {
            id: "product_details:content",
            label: "Content",
            kind: "content",
            moduleId: "product_details",
            blockId: "product_details:content",
          },
          ...detailsChildren,
              // NO Description node here — and none anywhere:
              // the description-bullet block was removed from
              // the block model entirely (user ruling
              // 2026-11-26); the raw bullets stay in the form's
              // data (descriptionPoints) but render as no block
              // on any surface.
        ],
      });
      continue;
    }
    const contentChildren: EditorTreeNode[] = [];
    if (id === "generic_block") {
      (form.genericBlocks ?? []).forEach((g, i) => {
        contentChildren.push({
          id: `generic_block:item-${i}`,
          label: g.label?.trim() || "Generic block (chưa nhận diện)",
          kind: "block",
          moduleId: "generic_block",
          blockId: `generic_block:item-${i}`,
        });
      });
    }
    if (id === "faq") {
      form.faqs.forEach((f, i) => {
        if (!f.q.trim()) return;
        contentChildren.push({
          id: `faq:row-${i}`,
          label: f.q,
          kind: "block",
          moduleId: "faq",
          blockId: `faq:row-${i}`,
        });
      });
    }
    // Title/Text split (spec §4.1): the modules in
    // TITLE_TEXT_MODULES get Title + Text block rows instead of the
    // single Content row; every other module keeps Heading +
    // Content, with Content carrying its OWN id ("<id>:content")
    // so selecting it no longer also lights the module row.
    const splitTitleText = TITLE_TEXT_MODULES.includes(id);
    nodes.push({
      id,
      label: id === "upsell" ? upsellTreeLabel(form) : moduleLabelEnTree(id),
      kind: "module",
      moduleId: id,
      children: [
        {
          id: `${id}:heading`,
          label: "Heading",
          kind: "heading",
          moduleId: id,
          blockId: `${id}:heading`,
        },
        ...(splitTitleText
          ? ([
              {
                id: `${id}:title`,
                label: "Title",
                kind: "block",
                moduleId: id,
                blockId: `${id}:title`,
              },
              {
                id: `${id}:text`,
                label: "Text",
                kind: "block",
                moduleId: id,
                blockId: `${id}:text`,
              },
            ] as EditorTreeNode[])
          : ([
              {
                id: `${id}:content`,
                label: "Content",
                kind: "content",
                moduleId: id,
                blockId: `${id}:content`,
              },
              // UI Round P3: per-item rows (FAQ questions,
              // generic blocks) are direct children of the
              // section — no Content-wrapper nesting level.
              ...contentChildren,
            ] as EditorTreeNode[])),
      ],
    });
  }
  for (const m of MODULES) {
    if (!present.has(m.id)) {
      nodes.push({
        id: m.id,
        label: moduleLabelEnTree(m.id),
        kind: "missing",
        moduleId: m.id,
      });
    }
  }
  // User renames (panel "…" → Rename) win over the built-in labels
  // for modules and for any child block — the tree, the panel header
  // and the canvas label all read the same name. Content sub-rows
  // carry their own id ("<id>:content") and keep their own name.
  const renames = form.moduleLabels ?? {};
  const applyRenames = (ns: EditorTreeNode[]) => {
    for (const n of ns) {
      if (
        n.kind === "module" ||
        n.kind === "missing" ||
        n.id.includes(":")
      ) {
        const o = renames[n.id];
        if (o) n.label = o;
      }
      if (n.children) applyRenames(n.children);
    }
  };
  applyRenames(nodes);
  return nodes;
}

// The ancestor path to the tree node with the given id (the node
// itself last), or null when the id is not in the tree. The editor
// uses it for canvas → tree sync: when a block picked on the canvas
// sits inside a collapsed module/group, the editor expands exactly
// this path and scrolls the row into view. Content sub-rows now
// carry their own id ("<id>:content"); the outermost match wins,
// which still resolves a bare module id to the module row itself.
export function treePathToNode(
  nodes: EditorTreeNode[],
  id: string,
): EditorTreeNode[] | null {
  for (const n of nodes) {
    if (n.id === id) return [n];
    if (n.children) {
      const sub = treePathToNode(n.children, id);
      if (sub) return [n, ...sub];
    }
  }
  return null;
}

export const COLOR_HEX: Record<string, string> = {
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

/**
 * N5 (Build 43) — accent provenance. "#E4571D" was this app's
 * original built-in default: present since the first commit
 * (276b88f, 2026-11-27 "khoi-tao") as the blank form's
 * accentHex and as a DATA-PLAN.md design constant ("Accent
 * (#E4571D or brand accent)"). It was NEVER a measured value —
 * measured accents arrive per page via
 * designTokens.accentColor → draftToForm. Yet the literal sat
 * as the normalizeHex fallback at ~20 render/export sites, so
 * any page whose accent went unmeasured silently shipped the
 * sample orange. ORACLE discipline: an unmeasured accent now
 * resolves to a DECLARED NEUTRAL stamped provenance "unknown"
 * (UNKNOWN_ACCENT_HEX) — visible, honest, and covered by the
 * N5 sentinel test (an unmeasured accent cannot leak #E4571D
 * into render/export). The InsoleAir sample form keeps its
 * #E4571D: that is declared sample DATA (the owner's own
 * store branding), not a fallback.
 */
export const UNKNOWN_ACCENT_HEX = "#202223";
export const ACCENT_FALLBACK_PROVENANCE = "unknown" as const;

export function normalizeHex(value: string, fallback = "#CCCCCC"): string {
  const v = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(v)) return v.toUpperCase();
  if (/^[0-9a-fA-F]{6}$/.test(v)) return `#${v.toUpperCase()}`;
  if (/^#[0-9a-fA-F]{3}$/.test(v)) {
    const [r = "C", g = "C", b = "C"] = v.slice(1).split("");
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return fallback;
}

export function hexForColorName(name: string): string {
  return COLOR_HEX[name.trim().toLowerCase()] ?? "#CCCCCC";
}

// Words that name a PLAIN colour (possibly as part of a shade name like
// "Midnight Blue" or "Hot Pink"). A colourway whose name contains one
// of these renders as a solid hex disc, exactly like the sample pages'
// own COLOR selectors; a name with NO plain-colour word (Freedom,
// Spooky, Santa, "Stars & Stripes", Camo, Floral…) is a pattern/theme
// colourway and renders as a circular IMAGE swatch from its matched
// product photo. Mirrored by the server's swatchTypeForColorName in
// server/src/actions.ts — keep the two lists in sync.
export const PLAIN_COLOR_WORDS = new Set([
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

export function swatchTypeForColorName(name: string): "color" | "image" {
  const words = name
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
  if (words.length === 0) return "color";
  return words.some((w) => PLAIN_COLOR_WORDS.has(w)) ? "color" : "image";
}

// The effective swatch rendering for one colour: the stored choice
// (set by the analyzer, or by the user's override in the editors)
// wins; colours saved before the field existed derive from the name.
export function colorSwatchType(c: {
  name: string;
  swatch?: "color" | "image";
}): "color" | "image" {
  return c.swatch ?? swatchTypeForColorName(c.name);
}

export function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function templateFileName(form: CloneForm): string {
  const brand = slugify(form.brand) || "brand";
  const product = slugify(form.productName) || "product";
  return `product.${brand}-${product}.json`;
}

// Default layout hints mirroring a typical Shopify product page (and the
// Stepprs sample): gallery as carousel, Before/After as comparison slider,
// features as a 4-column grid, use cases 3 tiles, reviews 3 cards.
export function defaultLayoutHints(): LayoutHint[] {
  return [
    { section: "gallery", layout: "carousel", columns: 1, headingPx: 0 },
    { section: "product_details", layout: "single", columns: 1, headingPx: 32 },
    { section: "trust_marquee", layout: "list", columns: 1, headingPx: 0 },
    { section: "intro", layout: "single", columns: 1, headingPx: 32 },
    { section: "difference", layout: "slider", columns: 1, headingPx: 32 },
    { section: "features", layout: "grid", columns: 4, headingPx: 32 },
    { section: "use_cases", layout: "carousel", columns: 3, headingPx: 32 },
    { section: "reviews", layout: "carousel", columns: 1, headingPx: 32 },
    { section: "stats", layout: "list", columns: 3, headingPx: 32 },
    { section: "sale_banner", layout: "single", columns: 1, headingPx: 32 },
    { section: "comparison", layout: "list", columns: 3, headingPx: 32 },
    { section: "expert", layout: "single", columns: 1, headingPx: 32 },
    { section: "ebook", layout: "grid", columns: 2, headingPx: 32 },
    { section: "guarantee", layout: "grid", columns: 2, headingPx: 20 },
    { section: "faq", layout: "list", columns: 1, headingPx: 28 },
    { section: "cta", layout: "single", columns: 1, headingPx: 32 },
    { section: "promo_banner", layout: "single", columns: 1, headingPx: 0 },
    { section: "testimonials", layout: "carousel", columns: 1, headingPx: 28 },
    { section: "upsell", layout: "single", columns: 1, headingPx: 20 },
    { section: "countdown", layout: "list", columns: 1, headingPx: 0 },
    { section: "generic_block", layout: "list", columns: 1, headingPx: 0 },
    { section: "ugc", layout: "carousel", columns: 4, headingPx: 32 },
    { section: "sticky_bar", layout: "single", columns: 1, headingPx: 0 },
    { section: "footer", layout: "grid", columns: 3, headingPx: 20 },
  ];
}

export function hintFor(
  form: CloneForm,
  section: string,
): LayoutHint | undefined {
  return form.layoutHints.find((h) => h.section === section);
}

const LAYOUT_LABEL_VI: Record<string, string> = {
  carousel: "carousel trượt ảnh",
  slider: "slider kéo so sánh",
  grid: "lưới",
  list: "danh sách",
  single: "khối đơn",
  unknown: "chưa rõ",
};

// One-line Vietnamese summary of the extracted layout, e.g.
// "Gallery: carousel trượt ảnh · Before/After: slider kéo so sánh ·
// Tính năng: lưới 4 cột (tiêu đề ~28px)".
export function layoutSummaryVi(
  hints: LayoutHint[],
  labelFor: (section: string) => string,
): string {
  return hints
    .filter((h) => h.layout && h.layout !== "unknown")
    .map((h) => {
      const layout = LAYOUT_LABEL_VI[h.layout] ?? h.layout;
      const cols =
        h.layout === "grid" && h.columns > 1 ? ` ${h.columns} cột` : "";
      const px = h.headingPx > 0 ? `, tiêu đề ~${h.headingPx}px` : "";
      return `${labelFor(h.section)}: ${layout}${cols}${px}`;
    })
    .join(" · ");
}

// Heading size (px) for a section: the analyzed page's own size when one
// was extracted, otherwise the app's scale (32 for the buy box, 28 for
// section headings) — clamped to the 24–36px band product pages use.
export function headingPxFor(form: CloneForm, section: string): number {
  const px = hintFor(form, section)?.headingPx ?? 0;
  if (px >= 20 && px <= 44) return px;
  return section === "product_details" ? 32 : 28;
}

// The page's own named before/after pair, when its extracted page
// images carry the pair in their file names: a "left" file and a
// "right" file sharing the same suffix (Left_1.jpg / Right_1.jpg), or
// a "before" / "after" pair likewise. Returns null when no such pair
// exists — never guesses two unrelated page graphics.
export function namedBeforeAfterPair(
  form: CloneForm,
): { before: MediaImage; after: MediaImage } | null {
  const base = (url: string) =>
    ((url.split("?")[0] ?? "").split("/").pop() ?? "").toLowerCase();
  const pages = pageImages(form);
  const findPair = (first: string, second: string) => {
    for (const f of pages) {
      const fb = base(f.url);
      if (!fb.startsWith(first)) continue;
      const suffix = fb.slice(first.length);
      const s = pages.find(
        (x) => x.url !== f.url && base(x.url) === `${second}${suffix}`,
      );
      if (s) return { before: f, after: s };
    }
    return null;
  };
  return findPair("left", "right") ?? findPair("before", "after");
}

// The two images the Before/After comparison slider compares. Images
// the user explicitly assigned to the Before/After frames win: both
// assigned (and distinct) → that pair; one assigned → it pairs with the
// first extracted image that differs from it. With nothing assigned,
// the automatic default applies: the first two DISTINCT included
// extracted images. When no distinct pair exists at all, returns null —
// the slider then renders two distinct placeholder frames and never
// duplicates a single photo onto both sides.
export function beforeAfterImages(
  form: CloneForm,
): { before: MediaImage; after: MediaImage } | null {
  const asImg = (url: string, alt: string): MediaImage => ({
    url,
    alt,
    included: true,
  });
  const b = form.beforeImage.trim();
  const a = form.afterImage.trim();
  if (b && a && b !== a) {
    return { before: asImg(b, "Before"), after: asImg(a, "After") };
  }
  // The automatic pair comes from the product gallery only — a page
  // graphic (banner, avatar…) is never picked as a Before/After side.
  const imgs = galleryImages(form);
  if (b || a) {
    const chosen = b || a;
    const partner = imgs.find((im) => im.url.trim() !== chosen);
    if (!partner) return null;
    return b
      ? { before: asImg(b, "Before"), after: partner }
      : { before: partner, after: asImg(a, "After") };
  }
  // A page whose own comparison slider names its pair (Left_1 /
  // Right_1, Before… / After… file names) keeps THAT pair — it is the
  // page's real before/after media, and it beats the gallery fallback
  // below (whose first images can be sale promos, not a comparison).
  const named = namedBeforeAfterPair(form);
  if (named) return named;
  const first = imgs[0];
  if (!first) return null;
  const second = imgs.find((im) => im.url.trim() !== first.url.trim());
  if (!second) return null;
  return { before: first, after: second };
}

// Use-case lists saved before per-item images existed are plain
// strings; anything without an image field migrates to an empty image.
export function normalizeUseCases(
  list: readonly (string | {
    label?: string;
    image?: string;
    focusX?: number;
    focusY?: number;
  })[],
): { label: string; image: string; focusX?: number; focusY?: number }[] {
  return list.map((u) =>
    typeof u === "string"
      ? { label: u, image: "" }
      : {
          label: u.label ?? "",
          image: u.image ?? "",
          focusX: u.focusX,
          focusY: u.focusY,
        },
  );
}

// CSS object-position for an item's focal point, or undefined when
// the user never set one (the renderer's centred default then rules).
export function focusPosition(item: {
  focusX?: number;
  focusY?: number;
}): string | undefined {
  if (item.focusX == null && item.focusY == null) return undefined;
  const clamp = (n: number) => Math.min(100, Math.max(0, Math.round(n)));
  return `${clamp(item.focusX ?? 50)}% ${clamp(item.focusY ?? 50)}%`;
}

export function blankForm(): CloneForm {
  return {
    sourceUrl: "",
    supplierUrl: "",
    images: [],
    videos: [],
    brand: "",
    logoUrl: "",
    productName: "",
    tagline: "",
    price: "",
    compareAtPrice: "",
    currency: "USD",
    priceFormat: null,
    accentHex: UNKNOWN_ACCENT_HEX,
    colors: [{ name: "", hex: "#CCCCCC" }],
    sizes: [],
    benefits: [benefitItem()],
    bundleTiers: [{ qty: "1", label: "", discountPct: "0" }],
    ...countdownFormDefaults(),
    coverageJson: "",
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
    guaranteeDays: "30",
    shippingNote: "",
    features: [featureItem()],
    useCases: [{ label: "", image: "" }],
    reviews: [{ name: "", role: "", text: "", stars: 5, avatar: "" }],
    beforeImage: "",
    afterImage: "",
    expertImage: "",
    ebookImage: "",
    introImage: "",
    introGif: "",
    stats: [{ value: "", label: "" }],
    expertName: "",
    expertRole: "",
    expertQuote: "",
    expertSubheading: "",
    ebookTitle: "",
    ebookText: "",
    ctaHeadline: "",
    ctaSubtext: "",
    faqs: [faqItem()],
    comparisonRows: [],
    comparisonRival: "",
    comparisonTitle: "",
    descriptionPoints: [],
    marqueeItems: [],
    promoImage: "",
    promoAlt: "",
    testimonialsHeading: "",
    testimonials: [],
    upsellTitle: "",
    upsellText: "",
    upsellCta: "",
    upsellImage: "",
    urgencyText: "",
    hasCountdown: false,
    // A hand-built form's sticky_bar module renders (the user added
    // it deliberately); analyses overwrite this with the
    // deterministic read via applyDraft.
    stickyBar: true,
    paymentIcons: false,
    hsaNote: "",
    ugcHeading: "",
    ugcImages: [],
    introHeading: "",
    introText: "",
    headingHighlights: {},
    headingRecords: {},
    marqueeAfter: [],
    marqueeBefore: [],
    marqueeStrips: [],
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
    layoutHints: defaultLayoutHints(),
    moduleStyles: defaultModuleStyles(),
    galleryFit: "cover",
    galleryThumbs: false,
  };
}

// The user's own InsoleAir sample (their real product facts from setting up
// Clone Studio), used as the try-it-now preset and the self-check fixture.
export function insoleAirSample(): CloneForm {
  return {
    sourceUrl: "https://stepprs.com/products/massage",
    supplierUrl: "",
    images: [],
    videos: [],
    // Declared SAMPLE data (the owner's own InsoleAir store
    // branding) — this accentHex is sample content, not a
    // fallback; see the N5 provenance note at UNKNOWN_ACCENT_HEX.
    brand: "InsoleAir",
    logoUrl: "",
    productName: "Massage Insoles",
    tagline: "Massage insoles for all-day comfort and pain-free walking.",
    price: "29",
    compareAtPrice: "58",
    currency: "USD",
    priceFormat: null,
    accentHex: "#E4571D",
    colors: [
      { name: "Orange", hex: "#F97316" },
      { name: "Black", hex: "#1C1C1E" },
      { name: "Grey", hex: "#9AA0A3" },
    ],
    sizes: [
      "M 5 / W 6 | UK 4 | EU 35-36",
      "M 7 / W 8 | UK 6 | EU 39-40",
      "M 9 / W 10 | UK 8 | EU 43-44",
      "M 11 / W 12 | UK 10 | EU 47-48",
    ],
    benefits: [
      benefitItem("Acupressure massage nodes stimulate circulation with every step"),
      benefitItem("Deep arch support redistributes pressure evenly"),
      benefitItem("Shock-absorbing base cushions impact on hard floors"),
      benefitItem("Breathable, moisture-wicking top layer keeps feet cool all day"),
    ],
    bundleTiers: [
      { qty: "1", label: "Buy 1 pair", discountPct: "0" },
      { qty: "2", label: "Buy 2 pairs — most popular", discountPct: "15" },
      { qty: "3", label: "Buy 3 pairs — best value", discountPct: "25" },
    ],
    guaranteeDays: "30",
    shippingNote: "Free worldwide shipping on orders over $50.",
    features: [
      featureItem("Acupressure massage nodes", "Stimulate circulation with every step, reducing fatigue and tension naturally."),
      featureItem("Deep arch support", "Redistributes pressure evenly, relieving strain on heels and the ball of your foot."),
      featureItem("Shock-absorbing base", "Cushions impact on hard floors, pavement, and long shifts."),
      featureItem("Trim-to-fit design", "Works in trainers, work boots, dress shoes, and everything in between."),
    ],
    useCases: [
      { label: "Nurses & healthcare workers", image: "" },
      { label: "Teachers on their feet all day", image: "" },
      { label: "Retail & hospitality staff", image: "" },
      { label: "Construction workers", image: "" },
      { label: "Runners & gym-goers", image: "" },
      { label: "Plantar fasciitis & flat feet", image: "" },
    ],
    reviews: [
      { name: "Sarah M.", role: "Hospital Nurse", text: "Twelve-hour shifts used to leave my feet throbbing. By the third day with these, the ache was barely there.", stars: 5, avatar: "" },
      { name: "James T.", role: "Construction Worker", text: "I stand on concrete all day. These made a bigger difference than boots twice the price.", stars: 5, avatar: "" },
      { name: "Emily R.", role: "Teacher", text: "Trimmed them to fit my shoes in a minute. My plantar fasciitis pain has calmed right down.", stars: 5, avatar: "" },
    ],
    beforeImage: "",
    afterImage: "",
    expertImage: "",
    ebookImage: "",
    introImage: "",
    stats: [
      { value: "50,000+", label: "Happy customers" },
      { value: "4.8/5", label: "Average rating" },
      { value: "30 days", label: "Money-back guarantee" },
    ],
    expertName: "Dr. A. Nguyen",
    expertRole: "Podiatrist",
    expertQuote:
      "Consistent arch support and pressure redistribution are exactly what I recommend to patients who are on their feet all day.",
    ebookTitle: "Foot Health Mastery: Your Guide to Happy Feet",
    ebookText: "Free eBook with every order — stretches, routines and footwear tips for pain-free feet.",
    ctaHeadline: "Help Your Feet Today!",
    ctaSubtext: "Join 50,000+ customers walking pain-free. 30-day money-back guarantee.",
    faqs: [
      faqItem("Will they fit my shoes?", "Yes — the trim-to-fit design works in trainers, work boots and dress shoes. Cut along the guide lines to your size."),
      faqItem("How long do they last?", "With daily use, most customers replace them after 6–12 months depending on activity level."),
      faqItem("What if they don't help?", "Every order is covered by our 30-day money-back guarantee — full refund, no questions asked."),
      faqItem("How fast is shipping?", "Orders ship within 24 hours; delivery typically takes 5–10 business days worldwide."),
    ],
    layoutHints: defaultLayoutHints(),
    moduleStyles: defaultModuleStyles(),
    galleryFit: "cover",
    galleryThumbs: false,
  };
}

// Merge an extracted draft into the current form. Non-empty extracted values
// win; fields the page said nothing about keep what the user already had, so
// a partial page never wipes their bundle tiers or guarantee by accident.
/** The Wave 0 + countdown fields the parallel server wiring adds
 *  to formDraftSchema with defaults (the LOCKED contract). Read
 *  through this intersection so the client compiles against the
 *  contract even before the server fields land in the Draft type;
 *  once they do, the same reads resolve to the schema's own fields. */
type DraftWave0 = Draft &
  Partial<CountdownFormFields> & {
  // Build 56 (G-BEHAVIOR b): measured FAQ rest state + group
  // mode, mirrored from the analyzer draft (the API Draft type
  // predates them; applyDraft carries both into the form).
  faqInitialOpen?: boolean[];
  faqGroupMode?: "independent" | "exclusive";
    coverageJson?: string;
    hydrationRequired?: boolean;
    hydrationReason?: string;
    suspectedScripts?: string[];
    genericBlocks?: GenericBlockForm[];
  /** Build 48 (B1): module id -> source region domIndex. */
  sectionDomOrder?: Record<string, number>;
  sectionSourceIds?: Record<string, string>;
    preservedSections?: PreservedSectionForm[];
    animations?: { sectionId: string; name: string; trigger: string; action: string }[];
  };

// Page identity for applyDraft's cross-page isolation: origin +
// path, ignoring query (a ?variant= link is the same page), hash
// and trailing slashes.
function samePageUrl(a: string, b: string): boolean {
  const norm = (u: string): string => {
    try {
      const x = new URL(u);
      return `${x.origin}${x.pathname.replace(/\/+$/, "")}`.toLowerCase();
    } catch {
      return (u.split(/[?#]/)[0] ?? "").replace(/\/+$/, "").toLowerCase();
    }
  };
  return norm(a) !== "" && norm(a) === norm(b);
}

/** Modules whose archetype render SUBSUMES their source
 *  section wholesale (a media hero / media gallery IS its
 *  section): the render flow suppresses the preserved twin
 *  of a section such a module claims (client/src/export.ts
 *  genericFlowEntries). Build 59 (F7): a claim is only
 *  valid while the module actually renders.
 *  dropPhantomIntro can drop "intro" AFTER the provenance
 *  pass stamped its claim; the orphaned claim kept
 *  suppressing the preserved section and the section
 *  vanished from every surface (Steppillow's image-with-
 *  text section: its video was the page's only video —
 *  clone rendered 0). Claims by subsuming modules absent
 *  from the draft's detected set are pruned here, at the
 *  single draft->form ingress; the server releases the
 *  claim inside dropPhantomIntro itself. */
export const SUBSUMING_MODULE_IDS: ReadonlySet<string> = new Set([
  "intro",
  "ugc",
]);

export function pruneOrphanedSubsumptionClaims(
  claims: Record<string, string> | undefined,
  detected: readonly string[] | undefined,
): Record<string, string> | undefined {
  if (!claims || !Array.isArray(detected)) return claims;
  const out: Record<string, string> = {};
  for (const [m, sec] of Object.entries(claims)) {
    if (SUBSUMING_MODULE_IDS.has(m) && !detected.includes(m)) continue;
    out[m] = sec;
  }
  return out;
}

export function applyDraft(form: CloneForm, draft: Draft, url: string): CloneForm {
  const wd = draft as DraftWave0;
  const keep = <T,>(next: T, current: T, isEmpty: (v: T) => boolean): T =>
    isEmpty(next) ? current : next;
  const emptyStr = (s: string) => s.trim() === "";
  const emptyArr = <T,>(a: T[]) => a.length === 0;
  // Cross-page isolation: keep() preserves the current form's
  // values wherever the draft is silent — right for a RE-analysis
  // of the same page (the user's edits and per-frame picks
  // survive), wrong for a DIFFERENT page, where every silent field
  // would inherit the previous product's content (a FeetyFirst run
  // kept a prior form's 5 videos, benefit lines and labels — the
  // user's "still pulls the old stuff"). A different page applies
  // onto a blank form, so the draft — and only the draft — fills
  // it. An unset sourceUrl (fresh form, test seeds) keeps the
  // caller's form as the base.
  const base: CloneForm =
    form.sourceUrl && url && !samePageUrl(form.sourceUrl, url)
      ? blankForm()
      : form;
  return {
    ...base,
    sourceUrl: url,
    images: keep(
      draft.images.map((im) => ({
        url: im.url,
        alt: im.alt,
        included: true,
        // Origin tag from the analyzer (gallery vs page graphic);
        // drafts saved before tagging default to gallery.
        origin: im.origin ?? ("gallery" as const),
        // Mirror provenance (pipeline Step 1): the app's own copy
        // is the url; the source link + flags ride along.
        sourceUrl: im.sourceUrl ?? "",
        mirrored: im.mirrored ?? false,
        mirrorFailed: im.mirrorFailed ?? false,
      })),
      base.images,
      emptyArr,
    ),
    videos: keep(
      draft.videos.map((v) => ({
        url: v.url,
        kind: v.kind,
        included: true,
        // A poster the user already assigned to this same video URL
        // survives a re-analysis, like the per-frame image picks;
        // otherwise the poster the SOURCE player declares for this
        // video (matched in the extracted player list) fills in.
        poster:
          base.videos.find((x) => x.url === v.url)?.poster ||
          (draft.videoPlayers ?? []).find((p) => p.src === v.url)?.poster ||
          "",
      })),
      base.videos,
      emptyArr,
    ),
    videoPlayers: keep(
      draft.videoPlayers ?? [],
      base.videoPlayers ?? [],
      emptyArr,
    ),
    // Pipeline results (Steps 1–5): the fresh analysis's tokens,
    // flags, notes and gate verdict replace the form's — they are
    // properties of THIS analysis, not user edits. The design
    // tokens apply up front: the source page's accent colour seeds
    // the clone's palette (the wizard's palette step starts from
    // it), exactly as the spec's Step 1 prescribes.
    designTokens: draft.designTokens ?? base.designTokens,
    // Text-block mapping (Workstream A): the analyzer read the
    // source title element's own alignment / colour / padding
    // (draft.titleStyle); seed them as the Product title block's
    // standard-schema values. Values the user already set on this
    // form win over the seed — a re-analysis never overwrites an
    // edit. The block's Width is pinned to Fill when an alignment
    // was measured, so the Alignment row is in effect (the schema's
    // own visible_if) from the first open.
    schemaValues: (() => {
      const ts = draft.titleStyle ?? {};
      const seed: Record<string, string | number | boolean> = {};
      if (ts.alignment) {
        seed.alignment = ts.alignment;
        seed.width = "100%";
      }
      if (ts.color) seed.text_color = ts.color;
      if (ts.paddingTop !== undefined) seed["padding-block-start"] = ts.paddingTop;
      if (ts.paddingBottom !== undefined) seed["padding-block-end"] = ts.paddingBottom;
      if (ts.paddingLeft !== undefined) seed["padding-inline-start"] = ts.paddingLeft;
      if (ts.paddingRight !== undefined) seed["padding-inline-end"] = ts.paddingRight;
      if (Object.keys(seed).length === 0) return base.schemaValues;
      return {
        ...(base.schemaValues ?? {}),
        "details:title": {
          ...seed,
          ...(base.schemaValues?.["details:title"] ?? {}),
        },
      };
    })(),
    sourceFlags: draft.sourceFlags ?? [],
    unmappedNotes: draft.unmappedNotes ?? [],
    analysisDiff: draft.analysisDiff ?? base.analysisDiff,
    stepStatuses: draft.stepStatuses ?? [],
    accentHex: /^#[0-9a-f]{6}$/i.test(draft.designTokens?.accentColor ?? "")
      ? (draft.designTokens?.accentColor as string)
      : base.accentHex,
    brand: keep(draft.brand, base.brand, emptyStr),
    // The source page's own buy-box labels (its language, verbatim):
    // a fresh extraction's labels win; when it captured none, the
    // labels already on the form survive.
    colorLabel: keep(draft.colorLabel ?? "", base.colorLabel ?? "", emptyStr),
    sizeLabel: keep(draft.sizeLabel ?? "", base.sizeLabel ?? "", emptyStr),
    addToCartText: keep(
      draft.addToCartText ?? "",
      base.addToCartText ?? "",
      emptyStr,
    ),
    buyNowText: keep(draft.buyNowText ?? "", base.buyNowText ?? "", emptyStr),
    ratingText: keep(draft.ratingText ?? "", base.ratingText ?? "", emptyStr),
    priceBadge: keep(draft.priceBadge ?? "", base.priceBadge ?? "", emptyStr),
    productName: keep(draft.productName, base.productName, emptyStr),
    tagline: keep(draft.tagline, base.tagline, emptyStr),
    price: keep(draft.price, base.price, emptyStr),
    compareAtPrice: keep(draft.compareAtPrice, base.compareAtPrice, emptyStr),
    currency: keep(draft.currency, base.currency, emptyStr),
    priceFormat: keep(
      draft.priceFormat ?? null,
      base.priceFormat ?? null,
      (v: PriceFormat | null) => v === null,
    ),
    colors: keep(
      draft.colors.map((c) => ({
        name: c.name,
        hex: normalizeHex(c.hex, hexForColorName(c.name)),
        // Drafts saved before swatch typing lack the field at runtime;
        // derive from the name so their swatches render correctly too.
        swatch: c.swatch ?? swatchTypeForColorName(c.name),
      })),
      base.colors,
      emptyArr,
    ),
    colorGallery: keep(
      draft.colorGallery ?? [],
      base.colorGallery ?? [],
      emptyArr,
    ),
    stickyGalleryDetected:
      draft.stickyGalleryDetected !== undefined &&
      draft.stickyGalleryDetected !== null
        ? draft.stickyGalleryDetected
        : (base.stickyGalleryDetected ?? null),
    sizes: keep(
      // Drafts saved before the variant-picker round carry sizes as
      // one comma-joined string; split those into the option list.
      (Array.isArray(draft.sizes)
        ? draft.sizes
        : String(draft.sizes ?? "").split(",")
      )
        .map((x) => String(x).trim())
        .filter(Boolean),
      base.sizes,
      emptyArr,
    ),
    benefits: keep(
      draft.benefits.map((text, bi) => {
        const prev = base.benefits.find((x) => x.text === text);
        // Glyph provenance from the analyzer wins over the keyword
        // default: the source printed a specific bullet glyph in
        // front of this line, and the icon must be THAT glyph's icon
        // (a uniform source glyph yields a uniform icon). The
        // keyword guess remains only for lines without provenance
        // (inference copy, older drafts).
        const srcIcon = draft.benefitIcons?.[bi]?.trim() ?? "";
        return {
          text,
          icon: prev?.icon ?? (srcIcon || defaultIconFor(text)),
          iconImage: prev?.iconImage ?? "",
          iconWidth: prev?.iconWidth ?? 20,
        };
      }),
      base.benefits,
      emptyArr,
    ),
    bundleTiers: keep(
      draft.bundleTiers.map((t) => ({
        qty: String(t.qty),
        label: t.label,
        discountPct: String(t.discountPct),
        subtitle: t.subtitle ?? "",
        discountBadge: t.discountBadge ?? "",
        highlightBadge: t.highlightBadge ?? "",
        price: t.price ?? "",
        compareAtPrice: t.compareAtPrice ?? "",
        unitSuffix: t.unitSuffix ?? "",
        giftBar: t.giftBar ?? "",
        nestedVariants: t.nestedVariants ?? [],
        nestedVariantGroups: t.nestedVariantGroups
          ? t.nestedVariantGroups.map((g) => ({
              options: [...(g.options ?? [])],
              selected: g.selected ?? "",
            }))
          : undefined,
        selected: t.selected ?? false,
        inferredPrice: t.inferredPrice ?? false,
        priceConfirmed: t.priceConfirmed ?? false,
      })),
      base.bundleTiers,
      emptyArr,
    ),
    bundleHeader: keep(
      draft.bundleHeader ?? "",
      base.bundleHeader ?? "",
      emptyStr,
    ),
    bundleAccent: keep(
      draft.bundleAccent ?? "",
      base.bundleAccent ?? "",
      emptyStr,
    ),
    bundleSelectedBg: keep(
      draft.bundleSelectedBg ?? "",
      base.bundleSelectedBg ?? "",
      emptyStr,
    ),
    bundleBadgeBg: keep(
      draft.bundleBadgeBg ?? "",
      base.bundleBadgeBg ?? "",
      emptyStr,
    ),
    bundleBadgeColor: keep(
      draft.bundleBadgeColor ?? "",
      base.bundleBadgeColor ?? "",
      emptyStr,
    ),
    bundleBadgeStyle: draft.bundleBadgeStyle ?? base.bundleBadgeStyle,
    bundleRadius:
      (draft.bundleRadius ?? 0) > 0
        ? draft.bundleRadius
        : base.bundleRadius,
    bundleLayout: draft.bundleLayout ?? base.bundleLayout,
    bundleFallbackHtml: keep(
      draft.bundleFallbackHtml ?? "",
      base.bundleFallbackHtml ?? "",
      emptyStr,
    ),
    // Bundle detection provenance: like the gate verdict above,
    // these are properties of THIS analysis, so the fresh values
    // replace the form's outright (drafts saved before the wiring
    // parse with the no-detection defaults and reset them cleanly).
    bundlePreset: draft.bundlePreset
      ? (draft.bundlePreset as BundlePreset)
      : base.bundlePreset,
    bundlePriceLayout: draft.bundlePriceLayout ?? base.bundlePriceLayout,
    bundleDetectionSource:
      draft.bundleDetectionSource ?? base.bundleDetectionSource,
    bundleDetectionConfidence:
      draft.bundleDetectionConfidence ?? base.bundleDetectionConfidence,
    bundleGateStatus: draft.bundleGateStatus ?? base.bundleGateStatus,
    bundleArchetype: draft.bundleArchetype ?? base.bundleArchetype,
    bundleRenderTier: draft.bundleRenderTier ?? base.bundleRenderTier,
    bundleTokenSource: draft.bundleTokenSource ?? base.bundleTokenSource,
    bundleDiagReason: draft.bundleDiagReason ?? base.bundleDiagReason,
    bundleDiagWarnings: draft.bundleDiagWarnings ?? base.bundleDiagWarnings,
    bundleBlockSignature:
      draft.bundleBlockSignature ?? base.bundleBlockSignature,
    bundleAppSignature: draft.bundleAppSignature ?? base.bundleAppSignature,
    bundleHasInferredPrices:
      draft.bundleHasInferredPrices ?? base.bundleHasInferredPrices,
    // Countdown + Wave 0 provenance: properties of THIS analysis,
    // like the bundle detection fields above — the fresh draft's
    // values win when present; drafts saved before the wiring
    // carry none and keep the form's.
    countdownRenderTier: wd.countdownRenderTier ?? base.countdownRenderTier,
    countdownPlacement: wd.countdownPlacement ?? base.countdownPlacement,
    countdownLayout: wd.countdownLayout ?? base.countdownLayout,
    countdownHeading: wd.countdownHeading ?? base.countdownHeading,
    countdownSubtext: wd.countdownSubtext ?? base.countdownSubtext,
    countdownUnits: wd.countdownUnits ?? base.countdownUnits,
    countdownSeparator: wd.countdownSeparator ?? base.countdownSeparator,
    countdownEndMode: wd.countdownEndMode ?? base.countdownEndMode,
    countdownEndIso: wd.countdownEndIso ?? base.countdownEndIso,
    countdownDurationSec: wd.countdownDurationSec ?? base.countdownDurationSec,
    countdownDailyCutoff: wd.countdownDailyCutoff ?? base.countdownDailyCutoff,
    countdownExpiryAction: wd.countdownExpiryAction ?? base.countdownExpiryAction,
    countdownExpiryMessage:
      wd.countdownExpiryMessage ?? base.countdownExpiryMessage,
    countdownEndSource: wd.countdownEndSource ?? base.countdownEndSource,
    countdownEndConfidence:
      wd.countdownEndConfidence ?? base.countdownEndConfidence,
    countdownEndConfirmed:
      wd.countdownEndConfirmed ?? base.countdownEndConfirmed,
    countdownBoxBg: wd.countdownBoxBg ?? base.countdownBoxBg,
    countdownDigitColor: wd.countdownDigitColor ?? base.countdownDigitColor,
    countdownLabelColor: wd.countdownLabelColor ?? base.countdownLabelColor,
    countdownHeadingColor:
      wd.countdownHeadingColor ?? base.countdownHeadingColor,
    countdownBorderColor: wd.countdownBorderColor ?? base.countdownBorderColor,
    countdownRadius: wd.countdownRadius ?? base.countdownRadius,
    countdownTokenSource: wd.countdownTokenSource ?? base.countdownTokenSource,
    countdownDetectionSource:
      wd.countdownDetectionSource ?? base.countdownDetectionSource,
    countdownDetectionConfidence:
      wd.countdownDetectionConfidence ?? base.countdownDetectionConfidence,
    countdownGateStatus: wd.countdownGateStatus ?? base.countdownGateStatus,
    countdownDiagReason: wd.countdownDiagReason ?? base.countdownDiagReason,
    countdownWarnings: wd.countdownWarnings ?? base.countdownWarnings,
    extractionWarnings: wd.extractionWarnings ?? base.extractionWarnings,
    sectionDomOrder: wd.sectionDomOrder ?? base.sectionDomOrder,
    sectionSourceIds: pruneOrphanedSubsumptionClaims(
      wd.sectionSourceIds ?? base.sectionSourceIds,
      wd.detectedSections,
    ),
    coverageJson: wd.coverageJson ?? base.coverageJson,
    evidenceJson: wd.evidenceJson ?? base.evidenceJson,
    timingJson: wd.timingJson ?? base.timingJson,
    schemaTruncations: wd.schemaTruncations ?? base.schemaTruncations ?? [],
    sourceMassJson: wd.sourceMassJson ?? base.sourceMassJson ?? "",
    hydrationRequired: wd.hydrationRequired ?? base.hydrationRequired ?? false,
    hydrationReason: wd.hydrationReason ?? base.hydrationReason,
    suspectedScripts: wd.suspectedScripts ?? base.suspectedScripts,
    genericBlocks: wd.genericBlocks ?? base.genericBlocks,
    preservedSections: wd.preservedSections ?? base.preservedSections ?? [],
    animations: wd.animations ?? base.animations ?? [],
    // Typography is a user styling choice, not an analysis fact:
    // the form's own values win; a draft only fills them when the
    // form carries none.
    bundleTypography: base.bundleTypography ?? draft.bundleTypography,
    guaranteeDays:
      draft.guaranteeDays > 0 ? String(draft.guaranteeDays) : base.guaranteeDays,
    shippingNote: keep(draft.shippingNote, base.shippingNote, emptyStr),
    // Per-frame image picks: items inherit the pick of the existing
    // item they correspond to (same feature title / same review
    // name+text / same use-case label). Draft-level frame images
    // (expert, eBook, intro) follow the fill rule below — extraction
    // fills an empty frame, a user's own pick is never overwritten;
    // the Before/After frames take the pair the analyzer read from
    // the page's own comparison slider when unassigned.
    features: keep(
      draft.features.map((f) => {
        const prev = base.features.find(
          (x) => x.title.trim().toLowerCase() === f.title.trim().toLowerCase(),
        );
        return {
          title: f.title,
          text: f.text,
          icon: prev?.icon ?? defaultIconFor(`${f.title} ${f.text}`),
          iconWidth: prev?.iconWidth ?? DEFAULT_ICON_WIDTH,
          // A user's own image pick is never overwritten; the
          // analyzer's extracted card photo fills an empty frame.
          image: prev?.image ? prev.image : (f.image ?? ""),
        };
      }),
      base.features,
      emptyArr,
    ),
    useCases: keep(
      normalizeUseCases(draft.useCases).map((u, i) => {
        const prev = base.useCases.find(
          (x) => x.label.trim().toLowerCase() === u.label.trim().toLowerCase(),
        );
        const pairedSrc = (draft.useCaseImages ?? [])[i] ?? "";
        const pairedHit = pairedSrc
          ? (draft.images ?? []).find((im) => {
              const cand = im.sourceUrl || im.url;
              if (cand === pairedSrc) return true;
              const fileOf = (s: string) =>
                (s.split("?")[0] ?? s).split("/").pop()?.toLowerCase() ?? "";
              return fileOf(cand) !== "" && fileOf(cand) === fileOf(pairedSrc);
            })
          : undefined;
        return {
          label: u.label,
          image: prev?.image ? prev.image : (pairedHit?.url ?? ""),
          focusX: prev?.focusX,
          focusY: prev?.focusY,
        };
      }),
      base.useCases,
      emptyArr,
    ),
    reviews: keep(
      draft.reviews.map((r) => ({
        name: r.name,
        role: r.role,
        text: r.text,
        stars: r.stars,
        // The draft's own avatar wins (fresh analyses carry the
        // reviewer's photo); the current form's matching entry is
        // only a fallback for older drafts that had none.
        avatar:
          r.avatar ||
          base.reviews.find((x) => x.name === r.name && x.text === r.text)
            ?.avatar ||
          "",
      })),
      base.reviews,
      emptyArr,
    ),
    // The user's own Before/After picks win; unassigned frames take
    // the pair the analyzer read from the page's own comparison
    // slider (draft.beforeImage/afterImage), so a fresh clone opens
    // with the sample's real pair instead of two gallery promos.
    beforeImage: base.beforeImage.trim()
      ? base.beforeImage
      : (draft.beforeImage ?? ""),
    afterImage: base.afterImage.trim()
      ? base.afterImage
      : (draft.afterImage ?? ""),
    // Frame images the analyzer read from the source page fill a
    // frame ONLY while it is still unassigned: a pick the user made
    // themselves is never overwritten by a re-analysis.
    expertImage: base.expertImage.trim()
      ? base.expertImage
      : (draft.expertImage ?? ""),
    ebookImage: base.ebookImage.trim()
      ? base.ebookImage
      : (draft.ebookImage ?? ""),
    introImage: base.introImage.trim()
      ? base.introImage
      : (draft.introImage ?? ""),
    stats: keep(draft.stats, base.stats, emptyArr),
    expertName: keep(draft.expertName, base.expertName, emptyStr),
    expertRole: keep(draft.expertRole, base.expertRole, emptyStr),
    expertQuote: keep(draft.expertQuote, base.expertQuote, emptyStr),
    expertSubheading: keep(
      draft.expertSubheading ?? "",
      base.expertSubheading ?? "",
      emptyStr,
    ),
    ebookTitle: keep(draft.ebookTitle, base.ebookTitle, emptyStr),
    ebookText: keep(draft.ebookText, base.ebookText, emptyStr),
    ebookMediaPct: draft.ebookMediaPct ?? base.ebookMediaPct,
    introMediaPct: draft.introMediaPct ?? base.introMediaPct,
    introMediaSide: draft.introMediaSide ?? base.introMediaSide,
    introTextVAlign: draft.introTextVAlign ?? base.introTextVAlign,
    buyBoxDisclosures: draft.buyBoxDisclosures ?? base.buyBoxDisclosures,
    countdownMountZone: draft.countdownMountZone ?? base.countdownMountZone,
    marqueeMountZone: draft.marqueeMountZone ?? base.marqueeMountZone,
    documentContext: draft.documentContext ?? base.documentContext,
    differenceMediaPct: draft.differenceMediaPct ?? base.differenceMediaPct,
    differenceMediaSide: draft.differenceMediaSide ?? base.differenceMediaSide,
    differenceTextVAlign:
      draft.differenceTextVAlign ?? base.differenceTextVAlign,
    differenceText: draft.differenceText ?? base.differenceText,
    useCasePadTopPx: draft.useCasePadTopPx ?? base.useCasePadTopPx,
    useCasePadBottomPx: draft.useCasePadBottomPx ?? base.useCasePadBottomPx,
    useCaseSlidePct: draft.useCaseSlidePct ?? base.useCaseSlidePct,
    useCaseMediaAspect: draft.useCaseMediaAspect ?? base.useCaseMediaAspect,
    useCaseNav: draft.useCaseNav ?? base.useCaseNav,
    useCaseFullBleed: draft.useCaseFullBleed ?? base.useCaseFullBleed,
    useCaseHeadingAlign: draft.useCaseHeadingAlign ?? base.useCaseHeadingAlign,
    defaultColorName: draft.defaultColorName ?? base.defaultColorName,
    restState: draft.restState ?? base.restState ?? null,
    bundlePriceSyncTargets:
      draft.bundlePriceSyncTargets ?? base.bundlePriceSyncTargets,
    bundleShowTotal: draft.bundleShowTotal ?? base.bundleShowTotal,
    bundlePricingAuthority:
      draft.bundlePricingAuthority ?? base.bundlePricingAuthority,
    bundleTotalLabel: draft.bundleTotalLabel ?? base.bundleTotalLabel,
    cloneabilityVerdict:
      draft.cloneabilityVerdict ?? base.cloneabilityVerdict,
    cloneabilityTriggers:
      draft.cloneabilityTriggers ?? base.cloneabilityTriggers,
    vaultCaptureId: draft.vaultCaptureId ?? base.vaultCaptureId,
    vaultCapturedAt: draft.vaultCapturedAt ?? base.vaultCapturedAt,
    vaultCapturedViewport:
      draft.vaultCapturedViewport ?? base.vaultCapturedViewport ?? null,
    galleryThumbs: draft.galleryThumbs ?? base.galleryThumbs ?? false,
    ebookMediaSide: draft.ebookMediaSide ?? base.ebookMediaSide,
    ugcPlayPx: draft.ugcPlayPx ?? base.ugcPlayPx,
    ctaHeadline: keep(draft.ctaHeadline, base.ctaHeadline, emptyStr),
    ctaSubtext: keep(draft.ctaSubtext, base.ctaSubtext, emptyStr),
    // Build 56 (G-BEHAVIOR b): the measured FAQ rest state
    // + group mode ride into the form — before this round
    // applyDraft dropped both, so the renderer's measured
    // branch was dead and every archetype FAQ fell back to
    // defaults (a consumed-IR break).
    faqInitialOpen: wd.faqInitialOpen ?? base.faqInitialOpen,
    faqGroupMode: wd.faqGroupMode ?? base.faqGroupMode,
    faqs: keep(
      draft.faqs.map((f) => {
        const prev = base.faqs.find((x) => x.q === f.q);
        return {
          q: f.q,
          a: f.a,
          icon: prev?.icon ?? defaultIconFor(`${f.q} ${f.a}`),
          iconImage: prev?.iconImage ?? "",
          iconWidth: prev?.iconWidth ?? 24,
        };
      }),
      base.faqs,
      emptyArr,
    ),
    // Comparison rows come from the analyzer's deterministic parse
    // of the page's own table; a fresh parse wins, an empty one keeps
    // the rows already on the form (same rule as every other field).
    comparisonRows: keep(
      (draft.comparisonRows ?? []).map((r) => ({
        label: r.label,
        ours: r.ours,
        theirs: r.theirs,
      })),
      base.comparisonRows ?? [],
      emptyArr,
    ),
    comparisonRival: keep(
      draft.comparisonRival ?? "",
      base.comparisonRival ?? "",
      emptyStr,
    ),
    comparisonTitle: keep(
      draft.comparisonTitle ?? "",
      base.comparisonTitle ?? "",
      emptyStr,
    ),
    descriptionPoints: keep(
      draft.descriptionPoints ?? [],
      base.descriptionPoints ?? [],
      emptyArr,
    ),
    trustItems: keep(
      (draft.trustItems ?? []).map((t) => ({ icon: t.icon, label: t.label })),
      base.trustItems ?? [],
      emptyArr,
    ),
    // Size chart: the analyzer's deterministic read wins when it
    // found the element; an empty read keeps the form's current
    // chart (same keep rule as the trust row above).
    sizeChartLabel: keep(
      draft.sizeChartLabel ?? "",
      base.sizeChartLabel ?? "",
      emptyStr,
    ),
    sizeChartIcon: keep(
      draft.sizeChartIcon ?? "",
      base.sizeChartIcon ?? "",
      emptyStr,
    ),
    sizeChartTitle: keep(
      draft.sizeChartTitle ?? "",
      base.sizeChartTitle ?? "",
      emptyStr,
    ),
    sizeChartColumns: keep(
      draft.sizeChartColumns ?? [],
      base.sizeChartColumns ?? [],
      emptyArr,
    ),
    sizeChartRows: keep(
      (draft.sizeChartRows ?? []).map((r) => [...r]),
      base.sizeChartRows ?? [],
      emptyArr,
    ),
    sizeChartImage: keep(
      draft.sizeChartImage ?? "",
      base.sizeChartImage ?? "",
      emptyStr,
    ),
    sizeChartNotes: keep(
      (draft.sizeChartNotes ?? []).map((n) => n),
      base.sizeChartNotes ?? [],
      emptyArr,
    ),
    ebookPoints: keep(
      draft.ebookPoints ?? [],
      base.ebookPoints ?? [],
      emptyArr,
    ),
    statsHeading: keep(
      draft.statsHeading ?? "",
      base.statsHeading ?? "",
      emptyStr,
    ),
    statsVariant: keep(
      draft.statsVariant ?? "",
      base.statsVariant ?? "",
      emptyStr,
    ),
    statsCta: keep(draft.statsCta ?? "", base.statsCta ?? "", emptyStr),
    // Page regions beyond the original 15 modules: same keep rule —
    // a fresh extraction's captured region wins; an empty one keeps
    // what the form already carries.
    marqueeItems: keep(
      draft.marqueeItems ?? [],
      base.marqueeItems ?? [],
      emptyArr,
    ),
    marqueeFontPx: draft.marqueeFontPx ?? base.marqueeFontPx,
    promoImage: keep(draft.promoImage ?? "", base.promoImage ?? "", emptyStr),
    promoAlt: keep(draft.promoAlt ?? "", base.promoAlt ?? "", emptyStr),
    mediaProvenance: keep(
      draft.mediaProvenance ?? [],
      base.mediaProvenance ?? [],
      emptyArr,
    ),
    testimonialsHeading: keep(
      draft.testimonialsHeading ?? "",
      base.testimonialsHeading ?? "",
      emptyStr,
    ),
    testimonials: keep(
      (draft.testimonials ?? []).map((t) => ({
        name: t.name,
        text: t.text,
        avatar: t.avatar ?? "",
      })),
      base.testimonials ?? [],
      emptyArr,
    ),
    upsellTitle: keep(draft.upsellTitle ?? "", base.upsellTitle ?? "", emptyStr),
    upsellText: keep(draft.upsellText ?? "", base.upsellText ?? "", emptyStr),
    upsellCta: keep(draft.upsellCta ?? "", base.upsellCta ?? "", emptyStr),
    upsellImage: keep(draft.upsellImage ?? "", base.upsellImage ?? "", emptyStr),
    upsellBadge: keep(draft.upsellBadge ?? "", base.upsellBadge ?? "", emptyStr),
    urgencyText: keep(draft.urgencyText ?? "", base.urgencyText ?? "", emptyStr),
    hasCountdown: draft.hasCountdown ?? base.hasCountdown ?? false,
    stickyBar: draft.stickyBar ?? base.stickyBar ?? false,
    paymentIcons: draft.paymentIcons ?? base.paymentIcons ?? false,
    hsaNote: keep(draft.hsaNote ?? "", base.hsaNote ?? "", emptyStr),
    ugcHeading: keep(draft.ugcHeading ?? "", base.ugcHeading ?? "", emptyStr),
    introHeading: keep(
      draft.introHeading ?? "",
      base.introHeading ?? "",
      emptyStr,
    ),
    introText: keep(draft.introText ?? "", base.introText ?? "", emptyStr),
    headingHighlights: keep(
      draft.headingHighlights ?? {},
      base.headingHighlights ?? {},
      (v: Record<string, string>) => Object.keys(v).length === 0,
    ),
    headingRecords: keep(
      draft.headingRecords ?? {},
      base.headingRecords ?? {},
      (v: Record<string, HeadingRecord>) => Object.keys(v).length === 0,
    ),
    headingAbsent: keep(
      draft.headingAbsent ?? [],
      base.headingAbsent ?? [],
      emptyArr,
    ),
    marqueeAfter: keep(
      draft.marqueeAfter ?? [],
      base.marqueeAfter ?? [],
      emptyArr,
    ),
    marqueeBefore: keep(
      draft.marqueeBefore ?? [],
      base.marqueeBefore ?? [],
      emptyArr,
    ),
    marqueeStrips: keep(
      draft.marqueeStrips ?? [],
      base.marqueeStrips ?? [],
      emptyArr,
    ),
    ugcImages: keep(
      (draft.ugcImages ?? []).map((im) => ({
        url: im.url,
        alt: im.alt,
        video: im.video,
      })),
      base.ugcImages ?? [],
      emptyArr,
    ),
    // The Customer Reviews module is removed (a Shopify review app
    // owns that section): its data is cleared on every load so no
    // clone can carry or render it.
    reviewSummary: null,
    fullReviews: [],
    footerNewsletter: keep(
      draft.footerNewsletter ?? "",
      base.footerNewsletter ?? "",
      emptyStr,
    ),
    footerNewsletterSub: keep(
      draft.footerNewsletterSub ?? "",
      base.footerNewsletterSub ?? "",
      emptyStr,
    ),
    footerSplitSections: keep(
      draft.footerSplitSections ?? false,
      base.footerSplitSections ?? false,
      (v: boolean) => v === false,
    ),
    footerNewsPads: keep(
      draft.footerNewsPads ?? null,
      base.footerNewsPads ?? null,
      (v: CloneForm["footerNewsPads"]) => v == null,
    ),
    footerColumns: keep(
      (draft.footerColumns ?? []).map((c) => ({
        heading: c.heading,
        links: [...c.links],
      })),
      base.footerColumns ?? [],
      emptyArr,
    ),
    footerLegalText: keep(
      draft.footerLegalText ?? "",
      base.footerLegalText ?? "",
      emptyStr,
    ),
    featureMediaAspect: keep(
      draft.featureMediaAspect ?? null,
      base.featureMediaAspect ?? null,
      (v: CloneForm["featureMediaAspect"]) => v == null,
    ),
    buyBoxSlide: keep(
      draft.buyBoxSlide ?? null,
      base.buyBoxSlide ?? null,
      (v: CloneForm["buyBoxSlide"]) => v == null,
    ),
    layoutHints: keep(
      (draft.layoutHints ?? [])
        .filter((h) => (h.section as string) !== "reviews_full")
        .flatMap((h) => {
          // Hints saved under the old lumped buy box split in two:
          // the hint's layout (the image carousel) belongs to the
          // Gallery section; Product Details is a single block column.
          const base = {
            layout: h.layout,
            columns: h.columns,
            headingPx: h.headingPx,
            headingPxDesktop: h.headingPxDesktop,
          };
          return (h.section as string) === "main"
            ? [
                {
                  ...base,
                  section: "gallery" as Draft["layoutHints"][number]["section"],
                },
                {
                  ...base,
                  section:
                    "product_details" as Draft["layoutHints"][number]["section"],
                  layout: "single" as typeof h.layout,
                  columns: 1,
                },
              ]
            : [{ ...base, section: h.section }];
        }),
      base.layoutHints,
      emptyArr,
    ),
    // Per-module settings are the user's own styling choices and are
    // never reset by an analysis — except the heading sizes, which the
    // analysis itself measured on the source page: when the draft
    // carries a heading size for a module, it becomes that module's
    // title size (mobile = measured px, desktop = the app's +6 wide
    // scale), exactly as the preview rendered it before these settings
    // existed. Background/padding/media-side/alignment the user picked
    // always survive.
    moduleStyles: (() => {
      const out: Record<string, ModuleStyle> = {
        ...defaultModuleStyles(),
        ...(base.moduleStyles ?? {}),
      };
      // Styles saved under the old lumped "main" buy box belong to
      // the Product Details section now.
      if (out["main"] && !base.moduleStyles?.["product_details"]) {
        out["product_details"] = out["main"];
      }
      delete out["main"];
      delete out["reviews_full"];
      for (const h of draft.layoutHints ?? []) {
        if ((h.section as string) === "reviews_full") continue;
        const section = (h.section as string) === "main" ? "product_details" : h.section;
        const cur = out[section] ?? defaultModuleStyle(section);
        // A MEASURED pair (the deterministic pass read the heading's
        // own scale class on the page) wins outright over both the
        // defaults and the inference guess.
        if (
          h.headingPxDesktop !== undefined &&
          h.headingPxDesktop >= 20 &&
          h.headingPxDesktop <= 64 &&
          h.headingPx >= 12 &&
          h.headingPx <= 64
        ) {
          out[section] = {
            ...cur,
            titlePxMobile: h.headingPx,
            titlePxDesktop: h.headingPxDesktop,
          };
        } else if (h.headingPx >= 20 && h.headingPx <= 44) {
          out[section] = {
            ...cur,
            titlePxMobile: h.headingPx,
            titlePxDesktop: Math.min(44, Math.max(32, h.headingPx + 6)),
          };
        }
      }
      // Heading typography records (2026-11-27): the analyzer's
      // per-heading CSS measurements seed the same module style the
      // editor edits — sizes (already mirrored into the hints by
      // the analyzer; applied here too so a record wins even when
      // its hint was capped), weight, line-height and text colour.
      // Only values the resolver actually READ from the page's CSS
      // seed (a UA/default fallback never overwrites the module
      // defaults); once seeded, the values are ordinary module
      // style — the user's later edits in the Heading panel win.
      for (const [id, rec] of Object.entries(draft.headingRecords ?? {})) {
        const cur = out[id] ?? defaultModuleStyle(id);
        const next = { ...cur };
        const real = (v: HeadingResolvedValue<number>) =>
          v.source !== "html_root_default" && v.source !== "unresolved";
        if (
          real(rec.fontSizeDesktop) &&
          real(rec.fontSizeMobile) &&
          rec.fontSizeDesktop.value >= 12 &&
          rec.fontSizeDesktop.value <= 80 &&
          rec.fontSizeMobile.value >= 12 &&
          rec.fontSizeMobile.value <= 80
        ) {
          next.titlePxDesktop = Math.floor(rec.fontSizeDesktop.value);
          next.titlePxMobile = Math.floor(rec.fontSizeMobile.value);
        }
        if (real(rec.fontWeight) && rec.fontWeight.value > 0) {
          next.titleWeight = rec.fontWeight.value;
        }
        if (real(rec.lineHeight) && rec.lineHeight.value > 0) {
          next.titleLineHeight = rec.lineHeight.value;
        }
        if (
          rec.color.source !== "html_root_default" &&
          rec.color.source !== "unresolved" &&
          rec.color.value
        ) {
          next.titleColor = rec.color.value;
        }
        if (
          rec.textAlign.source !== "html_root_default" &&
          rec.textAlign.source !== "unresolved" &&
          (rec.textAlign.value === "left" ||
            rec.textAlign.value === "center" ||
            rec.textAlign.value === "right")
        ) {
          next.align = rec.textAlign.value;
        }
        out[id] = next;
      }
      return out;
    })(),
  };
}

// Media helpers shared by the form UI, the live preview, the exporters and
// the self-checks: only media the user left switched on travels downstream.
export function includedImages(form: CloneForm): MediaImage[] {
  return form.images.filter((im) => im.included && im.url.trim());
}

// An image belongs to the product gallery unless the analyzer tagged
// it as a page graphic. Untagged images (saved analyses from before
// origin tagging, hand-added images) count as gallery — the previous
// behaviour — so old clones keep working unchanged.
export function isGalleryImage(im: MediaImage): boolean {
  return im.origin !== "page";
}

// The product's own gallery images, switched on, in gallery order —
// the ONLY images the wizard step-2 strip, the buy-box preview
// gallery and the exported clone_gallery may show.
export function galleryImages(form: CloneForm): MediaImage[] {
  return includedImages(form).filter(isGalleryImage);
}

// Every image the analyzer classified as a page graphic (banners,
// section illustrations, avatars…) — kept in the clone's media data
// and offered by the per-frame pickers, never in the product gallery.
export function pageImages(form: CloneForm): MediaImage[] {
  return form.images.filter((im) => im.origin === "page");
}

// Extra filename tokens a colour's product photos may use on the source
// page (Shopify image files are usually named after the variant colour,
// sometimes with a seasonal synonym — Santa photos are filed as
// "christmas").
const COLOR_IMAGE_TOKENS: Record<string, string[]> = {
  santa: ["santa", "christmas", "xmas"],
  grey: ["grey", "gray"],
  gray: ["gray", "grey"],
  spooky: ["spooky", "halloween"],
  freedom: ["freedom", "america"],
};

// Index (into galleryImages) of the first gallery image whose URL or
// alt text names this colour — used by the preview so clicking a colour
// swatch jumps the gallery to that colour's photo, like the real
// product page. Returns -1 when no image matches (the preview then
// keeps the current gallery image and only moves the selected state).
export function imageIndexForColor(form: CloneForm, colorName: string): number {
  const name = colorName.trim().toLowerCase();
  if (!name) return -1;
  const tokens = [name, ...(COLOR_IMAGE_TOKENS[name] ?? [])];
  return galleryImages(form).findIndex((im) => {
    const hay = `${im.url} ${im.alt}`.toLowerCase();
    return tokens.some((t) => hay.includes(t));
  });
}

export function includedVideos(form: CloneForm): MediaVideo[] {
  return form.videos.filter((v) => v.included && v.url.trim());
}

// The image a use-case card shows: the user's own per-frame pick
// first; otherwise the extracted PAGE image whose file name names
// the use case (the source page's own card photos are named after
// their cards — Adventure_Hiking.webp for "Adventure",
// Long_shifts_Warehouse_worker.webp for "Long Shifts"…), matched by
// label tokens the same way colour swatches match gallery photos.
//
// The file name is read from the image's SOURCE url when it has
// one: after media mirroring (pipeline Step 1) `url` is an opaque
// app-storage blob path whose name matches nothing, while
// `sourceUrl` keeps the source page's own file name. (Matching
// `url` alone shipped a carousel of empty frames on mirrored
// clones — every slide missed.) Candidates are SCORED by how many
// label words their file name contains and the best score wins,
// so "Saving Lives" picks Saving_lives_Nurse (2 words) over
// Healthy_lifestyles (only "lives", inside "lifestyles").
// No name match → no image, never a guessed photo.
export function useCaseImage(
  form: CloneForm,
  u: { label: string; image: string },
): MediaImage | undefined {
  if (u.image.trim()) {
    return { url: u.image.trim(), alt: u.label, included: true };
  }
  const words = u.label
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  if (words.length === 0) return undefined;
  const fileNameOf = (url: string) =>
    (url.split("/").pop() ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ");
  // A label word matches when it — or its singular form — appears
  // in the file name (the page's cards are plural, its files often
  // singular: "Athletes" → Athlete_runner, "Nurses" →
  // Saving_lives_Nurse).
  const wordHit = (name: string, w: string) =>
    name.includes(w) || (w.endsWith("s") && name.includes(w.slice(0, -1)));
  const bestIn = (pool: MediaImage[]): MediaImage | undefined => {
    let best: MediaImage | undefined;
    let bestScore = 0;
    for (const im of pool) {
      const names = [im.sourceUrl, im.url]
        .filter((x): x is string => !!x && x.trim().length > 0)
        .map(fileNameOf);
      const score = Math.max(
        0,
        ...names.map(
          (name) => words.filter((w) => wordHit(name, w)).length,
        ),
      );
      if (score > bestScore) {
        best = im;
        bestScore = score;
      }
    }
    return best;
  };
  // Page images are the primary pool — they are the section
  // graphics by classification. The fallback is the WHOLE media
  // pool: the gallery/page split is an extraction-path artefact
  // (an HTML-path analysis once classified every use-case photo
  // as "gallery"), and a slide whose photo exists in the pool
  // must not render empty over a classification detail. A page
  // winner still beats a pool-wide one, so a real page photo is
  // never displaced by a same-score gallery file.
  return bestIn(pageImages(form)) ?? bestIn(form.images);
}

export function detectVideoKind(url: string): string {
  if (/youtube\.com|youtu\.be/i.test(url)) return "youtube";
  if (/vimeo\.com/i.test(url)) return "vimeo";
  if (/\.(mp4|webm|mov)(\?|#|$)/i.test(url)) return "file";
  return "embed";
}

// Canonical embed URL for YouTube/Vimeo links (watch pages don't play in an
// iframe; embed endpoints do). Other kinds pass through unchanged. Embeds
// carry the page-video playback contract of the cloned page: autoplay,
// muted, looping, NO player controls and no timeline — the source pages'
// product videos play silently in place, they are not players the visitor
// operates. (YouTube loops a single video only with playlist=<id>.)
export function videoEmbedUrl(url: string, kind: string): string {
  if (kind === "youtube") {
    const m = url.match(
      /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/,
    );
    return m?.[1]
      ? `https://www.youtube.com/embed/${m[1]}?autoplay=1&mute=1&loop=1&playlist=${m[1]}&controls=0&playsinline=1&rel=0`
      : url;
  }
  if (kind === "vimeo") {
    const m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
    return m?.[1]
      ? `https://player.vimeo.com/video/${m[1]}?autoplay=1&muted=1&loop=1&controls=0&playsinline=1`
      : url;
  }
  return url;
}

// Pure list helpers — the form UI and the self-checks call the same code.
export function addItem<T>(list: T[], item: T): T[] {
  return [...list, item];
}

export function removeAt<T>(list: T[], index: number): T[] {
  return list.filter((_, i) => i !== index);
}

export function moveItem<T>(list: T[], index: number, dir: -1 | 1): T[] {
  const target = index + dir;
  if (target < 0 || target >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(index, 1);
  if (item === undefined) return list;
  next.splice(target, 0, item);
  return next;
}

// Split a heading into [before, highlighted, after] around the
// phrase the source page highlighted (form.headingHighlights). The
// match is case-insensitive but the returned segments keep the
// heading's own characters. Null when the phrase is absent or would
// swallow the whole heading.
export function splitHeadingHighlight(
  text: string,
  phrase: string | undefined,
): [string, string, string] | null {
  const p = (phrase ?? "").trim();
  if (!p || p.length >= text.trim().length) return null;
  const i = text.toLowerCase().indexOf(p.toLowerCase());
  if (i < 0) return null;
  return [
    text.slice(0, i),
    text.slice(i, i + p.length),
    text.slice(i + p.length),
  ];
}

// The effective highlighted phrase for a module's heading: the
// segment the analyzer extracted from the source page wins; the
// editor's manual "highlight" text (moduleHeadings-style override
// stored alongside) is the fallback. Returns "" when neither exists.
export function headingHighlightFor(form: CloneForm, id: string): string {
  return form.headingHighlights?.[id]?.trim() ?? "";
}

/** The analyzer's typography record for one module's heading. */
export function headingRecordFor(
  form: CloneForm,
  id: string,
): HeadingRecord | undefined {
  return form.headingRecords?.[id];
}

export interface HeadingSegment {
  text: string;
  span: HeadingSpan | null;
}

const collapseWs = (s: string) => s.replace(/\s+/g, " ").trim();

// Re-anchor a record's spans onto the text the module renders NOW.
// Stored offsets are the analyzer's output and the gate's contract
// only — the user may have edited the heading since, so span
// positions are re-derived from the span's matched text +
// occurrence (whitespace-flexible), never trusted blindly. Spans
// whose text no longer exists are dropped; the returned segments
// cover the whole display string exactly.
export function headingSegmentsFor(
  form: CloneForm,
  id: string,
  displayText: string,
): HeadingSegment[] {
  const rec = headingRecordFor(form, id);
  if (!rec || rec.spans.length === 0 || !displayText) {
    return [{ text: displayText, span: null }];
  }
  // Whitespace-collapsed view of the display text + an index map
  // back into the original string.
  let norm = "";
  const normToOrig: number[] = [];
  let pendingSpaceOrig = -1;
  for (let i = 0; i < displayText.length; i++) {
    const ch = displayText[i] ?? "";
    if (/\s/.test(ch)) {
      if (norm.length > 0 && !norm.endsWith(" ") && pendingSpaceOrig < 0) {
        pendingSpaceOrig = i;
      }
      continue;
    }
    if (pendingSpaceOrig >= 0) {
      norm += " ";
      normToOrig.push(pendingSpaceOrig);
      pendingSpaceOrig = -1;
    }
    norm += ch;
    normToOrig.push(i);
  }
  const claimed: { start: number; end: number; span: HeadingSpan }[] = [];
  for (const span of rec.spans) {
    const needle = collapseWs(span.text);
    if (!needle) continue;
    // All occurrences of the needle, in order.
    const hits: number[] = [];
    let from = 0;
    for (;;) {
      const at = norm.indexOf(needle, from);
      if (at < 0) break;
      hits.push(at);
      from = at + 1;
    }
    if (hits.length === 0) continue;
    // The span's own occurrence when still unclaimed, else the
    // next unclaimed occurrence of the same text.
    let chosen = -1;
    for (let k = span.occurrence; k < hits.length; k++) {
      const at = hits[k] ?? -1;
      if (at < 0) continue;
      const end = at + needle.length;
      if (!claimed.some((c) => at < c.end && end > c.start)) {
        chosen = at;
        break;
      }
    }
    if (chosen < 0) continue;
    const origStart = normToOrig[chosen] ?? 0;
    const origEnd =
      (normToOrig[chosen + needle.length - 1] ?? origStart) + 1;
    claimed.push({ start: origStart, end: origEnd, span });
  }
  if (claimed.length === 0) return [{ text: displayText, span: null }];
  claimed.sort((a, b) => a.start - b.start);
  const out: HeadingSegment[] = [];
  let cursor = 0;
  for (const c of claimed) {
    if (c.start > cursor) {
      out.push({ text: displayText.slice(cursor, c.start), span: null });
    }
    out.push({ text: displayText.slice(c.start, c.end), span: c.span });
    cursor = c.end;
  }
  if (cursor < displayText.length) {
    out.push({ text: displayText.slice(cursor), span: null });
  }
  return out.filter((s) => s.text.length > 0);
}

/** The record's typography as CSS values for surfaces that paint a
 *  heading directly (the parts ModuleStyle does not model: the
 *  fluid size expression, letter-spacing, text-transform, font
 *  family, alignment). Sizes/weight/line-height/colour ride on the
 *  module style, which applyDraft seeds from the same record. */
export function recordTypographyCss(
  rec: HeadingRecord | undefined,
): {
  fontSizeRaw?: string;
  letterSpacing?: string;
  textTransform?: string;
  fontFamily?: string;
  textAlign?: string;
} {
  if (!rec) return {};
  const real = (s: HeadingValueSource) =>
    s !== "html_root_default" && s !== "unresolved";
  return {
    fontSizeRaw: rec.fontSizeRaw || undefined,
    letterSpacing: rec.letterSpacing.value || undefined,
    textTransform:
      rec.textTransform.value && rec.textTransform.value !== "none"
        ? rec.textTransform.value
        : undefined,
    fontFamily: rec.fontFamily.value || undefined,
    textAlign:
      real(rec.textAlign.source) && rec.textAlign.value
        ? rec.textAlign.value
        : undefined,
  };
}

export interface RectLike {
  top: number;
  left: number;
  bottom: number;
  right: number;
  width: number;
  height: number;
}

// Where the editor's floating selection toolbar goes, so it never
// covers the selected unit's own content: ABOVE the unit when the
// visible canvas has room there, BELOW the unit when the unit sits
// near the visible top (the toolbar "dodges" downward instead of
// clamping onto the content), and docked to the visible top only
// when neither fits. Coordinates are relative to the canvas wrapper
// (the toolbar's positioning parent). Pure — the test suite pins
// the geometry.
export function toolbarPlacement(
  el: RectLike,
  wrap: RectLike,
  view: RectLike,
  barHeight = 38,
  barWidth = 264,
): { top: number; left: number; place: "above" | "below" | "dock" } {
  const left = Math.max(
    2,
    Math.min(el.left - wrap.left, Math.max(2, wrap.width - barWidth - 2)),
  );
  if (el.top - view.top >= barHeight + 10) {
    return { top: el.top - wrap.top - barHeight - 6, left, place: "above" };
  }
  if (view.bottom - el.bottom >= barHeight + 10) {
    return { top: el.bottom - wrap.top + 8, left, place: "below" };
  }
  return { top: Math.max(2, view.top - wrap.top + 8), left: 8, place: "dock" };
}

export function countFilledFields(form: CloneForm): number {
  let n = 0;
  const s = (v: string) => {
    if (v.trim()) n += 1;
  };
  s(form.brand);
  s(form.supplierUrl);
  s(form.productName);
  s(form.tagline);
  s(form.price);
  s(form.compareAtPrice);
  n += form.sizes.filter((x) => x.trim()).length > 0 ? 1 : 0;
  s(form.shippingNote);
  s(form.expertName);
  s(form.ebookTitle);
  s(form.ctaHeadline);
  n += form.colors.filter((c) => c.name.trim()).length;
  n += form.benefits.filter((b) => b.text.trim()).length;
  n += form.features.filter((f) => f.title.trim()).length;
  n += form.useCases.filter((u) => u.label.trim()).length;
  n += form.reviews.filter((r) => r.text.trim()).length;
  n += form.stats.filter((x) => x.value.trim()).length;
  n += form.faqs.filter((f) => f.q.trim()).length;
  n += form.images.filter((im) => im.url.trim()).length;
  n += form.videos.filter((v) => v.url.trim()).length;
  return n;
}

// --- Global Brand & Checkout Replacer --------------------------------
// Replace All (Brand & Store Settings panel): every source brand
// name / email the analysis flagged (form.sourceFlags) is swapped
// for the user's own brand / support email across the clone's copy
// — description, FAQ, reviews, headings and every other text field.
// The walk is deliberately conservative: it never touches URLs,
// data URIs, hex colours, media references or hand-written code
// overrides, so a replacement can never break a link or an image.
// Flags whose replacement value is empty (no new brand / no support
// email entered) stay flagged and are reported back as unresolved.
const REPLACE_SKIP_KEYS = new Set([
  "url",
  "sourceUrl",
  "poster",
  "logoUrl",
  "supplierUrl",
  "checkoutUrl",
  "supportEmail",
  "brand",
  "hex",
  "accentHex",
  "currency",
  "codeOverrides",
  "sourceFlags",
  "introGif",
  "image",
  "cover",
]);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface BrandReplacementResult {
  form: CloneForm;
  // Total occurrences replaced across all fields.
  replaced: number;
  // Flags that could not be resolved (empty replacement target).
  unresolved: { field: string; term: string; kind: "brand" | "email" }[];
}

export function applyBrandReplacement(form: CloneForm): BrandReplacementResult {
  const flags = form.sourceFlags ?? [];
  const brandTo = form.brand.trim();
  const emailTo = (form.supportEmail ?? "").trim();
  const jobs: { term: string; to: string; kind: "brand" | "email" }[] = [];
  const unresolved: BrandReplacementResult["unresolved"] = [];
  const seen = new Set<string>();
  for (const f of flags) {
    const key = `${f.kind}:${f.term}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const to = f.kind === "brand" ? brandTo : emailTo;
    if (!f.term.trim() || !to || to === f.term) {
      if (f.term.trim() && to !== f.term) unresolved.push(f);
      continue;
    }
    jobs.push({ term: f.term, to, kind: f.kind });
  }
  if (jobs.length === 0) {
    return { form, replaced: 0, unresolved };
  }
  // Longest term first so a full email/brand phrase wins over a
  // shorter overlapping term.
  jobs.sort((a, b) => b.term.length - a.term.length);
  const patterns = jobs.map((j) => ({
    re: new RegExp(escapeRegExp(j.term), "gi"),
    to: j.to,
  }));
  let replaced = 0;
  const walk = (value: unknown, key: string): unknown => {
    if (typeof value === "string") {
      if (REPLACE_SKIP_KEYS.has(key)) return value;
      if (/^(https?:)?\/\//i.test(value) || value.startsWith("data:"))
        return value;
      let out = value;
      for (const p of patterns) {
        out = out.replace(p.re, () => {
          replaced += 1;
          return p.to;
        });
      }
      return out;
    }
    if (Array.isArray(value)) return value.map((v) => walk(v, key));
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        out[k] = REPLACE_SKIP_KEYS.has(k) && k === "codeOverrides"
          ? v
          : walk(v, k);
      }
      return out;
    }
    return value;
  };
  const next = walk(form, "") as CloneForm;
  // Resolved flags are cleared; only the unresolved ones stay.
  next.sourceFlags = unresolved;
  return { form: next, replaced, unresolved };
}

// ---------------------------------------------------------------------
// Auto-verification job supervision (Mục 8, re-implemented in
// đợt 1, 2026-11-30). A claimed job whose editor run never
// starts, or whose settle never lands, must be failed HONESTLY
// by the App supervisor before the server's 10-minute claim
// TTL sweeps it into a silent "expired": job 8 (bản 91) sat
// claimed and untouched from claim to TTL because claiming
// lives in App, the runner lives in EditorView, and the old
// settle block swallowed refusals — no component owned the
// claimed-but-unsettled state. The supervisor is that owner;
// this pure decision function is its brain (unit-tested).
export const VERIFICATION_JOB_NOT_STARTED_FAIL_MS = 5 * 60_000;
export const VERIFICATION_JOB_SETTLE_FAIL_MS = 510_000; // 8.5 min < 10 min claim TTL

export type VerificationJobSupervisionDecision =
  | "done"
  | "wait"
  | "fail_editor_not_open"
  | "fail_settle_timeout";

/** Build 50 (A2): the report-save retry ladder. A completed
 *  run's report is stashed in a local outbox BEFORE the first
 *  save attempt and only cleared on the server's saved id —
 *  a refused save or a dead network can no longer lose the
 *  run (job 44, 2026-12-03: the run finished, the save was
 *  refused twice, the job expired with reportId=null and the
 *  report existed only in the panel's memory). */
export const REPORT_SAVE_RETRY_DELAYS_MS = [0, 3_000, 10_000] as const;

/** Build 50 (A3): the queue watchdog's brain (pure). A job
 *  sitting queued while presence is READY means the claim
 *  loop — not the server — is wedged; after 2 minutes the
 *  panel must name it instead of letting the job expire in
 *  silence (jobs 45/46, 2026-12-03: queued 22:54, never
 *  claimed, expired 23:24 with no reason anywhere). */
export const QUEUE_WATCHDOG_MIN_MS = 120_000;

export function queueWatchdog(input: {
  jobs: readonly { id: number; state: string; createdAtMs: number }[];
  presenceReady: boolean;
  claimBlockedReason: string;
  nowMs: number;
}): { jobId: number; waitedMs: number; reason: string } | null {
  if (!input.presenceReady) return null;
  const queued = input.jobs
    .filter((j) => j.state === "queued")
    .sort((a, b) => a.createdAtMs - b.createdAtMs);
  const oldest = queued[0];
  if (!oldest) return null;
  const waitedMs = input.nowMs - oldest.createdAtMs;
  if (waitedMs < QUEUE_WATCHDOG_MIN_MS) return null;
  return {
    jobId: oldest.id,
    waitedMs,
    reason: `queue_unclaimed:${input.claimBlockedReason || "claim_loop_silent"}`,
  };
}

export function verificationJobSupervision(
  input: { state: string; claimedAtMs: number; started: boolean },
  nowMs: number,
): VerificationJobSupervisionDecision {
  if (input.state !== "claimed") return "done";
  const age = nowMs - input.claimedAtMs;
  if (!input.started && age >= VERIFICATION_JOB_NOT_STARTED_FAIL_MS) {
    return "fail_editor_not_open";
  }
  if (age >= VERIFICATION_JOB_SETTLE_FAIL_MS) {
    return "fail_settle_timeout";
  }
  return "wait";
}

/** Build 63 (WS-G): the wizard step-2 confirmation screen's
 *  display source for a fetched gallery entry — the entry's
 *  own HTTPS origin (sourceUrl for mirrored entries, else
 *  the url itself when already HTTPS/data). Shopify CDN
 *  URLs take a width variant. "" when the entry has no
 *  HTTPS source (local blob token — the shell cannot render
 *  it; the placeholder tile stays). */
export function confirmMediaSrcFor(
  im: { url: string; sourceUrl?: string } | undefined,
  width: number,
): string {
  if (!im) return "";
  const raw =
    im.sourceUrl && /^https?:\/\//i.test(im.sourceUrl)
      ? im.sourceUrl
      : /^(https?:\/\/|data:)/i.test(im.url)
        ? im.url
        : "";
  if (!raw || raw.startsWith("data:")) return raw;
  if (/cdn\.shopify\.com/i.test(raw)) {
    return raw + (raw.includes("?") ? "&" : "?") + `width=${width}`;
  }
  return raw;
}
