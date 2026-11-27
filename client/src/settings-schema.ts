// Settings schema — the Shopify {% schema %} model applied to this
// editor (see the "shopify-editor-ui" skill / the editor UI study).
//
// In Shopify, a section's settings panel is GENERATED from the
// {% schema %} block at the end of its .liquid file:
//   - an entry of type "header" becomes a GROUP title in the panel;
//   - the setting's type decides the control (select → segmented or
//     dropdown, checkbox → toggle, range → slider + px box, color →
//     colour picker, image_picker/video → dashed media picker,
//     url → link field, text/textarea → text fields);
//   - a setting carrying "visible_if" renders only when the setting
//     it names holds the required value (a conditional row);
//   - the section's "preset" is its block layout + default values,
//     applied when the section is added new.
//
// This file is that single source of truth for Clone Studio Pro:
// every section/block node declares its settings ONCE here. The
// right panel renders its universal groups (Title / Layout /
// Padding / Code) FROM this schema through generic controls bound
// to the node's ModuleStyle, and the Edit-code page shows the very
// same schema next to the node's generated code — panel and code
// can never drift apart, exactly like Shopify.

export type SettingType =
  | "text"
  | "textarea"
  | "segmented"
  | "toggle"
  | "select"
  | "range"
  | "color"
  | "media"
  | "list"
  | "custom";

export interface SchemaSetting {
  id: string;
  label: string;
  type: SettingType;
  /** segmented / select choices (value → label). */
  options?: { value: string; label: string }[];
  /** range bounds + unit. */
  min?: number;
  max?: number;
  unit?: string;
  /** Conditional row: shown only when the named setting equals
   *  `equals` (Shopify's "visible_if"). */
  visibleIf?: { id: string; equals: string | number | boolean };
  /** Where the value lives: a ModuleStyle key ("style:padTop") or a
   *  CloneForm field ("form:productName"). */
  bind: string;
}

export interface SchemaGroup {
  /** The schema "header" entry — the panel group title. */
  header: string;
  settings: SchemaSetting[];
}

export interface NodeSchema {
  nodeId: string;
  groups: SchemaGroup[];
}

/** A section's preset: the block layout + default values applied
 *  when the section is added new (Shopify's "presets"). */
export interface ModulePreset {
  moduleId: string;
  /** The construct this section renders, in one line. */
  summary: string;
  /** Default child blocks, in order. */
  blocks: string[];
  /** Default values note (what a fresh section starts with). */
  defaults: string;
}

