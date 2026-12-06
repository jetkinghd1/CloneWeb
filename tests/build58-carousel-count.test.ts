import { describe, expect, test } from "bun:test";
import { buildPreservedSection } from "../server/src/preservation";
import {
  carouselSlideShortfall,
  countRenderedSlides,
} from "../server/src/actions";

// Build 58 · A3 — carousel-region extraction completeness:
// the extractor records the source DOM's REAL slide count
// (loop clones excluded) on the carousel config, and the
// draft build cross-checks the preserved section against
// it — a shortfall surfaces as a NAMED warning on the
// draft, never a silent drop (coverage guarantee). The
// motivating case (report 183) was a count dispute the
// pipeline itself could not see: capture held 7 real
// slides for Stepprs' "Built for All Purposes" while the
// live-page check counted 10 — with the count recorded at
// extraction, any FUTURE drop inside the pipeline becomes
// visible immediately.

const SPLIDE_HTML =
  `<section class="shopify-section"><splide-component data-type="loop" data-autoplay="false" data-slides-desktop="4" data-slides-mobile="2">` +
  `<div class="splide"><div class="splide__track"><ul class="splide__list">` +
  `<li class="splide__slide splide__slide--clone">clone</li>` +
  [1, 2, 3, 4, 5].map((i) => `<li class="splide__slide">slide ${i}</li>`).join("") +
  `<li class="splide__slide splide__slide--clone">clone</li>` +
  `</ul></div></div></splide-component></section>`;

describe("Build 58 · A3 — slide count recorded at extraction", () => {
  const data = buildPreservedSection({
    sectionId: "sec-slider",
    rawHtml: SPLIDE_HTML,
    sourceOrigin: "https://example.com",
    cssTexts: [".splide__list{display:flex}"],
  });
  test("slideCount counts real slides only (clones excluded)", () => {
    expect(data.carousel?.slideCount).toBe(5);
  });
  test("the preserved html keeps every real slide", () => {
    expect(countRenderedSlides(data.html)).toBe(5);
    expect(carouselSlideShortfall({ id: "sec-x", html: data.html, carousel: data.carousel })).toBeNull();
  });
  test("a shortfall produces the NAMED warning", () => {
    const dropped = data.html.replace('<li class="splide__slide">slide 3</li>', "");
    expect(countRenderedSlides(dropped)).toBe(4);
    expect(
      carouselSlideShortfall({ id: "sec-x", sourceSectionId: "tpl__slider", html: dropped, carousel: data.carousel }),
    ).toBe("carousel_slide_shortfall:tpl__slider: preserved 4 of 5 source slides");
  });
  test("counterfactual: no recorded count → no warning (never invented)", () => {
    expect(carouselSlideShortfall({ id: "sec-x", html: "<ul></ul>", carousel: undefined })).toBeNull();
    expect(carouselSlideShortfall({ id: "sec-x", html: "<ul></ul>", carousel: {} })).toBeNull();
  });
});
