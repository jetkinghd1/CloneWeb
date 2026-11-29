// Base Section Library — the FIXED section/block definitions the
// visual editor binds to (Việc 2, user-approved architecture:
// "Base Section Library + Schema-Driven Inspector").
//
// The root cause of the old inspector's mess was that the app
// hand-built a form per module and regenerated ad-hoc schemas per
// clone. Shopify does the opposite: ONE fixed library of sections
// and blocks, each carrying a clean standardized {% schema %};
// a clone only fills template DATA into those definitions, and the
// editor's Right Inspector is GENERATED from the active node's
// schema. This file is that library for the buy-box constructs,
// transcribed verbatim from the user's own theme export
// (InsoleAir Landing v3, ~/workspace/theme-export-v3-2026-11-27):
//
//   sections/product-information.liquid   → PRODUCT_INFORMATION
//   blocks/_product-details.liquid        → PRODUCT_DETAILS
//   blocks/_product-media-gallery.liquid  → PRODUCT_MEDIA_GALLERY
//
// Labels in those files are locale keys ("t:settings.width"); they
// are resolved here through SCHEMA_LOCALE, transcribed from the
// same export's locales/en.default.schema.json — exactly how the
// real editor resolves them before painting the panel. Conditional
// settings keep their raw "visible_if" Liquid string AND its parsed
// form; the inspector evaluates the parsed form live, so a setting
// appears/disappears as its controlling setting changes (the real
// Product Details schema carries 11 visible_if conditions, the
// media gallery 12, product-information 1 — pinned by tests).

export type ShopifySettingType =
  | "header"
  | "paragraph"
  | "text_alignment"
  | "text"
  | "textarea"
  | "richtext"
  | "checkbox"
  | "select"
  | "radio"
  | "range"
  | "color"
  | "color_background"
  | "image_picker"
  | "video"
  | "video_url"
  | "url"
  | "link_list"
  | "page"
  | "product"
  | "collection"
  | "blog"
  | "article"
  | "font_picker"
  | "number";

/** The control the inspector renders for a setting type — the one
 *  mapping every schema-driven row goes through (Shopify's model:
 *  header → group divider + title, checkbox → pill toggle,
 *  radio → segmented, range → thin slider + numeric box, …). */
export type ControlKind =
  | "group"
  | "note"
  | "text-input"
  | "multiline"
  | "toggle"
  | "dropdown"
  | "segmented"
  | "slider"
  | "color"
  | "gradient"
  | "media"
  | "object-field"
  | "number-input";

const CONTROL_BY_TYPE: Record<ShopifySettingType, ControlKind> = {
  header: "group",
  paragraph: "note",
  text_alignment: "segmented",
  text: "text-input",
  textarea: "multiline",
  richtext: "multiline",
  checkbox: "toggle",
  select: "dropdown",
  radio: "segmented",
  range: "slider",
  color: "color",
  color_background: "gradient",
  image_picker: "media",
  video: "media",
  video_url: "media",
  url: "object-field",
  link_list: "object-field",
  page: "object-field",
  product: "object-field",
  collection: "object-field",
  blog: "object-field",
  article: "object-field",
  font_picker: "object-field",
  number: "number-input",
};

export function controlForSettingType(type: ShopifySettingType): ControlKind {
  return CONTROL_BY_TYPE[type];
}

export const ALL_SETTING_TYPES = Object.keys(
  CONTROL_BY_TYPE,
) as ShopifySettingType[];

// ---------------------------------------------------------------------
// visible_if: the parsed condition model + evaluator.
// ---------------------------------------------------------------------

export type VisibleIfExpr =
  | {
      kind: "cmp";
      setting: string;
      op: "==" | "!=";
      value: string | number | boolean;
    }
  | { kind: "truthy"; setting: string }
  | { kind: "and" | "or"; parts: VisibleIfExpr[] };

function parseLiteral(raw: string): string | number | boolean {
  const t = raw.trim();
  if (
    (t.startsWith("'") && t.endsWith("'")) ||
    (t.startsWith('"') && t.endsWith('"'))
  ) {
    return t.slice(1, -1);
  }
  if (t === "true") return true;
  if (t === "false") return false;
  const n = Number(t);
  return Number.isNaN(n) ? t : n;
}

function parseAtom(raw: string): VisibleIfExpr {
  const m =
    /^(?:block|section)\.settings\.([a-zA-Z0-9_-]+)\s*(==|!=)\s*(.+)$/.exec(
      raw.trim(),
    );
  if (m) {
    return {
      kind: "cmp",
      setting: m[1] as string,
      op: m[2] as "==" | "!=",
      value: parseLiteral(m[3] as string),
    };
  }
  const bare = /^(?:block|section)\.settings\.([a-zA-Z0-9_-]+)$/.exec(
    raw.trim(),
  );
  if (bare) return { kind: "truthy", setting: bare[1] as string };
  throw new Error(`Unsupported visible_if atom: ${raw}`);
}

/** Split a condition body on top-level " and " / " or " (quote-aware;
 *  the ground-truth schemas never parenthesize). */
function splitTopLevel(
  body: string,
  word: "and" | "or",
): string[] {
  const parts: string[] = [];
  const needle = ` ${word} `;
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i] as string;
    if (quote) {
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && body.startsWith(needle, i)) {
      parts.push(body.slice(start, i));
      start = i + needle.length;
      i = start - 1;
    }
  }
  parts.push(body.slice(start));
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

/** Parse a Shopify visible_if string ("{{ block.settings.width ==
 *  'custom' }}") into the condition model. `or` binds loosest,
 *  then `and`, then a single comparison / bare-truthy reference —
 *  matching Liquid's own evaluation of these schema strings. */
