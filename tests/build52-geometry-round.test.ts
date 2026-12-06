// Build 52 — Class A: checker + coherence truth.
// A1 post-click coherence · A2 countdown visibility + surface
// recovery · A3 currency normalization · A4 ligature leaf rule.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseStoredPrice, type PriceFormat } from "../client/src/price-format";
import {
  computeVerificationReport,
  postClickMismatch,
  quoteMismatch,
  type CloneProbeTelemetry,
  type SourceBehaviorManifest,
} from "../client/src/verification";
import { replaceMaterialLigatures } from "../client/src/export";
import { effectiveSurfaceBg } from "../server/src/preservation";
import { extractFooter } from "../server/src/actions";
import type { SemanticScan } from "../client/src/parity-probes";

const read = (rel: string) =>
  readFileSync(join(import.meta.dir, "..", rel), "utf8");

describe("Build 52 A3 — currency normalization in the price parser", () => {
  test("dot-grouped VND amounts parse as thousands-grouped integers", () => {
    expect(parseStoredPrice("984.400₫")).toBe(984400);
    expect(parseStoredPrice("1.364.250₫")).toBe(1364250);
    expect(parseStoredPrice("526.000")).toBe(526000);
  });
  test("true decimals are untouched by the grouping rule", () => {
    expect(parseStoredPrice("$22.95")).toBe(22.95);
    expect(parseStoredPrice("29.00")).toBe(29);
    expect(parseStoredPrice("984.4")).toBe(984.4);
    expect(parseStoredPrice("1,265.00")).toBe(1265);
  });
  test("quoteMismatch accepts a VND-formatted surface against a plain expectation", () => {
    const exp: any = { expectedSelectedTierTotal: "984400", expectedSelectedTierCompareAt: null };
    expect(quoteMismatch(exp, { tierPriceText: "984.400₫" })).toBeNull();
    expect(quoteMismatch(exp, { tierPriceText: "1.364.250₫" })).not.toBeNull();
  });
});

describe("Build 52 A4 — the ligature leaf rule (2nd recurrence)", () => {
  test("a theme icon-bar cell (div, no material class) becomes the recreated SVG", () => {
    const html = `<div class="icon-bar-card__icon icon-bar-card__icon--medium text-color-accent-1">health_and_safety</div>`;
    const out = replaceMaterialLigatures(html);
    expect(out).toContain('data-csp-icon="material:health_and_safety"');
    expect(out).not.toContain(">health_and_safety<");
  });
  test("ordinary prose and code are not rewritten", () => {
    expect(replaceMaterialLigatures(`<p>Support Better Posture</p>`)).toBe(
      `<p>Support Better Posture</p>`,
    );
    expect(
      replaceMaterialLigatures(`<p>free_shipping is offered at checkout</p>`),
    ).toContain("free_shipping is offered");
    expect(
      replaceMaterialLigatures(`<span class="material-symbols-outlined">star</span>`),
    ).toContain('data-csp-icon="material:star"');
  });
});

describe("Build 52 A1 — post-click coherence assertion", () => {
  const exp: any = {
    expectedSelectedTierTotal: "22.95",
    expectedSelectedTierCompareAt: "42",
    expectedTierPrices: ["27", "22.95", "18.90", "16.74"],
    expectedTierCompares: ["42", "42", "42", "42"],
  };
  test("surfaces on the clicked tier's quote pass", () => {
    const bc: any = {
      postClick: {
        tierIndex: 3,
        pressedIndex: 3,
        tierPriceText: "$16.74",
        totalPriceText: "$16.74",
        stickyPriceText: "$16.74",
        stickyCompareText: "$42.00",
        mainPriceText: "$16.74",
      },
    };
    expect(postClickMismatch(exp, bc)).toBeNull();
  });
  test("a surface frozen at its at-rest snapshot fails, naming the surface", () => {
    const bc: any = {
      postClick: {
        tierIndex: 3,
        pressedIndex: 3,
        tierPriceText: "$16.74",
        stickyPriceText: "$22.95",
        mainPriceText: "$27.00",
      },
    };
    const msg = postClickMismatch(exp, bc);
    expect(msg).toContain("sticky");
    expect(msg).toContain("16.74");
  });
  test("the renderer no longer gates projections on bundlePriceSyncTargets", () => {
    const src = read("client/src/export.ts");
    expect(src).not.toContain('includes("sticky")');
    expect(src).not.toContain('includes("main")');
  });
  test("the probe performs an uncontrolled-path click and re-reads surfaces", () => {
    const src = read("client/src/verification-probe.ts");
    expect(src).toContain("postClick");
    expect(src).toContain("target.click()");
  });
  test("the Companion clicks a non-resting tier and records before/after texts", () => {
    const src = read("tools/chrome-companion/capture.js");
    expect(src).toContain("restingIdx");
    expect(src).toContain("mainBefore");
    expect(src).toContain('COMPANION_VERSION = "2.1.0"');
  });
});

