// FeetyFirst regression (Wave 0, 2026-11-27) — the locked case from
// the component-library architecture addendum, with the CORRECTED
// ground truth from the raw capture: feetyfirst.com/products/
// cloud-insoles is stock Dawn whose ProductInfo DOES contain the
// full buy-box markup in server HTML (the earlier "whole buy box is
// JS-injected" claim was wrong). What IS JS/app-driven on the page:
// the Vairo countdown (an app block with an inline `countdonw*`
// config + an empty mount) and the Vitals quantity-break bundle
// (embedded config). The deterministic pipeline — composed here
// exactly like tests/fixture-compose.ts composes the other
// fixtures, via buildDeterministicDraft — must account for all of
// it: no silent drops, no fabricated copy, no Stepprs leakage.

import { describe, expect, test } from "bun:test";
import {
  applyCountdownModelToDraft,
  buildDeterministicDraft,
  buildSourceInventory,
  compareDraftWithSource,
  formDraftSchema,
  parseShopifyJson,
} from "../server/src/actions";
import { detectHydration } from "../server/src/coverage";
import {
  countdownSentinel,
  detectCountdown,
} from "../client/src/modules/countdown/detect";
import { detectBundle } from "../client/src/modules/bundle/detect";

const URL = "https://feetyfirst.com/products/cloud-insoles";
const html = await Bun.file(
  "tests/fixtures/feetyfirst-cloud-insoles.html",
).text();
const productJsonRaw = await Bun.file(
  "tests/fixtures/feetyfirst-cloud-insoles.js.json",
).text();
const facts = parseShopifyJson(productJsonRaw);
const variantCount = (
  JSON.parse(productJsonRaw) as { variants?: unknown[] }
).variants?.length;

const built = buildDeterministicDraft(html, URL, {
  productJsonRaw,
  inputSource: "browser_snapshot",
});
const draft = built.draft;
const inv = buildSourceInventory(html, URL, facts?.descriptionText ?? "");
inv.coverageUnaccounted = built.coverageUnaccounted;
const gate = compareDraftWithSource(draft, inv, []);

describe("feetyfirst — corrected ground truth", () => {
  test("ProductInfo carries the full Dawn buy box → hydration NOT required", () => {
    expect(facts).not.toBeNull();
    expect(variantCount).toBe(24);
    const diag = detectHydration(html, {
      title: facts?.title,
      price: facts?.priceMajor,
      variantsCount: variantCount,
      imagesCount: facts?.imageUrls.length,
    });
    expect(diag.buyBoxHydrationRequired).toBe(false);
    expect(diag.missingElements).toEqual([]);
    expect(draft.hydrationRequired).toBe(false);
  });

  test("buy box skeleton facts land from the product .js (title/price/variants/images)", () => {
    expect(draft.productName).toBe(facts?.title);
    expect(draft.price).toBe(facts?.priceMajor);
    expect(draft.colors.map((c) => c.name)).toEqual(facts?.colorValues);
    expect(draft.sizes).toEqual(facts?.sizeValues);
    const gallery = draft.images.filter(
      (im) => (im.origin ?? "gallery") === "gallery",
    );
    expect(gallery.length).toBe(facts?.imageUrls.length);
    expect(draft.detectedSections).toContain("gallery");
    expect(draft.detectedSections).toContain("product_details");
  });

  test("Vairo countdown → Tier 3 (app_mount_only, flag_requires_review), sentinel positive, ACCOUNTED", () => {
    const model = detectCountdown(html, {});
    expect(model).not.toBeNull();
    expect(model?.diagnostics.tier).toBe("tier3_hydration_stub");
    expect(model?.diagnostics.detection_source).toBe("app_mount_only");
    expect(model?.diagnostics.gate_status).toBe("flag_requires_review");
    expect(countdownSentinel(html).positive).toBe(true);
    // The draft accounts for it as a Tier 3 stub…
    expect(draft.countdownRenderTier).toBe(3);
    expect(draft.countdownDetectionSource).toBe("app_mount_only");
    expect(draft.countdownGateStatus).toBe("flag_requires_review");
    expect(draft.detectedSections).toContain("countdown");
    // …so the gate's sentinel critical must NOT fire, while the
    // review flag surfaces as its named warning.
    expect(
      gate.items.filter((i) => i.code === "countdown_missed_silently"),
    ).toEqual([]);
    expect(
      gate.items.some((i) => i.code === "countdown_requires_review"),
    ).toBe(true);
  });

  test("Vitals quantity-break bundle is accounted (bundle model detected with tiers)", () => {
    const model = detectBundle({ html, sourceUrl: URL });
    expect(model).not.toBeNull();
    expect(model?.tiers.length).toBeGreaterThan(0);
    // …and the accounting lands on the draft: tiers + a non-zero
    // render tier, not a silent drop. (The region itself sits
    // inside the ProductInfo anchor, which coverage claims for the
    // buy-box core — the bundle model is the accounting here.)
    expect(draft.bundleTiers.length).toBe(model?.tiers.length);
    expect(draft.bundleRenderTier).toBeGreaterThan(0);
    expect(
      gate.items.filter((i) => i.code === "silent_drop_detected"),
    ).toEqual([]);
  });

  test("coverage: every significant region accounted, unaccounted = 0", () => {
    expect(built.coverageUnaccounted).toEqual([]);
    const coverage = JSON.parse(draft.coverageJson) as {
      score: { total: number; tier1: number; tier2: number; tier3: number };
      unaccounted: number;
    };
    expect(coverage.unaccounted).toBe(0);
    expect(coverage.score.total).toBeGreaterThan(0);
    expect(
      coverage.score.tier1 + coverage.score.tier2 + coverage.score.tier3,
    ).toBe(coverage.score.total);
  });

  test("grounding: zero fabricated-content violations, no fixture leak, no 'Stepprs' anywhere in the draft", () => {
    expect(
      gate.items.filter((i) => i.code === "fabricated_content_detected"),
    ).toEqual([]);
    expect(
      gate.items.filter((i) => i.code === "fixture_leak_detected"),
    ).toEqual([]);
    expect(JSON.stringify(draft).toLowerCase()).not.toContain("stepprs");
  });
});