export function parseVisibleIf(raw: string): VisibleIfExpr {
  const body = raw.replace(/^\{\{/, "").replace(/\}\}$/, "").trim();
  const ors = splitTopLevel(body, "or");
  if (ors.length > 1) return { kind: "or", parts: ors.map(parseVisibleIfBody) };
  return parseVisibleIfBody(body);
}

function parseVisibleIfBody(body: string): VisibleIfExpr {
  const ands = splitTopLevel(body, "and");
  if (ands.length > 1) {
    return { kind: "and", parts: ands.map((a) => parseAtom(a)) };
  }
  return parseAtom(body);
}

export type SchemaValues = Record<string, string | number | boolean>;

export function evalVisibleIf(
  expr: VisibleIfExpr,
  values: SchemaValues,
): boolean {
  switch (expr.kind) {
    case "truthy":
      return Boolean(values[expr.setting]);
    case "cmp": {
      const cur = values[expr.setting];
      const eq =
        cur !== undefined && String(cur) === String(expr.value) &&
        (typeof cur !== "boolean" || cur === expr.value);
      return expr.op === "==" ? eq : !eq;
    }
    case "and":
      return expr.parts.every((p) => evalVisibleIf(p, values));
    case "or":
      return expr.parts.some((p) => evalVisibleIf(p, values));
  }
}

// ---------------------------------------------------------------------
// Locale resolution (locales/en.default.schema.json of the v3 export,
// transcribed for exactly the keys the library's schemas reference).
// ---------------------------------------------------------------------

export const SCHEMA_LOCALE: Record<string, Record<string, string>> = {
  names: {
    details: "Details",
    product_media: "Product media",
    product_information: "Product information",
    product_title: "Product title",
    text: "Text",
    product_price: "Price",
  },
  content: {
    size: "Size",
    layout: "Layout",
    typography: "Typography",
    appearance: "Appearance",
    borders: "Borders",
    padding: "Padding",
    grid: "Grid",
    carousel: "Carousel",
    thumbnails: "Thumbnails",
    media: "Media",
    resource_reference_product_title: "Displays title from parent product",
    resource_reference_product_price: "Displays price from parent product",
    edit_price_in_theme_settings: "Edit price formatting in theme settings",
  },
  settings: {
    text: "Text",
    max_width: "Max width",
    alignment: "Alignment",
    preset: "Preset",
    font: "Font",
    size: "Size",
    line_height: "Line height",
    letter_spacing: "Letter spacing",
    case: "Case",
    wrap: "Wrap",
    text_color: "Text color",
    background: "Background",
    show_sale_price_first: "Show sale price first",
    shop_pay_payment_options: "Show Shop Pay payment options",
    show_tax_info: "Tax information",
    width: "Width",
    custom_width: "Custom width",
    width_mobile: "Mobile width",
    height: "Height",
    position: "Position",
    gap: "Gap",
    make_details_sticky_desktop: "Sticky on desktop",
    background_media: "Background media",
    background_color: "Background color",
    video: "Video",
    video_position: "Video position",
    image: "Image",
    image_position: "Image position",
    style: "Style",
    thickness: "Thickness",
    opacity: "Opacity",
    color: "Color",
    border_radius: "Corner radius",
    top: "Top",
    bottom: "Bottom",
    left: "Left",
    right: "Right",
    type: "Type",
    columns: "Columns",
    full_width_first_image: "Full width first image",
    icons: "Icons",
    desktop_pagination: "Desktop pagination",
    mobile_pagination: "Mobile pagination",
    desktop_position: "Desktop position",
    width_desktop: "Desktop width",
    corner_radius: "Corner radius",
    aspect_ratio: "Aspect ratio",
    limit_media_to_screen_height: "Constrain to screen height",
    sticky_gallery: "Sticky gallery (desktop)",
    enable_zoom_lightbox: "Enable zoom / lightbox (clone)",
    enable_sticky_atc: "Enable sticky add-to-cart bar",
    media_fit: "Media fit",
    extend_media_to_screen_edge: "Extend media to screen edge",
    enable_zoom: "Enable zoom",
    enable_video_looping: "Video looping",
    hide_unselected_variant_media: "Hide unselected variant media",
    media_position: "Media position",
    equal_columns: "Equal columns",
    limit_product_details_width: "Limit product details width",
    enable_sticky_add_to_cart: "Sticky add to cart bar",
  },
  options: {
    fit_content: "Fit",
    fill: "Fill",
    custom: "Custom",
    narrow: "Narrow",
    normal: "Normal",
    default: "Default",
    paragraph: "Paragraph",
    h1: "Heading 1",
    h2: "Heading 2",
    h3: "Heading 3",
    h4: "Heading 4",
    h5: "Heading 5",
    h6: "Heading 6",
    body: "Body",
    subheading: "Subheading",
    heading: "Heading",
    accent: "Accent",
    tight: "Tight",
    loose: "Loose",
    uppercase: "Uppercase",
    pretty: "Pretty",
    balance: "Balance",
    top: "Top",
    center: "Center",
    bottom: "Bottom",
    none: "None",
    image: "Image",
    video: "Video",
    cover: "Cover",
    contain: "Contain",
    fit: "Fit",
    solid: "Solid",
    page: "Page",
    full: "Full",
    direction_start: "Left",
    direction_end: "Right",
    grid: "Grid",
    carousel: "Carousel",
    arrows: "Arrows",
    chevrons: "Chevrons",
    large_arrows: "Large arrows",
    large_chevrons: "Large chevrons",
    dots: "Dots",
    counter: "Counter",
    thumbnails: "Thumbnails",
    hint: "Hint",
    one_number: "1",
    two_number: "2",
    auto: "Auto",
    portrait: "Portrait",
    square: "Square",
    landscape: "Landscape",
  },
  info: {
    carousel_layout_on_mobile: "Carousel is always used on mobile",
    edit_presets_in_theme_settings: "Edit presets in theme settings",
  },
};

