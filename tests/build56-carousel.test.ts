import { describe, expect, test } from "bun:test";
import { buildPreservedSection } from "../server/src/preservation";
import { preservedSectionHtml } from "../client/src/export";

// Build 56 · G-CAROUSEL — the measured Splide construct:
// config from the component's own data attributes, loop
// clones removed at extraction, capture-time transform
// stripped, construct emitted by the preview renderer.
const SPLIDE_HTML = `<section class="shopify-section"><splide-component data-type="loop" data-autoplay="true" data-autoplay-speed="2" data-slides-desktop="4" data-per-move-desktop="1" data-gap-desktop="20" data-slides-mobile="2" data-gap-mobile="16"><div class="splide"><div class="splide__track"><ul class="splide__list" style="transform: translateX(-800px);"><li class="splide__slide splide__slide--clone">clone A</li><li class="splide__slide">slide 1</li><li class="splide__slide">slide 2</li><li class="splide__slide">slide 3</li><li class="splide__slide splide__slide--clone">clone B</li></ul></div><div class="splide__arrows"><button class="splide__arrow--prev">p</button><button class="splide__arrow--next">n</button></div><ul class="splide__pagination"></ul></div></splide-component></section>`;
const CSS = `.splide__list{display:flex}.splide__slide{color:red}`;

describe("Build 56 · G-CAROUSEL — extraction", () => {
  const data = buildPreservedSection({
    sectionId: "sec-caro",
    rawHtml: SPLIDE_HTML,
    sourceOrigin: "https://example.com",
    cssTexts: [CSS],
  });

  test("config is measured from the component's data attributes", () => {
    expect(data.carousel).toMatchObject({
      perViewDesktop: 4,
      perViewMobile: 2,
      perMoveDesktop: 1,
      gapDesktopPx: 20,
      gapMobilePx: 16,
      autoplay: true,
      autoplayMs: 2000,
      loop: true,
      arrows: true,
      dots: true,
    });
  });

  test("loop-clone slides are removed; real slides stay", () => {
    expect(data.html).not.toContain("--clone");
    expect(data.html).not.toContain("clone A");
    expect(data.html).toContain("slide 1");
    expect(data.html).toContain("slide 3");
  });

  test("the capture-time list transform is stripped", () => {
    expect(data.html).not.toContain("translateX(-800px)");
    expect(data.carousel?.initialOffsetPx).toBe(800);
  });

  test("counterfactual: no splide-component → no carousel config (never invented)", () => {
    const plain = buildPreservedSection({
      sectionId: "sec-plain",
      rawHtml: `<section><div class="splide"><ul class="splide__list"><li class="splide__slide">x</li></ul></div></section>`,
      sourceOrigin: "https://example.com",
      cssTexts: [CSS],
    });
    expect(plain.carousel).toBeUndefined();
  });

  test("counterfactual: autoplay=false + type=slide are honored verbatim", () => {
    const other = buildPreservedSection({
      sectionId: "sec-caro2",
      rawHtml: SPLIDE_HTML.replace('data-autoplay="true"', 'data-autoplay="false"').replace('data-type="loop"', 'data-type="slide"'),
      sourceOrigin: "https://example.com",
      cssTexts: [CSS],
    });
    expect(other.carousel?.autoplay).toBe(false);
    expect(other.carousel?.loop).toBe(false);
  });
});

describe("Build 56 · G-CAROUSEL — renderer", () => {
  const data = buildPreservedSection({
    sectionId: "sec-caro",
    rawHtml: SPLIDE_HTML,
    sourceOrigin: "https://example.com",
    cssTexts: [CSS],
  });
  const out = preservedSectionHtml({
    id: "sec-caro",
    html: data.html,
    css: data.css,
    settings: data.settings,
    blocks: data.blocks,
    carousel: data.carousel,
  } as never);

  test("construct CSS carries the measured per-view share + gap", () => {
    expect(out).toContain(".splide__track{overflow:hidden}");
    expect(out).toContain("flex:0 0 calc((100% - 60px) / 4)");
    expect(out).toContain("gap:20px");
  });

  test("the vanilla runtime is emitted (autoplay honored from markup)", () => {
    expect(out).toContain('data-autoplay")==="true"');
    expect(out).toContain("splide__arrow--prev");
  });

  test("a section without a measured carousel gets NO construct", () => {
    const plain = preservedSectionHtml({
      id: "sec-plain",
      html: `<div class="splide"><ul class="splide__list"><li class="splide__slide">x</li></ul></div>`,
      css: "",
      settings: [],
      blocks: [],
    } as never);
    expect(plain).not.toContain(".splide__track{overflow:hidden}");
  });
});

describe("Build 56 · G-CAROUSEL — the settings budget cannot eat slides", () => {
  test("15 leaf-rich slides all survive extraction (list is construct-managed, not a block group)", () => {
    const slides = Array.from({ length: 15 }, (_, i) => `<li class="splide__slide"><img src="https://example.com/s${i}.jpg"><h3>Slide ${i}</h3><p>Body ${i}</p></li>`).join("");
    const data = buildPreservedSection({
      sectionId: "sec-caro3",
      rawHtml: `<section><splide-component data-type="loop" data-autoplay="false" data-slides-desktop="4" data-gap-desktop="20"><div class="splide"><div class="splide__track"><ul class="splide__list">${slides}</ul></div></div></splide-component></section>`,
      sourceOrigin: "https://example.com",
      cssTexts: [CSS],
    });
    expect(data.blocks.every((b) => !JSON.stringify(b).includes("splide__slide"))).toBe(true);
    const rendered = preservedSectionHtml({
      id: "sec-caro3",
      html: data.html,
      css: data.css,
      settings: data.settings,
      blocks: data.blocks,
      carousel: data.carousel,
    } as never);
    // Every slide renders (the pre-fix grouper dropped every
    // slide past the 25-setting budget: 4 of 24 on the real
    // UGC section).
    expect((rendered.match(/<li class="splide__slide"/g) ?? []).length).toBe(15);
    for (let i = 0; i < 15; i++) expect(rendered).toContain(`Slide ${i}`);
  });
});

describe("Build 56 · G-CAROUSEL — precalc themes keep their own slide formation", () => {
  const cfg = { perViewDesktop: 4, perViewMobile: 2, perMoveDesktop: 1, gapDesktopPx: 20, gapMobilePx: 20, autoplay: false, autoplayMs: 5000, loop: true, destroyDesktop: false, arrows: true, dots: true, initialOffsetPx: 0 };
  const section = (precalc: boolean) => ({
    id: "sec-pc",
    html: `<splide-component data-type="loop" data-slides-desktop="4" data-gap-desktop="20"><div class="splide ${precalc ? "splide--precalc-width" : ""}"><div class="splide__track"><ul class="splide__list"><li class="splide__slide">A</li><li class="splide__slide">B</li><li class="splide__slide">C</li><li class="splide__slide">D</li><li class="splide__slide">E</li></ul></div></div></splide-component>`,
    css: "",
    settings: [],
    blocks: [],
    carousel: cfg,
  });
  test("precalc: no construct gap/basis/margin is imposed", () => {
    const html = preservedSectionHtml(section(true) as never);
    expect(html).not.toContain(".splide__slide{flex:0 0");
    expect(html).not.toContain(".splide__slide{margin:0}");
    expect(html).toContain(".splide__track{overflow:hidden}");
  });
  test("counterfactual non-precalc: the construct forms slides itself", () => {
    const html = preservedSectionHtml(section(false) as never);
    expect(html).toContain(".splide__slide{flex:0 0");
  });
});
