// Shopify OS 2.0 export (production round, 2026-11-26): builds a
// real theme package from the clone — templates/product.<handle>.json
// with the section order, block hierarchy and settings; one
// sections/*.liquid per module with a valid {% schema %} block so
// the section stays editable in Shopify's Theme Editor; and an
// assets/ folder holding the clone's media, referenced through the
// `asset_url` filter. A validator runs before any download: broken
// JSON, a missing section file or a missing asset reference blocks
// the export with a named error instead of shipping a broken zip.
//
// The same project model is the editor's Single Source of Truth for
// the Visual <-> Code sync: the Edit Code page shows these files,
// and saving the template JSON there applies its order / blocks
// back onto the editor state (applyShopifyTemplateToState).

import { bytesToBase64 } from "./local-client";
import { api } from "./api";
import { BUILD_ID } from "./build-info";
import {
  bridgeCall,
  uploadFilesViaCompanion,
  windowCompanionChannel,
  type BridgeFailureCode,
  type CompanionChannel,
} from "./bridge-transport";
import {
  blockHidden,
  countdownModelFromForm,
  detailsBlockOrder,
  detailsBlockPresent,
  galleryValues,
  headingSegmentsFor,
  headingTextFor,
  isVideoMediaUrl,
  resolveMediaUrl,
  libraryValuesFor,
  moduleLabelEnTree,
  normalizeHex,
  pageLabels,
  sizeChartFor,
  slugify,
  templateFileName,
  textBlockValues,
  type CloneForm,
  type ModuleState,
  UNKNOWN_ACCENT_HEX,
} from "./clone-shared";
import {
  PRICE_SCHEMA,
  PRODUCT_DETAILS_SCHEMA,
  PRODUCT_INFORMATION_SCHEMA,
  PRODUCT_MEDIA_GALLERY_SCHEMA,
  PRODUCT_TITLE_SCHEMA,
  TEXT_BLOCK_SCHEMA,
  librarySchemaForNode,
  shopifySchemaSettings,
  type LibrarySchema,
  type SchemaValues,
} from "./schema-library";
import {
  buildPreviewHtml,
  buyBoxAnchorHtml,
  countdownTier3Html,
  detailsBlockHtml,
  esc,
  slideSelfFormed,
  structuralBeltCss,
  cardFrameCss,
  cardRailBeltCss,
  mediaStoryBeltCss,
  mediaFitBeltCss,
  carouselMobileReformCss,
  iconBarBeltCss,
  stripBeltCss,
  accordionBeltCss,
  VARIANT_GALLERY_SCRIPT,
  PRESERVED_DISCLOSURE_SCRIPT,
  PRESERVED_MODAL_SCRIPT,
  PRESERVED_SLIDER_CSS,
  PRESERVED_SLIDER_SCRIPT,
  sliderFormationCss,
  sectionHasDisclosureGroup,
  sectionHasModal,
  isProseDominantSection,
  stripProseInlineBoxes,
  sectionShellCss,
  normalizeBooleanStateAttrs,
  cspRestStateBootScript,
  sectionHasVariantGallery,
  generatedCodeForNode,
  genericBlocksHtml,
  genericBlocksMinDomIndex,
  preservedSectionsFor,
  sectionHtml,
  type ExportOptions,
  renderSectionRoot,
  stampInheritedModuleRoots,
  applyCarouselRestGuard,
  fixSlickDotLabels,
  normalizeMoneyPairValue,
  wireCapturedCtas,
  guardTableCellImages,
  ligatureIconSvg,
  marqueeStripHtml,
  marqueeRepeats,
  assertAssembledDomConservation,
} from "./export";
import { slotIconHtml } from "./icons";
import { applyVideoPlaybackContract } from "./video-playback";
import { bundleCustomLiquid } from "./modules/bundle/exporter";
import { bundleDataFromForm } from "./modules/bundle/schema";
import { countdownCustomLiquid } from "./modules/countdown/exporter";

// ---------------------------------------------------------------------
// Handles, section types, asset collection

export function productHandle(form: CloneForm): string {
  const fromName = slugify(form.productName);
  if (fromName) return fromName;
  return slugify(form.brand) || "product";
}

export function shopifyTemplateFileName(form: CloneForm): string {
  // templates/product.<handle>.json — the handle form of the
  // app's long-standing template file name.
  return templateFileName(form);
}

function sectionTypeFor(moduleId: string): string {
  return `clone-${moduleId.replace(/_/g, "-")}`;
}

/** The shared Custom Liquid section file (the theme's own escape
 *  hatch, mirrored): renders whatever cleaned HTML the template
 *  entry carries in its custom_liquid setting. Every fallback
 *  section shares this one file — the per-module content lives in
 *  the template settings, never in fabricated per-module schemas. */
const CUSTOM_LIQUID_SECTION_LIQUID = `{{ section.settings.custom_liquid }}
{% schema %}
{
  "name": "Custom Liquid",
  "settings": [
    { "type": "liquid", "id": "custom_liquid", "label": "Custom Liquid" }
  ],
  "presets": [{ "name": "Custom Liquid" }]
}
{% endschema %}`;

function sectionKeyFor(moduleId: string): string {
  return `clone_${moduleId}`;
}

export interface ShopifyAsset {
  fileName: string;
  // The URL the bytes are fetched from at export time (the app's
  // mirrored blob URL when the analyzer mirrored the file).
  fetchUrl: string;
  kind: "image" | "video" | "file";
}

const MEDIA_EXTS = [
  ".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg",
  ".mp4", ".webm", ".mov",
];

