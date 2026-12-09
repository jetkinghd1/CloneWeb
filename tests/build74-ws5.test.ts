// Build 74 (WS5) — renderSectionRoot identity, provenance
// pools, price oracle (ruling F7d, F9): every top-level
// root is emitted through renderSectionRoot with a
// non-empty sourceSectionId (sticky/dialog stamped as
// overlays) and assembly asserts 0 unstamped roots;
// provenance pools come from pre-carve subtrees with
// app-slot exclusion by structural identity and the
// buy-box pool unioning title/options; the price oracle
// samples the selected tier's payable leaf and decimal
// parity binds only whole prices.
import { describe, expect, test } from "bun:test";
import { blankForm, type ModuleState } from "../client/src/clone-shared";
import {
  assertAssembledDomConservation,
  buildPreviewHtml,
  renderSectionRoot,
} from "../client/src/export";
import {
  deriveManifestFields,
  priceStringMatchesFormat,
  quoteMismatch,
} from "../client/src/verification";
import type { PriceFormat } from "../client/src/price-format";

describe("Build 74 WS5 — renderSectionRoot", () => {
  test("stamps identity + overlay; an empty id is a build error", () => {
    const out = renderSectionRoot(`<div class="x">Body</div>`, "sec-9", {
      overlay: true,
    });
    expect(out).toContain('data-source-section-id="sec-9"');
    expect(out).toContain('data-csp-overlay="true"');
    expect(() => renderSectionRoot(`<div>Body</div>`, "")).toThrow();
    // An already-stamped root keeps its own identity.
    const kept = renderSectionRoot(
      `<div data-source-section-id="sec-1">Body</div>`,
      "sec-2",
    );
    expect(kept).toContain('data-source-section-id="sec-1"');
    expect(kept).not.toContain("sec-2");
  });

  test("assembled preview: every modeled root stamped; the bar is an overlay; the assert catches a sabotaged root", () => {
    const form = blankForm();
    form.accentHex = "#e8641c";
    form.productName = "Shoe";
    form.productTitle = "Shoe";
    form.price = "29.00";
    form.stickyBar = true;
    form.footerNewsletter = "Join us";
    form.sectionSourceIds = {
      product_details: "shopify-section-main-product",
      footer: "shopify-section-footer",
      sticky_bar: "shopify-section-sticky",
    };
    const modules = [
      { id: "product_details", enabled: true },
      { id: "footer", enabled: true },
      { id: "sticky_bar", enabled: true },
    ] as ModuleState[];
    const html = buildPreviewHtml(form, modules, {});
    expect(assertAssembledDomConservation(html, form)).toEqual([]);
    expect(html).toContain(
      'data-csp-module="sticky_bar" data-source-section-id="shopify-section-sticky"',
    );
    expect(html).toContain('data-csp-overlay="true"');
    const sabotaged = html.replace(
      'data-source-section-id="shopify-section-footer"',
      "",
    );
    expect(assertAssembledDomConservation(sabotaged, form)).toContain(
      "unstamped:footer",
    );
  });
});

describe("Build 74 WS5 — provenance pools (pre-carve + union)", () => {
  test("the buy-box host pool unions the product title + option labels from sibling chunks", () => {
    const raw = {
      rawV2: {
        renderedHtml: `<div id="shopify-section-title-sec"><h1>Super Comfort Insoles</h1></div><div id="shopify-section-main-sec"><form action="/cart/add"><label>Color</label><select><option>Midnight Black</option><option>Sunset Orange</option></select><button>Add to cart</button></form></div>`,
        elementGeometryMap: [
          { nid: 1, parentNid: 0, tag: "DIV", cls: "", sec: "main-sec", rect: [0, 0, 1200, 800] },
        ],
      },
    } as never;
    const fields = deriveManifestFields(raw)!;
    const pools = fields.sectionTextPools ?? {};
    expect(pools["main-sec"]).toContain("super comfort insoles");
    expect(pools["main-sec"]).toContain("midnight black");
    expect(pools["main-sec"]).toContain("sunset orange");
  });
});

describe("Build 74 WS5 — price oracle + decimal parity", () => {
  const wholeFmt: PriceFormat = {
    symbol: "$",
    position: "prefix",
    thousandsSep: ",",
    decimalSep: ".",
    decimals: 0,
    symbolSpace: false,
  };
  const twoDecFmt: PriceFormat = { ...wholeFmt, decimals: 2 };

  test("a fractional clone price renders 2 decimals against a whole-dollar source format", () => {
    expect(priceStringMatchesFormat("$42.99", wholeFmt)).toBe(true);
    expect(priceStringMatchesFormat("$45", wholeFmt)).toBe(true);
    expect(priceStringMatchesFormat("$42.9", wholeFmt)).toBe(false);
  });

  test("whole prices: trailing zero cents may strip only when the source strips", () => {
    expect(priceStringMatchesFormat("$45", twoDecFmt)).toBe(false);
    expect(
      priceStringMatchesFormat("$45", twoDecFmt, {
        stripTrailingZeroCents: true,
      }),
    ).toBe(true);
    expect(priceStringMatchesFormat("$45.00", twoDecFmt)).toBe(true);
    // A promo badge token is not a price sample and never
    // reaches the oracle: SAVE €50 has no payable leaf.
    expect(priceStringMatchesFormat("SAVE €50", wholeFmt)).toBe(false);
  });

  test("bundle_coherence: the main surface is judged on the selected tier's payable leaf", () => {
    const bc = {
      tierPriceText: "$35.70",
      totalPriceText: "$35.70",
      stickyPriceText: "$35.70",
      mainPriceText: "$35.70",
    };
    // The stamp-73 false FAIL: expectation carried the $42
    // product price for the main surface.
    const stale = quoteMismatch(
      {
        expectedSelectedTierTotal: "35.70",
        expectedMainPrice: "42",
      } as never,
      bc,
    );
    expect(stale).toContain("main");
    // Aligned to the selected-tier payable rule: PASS.
    const aligned = quoteMismatch(
      {
        expectedSelectedTierTotal: "35.70",
        expectedMainPrice: "35.70",
      } as never,
      bc,
    );
    expect(aligned).toBeNull();
  });
});
