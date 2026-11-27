// Wave 0 — Component Plugin Registry (2026-11-27).
//
// Spec: ~/workspace/clone-studio-pro-component-library-architecture-
// 2026-11-27.md — "How a component is 'saved' forever — Plugin
// Contract" + "Central registry with deterministic claim priority
// (specific widgets claim before broad containers)".
//
// ADAPTER PATTERN ONLY: this file defines the ComponentPlugin<TModel>
// contract and describes how each EXISTING subsystem maps onto it.
// It changes NO behaviour — the existing implementations keep running
// exactly where they live today; a later phase can wrap them in real
// plugin objects behind this registry without touching call sites.

// ---------------------------------------------------------------------
// Plugin contract
// ---------------------------------------------------------------------

/** A plugin's claim on one source region (see server coverage core:
 *  server/src/coverage.ts SourceRegion ids are the claim targets). */
export interface CandidateClaim {
  /** SourceRegion.id from the Page Coverage inventory. */
  regionId: string;
  /** Component type claiming the region. */
  type: string;
  /** Detection confidence 0–100 (locked thresholds live per-plugin). */
  score: number;
}

export interface DetectContext {
  sourceUrl: string;
  /** 'ok' | 'blocked' — a blocked fetch is never "no component". */
  fetchStatus: "ok" | "blocked";
  /** Stage 0.5 hydration verdict for the buy-box anchor. */
  buyBoxHydrationRequired: boolean;
}

/** Opaque handles for the shared engines a plugin extracts with —
 *  the concrete engines live in the analyzer/exporter today. */
export interface CssEngineLike {
  resolve(selector: string, property: string): string | undefined;
}

export interface MediaMirrorLike {
  mirror(url: string): string;
}

export interface InspectorField {
  id: string;
  label: string;
  control: "text" | "textarea" | "number" | "range" | "color" | "select" | "toggle" | "image" | "table";
  options?: string[];
}

export interface ShopifyExportFragment {
  /** Section/block type in the exported OS 2.0 project. */
  sectionType: string;
  /** Self-contained Liquid fragment (schema included where the
   *  construct ships as its own section/block). */
  liquid: string;
}

export interface GateCheckResult {
  code: string;
  level: "critical" | "warning" | "info";
  message: string;
}

/**
 * The plugin contract every first-class component implements.
 *
 * - detect: claim source regions (single-owner rule enforced by the
 *   Coverage Reconciler, not by plugins).
 * - extract: build the typed model from a claim, using the shared
 *   CSS engine + media mirror.
 * - renderPreview: same-document canvas/preview HTML for the model.
 * - inspectorSchema: the editor fields bound to the model.
 * - exportShopify: the OS 2.0 fragment for the model.
 * - verifyParity: gate checks comparing source model vs rendered
 *   output vs the exported .zip.
 */
export interface ComponentPlugin<TModel> {
  readonly type: string;
  readonly priority: number;
  detect(dom: unknown, ctx: DetectContext): CandidateClaim[];
  extract(
    claim: CandidateClaim,
    cssEngine: CssEngineLike,
    mediaMirror: MediaMirrorLike,
  ): TModel;
  renderPreview(model: TModel): string;
  inspectorSchema(model: TModel): InspectorField[];
  exportShopify(model: TModel): ShopifyExportFragment;
  verifyParity(
    sourceModel: TModel,
    renderedDom: unknown,
    exportedZip: unknown,
  ): GateCheckResult[];
}

// ---------------------------------------------------------------------
// Claim priority — lower claims first. Specific widgets (bundle,
// countdown, size_chart) claim before broad containers; the Tier 2
// generic capture is ALWAYS last so it can never steal a region a
// real plugin recognises.
// ---------------------------------------------------------------------

export const ClaimPriority = {
  bundle: 10,
  countdown: 20,
  size_chart: 30,
  headings: 40,
  gallery: 50,
  product_details: 60,
  generic_static_block: 1000,
} as const;

export type KnownComponentType = keyof typeof ClaimPriority;

// ---------------------------------------------------------------------
// Registry of adapter descriptors for the existing subsystems
// ---------------------------------------------------------------------