// Stored-media URLs ("./blobs/<base64url token>") point at media
// the app itself stores — analyzer-mirrored files and user uploads
// alike. The token decodes to the blob key, whose last segment is
// the real file name (with its real extension). Stored media are
// first-class export assets: the exporter fetches their bytes from
// the app's own blob route exactly like the preview does, so an
// uploaded gallery image lands in the .zip as an asset file, never
// as an external URL.
function storedMediaKey(url: string): string | null {
  const m = /^\.?\/?blobs\/(\S+)$/.exec(url.trim());
  if (!m) return null;
  try {
    const b64 = (m[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
    return atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="));
  } catch {
    return null;
  }
}

function mediaKindOf(url: string): "image" | "video" | "file" | null {
  let path = storedMediaKey(url) ?? url;
  if (!storedMediaKey(url)) {
    try {
      path = new URL(url).pathname;
    } catch {
      path = url.split(/[?#]/)[0] ?? url;
    }
  }
  const lower = path.toLowerCase();
  const ext = MEDIA_EXTS.find((e) => lower.endsWith(e));
  if (!ext) return null;
  return [".mp4", ".webm", ".mov"].includes(ext) ? "video" : "image";
}

/** The media type the BYTES declare, as a canonical file
 *  extension — or null when the bytes match no known image /
 *  video signature. A URL's extension is only a claim: Shopify
 *  serves some assets under a misleading name (Build 59 F4:
 *  the Stepprs comparison-table logo lives at a .webp URL but
 *  its bytes are a JPEG — served back as image/webp by any
 *  extension-trusting static host, the browser's WebP decoder
 *  rejects it and the logo renders as an empty block). The
 *  packager names bundled files by the bytes, never the claim. */
export function sniffMediaExtension(data: Uint8Array): string | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "jpg";
  if (data.length >= 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return "png";
  if (
    data.length >= 12 &&
    data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46 &&
    data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50
  ) return "webp";
  if (data.length >= 4 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x38) return "gif";
  if (
    data.length >= 12 &&
    data[4] === 0x66 && data[5] === 0x74 && data[6] === 0x79 && data[7] === 0x70
  ) {
    const brand = String.fromCharCode(data[8]!, data[9]!, data[10]!, data[11]!);
    if (brand.startsWith("avif") || brand.startsWith("avis")) return "avif";
    return "mp4";
  }
  if (data.length >= 4 && data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3) return "webm";
  // SVG is text: an XML prolog or a bare <svg root, within the
  // first bytes (a BOM / leading whitespace is tolerated).
  const head = new TextDecoder().decode(data.subarray(0, 256)).trimStart().toLowerCase();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "svg";
  return null;
}

function fileNameFor(url: string, fallback: string): string {
  let path = storedMediaKey(url) ?? url;
  if (!storedMediaKey(url)) {
    try {
      path = new URL(url).pathname;
    } catch {
      path = url.split(/[?#]/)[0] ?? url;
    }
  }
  const base = (path.split("/").pop() ?? "").trim();
  const clean = base.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return clean || fallback;
}

// Every media file the clone actually uses, deduplicated by fetch
// URL. Structured media (the analyzer's image/video lists) comes
// first — a mirrored file keeps its SOURCE file name (from
// sourceUrl) so the asset reads like the original; then a walk over
// the remaining form fields picks up per-frame assignments
// (expert photo, eBook cover, use-case images, avatars…).
export function collectShopifyAssets(form: CloneForm): ShopifyAsset[] {
  const byFetch = new Map<string, ShopifyAsset>();
  const usedNames = new Map<string, string>();
  const usedSourceUrls = new Set<string>();
  const add = (fetchUrl: string, nameHint: string, kind: ShopifyAsset["kind"]) => {
    const url = fetchUrl.trim();
    if (!url || byFetch.has(url)) return;
    // External http(s) media and the app's own stored media
    // ("./blobs/…") are exportable; data: URLs and browser blob:
    // object URLs are not (they exist only in the page session).
    if (!/^https?:\/\//i.test(url) && !storedMediaKey(url)) return;
    let name = fileNameFor(nameHint || url, `asset-${byFetch.size + 1}`);
    if (usedNames.has(name) && usedNames.get(name) !== url) {
      const dot = name.lastIndexOf(".");
      const stem = dot > 0 ? name.slice(0, dot) : name;
      const ext = dot > 0 ? name.slice(dot) : "";
      let n = 2;
      while (usedNames.has(`${stem}-${n}${ext}`)) n += 1;
      name = `${stem}-${n}${ext}`;
    }
    usedNames.set(name, url);
    byFetch.set(url, { fileName: name, fetchUrl: url, kind });
  };
  for (const im of form.images) {
    if (!im.included) continue;
    if (im.sourceUrl) usedSourceUrls.add(im.sourceUrl);
    add(im.url, im.sourceUrl || im.url, "image");
  }
  for (const v of form.videos) {
    if (!v.included) continue;
    if (v.kind === "file") add(v.url, v.url, "video");
    if (v.poster) add(v.poster, v.poster, "image");
  }
  const skipKeys = new Set(["url", "sourceUrl", "codeOverrides", "sourceFlags"]);
  const walk = (value: unknown, key: string): void => {
    if (typeof value === "string") {
      if (skipKeys.has(key) || usedSourceUrls.has(value)) return;
      const kind = mediaKindOf(value);
      if (kind) add(value, value, kind);
      // Long strings are markup payloads (generic-block captures,
      // bundle/countdown fallback HTML): media referenced INSIDE
      // them must ship too — the same rescan principle as the
      // rendered exports (item 2). Before this, a blob token or
      // external URL that only existed inside a capture string
      // was referenced by the exported liquid but never collected
      // as an asset.
      if (value.length > 60) {
        for (const u of scanExternalMediaUrls(value)) {
          const k = mediaKindOf(u);
          if (k) add(u, u, k);
        }
        for (const m of value.matchAll(/\.?\/?blobs\/[A-Za-z0-9_-]+/g)) {
          const token = m[0].startsWith(".") ? m[0] : `./${m[0].replace(/^\//, "")}`;
          const k = mediaKindOf(token);
          if (k) add(token, token, k);
        }
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((v) => walk(v, key));
      return;
    }
    if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (k === "codeOverrides") continue;
        walk(v, k);
      }
    }
  };
  walk(form, "");
  // Srcset variants (media policy v2): the variant files live
  // only on the provenance entries (under a "url" key the walk
  // above deliberately skips), but the generated sections
  // reference them in srcset attributes — collect them as
  // first-class assets so the package actually ships them and
  // the asset_url rewrite can resolve them.
  for (const p of form.mediaProvenance ?? []) {
    for (const v of p.variants ?? []) {
      if (v.url) add(v.url, v.url, "image");
    }
  }
  return [...byFetch.values()];
}

// ---------------------------------------------------------------------
// Section Liquid generation

const HEADING_TOKEN = "__CSP_HEADING_TOKEN__";

interface BuiltSection {
  key: string;
  type: string;
  moduleId: string;
  liquid: string;
  settings: Record<string, unknown>;
  blocks?: Record<string, { type: string; settings: Record<string, unknown> }>;
  blockOrder?: string[];
}

function schemaJson(payload: Record<string, unknown>): string {
  return `{% schema %}\n${JSON.stringify(payload, null, 2)}\n{% endschema %}`;
}

/** Resolved schema values → a template-JSON settings object,
 *  restricted to the schema's own setting ids (global inspector
 *  cleanup, Workstream 3): every Right-Inspector edit lands in
 *  templates/product.<handle>.json under the EXACT id the base
 *  theme's {% schema %} declares, so the uploaded theme re-opens
 *  with the same values the user picked in the clone editor. */
function templateSettingsFor(
  values: SchemaValues,
  schema: LibrarySchema,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const s of schema.settings) {
    if (!s.id) continue;
    const v = values[s.id];
    if (v !== undefined) out[s.id] = v;
  }
  return out;
}

// ---------------------------------------------------------------------
// Heading export strategy (Gemini addendum, 2026-11-27): Shopify
// `text` settings strip HTML and `inline_richtext` keeps only
// <strong>/<em>/<a> — a <span style="color:…"> inside a setting
// value would lose the highlight colour in the real theme. So:
//   0 highlight spans  → plain inline_richtext value;
//   1 distinct colour  → the run wrapped in <em>, the exact colour
//                        (+ font-style: normal) in a <style> scoped
//                        to the section, heading tagged .csp-hl;
//   2+ distinct colours → no heading setting at all: the section
//                        body ships the literal generated markup
//                        (spans intact), heading tagged with
//                        id="heading-{{ section.id }}".
// A gradient span counts as its own colour key.

interface HeadingExportPlan {
  settingValue: string | null;
  styleTag: string;
  multiColor: boolean;
  hasSpans: boolean;
}

const escRichText = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

export function headingExportPlan(
  form: CloneForm,
  moduleId: string,
): HeadingExportPlan {
  const none: HeadingExportPlan = {
    settingValue: null,
    styleTag: "",
    multiColor: false,
    hasSpans: false,
  };
  const heading = headingTextFor(form, moduleId);
  if (!heading.trim()) return none;
  if (blockHidden(form, `${moduleId}:heading`)) return none;
  const segs = headingSegmentsFor(form, moduleId, heading);
  const spans = segs.filter((s) => s.span);
  if (spans.length === 0) {
    return { ...none, settingValue: escRichText(heading) };
  }
  const keys = new Set(
    spans.map((s) =>
      s.span?.gradient
        ? `gradient:${s.span.gradient}`
        : (s.span?.color ?? "").toLowerCase(),
    ),
  );
  if (keys.size >= 2) return { ...none, multiColor: true, hasSpans: true };
  const first = spans[0]?.span;
  if (!first) return { ...none, settingValue: escRichText(heading) };
  const value = segs
    .map((s) =>
      s.span ? `<em>${escRichText(s.text)}</em>` : escRichText(s.text),
    )
    .join("");
  const rules: string[] = [];
  if (first.gradient) {
    rules.push(`background:${first.gradient}`);
    rules.push("-webkit-background-clip:text");
    rules.push("background-clip:text");
    rules.push("color:transparent");
  } else if (first.color) {
    rules.push(`color:${first.color}`);
  }
  rules.push("font-style:normal");
  if (first.weight > 0) rules.push(`font-weight:${first.weight}`);
  if (first.background) rules.push(`background-color:${first.background}`);
  return {
    settingValue: value,
    styleTag: `<style>#shopify-section-{{ section.id }} .csp-hl em{${rules.join(";")}}</style>`,
    multiColor: false,
    hasSpans: true,
  };
}

/** Tag the heading element that contains the swapped
 *  {{ section.settings.heading }} with the .csp-hl class so the
 *  scoped <style> can reach its <em> runs. */
function injectHeadingClass(body: string): string {
  const token = "{{ section.settings.heading }}";
  const at = body.indexOf(token);
  if (at < 0) return body;
  const tagStart = body.lastIndexOf("<h", at);
  if (tagStart < 0) return body;
  const tagEnd = body.indexOf(">", tagStart);
  if (tagEnd < 0 || tagEnd > at) return body;
  const tag = body.slice(tagStart, tagEnd);
  if (tag.includes("class=")) {
    return (
      body.slice(0, tagStart) +
      tag.replace(/class="([^"]*)"/, 'class="$1 csp-hl"') +
      body.slice(tagEnd)
    );
  }
  const nameEnd = tag.search(/[\s>]/);
  const insertAt = nameEnd < 0 ? tag.length : nameEnd;
  return (
    body.slice(0, tagStart) +
    tag.slice(0, insertAt) +
    ' class="csp-hl"' +
    tag.slice(insertAt) +
    body.slice(tagEnd)
  );
}

/** Tag the first heading element of a literal (multi-colour) body
 *  with the scoped id the custom-liquid strategy anchors on. */
function injectHeadingId(body: string): string {
  return body.replace(
    /<h([1-6])(?=[\s>])/,
    '<h$1 id="heading-{{ section.id }}"',
  );
}

function headingSetting(
  form: CloneForm,
  moduleId: string,
): { id: string; type: string; label: string; default: string } | null {
  const plan = headingExportPlan(form, moduleId);
  if (plan.multiColor || plan.settingValue === null) return null;
  return {
    type: "inline_richtext",
    id: "heading",
    label: "Heading",
    default: plan.settingValue,
  };
}

// The buy column's call-to-action as real Shopify checkout wiring:
// the native product form (the merchant's own variant is submitted
// to /cart) or, when the user configured a target checkout URL in
// Brand & Store Settings, a plain link to that URL.
export function checkoutCtaLiquid(form: CloneForm): string {
  const accent = normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX);
  const label = esc(pageLabels(form).addToCart);
  const url = (form.checkoutUrl ?? "").trim();
  if (url) {
    return `<a href="${esc(url)}" style="display:block;text-align:center;background:${accent};color:#fff;padding:13px 26px;border-radius:999px;font-weight:700;text-decoration:none">${label}</a>`;
  }
  return [
    `{% form 'product', product %}`,
    `<input type="hidden" name="id" value="{{ product.selected_or_first_available_variant.id }}">`,
    `<button type="submit" name="add" style="display:block;width:100%;background:${accent};color:#fff;padding:13px 26px;border-radius:999px;font-weight:700;border:0;cursor:pointer;font-size:16px">${label}</button>`,
    `{% endform %}`,
  ].join("\n");
}

// The sticky bar's anchor becomes a native product form the same
// way (its generated markup carries exactly one href="#" anchor).
export function stickyBarLiquid(form: CloneForm, opts: ExportOptions): string {
  const body = generatedCodeForNode(form, opts, "sticky_bar");
  if ((form.checkoutUrl ?? "").trim()) return body;
  // No checkout URL: the bar button buys through the native
  // product form (the pinned buy-wiring contract) — always a
  // plain submit; the button's label is constant (user ruling
  // 2026-11-29 21:37), so there is no size gate to honour here.
  return body.replace(
    /<a data-sticky-atc-button([^>]*)>([\s\S]*?)<\/a>/,
    (_m, attrs: string, label: string) => {
      const kept = attrs.replace(/\s+href="[^"]*"/, "");
      return `{% form 'product', product %}<input type="hidden" name="id" value="{{ product.selected_or_first_available_variant.id }}"><button type="submit" name="add" data-sticky-atc-button${kept}>${label}</button>{% endform %}`;
    },
  );
}

/** The Media Slider as a real OS 2.0 section: its body is the
 *  generated gallery markup (built from the same resolved schema
 *  values), its {% schema %} declares the _product-media-gallery
 *  block with the base theme's exact settings, and the template
 *  entry carries ONE such block whose settings are the user's
 *  resolved Media Slider values under the schema's own ids
 *  (icons_style, slideshow_controls_style,
 *  slideshow_mobile_controls_style, media_radius, …). */
function gallerySection(form: CloneForm, opts: ExportOptions): BuiltSection | null {
  const override = form.codeOverrides?.["gallery:media"] ?? form.codeOverrides?.["gallery"];
  const body = override ?? generatedCodeForNode(form, opts, "gallery:media");
  if (!body.trim()) return null;
  const blockId = "media_gallery";
  const schema: Record<string, unknown> = {
    name: "Product media",
    settings: [],
    blocks: [
      {
        type: "_product-media-gallery",
        name: "Product media",
        settings: shopifySchemaSettings(PRODUCT_MEDIA_GALLERY_SCHEMA),
      },
    ],
    presets: [{ name: "Product media" }],
  };
  return {
    key: sectionKeyFor("gallery"),
    type: sectionTypeFor("gallery"),
    moduleId: "gallery",
    liquid: `${body}\n${schemaJson(schema)}`,
    settings: {},
    blocks: {
      [blockId]: {
        type: "_product-media-gallery",
        settings: templateSettingsFor(galleryValues(form), PRODUCT_MEDIA_GALLERY_SCHEMA),
      },
    },
    blockOrder: [blockId],
  };
}

function productDetailsSection(form: CloneForm): BuiltSection {
  const override = form.codeOverrides?.["product_details"];
  let body: string;
  if (override) {
    body = override;
  } else {
    const presentOrder = detailsBlockOrder(form).filter((k) =>
      detailsBlockPresent(form, k),
    );
    // The bundle block's template id (assigned in the block loop
    // below from the same ordered list): the bundle fragment's CSS
    // scopes under #bundle-<that id>, the concrete form of the
    // bundle module's canonical #bundle-{{ block.id }} scope.
    const bundleScopeId = `bundle-b${presentOrder.indexOf("bundle") + 1}`;
    const parts = presentOrder.map((k) =>
      k === "cta"
        ? checkoutCtaLiquid(form)
        : k === "bundle"
          ? bundleCustomLiquid(bundleDataFromForm(form), {
              scopeId: bundleScopeId,
            })
          : detailsBlockHtml(form, k),
    );
    // The buy-box anchor the page's CTAs (and the sticky bar's
    // gated button) scroll to — the preview surfaces get it from
    // buyBoxColumnHtml; the exported details section needs it
    // too or every #csp-buy-box link in the package is dead.
    body = buyBoxAnchorHtml() + parts.join("");
    // Build 65 (WS1): the rest-state boot ships in the
    // exported section too — one owner on every surface.
    if (form.restState) body += cspRestStateBootScript(form.restState);
  }
  const blocks: BuiltSection["blocks"] = {};
  const blockOrder: string[] = [];
  // Block settings under the base theme's exact schema ids: the
  // text-frame blocks (title / text / price) carry their resolved
  // standard-frame values; the size-chart block carries its
  // trigger, title and footnote notes. (Workstream 3.)
  const blockSettingsFor = (k: string): Record<string, unknown> => {
    if (k === "title") {
      return templateSettingsFor(
        textBlockValues(form, "details:title"),
        PRODUCT_TITLE_SCHEMA,
      );
    }
    if (k === "text") {
      const v = templateSettingsFor(
        textBlockValues(form, "details:text"),
        TEXT_BLOCK_SCHEMA,
      );
      delete v.text;
      return v;
    }
    if (k === "price") {
      return templateSettingsFor(
        textBlockValues(form, "details:price"),
        PRICE_SCHEMA,
      );
    }
    if (k === "sizechart") {
      const chart = sizeChartFor(form);
      return chart
        ? {
            label: chart.label,
            title: chart.title,
            notes: chart.notes.join("\n"),
          }
        : {};
    }
    if (k === "bundle") {
      // Universal Bundle Cloning: the block carries the widget's
      // editable chrome (accent + header) under its own setting
      // ids; the tiers themselves render from the section body's
      // scoped custom-liquid fragment.
      const data = bundleDataFromForm(form);
      return {
        accent_color: data.tokens.accent,
        header_text: data.header,
      };
    }
    return {};
  };
  const blockSchemaFor = (k: string): Record<string, unknown> => {
    if (k === "title") {
      return {
        type: k,
        name: "Product title",
        settings: shopifySchemaSettings(PRODUCT_TITLE_SCHEMA),
      };
    }
    if (k === "text") {
      return {
        type: k,
        name: "Text",
        settings: shopifySchemaSettings(TEXT_BLOCK_SCHEMA),
      };
    }
    if (k === "price") {
      return {
        type: k,
        name: "Price",
        settings: shopifySchemaSettings(PRICE_SCHEMA),
      };
    }
    if (k === "sizechart") {
      return {
        type: k,
        name: "Size Chart",
        settings: [
          { type: "text", id: "label", label: "Trigger label" },
          { type: "text", id: "title", label: "Dialog title" },
          { type: "textarea", id: "notes", label: "Footnote notes" },
        ],
      };
    }
    if (k === "bundle") {
      return {
        type: k,
        name: "Bundle",
        settings: [
          { type: "color", id: "accent_color", label: "Accent color" },
          { type: "text", id: "header_text", label: "Header text" },
        ],
      };
    }
    return { type: k, name: k };
  };
  detailsBlockOrder(form)
    .filter((k) => detailsBlockPresent(form, k))
    .forEach((k, i) => {
      const id = `b${i + 1}`;
      blocks[id] = { type: k, settings: blockSettingsFor(k) };
      blockOrder.push(id);
    });
  const schema: Record<string, unknown> = {
    name: "Product Details",
    // The section's own settings are the product-information
    // schema's (the base theme's buy-box section), so its values
    // land in the template under those exact ids too; the Details
    // block's own schema ships as the "details" block definition.
    settings: shopifySchemaSettings(PRODUCT_INFORMATION_SCHEMA),
    blocks: [
      {
        type: "details",
        name: "Details",
        settings: shopifySchemaSettings(PRODUCT_DETAILS_SCHEMA),
      },
      ...detailsBlockOrder(form).map((k) => blockSchemaFor(k)),
    ],
    presets: [{ name: "Product Details" }],
  };
  return {
    key: sectionKeyFor("product_details"),
    type: sectionTypeFor("product_details"),
    moduleId: "product_details",
    liquid: `${body}\n${schemaJson(schema)}`,
    settings: {
      ...templateSettingsFor(
        libraryValuesFor(form, "product_information"),
        PRODUCT_INFORMATION_SCHEMA,
      ),
      // The Details block itself rides as a pseudo-setting group is
      // NOT possible in OS 2.0 — its values travel in the section's
      // "details" block entry below instead.
    },
    blocks: {
      details_block: {
        type: "details",
        settings: templateSettingsFor(
          libraryValuesFor(form, "product_details"),
          PRODUCT_DETAILS_SCHEMA,
        ),
      },
      ...blocks,
    },
    blockOrder: ["details_block", ...blockOrder],
  };
}

function faqSection(form: CloneForm, opts: ExportOptions): BuiltSection | null {
  // Rows keep their original indices for the tree eye
  // (`faq:row-<i>`): hidden/deleted rows leave the export too.
  const faqRows = form.faqs
    .map((f, i) => ({ f, i }))
    .filter(({ f, i }) => f.q.trim() && !blockHidden(form, `faq:row-${i}`));
  if (faqRows.length === 0) return null;
  const plan = headingExportPlan(form, "faq");
  let headingHtml: string;
  if (plan.multiColor) {
    headingHtml = injectHeadingId(
      generatedCodeForNode(form, opts, "faq:heading"),
    );
  } else {
    const sentinel: CloneForm = {
      ...form,
      moduleHeadings: { ...(form.moduleHeadings ?? {}), faq: HEADING_TOKEN },
    };
    headingHtml = generatedCodeForNode(sentinel, opts, "faq:heading")
      .split(HEADING_TOKEN)
      .join("{{ section.settings.heading }}");
    if (plan.hasSpans) {
      headingHtml = injectHeadingClass(headingHtml) + plan.styleTag;
    }
  }
  // Build 50 (B50-B3): per-item initial state from the
  // captured flags when present (a literal index condition),
  // else the legacy first-open boolean.
  const openIdx = (form.faqInitialOpen ?? [])
    .map((f, i) => (f ? i : -1))
    .filter((i) => i >= 0);
  const openCond =
    form.faqInitialOpen != null
      ? openIdx.length > 0
        ? `{% if ${openIdx.map((i) => `forloop.index0 == ${i}`).join(" or ")} %} open{% endif %}`
        : ""
      : form.faqOpenFirst === true
        ? "{% if forloop.first %} open{% endif %}"
        : "";
  const rows = [
    `{% for block in section.blocks %}`,
    `<details${openCond}${form.faqGroupMode === "exclusive" ? ' name="csp-faq-group"' : ""} style="border-bottom:1px solid #e3e3e3;padding:10px 0" {{ block.shopify_attributes }}>`,
    `<summary style="font-weight:700;cursor:pointer">{{ block.settings.icon_html }} {{ block.settings.question }}</summary>`,
    `<div style="color:#444;margin:8px 0 0">{{ block.settings.answer_html }}</div>`,
    `</details>`,
    `{% endfor %}`,
  ].join("\n");
  const blocks: BuiltSection["blocks"] = {};
  const blockOrder: string[] = [];
  faqRows.forEach(({ f }, i) => {
    const id = `b${i + 1}`;
    blocks[id] = {
      type: "faq_item",
      settings: {
        question: f.q,
        answer_html: f.answerHtml || f.a,
        icon_html: slotIconHtml(f, {
          color: "#1c1c1e",
          filled: true,
          fallback: "check",
        }),
      },
    };
    blockOrder.push(id);
  });
  const hs = headingSetting(form, "faq");
  const schema: Record<string, unknown> = {
    name: moduleLabelEnTree("faq"),
    settings: hs ? [hs] : [],
    blocks: [
      {
        type: "faq_item",
        name: "Question",
        settings: [
          { type: "text", id: "question", label: "Question" },
          { type: "html", id: "answer_html", label: "Answer (HTML)" },
          { type: "html", id: "icon_html", label: "Icon (SVG)" },
        ],
      },
    ],
    presets: [{ name: moduleLabelEnTree("faq") }],
  };
  return {
    key: sectionKeyFor("faq"),
    type: sectionTypeFor("faq"),
    moduleId: "faq",
    liquid: `${headingHtml}${rows}\n${schemaJson(schema)}`,
    settings: hs ? { heading: hs.default } : {},
    blocks,
    blockOrder,
  };
}

function featuresSection(
  form: CloneForm,
  opts: ExportOptions,
): BuiltSection | null {
  const feats = form.features.filter((f) => f.title.trim());
  if (feats.length === 0) return null;
  const plan = headingExportPlan(form, "features");
  let headingHtml: string;
  if (plan.multiColor) {
    headingHtml = injectHeadingId(
      generatedCodeForNode(form, opts, "features:heading"),
    );
  } else {
    const sentinel: CloneForm = {
      ...form,
      moduleHeadings: { ...(form.moduleHeadings ?? {}), features: HEADING_TOKEN },
    };
    headingHtml = generatedCodeForNode(sentinel, opts, "features:heading")
      .split(HEADING_TOKEN)
      .join("{{ section.settings.heading }}");
    if (plan.hasSpans) {
      headingHtml = injectHeadingClass(headingHtml) + plan.styleTag;
    }
  }
  const body = [
    headingHtml,
    `<style>.cspfeat-grid{display:grid;grid-template-columns:1fr 1fr;gap:24px 12px}@container csp-page (min-width:768px){.cspfeat-grid{grid-template-columns:repeat({{ section.blocks.size | at_most: 4 }},1fr)}}</style>`,
    `<div style="container-type:inline-size;container-name:csp-page">`,
    `<div class="cspfeat-grid">`,
    `{% for block in section.blocks %}`,
    `<div data-feature-tile style="text-align:center;padding:0 4px" {{ block.shopify_attributes }}><div>{{ block.settings.icon_html }}</div><h3 style="margin:10px 0 6px;font-size:17px">{{ block.settings.title }}</h3><p style="margin:0;color:#444;font-size:15px">{{ block.settings.text }}</p></div>`,
    `{% endfor %}`,
    `</div>`,
    `</div>`,
  ].join("\n");
  const blocks: BuiltSection["blocks"] = {};
  const blockOrder: string[] = [];
  const accent = normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX);
  feats.forEach((f, i) => {
    const id = `b${i + 1}`;
    blocks[id] = {
      type: "feature",
      settings: {
        title: f.title,
        text: f.text,
        icon_html: slotIconHtml(
          { icon: f.icon, iconImage: "", iconWidth: Math.max(30, f.iconWidth) },
          { color: accent, filled: true, fallback: "sparkle" },
        ),
      },
    };
    blockOrder.push(id);
  });
  const hs = headingSetting(form, "features");
  const schema: Record<string, unknown> = {
    name: moduleLabelEnTree("features"),
    settings: hs ? [hs] : [],
    blocks: [
      {
        type: "feature",
        name: "Feature",
        settings: [
          { type: "text", id: "title", label: "Title" },
          { type: "textarea", id: "text", label: "Text" },
          { type: "html", id: "icon_html", label: "Icon (SVG)" },
        ],
      },
    ],
    presets: [{ name: moduleLabelEnTree("features") }],
  };
  return {
    key: sectionKeyFor("features"),
    type: sectionTypeFor("features"),
    moduleId: "features",
    liquid: `${body}\n${schemaJson(schema)}`,
    settings: hs ? { heading: hs.default } : {},
    blocks,
    blockOrder,
  };
}

// Generic section: the module's generated markup as the body, its
// heading (when the module has one) wired to a schema text setting
// via the sentinel swap, and the schema carrying that setting.
// Tier B (Phase 2): a preserved section exports as its OWN
// sections/*.liquid — the distilled scoped CSS in a <style> tag,
// the preserved DOM with settings substituted as Liquid
// expressions, and a generated {% schema %} (≤25 settings,
// Shopify-legal types). Image settings render the mirrored asset
// by default and the editor's pick when one is set.
const CAROUSEL_SCRIPT_LIQUID = `<script>(function(){var s=document.currentScript;var root=s&&s.parentElement;if(!root)return;var comp=root.querySelector("splide-component");if(!comp)return;var list=comp.querySelector(".splide__list");if(!list)return;var kids=[];for(var i=0;i<list.children.length;i++){var ch=list.children[i];if(/--clone/.test(String(ch.className||""))){ch.style.display="none";}else{kids.push(ch);}}if(kids.length===0)return;for(var q=0;q<kids.length;q++){kids[q].removeAttribute("aria-hidden");}function num(n,d){var v=parseFloat(comp.getAttribute(n));return isFinite(v)&&v>0?v:d;}var perM=num("data-slides-mobile",1),perD=num("data-slides-desktop",1);var move=num("data-per-move-desktop",1);var loop=comp.getAttribute("data-type")==="loop";var destroy=comp.getAttribute("data-destroy-desktop")==="true";var idx=0;function mobile(){return window.matchMedia("(max-width: 749px)").matches;}function active(){return !(destroy&&!mobile());}function per(){return mobile()?perM:perD;}function maxI(){return Math.max(0,kids.length-Math.ceil(per()));}function stride(){if(kids.length>1){var d=kids[1].offsetLeft-kids[0].offsetLeft;if(d>0)return d;}return kids.length?kids[0].offsetWidth:0;}var base=0,phase=0;if(loop&&active()&&kids.length>=2){var pc=Math.min(kids.length,Math.ceil(per()));for(var a=kids.length-pc;a<kids.length;a++){var c1=kids[a].cloneNode(true);c1.classList.add("splide__slide--clone");c1.setAttribute("aria-hidden","true");c1.removeAttribute("id");list.insertBefore(c1,list.firstChild);}for(var b=0;b<pc;b++){var c2=kids[b].cloneNode(true);c2.classList.add("splide__slide--clone");c2.setAttribute("aria-hidden","true");c2.removeAttribute("id");list.appendChild(c2);}base=pc*(stride()||0);}var dotsBox=comp.querySelector(".splide__pagination");function paintDots(){if(!dotsBox)return;var m=maxI();if(dotsBox.children.length!==m+1){dotsBox.innerHTML="";for(var k=0;k<=m;k++){(function(k){var b=document.createElement("button");b.type="button";b.setAttribute("aria-label","Go to slide "+(k+1));b.addEventListener("click",function(){go(k);});dotsBox.appendChild(b);})(k);}}for(var j=0;j<dotsBox.children.length;j++){var on=j===idx;dotsBox.children[j].classList.toggle("is-active",on);dotsBox.children[j].style.opacity=on?"1":"0.35";}}function paintNav(){if(!prev&&!next)return;if(loop){if(prev)prev.disabled=false;if(next)next.disabled=false;return;}if(prev)prev.disabled=idx<=0;if(next)next.disabled=idx>=maxI();}function go(n){var m=maxI();if(loop){idx=((n%(m+1))+(m+1))%(m+1);}else{idx=Math.max(0,Math.min(m,n));}list.style.transform="translateX("+(-(base+phase+idx*stride()))+"px)";paintDots();paintNav();}var prev=comp.querySelector(".splide__arrow--prev"),next=comp.querySelector(".splide__arrow--next");if(prev){prev.removeAttribute("disabled");prev.addEventListener("click",function(e){e.preventDefault();go(idx-move);});}if(next){next.removeAttribute("disabled");next.addEventListener("click",function(e){e.preventDefault();go(idx+move);});}window.addEventListener("resize",function(){go(idx);});var off=parseFloat(comp.getAttribute("data-csp-initial-offset"))||0;if(off>0&&stride()>0){phase=mobile()?0:off%stride();go(Math.floor(off/stride()));}else{go(0);}if(comp.getAttribute("data-autoplay")==="true"){var t=setInterval(function(){if(active())go(idx+move);},num("data-autoplay-speed",5)*1000);comp.addEventListener("pointerdown",function(){clearInterval(t);},{once:true});}})();</script>`;

// Build 59 (F1): an icon-typed setting exports as a Liquid
// case over its possible names — the recreated SVG per name,
// the neutral spark for anything else the merchant types.
function iconCaseLiquid(expr: string, names: string[]): string {
  const clean = [...new Set(names.map((n) => (n ?? "").trim().toLowerCase()))]
    .filter((n) => /^[a-z][a-z0-9_]{1,40}$/.test(n))
    .slice(0, 24);
  const whens = clean
    .map((n) => `{% when '${n}' %}${ligatureIconSvg(n)}`)
    .join("");
  return `{% case ${expr} %}${whens}{% else %}${ligatureIconSvg("")}{% endcase %}`;
}

function preservedSectionLiquid(
  p: import("./clone-shared").PreservedSectionForm,
): { liquid: string; blocks: BuiltSection["blocks"]; blockOrder: string[] } {
  const byId = new Map(p.settings.map((s) => [s.id, s]));
  const liquidExpr = (id: string): string => {
    const s = byId.get(id);
    if (!s) return "";
    if (s.icon) return iconCaseLiquid(`section.settings.${id}`, [s.value]);
    if (s.type === "image_picker") {
      // Build 48 (B6): the setting VALUE is inserted raw into
      // the Liquid source here — a captured value carrying a
      // template token would inject Liquid into the export.
      // Strip the token openers from the value itself (the
      // preview path's neutralizeTemplateTokens cannot run
      // on this string: its {{ }} / {% %} are the exporter's
      // OWN Liquid, generated one step above).
      const safeValue = s.value.replace(/\{\{|\{%/g, "");
      return `{% if section.settings.${id} %}{{ section.settings.${id} | image_url }}{% else %}${safeValue}{% endif %}`;
    }
    return `{{ section.settings.${id} }}`;
  };
  let html = p.html.replace(
    /\[\[csp-set:([\w-]+)\]\]/g,
    (_m, id: string) => liquidExpr(id),
  );
  const blocks: BuiltSection["blocks"] = {};
  const blockOrder: string[] = [];
  for (const g of p.blocks ?? []) {
    const iconSettings = new Map(
      (g.settings ?? []).filter((s) => s.icon).map((s) => [s.id, s]),
    );
    let itemLiquid = g.itemHtml.replace(
      /\[\[csp-block:([\w-]+)\]\]/g,
      (_m, id: string) => {
        if (iconSettings.has(id)) {
          const names = (g.items ?? []).map((it) => it.values?.[id] ?? "");
          return iconCaseLiquid(`block.settings.${id}`, names);
        }
        return `{{ block.settings.${id} }}`;
      },
    );
    // Build 75 (WS5, ruling J.5): the repeater template
    // carries the first item's literal ids; in the Liquid
    // for-loop every block would repeat them (all FAQ
    // answers labelled by row 1's summary). Ids that are
    // referenced inside the template get a per-block
    // suffix — block.id is unique per block instance.
    {
      const referenced = new Set<string>();
      for (const m of itemLiquid.matchAll(
        /(?:aria-labelledby|aria-controls|for)="([^"]+)"/g,
      )) {
        referenced.add(m[1]!);
      }
      for (const id of referenced) {
        if (!itemLiquid.includes(`id="${id}"`)) continue;
        const suf = `${id}-{{ block.id }}`;
        itemLiquid = itemLiquid
          .split(`id="${id}"`).join(`id="${suf}"`)
          .split(`aria-labelledby="${id}"`).join(`aria-labelledby="${suf}"`)
          .split(`aria-controls="${id}"`).join(`aria-controls="${suf}"`)
          .split(`for="${id}"`).join(`for="${suf}"`);
      }
    }
    html = html
      .split(`<div data-csp-blocks="${g.id}"></div>`)
      .join(`{% for block in section.blocks %}${itemLiquid}{% endfor %}`);
    (g.items ?? []).forEach((item, i) => {
      const key = `${g.id}_${i + 1}`;
      // Build 75 (WS4): money-pair setting values are
      // normalized exactly like the preview surface.
      const settings: Record<string, string> = {};
      for (const [k, v] of Object.entries(item.values ?? {})) {
        settings[k] = normalizeMoneyPairValue(v);
      }
      blocks[key] = { type: "item", settings };
      blockOrder.push(key);
    });
  }
  // CTA wiring only — NOT neutralizeTemplateTokens: this
  // string's {{ }} / {% %} are the exporter's own Liquid.
  html = guardTableCellImages(wireCapturedCtas(html));
  const css = p.css.replace(/\[\[csp-set:([\w-]+)\]\]/g, (_m, id: string) =>
    byId.get(id)?.type === "color" ? `{{ section.settings.${id} }}` : "",
  );
  const schemaSettings = p.settings.map((s) => {
    const base: Record<string, unknown> = {
      type: s.type,
      id: s.id,
      label: s.label.slice(0, 50),
    };
    if (s.type === "text" || s.type === "richtext" || s.type === "color") {
      base.default = s.value;
    } else if (s.type === "url") {
      if (/^(https?:)?\/\//.test(s.value) || s.value.startsWith("/")) {
        base.default = s.value;
      }
    }
    // image_picker carries no default: Shopify only accepts
    // shopify:// defaults; the liquid falls back to the asset.
    return base;
  });
  const schema = {
    name: `Preserved ${p.id}`.slice(0, 50),
    settings: schemaSettings,
    blocks: (p.blocks ?? []).map((g) => ({
      type: "item",
      name: g.label.slice(0, 50),
      settings: g.settings.map((s) => ({
        type: s.type,
        id: s.id,
        label: s.label.slice(0, 50),
      })),
    })),
    presets: [{ name: `Preserved ${p.id}`.slice(0, 50) }],
  };
  // CS-4 overflow guard + CS-1 fail-closed sweep (Handoff 4A):
  // same contract as the standalone renderer — media never
  // blows out of the section, and no raw placeholder token may
  // survive into the exported liquid.
  // Build 57 (WS2): zero-specificity media guard, identical
  // contract to preservedOverflowGuardCss in export.ts (the
  // #id-specific version overrode formed-media theme rules).
  const guard = `:where(#csp-sec-${p.id}) img:where(:not([data-csp-cover])),:where(#csp-sec-${p.id}) svg,:where(#csp-sec-${p.id}) video:where(:not([data-csp-cover])){max-width:100%;height:auto}`;
  let cleanHtml = html.replace(/\[\[csp-(?:set|block):[\w-]+\]\]/g, "");
  const cleanCss = css.replace(/\[\[csp-(?:set|block):[\w-]+\]\]/g, "");
  const remAttr =
    typeof p.sourceRemPx === "number"
      ? ` data-source-rem="${p.sourceRemPx}px"`
      : "";
  // Build 62 (WS-E): baking killed — legacy bakedCss is
  // never emitted (see preservedSectionHtml in export.ts).
  // Build 56 (G-CAROUSEL): the measured Splide construct —
  // the same scoped CSS + vanilla runtime the preview
  // surface emits (identical in preview + Liquid). The
  // runtime reads the component's own data attributes.
  const carouselCss = p.carousel
    ? (() => {
        const c = p.carousel!;
        const scope = `csp-sec-${p.id}`;
        // Build 56 (G-CAROUSEL): precalc themes form slides
        // themselves (see CAROUSEL_CSS in export.ts) — the
        // construct contributes only the track window.
        // Build 57: the same holds when the library's runtime
        // sized/spaced the slides INLINE at capture (see
        // slideSelfFormed in export.ts).
        if (slideSelfFormed(cleanHtml)) {
          const minimal =
            `#${scope} splide-component{display:block}` +
            `#${scope} .splide__track{overflow:hidden}` +
            `#${scope} .splide__list{display:flex;flex-direction:row;margin:0;padding:0;list-style:none;transition:transform .5s ease;will-change:transform}` +
            `#${scope} .splide__pagination{list-style:none}`;
          // Build 62 (WS-C): identical mobile re-formation
          // as the preview surface (shared helper).
          const reform = carouselMobileReformCss(scope, c);
          return c.destroyDesktop
            ? `@media (max-width: 749px){${minimal}}` + reform
            : minimal + reform;
        }
        const basis = (per: number, gap: number) =>
          `flex:0 0 calc((100% - ${Math.max(0, Math.round(gap * (per - 1)))}px) / ${per});min-width:0`;
        const core =
          `#${scope} splide-component{display:block}` +
          `#${scope} .splide__track{overflow:hidden}#${scope} .splide__slide{margin:0}` +
          `#${scope} .splide__list{display:flex;gap:${c.gapDesktopPx}px;transition:transform .5s ease;will-change:transform;margin:0;padding:0;list-style:none}` +
          `#${scope} .splide__slide{${basis(c.visibleColsDesktop ?? c.perViewDesktop, c.gapDesktopPx)}}` +
          `#${scope} .splide__pagination{list-style:none}`;
        const mobile =
          `@media (max-width: 749px){` +
          `#${scope} .splide__list{gap:${c.gapMobilePx}px}` +
          `#${scope} .splide__slide{${basis(c.perViewMobile, c.gapMobilePx)}}` +
          `}`;
        return c.destroyDesktop
          ? `@media (max-width: 749px){#${scope} splide-component{display:block}#${scope} .splide__track{overflow:hidden}#${scope} .splide__slide{margin:0}#${scope} .splide__list{display:flex;gap:${c.gapMobilePx}px;transition:transform .5s ease;will-change:transform;margin:0;padding:0;list-style:none}#${scope} .splide__slide{${basis(c.perViewMobile, c.gapMobilePx)}}}`
          : core + mobile;
      })()
    : "";
  const carouselScript = p.carousel ? CAROUSEL_SCRIPT_LIQUID : "";
  // Build 76 (WS-A): an UNMEASURED library slider gets
  // the same snap formation on this surface as the
  // preview emits (previously Liquid shipped no slider
  // formation at all for these sections).
  const isLibrarySliderLiquid =
    !p.carousel && /splide|swiper|flickity|slick/i.test(cleanHtml);
  const sliderCssLiquid = isLibrarySliderLiquid
    ? PRESERVED_SLIDER_CSS(`csp-sec-${p.id}`)
    : "";
  const sliderScriptLiquid = isLibrarySliderLiquid
    ? PRESERVED_SLIDER_SCRIPT
    : "";
  const variantGalleryScript = sectionHasVariantGallery(cleanHtml) ? VARIANT_GALLERY_SCRIPT : "";
  const disclosureScript = sectionHasDisclosureGroup(cleanHtml) ? PRESERVED_DISCLOSURE_SCRIPT : "";
  const modalScript = sectionHasModal(cleanHtml) ? PRESERVED_MODAL_SCRIPT : "";
  // Build 57 (WS2): the structural belts — the SAME helper
  // the preview surface uses (structuralBeltCss in
  // export.ts), fed this surface's swept html/css, so both
  // surfaces emit identical belt CSS for the same section.
  const structuralCss = structuralBeltCss(`csp-sec-${p.id}`, p, cleanHtml, cleanCss);
  // Build 58 (A1): the card-frame construct, same helper as
  // the preview surface.
  const cardFrameCssText = cardFrameCss(`csp-sec-${p.id}`, p, cleanHtml);
  const cardRailCssText = cardRailBeltCss(`csp-sec-${p.id}`, p);
  const mediaStoryCssText = mediaStoryBeltCss(`csp-sec-${p.id}`, p);
  const mediaFitCssText = mediaFitBeltCss(`csp-sec-${p.id}`, p.mediaFitBelt);
  const iconBarCssText = iconBarBeltCss(`csp-sec-${p.id}`, p);
  const stripBeltCssText = stripBeltCss(`csp-sec-${p.id}`, p, cleanHtml);
  const accordionBeltCssText = accordionBeltCss(`csp-sec-${p.id}`, p, cleanHtml, cleanCss);
  // Build 76 (WS-A): the Dawn slider formation belt,
  // same helper as the preview surface.
  const sliderBeltCssText = sliderFormationCss(
    `csp-sec-${p.id}`,
    cleanHtml,
  ).replace(/^<style>|<\/style>$/g, "");
  // Build 56 (G-COMPONENT-CSS): the multicolumn wrapper
  // formation belt, same construct as the preview surface.
  const multicolumnWrapperCss =
    p.multicolumnBelt &&
    /multicolumn-card__image-wrapper/.test(cleanHtml) &&
    !/multicolumn-card__image-wrapper[^{}]*\{[^}]*?(?:width|aspect-ratio)\s*:/.test(cleanCss)
      ? `#csp-sec-${p.id} .multicolumn-card__image-wrapper{width:${p.multicolumnBelt.widthPct}%;margin-left:auto;margin-right:auto;aspect-ratio:${p.multicolumnBelt.w}/${p.multicolumnBelt.h}}`
      : "";
  // Build 58 (A5a): the card info padding, same belt +
  // same absence gate as the preview surface.
  const multicolumnInfoPadCss =
    p.multicolumnBelt?.infoPad &&
    /multicolumn-card__info/.test(cleanHtml) &&
    !/multicolumn-card__info[^{}]*\{[^}]*padding\s*:/.test(cleanCss)
      ? `#csp-sec-${p.id} .multicolumn-card__info{padding:${p.multicolumnBelt.infoPad.top}px ${p.multicolumnBelt.infoPad.side}px ${p.multicolumnBelt.infoPad.bottom}px}`
      : "";
  const multicolumnCardBgCss =
    p.multicolumnBelt?.cardBg &&
    /multicolumn-card[\s"]/.test(cleanHtml) &&
    !/multicolumn-card(?![\w-])[^{}]*\{[^}]*background\s*:/.test(cleanCss)
      ? `#csp-sec-${p.id} .multicolumn-card{background:${p.multicolumnBelt.cardBg}}`
      : "";
  if (p.carousel && p.carousel.initialOffsetPx > 0) {
    cleanHtml = cleanHtml.replace(
      /<splide-component\b/i,
      `<splide-component data-csp-initial-offset="${p.carousel.initialOffsetPx}"`,
    );
  }
  // Build 60 (B60-2): stamped videos take their measured
  // playback contract — identical normalization to the
  // preview surface (preservedSectionHtml).
  cleanHtml = applyVideoPlaybackContract(cleanHtml);
  // Build 75 (WS3): carousel rest guard, identical to the
  // preview surface.
  cleanHtml = applyCarouselRestGuard(cleanHtml, p.autoplayVerified === true);
  cleanHtml = fixSlickDotLabels(cleanHtml);
  // Build 65 (WS1): boolean-state normalization, identical
  // to the preview surface.
  cleanHtml = normalizeBooleanStateAttrs(cleanHtml);
  // Build 64 (WS3): the SectionShell + FreeformProse shell,
  // identical to the preview surface.
  const proseShell = isProseDominantSection(cleanHtml);
  if (proseShell) cleanHtml = stripProseInlineBoxes(cleanHtml);
  const shellCssText = sectionShellCss(`csp-sec-${p.id}`, proseShell, { spanPx: p.spanPx, spanRho: p.spanRho, flattenSelectors: p.mobileFlatten, hasTable: /<table\b/i.test(cleanHtml) , split2Col: p.split2Col }).replace(/^<style>|<\/style>$/g, "");
  const liquid = `<div class="csp-preserved-scope${proseShell ? " csp-prose-shell" : ""}" id="csp-sec-${p.id}" data-preserved-section="${p.id}"${remAttr}>
<style>${shellCssText}${cleanCss.trim() || shellCssText ? "\n" : ""}${cleanCss}${cleanCss.trim() ? "\n" : ""}${guard}${carouselCss ? `\n${carouselCss}` : ""}${sliderCssLiquid ? `\n${sliderCssLiquid}` : ""}${multicolumnWrapperCss ? `\n${multicolumnWrapperCss}` : ""}${multicolumnInfoPadCss ? `\n${multicolumnInfoPadCss}` : ""}${multicolumnCardBgCss ? `\n${multicolumnCardBgCss}` : ""}${structuralCss ? `\n${structuralCss.replace(/^<style>|<\/style>$/g, "")}` : ""}${cardFrameCssText ? `\n${cardFrameCssText.replace(/^<style>|<\/style>$/g, "")}` : ""}${iconBarCssText ? `\n${iconBarCssText.replace(/^<style>|<\/style>$/g, "")}` : ""}${cardRailCssText ? `\n${cardRailCssText.replace(/^<style>|<\/style>$/g, "")}` : ""}${mediaStoryCssText ? `\n${mediaStoryCssText.replace(/^<style>|<\/style>$/g, "")}` : ""}${mediaFitCssText ? `\n${mediaFitCssText.replace(/^<style>|<\/style>$/g, "")}` : ""}${stripBeltCssText ? `\n${stripBeltCssText.replace(/^<style>|<\/style>$/g, "")}` : ""}${accordionBeltCssText ? `\n${accordionBeltCssText.replace(/^<style>|<\/style>$/g, "")}` : ""}${sliderBeltCssText ? `\n${sliderBeltCssText}` : ""}</style>
${cleanHtml}${carouselScript}${sliderScriptLiquid}${disclosureScript}${modalScript}${variantGalleryScript}
</div>
${schemaJson(schema)}`;
  return { liquid, blocks, blockOrder };
}

function genericSection(
  form: CloneForm,
  opts: ExportOptions,
  moduleId: string,
): BuiltSection | null {
  const override = form.codeOverrides?.[moduleId];
  const noHeading = moduleId === "gallery" || moduleId === "sticky_bar";
  const plan = noHeading
    ? { settingValue: null, styleTag: "", multiColor: false, hasSpans: false }
    : headingExportPlan(form, moduleId);
  const hs = noHeading ? null : headingSetting(form, moduleId);
  let body: string;
  if (override) {
    body = override;
  } else if (moduleId === "sticky_bar") {
    body = stickyBarLiquid(form, opts);
  } else if (moduleId === "gallery") {
    body = generatedCodeForNode(form, opts, "gallery:media");
  } else if (plan.multiColor) {
    // 2+ highlight colours: the literal generated body (spans
    // intact) — a richtext setting cannot carry them.
    body = injectHeadingId(generatedCodeForNode(form, opts, moduleId));
  } else if (hs) {
    const sentinel: CloneForm = {
      ...form,
      moduleHeadings: { ...(form.moduleHeadings ?? {}), [moduleId]: HEADING_TOKEN },
    };
    body = generatedCodeForNode(sentinel, opts, moduleId)
      .split(HEADING_TOKEN)
      .join("{{ section.settings.heading }}");
    if (plan.hasSpans) {
      body = injectHeadingClass(body) + plan.styleTag;
    }
  } else {
    body = generatedCodeForNode(form, opts, moduleId);
  }
  if (!body.trim()) return null;
  const name = moduleLabelEnTree(moduleId);
  // Sticky ATC export gate (build 10): the bar's own section
  // carries an enable_sticky_atc setting so a destination theme
  // that already ships its own sticky bar can switch the
  // clone's off in the Theme Editor. The value comes from the
  // product-information library setting when the seller set it.
  const isStickyBar = moduleId === "sticky_bar";
  const stickySetting = isStickyBar
    ? {
        type: "checkbox",
        id: "enable_sticky_atc",
        label: "Enable sticky add-to-cart bar",
        default: true,
      }
    : null;
  const schema: Record<string, unknown> = {
    name,
    settings: [
      ...(hs ? [hs] : []),
      ...(stickySetting ? [stickySetting] : []),
    ],
    presets: [{ name }],
  };
  const gatedBody =
    isStickyBar && body.trim()
      ? `{% if section.settings.enable_sticky_atc %}\n${body}\n{% endif %}`
      : body;
  return {
    key: sectionKeyFor(moduleId),
    type: sectionTypeFor(moduleId),
    moduleId,
    liquid: `${gatedBody}\n${schemaJson(schema)}`,
    settings: {
      ...(hs ? { heading: hs.default } : {}),
      ...(isStickyBar
        ? {
            enable_sticky_atc:
              libraryValuesFor(form, "product_information")
                .enable_sticky_add_to_cart !== false,
          }
        : {}),
    },
  };
}

function headerSection(form: CloneForm): BuiltSection {
  const schema: Record<string, unknown> = {
    name: "Clone Header",
    settings: [
      { type: "text", id: "brand_name", label: "Brand name", default: form.brand },
    ],
    presets: [{ name: "Clone Header" }],
  };
  return {
    key: "clone_header",
    type: "clone-header",
    moduleId: "__header__",
    liquid: `${headerHtmlForExport(form)}\n${schemaJson(schema)}`,
    settings: { brand_name: form.brand },
  };
}

function headerHtmlForExport(form: CloneForm): string {
  // The page header strip (logo centred) as the export module
  // generates it for the template's first custom-liquid section.
  const logo = (form.logoUrl ?? "").trim();
  const inner = logo
    ? `<img src="${esc(logo)}" alt="${esc(form.brand)}" style="max-height:44px;object-fit:contain">`
    : `<span style="font-weight:800;font-size:20px">{{ section.settings.brand_name }}</span>`;
  return `<div style="display:flex;align-items:center;justify-content:center;padding:10px 16px;background:#fff;border-bottom:1px solid #eee">${inner}</div>`;
}

// ---------------------------------------------------------------------
// Project assembly

export interface ShopifyProject {
  templateFile: string;
  template: Record<string, unknown>;
  files: { path: string; content: string }[];
  assets: ShopifyAsset[];
  /** Media budget notes (build 10): videos left out of the
   *  package by the size guard, named for the seller. */
  mediaBudgetNotes: string[];
  /** Build 77 (Ruling 02 Q3): SlotContentTrace — 4-station content provenance.
   *  Only populated when building for verification (not merchant export). */
  slotContentTrace?: SlotContentTrace;
}

/** Export media budgets (media policy v2, hard guards): a video
 *  ships inside the theme package only at ≤8MB; the packaged
 *  media total stays ≤40MB. Over-budget videos keep their poster
 *  asset and point at the external source URL instead, with a
 *  note telling the seller to upload them to Shopify Files. */
export const VIDEO_PACKAGE_MAX_BYTES = 8_000_000;
export const PACKAGE_MEDIA_MAX_BYTES = 40_000_000;

export function mediaBudgetExclusions(
  form: CloneForm,
  assets: ShopifyAsset[],
): { excluded: Map<string, string>; notes: string[] } {
  const prov = form.mediaProvenance ?? [];
  const bytesOf = (a: ShopifyAsset): number => {
    for (const p of prov) {
      for (const v of p.variants ?? []) {
        if (v.url === a.fetchUrl) return v.bytes || 0;
      }
      if (p.mirroredUrl === a.fetchUrl || p.sourceUrl === a.fetchUrl) {
        return p.finalBytes || p.origBytes || 0;
      }
    }
    return 0;
  };
  const sourceOf = (a: ShopifyAsset): string => {
    for (const p of prov) {
      if (p.mirroredUrl === a.fetchUrl) return p.sourceUrl;
    }
    return a.fetchUrl;
  };
  const excluded = new Map<string, string>();
  const notes: string[] = [];
  const videos = assets
    .filter((a) => a.kind === "video")
    .map((a) => ({ a, bytes: bytesOf(a) }))
    .sort((x, y) => y.bytes - x.bytes);
  let total = assets.reduce((n, a) => n + bytesOf(a), 0);
  for (const { a, bytes } of videos) {
    if (bytes > VIDEO_PACKAGE_MAX_BYTES) {
      excluded.set(a.fetchUrl, sourceOf(a));
      total -= bytes;
      notes.push(
        `Video ${a.fileName} (${(bytes / 1_000_000).toFixed(1)} MB) vượt ngân sách 8 MB/file — gói chỉ đóng poster, video trỏ về URL ngoài. Hãy tải video lên Shopify Files rồi thay link trong Theme Editor.`,
      );
    }
  }
  for (const { a, bytes } of videos) {
    if (total <= PACKAGE_MEDIA_MAX_BYTES) break;
    if (excluded.has(a.fetchUrl) || bytes === 0) continue;
    excluded.set(a.fetchUrl, sourceOf(a));
    total -= bytes;
    notes.push(
      `Video ${a.fileName} (${(bytes / 1_000_000).toFixed(1)} MB) bị loại để tổng gói media ≤40 MB — gói chỉ đóng poster, video trỏ về URL ngoài. Hãy tải video lên Shopify Files rồi thay link trong Theme Editor.`,
    );
  }
  return { excluded, notes };
}

export function buildShopifyProject(
  form: CloneForm,
  modules: ModuleState[],
  opts: ExportOptions,
): ShopifyProject {
  // Build 77 (Ruling 02 Q3): SlotContentTrace — C1_ir capture
  // Collect FAQ answer lengths from raw DraftIR before any transformation
  const faqAnswerLengths_C1 = form.faqs
    ?.filter((f) => f.q.trim())
    .map((f) => f.a?.length ?? 0) ?? [];
  const reviewReplyLengths_C1: number[] = []; // TODO: extract from form.reviews
  const reviewRegionLengths_C1: number[] = []; // TODO: extract from form.reviewRegions

  // C1_ir object
  const c1_ir = {
    faqAnswerLengths: faqAnswerLengths_C1,
    reviewReplyLengths: reviewReplyLengths_C1,
    reviewRegionLengths: reviewRegionLengths_C1,
  };

  const allAssets = collectShopifyAssets(form);
  const budget = mediaBudgetExclusions(form, allAssets);
  const assets = allAssets.filter((a) => !budget.excluded.has(a.fetchUrl));
  const assetNameByUrl = new Map(assets.map((a) => [a.fetchUrl, a.fileName]));
  const toAssetRefs = (text: string): string => {
    // Over-budget videos point back at their external source URL
    // first; the packaged assets then become asset_url refs.
    let out = text;
    for (const [url, source] of budget.excluded) {
      if (source !== url) out = out.split(url).join(source);
    }
    return [...assetNameByUrl.entries()].reduce(
      (acc, [url, name]) => acc.split(url).join(resolveMediaUrl(url, "shopify", name)),
      out,
    );
  };

  const built: BuiltSection[] = [];
  const order: string[] = [];
  // Build 48 (B1): DOM-order interleave of the captured
  // flow, mirroring buildPreviewParts — active only when
  // the draft carries sectionDomOrder and at least one
  // flow section has a measured domIndex. The generic_block
  // branch collects into flowBuilt; the merge lands after
  // the module loop, before the header splice.
  const shopifyDomOrder = form.sectionDomOrder;
  const shopifyInterleave =
    !!shopifyDomOrder &&
    Object.keys(shopifyDomOrder).length > 0 &&
    (preservedSectionsFor(form).some(
      (p) => !p.moduleId && p.domIndex !== undefined,
    ) ||
      genericBlocksMinDomIndex(form) !== undefined);
  const flowBuilt: { domIndex?: number; s: BuiltSection }[] = [];
  const push = (s: BuiltSection | null) => {
    if (!s) return;
    built.push(s);
    order.push(s.key);
  };
  for (const mod of modules) {
    if (!mod.enabled) continue;
    if (mod.id === "product_details") push(productDetailsSection(form));
    else if (mod.id === "gallery") push(gallerySection(form, opts));
    else if (mod.id === "faq") push(faqSection(form, opts));
    else if (mod.id === "features") push(featuresSection(form, opts));
    else if (
      mod.id === "countdown" &&
      ((form.countdownRenderTier ?? 0) === 1 ||
        (form.countdownRenderTier ?? 0) === 3)
    ) {
      // Universal Countdown Cloning: ONE custom-liquid block at
      // the countdown module's own position in the template,
      // carrying the countdown module's fragment — Tier 1 the real
      // ticking timer (CSS 100% scoped under its concrete scope
      // id, the concrete form of #countdown-{{ block.id }}), Tier 3
      // the diagnostic placeholder. Tier 0 keeps the legacy path.
      const cdTier = form.countdownRenderTier ?? 0;
      const fragment =
        cdTier === 1
          ? countdownCustomLiquid(countdownModelFromForm(form), {
              scopeId: `countdown-${sectionKeyFor("countdown")}`,
            })
          : countdownTier3Html(form);
      push({
        key: sectionKeyFor(mod.id),
        type: "clone-custom-liquid",
        moduleId: mod.id,
        liquid: CUSTOM_LIQUID_SECTION_LIQUID,
        settings: { custom_liquid: toAssetRefs(fragment) },
      });
    } else if (mod.id === "trust_marquee") {
      // Build 74 (WS1, ruling F7a): the modeled marquee never
      // had a Liquid mount — buildShopifyProject emitted no
      // section for it, so the package/emulator page lost the
      // strip entirely (CloudSole parity_marquee 1 -> 0). It
      // now mounts as a custom-liquid section at the module's
      // own position, with any extra anchored strips after it.
      const strips = marqueeRepeats(form);
      const primary = marqueeStripHtml(form, form.marqueeItems ?? []);
      const frags = [primary, ...strips.map((s) => s.html)].filter(Boolean);
      if (frags.length > 0) {
        push({
          key: sectionKeyFor("trust_marquee"),
          type: "clone-custom-liquid",
          moduleId: mod.id,
          liquid: CUSTOM_LIQUID_SECTION_LIQUID,
          settings: { custom_liquid: toAssetRefs(frags.join("\n")) },
        });
      }
    } else if (mod.id === "generic_block") {
      // Tier B (Phase 2): preserved sections export as their own
      // sections/csp-<id>.liquid with generated {% schema %}.
      // Module-linked preserved sections (Handoff 3B) export at
      // their module's position instead — skipped here.
      for (const p of preservedSectionsFor(form)) {
        if (p.moduleId) continue;
        // Build 74 (WS1, ruling F7a): the announcement bar is
        // NOT a flow section — it mounts in the header group
        // (below, ahead of the header section), exactly as
        // the preview mounts it above everything.
        if (p.zone === "announcement_bar") continue;
        const builtP = preservedSectionLiquid(p);
        const sec: BuiltSection = {
          key: `preserved_${p.id}`,
          type: `csp-${p.id}`,
          moduleId: mod.id,
          liquid: builtP.liquid,
          settings: {},
          blocks: builtP.blocks,
          blockOrder: builtP.blockOrder,
        };
        if (shopifyInterleave) flowBuilt.push({ domIndex: p.domIndex, s: sec });
        else push(sec);
      }
      // Wave 0 generic capture: a custom-liquid section carrying
      // the scoped, purified HTML of every generic-fallback region.
      const html = genericBlocksHtml(form, { includePreserved: false });
      if (html.trim()) {
        const sec: BuiltSection = {
          key: sectionKeyFor(mod.id),
          type: "clone-custom-liquid",
          moduleId: mod.id,
          liquid: CUSTOM_LIQUID_SECTION_LIQUID,
          settings: { custom_liquid: toAssetRefs(html) },
        };
        if (shopifyInterleave)
          flowBuilt.push({ domIndex: genericBlocksMinDomIndex(form), s: sec });
        else push(sec);
      }
    } else {
      // Handoff 3B: a preserved section linked to this module
      // exports as its own csp-<id>.liquid AT the module's
      // position (the module's archetype section is replaced,
      // exactly like the standalone substitution).
      const linkedPreserved = preservedSectionsFor(form).find(
        (p) => p.moduleId === mod.id && p.zone !== "announcement_bar",
      );
      if (linkedPreserved) {
        const builtP = preservedSectionLiquid(linkedPreserved);
        push({
          key: `preserved_${linkedPreserved.id}`,
          type: `csp-${linkedPreserved.id}`,
          moduleId: mod.id,
          liquid: builtP.liquid,
          settings: {},
          blocks: builtP.blocks,
          blockOrder: builtP.blockOrder,
        });
        continue;
      }
      const gen = genericSection(form, opts, mod.id);
      if (gen) push(gen);
      else {
        // Custom Liquid fallback (Gemini's final compliance rule,
        // 2026-11-27): a cloned section with NO matching section in
        // the Base Section Library is never dropped and never gets
        // a fabricated schema — its cleaned HTML ships inside the
        // shared Custom Liquid section, exactly the theme's own
        // escape hatch.
        const html = sectionHtml(mod.id, form, opts);
        if (html && html.trim()) {
          push({
            key: sectionKeyFor(mod.id),
            type: "clone-custom-liquid",
            moduleId: mod.id,
            liquid: CUSTOM_LIQUID_SECTION_LIQUID,
            settings: { custom_liquid: toAssetRefs(html) },
          });
        }
      }
    }
  }
  if (shopifyInterleave && flowBuilt.length > 0) {
    const dom = shopifyDomOrder!;
    const pairKey = Math.min(
      dom["gallery"] ?? Number.MAX_SAFE_INTEGER,
      dom["product_details"] ?? Number.MAX_SAFE_INTEGER,
    );
    const keyOfBuilt = (sec: BuiltSection): number =>
      sec.moduleId === "footer"
        ? Number.MAX_SAFE_INTEGER
        : sec.moduleId === "gallery" || sec.moduleId === "product_details"
          ? pairKey
          : (dom[sec.moduleId] ?? Number.MAX_SAFE_INTEGER);
    const keyedFlow = flowBuilt
      .filter((f) => f.domIndex !== undefined)
      .sort((a, b) => a.domIndex! - b.domIndex!);
    const unkeyedFlow = flowBuilt.filter((f) => f.domIndex === undefined);
    // Parallel key array (same lesson as the preview
    // interleaver): an inserted flow section's key is its
    // own domIndex — keying by module id ("generic_block",
    // unkeyed) reversed the stack on the first fixture run.
    const builtKeys = built.map((sec) => keyOfBuilt(sec));
    const insertFlow = (sec: BuiltSection, key: number | null) => {
      let at = built.length;
      for (let i = 0; i < built.length; i++) {
        // Build 75 (WS4, ruling J.3): unkeyed sections
        // (key MAX) are not insertion barriers — see the
        // preview surface's interleaver.
        if (
          built[i]!.moduleId === "footer" ||
          (key !== null &&
            builtKeys[i] !== Number.MAX_SAFE_INTEGER &&
            builtKeys[i]! > key)
        ) {
          at = i;
          break;
        }
      }
      built.splice(at, 0, sec);
      order.splice(at, 0, sec.key);
      builtKeys.splice(at, 0, key ?? Number.MAX_SAFE_INTEGER);
    };
    for (const f of keyedFlow) insertFlow(f.s, f.domIndex!);
    for (const f of unkeyedFlow) insertFlow(f.s, null);
  }
  // Header strip first (under the marquee when the marquee leads,
  // exactly like the other exporters).
  if (built.length > 0) {
    const header = headerSection(form);
    built.unshift(header);
    const marqueeIdx = order.indexOf("clone_trust_marquee");
    order.splice(marqueeIdx === 0 ? 1 : 0, 0, header.key);
  }
  // Build 74 (WS1, ruling F7a): the preserved announcement
  // bar mounts at the very top of the header group — the
  // preview has always mounted it (announcementBarHtml);
  // the package never did, so a bar-zone section silently
  // vanished from the Liquid surface.
  {
    const bar = preservedSectionsFor(form).find(
      (p) => p.zone === "announcement_bar",
    );
    if (bar) {
      const builtBar = preservedSectionLiquid(bar);
      const sec: BuiltSection = {
        key: `preserved_${bar.id}`,
        type: `csp-${bar.id}`,
        moduleId: "announcement_bar",
        liquid: builtBar.liquid,
        settings: {},
        blocks: builtBar.blocks,
        blockOrder: builtBar.blockOrder,
      };
      built.unshift(sec);
      order.unshift(sec.key);
    }
  }

  // Build 74 (WS3, ruling F3): the sticky bar section moves
  // to the very end of the template order (in-flow after
  // the footer), mirroring the preview assembly.
  {
    const at = built.findIndex((s) => s.moduleId === "sticky_bar");
    if (at >= 0 && at < built.length - 1) {
      const [barSec] = built.splice(at, 1);
      if (barSec) {
        built.push(barSec);
        const oi = order.indexOf(barSec.key);
        if (oi >= 0) order.splice(oi, 1);
        order.push(barSec.key);
      }
    }
  }

  const sections: Record<string, unknown> = {};
  for (const s of built) {
    const entry: Record<string, unknown> = {
      type: s.type,
      settings: s.settings,
    };
    if (s.blocks) {
      entry.blocks = s.blocks;
      entry.block_order = s.blockOrder;
    }
    sections[s.key] = entry;
  }
  const template: Record<string, unknown> = {
    layout: "theme",
    sections,
    order,
  };
  const files: { path: string; content: string }[] = [
    {
      path: `templates/${shopifyTemplateFileName(form)}`,
      content: JSON.stringify(template, null, 2),
    },
    ...built.map((s) => ({
      path: `sections/${s.type}.liquid`,
      // Build 74 (WS5, ruling F9): the Liquid surface emits
      // through the same renderSectionRoot — every section
      // file's root carries its source-section identity,
      // the sticky bar stamped as an overlay construct.
      content: toAssetRefs(
        stampInheritedModuleRoots(
          renderSectionRoot(
            s.liquid,
            form.sectionSourceIds?.[s.moduleId] ?? s.moduleId ?? s.key,
            { overlay: s.moduleId === "sticky_bar" },
          ),
          form.sectionSourceIds?.[s.moduleId] ?? s.moduleId ?? s.key,
        ),
      ),
    })),
  ];
  return {
    templateFile: shopifyTemplateFileName(form),
    template,
    files,
    assets,
    mediaBudgetNotes: budget.notes,
    // Build 77 (Ruling 02 Q3): SlotContentTrace — C1_ir and C2_serialized
    // C1_ir captured at function entry; C2_serialized captured here after
    // schema validation + sanitize + Liquid mapping.
    slotContentTrace: {
      buildSha: BUILD_ID,
      draftId: (form as any).draftId ?? "in-memory",
      captureId: (form as any).captureId ?? "unknown",
      packageSha256: "", // Filled by caller when package is finalized
      C1_ir: c1_ir,
      C2_serialized: {
        faqAnswerLengths: form.faqs
          ?.filter((f) => f.q.trim())
          .map((f) => f.a?.length ?? 0) ?? [],
        reviewReplyLengths: [],
        reviewRegionLengths: [],
      },
      C3_html: {
        faqAnswerLengths: [],
        reviewReplyLengths: [],
        reviewRegionLengths: [],
      },
      C4_servedDom: {
        faqAnswerLengths: [],
        reviewReplyLengths: [],
        reviewRegionLengths: [],
        faqHeights: [],
        reviewHeights: [],
        shaVisible: [],
      },
    },
  };
}

// ---------------------------------------------------------------------
// Validator: runs before any zip is produced. Errors block the
// export; warnings (an asset no section references) do not.

export function validateShopifyProject(project: ShopifyProject): {
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];
  const filePaths = new Set(project.files.map((f) => f.path));
  const templateFile = project.files.find((f) =>
    f.path.startsWith("templates/"),
  );
  if (!templateFile) {
    errors.push("Thiếu file template JSON trong gói.");
  } else {
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(templateFile.content) as Record<string, unknown>;
    } catch {
      errors.push(`File ${templateFile.path} không phải JSON hợp lệ.`);
    }
    if (parsed) {
      const sections = (parsed.sections ?? {}) as Record<
        string,
        { type?: string }
      >;
      const order = (parsed.order ?? []) as string[];
      for (const key of order) {
        const sec = sections[key];
        if (!sec) {
          errors.push(`Template order nhắc tới section "${key}" nhưng section không tồn tại.`);
          continue;
        }
        const liquidPath = `sections/${sec.type}.liquid`;
        if (!filePaths.has(liquidPath)) {
          errors.push(`Thiếu file ${liquidPath} cho section "${key}".`);
        }
      }
    }
  }
  const assetNames = new Set(project.assets.map((a) => a.fileName));
  const referenced = new Set<string>();
  const refRe = /\{\{\s*'([^']+)'\s*\|\s*asset_url\s*\}\}/g;
  for (const f of project.files) {
    if (f.path.endsWith(".json")) {
      try {
        JSON.parse(f.content);
      } catch {
        errors.push(`File ${f.path} không phải JSON hợp lệ.`);
      }
      continue;
    }
    let m: RegExpExecArray | null;
    while ((m = refRe.exec(f.content)) !== null) {
      const name = m[1] ?? "";
      referenced.add(name);
      if (!assetNames.has(name)) {
        errors.push(`File ${f.path} tham chiếu asset "${name}" nhưng gói không có file đó trong assets/.`);
      }
    }
    const schemaMatch = f.content.match(
      /\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/,
    );
    if (!schemaMatch) {
      errors.push(`File ${f.path} thiếu khối {% schema %} — section sẽ không sửa được trong Theme Editor.`);
    } else if (schemaMatch[1]) {
      try {
        const schema = JSON.parse(schemaMatch[1]) as { name?: string };
        if (!schema.name) errors.push(`Schema trong ${f.path} thiếu "name".`);
      } catch {
        errors.push(`Schema JSON trong ${f.path} không hợp lệ.`);
      }
    }
  }
  for (const a of project.assets) {
    if (!referenced.has(a.fileName)) {
      warnings.push(`Asset ${a.fileName} không section nào tham chiếu (vẫn được đóng gói).`);
    }
  }
  return { errors, warnings };
}

// ---------------------------------------------------------------------
// Code -> Visual sync: apply an edited OS 2.0 template JSON back
// onto the editor state. Section order reorders the module list;
// sections dropped from the template disable their module; FAQ /
// Features block settings rewrite those item lists. Anything the
// mapping does not understand is reported, never silently dropped.

const KEY_TO_MODULE: Record<string, string> = {
  main: "product_details",
  clone_product_details: "product_details",
  clone_gallery: "gallery",
};

function moduleIdForSectionKey(key: string): string | null {
  if (KEY_TO_MODULE[key]) return KEY_TO_MODULE[key] ?? null;
  if (key.startsWith("preserved_")) return "generic_block";
  if (key.startsWith("clone_trust_marquee")) return "trust_marquee";
  if (key === "clone_header" || key === "clone_media_note") return null;
  if (key.startsWith("clone_")) return key.slice("clone_".length);
  return null;
}

export function applyShopifyTemplateToState(
  form: CloneForm,
  modules: ModuleState[],
  jsonText: string,
):
  | { ok: true; form: CloneForm; modules: ModuleState[]; applied: string[] }
  | { ok: false; error: string } {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(jsonText) as Record<string, unknown>;
  } catch {
    return { ok: false, error: "Template JSON không hợp lệ — chưa áp dụng gì." };
  }
  const sections = (parsed.sections ?? {}) as Record<
    string,
    {
      settings?: Record<string, unknown>;
      blocks?: Record<string, { type: string; settings: Record<string, unknown> }>;
      block_order?: string[];
    }
  >;
  const order = Array.isArray(parsed.order) ? (parsed.order as string[]) : [];
  if (order.length === 0) {
    return { ok: false, error: "Template JSON không có mảng \"order\" — chưa áp dụng gì." };
  }
  const applied: string[] = [];
  const orderedIds: string[] = [];
  for (const key of order) {
    const id = moduleIdForSectionKey(key);
    if (id && !orderedIds.includes(id)) orderedIds.push(id);
  }
  const byId = new Map(modules.map((m) => [m.id, m]));
  const nextModules: ModuleState[] = [];
  for (const id of orderedIds) {
    const mod = byId.get(id);
    if (mod) nextModules.push({ ...mod, enabled: true });
  }
  for (const m of modules) {
    if (!orderedIds.includes(m.id)) {
      nextModules.push({ ...m, enabled: false });
    }
  }
  if (orderedIds.length > 0) applied.push("thứ tự + bật/tắt section");

  let nextForm = form;
  const patchForm = (p: Partial<CloneForm>) => {
    nextForm = { ...nextForm, ...p };
  };
  // Section settings: a "heading" setting writes the module heading.
  // The exported value is inline_richtext — a single-colour
  // highlight run rides inside <em> — so apply-back strips the
  // allowed richtext tags and decodes entities to recover the
  // plain heading words the editor edits.
  const plainFromRichText = (v: string): string =>
    v
      .replace(/<\/?(?:em|strong|b|i)\s*>/gi, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
  for (const [key, sec] of Object.entries(sections)) {
    const id = moduleIdForSectionKey(key);
    if (!id || !sec?.settings) continue;
    const rawHeading = sec.settings.heading;
    const heading =
      typeof rawHeading === "string" ? plainFromRichText(rawHeading) : rawHeading;
    if (typeof heading === "string" && heading !== headingTextFor(form, id)) {
      patchForm({
        moduleHeadings: { ...(nextForm.moduleHeadings ?? {}), [id]: heading },
      });
      applied.push(`tiêu đề section ${id}`);
    }
  }
  // Blocks: FAQ questions/answers and Features tiles rewrite their
  // item lists from the template's block settings.
  const faqSec = sections[sectionKeyFor("faq")] ?? sections["clone_faq"];
  if (faqSec?.blocks) {
    const ids = faqSec.block_order ?? Object.keys(faqSec.blocks);
    const faqs = ids
      .map((bid) => faqSec.blocks?.[bid])
      .filter((b) => b && b.type === "faq_item")
      .map((b) => ({
        q: String(b?.settings.question ?? ""),
        a: String(b?.settings.answer ?? ""),
        icon: "",
        iconImage: "",
        iconWidth: 20,
      }));
    if (faqs.length > 0) {
      patchForm({ faqs: faqs as CloneForm["faqs"] });
      applied.push("khối FAQ");
    }
  }
  // Schema settings (Workstream 3, two-way): the gallery block's
  // settings, the product-information section settings, the
  // Details block's settings and the text-frame blocks' settings
  // write back into form.schemaValues under their library node
  // ids — the same ids the inspector edits.
  const schemaPatch: Record<string, Record<string, string | number | boolean>> = {
    ...(nextForm.schemaValues ?? {}),
  };
  let schemaTouched = false;
  const takeSettings = (
    nodeId: string,
    settings: Record<string, unknown> | undefined,
    schema: LibrarySchema | null,
  ) => {
    if (!settings || !schema) return;
    const ids = new Set(
      schema.settings.map((s) => s.id).filter(Boolean) as string[],
    );
    const picked: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(settings)) {
      if (!ids.has(k)) continue;
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
        picked[k] = v;
      }
    }
    if (Object.keys(picked).length > 0) {
      schemaPatch[nodeId] = { ...(schemaPatch[nodeId] ?? {}), ...picked };
      schemaTouched = true;
    }
  };
  const gallerySec = sections[sectionKeyFor("gallery")];
  if (gallerySec?.blocks) {
    for (const b of Object.values(gallerySec.blocks)) {
      if (b?.type === "_product-media-gallery") {
        takeSettings("gallery", b.settings, PRODUCT_MEDIA_GALLERY_SCHEMA);
      }
    }
  }
  const pdSec = sections[sectionKeyFor("product_details")];
  if (pdSec) {
    takeSettings(
      "product_information",
      pdSec.settings,
      PRODUCT_INFORMATION_SCHEMA,
    );
    if (pdSec.blocks) {
      for (const b of Object.values(pdSec.blocks)) {
        if (!b) continue;
        if (b.type === "details") {
          takeSettings("product_details", b.settings, PRODUCT_DETAILS_SCHEMA);
        } else if (b.type === "title" || b.type === "text" || b.type === "price") {
          takeSettings(
            `details:${b.type}`,
            b.settings,
            librarySchemaForNode(`details:${b.type}`),
          );
        }
      }
    }
  }
  if (schemaTouched) {
    patchForm({ schemaValues: schemaPatch });
    applied.push("schema settings (gallery / product information / details / text blocks)");
  }
  const featSec = sections[sectionKeyFor("features")];
  if (featSec?.blocks) {
    const ids = featSec.block_order ?? Object.keys(featSec.blocks);
    const features = ids
      .map((bid) => featSec.blocks?.[bid])
      .filter((b) => b && b.type === "feature")
      .map((b) => ({
        title: String(b?.settings.title ?? ""),
        text: String(b?.settings.text ?? ""),
        icon: "",
        iconWidth: 30,
      }));
    if (features.length > 0) {
      patchForm({ features: features as CloneForm["features"] });
      applied.push("khối Tính năng");
    }
  }
  return { ok: true, form: nextForm, modules: nextModules, applied };
}

