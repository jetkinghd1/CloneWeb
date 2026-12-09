// Build 74 (WS2) — complete t0 rest-state channels (ruling F1):
// variant by strict precedence (?variant= -> [name="id"] -> DOM
// state -> first available), options mapped onto every control
// group, gallery by geometry overlap, Phase-0 population >= 3,
// and the boot restoring the full t0 tuple after a sweep.
import { describe, expect, test } from "bun:test";
import { chromium } from "playwright";
import { deriveRestState } from "../server/src/actions";
import {
  blankForm,
  modulesFromDetected,
  type CloneForm,
} from "../client/src/clone-shared";
import { buildPreviewHtml } from "../client/src/export";

const COLORS = ["Black", "White", "Navy", "Red"];
const SIZES = ["S", "M", "L", "XL", "2XL", "3XL"];
const variants = COLORS.flatMap((c, ci) =>
  SIZES.map((s, si) => ({
    id: 1000 + ci * 100 + si,
    available: true,
    options: [c, s],
    featured_media: { id: 500 + ci },
  })),
);
const productJson = JSON.stringify({
  options: [
    { name: "Color", values: COLORS },
    { name: "Size", values: SIZES },
  ],
  variants,
  media: Array.from({ length: 10 }, (_, i) => ({ id: 500 + i })),
  selected_or_first_available_variant: variants[0],
});
// Buy-box markup: NO checked radio, NO selected option — the
// DOM-state channel is silent; only the precedence chain can
// resolve the t0 variant.
const buyBoxHtml = `<form action="/cart/add" class="product-form">
${COLORS.map((c) => `<label><input type="radio" name="color" value="${c}">${c}</label>`).join("")}
<select name="size">${SIZES.map((s) => `<option value="${s}">${s}</option>`).join("")}</select>
</form>`;
const geoEntry = (
  nid: number,
  parentNid: number,
  tag: string,
  src: string | undefined,
  rect: [number, number, number, number],
  overflow?: string,
) =>
  ({
    nid,
    parentNid,
    tag,
    cls: "",
    sec: "main",
    src,
    rect,
    styles: overflow ? { overflow } : {},
  }) as never;
// Gallery geometry: a 400px viewport (nid 1, overflow hidden)
// holding 10 slides of 400px; at capture the strip rests
// showing slide index 5 (slides positioned -2000 + i*400).
const geometry = [
  geoEntry(1, 0, "DIV", undefined, [0, 0, 400, 400], "hidden"),
  ...Array.from({ length: 10 }, (_, i) =>
    geoEntry(10 + i, 1, "IMG", `slide-${i}.jpg`, [-2000 + i * 400, 0, 400, 400]),
  ),
];

describe("Build 74 WS2 — variant precedence + geometry gallery", () => {
  const payload = (url: string) =>
    ({
      url,
      renderedHtml: buyBoxHtml,
      shopifyProductJson: productJson,
      elementGeometryMap: geometry,
    }) as never;
  const draft = {
    bundleTiers: [{ selected: false }, { selected: true }, { selected: false }],
  };

  test("counterfactual: ?variant= wins; every channel recorded; population 4", () => {
    // t0 = Colour #3 (Navy, idx 2), Size #2 (M, idx 1),
    // Tier #2 (idx 1), Slide #6 (idx 5).
    const target = variants.find(
      (v) => v.options[0] === "Navy" && v.options[1] === "M",
    )!;
    const rest = deriveRestState(
      payload(`https://shop.example/products/x?variant=${target.id}`),
      draft,
    );
    expect(rest.initialVariantId).toBe(target.id);
    expect(rest.initialOptionIndices).toEqual([2, 1]);
    expect(rest.initialTierIndex).toBe(1);
    // Build 75 (WS3, ruling J.2): the gallery channel
    // binds to the resolved variant's featured media
    // (Navy = media index 2) — it supersedes this
    // fixture's geometry-active slide (index 5), which
    // is exactly the divergent-source-state class the
    // ruling closes (Grey swatch ↔ orange image).
    expect(rest.initialGallerySlideIndex).toBe(2);
    expect(rest.channelsExpected).toBe(4);
  });

  test("[name=id] control beats DOM silence; first-available is the last resort", () => {
    const withId = buyBoxHtml.replace(
      "</form>",
      `<input type="hidden" name="id" value="${variants[7]!.id}"></form>`,
    );
    const rest = deriveRestState(
      {
        url: "https://shop.example/products/x",
        renderedHtml: withId,
        shopifyProductJson: productJson,
        elementGeometryMap: geometry,
      } as never,
      draft,
    );
    expect(rest.initialVariantId).toBe(variants[7]!.id);
    // variants[7] = White / M -> indices [1, 1]
    expect(rest.initialOptionIndices).toEqual([1, 1]);
    const restFallback = deriveRestState(
      payload("https://shop.example/products/x"),
      draft,
    );
    expect(restFallback.initialVariantId).toBe(variants[0]!.id);
    expect(restFallback.initialOptionIndices).toEqual([0, 0]);
  });
});

