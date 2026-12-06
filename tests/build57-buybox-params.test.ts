import { describe, expect, test } from "bun:test";
import { deriveBuyBoxSlide, deriveFooterNewsPads } from "../server/src/actions";
import { blankForm } from "../client/src/clone-shared";
import { buildPreviewBodyHtml } from "../client/src/export";

// Build 57 · WS3 — Tier-A buy-box parameterization from
// captured geometry: (1) the geometry map keys one product
// section under two sec spellings (shopify-section- on the
// section root, MainProduct- on the inner component that
// carries the slide + wrappers) — the derivation must join
// across them; (2) the column gap is measured, not the
// renderer's old 20px constant.

type E = { cls: string; sec: string; rect: [number, number, number, number]; secSelf?: boolean };
const entry = (cls: string, sec: string, rect: [number, number, number, number], secSelf = false): E => ({ cls, sec, rect, secSelf });

describe("Build 57 · WS3 — buy-box slide derivation across sec spellings", () => {
  test("dual-spelling map (MainProduct- slide/wrappers, shopify-section- root) derives", () => {
    const map = [
      entry("shopify-section section", "shopify-section-template--1__main", [0, 157, 1456, 1543], true),
      entry("product__media-wrapper grid__item", "MainProduct-template--1__main", [78, 193, 715, 784]),
      entry("product__media-item slider__slide", "MainProduct-template--1__main", [78, 193, 715, 653]),
      entry("product__info-wrapper grid__item", "MainProduct-template--1__main", [793, 193, 585, 1471]),
    ];
    expect(deriveBuyBoxSlide(map as never)).toEqual({
      w: 715, h: 653, mediaPct: 55, contentW: 1300, gapPx: 0,
    });
  });

  test("counterfactual: an info wrapper offset by 34px derives gapPx 34", () => {
    const map = [
      entry("shopify-section section", "shopify-section-template--1__main", [0, 157, 1456, 1543], true),
      entry("product__media-wrapper grid__item", "MainProduct-template--1__main", [78, 193, 715, 784]),
      entry("product__media-item slider__slide", "MainProduct-template--1__main", [78, 193, 715, 653]),
      entry("product__info-wrapper grid__item", "MainProduct-template--1__main", [827, 193, 551, 1471]),
    ];
    expect(deriveBuyBoxSlide(map as never)?.gapPx).toBe(34);
  });

  test("renderer spends the measured gap; a pre-57 slide keeps the 20px fallback", () => {
    const mods = [
      { id: "gallery", enabled: true },
      { id: "product_details", enabled: true },
    ] as never;
    const render = (gapPx?: number) => {
      const form = blankForm();
      form.productName = "Insoles";
      form.images = [
        { url: "https://cdn.example.com/a.jpg", alt: "", origin: "product", included: true },
      ] as never;
      form.buyBoxSlide = { w: 715, h: 653, mediaPct: 55, contentW: 1300, ...(gapPx === undefined ? {} : { gapPx }) };
      return buildPreviewBodyHtml(form as never, mods, {} as never);
    };
    expect(render(0)).toContain("gap:0px");
    expect(render(34)).toContain("gap:34px");
    expect(render(undefined)).toContain("gap:20px");
  });
});

describe("Build 57 · WS2 footer — newsletter pads survive full-bleed wrappers", () => {
  test("a section-covering wrapper does not pin the pads to 0", () => {
    const map = [
      entry("shopify-section section", "footer-sec", [0, 1000, 1662, 247], true),
      // the full-bleed inner container (the poison entry)
      entry("newsletter section-template-padding", "footer-sec", [0, 1000, 1662, 247]),
      entry("h2 title", "footer-sec", [281, 1040, 1100, 40]),
      entry("", "footer-sec", [281, 1090, 1100, 25]),
      entry("form newsletter-form", "footer-sec", [281, 1130, 1100, 50]),
    ];
    // text-bearing entries need text to qualify as content
    (map[2] as { text?: string }).text = "Subscribe to our emails";
    (map[3] as { text?: string }).text = "Join our email list";
    (map[4] as { tag?: string }).tag = "FORM";
    expect(deriveFooterNewsPads(map as never, "Subscribe to our emails")).toEqual({ top: 40, bottom: 67 });
  });
});
