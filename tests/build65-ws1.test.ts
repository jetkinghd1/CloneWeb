// Build 65 (WS1) — rest-state fidelity: boolean-attribute
// omission, the t0 rest-state IR, the buy-box price oracle,
// and the cspRestStateBoot counterfactual (Gemini ruling
// 2026-12-09, Q1/Q2/Q7). The stamp-72 family: every control
// resting on its LAST item because presence-based boolean
// attributes (checked="false" still checks) and unprojected
// embedded selects let the browser settle last-write-wins.

import { describe, expect, test } from "bun:test";
import { chromium } from "playwright";
import {
  blankForm,
  modulesFromDetected,
  type CloneForm,
} from "../client/src/clone-shared";
import {
  buildPreviewHtml,
  cspRestStateBootScript,
  normalizeBooleanStateAttrs,
} from "../client/src/export";
import {
  priceFormatFromRenderedString,
} from "../client/src/price-format";
import { deriveRestState, extractPriceFormat } from "../server/src/actions";

describe("Build 65 WS1 — boolean-state normalization", () => {
  test("=\"false\" state attributes are removed; true forms and ARIA stay", () => {
    const html =
      `<input type="radio" name="c" checked="false">` +
      `<input type="radio" name="c" checked>` +
      `<option selected='false'>A</option><option selected>B</option>` +
      `<details open="false"><summary>Q</summary></details>` +
      `<button aria-expanded="false" aria-pressed="false">x</button>` +
      `<input type="text" required="false">`;
    const out = normalizeBooleanStateAttrs(html);
    expect(out).not.toContain('checked="false"');
    expect(out).not.toContain("selected='false'");
    expect(out).not.toContain('open="false"');
    expect(out).not.toContain('required="false"');
    expect(out).toContain("checked>");
    expect(out).toContain("selected>B");
    // ARIA attributes are string-valued — "false" is their
    // correct form and must survive.
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain('aria-pressed="false"');
  });

  test("script bodies are never rewritten", () => {
    const html = `<script>var s = 'checked="false"';</script><input type="radio" checked="false">`;
    const out = normalizeBooleanStateAttrs(html);
    expect(out).toContain(`'checked="false"'`);
    expect(out).not.toContain('<input type="radio" checked="false">');
  });
});

describe("Build 65 WS1 — deriveRestState", () => {
  const html = `<div id="shopify-section-main">
    <form action="/cart/add" method="post">
      <input type="radio" name="Color" value="Red">
      <input type="radio" name="Color" value="Navy" checked>
      <input type="radio" name="Color" value="Black">
      <select name="size"><option>S</option><option>M</option><option selected>XL</option></select>
    </form></div>`;
  const payload = {
    renderedHtml: html,
    shopifyProductJson: JSON.stringify({
      selected_or_first_available_variant: {
        id: 4242,
        featured_media: { id: 903 },
      },
      media: [{ id: 900 }, { id: 901 }, { id: 902 }, { id: 903 }],
    }),
  } as never;

  test("records tier, variant, option indices and gallery slide from the capture", () => {
    const rest = deriveRestState(payload, {
      bundleTiers: [{ selected: false }, { selected: true }, {}],
    });
    expect(rest.initialTierIndex).toBe(1);
    expect(rest.initialVariantId).toBe(4242);
    // DOM order: Color radio group (checked at 1), then the
    // size select (selected at 2).
    expect(rest.initialOptionIndices).toEqual([1, 2]);
    expect(rest.initialGallerySlideIndex).toBe(3);
    expect(rest.initialCarouselSlideIndex).toBeNull();
  });

  test("unobserved channels stay null — never a fabricated default", () => {
    const rest = deriveRestState(
      { renderedHtml: "<p>no buy box</p>", shopifyProductJson: "" } as never,
      { bundleTiers: [] },
    );
    expect(rest.initialTierIndex).toBeNull();
    expect(rest.initialVariantId).toBeNull();
    expect(rest.initialGallerySlideIndex).toBeNull();
    expect(rest.initialOptionIndices).toEqual([]);
  });
});

