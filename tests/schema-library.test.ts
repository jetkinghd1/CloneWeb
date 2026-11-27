// Việc 2 (2026-11-27) — Base Section Library + Schema-Driven
// Inspector, locked by tests:
// 1. The schema → control mapping covers EVERY Shopify setting
//    type exactly once.
// 2. visible_if parses from the real Liquid strings of the user's
//    theme export and shows/hides settings live (the ground-truth
//    counts: 11 in _product-details, 12 in _product-media-gallery,
//    1 in product-information).
// 3. The library schemas are faithful transcriptions of the v3
//    theme export (setting ids in order, locale-resolved labels,
//    range bounds, defaults) — no "t:" key survives resolution.
// 4. The inspector's row contract in the editor source: 300px
//    panel, the strict 110px + 1fr row grid, 56×28px numeric
//    boxes, the pill toggle, and the three library bindings.
// 5. The left tree is generated from the template order +
//    block_order (buildEditorTree over the Stepprs fixture).

import { describe, expect, test } from "bun:test";
import {
  ALL_SETTING_TYPES,
  PRODUCT_DETAILS_SCHEMA,
  PRODUCT_INFORMATION_SCHEMA,
  PRODUCT_MEDIA_GALLERY_SCHEMA,
  controlForSettingType,
  countVisibleIf,
  evalVisibleIf,
  libraryGroupsOf,
  librarySchemaForNode,
  parseVisibleIf,
  resolveSchemaLabel,
  schemaDefaultValues,
  visibleLibraryGroups,
  type SchemaValues,
} from "../client/src/schema-library";
import {
  applyDraft,
  blankForm,
  buildEditorTree,
  detailsBlockOrder,
  modulesFromDetected,
  type Draft,
  type EditorTreeNode,
} from "../client/src/clone-shared";

const editorSrc = await Bun.file("client/src/editor.tsx").text();
const draftJson = await Bun.file("tests/fixtures/stepprs-draft.json").json();

