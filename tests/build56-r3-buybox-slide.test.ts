import { describe, expect, test } from "bun:test";
import { deriveBuyBoxSlide } from "../server/src/actions";
import { blankForm } from "../client/src/clone-shared";
import { buildPreviewBodyHtml } from "../client/src/export";

// Build 56 · R3(restored) — the buy-box gallery's box follows the
// MEASURED source slide geometry (evidence-tagged IR).
describe("Build 56 · R3(restored) — deriveBuyBoxSlide", () => {
  const entry = (cls: string, sec: string, rect: [number, number, number, number], secSelf = false) =>
    ({ nid: Math.random(), parentNid: 0, tag: "DIV", cls, sec, secSelf, rect }) as never;

  test("Steppillow-shaped map: slide 715x653, wrapper 715 @x78, section 1456", () => {
    const map = [
      entry("shopify-section section", "s-main", [0, 157, 1456, 1543], true),
      entry("product__media-wrapper", "s-main", [78, 193, 715, 784]),
      entry("product__media-item slider__slide", "s-main", [78, 193, 715, 653]),
    ];
    expect(deriveBuyBoxSlide(map as never)).toEqual({
      w: 715, h: 653, mediaPct: 55, contentW: 1300, gapPx: 0,
    });
  });

  test("counterfactual: a narrower media column derives its own values", () => {
    const map = [
      entry("shopify-section section", "s-main", [0, 0, 1200, 900], true),
      entry("product__media-wrapper", "s-main", [100, 0, 400, 500]),
      entry("product__media-item", "s-main", [100, 0, 400, 300]),
    ];
    expect(deriveBuyBoxSlide(map as never)).toEqual({
      w: 400, h: 300, mediaPct: 40, contentW: 1000, gapPx: 0,
    });
  });

  test("no measurable slide: null (schema defaults stay in charge)", () => {
    expect(deriveBuyBoxSlide([] as never)).toBeNull();
    const map = [entry("shopify-section section", "s-x", [0, 0, 1200, 900], true)];
    expect(deriveBuyBoxSlide(map as never)).toBeNull();
  });
});

describe("Build 56 · R3(restored) — renderer honors buyBoxSlide", () => {
  const withSlide = () => {
    const form = blankForm();
    form.productName = "Insoles";
    form.images = [
      { url: "https://cdn.example.com/a.jpg", alt: "", origin: "product", included: true },
      { url: "https://cdn.example.com/b.jpg", alt: "", origin: "product", included: true },
    ] as never;
    form.buyBoxSlide = { w: 715, h: 653, mediaPct: 55, contentW: 1300 };
    return form;
  };

  test("measured form: slide aspect + column shares + container width", () => {
    const html = buildPreviewBodyHtml(withSlide() as never, [
      { id: "gallery", enabled: true },
      { id: "product_details", enabled: true },
    ] as never, {} as never);
    expect(html).toContain("aspect-ratio:715/653");
    expect(html).toContain("flex:55 1 0%");
    expect(html).toContain("max-width:1300px");
  });

  test("counterfactual form (no measurement): defaults unchanged", () => {
    const form = withSlide();
    form.buyBoxSlide = null;
    const html = buildPreviewBodyHtml(form as never, [
      { id: "gallery", enabled: true },
      { id: "product_details", enabled: true },
    ] as never, {} as never);
    expect(html).toContain("aspect-ratio:1/1");
    expect(html).toContain("flex:1.08");
    expect(html).toContain("max-width:1100px");
  });
});
