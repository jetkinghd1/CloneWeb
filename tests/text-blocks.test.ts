// Workstream A/B/D round (2026-11-27) — the shared text-block
// frame, its live consumption, the analyzer pre-fill, and the two
// compliance rules, locked by tests:
// A1. Product title / Text / Price bind to ONE standard frame
//     transcribed from the v3 theme export (blocks/product-title,
//     text, price.liquid): Content · Layout (Width / Max width /
//     Alignment) · Typography (Preset) · Appearance · Padding.
// A2. The clone maps into the frame: <h1>/product name → the
//     Product title block; the short description → its OWN Text
//     block in the tree, the canvas and the exports.
// A3. Values consume LIVE: Alignment/padding/colour/preset from
//     schemaValues reach the generated preview HTML styles.
// A4. The analyzer pre-fills from the source title's own declared
//     CSS (extractTitleStyle) and applyDraft seeds the block —
//     user edits win over the seed.
// D1. The Shopify zip keeps assets/ FLAT; subfolders exist only in
//     the Download Media zip (gallery/ + sections/).
// D2. No enabled module with renderable HTML is dropped from the
//     OS 2.0 project (the Custom Liquid fallback catches whatever
//     the library cannot generate).

import { describe, expect, test } from "bun:test";
import {
  PRICE_SCHEMA,
  PRODUCT_TITLE_SCHEMA,
  TEXT_BLOCK_SCHEMA,
  libraryGroupsOf,
  librarySchemaForNode,
  visibleLibraryGroups,
} from "../client/src/schema-library";
import {
  applyDraft,
  blankForm,
  buildEditorTree,
  detailsBlockPresent,
  modulesFromDetected,
  textBlockCss,
  textBlockValues,
  type CloneForm,
  type Draft,
} from "../client/src/clone-shared";
import {
  buildPreviewHtml,
  detailsBlockHtml,
  sectionHtml,
  type ExportOptions,
} from "../client/src/export";
import {
  buildShopifyProject,
  collectMediaZipEntries,
  collectShopifyAssets,
} from "../client/src/shopify-export";
import { extractTitleStyle } from "../server/src/actions";

const draftJson = await Bun.file("tests/fixtures/stepprs-draft.json").json();
const draft = draftJson as Draft;
const form: CloneForm = applyDraft(
  blankForm(),
  draft,
  "https://stepprs.com/products/massage",
);
const modules = modulesFromDetected(draft.detectedSections);
const opts: ExportOptions = { baseUrl: "./", forExport: false };

describe("A1 — the shared text-block frame", () => {
  test("the three buy-box text blocks bind to the library schemas", () => {
    expect(librarySchemaForNode("details:title")?.id).toBe("product_title");
    expect(librarySchemaForNode("details:text")?.id).toBe("text_block");
    expect(librarySchemaForNode("details:price")?.id).toBe("price");
  });

  test("product title groups are Layout / Typography / Appearance / Padding", () => {
    const headers = libraryGroupsOf(PRODUCT_TITLE_SCHEMA)
      .map((g) => g.header?.content)
      .filter(Boolean);
    expect(headers).toEqual(["Layout", "Typography", "Appearance", "Padding"]);
  });

  test("setting ids match the v3 source files, in order", () => {
    const ids = (s: typeof PRODUCT_TITLE_SCHEMA) =>
      s.settings.map((x) => x.id).filter(Boolean);
    expect(ids(PRODUCT_TITLE_SCHEMA)).toEqual([
      "width", "max_width", "alignment",
      "type_preset", "font", "font_size", "line_height", "letter_spacing", "case", "wrap",
      "text_color", "background", "background_color", "corner_radius",
      "padding-block-start", "padding-block-end", "padding-inline-start", "padding-inline-end",
    ]);
    expect(ids(TEXT_BLOCK_SCHEMA)[0]).toBe("text");
    expect(ids(PRICE_SCHEMA)).toContain("show_sale_price_first");
  });

  test("no raw t: key survives in the text-block schemas", () => {
    for (const s of [PRODUCT_TITLE_SCHEMA, TEXT_BLOCK_SCHEMA, PRICE_SCHEMA]) {
      for (const st of s.settings) {
        for (const v of [st.label, st.content, st.info]) {
          if (v) expect(v.startsWith("t:")).toBe(false);
        }
        for (const o of st.options) expect(o.label.startsWith("t:")).toBe(false);
      }
    }
  });

  test("Alignment hides at Fit width and appears at Fill (the schema's own visible_if)", () => {
    const atFit = visibleLibraryGroups(PRODUCT_TITLE_SCHEMA, {
      ...textBlockValues(form, "details:title"),
      width: "fit-content",
    });
    const fitIds = atFit.flatMap((g) => g.settings.map((s) => s.id));
    expect(fitIds).not.toContain("alignment");
    const atFill = visibleLibraryGroups(PRODUCT_TITLE_SCHEMA, {
      ...textBlockValues(form, "details:title"),
      width: "100%",
    });
    expect(atFill.flatMap((g) => g.settings.map((s) => s.id))).toContain("alignment");
  });
});