describe("Build 52 A2 — effective surface recovery + visibility", () => {
  const geo = [
    { nid: 1, parentNid: 0, tag: "BODY", cls: "", styles: { backgroundColor: "rgba(0, 0, 0, 0)" } },
    { nid: 2, parentNid: 1, tag: "DIV", cls: "sbf-bar", styles: { backgroundColor: "rgb(0, 0, 0)" } },
    { nid: 3, parentNid: 2, tag: "DIV", cls: "sbf-timer", styles: { backgroundColor: "rgba(0, 0, 0, 0)" } },
  ];
  test("the fragment root's nearest non-transparent ancestor is its surface", () => {
    expect(effectiveSurfaceBg(`<div class="sbf-timer">17</div>`, geo as any)).toBe("rgb(0, 0, 0)");
  });
  test("no geometry / no match / all-transparent chain → null (no invention)", () => {
    expect(effectiveSurfaceBg(`<div class="sbf-timer">17</div>`, [])).toBeNull();
    expect(effectiveSurfaceBg(`<div class="other">x</div>`, geo as any)).toBeNull();
    const clear = geo.map((e) => ({ ...e, styles: { backgroundColor: "rgba(0, 0, 0, 0)" } }));
    expect(effectiveSurfaceBg(`<div class="sbf-timer">17</div>`, clear as any)).toBeNull();
  });
  test("the countdown check fails a ticking-but-invisible clock", () => {
    const src = read("client/src/verification.ts");
    expect(src).toContain("visible === false");
    expect(src).toContain("KHÔNG nhìn thấy được");
  });
});

describe("Build 52 B — footer newsletter dedupe (B52-B6)", () => {
  const html = `<html><body><footer>
    <h2>Subscribe to unlock your exclusive discount</h2>
    <form><input type="email"></form>
    <ul><li><a href="/pages/about">About us</a></li><li><a href="/pages/contact">Contact</a></li></ul>
    <h3>Company</h3>
    <ul><li><a href="/pages/privacy">Privacy</a></li><li><a href="/pages/terms">Terms</a></li><li><a href="/pages/shipping">Shipping</a></li></ul>
  </footer></body></html>`;
  test("the newsletter heading never also becomes a link column", () => {
    const f = extractFooter(html);
    expect(f.newsletter).toBe("Subscribe to unlock your exclusive discount");
    expect(f.columns.map((c) => c.heading)).toEqual(["Company"]);
  });
  test("counterfactual: an unrelated column set is untouched", () => {
    const other = html.replace(
      "Subscribe to unlock your exclusive discount",
      "Get 10% off your first order",
    );
    const f = extractFooter(other);
    // The heading no longer matches the newsletter pattern, so
    // newsletter stays empty and no column is dropped.
    expect(f.newsletter).toBe("");
    expect(f.columns.map((c) => c.heading)).toEqual([
      "Get 10% off your first order",
      "Company",
    ]);
  });
});

