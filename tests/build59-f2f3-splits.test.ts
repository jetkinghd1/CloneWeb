// Build 59 (F2/F3): two formation defects on the Stepprs
// fresh-capture draft (207), both fixed as general mechanisms.
//
// F2 — the preservation cssPool ordered inlineCss BEFORE
// externalCss, inverting the source document order (theme
// sheets sit in <head>, section <style data-shopify> blocks in
// <body> after them). At equal specificity the later rule
// wins, so the theme's `.page-width { padding: 0 }` beat the
// stats section's own padding rule and the section rendered
// 375px tall against the source's 491px. The pool is now
// [...externalCss, ...inlineCss]; distillation preserves pool
// order, which the second test pins executably.
//
// F3 — split sections (difference / intro) fell back to the
// stacked legacy render because no tier measured their split:
// the vault path passed no role boxes, the media anchor was
// <img>-only (Dawn split media is often a <video> poster), and
// no extractor read CSS-grid / per-item-width declarations.
// extractCssGridSplit + findMediaTag close those gaps.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  extractCssGridSplit,
  extractImageWithTextSplit,
  shopifySectionIdForImage,
} from "../server/src/actions";
import { parseHtml, distillSectionCss } from "../server/src/preservation";

const IMG = "https://cdn.example.com/files/hero_left.jpg";
const POSTER = "https://cdn.example.com/files/intro_poster.jpg";

const gridSlice = (mediaFirst: boolean, mediaAttrs = "", headAttrs = "") => {
  const media = `<div class="media" ${mediaAttrs}><img src="${IMG}"></div>`;
  const text = `<div class="txt" ${headAttrs}><h2>A Heading</h2><p>copy</p></div>`;
  return `<div class="split-grid">${mediaFirst ? media + text : text + media}</div>`;
};

describe("Build 59 F3 — extractCssGridSplit", () => {
  test("fr tracks: repeat(2, 1fr) measures a 50% media-left split", () => {
    const css = ".split-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 2rem; }";
    expect(extractCssGridSplit(gridSlice(true), css, IMG)).toEqual({ pct: 50, side: "left" });
  });

  test("counterfactual tracks: 1fr 2fr with the media in the wide track measures 66.7% right", () => {
    const css = ".split-grid { display: grid; grid-template-columns: 1fr 2fr; }";
    expect(extractCssGridSplit(gridSlice(false), css, IMG)).toEqual({ pct: 66.7, side: "right" });
  });

  test("a max-width (mobile) grid rule never reads as the desktop split", () => {
    const css =
      ".split-grid { display: grid; grid-template-columns: repeat(2, 1fr); }" +
      "@media (max-width: 749px) { .split-grid { grid-template-columns: repeat(1, 1fr); } }";
    expect(extractCssGridSplit(gridSlice(true), css, IMG)).toEqual({ pct: 50, side: "left" });
  });

  test("desktop-index classes declare the visual order over DOM order", () => {
    const css = ".split-grid { display: grid; grid-template-columns: repeat(2, 1fr); }";
    const slice = gridSlice(false, 'class="media desktop-index-0"', 'class="txt desktop-index-1"');
    // gridSlice puts attrs after the class attr; rebuild by hand:
    const manual =
      `<div class="split-grid">` +
      `<div class="txt desktop-index-1"><h2>A Heading</h2><p>copy</p></div>` +
      `<div class="media desktop-index-0"><img src="${IMG}"></div></div>`;
    expect(extractCssGridSplit(manual, css, IMG)).toEqual({ pct: 50, side: "left" });
    expect(slice).toContain("split-grid");
  });

  test("item-width shape: per-item % widths measure the split (Dawn image-with-text)", () => {
    const slice =
      `<div id="sec-a-wrap"><div class="iwt-grid">` +
      `<div class="media-item"><img src="${IMG}"></div>` +
      `<div class="text-item"><h2>A Heading</h2><p>copy</p></div></div></div>`;
    const css =
      "#sec-a-wrap .media-item { width: 35%; } #sec-a-wrap .text-item { width: 65%; }";
    expect(extractCssGridSplit(slice, css, IMG)).toEqual({ pct: 35, side: "left" });
  });

  test("section-scoped rules outrank another section's rules for the same classes", () => {
    const slice =
      `<div id="sec-a-wrap"><div class="iwt-grid">` +
      `<div class="media-item"><img src="${IMG}"></div>` +
      `<div class="text-item"><h2>A Heading</h2><p>copy</p></div></div></div>`;
    const css =
      "#sec-a-wrap .media-item { width: 50%; } #sec-a-wrap .text-item { width: 50%; }" +
      "#sec-b-wrap .media-item { width: 35%; } #sec-b-wrap .text-item { width: 65%; }";
    expect(extractCssGridSplit(slice, css, IMG)).toEqual({ pct: 50, side: "left" });
  });

  test("a <video> poster anchors the media child like an <img>", () => {
    const slice =
      `<div class="split-grid">` +
      `<div class="media"><video poster="${POSTER}"><source src="https://cdn.example.com/files/v.mp4"></video></div>` +
      `<div class="txt"><h2>A Heading</h2><p>copy</p></div></div>`;
    const css = ".split-grid { display: grid; grid-template-columns: repeat(2, 1fr); }";
    expect(extractCssGridSplit(slice, css, POSTER)).toEqual({ pct: 50, side: "left" });
  });

  test("no grid rule and no item widths → null (fail-closed, never a guessed split)", () => {
    expect(extractCssGridSplit(gridSlice(true), ".split-grid { display: block; }", IMG)).toBeNull();
  });
});

describe("Build 59 F3 — media-agnostic anchoring", () => {
  const page =
    `<div id="shopify-section-template--X__iwt1" class="shopify-section">` +
    `<style>#image-with-text-t1 .image-with-text__media-item { width: 50%; } ` +
    `#image-with-text-t1 .image-with-text__text-item { width: 50%; }</style>` +
    `<div id="image-with-text-t1"><div class="image-with-text__grid">` +
    `<div class="image-with-text__media-item"><video poster="${POSTER}"></video></div>` +
    `<div class="image-with-text__text-item"><h2>Walk Pain-Free</h2></div>` +
    `</div></div></div>`;

  test("shopifySectionIdForImage resolves a section whose media is a video poster", () => {
    expect(shopifySectionIdForImage(page, POSTER)).toBe("template--X__iwt1");
  });

  test("extractImageWithTextSplit measures the width behind a video-poster anchor", () => {
    expect(extractImageWithTextSplit(page, POSTER)).toBe(50);
  });
});

describe("Build 59 F2 — CSS pool cascade order", () => {
  test("distillation preserves pool order: the later (inline) rule wins the tie", () => {
    const root = parseHtml(`<div class="sec-pad page-width"><h2>Numbers</h2><p>copy</p></div>`);
    const external = ".page-width { padding-top: 0px; padding-bottom: 0px; }";
    const inline = ".sec-pad { padding-top: 36px; padding-bottom: 80px; }";
    const out = distillSectionCss([external, inline], root, "sec-t");
    const zero = out.css.indexOf("padding-top: 0px");
    const thirtysix = out.css.indexOf("padding-top: 36px");
    expect(zero).toBeGreaterThanOrEqual(0);
    expect(thirtysix).toBeGreaterThan(zero);
  });

  test("the draft builder's pool is external-first when stylesheets are complete", () => {
    const src = readFileSync("server/src/actions.ts", "utf8");
    const pool = /stylesheetComplete === true\s*\?\s*\[\.\.\.externalCss, \.\.\.inlineCss\]/.exec(src);
    expect(pool).toBeTruthy();
  });
});