describe("Build 74 WS2 — boot restores the t0 tuple after a sweep (live)", () => {
  test("30 clicks to the last everything, reset returns tier/gallery to t0", async () => {
    const form = blankForm();
    form.accentHex = "#e8641c";
    form.productTitle = "Counterfactual Shoe";
    form.price = "29.00";
    form.bundleTiers = [0, 1, 2].map((i) => ({
      qty: String(i + 1),
      label: `${i + 1} Pair${i ? "s" : ""}`,
      discountPct: "0",
      subtitle: "",
      discountBadge: "",
      highlightBadge: "",
      price: "29.00",
      compareAtPrice: "",
      unitSuffix: "",
      giftBar: "",
      nestedVariants: i === 1 ? ["Color: Navy · Size: M"] : [],
      selected: i === 1,
      inferredPrice: false,
      priceConfirmed: true,
    })) as CloneForm["bundleTiers"];
    form.colors = COLORS.map((name) => ({
      name,
      hex: "#123456",
      swatch: "color" as const,
    }));
    form.sizes = [...SIZES];
    form.defaultColorName = "Navy";
    form.images = Array.from({ length: 10 }, (_, i) => ({
      url: `https://example.com/navy-slide-${i}.jpg`,
      alt: `Navy slide ${i}`,
      included: true,
    })) as CloneForm["images"];
    form.restState = {
      initialTierIndex: 1,
      initialVariantId: null,
      initialOptionIndices: [2, 1],
      initialGallerySlideIndex: 5,
      initialCarouselSlideIndex: null,
      channelsExpected: 4,
    };
    const modules = modulesFromDetected(["gallery", "product_details"]);
    const html = buildPreviewHtml(form, modules, {});
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(html, { headers: { "content-type": "text/html" } }),
    });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
      await page.goto(`http://127.0.0.1:${server.port}/`, { waitUntil: "load" });
      await page.waitForTimeout(1500);
      const after = await page.evaluate(() => {
        // The sweep: hammer the LAST tier + LAST dot.
        const tiers = document.querySelectorAll("[data-bundle-tier]");
        (tiers[tiers.length - 1] as HTMLElement)?.click();
        const dots = document.querySelectorAll("[data-gallery-dot]");
        (dots[dots.length - 1] as HTMLElement)?.click();
        (window as never as { __cspResetRestState?: () => void }).__cspResetRestState?.();
        return new Promise((resolve) =>
          setTimeout(() => {
            const tierList = [...document.querySelectorAll("[data-bundle-tier]")];
            const tierSel = tierList.findIndex((t) =>
              t.classList.contains("is-selected"),
            );
            const onDots = [...document.querySelectorAll("[data-gallery-dot]")]
              .map((d, i) => (d.classList.contains("on") ? i : -1))
              .filter((i) => i >= 0);
            resolve({ tierSel, onDots });
          }, 400),
        );
      });
      expect((after as { tierSel: number }).tierSel).toBe(1);
      // Two chrome sets (desktop + mobile), 10 dots each;
      // slide 5 is "on" in both after the reset.
      expect((after as { onDots: number[] }).onDots).toEqual([5, 15]);
    } finally {
      await browser.close();
      server.stop();
    }
  }, 90000);
});