/** Resolve a "t:settings.width"-style key through SCHEMA_LOCALE;
 *  non-key strings pass through unchanged. */
export function resolveSchemaLabel(key: string): string {
  if (!key.startsWith("t:")) return key;
  const path = key.slice(2).split(".");
  let cur: unknown = SCHEMA_LOCALE;
  for (const seg of path) {
    if (cur && typeof cur === "object") {
      cur = (cur as Record<string, unknown>)[seg];
    } else {
      return key;
    }
  }
  return typeof cur === "string" ? cur : key;
}

// ---------------------------------------------------------------------
// The library schemas (raw, as written in the theme's .liquid files),
// resolved into LibrarySchema form.
// ---------------------------------------------------------------------

interface RawSetting {
  type: ShopifySettingType;
  id?: string;
  label?: string;
  content?: string;
  info?: string;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  default?: string | number | boolean;
  visible_if?: string;
  /** App-owned (global inspector cleanup, 2026-11-27): the clone's
   *  renderers have no construct that can consume this setting, so
   *  the Right Inspector must NOT render it as a live control — a
   *  rendered-but-dead control is exactly the defect this round
   *  removes. The setting stays in the schema (and in the Shopify
   *  export's {% schema %}, where the real theme owns it); the
   *  inspector hides it and APP_OWNED_SETTINGS lists it openly. */
  app_owned?: string;
}

export interface LibrarySetting {
  type: ShopifySettingType;
  id: string | null;
  /** Locale-resolved label (null for headers). */
  label: string | null;
  /** Locale-resolved header text (headers only). */
  content: string | null;
  /** Locale-resolved helper text, rendered under the control. */
  info: string | null;
  options: { value: string; label: string }[];
  min: number | null;
  max: number | null;
  step: number | null;
  unit: string | null;
  default: string | number | boolean | null;
  visibleIf: VisibleIfExpr | null;
  /** The exact visible_if string from the source schema. */
  visibleIfRaw: string | null;
  disabled: boolean;
  /** Why this setting is app-owned (hidden from the inspector —
   *  see RawSetting.app_owned); null for live-wired settings. */
  appOwned: string | null;
}

export interface LibrarySchema {
  /** Library node id — also the editor node the schema binds to. */
  id: string;
  /** Locale-resolved schema name ("Details", "Product media", …). */
  name: string;
  kind: "section" | "block";
  /** Ground-truth file inside the v3 theme export. */
  sourceFile: string;
  settings: LibrarySetting[];
}

function resolveSetting(raw: RawSetting): LibrarySetting {
  return {
    type: raw.type,
    id: raw.id ?? null,
    label: raw.label ? resolveSchemaLabel(raw.label) : null,
    content: raw.content ? resolveSchemaLabel(raw.content) : null,
    info: raw.info ? resolveSchemaLabel(raw.info) : null,
    options: (raw.options ?? []).map((o) => ({
      value: o.value,
      label: resolveSchemaLabel(o.label),
    })),
    min: raw.min ?? null,
    max: raw.max ?? null,
    step: raw.step ?? null,
    unit: raw.unit ?? null,
    default: raw.default ?? null,
    visibleIf: raw.visible_if ? parseVisibleIf(raw.visible_if) : null,
    visibleIfRaw: raw.visible_if ?? null,
    disabled: false,
    appOwned: raw.app_owned ?? null,
  };
}

function defineSchema(
  id: string,
  nameKey: string,
  kind: "section" | "block",
  sourceFile: string,
  raw: RawSetting[],
): LibrarySchema {
  return {
    id,
    name: resolveSchemaLabel(nameKey),
    kind,
    sourceFile,
    settings: raw.map(resolveSetting),
  };
}

const WIDTH_OPTIONS = [
  { value: "fit-content", label: "t:options.fit_content" },
  { value: "fill", label: "t:options.fill" },
  { value: "custom", label: "t:options.custom" },
];

const PADDING_RANGES: RawSetting[] = [
  { type: "range", id: "padding-block-start", label: "t:settings.top", min: 0, max: 100, step: 1, unit: "px", default: 0 },
  { type: "range", id: "padding-block-end", label: "t:settings.bottom", min: 0, max: 100, step: 1, unit: "px", default: 0 },
  { type: "range", id: "padding-inline-start", label: "t:settings.left", min: 0, max: 100, step: 1, unit: "px", default: 0 },
  { type: "range", id: "padding-inline-end", label: "t:settings.right", min: 0, max: 100, step: 1, unit: "px", default: 0 },
];

