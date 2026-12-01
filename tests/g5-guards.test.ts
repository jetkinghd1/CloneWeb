/**
 * G5 guards (2026-12-01 comprehensive round):
 *  (e) rating-histogram lines are never product benefits;
 *  (c) a cross-sell rail (distinct products) never becomes
 *      bundle tiers — the same-product evidence guard in
 *      applyBundleModelToDraft.
 */
import { describe, expect, test } from "bun:test";
import {
  applyBundleModelToDraft,
  buildDeterministicDraft,
  isRatingDistributionLine,
} from "../server/src/actions";
import type { BundleModel } from "../client/src/modules/bundle/detect";

describe("G5e — rating histogram is not a benefit", () => {
  test("CloudSole's exact histogram lines are recognised", () => {
    for (const line of [
      "5 stars: 3598 (84%)",
      "4 stars: 643 (15%)",
      "3 stars: 14 (0%)",
      "1 star: 2 (0%)",
    ]) {
      expect(isRatingDistributionLine(line)).toBe(true);
    }
  });

  test("genuine benefit lines survive", () => {
    expect(isRatingDistributionLine("Rated 5 stars for comfort")).toBe(false);
    expect(isRatingDistributionLine("Instant pain relief")).toBe(false);
    expect(isRatingDistributionLine("5 layers of cushioning: all-day support (100%)")).toBe(false);
  });
});

function fakeModel(titles: string[]): BundleModel {
  return {
    detection_source: "dom_scoring",
    detection_confidence: 55,
    gate_status: "flag_ambiguous",
    archetype: "quantity_break",
    renderTier: 1,
    header: "",
    layout: "stack",
    preset: "",
    selection_mode: "single",
    tokens: {
      accent: "", selectedBg: "", badgeBg: "", badgeColor: "",
      badgeStyle: "", radiusPx: 0, priceLayout: "", tokenSource: "",
    },
    diagnostics: {
      reason: "", warnings: [], tokenSource: "", blockSignature: "",
      appSignature: "kaching", fetchStatus: "ok",
    },
    tiers: titles.map((title, i) => ({
      qty: i + 1, title, subtitle: "", discountPct: 0, discountBadge: "",
      highlightBadge: "", price: "29.99", compareAtPrice: "", unitSuffix: "",
      giftBar: "", nestedVariants: [], selected: i === 0,
      inferredPrice: false, priceConfirmed: false,
    })),
    fallbackHtml: "",
  } as unknown as BundleModel;
}

describe("G5c — cross-sell rail never becomes tiers", () => {
  test("CloudSole's rail is dropped with the reason recorded", () => {
    const { draft } = buildDeterministicDraft(
      "<html><body><h1>Cloudsole Insoles</h1></body></html>",
      "https://shopcloudsole.com/products/cloudsole-insoles",
    );
    const out = applyBundleModelToDraft(
      draft,
      fakeModel([
        "CloudSole® Wide Insoles",
        "Recovery Slides",
        "Massaging Foot Roller",
        "Toe Separators",
        "Foot Massage Mat",
      ]),
    );
    expect(out.bundleTiers).toEqual([]);
    expect(out.bundleGateStatus).toBe("flag_ambiguous");
    expect(out.bundleDiagReason).toBe("cross_sell_rail_not_tiers");
  });

  test("FeetyFirst's pack-named tiers are kept (quantity phrases)", () => {
    const { draft } = buildDeterministicDraft(
      "<html><body><h1>Cloud Insoles</h1></body></html>",
      "https://feetyfirst.com/products/cloud-insoles",
    );
    const out = applyBundleModelToDraft(
      draft,
      fakeModel(["Starter", "Value Pack", "Multi-Shoe Pack"]),
    );
    expect(out.bundleTiers.length).toBe(3);
  });
});
