// Code page tests (2026-11-26 rebuild): the page is now the
// measured Shopify code editor — Activity Bar, ~348px Explorer
// with the 8 theme folders, title bar with the theme-name pill,
// tab bar with a text Save, breadcrumb, a REAL Monaco editor
// bundled locally (never the CDN build @monaco-editor/react
// defaults to), minimap off, and the icon-count status bar.
// Monaco itself needs a DOM, so its live render is verified by
// the probe screenshots; these tests lock the chrome markup, the
// file mapping (including user-created files) and the no-CDN /
// token-colour invariants in source.

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { blankForm, type CloneForm } from "../client/src/clone-shared";
import {
  CodeEditorPage,
  codeFileForNode,
  type CodePageFile,
} from "../client/src/code-editor";

const form: CloneForm = {
  ...blankForm(),
  brand: "InsoleAir",
  productName: "Massage Insoles",
  sourceUrl: "https://stepprs.com/products/massage",
};
const files: CodePageFile[] = [
  { nodeId: "gallery", label: "Gallery" },
  { nodeId: "details:title", label: "Title" },
  { nodeId: "__settings__", label: "Store settings" },
  { nodeId: "__template__", label: "Product template" },
  { nodeId: "file:snippets/promo-banner.liquid", label: "promo-banner.liquid" },
];
const seed = (nodeId: string) =>
  nodeId.startsWith("__")
    ? '{\n  "current": {}\n}'
    : "{% if x %}\n  a\n{% endif %}";

function render(activeNodeId: string, codeText = seed(activeNodeId)) {
  return renderToStaticMarkup(
    createElement(CodeEditorPage, {
      form,
      files,
      activeNodeId,
      codeText,
      codeSaved: false,
      caret: { ln: 1, col: 1 },
      drafts: {},
      seedFor: seed,
      originalFor: seed,
      onTextChange: () => {},
      onCaretChange: () => {},
      onSwitchFile: () => {},
      onSave: () => {},
      onReset: () => {},
      onClose: () => {},
      onCreateFile: () => {},
    }),
  );
}

describe("file mapping", () => {
  test("user-created files map to their folder and name", () => {
    expect(codeFileForNode("file:snippets/promo-banner.liquid")).toEqual({
      folder: "snippets",
      file: "promo-banner.liquid",
    });
    expect(codeFileForNode("file:sections/hero-alt.liquid")).toEqual({
      folder: "sections",
      file: "hero-alt.liquid",
    });
  });
});

describe("the measured chrome", () => {
  const page = render("gallery");

  test("explorer: caption, UPPERCASE name, all 8 folders, 348px", () => {
    expect(page).toContain("EXPLORER");
    expect(page).toContain("INSOLEAIR");
    for (const folder of [
      "assets",
      "blocks",
      "config",
      "layout",
      "locales",
      "sections",
      "snippets",
      "templates",
    ]) {
      expect(page, folder).toContain(folder);
    }
    expect(page).toContain("w-[348px]");
    expect(page).toContain("bg-[#f8f8f8]");
  });

  test("files land in their folders, user files included", () => {
    expect(page).toContain("gallery.liquid");
    expect(page).toContain("details-title.liquid");
    expect(page).toContain("settings_data.json");
    expect(page).toContain("product.json");
    expect(page).toContain("promo-banner.liquid");
    // Full-path tooltip on file rows.
    expect(page).toContain('title="snippets/promo-banner.liquid"');
  });

  test("the four explorer actions and the accordions exist", () => {
    for (const label of [
      "Tạo file mới trong thư mục sections",
      "Tạo thư mục mới",
      "Làm mới cây file",
      "Thu gọn mọi thư mục",
    ]) {
      expect(page, label).toContain(label);
    }
    for (const acc of ["OUTLINE", "TIMELINE", "REFERENCES", "DEPENDENCIES"]) {
      expect(page, acc).toContain(acc);
    }
  });

  test("title pill carries the theme name; tab bar has text Save + Split + ...", () => {
    expect(page).toContain("rounded-full");
    expect(page).toContain(">Save<");
    expect(page).toContain("Split Editor");
    expect(page).toContain("Thêm thao tác với file");
    // Breadcrumb: sections › gallery.liquid
    expect(page).toContain("gallery.liquid");
  });

  test("status bar: domain + icon counts, NO 'No Problems' text", () => {
    expect(page).toContain("stepprs.com");
    expect(page).toContain("⊗ 0");
    expect(page).toContain("⚠ 0");
    expect(page).not.toContain("No Problems");
    expect(page).toContain("Ln 1, Col 1");
    expect(page).toContain("Spaces: 2");
    expect(page).toContain("UTF-8");
    expect(page).toContain("{} Liquid");
    expect(page).toContain("Layout: US");
  });

  test("SSR shows the honest Monaco loading state (the browser probe verifies the real editor)", () => {
    expect(page).toContain("Đang nạp trình sửa code Monaco…");
  });

  // CHANGED 2026-11-26 (production round, item 2 — two-way sync):
  // the product template JSON is now EDITABLE (saving it applies
  // its order/blocks back to the visual editor), so Save shows for
  // __template__; only the store-settings JSON stays view-only.
  test("the template JSON reports 'JSON with Comments' and SHOWS Save (editable, two-way sync)", () => {
    const json = render("__template__");
    expect(json).toContain("JSON with Comments");
    expect(json).toContain(">Save<");
  });

  test("the settings JSON still hides Save (view-only)", () => {
    const json = render("__settings__");
    expect(json).toContain("JSON with Comments");
    expect(json).not.toContain(">Save<");
    expect(json).toContain("chỉ xem");
  });
});

describe("Monaco wiring invariants (source)", () => {
  test("monaco is bundled locally — the loader never points at a CDN", async () => {
    const setup = await Bun.file("client/src/monaco-setup.ts").text();
    expect(setup).toContain('from "monaco-editor"');
    expect(setup).toContain("loader.config({ monaco })");
    expect(setup).not.toContain("cdn.jsdelivr");
    expect(setup).not.toContain("https://cdn");
    const page = await Bun.file("client/src/code-editor.tsx").text();
    // Dynamic import only: tests and SSR never evaluate monaco.
    expect(page).toContain('import("./monaco-setup")');
    // (A type-only import of MonacoEditorInstance is fine — it is
    // erased at build time and evaluates nothing.)
    expect(page).not.toContain("loader.config");
    // The fallback is LOUD: banner + retry, never silent.
    expect(page).toContain("đang dùng trình xem dự phòng");
    expect(page).toContain("Thử nạp lại Monaco");
  });

  test("the theme carries the measured token colours; minimap defaults off", async () => {
    const setup = await Bun.file("client/src/monaco-setup.ts").text();
    for (const hex of ["AF00DB", "0000FF", "0451A5", "A31515", "008000"]) {
      expect(setup, hex).toContain(hex);
    }
    const page = await Bun.file("client/src/code-editor.tsx").text();
    expect(page).toContain("const [minimap, setMinimap] = useState(false);");
    expect(page).toContain("minimap: { enabled: minimap }");
    expect(page).toContain("lineHeight: 22");
    expect(page).toContain('lineNumbers: "on"');
    expect(page).toContain("folding: true");
  });
});
