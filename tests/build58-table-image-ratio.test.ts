import { describe, expect, test } from "bun:test";
import { guardTableCellImages } from "../client/src/export";

// Build 58 · A4 — table/comparison-cell images keep their
// intrinsic ratio. A cell (or a builder rule forcing
// width:100%/height:100%) can hand a logo a box whose
// ratio its artwork does not have; object-fit: fill (the
// default) stretches it — the eye-caught Stepprs logo in
// the comparison table. The construct stamps
// object-fit: contain inline on every img inside a
// td/th, on both render surfaces (via finalizePreservedHtml
// and the Liquid path).

describe("Build 58 · A4 — guardTableCellImages", () => {
  test("an img in a th/td gains object-fit: contain", () => {
    const out = guardTableCellImages(
      `<table><thead><tr><th><img src="logo.webp" width="100" height="29"></th></tr></thead>` +
        `<tbody><tr><td><span><img src="a.png"></span></td></tr></tbody></table>`,
    );
    expect(out).toContain('src="logo.webp" width="100" height="29" style="object-fit:contain"');
    expect(out).toContain('src="a.png" style="object-fit:contain"');
  });
  test("counterfactual: an img outside any cell is untouched", () => {
    const html = `<div><img src="hero.png"></div><table><tr><td>text</td></tr></table>`;
    expect(guardTableCellImages(html)).toBe(html);
  });
  test("an existing inline style is extended, an existing object-fit respected", () => {
    const out = guardTableCellImages(
      `<table><tr><td><img src="x.png" style="border:0"></td>` +
        `<td><img src="y.png" style="object-fit:cover"></td></tr></table>`,
    );
    expect(out).toContain('style="border:0;object-fit:contain"');
    expect(out).toContain('style="object-fit:cover"');
    expect(out).not.toContain("object-fit:cover;object-fit:contain");
  });
  test("self-closing + nested-table imgs are handled", () => {
    const out = guardTableCellImages(
      `<table><tr><td><img src="z.png" /></td></tr></table>`,
    );
    expect(out).toContain('style="object-fit:contain"/>');
  });
});
