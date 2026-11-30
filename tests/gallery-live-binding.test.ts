// Global inspector cleanup suite (2026-11-27). The user's root
// complaint: the Media Slider's Right Inspector stacked TWO setting
// sets — a legacy hardcoded Vietnamese form on top of the real
// {% schema %} set from blocks/_product-media-gallery.liquid — and
// the real set's controls (Icons / Desktop pagination / Mobile
// pagination / Corner radius) changed NOTHING in the center canvas,
// because the gallery rendering was hardcoded dots-only. The same
// cosmetic-control disease applied to every other schema-bound
// node: only the text blocks consumed their schema values.
//
// The fix, pinned here:
//   1. ONE resolver (galleryValues / libraryValuesFor) feeds the
//      inspector, the canvas, the generated HTML and both
//      exporters; legacy form fields survive only as a bridge for
//      clones saved before the schema panel existed.
//   2. The gallery renders its schema: presentation, icons,
//      pagination styles, aspect, fit, radius, padding — in the
//      React canvas (renderToStaticMarkup of <Preview>) and in the
//      generated standalone HTML alike.
//   3. The OS 2.0 template JSON carries the values under the base
//      theme's EXACT schema ids (the _product-media-gallery block,
//      the product-information section settings, the Details block,
//      the text-frame blocks), and applyShopifyTemplateToState
//      reads them back into the same schemaValues the inspector
//      edits (two-way single source of truth).
//   4. Settings no clone renderer can consume are app-owned:
//      hidden from the inspector and listed in APP_OWNED_SETTINGS
//      — never rendered as dead controls.
//   5. The size-chart dialog's footnote lines (dropped by the
//      first extractor, which read only the table) are extracted,
//      carried, editable-shaped and rendered under the table.

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { extractSizeChart } from "../server/src/actions";
import {
  applyDraft,
  blankForm,
  galleryValues,
  libraryValuesFor,
  modulesFromDetected,
  sizeChartFor,
  type CloneForm,
  type Draft,
} from "../client/src/clone-shared";
import {
  APP_OWNED_SETTINGS,
  PRODUCT_MEDIA_GALLERY_SCHEMA,
  visibleLibraryGroups,
  schemaDefaultValues,
} from "../client/src/schema-library";
import { buildPreviewHtml } from "../client/src/export";
import {
  applyShopifyTemplateToState,
  buildShopifyProject,
  validateShopifyProject,
} from "../client/src/shopify-export";

const stepprsHtml = await Bun.file("tests/fixtures/stepprs-massage.html").text();
const draftJson = (await Bun.file(
  "tests/fixtures/stepprs-draft.json",
).json()) as Record<string, unknown>;
const draft = draftJson as unknown as Draft;
const baseForm = applyDraft(
  blankForm(),
  draft,
  "https://stepprs.com/products/massage",
);
const baseModules = modulesFromDetected(draft.detectedSections);
const opts = { showImageFrames: true, showVideoFrame: true };

const withGallery = (values: Record<string, string | number | boolean>): CloneForm => ({
  ...baseForm,
  schemaValues: {
    ...(baseForm.schemaValues ?? {}),
    gallery: { ...(baseForm.schemaValues?.gallery ?? {}), ...values },
  },
});

type TemplateSections = Record<
  string,
  {
    settings?: Record<string, unknown>;
    blocks?: Record<string, { type: string; settings: Record<string, unknown> }>;
    block_order?: string[];
  }
>;

describe("1 — the gallery resolver is the single source", () => {
  test("clone defaults keep the standing look: carousel + dots + 12px radius", () => {
    const gv = galleryValues(baseForm);
    expect(gv.media_presentation).toBe("carousel");
    expect(gv.slideshow_controls_style).toBe("dots");
    expect(gv.slideshow_mobile_controls_style).toBe("dots");
    expect(gv.media_radius).toBe(12);
    expect(gv.media_fit).toBe("cover");
  });
  test("legacy fields bridge only until a schema value exists", () => {
    const legacy: CloneForm = { ...baseForm, galleryFit: "contain", galleryRadius: 20, galleryThumbs: true };
    const bridged = galleryValues(legacy);
    expect(bridged.media_fit).toBe("contain");
    expect(bridged.media_radius).toBe(20);
    expect(bridged.slideshow_controls_style).toBe("thumbnails");
    const overridden = galleryValues({
      ...legacy,
      schemaValues: { gallery: { media_fit: "cover", media_radius: 6 } },
    });
    expect(overridden.media_fit).toBe("cover");
    expect(overridden.media_radius).toBe(6);
  });
  test("libraryValuesFor agrees with galleryValues for the gallery node", () => {
    expect(libraryValuesFor(baseForm, "gallery")).toEqual(galleryValues(baseForm));
  });
});

