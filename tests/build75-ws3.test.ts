// Build 75 · WS3 — rest-state media binding + no
// auto-advance at rest (Gemini ruling, Cluster J.2/J.3).
// Counterfactuals:
//  1. a capture whose geometry-active slide belongs to
//     another option value: the gallery channel binds to
//     the RESOLVED variant's featured media (Grey ↔ its
//     slide), not the geometry slide and not the
//     fallback variant's media;
//  2. a preserved carousel carrying data-autoplay="true"
//     renders at rest with rotation OFF unless the
//     section's capture verified the behaviour;
//  3. the intro echo-drop records its coverage so the
//     draft diff stops flagging a missing intro module.
import { describe, expect, test } from "bun:test";
import {
  deriveRestState,
  dropPhantomIntro,
} from "../server/src/actions";
import { applyCarouselRestGuard } from "../client/src/export";

const productJson = JSON.stringify({
  options: [
    { name: "Color", position: 1, values: ["Orange", "Grey"] },
    { name: "Size", position: 2, values: ["M", "L"] },
  ],
  media: [{ id: 101 }, { id: 102 }, { id: 103 }],
  variants: [
    {
      id: 1001,
      available: true,
      options: ["Orange", "M"],
      featured_media: { id: 101 },
    },
    {
      id: 1002,
      available: true,
      options: ["Grey", "M"],
      featured_media: { id: 103 },
    },
  ],
  selected_or_first_available_variant: {
    id: 1001,
    available: true,
    options: ["Orange", "M"],
    featured_media: { id: 101 },
  },
});

describe("Build 75 WS3 — gallery binds to the resolved variant", () => {
  test("?variant=Grey → gallery slide = Grey's featured media index", () => {
    const rest = deriveRestState(
      {
        url: "https://example.com/products/x?variant=1002",
        shopifyProductJson: productJson,
        renderedHtml: "<html><body><main></main></body></html>",
        elementGeometryMap: [],
      } as never,
      { bundleTiers: [] },
    );
    expect(rest.initialVariantId).toBe(1002);
    expect(rest.initialGallerySlideIndex).toBe(2);
  });

  test("no variant signal → fallback variant's featured media", () => {
    const rest = deriveRestState(
      {
        url: "https://example.com/products/x",
        shopifyProductJson: productJson,
        renderedHtml: "<html><body><main></main></body></html>",
        elementGeometryMap: [],
      } as never,
      { bundleTiers: [] },
    );
    expect(rest.initialVariantId).toBe(1001);
    expect(rest.initialGallerySlideIndex).toBe(0);
  });
});

describe("Build 75 WS3 — carousel rest guard", () => {
  const html =
    '<splide-component data-autoplay="true" data-autoplay-speed="4"><div class="splide__list"></div></splide-component>';
  test("unverified capture → rotation off at rest", () => {
    const out = applyCarouselRestGuard(html, false);
    expect(out).toContain('data-autoplay="false"');
    expect(out).not.toContain('data-autoplay="true"');
  });
  test("verified auto-advance → rotation kept", () => {
    expect(applyCarouselRestGuard(html, true)).toBe(html);
  });
});

describe("Build 75 WS3 — intro echo coverage", () => {
  test("the echo-drop records echoCoveredModules", () => {
    const draft = {
      detectedSections: ["gallery", "product_details", "intro"],
      introHeading: "Walk Pain Free Every Day",
      sectionSourceIds: { intro: "template--1__image_with_text_X" },
      preservedSections: [
        {
          id: "sec-region-9",
          sourceSectionId: "template--1__image_with_text_Y",
          html: "<div><h2>Walk Pain Free Every Day</h2><p>body</p></div>",
        },
      ],
    } as never;
    dropPhantomIntro(draft);
    const d = draft as unknown as {
      detectedSections: string[];
      echoCoveredModules?: string[];
    };
    expect(d.detectedSections).not.toContain("intro");
    expect(d.echoCoveredModules).toContain("intro");
  });
});