describe("Build 65 WS1/Q7 — price oracle", () => {
  test("format derives from one rendered string (EU comma, VND thousands)", () => {
    const eu = priceFormatFromRenderedString("€29,50");
    expect(eu?.symbol).toBe("€");
    expect(eu?.decimals).toBe(2);
    expect(eu?.decimalSep).toBe(",");
    expect(eu?.position).toBe("prefix");
    const us = priceFormatFromRenderedString("$47.00");
    expect(us?.decimals).toBe(2);
    expect(us?.decimalSep).toBe(".");
    const vn = priceFormatFromRenderedString("526.000₫");
    expect(vn?.decimals).toBe(0);
    expect(vn?.thousandsSep).toBe(".");
    expect(vn?.position).toBe("suffix");
  });

  test("extractPriceFormat: the payable rendering wins over compare-at", () => {
    const html = `<div><form action="/cart/add">
      <span class="price-item price-item--sale">$47.00</span>
      <s class="price-item price-item--regular">$58</s>
      </form></div><p>Save €30! today</p>`;
    const fmt = extractPriceFormat(html, "47", "58");
    expect(fmt?.decimals).toBe(2);
    expect(fmt?.symbol).toBe("$");
  });

  test("counterfactual oracle: buy-box €29,50 beats the hero's €30 promo", () => {
    const html = `<header><p>Save €30! this week</p></header>
      <div><form action="/cart/add">
      <span class="price">€29,50</span></form></div>`;
    const fmt = extractPriceFormat(html, "29.5", "");
    expect(fmt?.symbol).toBe("€");
    expect(fmt?.decimalSep).toBe(",");
    expect(fmt?.decimals).toBe(2);
  });
});

describe("Build 65 WS1 — cspRestStateBoot counterfactual (interior indices)", () => {
  test("cold load rests exactly on the recorded interior state", async () => {
    const form = blankForm();
    form.productName = "Rest Fixture";
    form.price = "29.50";
    form.currency = "EUR";
    form.bundleTiers = [0, 1, 2, 3].map((i) => ({
      qty: String(i + 1),
      label: `${i + 1} Pair${i ? "s" : ""}`,
      discountPct: "0",
      subtitle: "",
      discountBadge: "",
      highlightBadge: "",
      price: "29.50",
      compareAtPrice: "",
      unitSuffix: "",
      giftBar: "",
      nestedVariants:
        i === 1 ? ["Color: Navy · Size: XL"] : [`Color: Red · Size: M`],
      selected: i === 1,
    })) as CloneForm["bundleTiers"];
    form.sizes = ["S", "M", "XL", "2XL", "3XL"];
    form.colors = [
      { name: "Red", hex: "#c00", swatch: "color" as const },
      { name: "Navy", hex: "#123", swatch: "color" as const },
      { name: "Black", hex: "#111", swatch: "color" as const },
    ];
    form.defaultColorName = "Navy";
    form.images = Array.from({ length: 9 }, (_, i) => ({
      url: `https://example.com/navy-slide-${i}.jpg`,
      alt: `slide ${i}`,
      included: true,
    }));
    form.faqs = [0, 1, 2, 3, 4].map((i) => ({
      q: `Question ${i}?`,
      a: `Answer ${i}.`,
      icon: "",
      iconImage: "",
      iconWidth: 20,
    }));
    form.faqInitialOpen = [false, true, false, false, false];
    form.restState = {
      initialTierIndex: 1,
      initialVariantId: null,
      initialOptionIndices: [],
      initialGallerySlideIndex: 3,
      initialCarouselSlideIndex: 0,
    };
    const modules = modulesFromDetected([
      "gallery",
      "product_details",
      "faq",
    ]);
    const html = buildPreviewHtml(form, modules, {});
    expect(html).toContain("data-csp-rest");
    expect(html).toContain("__cspResetRestState");
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(html, {
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
    });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
      await page.goto(`http://127.0.0.1:${server.port}/`, {
        waitUntil: "load",
      });
      await page.waitForTimeout(1800);
      const facts = await page.evaluate(() => {
        const tiers = [...document.querySelectorAll("[data-bundle-tier]")];
        const tierSel = tiers.findIndex((t) =>
          t.classList.contains("is-selected"),
        );
        const sizeSel = document
          .querySelector('[data-csp-size-selected="true"]')
          ?.getAttribute("data-size-option");
        const dots = [...document.querySelectorAll("[data-gallery-dot]")];
        const dotOn = dots
          .map((d, i) => (d.classList.contains("on") ? i : -1))
          .filter((i) => i >= 0);
        const details = [...document.querySelectorAll("details")];
        const openIdx = details
          .map((d, i) => ((d as HTMLDetailsElement).open ? i : -1))
          .filter((i) => i >= 0);
        return { tierSel, sizeSel, dotOn, dotCount: dots.length, openIdx };
      });
      expect(facts.tierSel).toBe(1);
      expect(facts.sizeSel).toBe("XL");
      // Two chrome sets (desktop + mobile), 9 dots each;
      // slide 3 is "on" in both.
      expect(facts.dotCount).toBe(18);
      expect(facts.dotOn).toEqual([3, 12]);
      expect(facts.openIdx).toEqual([1]);
    } finally {
      await browser.close();
      server.stop(true);
    }
  }, 60000);

  test("boot script carries the reset hook and chevron contrast", () => {
    const s = cspRestStateBootScript({
      initialTierIndex: 2,
      initialVariantId: null,
      initialOptionIndices: [1],
      initialGallerySlideIndex: null,
      initialCarouselSlideIndex: null,
    });
    expect(s).toContain("__cspResetRestState");
    expect(s).toContain(".splide__arrow");
    expect(s).toContain("#111");
  });
});