describe("2 — the canvas + generated HTML render the schema values", () => {
  const canvas = (form: CloneForm) =>
    buildPreviewHtml(form, baseModules, opts);
  test("default: dots pagination, NO nav arrows in the canvas (user gallery standard; Stepprs' own arrows are hidden at every breakpoint)", () => {
    const html = canvas(baseForm);
    expect(html).toContain('class="cspg-dots"');
    // Đợt 2: assert on the nav BUTTON markup — the single
    // renderer's gallery script legitimately names the
    // [data-gallery-prev] selector when wiring clicks.
    expect(html).not.toContain('class="cspg-nav next"');
    expect(html).not.toContain('class="cspg-nav prev"');
    expect(html).toContain('data-icon-style="none"');
    expect(html).not.toContain("data-gallery-counter");
    // The standalone HTML follows the same default (assert on the
    // button markup — the gallery script legitimately mentions
    // the [data-gallery-prev] selector when wiring clicks).
    const doc = buildPreviewHtml(baseForm, baseModules, opts);
    expect(doc).not.toContain('class="cspg-nav prev"');
    expect(doc).toContain("data-gallery-dot=");
  });
  test("Icons = arrow (stored) brings the nav buttons back", () => {
    const html = canvas(withGallery({ icons_style: "arrow" }));
    expect(html).toContain("data-gallery-next");
    expect(html).toContain('data-icon-style="arrow"');
  });
  test("Desktop pagination = counter swaps dots for a counter in the canvas", () => {
    const html = canvas(withGallery({ slideshow_controls_style: "counter" }));
    expect(html).toContain("data-gallery-counter");
    // Đợt 2: the document also carries the MOBILE chrome (CSS
    // shows one per container width) — the swap is asserted on
    // the desktop chrome's own segment.
    const dStart = html.indexOf('class="cspg-chrome cspg-chrome-d"');
    const dEnd = html.indexOf('class="cspg-chrome cspg-chrome-m"');
    const desktopChrome = html.slice(dStart, dEnd);
    expect(desktopChrome).toContain("data-gallery-counter");
    expect(desktopChrome).not.toContain('class="cspg-dots"');
  });
  test("Icons = chevron_large changes the canvas nav buttons", () => {
    const html = canvas(withGallery({ icons_style: "chevron_large" }));
    expect(html).toContain('data-icon-style="chevron_large"');
    expect(html).toContain("›");
  });
  test("Corner radius (media_radius) reaches the canvas frame style", () => {
    const html = canvas(withGallery({ media_radius: 24 }));
    expect(html).toContain("border-radius:24px");
  });
  test("Aspect ratio reaches the canvas slides", () => {
    const html = canvas(withGallery({ aspect_ratio: "2/1" }));
    expect(html).toContain("aspect-ratio:2/1");
  });
  test("Grid presentation renders the grid construct, no carousel chrome", () => {
    const html = canvas(
      withGallery({ media_presentation: "grid", media_columns: "two", image_gap: 8 }),
    );
    expect(html).toContain('data-gallery-mode="grid"');
    expect(html).not.toContain('class="cspg-dots"');
    expect(html).not.toContain("data-gallery-next");
  });
  test("the generated standalone HTML follows the same values", () => {
    const doc = buildPreviewHtml(
      withGallery({ slideshow_controls_style: "counter", icons_style: "chevron", media_radius: 24 }),
      baseModules,
      opts,
    );
    expect(doc).toContain("data-gallery-counter");
    expect(doc).toContain('data-icon-style="chevron"');
    expect(doc).toContain("border-radius:24px");
    // Đợt 2: no dot buttons in the DESKTOP chrome (the mobile
    // chrome keeps its own dots — CSS shows one chrome).
    const dStart = doc.indexOf('class="cspg-chrome cspg-chrome-d"');
    const dEnd = doc.indexOf('class="cspg-chrome cspg-chrome-m"');
    expect(doc.slice(dStart, dEnd)).not.toContain("data-gallery-dot=");
  });
});