export interface RegistryAdapterDescriptor {
  type: KnownComponentType;
  priority: number;
  /** Where the existing implementation lives today. */
  implementation: string;
  /** How each contract method maps onto the existing code. */
  contractMapping: {
    detect: string;
    extract: string;
    renderPreview: string;
    inspectorSchema: string;
    exportShopify: string;
    verifyParity: string;
  };
  notes: string;
}

export const REGISTRY: readonly RegistryAdapterDescriptor[] = [
  {
    type: "bundle",
    priority: ClaimPriority.bundle,
    implementation:
      "client/src/modules/bundle/ (detect.ts, scraper.ts, schema.ts, BundleRenderer.tsx, exporter.ts, purify.ts)",
    contractMapping: {
      detect:
        "detect.ts — fetch classification first (blocked ≠ no bundle), Pass A semantic structural scoring (accept ≥ 70, ambiguous 45–69), Pass B embedded-JSON mining, footprint check for JS-only mounts (Tier 3).",
      extract:
        "scraper.ts extractBundleWidget + detect.ts model assembly → BundleModel (tiers, nested variants, tokens, preset, detection source/confidence).",
      renderPreview:
        "BundleRenderer.tsx — Tier 1 token-driven interactive renderer; Tier 2 sanitized custom-liquid fallback (purify.ts).",
      inspectorSchema:
        "Bundle inspector in the visual editor, bound to BundleModel fields (per-tier title/subtitle/badges/prices, gift bar, typography).",
      exportShopify:
        "exporter.ts — ONE standalone custom-liquid block, CSS scoped under #bundle-{{ block.id }}.",
      verifyParity:
        "Bundle unit tests (69/69 at last verify) + comparison-gate bundle diagnostics; detection persisted on fresh analyses and surfaced via the gate.",
    },
    notes:
      "The reference implementation for the plugin contract — the only subsystem already shaped like a plugin. Adapter wraps it unchanged.",
  },
  {
    type: "countdown",
    priority: ClaimPriority.countdown,
    implementation:
      "server/src/actions.ts extractUrgency (presence + hasCountdown) — designed, not yet a full Tier 1 plugin",
    contractMapping: {
      detect: "extractUrgency: /countdown/i footprint + urgency line near the buy box.",
      extract:
        "Wave 1: typed CountdownModel (duration, persistence, labels) inferred from the widget markup/config; today only presence is recorded.",
      renderPreview: "Wave 1: live ticking preview renderer (CSS-recreated chrome).",
      inspectorSchema: "Wave 1: duration/labels/accent fields.",
      exportShopify: "Wave 1: scoped custom-liquid block with its own timer script.",
      verifyParity: "Gate inventories countdown presence via buildSourceInventory ('countdown' section id).",
    },
    notes: "Designed in the Wave 1 roadmap; descriptor reserves its claim priority ahead of broad containers.",
  },
  {
    type: "size_chart",
    priority: ClaimPriority.size_chart,
    implementation:
      "server/src/actions.ts extractSizeChart / draftHasSizeChart; 'Size Chart' block inside Product Details in the editor",
    contractMapping: {
      detect:
        "Deterministic construct detection: ruler-icon button + underlined label beside the size picker, dialog with the sizing table.",
      extract: "extractSizeChart → label/icon/title/table (cols × rows) + verbatim footnotes.",
      renderPreview: "Size Chart block renders the trigger + a working dialog on canvas/preview/export.",
      inspectorSchema: "Editable table cells + label/title fields in the Product Details inspector.",
      exportShopify: "Exported as part of the Product Details block set (dialog markup + scoped styles).",
      verifyParity:
        "Gate inventories buy-box ELEMENTS independently of modules: CRITICAL buybox_element_missing when a source size chart is dropped.",
    },
    notes: "A buy-box element, not a module — the case that proved the gate must inventory elements, not just modules.",
  },
  {
    type: "headings",
    priority: ClaimPriority.headings,
    implementation:
      "server/src/actions.ts extractPageHeadings / mapHeadingsDetailed / headingRecordsForModules + server/src/heading-css.ts",
    contractMapping: {
      detect: "extractPageHeadings finds h1–h3 in document order; mapHeadingsDetailed assigns them to modules.",
      extract:
        "Per-heading typography records: size (desktop 1280 / mobile 390, clamp/rem/media + root font-size), weight, color, alignment, letter-spacing, line-height, transform + highlight spans by exact offsets.",
      renderPreview: "Canvas/preview render records via inline richtext + <em> spans (scoped custom CSS when 2+ span colors).",
      inspectorSchema: "Heading text/span editing in each module's content editor.",
      exportShopify: "inline_richtext + scoped custom_css, or custom-liquid when Shopify would strip span colors.",
      verifyParity:
        "Gate CRITICAL heading class: missing/extra spans, span color, size drift > max(3px, 15%), weight drift ≥ 200, alignment — firm assignments only.",
    },
    notes: "Cross-cutting plugin: claims heading records inside regions other plugins own; the reconciler's nesting rule (parent–child) governs overlap.",
  },
  {
    type: "gallery",
    priority: ClaimPriority.gallery,
    implementation:
      "server/src/actions.ts media extraction (analyzer classifies gallery vs page images) + Media Slider library block (schema-driven inspector)",
    contractMapping: {
      detect: "Product JSON image order defines the gallery; analyzer separates gallery media from page media.",
      extract: "Ordered image list (mirrored), poster/video classification via decoded blob tokens.",
      renderPreview:
        "Shared Media Slider component: sliding track with drag/swipe + snap; rendering governed by schema settings (icons, desktop/mobile pagination, aspect ratio, radius, padding) with dots/no-arrows as defaults.",
      inspectorSchema: "Single schema source (libraryValuesFor/galleryValues) feeding Inspector + canvas + HTML export + .zip.",
      exportShopify: "Media Slider block settings exported under the exact schema ids (icons_style, slideshow_controls_style, media_radius, …).",
      verifyParity: "Gate render-level criticals for missing gallery images; canvas gate chip counts naturalWidth > 0 images.",
    },
    notes: "Buy-box pair with product_details; claims only the media column, never the info column.",
  },
  {
    type: "product_details",
    priority: ClaimPriority.product_details,
    implementation:
      "server/src/actions.ts buy-box extraction (title/price/variants/benefits) + Product Details library block",
    contractMapping: {
      detect: "Cart-add form / product-form evidence + h1 + price in the buy-box anchor (buildSourceInventory).",
      extract: "Title, price/compare-at, color/size variants, buy-box benefit lines (strictly split from description bullets).",
      renderPreview: "Product Details block in the buy-box column (title, price, pickers, bundle slot, size chart slot, ATC).",
      inspectorSchema: "Schema-driven fields (title alignment, details gap, …) from the shared library resolver.",
      exportShopify: "OS 2.0 product-information section with {% form 'product' %} buy buttons.",
      verifyParity: "Gate buy-box completeness: name/price present, no description-bullet leak into benefit lines.",
    },
    notes: "Owns the buy-box info column EXCEPT regions already claimed by bundle / size_chart / countdown inside it (specific-before-broad priority).",
  },
  {
    type: "generic_static_block",
    priority: ClaimPriority.generic_static_block,
    implementation:
      "Wave 0 core: server/src/coverage.ts reconcileRegions (Tier 2 assignment) — no editor surface yet",
    contractMapping: {
      detect: "Not a detector: receives every significant region no earlier plugin claimed (Coverage Reconciler step 3).",
      extract: "The region's sanitized HTML snippet (script/style/on* stripped, source-domain links neutralized), media mirrored within caps.",
      renderPreview: "Static render of the sanitized snippet, CSS scoped under #generic-{{ block.id }}.",
      inspectorSchema: "Basic controls (visibility, spacing) + gate_status flag_unrecognized_component.",
      exportShopify: "Custom-liquid block carrying the scoped sanitized snippet.",
      verifyParity: "Page Coverage Gate: unaccounted regions must be 0; every Tier 2 region also emits an UnknownComponentCandidate for the library growth loop.",
    },
    notes: "ALWAYS LAST (priority 1000). The universal safety net — guarantees no silent drop while the library grows.",
  },
];

/** Descriptors sorted in deterministic claim order. */
export function registryInClaimOrder(): RegistryAdapterDescriptor[] {
  return [...REGISTRY].sort((a, b) => a.priority - b.priority);
}
