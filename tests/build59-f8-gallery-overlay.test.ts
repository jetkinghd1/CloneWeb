// Build 59 (F8): Steppillow report 189 — region card count
// source 8 vs clone 9 in the buy box. The clone's gallery
// had a 9th slide: the source's trust-badge graphic
// (Stepillow_2.png, 143x48), which the theme stamps inside
// EVERY slide container. galleryClusterFiles swept it in
// as a gallery file (first in DOM order, so it became the
// gallery's first slide). Fix: overlay chrome exclusion —
// a file whose instances are small (<50% of the rail's
// widest media) and whose centers land inside >=2 distinct
// slide cells (the rail's full-size media rects) is an
// overlay repeated per slide, not slide content. A
// duplicated FULL-SIZE slide owns its cells and is kept.
import { describe, expect, test } from "bun:test";
import { galleryClusterFiles } from "../server/src/actions";

type E = {
  nid: number;
  parentNid: number;
  tag: string;
  cls?: string;
  sec?: string;
  secSelf?: boolean;
  src?: string;
  rect: [number, number, number, number];
};

const SEC = "shopify-section-template--1__main";
function base(): E[] {
  return [
    { nid: 1, parentNid: 0, tag: "SECTION", cls: "shopify-section", sec: SEC, secSelf: true, rect: [0, 0, 1400, 900] },
    { nid: 2, parentNid: 1, tag: "DIV", cls: "product__media-wrapper", sec: SEC, rect: [0, 0, 730, 900] },
    { nid: 3, parentNid: 2, tag: "UL", cls: "product__media-list", sec: SEC, rect: [0, 0, 730, 730] },
    { nid: 20, parentNid: 1, tag: "FORM", cls: "product-form", sec: SEC, rect: [760, 0, 500, 900] },
  ];
}
function slide(nidBase: number, parent: number, x: number, file: string, badgeFile?: string): E[] {
  const out: E[] = [
    { nid: nidBase, parentNid: parent, tag: "LI", cls: "product__media-item", sec: SEC, rect: [x, 0, 715, 715] },
    { nid: nidBase + 1, parentNid: nidBase, tag: "IMG", sec: SEC, src: `https://cdn.example.com/files/${file}`, rect: [x, 0, 715, 715] },
  ];
  if (badgeFile) {
    out.push({
      nid: nidBase + 2, parentNid: nidBase, tag: "IMG", sec: SEC,
      src: `https://cdn.example.com/files/${badgeFile}`,
      rect: [x + 560, 660, 143, 48],
    });
  }
  return out;
}

describe("Build 59 F8 — gallery overlay chrome is not a slide", () => {
  test("a badge repeated inside every slide is excluded; the 3 slides remain", () => {
    const map = [
      ...base(),
      ...slide(10, 3, 0, "a.png", "badge.png"),
      ...slide(13, 3, 755, "b.png", "badge.png"),
      ...slide(16, 3, 1510, "c.png", "badge.png"),
    ];
    expect(galleryClusterFiles(map as never)).toEqual(["a.png", "b.png", "c.png"]);
  });

  test("counterfactual: a duplicated full-size slide is kept (it owns its cells)", () => {
    const map = [
      ...base(),
      ...slide(10, 3, 0, "a.png"),
      ...slide(13, 3, 755, "b.png"),
      ...slide(16, 3, 1510, "a.png"),
    ];
    expect(galleryClusterFiles(map as never)).toEqual(["a.png", "b.png"]);
  });

  test("counterfactual: a small image appearing in only ONE slide stays (single-instance art)", () => {
    const map = [
      ...base(),
      ...slide(10, 3, 0, "a.png", "badge.png"),
      ...slide(13, 3, 755, "b.png"),
      ...slide(16, 3, 1510, "c.png"),
    ];
    // Build 60 (B60-1) SUPERSEDES this expectation: the
    // Gemini ruling generalized the chrome rule with the
    // HOSTED branch — a sub-primary graphic inside a cell
    // that owns a primary medium is overlay chrome even in
    // a single cell (it is not itself a slide). Under F8's
    // narrower >=2-cells rule the file set kept it; under
    // the shared B60 selection it is excluded. The general
    // case is pinned in tests/build60-gallery-slides.test.ts
    // ("hosted by exactly one cell").
    expect(galleryClusterFiles(map as never)).not.toContain("badge.png");
    expect(galleryClusterFiles(map as never)).toEqual(["a.png", "b.png", "c.png"]);
  });
});