describe("countdown draft contract", () => {
  test("old drafts (no countdown/coverage fields) still parse with the locked defaults", () => {
    const parsed = formDraftSchema.parse({
      brand: "X",
      productName: "Y",
      tagline: "",
      price: "10",
      compareAtPrice: "",
      currency: "USD",
      colors: [],
      benefits: [],
      bundleTiers: [],
      guaranteeDays: 0,
      shippingNote: "",
      features: [],
      useCases: [],
      reviews: [],
      stats: [],
      expertName: "",
      expertRole: "",
      expertQuote: "",
      ebookTitle: "",
      ebookText: "",
      ctaHeadline: "",
      ctaSubtext: "",
      faqs: [],
      detectedSections: [],
    });
    expect(parsed.countdownRenderTier).toBe(0);
    expect(parsed.countdownLayout).toBe("boxed_digits");
    expect(parsed.countdownSeparator).toBe(":");
    expect(parsed.countdownEndMode).toBe("unknown");
    expect(parsed.countdownExpiryAction).toBe("show_zero");
    expect(parsed.countdownEndConfirmed).toBe(false);
    expect(parsed.countdownUnits).toEqual([]);
    expect(parsed.countdownWarnings).toEqual([]);
    expect(parsed.coverageJson).toBe("");
    expect(parsed.hydrationRequired).toBe(false);
    expect(parsed.suspectedScripts).toEqual([]);
    expect(parsed.genericBlocks).toEqual([]);
  });

  test("applyCountdownModelToDraft maps a Tier 1 model onto the flat fields and resets on null", () => {
    const d = buildDeterministicDraft("", "https://example.com/products/x", {})
      .draft;
    const model = detectCountdown(
      `<div class="countdown" data-end="2999-01-01T00:00:00.000Z">
         <strong>EXCLUSIVE SALE</strong>
         <span>05</span><label>Hours</label>
         <span>12</span><label>Minutes</label>
         <span>30</span><label>Seconds</label>
       </div>`,
      {},
    );
    expect(model?.diagnostics.tier).toBe("tier1_preset");
    applyCountdownModelToDraft(d, model);
    expect(d.countdownRenderTier).toBe(1);
    expect(d.countdownEndMode).toBe("fixed_datetime");
    expect(d.countdownEndIso).toContain("2999-01-01");
    expect(d.countdownUnits.map((u) => u.unit)).toEqual([
      "hours",
      "minutes",
      "seconds",
    ]);
    applyCountdownModelToDraft(d, null);
    expect(d.countdownRenderTier).toBe(0);
    expect(d.countdownDetectionSource).toBe("none");
    expect(d.countdownUnits).toEqual([]);
  });
});
