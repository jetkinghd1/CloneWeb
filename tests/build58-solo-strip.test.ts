import { describe, expect, test } from "bun:test";
import {
  extractPageHeadings,
  mapHeadingsToModules,
  soloSectionHeadingTexts,
} from "../server/src/actions";

// Build 58 · A6 — a heading that is the SOLE content of its
// own section (a Dawn rich_text strip: one heading, an
// embedded <style> block, nothing else) heads that strip —
// it is not a spare heading for another module. CloudSole's
// "JUST ADD CLOUDSOLE" strip (1439x76, source AR 0.05) was
// positionally assigned to the intro module, which rendered
// it as a phantom heading-only intro (AR 0.23) at the top
// of the page while the strip itself was claimed by intro
// in coverage and never preserved. The solo sink consumes
// the heading in the mapping; Tier B then preserves the
// strip at its own position.

const STRIP_HTML =
  `<main>` +
  `<section id="shopify-section-tpl__rich_text_1" class="shopify-section section">` +
  `<style>.section-tpl__rich_text_1-padding{padding-top:6px;padding-bottom:12px}</style>` +
  `<div class="rich-text"><h2 class="rich-text__heading">JUST ADD SHOES</h2></div></section>` +
  `<section id="shopify-section-tpl__video" class="shopify-section section">` +
  `<div><img src="v.jpg"><h2>Meet The Future Of Comfort</h2><p>Long text here.</p></div></section>` +
  `</main>`;

describe("Build 58 · A6 — soloSectionHeadingTexts", () => {
  const heads = extractPageHeadings(STRIP_HTML);
  test("the heading-only strip's heading is solo (style block is not content)", () => {
    expect(soloSectionHeadingTexts(STRIP_HTML, heads)).toEqual(["JUST ADD SHOES"]);
  });
  test("counterfactual: heading + paragraph in the section is not solo", () => {
    const html = STRIP_HTML.replace(
      `<h2 class="rich-text__heading">JUST ADD SHOES</h2>`,
      `<h2 class="rich-text__heading">JUST ADD SHOES</h2><p class="rich-text__text">And a paragraph.</p>`,
    );
    expect(soloSectionHeadingTexts(html, extractPageHeadings(html))).toEqual([]);
  });
  test("counterfactual: heading + media in the section is not solo", () => {
    const html = STRIP_HTML.replace(
      `<div class="rich-text">`,
      `<div class="rich-text"><img src="x.png">`,
    );
    expect(soloSectionHeadingTexts(html, extractPageHeadings(html))).toEqual([]);
  });
});

describe("Build 58 · A6 — the mapping never borrows a solo heading", () => {
  const heads = extractPageHeadings(STRIP_HTML);
  const base = {
    contentStart: 0,
    detected: ["intro", "testimonials"],
    knownTexts: {},
    soloHeadings: soloSectionHeadingTexts(STRIP_HTML, heads),
  };
  test("intro takes the media section's heading, not the strip's", () => {
    const map = mapHeadingsToModules(heads, base);
    expect(map.get("intro")?.text).toBe("Meet The Future Of Comfort");
  });
  test("with no other heading, intro stays unassigned (no phantom)", () => {
    const only = heads.filter((h) => h.text === "JUST ADD SHOES");
    const map = mapHeadingsToModules(only, base);
    expect(map.has("intro")).toBe(false);
    expect(map.has("testimonials")).toBe(false);
  });
  test("a firm construct claim still outranks the sink", () => {
    const html =
      `<main><section id="shopify-section-tpl__rich_text_9" class="shopify-section section">` +
      `<div><h2>Free eBook Included</h2></div></section></main>`;
    const hs = extractPageHeadings(html);
    const map = mapHeadingsToModules(hs, {
      contentStart: 0,
      detected: ["ebook"],
      knownTexts: {},
      soloHeadings: soloSectionHeadingTexts(html, hs),
    });
    expect(map.get("ebook")?.text).toBe("Free eBook Included");
  });
});

import { deriveStripBeltsBySection } from "../server/src/actions";
import { stripBeltCss } from "../client/src/export";

// The strip belt: the preserved strip keeps its measured
// formation — frame max-width + the solo heading's
// margin-free box (the clone's un-reset UA heading margin
// was the section's entire height excess: 142 vs 76).
const entry = (o: Record<string, unknown>) => o as never;
const STRIP_MAP = [
  entry({ nid: 1, parentNid: 0, sec: "shopify-section-tpl__rich_text_1", secSelf: true, tag: "SECTION", cls: "shopify-section", rect: [0, 100, 1400, 76] }),
  entry({ nid: 2, parentNid: 1, sec: "shopify-section-tpl__rich_text_1", tag: "DIV", cls: "rich-text__blocks center", rect: [310, 108, 780, 52] }),
  entry({ nid: 3, parentNid: 2, sec: "shopify-section-tpl__rich_text_1", tag: "H2", cls: "rich-text__heading rte", rect: [310, 108, 780, 52] }),
];
describe("Build 58 · A6 — deriveStripBeltsBySection + stripBeltCss", () => {
  test("a heading-only strip derives its belt from the map", () => {
    const belts = deriveStripBeltsBySection(STRIP_MAP);
    expect(belts.get("tpl__rich_text_1")).toEqual({
      w: 1400, h: 76, frameCls: "rich-text__blocks center", frameW: 780, headingCls: "rich-text__heading rte",
    });
  });
  test("counterfactual: a taller section (AR > 0.12) derives nothing", () => {
    const tall = STRIP_MAP.map((e) => ({ ...e, rect: e.secSelf ? [0, 100, 1400, 400] : e.rect }));
    expect(deriveStripBeltsBySection(tall as never).size).toBe(0);
  });
  test("counterfactual: a strip with a media entry derives nothing", () => {
    const withImg = [...STRIP_MAP, entry({ nid: 4, parentNid: 1, sec: "shopify-section-tpl__rich_text_1", tag: "IMG", cls: "", rect: [0, 100, 100, 52] })];
    expect(deriveStripBeltsBySection(withImg).size).toBe(0);
  });
  test("the CSS pins the measured frame width (counterfactual value honoured)", () => {
    const p = { stripBelt: { w: 1400, h: 76, frameCls: "rich-text__blocks center", frameW: 640, headingCls: "rich-text__heading rte" } } as never;
    const html = `<div class="rich-text__blocks center"><h2 class="rich-text__heading rte">X</h2></div>`;
    const css = stripBeltCss("csp-sec-s1", p, html);
    expect(css).toContain("max-width:640px");
    expect(css).toContain("margin-top:0;margin-bottom:0");
    expect(stripBeltCss("csp-sec-s1", {} as never, html)).toBe("");
  });
});
