import { describe, expect, test } from "bun:test";
import { PROBE_CONTRACT_VERSION, type SemanticRegion, type SemanticScan } from "../client/src/parity-probes";
import {
  computeVerificationReport,
  type CloneProbeTelemetry,
  type SourceBehaviorManifest,
  type VerificationExpectation,
} from "../client/src/verification";
import type { PriceFormat } from "../client/src/price-format";

// Build 58 · B4 — gallery_variant_scope scope = the source
// gallery's media set AT REST. Report 183 failed Stepprs
// with "hero images outside the selected variant set"
// while the source gallery at rest holds all 12 slides of
// every colour: the source-side set the sub-check compared
// against was the window-culled visible subset (the B52
// scanner exclusion, removed in B2). With both sides
// counting the at-rest DOM set (B2), the sub-check's
// foreign test is at-rest vs at-rest — these tests pin
// that semantics at the verdict layer.

const USD_FMT: PriceFormat = {
  symbol: "$", position: "prefix", thousandsSep: ",", decimalSep: ".", decimals: 2, symbolSpace: false,
};
const EXPECTED: VerificationExpectation = {
  currency: "USD", priceFormat: USD_FMT, hasCountdown: false, countdownSlotOnly: false, hydrationRequired: false,
};

const KEYS_12 = [
  "orange_a", "orange_b", "orange_c", "orange_d",
  "black_a", "black_b", "black_c", "black_d",
  "grey_a", "grey_b", "grey_c", "grey_d",
];

function region(key: string, heading: string, mediaKeys: string[]): SemanticRegion {
  return {
    key, heading,
    media: mediaKeys.length, mediaKeys, firstMediaKey: mediaKeys[0] ?? "",
    cards: 0, firstRow: 0, cardsDistinct: 0, firstRowDistinct: 0, cardTexts: [],
  };
}
function scan(bbKeys: string[]): SemanticScan {
  return {
    order: ["bb", "rev"],
    buyBoxKey: "bb",
    regions: [region("bb", "Test Product", bbKeys), region("rev", "Reviews", [])],
  };
}

function manifest(sem: SemanticScan): SourceBehaviorManifest {
  return {
    url: "https://example.com/products/x",
    capturedAt: new Date().toISOString(),
    source: "chrome-companion",
    schemaVersion: "2.0",
    companionVersion: "2.1.0",
    probeContractVersion: PROBE_CONTRACT_VERSION,
    videos: [],
    countdown: { present: false, textAt0: null, textAt1200: null, format: null },
    gallery: { present: true, slideCount: 12, clickChangesMedia: false, clickAttempted: true },
    accordions: { itemCount: 0, initiallyOpenCount: 0 },
    priceSamples: ["$29.00"],
    currencySymbol: "$",
    priceFormat: USD_FMT,
    marqueePresent: false,
    roleBoxes: [],
    semantics: sem,
  };
}
function telemetry(sem: SemanticScan): CloneProbeTelemetry {
  return {
    url: "http://127.0.0.1:4173/verify/?run=x",
    capturedAt: new Date().toISOString(),
    images: { total: 4, broken: [] },
    videos: [],
    countdown: { present: false, slotOnly: false, textAt0: null, textAt1200: null, ticking: false },
    gallery: { present: true, slideCount: 12, countVia: "dots", activeBefore: 0, activeAfter: 1, mediaBefore: "a.jpg", mediaAfter: "b.jpg", clickChangesMedia: true },
    accordion: { present: false, itemCount: 0, openBefore: false, openAfter: false, clickChangesState: false },
    consoleErrors: [],
    failedRequests: [],
    priceSamples: ["$29.00"],
    marqueePresent: false,
    roleBoxes: [],
    semantics: sem,
  };
}

function scopeState(srcKeys: string[], cloneKeys: string[]): string {
  const report = computeVerificationReport({
    runId: "verify-b58-b4", analysisId: 7,
    sourceUrl: "https://example.com/products/x",
    bridgeOnline: true,
    telemetry: telemetry(scan(cloneKeys)),
    manifest: manifest(scan(srcKeys)),
    expected: EXPECTED,
  });
  const vs = report.parityChecks.find((c) => c.id === "parity_visual_semantics");
  const m = /gallery_variant_scope=(\w+)/.exec(vs?.evidence ?? "");
  return m?.[1] ?? "MISSING";
}

describe("Build 58 · B4 — gallery_variant_scope is the at-rest set", () => {
  test("clone carrying every variant's slides (the full at-rest set) PASSes", () => {
    expect(scopeState(KEYS_12, KEYS_12)).toBe("PASS");
  });
  test("clone carrying a subset of the at-rest set PASSes (no foreign keys)", () => {
    expect(scopeState(KEYS_12, KEYS_12.slice(0, 4))).toBe("PASS");
  });
  test("counterfactual: a clone key outside the source at-rest set FAILs", () => {
    expect(scopeState(KEYS_12, [...KEYS_12.slice(0, 11), "foreign_x"])).toBe("FAIL");
  });
});