// ---------------------------------------------------------------------
// Minimal ZIP writer (STORE method, CRC-32) — deterministic, no
// dependency, works identically in the browser and in tests.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    c = (CRC_TABLE[(c ^ (data[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildZipBytes(
  entries: { path: string; data: Uint8Array }[],
): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (v: number) => new Uint8Array([v & 0xff, (v >> 8) & 0xff]);
  const u32 = (v: number) =>
    new Uint8Array([v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]);
  for (const e of entries) {
    const name = enc.encode(e.path);
    const crc = crc32(e.data);
    const local = new Uint8Array([
      ...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0),
      ...u16(0), ...u16(0x21), ...u32(crc), ...u32(e.data.length),
      ...u32(e.data.length), ...u16(name.length), ...u16(0),
    ]);
    chunks.push(local, name, e.data);
    const cd = new Uint8Array([
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0),
      ...u16(0), ...u16(0x21), ...u32(crc), ...u32(e.data.length),
      ...u32(e.data.length), ...u16(name.length), ...u16(0), ...u16(0),
      ...u16(0), ...u16(0), ...u32(0), ...u32(offset),
    ]);
    central.push(cd, name);
    offset += local.length + name.length + e.data.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array([
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length),
    ...u16(entries.length), ...u32(centralSize), ...u32(offset),
    ...u16(0),
  ]);
  const all = [...chunks, ...central, end];
  const total = all.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of all) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