describe("Build 52 B — distinct card counting + buy-box displayed set (B52-B8)", () => {
  const map = [
    { nid: 1, parentNid: 0, tag: "SECTION", cls: "", sec: "s-buy", secSelf: true, text: "", rect: [0, 0, 1200, 600], styles: { display: "block" } },
    { nid: 2, parentNid: 1, tag: "H1", cls: "", sec: "s-buy", text: "Widget Pro", rect: [40, 40, 500, 48] },
    { nid: 3, parentNid: 1, tag: "IMG", cls: "", sec: "s-buy", src: "https://cdn.test/files/shown_main.jpg", natural: [1000, 1000], rect: [40, 120, 400, 400], hm: true },
    { nid: 4, parentNid: 1, tag: "IMG", cls: "", sec: "s-buy", src: "https://cdn.test/files/other_variant.jpg", natural: [1000, 1000], rect: [2400, 120, 400, 400], hm: true },
    { nid: 5, parentNid: 1, tag: "BUTTON", cls: "buy", sec: "s-buy", text: "ADD TO CART", rect: [500, 300, 320, 56] },
    { nid: 6, parentNid: 0, tag: "SECTION", cls: "", sec: "s-cards", secSelf: true, text: "", rect: [0, 700, 1200, 400], styles: { display: "block" } },
    { nid: 7, parentNid: 6, tag: "H2", cls: "", sec: "s-cards", text: "Loved by walkers", rect: [40, 720, 400, 36] },
    { nid: 11, parentNid: 6, tag: "DIV", cls: "row", sec: "s-cards", text: "", rect: [40, 800, 1120, 200], styles: { display: "flex" } },
    { nid: 8, parentNid: 11, tag: "DIV", cls: "card", sec: "s-cards", text: "alpha review text here", rect: [40, 800, 300, 200], hm: true },
    { nid: 9, parentNid: 11, tag: "DIV", cls: "card", sec: "s-cards", text: "bravo review text here", rect: [360, 800, 300, 200], hm: true },
    { nid: 10, parentNid: 11, tag: "DIV", cls: "card", sec: "s-cards", text: "charlie review text ok", rect: [680, 800, 300, 200], hm: true },
    { nid: 12, parentNid: 11, tag: "DIV", cls: "card", sec: "s-cards", text: "alpha review text here", rect: [1000, 800, 300, 200], hm: true },
    { nid: 13, parentNid: 11, tag: "DIV", cls: "card", sec: "s-cards", text: "bravo review text here", rect: [1320, 800, 300, 200], hm: true },
    { nid: 14, parentNid: 11, tag: "DIV", cls: "card", sec: "s-cards", text: "charlie review text ok", rect: [1640, 800, 300, 200], hm: true },
  ] as never;

  test("loop clones count once in the distinct counts; raw counts stay raw", async () => {
    const { deriveSemanticScanFromGeometry } = await import(
      "../client/src/geometry-adapter"
    );
    const scan = deriveSemanticScanFromGeometry(map);
    const cards = scan.regions.find((r) => r.key === "s-cards")!;
    expect(cards.cards).toBe(6);
    expect(cards.firstRow).toBe(6);
    expect(cards.cardsDistinct).toBe(3);
    expect(cards.firstRowDistinct).toBe(3);
    // cardTexts stays raw for the CLONED_REPEATER_CARDS P0.
    expect(cards.cardTexts.length).toBe(6);
  });

  // SUPERSEDED by Build 58 B2 (case b58-region-counting-scope):
  // the B52-B8 displayed-set premise no longer holds — the clone
  // gallery now carries the full slide set, and the window
  // exclusion culled ASYMMETRICALLY (live clone rects are
  // viewport-relative; adapter rects are page coordinates at a
  // fixed innerWidth), shrinking the source to 7 keys against
  // the clone's 12 in report 183. The buy-box media set is now
  // the AT-REST DOM set on both sides: the off-window variant
  // slide (x=2400 in this fixture) COUNTS.
  test("buy-box media counts the AT-REST set (off-viewport variant slides included — B58 B2 supersedes B52-B8)", async () => {
    const { deriveSemanticScanFromGeometry } = await import(
      "../client/src/geometry-adapter"
    );
    const scan = deriveSemanticScanFromGeometry(map);
    const buy = scan.regions.find((r) => r.key === "s-buy")!;
    expect(buy.mediaKeys).toEqual(["shown_main", "other_variant"]);
  });
});