/** blocks/_product-details.liquid — name "Details". 11 visible_if. */
export const PRODUCT_DETAILS_SCHEMA = defineSchema(
  "product_details",
  "t:names.details",
  "block",
  "blocks/_product-details.liquid",
  [
    { type: "header", content: "t:content.size" },
    { type: "select", id: "width", label: "t:settings.width", options: WIDTH_OPTIONS, default: "fill" },
    { type: "range", id: "custom_width", label: "t:settings.custom_width", min: 0, max: 100, step: 1, unit: "%", default: 100, visible_if: "{{ block.settings.width == 'custom' }}" },
    { type: "select", id: "width_mobile", label: "t:settings.width_mobile", options: WIDTH_OPTIONS, default: "fill" },
    { type: "range", id: "custom_width_mobile", label: "t:settings.custom_width", min: 0, max: 100, step: 1, unit: "%", default: 100, visible_if: "{{ block.settings.width_mobile == 'custom' }}" },
    {
      type: "select", id: "height", label: "t:settings.height", default: "fit",
      options: [
        { value: "fit", label: "t:options.fit_content" },
        { value: "fill", label: "t:options.fill" },
      ],
    },
    { type: "header", content: "t:content.layout" },
    {
      type: "select", id: "details_position", label: "t:settings.position", default: "flex-start",
      options: [
        { value: "flex-start", label: "t:options.top" },
        { value: "center", label: "t:options.center" },
        { value: "flex-end", label: "t:options.bottom" },
      ],
      visible_if: '{{ block.settings.height == "fill" }}',
    },
    { type: "range", id: "gap", label: "t:settings.gap", min: 0, max: 100, step: 1, unit: "px", default: 12 },
    { type: "checkbox", id: "sticky_details_desktop", label: "t:settings.make_details_sticky_desktop", default: false },
    { type: "header", content: "t:content.appearance" },
    {
      type: "select", id: "background_media", label: "t:settings.background_media", default: "none",
      app_owned: "The clone's Details column renders a background colour only; background image/video media is a theme construct the clone does not model.",
      options: [
        { value: "none", label: "t:options.none" },
        { value: "image", label: "t:options.image" },
        { value: "video", label: "t:options.video" },
      ],
    },
    { type: "color", id: "background_color", label: "t:settings.background_color", visible_if: "{{ block.settings.background_media == 'none' }}" },
    { type: "video", id: "video", label: "t:settings.video", visible_if: "{{ block.settings.background_media == 'video' }}", app_owned: "Background video of the Details column — not modelled by the clone (see background_media)." },
    {
      type: "select", id: "video_position", label: "t:settings.video_position", default: "cover",
      options: [
        { value: "cover", label: "t:options.cover" },
        { value: "contain", label: "t:options.contain" },
      ],
      visible_if: "{{ block.settings.background_media == 'video' }}",
      app_owned: "Background video position — not modelled by the clone (see background_media).",
    },
    { type: "image_picker", id: "background_image", label: "t:settings.image", visible_if: "{{ block.settings.background_media == 'image' }}", app_owned: "Background image of the Details column — not modelled by the clone (see background_media)." },
    {
      type: "select", id: "background_image_position", label: "t:settings.image_position", default: "cover",
      options: [
        { value: "cover", label: "t:options.cover" },
        { value: "fit", label: "t:options.fit" },
      ],
      visible_if: "{{ block.settings.background_media == 'image' }}",
      app_owned: "Background image position — not modelled by the clone (see background_media).",
    },
    { type: "header", content: "t:content.borders" },
    {
      type: "select", id: "border", label: "t:settings.style", default: "none",
      options: [
        { value: "none", label: "t:options.none" },
        { value: "solid", label: "t:options.solid" },
      ],
    },
    { type: "range", id: "border_width", label: "t:settings.thickness", min: 0, max: 100, step: 1, unit: "px", default: 1, visible_if: "{{ block.settings.border != 'none' }}" },
    { type: "range", id: "border_opacity", label: "t:settings.opacity", min: 0, max: 100, step: 1, unit: "%", default: 100, visible_if: "{{ block.settings.border != 'none' }}" },
    { type: "color", id: "border_color", label: "t:settings.color", visible_if: "{{ block.settings.border != 'none' }}" },
    { type: "range", id: "border_radius", label: "t:settings.border_radius", min: 0, max: 100, step: 1, unit: "px", default: 0 },
    { type: "header", content: "t:content.padding" },
    ...PADDING_RANGES,
  ],
);

/** blocks/_product-media-gallery.liquid — name "Product media".
 *  12 visible_if (two of them on header entries). */