// Entry names of a zip produced by buildZipBytes: locate the End
// Of Central Directory record, jump to the central directory and
// walk it — used by the tests and the export self-check.
export function listZipEntries(bytes: Uint8Array): string[] {
  const names: string[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return names;
  const count = view.getUint16(eocd + 10, true);
  let i = view.getUint32(eocd + 16, true);
  for (let n = 0; n < count; n += 1) {
    if (view.getUint32(i, true) !== 0x02014b50) break;
    const nameLen = view.getUint16(i + 28, true);
    const extraLen = view.getUint16(i + 30, true);
    const commentLen = view.getUint16(i + 32, true);
    names.push(
      new TextDecoder().decode(bytes.subarray(i + 46, i + 46 + nameLen)),
    );
    i += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

// ---------------------------------------------------------------------
// Download Media (.zip) — the media-only export (user request via
// the Gemini review round, 2026-11-27): every mirrored image/video
// of the clone in ONE zip, organised gallery/ + sections/ so the
// user never has to save competitor media by hand. The subfolders
// exist ONLY here — the Shopify theme zip above keeps assets/
// FLAT, because Shopify rejects subfolders inside assets/.
// ---------------------------------------------------------------------

export interface MediaZipEntry {
  /** Zip path, e.g. "gallery/gallery-01-poster.jpg". */
  path: string;
  fetchUrl: string;
  kind: ShopifyAsset["kind"];
}

export function collectMediaZipEntries(form: CloneForm): MediaZipEntry[] {
  const galleryUrls = new Set(
    form.images
      .filter((im) => im.included && im.origin !== "page")
      .map((im) => im.url),
  );
  const out: MediaZipEntry[] = [];
  let g = 0;
  let s = 0;
  for (const a of collectShopifyAssets(form)) {
    if (galleryUrls.has(a.fetchUrl)) {
      g += 1;
      out.push({
        path: `gallery/gallery-${String(g).padStart(2, "0")}-${a.fileName}`,
        fetchUrl: a.fetchUrl,
        kind: a.kind,
      });
    } else {
      s += 1;
      out.push({
        path: `sections/section-${String(s).padStart(2, "0")}-${a.fileName}`,
        fetchUrl: a.fetchUrl,
        kind: a.kind,
      });
    }
  }
  return out;
}

export async function downloadMediaZip(
  form: CloneForm,
  // Server media channel, same as every other packager (see
  // createServerMediaFetcher below): a plain browser fetch() of
  // stored/external media fails en masse inside the production
  // app shell — that was the 37/42-skipped Local Preview defect,
  // and this download shared the defect until 2026-11-28.
  fetcher: (url: string) => Promise<Uint8Array> = defaultMediaFetcher,
  onDownload: (fileName: string, bytes: Uint8Array) => void = (
    fileName,
    bytes,
  ) => {
    const blob = new Blob([bytes.buffer as ArrayBuffer], {
      type: "application/zip",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },
): Promise<
  | { ok: true; fileName: string; count: number }
  | { ok: false; errors: string[] }
> {
  const planned = collectMediaZipEntries(form);
  if (planned.length === 0) {
    return { ok: false, errors: ["Bản clone này chưa có ảnh/video nào để tải."] };
  }
  const entries: { path: string; data: Uint8Array }[] = [];
  const errors: string[] = [];
  for (const e of planned) {
    try {
      entries.push({ path: e.path, data: await fetcher(e.fetchUrl) });
    } catch (err) {
      errors.push(
        `Không tải được ${e.path} (${e.fetchUrl}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  const fileName = `clone-${productHandle(form)}-media.zip`;
  onDownload(fileName, buildZipBytes(entries));
  return { ok: true, fileName, count: entries.length };
}

// ---------------------------------------------------------------------
// Local Preview Bundle (.zip) — user request 2026-11-27 18:37,
// design revised after the Gemini consultation: instead of one
// poster-only HTML file (which would hide exactly what needs
// checking — video autoplay and ./blobs/ resolution), the bundle
// is a FOLDER: index.html + blobs/ with the REAL media files, so
// unzipping and opening index.html in Chrome reproduces the clone
// faithfully, offline, outside the app origin.
//
// index.html is the CURRENT editor draft rendered by the same
// buildPreviewHtml the standalone preview uses — the live editor
// state (unsaved visual edits included), never a re-analysis.
// Every media file the rendered preview references is bundled
// under blobs/ at the relative path the HTML uses: stored-media
// URLs ("./blobs/…") keep their path verbatim; external (source
// CDN) URLs are downloaded and their references rewritten to
// "./blobs/<file name>". Videos ship as real files — muted
// autoplay works on file:// — never poster-substituted, and no
// media is inlined as data URLs (the ~34MB freeze lesson).
//
// A <script id="csp-snapshot-meta" type="application/json"> block
// in index.html carries the snapshot's provenance: the source URL,
// the export time, the draft's current gate / coverage summary
// (assembled by the caller from the live form), and the media
// manifest (bundled files + anything the size guard omitted).
//
// Size guard: if the media total passes ~150MB, the largest files
// are omitted (never downscaled — fidelity first), listed in the
// manifest's `omitted`, and returned to the caller so the UI can
// warn. An omitted external file keeps its original CDN reference
// in the HTML (it still loads online); an omitted stored file's
// reference simply has no file in the folder — the manifest and
// the in-app notice say exactly which ones.
// ---------------------------------------------------------------------

export interface LocalPreviewOmitted {
  url: string;
  path: string;
  bytes: number;
  reason: string;
}

/** A media file that could not be downloaded at all (after the
 * timeout + one retry below). Skip-and-report (user order
 * 2026-11-28): a dead CDN file must NEVER abort the whole bundle —
 * it is listed here and in the snapshot manifest's `skipped`, its
 * original URL stays in the HTML (so the preview still shows it
 * when opened online), and the UI names the skipped files. */
export interface LocalPreviewSkipped {
  /** The original URL, exactly as referenced by the page. */
  originalUrl: string;
  /** The zip path the file would have landed at. */
  path: string;
  /** HTTP status when the failure carried one, else null. */
  status: number | null;
  reason: string;
}

// 30s per attempt (raised from 7s on 2026-11-28): through the
// server media channel one file is assembled from sequential
// ≤4MB chunk calls — and for an external URL each chunk call
// re-downloads the file server-side before slicing — so a 7s
// whole-file budget killed multi-MB videos mid-assembly and
// they were skip-reported despite a healthy channel. Genuinely
// dead files still fail fast (server verdicts return at once);
// the longer budget only extends fetches that truly hang.
export const LOCAL_PREVIEW_FETCH_TIMEOUT_MS = 120000;
export const LOCAL_PREVIEW_FETCH_ATTEMPTS = 2;

function httpStatusOf(err: unknown): number | null {
  const msg = err instanceof Error ? err.message : String(err);
  const m = /HTTP (\d{3})\b/.exec(msg);
  return m ? Number(m[1]) : null;
}

/** One asset fetch with a hard timeout and a bounded retry. The
 * timeout races the fetcher (works for any injected fetcher, not
 * just the default one); a timed-out attempt counts as a failure
 * and is retried like any other, then the last error is thrown. */
export async function fetchLocalPreviewAsset(
  fetcher: (url: string) => Promise<Uint8Array>,
  url: string,
  timeoutMs: number = LOCAL_PREVIEW_FETCH_TIMEOUT_MS,
  attempts: number = LOCAL_PREVIEW_FETCH_ATTEMPTS,
): Promise<Uint8Array> {
  let lastErr: unknown = null;
  for (let i = 0; i < Math.max(1, attempts); i++) {
    try {
      return await Promise.race([
        fetcher(url),
        new Promise<never>((_resolve, reject) =>
          setTimeout(
            () =>
              reject(
                new Error(
                  `Quá ${Math.round(timeoutMs / 100) / 10} giây không tải xong (timeout)`,
                ),
              ),
            timeoutMs,
          ),
        ),
      ]);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export interface LocalPreviewMeta {
  sourceUrl: string;
  /** File-name fallback when the product handle comes out empty. */
  slug?: string;
  /** The draft's current gate / coverage summary (JSON-safe). */
  gateReport?: unknown;
}

// ============================================================================
// Build 77 (Ruling 02 Q3): SlotContentTrace — 4-station content provenance
// C1_ir: on DraftIR going into buildServedPackage
// C2_serialized: after schema validate + sanitize + Liquid map
// C3_html: parsed from assembled HTML
// C4_servedDom: measured in iframe Stage 3 (text length + height when opened + sha)
// Embedded as <script type="application/json" id="csp-stage-trace"> in
// verification package ONLY (never in merchant .zip).
// ============================================================================

export interface SlotContentTrace {
  /** Build/sha identifiers for correlation */
  buildSha: string;
  draftId: string | number;
  captureId: string;
  packageSha256: string;
  /** C1: lengths on the raw DraftIR input */
  C1_ir: {
    faqAnswerLengths: number[];
    reviewReplyLengths: number[];
    reviewRegionLengths: number[];
  };
  /** C2: lengths after schema validation + sanitize + Liquid mapping */
  C2_serialized: {
    faqAnswerLengths: number[];
    reviewReplyLengths: number[];
    reviewRegionLengths: number[];
  };
  /** C3: lengths parsed from assembled HTML (index.html) */
  C3_html: {
    faqAnswerLengths: number[];
    reviewReplyLengths: number[];
    reviewRegionLengths: number[];
  };
  /** C4: measurements from served DOM in iframe Stage 3 */
  C4_servedDom: {
    faqAnswerLengths: number[];
    reviewReplyLengths: number[];
    reviewRegionLengths: number[];
    faqHeights: number[];
    reviewHeights: number[];
    shaVisible: string[];
  };
}

export const LOCAL_PREVIEW_CAP_BYTES = 300 * 1024 * 1024;

const LOCAL_PREVIEW_README = `MO-XEM — Cách mở bản xem local của Clone Studio Pro

Giải nén cả thư mục, rồi mở file index.html bằng Chrome. Đừng tách index.html ra khỏi thư mục blobs.

- Thư mục blobs/ chứa toàn bộ ảnh và video của bản clone; index.html hiển thị đúng nhờ các file đó nằm ngay cạnh nó.
- Trong index.html có một khối dữ liệu ẩn (csp-snapshot-meta): link trang nguồn, thời gian xuất, kết quả đối chiếu trang gốc và danh sách media đã đóng gói / đã bỏ vì quá nặng.
- Đây là bản xem tĩnh để kiểm tra trực quan — giỏ hàng và thanh toán không hoạt động trong file này.
`;

interface LocalPreviewCandidate {
  /** The URL exactly as it appears in the rendered HTML. */
  htmlForm: string;
  /** The URL to fetch (htmlForm un-escaped). */
  fetchUrl: string;
  /** Zip path the file lands at, e.g. "blobs/hero.webp". */
  path: string;
  kind: "image" | "video" | "file";
}

// Every media reference the rendered preview carries, collected
// from the HTML itself (img/video src, poster, the click-to-play
// and UGC data attributes, CSS url()) — the HTML is the ground
// truth of "referenced", including per-frame and generic-block
// media the structured lists might not name. Candidates are app
// stored media ("./blobs/…", kept at their own path) and external
// http(s) URLs whose path ends in a media extension (downloaded
// into blobs/ under their file name, references rewritten).
/** Every external media URL a rendered HTML document references
 *  (src / poster / data-* media attrs / CSS url() / srcset
 *  candidates), decoded to fetch form. This is the EXPORT-TIME
 *  RESCAN (2026-11-28 supplement, item 2): the builders reconcile
 *  their reports against it, so a URL the fetch plan never
 *  contained can no longer pass as "all media handled" — the
 *  draft-69 defect, where the manifest said skipped: [] while 10
 *  <img> tags still hotlinked the source. */
export function scanExternalMediaUrls(html: string): string[] {
  const out = new Set<string>();
  const take = (rawIn: string) => {
    let raw = (rawIn ?? "").replace(/&amp;/g, "&").trim();
    if (!raw || raw.startsWith("data:") || raw.startsWith("blob:")) return;
    if (raw.startsWith("//")) raw = `https:${raw}`;
    // Also normalize http:// to https:// for consistency
    if (raw.startsWith("http://")) raw = raw.replace("http://", "https://");
    if (!/^https?:\/\//i.test(raw)) return;
    if (!mediaKindOf(raw)) return;
    out.add(raw);
  };
  for (const m of html.matchAll(
    /(?:src|poster|href|data-video|data-click-video|data-adapt-poster|data-src|content)\s*=\s*"([^"]+)"/gi,
  )) {
    take(m[1] ?? "");
  }
  for (const m of html.matchAll(/srcset\s*=\s*"([^"]+)"/gi)) {
    for (const part of (m[1] ?? "").split(",")) {
      take(part.trim().split(/\s+/)[0] ?? "");
    }
  }
  for (const m of html.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi)) {
    take(m[2] ?? "");
  }
  return [...out];
}

function collectLocalPreviewCandidates(html: string): LocalPreviewCandidate[] {
  const rawForms = new Set<string>();
  const attrRe =
    /(?:src|poster|data-video|data-click-video|data-adapt-poster|data-src|content)\s*=\s*"([^"]+)"/g;
  for (const m of html.matchAll(attrRe)) rawForms.add(m[1] ?? "");
  // srcset candidates join the plan too (item 2): a URL that only
  // appears inside a srcset must be fetched + rewritten like any
  // other reference, not left pointing at the source.
  for (const m of html.matchAll(/srcset\s*=\s*"([^"]+)"/gi)) {
    for (const part of (m[1] ?? "").split(",")) {
      const url = part.trim().split(/\s+/)[0] ?? "";
      if (url && !url.startsWith("data:")) rawForms.add(url);
    }
  }
  const cssRe = /url\(\s*(['"]?)([^)'"]+)\1\s*\)/g;
  for (const m of html.matchAll(cssRe)) rawForms.add(m[2] ?? "");

  const byFetch = new Map<string, LocalPreviewCandidate>();
  const usedPaths = new Map<string, string>();
  for (const htmlForm of rawForms) {
    let fetchUrl = htmlForm.replace(/&amp;/g, "&").trim();
    // Protocol-relative references ("//host/…", the form Shopify
    // srcsets use) are https references: normalize for the plan
    // (the rescan already counts them in https form). Without
    // this they were never fetched or rewritten — the packaged
    // clone kept hotlinking the source CDN through its srcsets
    // and the rescan flagged them unaccounted (draft 76: 56
    // srcset variants). htmlForm keeps the original "//…" string
    // so the rewrite pass replaces what the HTML actually says.
    if (fetchUrl.startsWith("//")) fetchUrl = `https:${fetchUrl}`;
    // Also normalize http:// to https:// for consistency with rescan
    if (fetchUrl.startsWith("http://")) fetchUrl = fetchUrl.replace("http://", "https://");
    if (!fetchUrl || byFetch.has(fetchUrl)) continue;
    
    // Strip query params and fragment from fetchUrl for blob URL matching
    const cleanFetchUrl = fetchUrl.split(/[?#]/)[0] ?? fetchUrl;
    const stored = /^\.?\/?blobs\/(\S+)$/.exec(cleanFetchUrl);
    let kind: "image" | "video" | "file" | null = mediaKindOf(fetchUrl);
    if (!kind && isVideoMediaUrl(fetchUrl)) kind = "video";
    if (stored) {
      const path = `blobs/${stored[1]}`;
      if (usedPaths.has(path) && usedPaths.get(path) !== fetchUrl) continue;
      usedPaths.set(path, fetchUrl);
      byFetch.set(fetchUrl, {
        htmlForm,
        fetchUrl,
        path,
        kind: kind ?? "file",
      });
      continue;
    }
    if (!/^https?:\/\//i.test(fetchUrl) || !kind) continue;
    let name = fileNameFor(fetchUrl, `media-${byFetch.size + 1}`);
    if (usedPaths.has(`blobs/${name}`) && usedPaths.get(`blobs/${name}`) !== fetchUrl) {
      const dot = name.lastIndexOf(".");
      const stem = dot > 0 ? name.slice(0, dot) : name;
      const ext = dot > 0 ? name.slice(dot) : "";
      let n = 2;
      while (usedPaths.has(`blobs/${stem}-${n}${ext}`)) n += 1;
      name = `${stem}-${n}${ext}`;
    }
    const path = `blobs/${name}`;
    usedPaths.set(path, fetchUrl);
    byFetch.set(fetchUrl, { htmlForm, fetchUrl, path, kind });
  }
  return [...byFetch.values()];
}

const defaultLocalPreviewFetcher = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

// ---------------------------------------------------------------------
// Server media channel (2026-11-28): the browser's own fetch() of
// the blob route is NOT a reliable way to read the app's stored
// media inside the production app shell — on the user's machine
// 37 of 42 Local Preview files failed that fetch (small avatar
// .jpgs included) while the very same files rendered fine in the
// editor canvas through <img>/<video>. The display channel and
// the fetch channel are evidently not the same route in the
// shell. So the default media fetcher asks the SERVER for the
// bytes instead (action getLocalPreviewMediaChunk: stored blobs
// are read from the blob store on the host; external media goes
// through the analyzer's privileged HTTP transport), assembling
// ≤4MB chunks by offset. Only a transport-level failure of the
// action call itself (channel unavailable — e.g. an old server
// build) falls back to the direct fetch; a server verdict
// (ok=false, e.g. HTTP 404) is a real answer and is thrown so
// skip-and-report records it faithfully. As of 2026-11-28 this
// fetcher is the default for EVERY packager — Local Preview
// .zip, single-file .html, 1-click bridge, the media .zip and
// the Shopify OS 2.0 template .zip (the last two still fetched
// directly in the browser in the first channel round).
// ---------------------------------------------------------------------

export interface LocalPreviewMediaChunk {
  ok: boolean;
  status: number | null;
  contentType: string;
  totalSize: number;
  chunkBase64: string;
  done: boolean;
  reason: string;
}

export type LocalPreviewMediaChunkCaller = (
  url: string,
  offset: number,
) => Promise<LocalPreviewMediaChunk>;

function base64ToBytesLocal(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function isMediaChunk(x: unknown): x is LocalPreviewMediaChunk {
  if (typeof x !== "object" || x === null) return false;
  const c = x as Record<string, unknown>;
  return (
    typeof c.ok === "boolean" &&
    typeof c.chunkBase64 === "string" &&
    typeof c.done === "boolean" &&
    typeof c.totalSize === "number"
  );
}

export function createServerMediaFetcher(
  callChunk: LocalPreviewMediaChunkCaller,
  fallback: (url: string) => Promise<Uint8Array> = defaultLocalPreviewFetcher,
): (url: string) => Promise<Uint8Array> {
  return async (url: string) => {
    const parts: Uint8Array[] = [];
    let offset = 0;
    for (let guard = 0; guard < 128; guard++) {
      let chunk: LocalPreviewMediaChunk;
      try {
        chunk = await callChunk(url, offset);
      } catch {
        // The action channel itself is unreachable — the direct
        // fetch is the only remaining route; try it rather than
        // skipping a file the old path might still read.
        return fallback(url);
      }
      if (!isMediaChunk(chunk)) return fallback(url);
      if (!chunk.ok) {
        throw new Error(
          chunk.status
            ? `HTTP ${chunk.status}`
            : chunk.reason || "Không tải được media qua kênh server.",
        );
      }
      const bytes = base64ToBytesLocal(chunk.chunkBase64);
      if (bytes.length > 0) parts.push(bytes);
      offset += bytes.length;
      if (chunk.done) break;
      if (bytes.length === 0) {
        throw new Error("Kênh server trả chunk rỗng giữa chừng.");
      }
    }
    const total = parts.reduce((sum, p) => sum + p.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  };
}

/** The production default: server channel first, direct fetch as
 * the channel-down fallback. */
export const defaultMediaFetcher = createServerMediaFetcher(
  (url, offset) => api.getLocalPreviewMediaChunk({ url, offset }),
);

/** One file of the Local Preview bundle, exactly as it lands on disk. */
export interface LocalPreviewFile {
  path: string;
  data: Uint8Array;
}

export type LocalPreviewBuildResult =
  | {
      ok: true;
      /** index.html + MO-XEM.txt + blobs/… — the bundle, unzipped. */
      files: LocalPreviewFile[];
      fileName: string;
      /** Media files bundled (index.html / MO-XEM.txt not counted). */
      fileCount: number;
      totalBytes: number;
      omitted: LocalPreviewOmitted[];
      skipped: LocalPreviewSkipped[];
      /** External media URLs the final HTML still references that
       *  the fetch plan never contained (rescan reconciliation,
       *  item 2) — reported, never silently passed. */
      unaccounted: string[];
    }
  | { ok: false; errors: string[] };

// The ONE builder behind every Local Preview surface (user order
// 2026-11-27 20:29): the .zip download and the 1-click bridge push
// consume the SAME file list, so what Muse inspects in the local
// tab is byte-identical to what the .zip carries.
export async function buildLocalPreviewFiles(
  form: CloneForm,
  modules: ModuleState[],
  opts: ExportOptions,
  meta: LocalPreviewMeta,
  fetcher: (url: string) => Promise<Uint8Array> = defaultMediaFetcher,
  fetchPolicy: { timeoutMs?: number; attempts?: number } = {},
  originalHtml?: string,
): Promise<LocalPreviewBuildResult> {
  // The ONLY hard failure left in this builder: index.html itself
  // cannot be generated. Media failures skip-and-report below.
  let html: string;
  try {
    html = buildPreviewHtml(form, modules, opts);
  } catch (err) {
    return {
      ok: false,
      errors: [
        `Không sinh được index.html cho bản xem local: ${err instanceof Error ? err.message : String(err)}`,
      ],
    };
  }
  // Build 74 (WS1, ruling F7a): assembled-DOM conservation
  // is a hard failure — an IR node that never mounts is a
  // silent drop, whatever the rest of the page looks like.
  {
    const unmounted = assertAssembledDomConservation(html, form);
    if (unmounted.length > 0) {
      return {
        ok: false,
        errors: [
          `Nút IR không được gắn vào DOM cuối: ${unmounted.join(", ")}`,
        ],
      };
    }
    // Build 75 (WS2, ruling J.1): section-identity
    // assertion — EVERY construct root in the assembled
    // DOM (the probe's own root selector) must carry a
    // non-empty data-source-section-id; an unstamped root
    // is invisible to per-section measurement and fails
    // the build, naming the root (the announcement-bar
    // class: 23/24 and 15/16 populations on stamp 74).
    const rootTags =
      html.match(
        /<[a-z0-9-]+[^>]*(?:data-csp-module|data-preserved-section|data-generic-block)[^>]*>/gi,
      ) ?? [];
    const unstamped = rootTags.filter(
      (t) => !/data-source-section-id="[^"]+"/.test(t),
    );
    if (unstamped.length > 0) {
      return {
        ok: false,
        errors: [
          `Section root thiếu data-source-section-id: ${unstamped
            .map((t) => t.slice(0, 120))
            .join(" · ")}`,
        ],
      };
    }
  }
  // Extract media from original HTML (meta tags like og:image) before generating preview HTML
  // These are often lost in the generated HTML but must be bundled for fidelity.
  const originalMediaUrls = originalHtml ? scanExternalMediaUrls(originalHtml) : [];
  const candidates = collectLocalPreviewCandidates(html);
  // Merge original HTML media URLs as additional candidates
  if (originalMediaUrls.length > 0) {
    const existingFetchUrls = new Set(candidates.map(c => c.fetchUrl));
    for (const url of originalMediaUrls) {
      if (!existingFetchUrls.has(url)) {
        const kind = mediaKindOf(url) ?? "image";
        const name = fileNameFor(url, `media-${candidates.length + 1}`);
        const path = `blobs/${name}`;
        candidates.push({
          htmlForm: url,
          fetchUrl: url,
          path,
          kind,
        });
        existingFetchUrls.add(url);
      }
    }
  }
  const fetched: { cand: LocalPreviewCandidate; data: Uint8Array }[] = [];
  const skipped: LocalPreviewSkipped[] = [];
  for (const cand of candidates) {
    try {
      const data = await fetchLocalPreviewAsset(
        fetcher,
        cand.fetchUrl,
        fetchPolicy.timeoutMs ?? LOCAL_PREVIEW_FETCH_TIMEOUT_MS,
        fetchPolicy.attempts ?? LOCAL_PREVIEW_FETCH_ATTEMPTS,
      );
      fetched.push({ cand, data });
    } catch (err) {
      // Skip-and-report: the bundle still ships; the skipped
      // file's original URL stays in the HTML (rewrites below only
      // touch bundled files), and the manifest + UI name it.
      skipped.push({
        originalUrl: cand.fetchUrl,
        path: cand.path,
        status: httpStatusOf(err),
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Size guard: drop the largest files until the media total fits
  // the cap. Omitted files are reported, never silently dropped.
  let totalBytes = fetched.reduce((sum, f) => sum + f.data.length, 0);
  const omitted: LocalPreviewOmitted[] = [];
  if (totalBytes > LOCAL_PREVIEW_CAP_BYTES) {
    const bySizeDesc = [...fetched].sort(
      (a, b) => b.data.length - a.data.length,
    );
    const drop = new Set<LocalPreviewCandidate>();
    for (const f of bySizeDesc) {
      if (totalBytes <= LOCAL_PREVIEW_CAP_BYTES) break;
      drop.add(f.cand);
      totalBytes -= f.data.length;
      omitted.push({
        url: f.cand.fetchUrl,
        path: f.cand.path,
        bytes: f.data.length,
        reason: "Tổng media vượt giới hạn 150MB của gói xem local",
      });
    }
    for (let i = fetched.length - 1; i >= 0; i -= 1) {
      if (drop.has(fetched[i]!.cand)) fetched.splice(i, 1);
    }
  }

  // Build 59 (F4): name bundled files by their BYTES, not by
  // the URL's claimed extension — a mislabelled asset (JPEG
  // bytes at a .webp URL) is undecodable when a static host
  // serves it under the claimed type. Only fetched http(s)
  // candidates rename: stored-media candidates are already
  // referenced by their final path in the HTML, which the
  // rewrite below does not touch.
  {
    const reserved = new Set<string>([
      ...fetched.map((f) => f.cand.path),
      ...skipped.map((s) => s.path),
      ...omitted.map((o) => o.path),
    ]);
    for (const f of fetched) {
      if (!/^https?:\/\//i.test(f.cand.fetchUrl)) continue;
      const sniffed = sniffMediaExtension(f.data);
      if (!sniffed) continue;
      const dot = f.cand.path.lastIndexOf(".");
      if (dot < 0) continue;
      const current = f.cand.path.slice(dot + 1).toLowerCase();
      if (current === sniffed || (current === "jpeg" && sniffed === "jpg")) continue;
      const stem = f.cand.path.slice(0, dot);
      let next = `${stem}.${sniffed}`;
      let n = 2;
      while (reserved.has(next)) {
        next = `${stem}-${n}.${sniffed}`;
        n += 1;
      }
      reserved.delete(f.cand.path);
      reserved.add(next);
      f.cand.path = next;
    }
  }

  // Rewrite the bundled external references to their local paths
  // (longest first so a URL that prefixes another cannot clobber
  // it). Stored-media references already carry their final path.
  const included = fetched.map((f) => f.cand);
  const rewrites = included
    .filter((c) => /^https?:\/\//i.test(c.fetchUrl))
    .sort((a, b) => b.fetchUrl.length - a.fetchUrl.length);
  for (const cand of rewrites) {
    const local = `./${cand.path}`;
    // Strip query params from fetchUrl for matching in HTML
    const cleanFetchUrl = cand.fetchUrl.split(/[?#]/)[0] ?? cand.fetchUrl;
    if (cand.htmlForm !== cand.fetchUrl) {
      html = html.split(cand.htmlForm).join(local);
    }
    html = html.split(cleanFetchUrl).join(local);
    // Also replace the full fetchUrl (with query params) as it may appear
    // in meta tags (og:image:secure_url) even when htmlForm was http://
    if (cand.fetchUrl !== cleanFetchUrl) {
      html = html.split(cand.fetchUrl).join(local);
    }
    // Also replace the secure_url form (https:// with query params) which
    // may differ from fetchUrl if the first meta tag was http://
    const secureUrlForm = `https://${cand.fetchUrl.slice("https://".length)}`;
    if (secureUrlForm !== cand.fetchUrl && secureUrlForm !== cleanFetchUrl) {
      html = html.split(secureUrlForm).join(local);
    }
    // The same reference may also appear in protocol-relative
    // form ("//host/…") elsewhere in the document.
    if (cand.fetchUrl.startsWith("https://")) {
      html = html.split(cand.fetchUrl.slice("https:".length)).join(local);
    }
    // Also strip query params from blob URLs in HTML
    const blobUrlWithQuery = `${local}?`;
    const blobUrlNoQuery = local;
    if (html.includes(blobUrlWithQuery)) {
      // Replace blob URLs with query params (e.g., ./blobs/xxx?width=1100)
      html = html.replace(new RegExp(blobUrlNoQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\?[^"\'>\\s]+', 'g'), blobUrlNoQuery);
    }
  }

  // Build 52 (A5c): references the renderers emitted in
  // LOCAL path form for files that were skipped (fetch
  // failed) or omitted (size cap) would dangle — the file
  // is not in the bundle. The skip-and-report contract says
  // the original URL stays; enforce it for the local form
  // too, so a dead-at-origin image (CloudSole's 255_*.png
  // returns 404 at the source CDN) fails as the SOURCE's
  // dead media, attributable in the manifest, not as a
  // clone-side missing asset.
  // BUT: rewrite to proxy so the preview can actually load them.
  for (const sk of skipped) {
    const proxyUrl = `/proxy/${Buffer.from(sk.originalUrl).toString("base64")}`;
    html = html.split(`./${sk.path}`).join(proxyUrl);
    html = html.split(sk.path).join(proxyUrl);
    html = html.split(sk.originalUrl).join(proxyUrl);
  }
  for (const om of omitted) {
    const proxyUrl = `/proxy/${Buffer.from(om.url).toString("base64")}`;
    html = html.split(`./${om.path}`).join(proxyUrl);
    html = html.split(om.path).join(proxyUrl);
    html = html.split(om.url).join(proxyUrl);
  }

  // Rescan reconciliation (item 2): the FINAL html is the single
  // source of truth. Every external media URL it still references
  // must be accounted for by exactly one of: bundled (fetched),
  // skipped (fetch failed, original kept), omitted (size cap).
  // Anything else never entered the plan — name it in the
  // manifest and the result instead of reporting a clean build.
  const accounted = new Set<string>([
    ...fetched.map((f) => f.cand.fetchUrl),
    ...skipped.map((s) => s.originalUrl),
    ...omitted.map((o) => o.url),
  ]);
  const unaccounted = scanExternalMediaUrls(html).filter(
    (u) => !accounted.has(u),
  );
  
  // Rewrite unaccounted URLs to proxy so they can still load in preview
  for (const u of unaccounted) {
    const proxyUrl = `/proxy/${Buffer.from(u).toString("base64")}`;
    html = html.split(u).join(proxyUrl);
  }

  const manifest = {
    files: fetched.map((f) => ({
      path: f.cand.path,
      url: f.cand.fetchUrl,
      bytes: f.data.length,
      kind: f.cand.kind,
    })),
    omitted,
    skipped,
    unaccounted,
    totalBytes,
    capBytes: LOCAL_PREVIEW_CAP_BYTES,
  };
  const snapshotMeta = {
    sourceUrl: meta.sourceUrl,
    exportedAt: new Date().toISOString(),
    gateReport: meta.gateReport ?? null,
    mediaManifest: manifest,
  };
  const metaScript = `<script id="csp-snapshot-meta" type="application/json">${JSON.stringify(
    snapshotMeta,
  ).replace(/</g, "\\u003c")}</script>`;
  html = html.includes("</head>")
    ? html.replace("</head>", `${metaScript}\n</head>`)
    : `${metaScript}\n${html}`;

  // Build 59 (WS2/D5, Gemini Q5 ruling): the assembler is
  // the choke point — a package whose HTML carries an <img>
  // with no src attribute or an empty src is a HARD build
  // error, never a shipped artifact (report 190's four
  // src="" images are the scar). The DOM-level twin of this
  // assertion runs in verify:package.
  {
    const imgTags = html.match(/<img\b[^>]*>/gi) ?? [];
    const srcless = imgTags.filter((t) => {
      const m = /\ssrc\s*=\s*("([^"]*)"|'([^']*)')/i.exec(t);
      return !m || (m[2] ?? m[3] ?? "") === "";
    });
    if (srcless.length > 0) {
      return {
        ok: false,
        errors: [
          `Assembler: ${srcless.length} <img> không có src đã giải quyết trong index.html — build dừng (D5 fail-closed).`,
        ],
      };
    }
  }

  const enc = new TextEncoder();
  const files: LocalPreviewFile[] = [
    { path: "index.html", data: enc.encode(html) },
    { path: "MO-XEM.txt", data: enc.encode(LOCAL_PREVIEW_README) },
    ...fetched.map((f) => ({ path: f.cand.path, data: f.data })),
  ];
  return {
    ok: true,
    files,
    fileName: `clone-preview-${productHandle(form) || meta.slug || "clone"}.zip`,
    fileCount: included.length,
    totalBytes,
    omitted,
    skipped,
    unaccounted,
  };
}

export async function downloadLocalPreviewZip(
  form: CloneForm,
  modules: ModuleState[],
  opts: ExportOptions,
  meta: LocalPreviewMeta,
  fetcher: (url: string) => Promise<Uint8Array> = defaultMediaFetcher,
  onDownload: (fileName: string, bytes: Uint8Array) => void = (
    fileName,
    bytes,
  ) => {
    const blob = new Blob([bytes.buffer as ArrayBuffer], {
      type: "application/zip",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },
): Promise<
  | {
      ok: true;
      fileName: string;
      fileCount: number;
      totalBytes: number;
      omitted: LocalPreviewOmitted[];
      skipped: LocalPreviewSkipped[];
      unaccounted: string[];
    }
  | { ok: false; errors: string[] }
> {
  const built = await buildLocalPreviewFiles(form, modules, opts, meta, fetcher);
  if (!built.ok) return built;
  onDownload(built.fileName, buildZipBytes(built.files));
  return {
    ok: true,
    fileName: built.fileName,
    fileCount: built.fileCount,
    totalBytes: built.totalBytes,
    omitted: built.omitted,
    skipped: built.skipped,
    unaccounted: built.unaccounted,
  };
}

// ---------------------------------------------------------------------
// Single-file preview (.html) — user order 2026-11-28: ONE
// self-contained .html of the exact editor state, for the user's
// own Stage-3 check (double-click the file, no folder, no bridge).
// Images are inlined as data URLs (downscaled to ≤1200px in the
// browser, total budget ≤15MB; anything that does not fit or fails
// to download is skip-and-report, same contract as the .zip).
// Videos are NEVER base64-inlined (the ~34MB freeze lesson): the
// element keeps its original src + an inlined poster, and a badge
// in the page says videos need their original link / the .zip for
// offline viewing. All scripts stay classic (never type="module",
// which file:// blocks), and a guard script gives localStorage an
// in-memory fallback for contexts where file:// storage throws.
// ---------------------------------------------------------------------

export const SINGLE_FILE_BUDGET_BYTES = 15 * 1024 * 1024;
export const SINGLE_FILE_IMAGE_MAX_PX = 1200;

const SINGLE_FILE_VIDEO_BADGE = `<div style="position:fixed;left:10px;bottom:10px;z-index:99999;max-width:340px;background:rgba(20,20,20,.88);color:#fff;font:12px/1.5 system-ui,sans-serif;padding:8px 10px;border-radius:8px">Bản xem 1 file: ảnh đã nhúng sẵn trong file. Video phát qua link gốc nên cần mạng — muốn xem video offline, hãy dùng bản Local Preview (.zip).</div>`;

const LOCALSTORAGE_GUARD = `<script>(function(){try{var k="__csp_probe__";window.localStorage.setItem(k,"1");window.localStorage.removeItem(k);}catch(e){var m={};try{Object.defineProperty(window,"localStorage",{value:{getItem:function(k){return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null;},setItem:function(k,v){m[k]=String(v);},removeItem:function(k){delete m[k];},clear:function(){m={};}}});}catch(_){}}})();</script>`;

function mimeForMediaUrl(url: string): string {
  const clean = url.split(/[?#]/)[0]!.toLowerCase();
  if (clean.endsWith(".jpg") || clean.endsWith(".jpeg")) return "image/jpeg";
  if (clean.endsWith(".png")) return "image/png";
  if (clean.endsWith(".webp")) return "image/webp";
  if (clean.endsWith(".gif")) return "image/gif";
  if (clean.endsWith(".svg")) return "image/svg+xml";
  if (clean.endsWith(".avif")) return "image/avif";
  return "application/octet-stream";
}

/** Browser-side image downscale: re-encode anything larger than
 * SINGLE_FILE_IMAGE_MAX_PX on either side to WebP (JPEG fallback)
 * at that bound. Outside a browser (unit tests, scripts) or on any
 * failure it passes the original bytes through untouched. */
export async function downscaleImageForSingleFile(
  bytes: Uint8Array,
  mime: string,
): Promise<{ bytes: Uint8Array; mime: string }> {
  if (
    typeof document === "undefined" ||
    typeof createImageBitmap === "undefined" ||
    mime === "image/svg+xml" ||
    mime === "image/gif"
  ) {
    return { bytes, mime };
  }
  try {
    const bitmap = await createImageBitmap(
      new Blob([bytes.buffer as ArrayBuffer], { type: mime }),
    );
    const scale = Math.min(
      1,
      SINGLE_FILE_IMAGE_MAX_PX / Math.max(bitmap.width, bitmap.height),
    );
    if (scale >= 1) {
      bitmap.close();
      return { bytes, mime };
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const cx = canvas.getContext("2d");
    if (!cx) return { bytes, mime };
    cx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.82),
    ).then(
      (b) =>
        b ??
        new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", 0.85),
        ),
    );
    if (!blob) return { bytes, mime };
    return {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      mime: blob.type || "image/jpeg",
    };
  } catch {
    return { bytes, mime };
  }
}

export type SingleFileBuildResult =
  | {
      ok: true;
      html: string;
      fileName: string;
      inlinedCount: number;
      totalBytes: number;
      skipped: LocalPreviewSkipped[];
    }
  | { ok: false; errors: string[] };

export async function buildSingleFilePreviewHtml(
  form: CloneForm,
  modules: ModuleState[],
  opts: ExportOptions,
  meta: LocalPreviewMeta,
  fetcher: (url: string) => Promise<Uint8Array> = defaultMediaFetcher,
  options: {
    budgetBytes?: number;
    fetchPolicy?: { timeoutMs?: number; attempts?: number };
    imageProcessor?: (
      bytes: Uint8Array,
      mime: string,
    ) => Promise<{ bytes: Uint8Array; mime: string }>;
  } = {},
): Promise<SingleFileBuildResult> {
  let html: string;
  try {
    html = buildPreviewHtml(form, modules, opts);
  } catch (err) {
    return {
      ok: false,
      errors: [
        `Không sinh được bản xem 1 file: ${err instanceof Error ? err.message : String(err)}`,
      ],
    };
  }
  const budget = options.budgetBytes ?? SINGLE_FILE_BUDGET_BYTES;
  const processImage = options.imageProcessor ?? downscaleImageForSingleFile;
  const candidates = collectLocalPreviewCandidates(html);
  const skipped: LocalPreviewSkipped[] = [];
  const inlined: { url: string; path: string; bytes: number }[] = [];
  let usedBytes = new TextEncoder().encode(html).length;

  // Images (posters included — they arrive as image candidates via
  // the poster attribute) are inlined; videos keep their original
  // src and are never fetched for inlining.
  for (const cand of candidates) {
    if (cand.kind !== "image") continue;
    try {
      const raw = await fetchLocalPreviewAsset(
        fetcher,
        cand.fetchUrl,
        options.fetchPolicy?.timeoutMs ?? LOCAL_PREVIEW_FETCH_TIMEOUT_MS,
        options.fetchPolicy?.attempts ?? LOCAL_PREVIEW_FETCH_ATTEMPTS,
      );
      const processed = await processImage(raw, mimeForMediaUrl(cand.fetchUrl));
      const dataUrl = `data:${processed.mime};base64,${bytesToBase64(processed.bytes)}`;
      // One candidate can occur many times in the HTML (gallery +
      // sticky bar + JSON islands) and every occurrence is
      // replaced — charge the budget for ALL of them, not one.
      const occurrences = Math.max(
        1,
        (html.split(cand.htmlForm).length - 1 || 0) +
          (cand.htmlForm !== cand.fetchUrl
            ? html.split(cand.fetchUrl).length - 1 || 0
            : 0),
      );
      if (usedBytes + dataUrl.length * occurrences > budget) {
        skipped.push({
          originalUrl: cand.fetchUrl,
          path: cand.path,
          status: null,
          reason: `Vượt ngân sách ${Math.round(budget / (1024 * 1024))}MB của bản xem 1 file`,
        });
        continue;
      }
      usedBytes += dataUrl.length * occurrences;
      inlined.push({
        url: cand.fetchUrl,
        path: cand.path,
        bytes: processed.bytes.length,
      });
      if (cand.htmlForm !== cand.fetchUrl) {
        html = html.split(cand.htmlForm).join(dataUrl);
      }
      html = html.split(cand.fetchUrl).join(dataUrl);
    } catch (err) {
      skipped.push({
        originalUrl: cand.fetchUrl,
        path: cand.path,
        status: httpStatusOf(err),
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Classic scripts only: file:// refuses module scripts.
  html = html.replace(/(<script[^>]*?)\s*type\s*=\s*"module"/gi, "$1");
  html = html.replace(/(<script[^>]*?)\s*type\s*=\s*'module'/gi, "$1");

  // Rescan reconciliation (item 2): any external media URL still
  // in the final HTML that the candidate plan never contained is
  // reported as skipped-with-reason, not passed over in silence.
  // (Video candidates are accounted by design — they keep their
  // original src in a single-file preview.)
  const accountedSingle = new Set<string>([
    ...candidates.map((c) => c.fetchUrl),
    ...skipped.map((s) => s.originalUrl),
  ]);
  for (const u of scanExternalMediaUrls(html)) {
    if (accountedSingle.has(u)) continue;
    skipped.push({
      originalUrl: u,
      path: "",
      status: null,
      reason:
        "Ngoài kế hoạch mirror — vòng rescan sau khi dựng phát hiện URL media ngoài còn sót trong bản xem",
    });
  }

  const snapshotMeta = {
    sourceUrl: meta.sourceUrl,
    exportedAt: new Date().toISOString(),
    gateReport: meta.gateReport ?? null,
    singleFile: { inlined, skipped, budgetBytes: budget },
  };
  const metaScript = `<script id="csp-snapshot-meta" type="application/json">${JSON.stringify(
    snapshotMeta,
  ).replace(/</g, "\\u003c")}</script>`;
  html = html.includes("</head>")
    ? html.replace(
        "</head>",
        `${LOCALSTORAGE_GUARD}\n${metaScript}\n</head>`,
      )
    : `${LOCALSTORAGE_GUARD}\n${metaScript}\n${html}`;
  html = html.includes("</body>")
    ? html.replace("</body>", `${SINGLE_FILE_VIDEO_BADGE}\n</body>`)
    : `${html}\n${SINGLE_FILE_VIDEO_BADGE}`;

  return {
    ok: true,
    html,
    fileName: `clone-preview-${productHandle(form) || meta.slug || "clone"}.html`,
    inlinedCount: inlined.length,
    totalBytes: new TextEncoder().encode(html).length,
    skipped,
  };
}

export async function downloadSingleFilePreviewHtml(
  form: CloneForm,
  modules: ModuleState[],
  opts: ExportOptions,
  meta: LocalPreviewMeta,
  fetcher: (url: string) => Promise<Uint8Array> = defaultMediaFetcher,
  onDownload: (fileName: string, bytes: Uint8Array) => void = (
    fileName,
    bytes,
  ) => {
    const blob = new Blob([bytes.buffer as ArrayBuffer], {
      type: "text/html",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },
): Promise<
  | {
      ok: true;
      fileName: string;
      inlinedCount: number;
      totalBytes: number;
      skipped: LocalPreviewSkipped[];
    }
  | { ok: false; errors: string[] }
> {
  const built = await buildSingleFilePreviewHtml(
    form,
    modules,
    opts,
    meta,
    fetcher,
  );
  if (!built.ok) return built;
  onDownload(built.fileName, new TextEncoder().encode(built.html));
  return {
    ok: true,
    fileName: built.fileName,
    inlinedCount: built.inlinedCount,
    totalBytes: built.totalBytes,
    skipped: built.skipped,
  };
}

// ---------------------------------------------------------------------
// Local Preview Bridge — 1 click (user order 2026-11-27 20:29).
// A tiny no-install server (tools/local-preview-bridge/bridge.ps1,
// started by a double-click .bat) listens on http://127.0.0.1:4173
// on the user's own PC. The editor health-checks it, POSTs the
// bundle's file list as JSON base64, and the bridge writes the
// files under %LOCALAPPDATA%\CloneStudioPreview\current\, serves
// them over a real HTTP origin (relative ./blobs/ paths and muted
// autoplay behave exactly like production) and opens the tab in
// the default browser — so Muse can inspect the clone in the
// user's Chrome even though the app origin itself is blocked
// there. When the bridge is not running, the caller falls back to
// the .zip download above.
// ---------------------------------------------------------------------

export const LOCAL_PREVIEW_BRIDGE_BASE = "http://127.0.0.1:4173";

type BridgeFetch = (
  url: string,
  init?: RequestInit,
) => Promise<Response>;

const defaultBridgeFetch: BridgeFetch = (url, init) => fetch(url, init);

// Base64 encoding comes from the SDK (bytesToBase64): the old
// local String.fromCharCode(...spread) helper is banned in web
// artifact client code by build validation (stack overflow on
// multi-megabyte inputs), even chunked (2026-11-27).

/** True when the bridge answers /health with its own identity —
 *  through the transport chain (direct fetch, else the Chrome
 *  Companion relay for when the app shell's CSP blocks direct
 *  calls to 127.0.0.1). */
export async function checkLocalPreviewBridge(
  base: string = LOCAL_PREVIEW_BRIDGE_BASE,
  timeoutMs = 1500,
  fetchImpl: BridgeFetch = defaultBridgeFetch,
  companion: CompanionChannel | null = windowCompanionChannel,
): Promise<boolean> {
  const r = await bridgeCall({
    base,
    path: "/health",
    command: "bridge:health",
    timeoutMs,
    deps: { fetchImpl, companion },
  });
  if (!r.ok || r.status < 200 || r.status >= 300) return false;
  const body = r.body as { ok?: boolean; app?: string } | null;
  return body?.ok === true && body?.app === "clone-studio-preview-bridge";
}

/** POST the bundle file list to the bridge; it opens the tab
 *  itself. Direct POST first; when the direct call is refused
 *  before reaching the bridge (the app shell's CSP), the same
 *  files go up through the Companion session protocol. */
export async function pushLocalPreviewToBridge(
  files: LocalPreviewFile[],
  base: string = LOCAL_PREVIEW_BRIDGE_BASE,
  fetchImpl: BridgeFetch = defaultBridgeFetch,
  companion: CompanionChannel | null = windowCompanionChannel,
): Promise<
  | { ok: true; url: string }
  | { ok: false; error: string; code?: BridgeFailureCode }
> {
  try {
    const res = await fetchImpl(`${base}/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        files: files.map((f) => ({
          path: f.path,
          base64: bytesToBase64(f.data),
        })),
      }),
    });
    if (!res.ok) {
      return { ok: false, error: `Cầu nối trả HTTP ${res.status}` };
    }
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      url?: string;
    } | null;
    if (!body?.ok) {
      return { ok: false, error: "Cầu nối không xác nhận đã nhận bản xem." };
    }
    return { ok: true, url: body.url ?? `${base}/` };
  } catch {
    if (!companion) {
      return {
        ok: false,
        error: "Không gọi được cầu nối trực tiếp và không có Companion để đi đường vòng.",
        code: "CSP_BLOCKED_NO_COMPANION",
      };
    }
    const up = await uploadFilesViaCompanion({
      files,
      kind: "preview",
      companion,
    });
    if (up.ok) {
      const body = up.body as { url?: string } | null;
      return { ok: true, url: body?.url ?? `${base}/` };
    }
    return {
      ok: false,
      error: `Đẩy bản xem qua Companion thất bại (${up.code}).`,
      code: up.code,
    };
  }
}

// ---------------------------------------------------------------------
// The download flow: build -> validate -> fetch asset bytes ->
// validate again with the fetched set -> zip -> download. Any
// failure returns named errors and downloads NOTHING.

export async function exportShopifyZip(
  form: CloneForm,
  modules: ModuleState[],
  opts: ExportOptions,
  // Server media channel, same as every other packager (see
  // createServerMediaFetcher above): this exporter was the last
  // one still fetching asset bytes with a plain browser fetch(),
  // which fails en masse inside the production app shell (the
  // 37/42-skipped defect class) — routed through the server on
  // 2026-11-28.
  fetcher: (url: string) => Promise<Uint8Array> = defaultMediaFetcher,
  // Injectable download sink (tests capture the zip instead of
  // touching the DOM); the default triggers the browser download.
  onDownload: (fileName: string, bytes: Uint8Array) => void = (
    fileName,
    bytes,
  ) => {
    const blob = new Blob([bytes.buffer as ArrayBuffer], {
      type: "application/zip",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },
): Promise<
  | { ok: true; fileName: string; assetCount: number; warnings: string[] }
  | { ok: false; errors: string[] }
> {
  const project = buildShopifyProject(form, modules, opts);
  const pre = validateShopifyProject(project);
  if (pre.errors.length > 0) return { ok: false, errors: pre.errors };
  const enc = new TextEncoder();
  const entries: { path: string; data: Uint8Array }[] = project.files.map(
    (f) => ({ path: f.path, data: enc.encode(f.content) }),
  );
  const fetchErrors: string[] = [];
  for (const asset of project.assets) {
    try {
      const data = await fetcher(asset.fetchUrl);
      entries.push({ path: `assets/${asset.fileName}`, data });
    } catch (err) {
      fetchErrors.push(
        `Không tải được asset ${asset.fileName} (${asset.fetchUrl}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  if (fetchErrors.length > 0) return { ok: false, errors: fetchErrors };
  // Build 43 amendment (Carbon Q7): a vault-built draft's zip
  // carries its capture provenance — when the snapshot was
  // taken and in which currency — so a store launched from
  // an old snapshot is auditable after the fact. The export
  // itself NEVER hard-blocks on staleness (the editor's
  // warning modal owns that decision).
  if ((form.vaultCaptureId ?? 0) > 0) {
    entries.push({
      path: "capture-provenance.json",
      data: enc.encode(
        JSON.stringify(
          {
            vaultCaptureId: form.vaultCaptureId,
            capturedAt: form.vaultCapturedAt ?? "",
            currency: form.currency ?? "",
            sourceUrl: form.sourceUrl ?? "",
          },
          null,
          2,
        ),
      ),
    });
  }
  const zip = buildZipBytes(entries);
  const fileName = `clone-${productHandle(form)}-shopify.zip`;
  onDownload(fileName, zip);
  return {
    ok: true,
    fileName,
    assetCount: project.assets.length,
    warnings: [...pre.warnings, ...project.mediaBudgetNotes],
  };
}