describe("3 — the OS 2.0 template JSON carries the exact schema ids", () => {
  const form = withGallery({
    icons_style: "chevron",
    slideshow_controls_style: "counter",
    slideshow_mobile_controls_style: "hint",
    media_radius: 24,
  });
  const project = buildShopifyProject(form, baseModules, opts);
  const sections = project.template.sections as TemplateSections;

  test("the gallery section carries ONE _product-media-gallery block with the picked values", () => {
    const sec = sections.clone_gallery;
    expect(sec).toBeDefined();
    const blocks = Object.values(sec?.blocks ?? {});
    expect(blocks.length).toBe(1);
    expect(blocks[0]?.type).toBe("_product-media-gallery");
    const s = blocks[0]?.settings ?? {};
    expect(s.icons_style).toBe("chevron");
    expect(s.slideshow_controls_style).toBe("counter");
    expect(s.slideshow_mobile_controls_style).toBe("hint");
    expect(s.media_radius).toBe(24);
    expect(s.media_presentation).toBe("carousel");
    expect(s.aspect_ratio).toBeDefined();
    expect(s.media_fit).toBeDefined();
  });
  test("the gallery section file declares the block's full base-theme schema", () => {
    const f = project.files.find((x) => x.path === "sections/clone-gallery.liquid");
    expect(f?.content).toContain("_product-media-gallery");
    expect(f?.content).toContain('"id": "slideshow_controls_style"');
    expect(f?.content).toContain('"id": "icons_style"');
    expect(f?.content).toContain('"id": "media_radius"');
  });
  test("product-information values land as the Product Details section settings", () => {
    const sec = sections.clone_product_details;
    expect(sec?.settings?.content_width).toBeDefined();
    expect(sec?.settings?.gap).toBeDefined();
    const details = Object.values(sec?.blocks ?? {}).find((b) => b.type === "details");
    expect(details).toBeDefined();
    expect(details?.settings.width).toBeDefined();
  });
  test("the Title block carries its standard-frame values (alignment included)", () => {
    const sec = sections.clone_product_details;
    const title = Object.values(sec?.blocks ?? {}).find((b) => b.type === "title");
    expect(title?.settings.alignment).toBeDefined();
    expect(title?.settings.width).toBeDefined();
  });
  test("the project still validates clean", () => {
    expect(validateShopifyProject(project).errors).toEqual([]);
  });
  test("two-way: the template JSON applies back into the same schemaValues", () => {
    const json = JSON.stringify(project.template);
    const back = applyShopifyTemplateToState(baseForm, baseModules, json);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    const gv = galleryValues(back.form);
    expect(gv.icons_style).toBe("chevron");
    expect(gv.slideshow_controls_style).toBe("counter");
    expect(gv.slideshow_mobile_controls_style).toBe("hint");
    expect(gv.media_radius).toBe(24);
  });
});

describe("4 — app-owned settings are hidden, never dead controls", () => {
  test("the pinned list names every hidden setting with a reason", () => {
    const keys = APP_OWNED_SETTINGS.map((a) => `${a.schemaId}:${a.settingId}`);
    for (const k of [
      "gallery:extend_media",
      "gallery:zoom",
      "gallery:video_loop",
      "gallery:hide_variants",
      "product_information:enable_sticky_add_to_cart",
      "product_details:background_media",
      "price:show_installments",
      "price:show_tax_info",
    ]) {
      expect(keys, `expected ${k} app-owned`).toContain(k);
    }
    for (const a of APP_OWNED_SETTINGS) expect(a.reason.length).toBeGreaterThan(10);
  });
  test("the gallery inspector groups render no app-owned setting", () => {
    const groups = visibleLibraryGroups(PRODUCT_MEDIA_GALLERY_SCHEMA, {
      ...schemaDefaultValues(PRODUCT_MEDIA_GALLERY_SCHEMA),
      media_presentation: "carousel",
      slideshow_controls_style: "thumbnails",
      slideshow_mobile_controls_style: "thumbnails",
    });
    const ids = groups.flatMap((g) => g.settings.map((s) => s.id));
    for (const id of ["extend_media", "zoom", "video_loop", "hide_variants"]) {
      expect(ids).not.toContain(id);
    }
    for (const id of [
      "icons_style",
      "slideshow_controls_style",
      "slideshow_mobile_controls_style",
      "media_radius",
      "aspect_ratio",
    ]) {
      expect(ids, `expected ${id} rendered`).toContain(id);
    }
  });
});

describe("5 — size-chart footnote notes are carried end to end", () => {
  test("the extractor reads BOTH footnote lines under the table, verbatim", () => {
    const sc = extractSizeChart(stepprsHtml, "https://stepprs.com/products/massage");
    expect(sc?.notes).toEqual([
      "The insoles have cutting lines on the back. Cut these lines with scissors for a custom fit.",
      "If you're between sizes, choose the larger one.",
    ]);
  });
  test("applyDraft + sizeChartFor carry the notes; surfaces render them", () => {
    const composed = applyDraft(blankForm(), {
      ...draft,
      sizeChartNotes: [
        "The insoles have cutting lines on the back. Cut these lines with scissors for a custom fit.",
        "If you're between sizes, choose the larger one.",
      ],
    } as Draft, "https://stepprs.com/products/massage");
    const chart = sizeChartFor(composed);
    expect(chart?.notes.length).toBe(2);
    const doc = buildPreviewHtml(composed, baseModules, opts);
    expect(doc).toContain("data-size-chart-notes");
    expect(doc).toContain("cutting lines on the back");
    expect(doc).toContain("choose the larger one");
    const project = buildShopifyProject(composed, baseModules, opts);
    const sec = (project.template.sections as TemplateSections).clone_product_details;
    const scBlock = Object.values(sec?.blocks ?? {}).find((b) => b.type === "sizechart");
    expect(String(scBlock?.settings.notes ?? "")).toContain("cutting lines");
  });
});