export const PRODUCT_MEDIA_GALLERY_SCHEMA = defineSchema(
  "gallery",
  "t:names.product_media",
  "block",
  "blocks/_product-media-gallery.liquid",
  [
    {
      type: "select", id: "media_presentation", label: "t:settings.type", default: "grid",
      info: "t:info.carousel_layout_on_mobile",
      options: [
        { value: "grid", label: "t:options.grid" },
        { value: "carousel", label: "t:options.carousel" },
      ],
    },
    { type: "header", content: "t:content.grid", visible_if: "{{ block.settings.media_presentation == 'grid' }}" },
    {
      type: "select", id: "media_columns", label: "t:settings.columns", default: "one",
      options: [
        { value: "one", label: "t:options.one_number" },
        { value: "two", label: "t:options.two_number" },
      ],
      visible_if: "{{ block.settings.media_presentation == 'grid' }}",
    },
    { type: "range", id: "image_gap", label: "t:settings.gap", min: 0, max: 100, step: 1, unit: "px", default: 0, visible_if: "{{ block.settings.media_presentation == 'grid' }}" },
    { type: "checkbox", id: "large_first_image", label: "t:settings.full_width_first_image", default: false, visible_if: "{{ block.settings.media_presentation == 'grid' and block.settings.media_columns == 'two' }}" },
    { type: "header", content: "t:content.carousel" },
    {
      type: "select", id: "icons_style", label: "t:settings.icons", default: "arrow",
      options: [
        { value: "none", label: "t:options.none" },
        { value: "arrow", label: "t:options.arrows" },
        { value: "chevron", label: "t:options.chevrons" },
        { value: "arrows_large", label: "t:options.large_arrows" },
        { value: "chevron_large", label: "t:options.large_chevrons" },
      ],
      visible_if: "{{ block.settings.media_presentation == 'carousel' }}",
    },
    {
      type: "select", id: "slideshow_controls_style", label: "t:settings.desktop_pagination",
      options: [
        { value: "dots", label: "t:options.dots" },
        { value: "counter", label: "t:options.counter" },
        { value: "thumbnails", label: "t:options.thumbnails" },
      ],
      visible_if: "{{ block.settings.media_presentation == 'carousel' }}",
    },
    {
      type: "select", id: "slideshow_mobile_controls_style", label: "t:settings.mobile_pagination",
      options: [
        { value: "dots", label: "t:options.dots" },
        { value: "counter", label: "t:options.counter" },
        { value: "hint", label: "t:options.hint" },
        { value: "thumbnails", label: "t:options.thumbnails" },
      ],
    },
    { type: "header", content: "t:content.thumbnails", visible_if: "{{ block.settings.slideshow_controls_style == 'thumbnails' or block.settings.slideshow_mobile_controls_style == 'thumbnails' }}" },
    {
      type: "select", id: "thumbnail_position", label: "t:settings.desktop_position", default: "bottom",
      options: [
        { value: "left", label: "t:options.direction_start" },
        { value: "bottom", label: "t:options.bottom" },
        { value: "right", label: "t:options.direction_end" },
      ],
      visible_if: "{{ block.settings.slideshow_controls_style == 'thumbnails' }}",
    },
    { type: "range", id: "thumbnail_width", label: "t:settings.width_desktop", min: 44, max: 72, step: 1, unit: "px", default: 64, visible_if: "{{ block.settings.slideshow_controls_style == 'thumbnails' }}" },
    { type: "range", id: "thumbnail_radius", label: "t:settings.corner_radius", min: 0, max: 50, step: 1, unit: "px", default: 0, visible_if: "{{ block.settings.slideshow_controls_style == 'thumbnails' or block.settings.slideshow_mobile_controls_style == 'thumbnails' }}" },
    { type: "header", content: "t:content.media" },
    {
      type: "select", id: "aspect_ratio", label: "t:settings.aspect_ratio", default: "adapt",
      options: [
        { value: "adapt", label: "t:options.auto" },
        { value: "1/1.25", label: "t:options.portrait" },
        { value: "1", label: "t:options.square" },
        { value: "2/1", label: "t:options.landscape" },
      ],
    },
    { type: "checkbox", id: "constrain_to_viewport", label: "t:settings.limit_media_to_screen_height", default: false },
    { type: "checkbox", id: "sticky_gallery", label: "t:settings.sticky_gallery", default: true },
    { type: "checkbox", id: "enable_zoom", label: "t:settings.enable_zoom_lightbox", default: false },
    {
      type: "select", id: "media_fit", label: "t:settings.media_fit", default: "cover",
      options: [
        { value: "cover", label: "t:options.cover" },
        { value: "contain", label: "t:options.contain" },
      ],
      visible_if: "{{ block.settings.aspect_ratio == 'adapt' and block.settings.constrain_to_viewport == true }}",
    },
    { type: "range", id: "media_radius", label: "t:settings.border_radius", min: 0, max: 32, step: 1, unit: "px", default: 4 },
    { type: "checkbox", id: "extend_media", label: "t:settings.extend_media_to_screen_edge", default: true, visible_if: "{{ section.settings.content_width == 'content-center-aligned' }}", app_owned: "Screen-edge bleed is a theme layout construct; the clone's buy box keeps its measured column width." },
    { type: "checkbox", id: "zoom", label: "t:settings.enable_zoom", default: true, app_owned: "The clone's gallery has no zoom/lightbox construct; zoom is owned by the real theme on Shopify." },
    { type: "checkbox", id: "video_loop", label: "t:settings.enable_video_looping", default: false, app_owned: "The buy-box gallery carries product images only — no video media exists for this toggle to affect." },
    { type: "checkbox", id: "hide_variants", label: "t:settings.hide_unselected_variant_media", default: false, app_owned: "Variant-media filtering is not modelled; colour swatches jump the gallery to the colour's photo instead." },
    { type: "header", content: "t:content.padding" },
    ...PADDING_RANGES,
  ],
);

/** sections/product-information.liquid — name "Product information".
 *  1 visible_if. */
export const PRODUCT_INFORMATION_SCHEMA = defineSchema(
  "product_information",
  "t:names.product_information",
  "section",
  "sections/product-information.liquid",
  [
    { type: "header", content: "t:content.layout" },
    {
      type: "select", id: "content_width", label: "t:settings.width", default: "content-center-aligned",
      options: [
        { value: "content-center-aligned", label: "t:options.page" },
        { value: "content-full-width", label: "t:options.full" },
      ],
    },
    {
      type: "select", id: "desktop_media_position", label: "t:settings.media_position", default: "left",
      options: [
        { value: "left", label: "t:options.direction_start" },
        { value: "right", label: "t:options.direction_end" },
      ],
    },
    { type: "checkbox", id: "equal_columns", label: "t:settings.equal_columns", default: false },
    { type: "checkbox", id: "limit_details_width", label: "t:settings.limit_product_details_width", default: false, visible_if: "{{ section.settings.equal_columns }}" },
    { type: "range", id: "gap", label: "t:settings.gap", min: 0, max: 48, step: 4, unit: "px", default: 16 },
    { type: "checkbox", id: "enable_sticky_add_to_cart", label: "t:settings.enable_sticky_add_to_cart", default: true, app_owned: "The clone's sticky buy bar is its own module (Sticky Bar in the module list), toggled there — not by this section setting." },
    { type: "color", id: "background_color", label: "t:settings.background_color" },
    { type: "header", content: "t:content.padding" },
    { type: "range", id: "padding-block-start", label: "t:settings.top", min: 0, max: 100, step: 1, unit: "px", default: 0 },
    { type: "range", id: "padding-block-end", label: "t:settings.bottom", min: 0, max: 100, step: 1, unit: "px", default: 0 },
  ],
);