const ALIGN_OPTIONS = [
  { value: "left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
];

/** The universal groups every module section carries, in panel
 *  order. All of them bind to the node's ModuleStyle, so the
 *  generic panel renderer needs no per-module code. */
export function universalGroups(): SchemaGroup[] {
  return [
    {
      header: "Title",
      settings: [
        { id: "titlePxDesktop", label: "Text size (desktop)", type: "range", min: 16, max: 64, unit: "px", bind: "style:titlePxDesktop" },
        { id: "titlePxMobile", label: "Text size (mobile)", type: "range", min: 14, max: 48, unit: "px", bind: "style:titlePxMobile" },
        { id: "titleColor", label: "Title colour", type: "color", bind: "style:titleColor" },
        { id: "highlightColor", label: "Highlight colour", type: "color", bind: "style:highlightColor" },
        { id: "align", label: "Alignment", type: "segmented", options: ALIGN_OPTIONS, bind: "style:align" },
      ],
    },
    {
      header: "Layout",
      settings: [
        {
          id: "mediaSide",
          label: "Media position",
          type: "segmented",
          options: [
            { value: "left", label: "Left" },
            { value: "right", label: "Right" },
            { value: "stack", label: "Stack" },
          ],
          bind: "style:mediaSide",
        },
        { id: "bg", label: "Background", type: "color", bind: "style:bg" },
      ],
    },
    {
      header: "Padding",
      settings: [
        { id: "padTop", label: "Padding top", type: "range", min: 0, max: 96, unit: "px", bind: "style:padTop" },
        { id: "padBottom", label: "Padding bottom", type: "range", min: 0, max: 96, unit: "px", bind: "style:padBottom" },
      ],
    },
    {
      header: "Code",
      settings: [
        { id: "custom_css", label: "Custom CSS / Edit code", type: "custom", bind: "code" },
      ],
    },
  ];
}

/** Node-specific groups (the node's own content settings, edited by
 *  its dedicated panel fields). Keyed by node id — module ids and
 *  details-block ids ("details:sizes") alike. */
const NODE_GROUPS: Record<string, SchemaGroup[]> = {
  product_details: [
    {
      header: "Content",
      settings: [
        { id: "productName", label: "Product name", type: "text", bind: "form:productName" },
        { id: "tagline", label: "Subtitle (tagline)", type: "text", bind: "form:tagline" },
        { id: "ratingText", label: "Rating line", type: "text", bind: "form:ratingText" },
        { id: "price", label: "Price", type: "text", bind: "form:price" },
        { id: "compareAtPrice", label: "Compare-at price", type: "text", bind: "form:compareAtPrice" },
      ],
    },
  ],
  "details:sizes": [
    {
      header: "Variant picker",
      settings: [
        { id: "sizeLabel", label: "Option label", type: "text", bind: "form:sizeLabel" },
        { id: "sizes", label: "Options (one per row)", type: "list", bind: "form:sizes" },
      ],
    },
  ],
  "details:colors": [
    {
      header: "Variant picker",
      settings: [
        { id: "colors", label: "Colour options", type: "list", bind: "form:colors" },
      ],
    },
  ],
  gallery: [
    {
      header: "Media",
      settings: [
        { id: "images", label: "Gallery media (slider order)", type: "list", bind: "form:images" },
      ],
    },
  ],
  intro: [
    {
      header: "Content",
      settings: [
        { id: "introHeading", label: "Heading", type: "text", bind: "form:introHeading" },
        { id: "introText", label: "Body text", type: "textarea", bind: "form:introText" },
      ],
    },
    {
      header: "Media",
      settings: [
        {
          id: "mediaType",
          label: "Media type",
          type: "segmented",
          options: [
            { value: "image", label: "Image" },
            { value: "video", label: "Video" },
          ],
          bind: "form:introMediaType",
        },
        { id: "introImage", label: "Media", type: "media", bind: "form:introImage", visibleIf: { id: "mediaType", equals: "image" } },
        { id: "introVideo", label: "Media", type: "media", bind: "form:introImage", visibleIf: { id: "mediaType", equals: "video" } },
      ],
    },
  ],
  ugc: [
    {
      header: "Video carousel",
      settings: [
        { id: "ugcHeading", label: "Heading", type: "text", bind: "form:ugcHeading" },
        { id: "ugcImages", label: "Video cards (poster + video)", type: "list", bind: "form:ugcImages" },
      ],
    },
  ],
  ebook: [
    {
      header: "Media",
      settings: [
        { id: "ebookCover", label: "Cover (5:8 frame, above the heading)", type: "media", bind: "form:ebookCover" },
      ],
    },
    {
      header: "Content",
      settings: [
        { id: "ebookTitle", label: "Card title", type: "text", bind: "form:ebookTitle" },
        { id: "ebookPoints", label: "Checklist lines", type: "list", bind: "form:ebookPoints" },
      ],
    },
  ],
  faq: [
    {
      header: "Content",
      settings: [
        { id: "faqs", label: "Questions & answers", type: "list", bind: "form:faqs" },
      ],
    },
  ],
  difference: [
    {
      header: "Media",
      settings: [
        { id: "beforeImage", label: "Before image (left)", type: "media", bind: "form:beforeImage" },
        { id: "afterImage", label: "After image (right)", type: "media", bind: "form:afterImage" },
      ],
    },
  ],
  expert: [
    {
      header: "Content",
      settings: [
        { id: "expertSubheading", label: "Subheading", type: "text", bind: "form:expertSubheading" },
        { id: "expertName", label: "Expert name", type: "text", bind: "form:expertName" },
        { id: "expertQuote", label: "Quote", type: "textarea", bind: "form:expertQuote" },
      ],
    },
    {
      header: "Media",
      settings: [
        { id: "expertImage", label: "Portrait (1:1 frame)", type: "media", bind: "form:expertImage" },
      ],
    },
  ],
  comparison: [
    {
      header: "Content",
      settings: [
        { id: "comparisonTitle", label: "Heading", type: "text", bind: "form:comparisonTitle" },
        { id: "compareRows", label: "Criteria rows", type: "list", bind: "form:compareRows" },
      ],
    },
  ],
  stats: [
    {
      header: "Content",
      settings: [
        { id: "statsHeading", label: "Heading", type: "text", bind: "form:statsHeading" },
        { id: "stats", label: "Stat rings (value + label)", type: "list", bind: "form:stats" },
      ],
    },
  ],
};

/** The full schema for one editor node: its own groups first, then
 *  the universal groups (modules) — blocks get their own groups plus
 *  the closing Code group, like a Shopify block's schema subset. */
export function schemaForNode(nodeId: string): NodeSchema {
  const base = nodeId.split(":heading")[0] ?? nodeId;
  const own = NODE_GROUPS[base] ?? NODE_GROUPS[nodeId] ?? [];
  const isBlock = base.includes(":");
  const universal = universalGroups();
  return {
    nodeId,
    groups: isBlock
      ? [...own, ...universal.filter((g) => g.header === "Code")]
      : [...own, ...universal],
  };
}

/** Every setting id a node's schema declares (used to validate
 *  visibleIf targets and panel coverage). */
export function schemaSettingIds(schema: NodeSchema): string[] {
  return schema.groups.flatMap((g) => g.settings.map((s) => s.id));
}

/** Presets: each module's default block layout + starting values,
 *  applied when the section is added new. */
export const MODULE_PRESETS: Record<string, ModulePreset> = {
  gallery: {
    moduleId: "gallery",
    summary: "Product media slider: one frame, swipe/drag with snap, round dots inside the frame.",
    blocks: ["Media slider"],
    defaults: "The product's own images in source order; first image selected.",
  },
  product_details: {
    moduleId: "product_details",
    summary: "Buy column: rating, title, price, benefits, variant pickers, bundle slot, buy buttons, trust row. (The product description's bullet block is NOT part of this column — it renders as a standalone section outside the buy box.)",
    blocks: ["Rating", "Title", "Price", "Benefits", "COLOR", "SHOE SIZE", "Bundle", "Buy Buttons", "Trust Row"],
    defaults: "Blocks in the source page's own order; bundle area is a display-only app slot.",
  },
  trust_marquee: {
    moduleId: "trust_marquee",
    summary: "Scrolling ticker strip; repeats at every position the source page repeats it.",
    blocks: ["Ticker items"],
    defaults: "Items verbatim from the source; extra strips anchor after/before the modules the source places them between.",
  },
  promo_banner: {
    moduleId: "promo_banner",
    summary: "Full-width banner image above the buy box.",
    blocks: ["Banner image"],
    defaults: "The source's own banner media, frame at the media's ratio.",
  },
  testimonials: {
    moduleId: "testimonials",
    summary: "Short-quote carousel, one card per view, drag + dots.",
    blocks: ["Quote cards"],
    defaults: "Quotes verbatim from the source page.",
  },
  upsell: {
    moduleId: "upsell",
    summary: "Cross-sell card inside the buy column: image left, text right, button.",
    blocks: ["Product card"],
    defaults: "The related product the source page shows.",
  },
  countdown: {
    moduleId: "countdown",
    summary: "Universal Countdown Cloning: a real cloned ticking timer (Tier 1 custom-liquid) driven by the extracted end behavior; app-mounted/JS-only timers land as a Tier 3 diagnostic stub, never silently dropped.",
    blocks: ["Urgency text", "Countdown timer"],
    defaults: "Heading verbatim; end behavior recovered from data attrs / bound scripts, or honestly flagged as estimated for the user to confirm.",
  },
  intro: {
    moduleId: "intro",
    summary: "Opening section: extracted heading + body text + media frame at the media's own ratio.",
    blocks: ["Heading", "Body text", "Media"],
    defaults: "Heading and text extracted from the source section.",
  },
  difference: {
    moduleId: "difference",
    summary: "Before/After comparison slider (drag the divider).",
    blocks: ["Heading", "Comparison slider"],
    defaults: "The source's real before/after pair; heading + slider only.",
  },
  features: {
    moduleId: "features",
    summary: "Icon + text feature tiles grid.",
    blocks: ["Feature tiles"],
    defaults: "Tiles verbatim from the source; icons are replaceable named slots.",
  },
  use_cases: {
    moduleId: "use_cases",
    summary: "Use-case carousel of portrait cards, drag + dots.",
    blocks: ["Heading", "Cards"],
    defaults: "Cards verbatim from the source.",
  },
  ugc: {
    moduleId: "ugc",
    summary: "Video carousel: one large portrait card, neighbours peeking, dark edge arrows, dots below, poster + orange play button, click plays in-card, no autoplay.",
    blocks: ["Heading", "Video cards"],
    defaults: "Cards from the source's videos + posters, in source order.",
  },
  reviews: {
    moduleId: "reviews",
    summary: "Profession-reviews carousel: photo, quote badge, stars, role, text, name.",
    blocks: ["Review cards"],
    defaults: "Reviews verbatim from the source.",
  },
  stats: {
    moduleId: "stats",
    summary: "Circular progress rings with verbatim labels + footnote.",
    blocks: ["Heading", "Stat rings"],
    defaults: "Values and labels verbatim from the source's results markup.",
  },
  sale_banner: {
    moduleId: "sale_banner",
    summary: "Sale/combo banner section.",
    blocks: ["Banner"],
    defaults: "Only present when the source page has a standalone sale banner.",
  },
  comparison: {
    moduleId: "comparison",
    summary: "Comparison card: accent criteria column, brand pill, check/cross marks.",
    blocks: ["Heading", "Comparison card"],
    defaults: "Criteria rows verbatim from the source.",
  },
  expert: {
    moduleId: "expert",
    summary: "Expert recommendation: narrow centred column, portrait + quote.",
    blocks: ["Heading", "Portrait", "Subheading", "Quote"],
    defaults: "Name, role and quote verbatim from the source.",
  },
  ebook: {
    moduleId: "ebook",
    summary: "Free eBook offer: the cover (5:8) centered above the heading, the card below.",
    blocks: ["Cover", "Heading", "eBook card"],
    defaults: "Checklist lines verbatim; cover frame capped at 240px above the heading.",
  },
  guarantee: {
    moduleId: "guarantee",
    summary: "Guarantee / shipping commitments row.",
    blocks: ["Commitment items"],
    defaults: "Items verbatim from the source, text items included.",
  },
  faq: {
    moduleId: "faq",
    summary: "FAQ accordion of question rows.",
    blocks: ["Question rows"],
    defaults: "Questions and answers verbatim from the source.",
  },
  cta: {
    moduleId: "cta",
    summary: "Final call-to-action: headline + buy button.",
    blocks: ["Heading", "Button"],
    defaults: "Headline verbatim from the source.",
  },
  sticky_bar: {
    moduleId: "sticky_bar",
    summary: "Sticky buy bar fixed at the bottom while scrolling.",
    blocks: ["Product mini-row", "Buy button"],
    defaults: "Mirrors the buy box's price and button text.",
  },
  footer: {
    moduleId: "footer",
    summary: "Footer with newsletter signup and link columns.",
    blocks: ["Newsletter", "Link columns"],
    defaults: "Columns verbatim from the source.",
  },
  generic_block: {
    moduleId: "generic_block",
    summary: "Wave 0 safety net: a significant source region no library plugin claimed, preserved as a sanitized scoped capture (Tier 2) instead of being silently dropped.",
    blocks: ["Generic capture"],
    defaults: "Sanitized source HTML verbatim (scripts/handlers stripped, CSS scoped); flagged unrecognized until promoted to a native component.",
  },
};

export function presetForModule(moduleId: string): ModulePreset | null {
  return MODULE_PRESETS[moduleId] ?? null;
}
