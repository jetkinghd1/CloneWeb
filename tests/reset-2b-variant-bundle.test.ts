// Reset 2B items 1 + 2 + 6 — Default Variant Fidelity, the
// visible option readout, and measured bundle price propagation.
//
// Item 1: the clone's initial variant comes from the source's
// OBSERVED default (payload selected variant, then Companion
// checked swatch) — never from option order by accident.
// Item 2: the selected option reads as text ("COLOR: Orange")
// beside the label and updates on swatch clicks, on every
// surface (the buy-box blocks are shared by standalone + zip).
// Item 6: bundle priceSyncTargets/showBundleTotal exist only
// from a Companion click MEASUREMENT; the clone's main/sticky
// prices follow tier clicks exactly when measured to do so.
import { describe, expect, test } from "bun:test";
import {
  applyManifestDefaults,
  buildDeterministicDraft,
  parseShopifyJson,
} from "../server/src/actions";
import { blankForm } from "../client/src/clone-shared";
import { galleryColorSets, sectionHtml } from "../client/src/export";
import { bundleDataFromForm } from "../client/src/modules/bundle/schema";
import { bundleStandaloneHtml } from "../client/src/modules/bundle/exporter";
import type { CloneForm } from "../client/src/clone-shared";

const PRODUCT_JSON = JSON.stringify({
  title: "Massage Insoles",
  vendor: "Stepprs",
  price: 2900,
  compare_at_price: 5800,
  options: [
    { name: "Color", values: ["Black", "Orange", "Grey"] },
    { name: "Shoe Size", values: ["M", "L"] },
  ],
  variants: [
    { id: 111, option1: "Black", option2: "M", price: 2900 },
    { id: 222, option1: "Orange", option2: "M", price: 2900 },
  ],
  selected_or_first_available_variant: {
    id: 222,
    option1: "Orange",
    option2: "M",
    price: 2900,
  },
  images: [],
  description: "",
});

describe("Reset 2B item 1: default variant fidelity", () => {
  test("the payload's selected variant color becomes the draft default", () => {
    const facts = parseShopifyJson(PRODUCT_JSON);
    expect(facts?.selectedColor).toBe("Orange");
    const { draft } = buildDeterministicDraft(
      "<html><head><title>x</title></head><body><main><h1>Massage Insoles</h1></main></body></html>",
      "https://stepprs.example/products/massage",
      { productJsonRaw: PRODUCT_JSON },
    );
    // NOT variants[0] ("Black" is first in the option list).
    expect(draft.defaultColorName).toBe("Orange");
  });

  test("a Companion observation overrides the payload and canonicalizes the name", () => {
    const { draft } = buildDeterministicDraft(
      "<html><body><main><h1>Massage Insoles</h1></main></body></html>",
      "https://stepprs.example/products/massage",
      { productJsonRaw: PRODUCT_JSON },
    );
    draft.colors = [
      { name: "Black", hex: "#000000", swatch: "color" },
      { name: "Grey", hex: "#888888", swatch: "color" },
    ];
    draft.defaultColorName = "";
    applyManifestDefaults(draft, {
      selectedVariant: { colorName: "grey" },
      bundleBehavior: null,
    });
    expect(draft.defaultColorName).toBe("Grey");
    const ev = JSON.parse(draft.evidenceJson) as {
      defaultVariant?: { provenance?: string };
    };
    expect(ev.defaultVariant?.provenance).toBe("observed");
  });

  test("the gallery opens on the default color's set, not the first slide's", () => {
    const form: CloneForm = {
      ...blankForm(),
      defaultColorName: "Grey",
      colorGallery: [
        { color: "Orange", images: ["https://x/o1.webp"] },
        { color: "Grey", images: ["https://x/g1.webp"] },
      ],
    };
    const imgs = [
      { url: "https://x/o1.webp" },
      { url: "https://x/g1.webp" },
    ];
    const sets = galleryColorSets(form, imgs);
    expect(sets?.names).toEqual(["Orange", "Grey"]);
    expect(sets?.defaultSet).toBe(1);
  });
});

describe("Reset 2B item 2: option label readout", () => {
  test("the colors block reads 'COLOR: <default>' and every swatch is a live picker", () => {
    const form: CloneForm = {
      ...blankForm(),
      defaultColorName: "Orange",
      colors: [
        { name: "Black", hex: "#111111", swatch: "color" },
        { name: "Orange", hex: "#e4571d", swatch: "color" },
      ],
    };
    const html = sectionHtml("product_details", form, {
      showImageFrames: false,
      showVideoFrame: false,
    });
    expect(html).toContain('data-color-readout');
    expect(html).toContain(">Orange</span>");
    expect(html).toContain('data-color-option="Black"');
    // The picker script updates the readout on click.
    expect(html).toContain("readout.textContent");
  });
});

describe("Reset 2B item 6: bundle price propagation (measurement-gated until Build 52 A1 retired the render gate; applyManifestDefaults still writes the fields from measurements only)", () => {
  test("applyManifestDefaults writes sync fields ONLY from a measurement", () => {
    const { draft } = buildDeterministicDraft(
      "<html><body><main><h1>X</h1></main></body></html>",
      "https://x.example/products/y",
      {},
    );
    applyManifestDefaults(draft, {
      selectedVariant: null,
      bundleBehavior: { measured: false, themeOwned: false },
    });
    expect(draft.bundlePriceSyncTargets).toEqual([]);
    expect(draft.bundleShowTotal).toBe(false);
    applyManifestDefaults(draft, {
      selectedVariant: null,
      bundleBehavior: {
        measured: true,
        themeOwned: true,
        mainFollows: true,
        stickyFollows: false,
        showsTotal: true,
      },
    });
    expect(draft.bundlePriceSyncTargets).toEqual(["main"]);
    expect(draft.bundleShowTotal).toBe(true);
  });

  test("the price block syncs WITHOUT a measurement (Build 52 A1: the gate rested on a measurement that was false by construction — the Companion clicked the already-selected tier, so drafts 175–178 all carried [] while their surfaces diverged after a click); the bundle broadcasts + totals", () => {
    const base: CloneForm = {
      ...blankForm(),
      price: "29",
      compareAtPrice: "58",
      bundleTiers: [
        { qty: 1, label: "1 Pair", discountPct: 0, selected: true, price: "29", compareAtPrice: "58" },
        { qty: 2, label: "2 Pairs", discountPct: 10, price: "52", compareAtPrice: "116" },
      ] as CloneForm["bundleTiers"],
    };
    const plain = sectionHtml("product_details", base, {
      showImageFrames: false,
      showVideoFrame: false,
    });
    // A1: no measurement gate — when a bundle exists, the
    // main price is a controller projection, measured or not.
    expect(plain).toContain("data-sync-price");
    expect(plain).toContain("csp:bundle-tier-change");
    const synced = sectionHtml(
      "product_details",
      { ...base, bundlePriceSyncTargets: ["main"] },
      { showImageFrames: false, showVideoFrame: false },
    );
    expect(synced).toContain("data-sync-price");
    expect(synced).toContain("csp:bundle-tier-change");
    const bundleHtml = bundleStandaloneHtml(
      bundleDataFromForm({ ...base, bundleShowTotal: true }),
    );
    expect(bundleHtml).toContain("data-bundle-total><span>Total</span>");
    expect(bundleHtml).toContain("csp:bundle-tier-change");
    const noTotal = bundleStandaloneHtml(bundleDataFromForm(base));
    expect(noTotal).not.toContain("data-bundle-total><span>Total</span>");
  });
});