// ---------------------------------------------------------------------
// The shared TEXT-BLOCK frame (Workstream A, 2026-11-27).
//
// The user's core complaint: a cloned product Title got an ad-hoc
// 4-field form (name, short description, desktop/mobile font size,
// text colour) with NO Alignment, NO Width/Max width, NO Typography
// preset, NO Padding — while Shopify's Product title and Text blocks
// share ONE standard settings frame. That frame lives here now,
// transcribed from blocks/product-title.liquid and blocks/text.liquid
// of the v3 export (near-identical {% schema %} tails in both files):
// Layout (Width / Max width / Alignment) · Typography (Preset + the
// custom-only rows behind visible_if) · Appearance (Text color /
// Background) · Padding (4 ranges). blocks/price.liquid carries the
// same frame in its own arrangement (its toggles first, Width +
// Alignment inside Typography, no Max width / Background rows).
// Every text-like buy-box block — title, text, price — binds to one
// of these three schemas; the clone only fills VALUES into them.
// ---------------------------------------------------------------------

const TEXT_WIDTH_OPTIONS = [
  { value: "fit-content", label: "t:options.fit" },
  { value: "100%", label: "t:options.fill" },
];

const TEXT_MAX_WIDTH_OPTIONS = [
  { value: "narrow", label: "t:options.narrow" },
  { value: "normal", label: "t:options.normal" },
  { value: "none", label: "t:options.none" },
];