describe("Build 52 B — FAQ zoning by heading evidence (B52-B7)", () => {
  const USD_FMT: PriceFormat = {
    symbol: "$",
    position: "prefix",
    thousandsSep: ",",
    decimalSep: ".",
    decimals: 2,
    symbolSpace: false,
  };
  const SEM: SemanticScan = {
    order: ["template--9__main", "template--9__collapsible_content_x"],
    buyBoxKey: "template--9__main",
    regions: [
      { key: "template--9__main", heading: "Cloud Insoles", media: 2, mediaKeys: ["a", "b"], firstMediaKey: "a", cards: 0, firstRow: 0, cardTexts: [] },
      { key: "template--9__collapsible_content_x", heading: "Frequently Asked Questions", media: 0, mediaKeys: [], firstMediaKey: "", cards: 0, firstRow: 0, cardTexts: [] },
    ],
  };
  const CLONE_SEM: SemanticScan = {
    order: ["product_details", "faq"],
    buyBoxKey: "product_details",
    regions: [
      { key: "product_details", heading: "Cloud Insoles", media: 2, mediaKeys: ["a", "b"], firstMediaKey: "a", cards: 0, firstRow: 0, cardTexts: [] },
      { key: "faq", heading: "Frequently Asked Questions", media: 0, mediaKeys: [], firstMediaKey: "", cards: 0, firstRow: 0, cardTexts: [] },
    ],
  };
  function zoneEvidence(srcAcc: unknown[]): string {
    const telemetry = {
      url: "http://127.0.0.1:4173/verify/?run=x",
      capturedAt: new Date().toISOString(),
      images: { total: 2, broken: [] },
      videos: [],
      countdown: { present: false, slotOnly: false, textAt0: "", textAt1200: "", ticking: false },
      gallery: { present: true, slideCount: 2, activeBefore: 0, activeAfter: 1, mediaBefore: "a.jpg", mediaAfter: "b.jpg", clickChangesMedia: true },
      accordion: { present: true, itemCount: 6, openBefore: false, openAfter: true, clickChangesState: true, regions: [{ region: "faq", kind: "faq", count: 6 }] },
      bundleTotal: { present: false, visible: false, text: "", totalPrice: "", tierPrice: "", matchesTier: false },
      interactionSweep: { total: 3, dead: 0, controls: [] },
      consoleErrors: [],
      failedRequests: [],
      priceSamples: ["$29.95"],
      marqueePresent: false,
      semantics: CLONE_SEM,
      overflowX: { px: 0, widest: "" },
      rawTokenLeaks: 0,
      tofuGlyphs: 0,
    } as unknown as CloneProbeTelemetry;
    const manifest = {
      url: "https://example.com/products/x",
      capturedAt: new Date().toISOString(),
      source: "chrome-companion",
      schemaVersion: "2.0",
      companionVersion: "2.0.7",
      probeContractVersion: "2.1",
      videos: [],
      countdown: { present: false, textAt0: null, textAt1200: null, format: null },
      gallery: { present: true, slideCount: 2, clickChangesMedia: true },
      accordions: { itemCount: 6, initiallyOpenCount: 0, regions: srcAcc },
      videosScoped: { total: 0, regions: [] },
      priceSamples: ["$29.95"],
      currencySymbol: "$",
      priceFormat: USD_FMT,
      marqueePresent: false,
      bundleBehavior: { measured: true, showsTotal: false },
      semantics: SEM,
    } as unknown as SourceBehaviorManifest;
    const r = computeVerificationReport({
      runId: "verify-b52",
      analysisId: 1,
      sourceUrl: "https://example.com/products/x",
      bridgeOnline: true,
      telemetry,
      manifest,
      expected: {
        currency: "USD",
        priceFormat: USD_FMT,
        hasCountdown: false,
        countdownSlotOnly: false,
        hydrationRequired: false,
        bundleShowTotal: false,
      },
    });
    return (
      r.parityChecks.find((c) => c.id === "parity_visual_semantics")
        ?.evidence ?? ""
    );
  }
  test("a collapsible_content FAQ region zones as faq via its heading", () => {
    const ev = zoneEvidence([
      { region: "template--9__collapsible_content_x", kind: "faq", count: 6, headingFaq: true },
    ]);
    expect(ev).toContain("zone_placement_match=PASS");
  });
  test("counterfactual: without heading evidence the same id still zones other and FAILs", () => {
    const ev = zoneEvidence([
      { region: "template--9__collapsible_content_x", kind: "faq", count: 6 },
    ]);
    expect(ev).toContain("zone_placement_match=FAIL");
    expect(ev).toContain("faq|faq nguồn 0 ≠ clone 6");
  });
});

describe("Build 52 · A7 — per-surface resting expectations", () => {
  test("a per-unit bundle: main rests on the product price while tier/sticky rest on the tier rate; a main showing the rate FAILS", async () => {
    const { quoteMismatch } = await import("../client/src/verification");
    const exp = {
      expectedSelectedTierTotal: "22.95",
      expectedMainPrice: "27",
    } as never;
    expect(
      quoteMismatch(exp, {
        tierPriceText: "$22.95",
        stickyPriceText: "$22.95",
        mainPriceText: "$27.00",
      }),
    ).toBeNull();
    const bad = quoteMismatch(exp, {
      tierPriceText: "$22.95",
      stickyPriceText: "$22.95",
      mainPriceText: "$22.95",
    });
    expect(bad).toContain("main");
    // No expectedMainPrice → the single-quote fallback (old
    // harnesses keep their behavior).
    expect(
      quoteMismatch(
        { expectedSelectedTierTotal: "22.95" } as never,
        { mainPriceText: "$22.95" },
      ),
    ).toBeNull();
  });
});