describe("1 — schema type → control mapping is total", () => {
  test("every Shopify setting type maps to its spec control", () => {
    const expected: Record<string, string> = {
      header: "group",
      text: "text-input",
      textarea: "multiline",
      richtext: "multiline",
      checkbox: "toggle",
      select: "dropdown",
      radio: "segmented",
      range: "slider",
      color: "color",
      paragraph: "note",
      text_alignment: "segmented",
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
    expect(ALL_SETTING_TYPES.length).toBe(Object.keys(expected).length);
    for (const t of ALL_SETTING_TYPES) {
      expect(controlForSettingType(t), `control for ${t}`).toBe(expected[t]);
    }
  });
});

describe("2 — visible_if parses and evaluates like the real editor", () => {
  const ev = (raw: string, values: SchemaValues) =>
    evalVisibleIf(parseVisibleIf(raw), values);

  test("equality on the controlling setting (width → custom width)", () => {
    const raw = "{{ block.settings.width == 'custom' }}";
    expect(ev(raw, { width: "fill" })).toBe(false);
    expect(ev(raw, { width: "custom" })).toBe(true);
  });
  test("inequality (border rows appear once a border style is set)", () => {
    const raw = "{{ block.settings.border != 'none' }}";
    expect(ev(raw, { border: "none" })).toBe(false);
    expect(ev(raw, { border: "solid" })).toBe(true);
  });
  test("double-quoted literal (details position follows height)", () => {
    const raw = '{{ block.settings.height == "fill" }}';
    expect(ev(raw, { height: "fit" })).toBe(false);
    expect(ev(raw, { height: "fill" })).toBe(true);
  });
  test("bare truthy reference (limit width follows equal columns)", () => {
    const raw = "{{ section.settings.equal_columns }}";
    expect(ev(raw, { equal_columns: false })).toBe(false);
    expect(ev(raw, { equal_columns: true })).toBe(true);
  });
  test("and-compound (media fit needs adapt + constrain)", () => {
    const raw =
      "{{ block.settings.aspect_ratio == 'adapt' and block.settings.constrain_to_viewport == true }}";
    expect(ev(raw, { aspect_ratio: "adapt", constrain_to_viewport: true })).toBe(true);
    expect(ev(raw, { aspect_ratio: "adapt", constrain_to_viewport: false })).toBe(false);
    expect(ev(raw, { aspect_ratio: "1", constrain_to_viewport: true })).toBe(false);
  });
  test("or-compound (thumbnails group follows either pagination)", () => {
    const raw =
      "{{ block.settings.slideshow_controls_style == 'thumbnails' or block.settings.slideshow_mobile_controls_style == 'thumbnails' }}";
    expect(
      ev(raw, {
        slideshow_controls_style: "dots",
        slideshow_mobile_controls_style: "dots",
      }),
    ).toBe(false);
    expect(
      ev(raw, {
        slideshow_controls_style: "dots",
        slideshow_mobile_controls_style: "thumbnails",
      }),
    ).toBe(true);
  });
  test("section-scope reference inside a block schema (extend media)", () => {
    const raw = "{{ section.settings.content_width == 'content-center-aligned' }}";
    expect(ev(raw, { content_width: "content-center-aligned" })).toBe(true);
    expect(ev(raw, { content_width: "content-full-width" })).toBe(false);
  });
});

describe("3 — the library faithfully transcribes the v3 theme export", () => {
  test("visible_if counts match ground truth (11 / 12 / 1)", () => {
    expect(countVisibleIf(PRODUCT_DETAILS_SCHEMA)).toBe(11);
    expect(countVisibleIf(PRODUCT_MEDIA_GALLERY_SCHEMA)).toBe(12);
    expect(countVisibleIf(PRODUCT_INFORMATION_SCHEMA)).toBe(1);
  });
  test("schema names resolve through the locale file", () => {
    expect(PRODUCT_DETAILS_SCHEMA.name).toBe("Details");
    expect(PRODUCT_MEDIA_GALLERY_SCHEMA.name).toBe("Product media");
    expect(PRODUCT_INFORMATION_SCHEMA.name).toBe("Product information");
    expect(resolveSchemaLabel("t:settings.make_details_sticky_desktop")).toBe(
      "Sticky on desktop",
    );
    expect(resolveSchemaLabel("t:options.fit_content")).toBe("Fit");
  });
  test("no unresolved t: key survives anywhere in the library", () => {
    for (const schema of [
      PRODUCT_DETAILS_SCHEMA,
      PRODUCT_MEDIA_GALLERY_SCHEMA,
      PRODUCT_INFORMATION_SCHEMA,
    ]) {
      expect(schema.name.startsWith("t:")).toBe(false);
      for (const s of schema.settings) {
        for (const v of [s.label, s.content, s.info]) {
          if (v) expect(v.startsWith("t:"), `${schema.id}:${s.id}`).toBe(false);
        }
        for (const o of s.options) {
          expect(o.label.startsWith("t:")).toBe(false);
        }
      }
    }
  });
  test("Product Details setting ids, in the source file's order", () => {
    const ids = PRODUCT_DETAILS_SCHEMA.settings
      .map((s) => s.id)
      .filter((x) => x !== null);
    expect(ids).toEqual([
      "width",
      "custom_width",
      "width_mobile",
      "custom_width_mobile",
      "height",
      "details_position",
      "gap",
      "sticky_details_desktop",
      "background_media",
      "background_color",
      "video",
      "video_position",
      "background_image",
      "background_image_position",
      "border",
      "border_width",
      "border_opacity",
      "border_color",
      "border_radius",
      "padding-block-start",
      "padding-block-end",
      "padding-inline-start",
      "padding-inline-end",
    ]);
  });
  test("Product Details groups are the schema's header entries", () => {
    expect(
      libraryGroupsOf(PRODUCT_DETAILS_SCHEMA).map((g) => g.header?.content),
    ).toEqual(["Size", "Layout", "Appearance", "Borders", "Padding"]);
    expect(
      libraryGroupsOf(PRODUCT_MEDIA_GALLERY_SCHEMA).map(
        (g) => g.header?.content ?? null,
      ),
    ).toEqual([null, "Grid", "Carousel", "Thumbnails", "Media", "Padding"]);
    expect(
      libraryGroupsOf(PRODUCT_INFORMATION_SCHEMA).map((g) => g.header?.content),
    ).toEqual(["Layout", "Padding"]);
  });
  test("labels, bounds and defaults come from the source schema", () => {
    const byId = new Map(
      PRODUCT_DETAILS_SCHEMA.settings.map((s) => [s.id, s]),
    );
    expect(byId.get("width")?.label).toBe("Width");
    expect(byId.get("width")?.options.map((o) => o.label)).toEqual([
      "Fit",
      "Fill",
      "Custom",
    ]);
    expect(byId.get("gap")?.label).toBe("Gap");
    const cw = byId.get("custom_width");
    expect([cw?.min, cw?.max, cw?.step, cw?.unit, cw?.default]).toEqual([
      0, 100, 1, "%", 100,
    ]);
    const defaults = schemaDefaultValues(PRODUCT_DETAILS_SCHEMA);
    expect(defaults.width).toBe("fill");
    expect(defaults.height).toBe("fit");
    expect(defaults.gap).toBe(12);
    expect(defaults.background_media).toBe("none");
    expect(defaults.border).toBe("none");
    const mg = new Map(
      PRODUCT_MEDIA_GALLERY_SCHEMA.settings.map((s) => [s.id, s]),
    );
    const tw = mg.get("thumbnail_width");
    expect([tw?.min, tw?.max, tw?.default]).toEqual([44, 72, 64]);
    expect(mg.get("media_presentation")?.info).toBe(
      "Carousel is always used on mobile",
    );
    const pi = schemaDefaultValues(PRODUCT_INFORMATION_SCHEMA);
    expect(pi.content_width).toBe("content-center-aligned");
    expect(pi.gap).toBe(16);
    expect(
      PRODUCT_INFORMATION_SCHEMA.settings.find((s) => s.id === "gap")?.step,
    ).toBe(4);
  });
  test("the library binds to the editor's node ids", () => {
    expect(librarySchemaForNode("product_details")?.sourceFile).toBe(
      "blocks/_product-details.liquid",
    );
    expect(librarySchemaForNode("gallery")?.sourceFile).toBe(
      "blocks/_product-media-gallery.liquid",
    );
    expect(librarySchemaForNode("product_information")?.sourceFile).toBe(
      "sections/product-information.liquid",
    );
    expect(librarySchemaForNode("intro")).toBeNull();
  });
});

describe("3b — Product Details inspector contents under live values", () => {
  const visibleIds = (values: SchemaValues) =>
    visibleLibraryGroups(PRODUCT_DETAILS_SCHEMA, {
      ...schemaDefaultValues(PRODUCT_DETAILS_SCHEMA),
      ...values,
    }).flatMap((g) => g.settings.map((s) => s.id));

  test("at schema defaults the conditional rows stay hidden", () => {
    const ids = visibleIds({});
    // Always-on rows:
    for (const id of [
      "width",
      "width_mobile",
      "height",
      "gap",
      "sticky_details_desktop",
      "background_color",
      "border",
      "border_radius",
    ]) {
      expect(ids, `expected ${id} visible`).toContain(id);
    }
    // App-owned rows never render (global cleanup 2026-11-27: the
    // background-media family is hidden, listed in
    // APP_OWNED_SETTINGS — never a dead control):
    expect(ids).not.toContain("background_media");
    // Conditional rows hidden at defaults:
    for (const id of [
      "custom_width",
      "custom_width_mobile",
      "details_position",
      "video",
      "video_position",
      "background_image",
      "background_image_position",
      "border_width",
      "border_opacity",
      "border_color",
    ]) {
      expect(ids, `expected ${id} hidden`).not.toContain(id);
    }
  });
  test("flipping the controlling settings reveals exactly their rows", () => {
    const ids = visibleIds({
      width: "custom",
      height: "fill",
      background_media: "video",
      border: "solid",
    });
    expect(ids).toContain("custom_width");
    expect(ids).toContain("details_position");
    // video / video_position stay hidden even when their (hidden)
    // controlling setting flips: they are app-owned, not live rows.
    expect(ids).not.toContain("video");
    expect(ids).not.toContain("video_position");
    expect(ids).toContain("border_width");
    expect(ids).toContain("border_opacity");
    expect(ids).toContain("border_color");
    // background_color belongs to the "none" branch only:
    expect(ids).not.toContain("background_color");
    expect(ids).not.toContain("background_image");
  });
  test("media gallery: grid/carousel swap whole groups live", () => {
    const at = (values: SchemaValues) =>
      visibleLibraryGroups(PRODUCT_MEDIA_GALLERY_SCHEMA, {
        ...schemaDefaultValues(PRODUCT_MEDIA_GALLERY_SCHEMA),
        content_width: "content-center-aligned",
        ...values,
      });
    const grid = at({ media_presentation: "grid" });
    expect(grid.map((g) => g.header?.content ?? null)).toContain("Grid");
    expect(
      grid.flatMap((g) => g.settings.map((s) => s.id)),
    ).toContain("media_columns");
    const carousel = at({ media_presentation: "carousel" });
    expect(carousel.map((g) => g.header?.content ?? null)).not.toContain(
      "Grid",
    );
    expect(
      carousel.flatMap((g) => g.settings.map((s) => s.id)),
    ).toContain("icons_style");
    // Thumbnails group appears only when a pagination picks it:
    expect(carousel.map((g) => g.header?.content ?? null)).not.toContain(
      "Thumbnails",
    );
    const thumbs = at({
      media_presentation: "carousel",
      slideshow_mobile_controls_style: "thumbnails",
    });
    expect(thumbs.map((g) => g.header?.content ?? null)).toContain(
      "Thumbnails",
    );
  });
});

describe("4 — the inspector's row contract in the editor source", () => {
  test("panel is 300px and the sidebar matches it (user 2026-11-27 15:23: both panels equal at 300px — supersedes the shell round's 320px inspector / 272px sidebar)", () => {
    expect(editorSrc).toContain("lg:w-[300px]");
    expect(editorSrc).toContain("md:w-[300px]");
    expect(editorSrc).not.toContain("lg:w-[320px]");
    expect(editorSrc).not.toContain("lg:w-[288px]");
  });
  test("every schema row uses the strict 110px + 1fr grid", () => {
    // PRow, PxSlider and SizePair rows all share the one grid.
    const grids = editorSrc.match(/grid-cols-\[110px_minmax\(0,1fr\)\]/g);
    expect(grids?.length).toBeGreaterThanOrEqual(3);
    // Labels truncate instead of overlapping the control column.
    // (Label size: 15px since the user's 2026-11-27 15:22 bump.)
    expect(editorSrc).toContain("min-w-0 truncate text-[15px]");
  });
  test("numeric boxes are 56×28px with 12px text; toggle is a 32×18px pill with a 14px knob", () => {
    expect(editorSrc).toContain("h-7 min-h-0 w-14");
    expect(editorSrc).toContain("function PToggle");
    expect(editorSrc).toContain('role="switch"');
    expect(editorSrc).toContain("h-[18px] min-h-0 w-8 shrink-0 rounded-full");
    expect(editorSrc).toContain("h-[14px] w-[14px] rounded-full");
  });
  test("the global 2rem tap-target floor cannot inflate panel controls", async () => {
    // Measured live in the probe round: @layer base's
    // min-height: 2rem floored the range input at 32px (thick
    // pill track instead of 4px) and the h-5 toggle at 32px
    // (a circle, not a pill). The panel's compact controls opt
    // out explicitly.
    const themeCss = await Bun.file("client/src/theme.css").text();
    const rangeRule = themeCss.slice(
      themeCss.indexOf('input[type="range"].csp-range {'),
      themeCss.indexOf('input[type="range"].csp-range {') + 500,
    );
    expect(rangeRule).toContain("min-height: 0");
    expect(rangeRule).toContain("height: 4px");
  });
  test("the three library schemas are bound into the panel", () => {
    expect(editorSrc).toContain('libraryGroups("product_details")');
    expect(editorSrc).toContain('libraryGroups("gallery")');
    expect(editorSrc).toContain('libraryGroups("product_information")');
    expect(editorSrc).toContain("controlForSettingType");
    expect(editorSrc).toContain("visibleLibraryGroups");
  });
  test("helper text renders under its control at 12px, never in-row", () => {
    // 12px since the user's 2026-11-27 15:22 panel-text bump
    // (helper text was 11px before it).
    expect(editorSrc).toContain("pl-[122px] text-[12px]");
  });
});

describe("5 — the left tree is generated from template order + block_order", () => {
  const draft = draftJson as unknown as Draft;
  const form = applyDraft(
    blankForm(),
    draft,
    draftJson.sourceUrl ?? "https://stepprs.com/products/massage",
  );
  const modules = modulesFromDetected(draft.detectedSections);
  const tree = buildEditorTree(form, modules);

  test("top-level nodes follow the module (template) order", () => {
    const moduleNodes = tree.filter((n) => n.kind === "module");
    expect(moduleNodes.map((n) => n.moduleId)).toEqual(
      modules.map((m) => m.id),
    );
  });
  test("Product Details expands section → group → blocks in block_order", () => {
    const pd = tree.find((n) => n.moduleId === "product_details");
    expect(pd?.label).toBe("Product Details");
    const content = pd?.children?.find((c) => c.kind === "content");
    const group = content?.children?.find((c) => c.id === "details:group");
    expect(group?.label).toBe("Details");
    const headerGroup = group?.children?.find(
      (c) => c.id === "details:group-header",
    );
    expect(headerGroup?.label).toBe("Header");
    // The header group's blocks lead the block_order (rating/title/
    // text/price are the buy box's first blocks in the source's own
    // order — the short description is its own Text block).
    const order = detailsBlockOrder(form);
    expect(headerGroup?.children?.map((c) => c.id)).toEqual(
      order
        .filter((k) => ["rating", "title", "text", "price"].includes(k))
        .map((k) => `details:${k}`),
    );
    // Every present block of block_order appears exactly once in the
    // Details subtree, in order.
    const flat: string[] = [];
    const walk = (ns: EditorTreeNode[] | undefined) => {
      for (const n of ns ?? []) {
        // Tier rows are list items of the Bundle group, not
        // block_order entries — skip them here.
        if (n.kind === "block" && !n.id.startsWith("details:tier-")) {
          flat.push(n.id);
        }
        if (n.children) walk(n.children);
      }
    };
    walk(group?.children);
    const presentBlocks = order.map((k) => `details:${k}`);
    for (const id of flat) expect(presentBlocks).toContain(id);
    const positions = flat.map((id) => presentBlocks.indexOf(id));
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });
  test("module labels are the standard English section headings", () => {
    const byId = new Map(tree.map((n) => [n.moduleId, n.label]));
    expect(byId.get("gallery")).toBe("Gallery");
    expect(byId.get("product_details")).toBe("Product Details");
    expect(byId.get("faq")).toBe("FAQ");
    expect(byId.get("difference")).toBe("Before / After");
    expect(byId.get("expert")).toBe("Expert Recommendation");
    expect(byId.get("ebook")).toBe("Free eBook");
  });
});
