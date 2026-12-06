import { describe, expect, test } from "bun:test";
import {
  preservedSectionHtml,
  sectionHasVariantGallery,
  marqueeStripHtml,
} from "../client/src/export";

// Build 57 · WS4 — preserved-surface behavior bindings:
// (1) the variant→gallery controller ships only with
// sections whose own markup carries a variant picker AND
// a data-media-id gallery; (2) the archetype marquee
// carries its runtime fill (measured group, even clones,
// >= 2x coverage, speed re-timed from the real width).

const dawnBuyBox = {
  id: "sec-main",
  sourceSectionId: "template--1__main",
  settings: [],
  blocks: [],
  html: `<product-form><form action="/cart/add"><input type="hidden" name="id" value="111">` +
    `<variant-radios><input type="radio" data-variant-id="111" checked><input type="radio" data-variant-id="222"></variant-radios></form></product-form>` +
    `<ul class="product__media-list"><li data-media-id="9001"><img src="a.jpg"></li><li data-media-id="9002"><img src="b.jpg"></li></ul>` +
    `<script type="application/json">{"variants":[{"id":111,"featured_media":{"id":9001}},{"id":222,"featured_media":{"id":9002}}]}<\/script>`,
  css: "",
} as never;

describe("Build 57 · WS4 — variant gallery controller", () => {
  test("gate: media ids + a variant surface are both required", () => {
    expect(sectionHasVariantGallery((dawnBuyBox as { html: string }).html)).toBe(true);
    expect(sectionHasVariantGallery(`<ul><li data-media-id="1"></li></ul>`)).toBe(false);
    expect(sectionHasVariantGallery(`<form><input name="id" value="1"></form>`)).toBe(false);
    expect(sectionHasVariantGallery(`<p>plain section</p>`)).toBe(false);
  });

  test("a Dawn-shaped preserved buy box ships the controller", () => {
    const out = preservedSectionHtml(dawnBuyBox);
    expect(out).toContain("data-media-id");
    expect(out).toContain("featured_media");
    expect(out).toContain('name="id"');
  });

  test("a plain preserved section ships no controller", () => {
    const plain = { id: "sec-x", sourceSectionId: "template--1__rich", settings: [], blocks: [], html: `<div class="rich-text"><h2>Hello</h2></div>`, css: "" } as never;
    const out = preservedSectionHtml(plain);
    expect(out).not.toContain("featured_media");
  });
});

describe("Build 57 · WS4 — marquee fill", () => {
  test("the strip ships two groups + the measured runtime fill", () => {
    const form = { marqueeItems: ["Free shipping", "30-day returns"], marqueeFontPx: 19, moduleStyles: {} } as never;
    const out = marqueeStripHtml(form, ["Free shipping", "30-day returns"]);
    expect(out).toContain("data-marquee-track");
    expect(out).toContain("csp-marquee");
    expect(out).toContain("track.scrollWidth");
    expect(out).toContain("animationDuration");
  });
});