const ALIGNMENT_OPTIONS = [
  { value: "left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
];

const TYPE_PRESET_OPTIONS = [
  { value: "rte", label: "t:options.default" },
  { value: "paragraph", label: "t:options.paragraph" },
  { value: "h1", label: "t:options.h1" },
  { value: "h2", label: "t:options.h2" },
  { value: "h3", label: "t:options.h3" },
  { value: "h4", label: "t:options.h4" },
  { value: "h5", label: "t:options.h5" },
  { value: "h6", label: "t:options.h6" },
  { value: "custom", label: "t:options.custom" },
];

const CUSTOM_FONT_OPTIONS = [
  { value: "var(--font-body--family)", label: "t:options.body" },
  { value: "var(--font-subheading--family)", label: "t:options.subheading" },
  { value: "var(--font-heading--family)", label: "t:options.heading" },
  { value: "var(--font-accent--family)", label: "t:options.accent" },
];

const CUSTOM_FONT_SIZE_OPTIONS = [
  { value: "", label: "t:options.default" },
  { value: "0.625rem", label: "10px" },
  { value: "0.75rem", label: "12px" },
  { value: "0.875rem", label: "14px" },
  { value: "1rem", label: "16px" },
  { value: "1.125rem", label: "18px" },
  { value: "1.25rem", label: "20px" },
  { value: "1.5rem", label: "24px" },
  { value: "2rem", label: "32px" },
  { value: "2.5rem", label: "40px" },
  { value: "3rem", label: "48px" },
  { value: "3.5rem", label: "56px" },
  { value: "4.5rem", label: "72px" },
  { value: "5.5rem", label: "88px" },
  { value: "7.5rem", label: "120px" },
  { value: "9.5rem", label: "152px" },
  { value: "11.5rem", label: "184px" },
];

const TIGHT_NORMAL_LOOSE = [
  { value: "tight", label: "t:options.tight" },
  { value: "normal", label: "t:options.normal" },
  { value: "loose", label: "t:options.loose" },
];

const CUSTOM_ONLY = "{{ block.settings.type_preset == 'custom' }}";

/** The Typography rows every text block shares (preset + the
 *  custom-only rows the preset's visible_if reveals). */
const TYPO_SETTINGS: RawSetting[] = [
  { type: "select", id: "type_preset", label: "t:settings.preset", options: TYPE_PRESET_OPTIONS, default: "rte", info: "t:info.edit_presets_in_theme_settings" },
  { type: "select", id: "font", label: "t:settings.font", options: CUSTOM_FONT_OPTIONS, default: "var(--font-body--family)", visible_if: CUSTOM_ONLY },
  { type: "select", id: "font_size", label: "t:settings.size", options: CUSTOM_FONT_SIZE_OPTIONS, default: "1rem", visible_if: CUSTOM_ONLY },
  { type: "select", id: "line_height", label: "t:settings.line_height", options: TIGHT_NORMAL_LOOSE, default: "normal", visible_if: CUSTOM_ONLY },
  { type: "select", id: "letter_spacing", label: "t:settings.letter_spacing", options: TIGHT_NORMAL_LOOSE, default: "normal", visible_if: CUSTOM_ONLY },
  {
    type: "select", id: "case", label: "t:settings.case", default: "none", visible_if: CUSTOM_ONLY,
    options: [
      { value: "none", label: "t:options.default" },
      { value: "uppercase", label: "t:options.uppercase" },
    ],
  },
  {
    type: "select", id: "wrap", label: "t:settings.wrap", visible_if: CUSTOM_ONLY,
    options: [
      { value: "pretty", label: "t:options.pretty" },
      { value: "balance", label: "t:options.balance" },
      { value: "nowrap", label: "t:options.none" },
    ],
  },
];

/** Layout rows of product-title / text (Width, Max width, and the
 *  Alignment row that only exists at Fill width — the schema's own
 *  visible_if, evaluated live by the inspector). */
const TEXT_LAYOUT_SETTINGS: RawSetting[] = [
  { type: "select", id: "width", label: "t:settings.width", options: TEXT_WIDTH_OPTIONS, default: "fit-content" },
  { type: "select", id: "max_width", label: "t:settings.max_width", options: TEXT_MAX_WIDTH_OPTIONS, default: "normal" },
  { type: "text_alignment", id: "alignment", label: "t:settings.alignment", options: ALIGNMENT_OPTIONS, default: "left", visible_if: "{{ block.settings.width == '100%' }}" },
];

/** Appearance rows of product-title / text. */
const TEXT_APPEARANCE_SETTINGS: RawSetting[] = [
  { type: "color", id: "text_color", label: "t:settings.text_color" },
  { type: "checkbox", id: "background", label: "t:settings.background", default: false },
  { type: "color", id: "background_color", label: "t:settings.background_color", default: "#00000026", visible_if: "{{ block.settings.background }}" },
  { type: "range", id: "corner_radius", label: "t:settings.corner_radius", min: 0, max: 50, step: 1, unit: "px", default: 0, visible_if: "{{ block.settings.background }}" },
];

/** blocks/product-title.liquid — name "Product title". The block
 *  carries no text setting of its own (the title IS the product's
 *  name); the clone's Content row edits the product name field. */
export const PRODUCT_TITLE_SCHEMA = defineSchema(
  "product_title",
  "t:names.product_title",
  "block",
  "blocks/product-title.liquid",
  [
    { type: "paragraph", content: "t:content.resource_reference_product_title" },
    { type: "header", content: "t:content.layout" },
    ...TEXT_LAYOUT_SETTINGS,
    { type: "header", content: "t:content.typography" },
    ...TYPO_SETTINGS,
    { type: "header", content: "t:content.appearance" },
    ...TEXT_APPEARANCE_SETTINGS,
    { type: "header", content: "t:content.padding" },
    ...PADDING_RANGES,
  ],
);

/** blocks/text.liquid — name "Text". Identical frame to Product
 *  title, plus the richtext Content setting on top. A cloned short
 *  description (the tagline) maps to THIS block, never into the
 *  title block's form. */
export const TEXT_BLOCK_SCHEMA = defineSchema(
  "text_block",
  "t:names.text",
  "block",
  "blocks/text.liquid",
  [
    { type: "richtext", id: "text", label: "t:settings.text" },
    { type: "header", content: "t:content.layout" },
    ...TEXT_LAYOUT_SETTINGS,
    { type: "header", content: "t:content.typography" },
    ...TYPO_SETTINGS,
    { type: "header", content: "t:content.appearance" },
    ...TEXT_APPEARANCE_SETTINGS,
    { type: "header", content: "t:content.padding" },
    ...PADDING_RANGES,
  ],
);

/** blocks/price.liquid — name "Price": the same standard frame in
 *  the price block's own arrangement (display toggles first, Width
 *  + Alignment inside Typography — Alignment visible whenever the
 *  width is not Fit — Appearance is Text color only). */
export const PRICE_SCHEMA = defineSchema(
  "price",
  "t:names.product_price",
  "block",
  "blocks/price.liquid",
  [
    { type: "paragraph", content: "t:content.resource_reference_product_price" },
    { type: "paragraph", content: "t:content.edit_price_in_theme_settings" },
    { type: "checkbox", id: "show_sale_price_first", label: "t:settings.show_sale_price_first", default: true },
    { type: "checkbox", id: "show_installments", label: "t:settings.shop_pay_payment_options", default: false, app_owned: "Shop Pay installment lines are rendered by Shopify from the shop's payment settings — the clone carries no such line to toggle." },
    { type: "checkbox", id: "show_tax_info", label: "t:settings.show_tax_info", default: false, app_owned: "Tax information is rendered by Shopify from the shop's tax settings — the clone carries no tax line to toggle." },
    { type: "header", content: "t:content.typography" },
    { type: "select", id: "type_preset", label: "t:settings.preset", options: TYPE_PRESET_OPTIONS, info: "t:info.edit_presets_in_theme_settings" },
    { type: "select", id: "width", label: "t:settings.width", options: TEXT_WIDTH_OPTIONS, default: "100%" },
    { type: "text_alignment", id: "alignment", label: "t:settings.alignment", options: ALIGNMENT_OPTIONS, default: "left", visible_if: "{{ block.settings.width != 'fit-content' }}" },
    { type: "select", id: "font", label: "t:settings.font", options: CUSTOM_FONT_OPTIONS, default: "var(--font-body--family)", visible_if: CUSTOM_ONLY },
    { type: "select", id: "font_size", label: "t:settings.size", options: CUSTOM_FONT_SIZE_OPTIONS, default: "1rem", visible_if: CUSTOM_ONLY },
    { type: "select", id: "line_height", label: "t:settings.line_height", options: TIGHT_NORMAL_LOOSE, default: "normal", visible_if: CUSTOM_ONLY },
    { type: "select", id: "letter_spacing", label: "t:settings.letter_spacing", options: TIGHT_NORMAL_LOOSE, default: "normal", visible_if: CUSTOM_ONLY },
    {
      type: "select", id: "case", label: "t:settings.case", default: "none", visible_if: CUSTOM_ONLY,
      options: [
        { value: "none", label: "t:options.default" },
        { value: "uppercase", label: "t:options.uppercase" },
      ],
    },
    { type: "header", content: "t:content.appearance" },
    { type: "color", id: "text_color", label: "t:settings.text_color" },
    { type: "header", content: "t:content.padding" },
    ...PADDING_RANGES,
  ],
);

/** Editor node ids that bind to a library schema under a different
 *  key: the buy-box blocks of Product Details. */
const NODE_SCHEMA_ALIASES: Record<string, LibrarySchema> = {
  "details:title": PRODUCT_TITLE_SCHEMA,
  "details:text": TEXT_BLOCK_SCHEMA,
  "details:price": PRICE_SCHEMA,
};

/** The fixed library, keyed by the editor node each schema binds
 *  to. Cloning/analysis only fills values into these definitions —
 *  it never invents new form layouts. */
export const SECTION_LIBRARY: Record<string, LibrarySchema> = {
  product_information: PRODUCT_INFORMATION_SCHEMA,
  product_details: PRODUCT_DETAILS_SCHEMA,
  gallery: PRODUCT_MEDIA_GALLERY_SCHEMA,
  product_title: PRODUCT_TITLE_SCHEMA,
  text_block: TEXT_BLOCK_SCHEMA,
  price: PRICE_SCHEMA,
};

export function librarySchemaForNode(nodeId: string): LibrarySchema | null {
  return NODE_SCHEMA_ALIASES[nodeId] ?? SECTION_LIBRARY[nodeId] ?? null;
}

/** One inspector group: a header entry plus the settings under it
 *  (settings before the first header form a header-less group). */
export interface LibraryGroup {
  header: LibrarySetting | null;
  settings: LibrarySetting[];
}

export function libraryGroupsOf(schema: LibrarySchema): LibraryGroup[] {
  const groups: LibraryGroup[] = [];
  let current: LibraryGroup = { header: null, settings: [] };
  for (const s of schema.settings) {
    if (s.type === "header") {
      if (current.header || current.settings.length > 0) groups.push(current);
      current = { header: s, settings: [] };
    } else {
      current.settings.push(s);
    }
  }
  if (current.header || current.settings.length > 0) groups.push(current);
  return groups;
}

/** The schema's default values — the starting point every node's
 *  stored values overlay (Shopify applies schema defaults the same
 *  way when a section/block is added). */
export function schemaDefaultValues(schema: LibrarySchema): SchemaValues {
  const out: SchemaValues = {};
  for (const s of schema.settings) {
    if (s.id && s.default !== null) out[s.id] = s.default;
  }
  return out;
}

/** How many settings (headers included) carry a visible_if. */
export function countVisibleIf(schema: LibrarySchema): number {
  return schema.settings.filter((s) => s.visibleIf !== null).length;
}

/** The settings visible under a value set: headers hide their whole
 *  group when their own visible_if fails; each setting's visible_if
 *  is evaluated against the same values. Returns groups in schema
 *  order with hidden entries removed; empty groups are dropped. */
export function visibleLibraryGroups(
  schema: LibrarySchema,
  values: SchemaValues,
): LibraryGroup[] {
  const out: LibraryGroup[] = [];
  for (const g of libraryGroupsOf(schema)) {
    if (g.header?.visibleIf && !evalVisibleIf(g.header.visibleIf, values)) {
      continue;
    }
    const settings = g.settings.filter(
      (s) =>
        // App-owned settings are never rendered as inspector
        // controls (they would be dead/cosmetic — the defect this
        // round removes). Their VALUES still live in the value map,
        // so visible_if conditions naming them keep evaluating.
        !s.appOwned &&
        (!s.visibleIf || evalVisibleIf(s.visibleIf, values)),
    );
    if (g.header || settings.length > 0) out.push({ header: g.header, settings });
  }
  return out;
}

/** Every app-owned (inspector-hidden) setting in the library, with
 *  its reason — the explicit, test-pinned list the global cleanup
 *  report must publish. No setting may silently be a dead control:
 *  it is either live-wired or it appears here. */
export const APP_OWNED_SETTINGS: {
  schemaId: string;
  settingId: string;
  reason: string;
}[] = Object.values(SECTION_LIBRARY).flatMap((schema) =>
  schema.settings
    .filter((s) => s.appOwned && s.id)
    .map((s) => ({
      schemaId: schema.id,
      settingId: s.id as string,
      reason: s.appOwned as string,
    })),
);

/** One library schema's settings in Shopify {% schema %} JSON form
 *  (resolved English labels, the theme's own setting ids/types) —
 *  the OS 2.0 exporter embeds exactly this in the section file it
 *  generates for the schema's node, so a template uploaded to
 *  Shopify re-opens with the same controls the base theme defines.
 *  App-owned settings are INCLUDED here: on Shopify the real theme
 *  owns and honours them. */
export function shopifySchemaSettings(
  schema: LibrarySchema,
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const s of schema.settings) {
    if (s.type === "header") {
      out.push({ type: "header", content: s.content ?? "" });
      continue;
    }
    if (s.type === "paragraph") {
      out.push({ type: "paragraph", content: s.content ?? "" });
      continue;
    }
    if (!s.id) continue;
    const entry: Record<string, unknown> = {
      type: s.type,
      id: s.id,
      label: s.label ?? s.id,
    };
    if (s.options.length > 0) {
      entry.options = s.options.map((o) => ({
        value: o.value,
        label: o.label,
      }));
    }
    if (s.min !== null) entry.min = s.min;
    if (s.max !== null) entry.max = s.max;
    if (s.step !== null) entry.step = s.step;
    if (s.unit !== null) entry.unit = s.unit;
    if (s.default !== null) entry.default = s.default;
    if (s.info) entry.info = s.info;
    out.push(entry);
  }
  return out;
}