describe("A2 — clone → block mapping", () => {
  test("the short description is its own Text block in the tree", () => {
    const tree = buildEditorTree(form, modules);
    const pd = tree.find((n) => n.id === "product_details");
    const ids: string[] = [];
    const walk = (ns: typeof tree) => {
      for (const n of ns) {
        ids.push(n.id);
        if (n.children) walk(n.children);
      }
    };
    walk(pd?.children ?? []);
    expect(ids).toContain("details:text");
    expect(detailsBlockPresent(form, "text")).toBe(true);
    const noTagline: CloneForm = { ...form, tagline: "  " };
    expect(detailsBlockPresent(noTagline, "text")).toBe(false);
  });
});

describe("A3 — values consume live", () => {
  test("textBlockCss resolves alignment, preset size and padding", () => {
    const css = textBlockCss({
      width: "100%",
      alignment: "center",
      type_preset: "h2",
      "padding-block-start": 12,
    });
    expect(css.textAlign).toBe("center");
    expect(css.presetFontPx).toBe(34);
    expect(css.paddingTop).toBe(12);
    expect(css.fill).toBe(true);
  });

  test("a stored Center alignment centres the title in the generated HTML", () => {
    const centered: CloneForm = {
      ...form,
      schemaValues: {
        ...(form.schemaValues ?? {}),
        "details:title": { alignment: "center", width: "100%" },
      },
    };
    const html = detailsBlockHtml(centered, "title");
    expect(html).toContain("text-align:center");
    const page = buildPreviewHtml(centered, modules, opts);
    expect(page).toContain("text-align:center");
  });

  test("the Text block renders the tagline separately from the title", () => {
    const titleHtml = detailsBlockHtml(form, "title");
    expect(titleHtml).toContain(form.productName);
    expect(titleHtml).not.toContain(form.tagline.trim());
    const textHtml = detailsBlockHtml(form, "text");
    expect(textHtml).toContain("Soothing Comfort");
  });
});

describe("A4 — analyzer pre-fill from the source title's CSS", () => {
  test("inline style: alignment, colour and padding are read", () => {
    const html = `<h1 style="text-align: center; color: #123456; padding-top: 8px">Massage Insoles</h1>`;
    expect(extractTitleStyle(html, "Massage Insoles")).toEqual({
      alignment: "center",
      color: "#123456",
      paddingTop: 8,
    });
  });

  test("utility alignment class is read; undeclared style stays absent", () => {
    expect(
      extractTitleStyle(`<h1 class="text-center foo">X</h1>`, "X").alignment,
    ).toBe("center");
    expect(extractTitleStyle(`<h1>X</h1>`, "X")).toEqual({});
    expect(extractTitleStyle("", "X")).toEqual({});
  });

  test("applyDraft seeds the Product title block; user values win", () => {
    // Re-applying the SAME page's draft (the form's own sourceUrl)
    // preserves the user's values; a different page's draft would
    // start from a blank form instead (cross-page isolation, see
    // tests/extraction-fidelity).
    const seeded = applyDraft(
      form,
      { ...draft, titleStyle: { alignment: "center", paddingTop: 10 } } as Draft,
      "https://stepprs.com/products/massage",
    );
    expect(seeded.schemaValues?.["details:title"]?.alignment).toBe("center");
    expect(seeded.schemaValues?.["details:title"]?.["padding-block-start"]).toBe(10);
    const userForm: CloneForm = {
      ...form,
      schemaValues: { "details:title": { alignment: "right" } },
    };
    const reseeded = applyDraft(
      userForm,
      { ...draft, titleStyle: { alignment: "center" } } as Draft,
      "https://stepprs.com/products/massage",
    );
    expect(reseeded.schemaValues?.["details:title"]?.alignment).toBe("right");
  });
});

describe("D — compliance rules", () => {
  test("D1: Shopify assets are flat file names (no subfolders)", () => {
    for (const a of collectShopifyAssets(form)) {
      expect(a.fileName).not.toContain("/");
    }
    const project = buildShopifyProject(form, modules, opts);
    for (const f of project.files) {
      expect(f.path.startsWith("assets/")).toBe(false);
    }
  });

  test("D1: the media zip organises gallery/ + sections/ only", () => {
    const entries = collectMediaZipEntries(form);
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(e.path.startsWith("gallery/") || e.path.startsWith("sections/")).toBe(true);
    }
    expect(entries.some((e) => e.path.startsWith("gallery/gallery-"))).toBe(true);
  });

  test("D2: every enabled module with renderable HTML lands in the OS 2.0 template", () => {
    const project = buildShopifyProject(form, modules, opts);
    const order = (project.template.order as string[]) ?? [];
    for (const mod of modules) {
      if (!mod.enabled || mod.id === "product_details") continue;
      const html = sectionHtml(mod.id, form, opts);
      if (html && html.trim()) {
        expect(order).toContain(`clone_${mod.id}`);
      }
    }
  });
});
