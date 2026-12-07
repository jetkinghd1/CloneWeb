import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PROBE_CONTRACT_VERSION } from "../client/src/parity-probes";
import {
  computeVerificationReport,
  type CloneProbeTelemetry,
  type SourceBehaviorManifest,
  type VerificationExpectation,
} from "../client/src/verification";
import type { PriceFormat } from "../client/src/price-format";

// Build 58 · B1 — parity_gallery: a source-side "no change"
// reading is a measurement only when the dot click was
// actually dispatched on the source. Reports 183-186
// failed all four stores VERIFIED_FAIL on "source false,
// clone true": the Companion's click test compared only
// the main image's src (track galleries never change it —
// the track moves), and when no dots existed the click
// never ran at all. Two fixes: capture.js records the
// full state signature (src + track transform + scroll +
// active dot) and clickAttempted; the parity layer
// returns UNVERIFIED probe_limit when the click never ran.
//
// Build 61 (WS2/Q3, Gemini ruling) SUPERSEDES the verdict
// half of B1: the source-side click is not a verdict input
// at all — on the source it runs against a static capture
// (desktop grid / scroll-snap galleries have no executable
// JS there), so source clickChangesMedia=false is an
// artifact whether or not the click was attempted. What
// binds now: slide/dot count parity + the clone's OWN
// occupancy invariant (dotClickChangesCenter; legacy
// telemetry falls back to the clone's clickChangesMedia).
// The capture-side half of B1 (signature + clickAttempted
// recording) stands untouched. The three B1 verdict tests
// below were rewritten to the B61 law in Build 61.

const USD_FMT: PriceFormat = {
  symbol: "$", position: "prefix", thousandsSep: ",", decimalSep: ".", decimals: 2, symbolSpace: false,
};
const EXPECTED: VerificationExpectation = {
  currency: "USD", priceFormat: USD_FMT, hasCountdown: true, countdownSlotOnly: false, hydrationRequired: false,
};
function manifest(gallery: SourceBehaviorManifest["gallery"]): SourceBehaviorManifest {
  return {
    url: "https://example.com/products/x",
    capturedAt: new Date().toISOString(),
    source: "chrome-companion",
    schemaVersion: "2.0",
    companionVersion: "2.1.1",
    probeContractVersion: PROBE_CONTRACT_VERSION,
    videos: [],
    countdown: { present: true, textAt0: "14:59", textAt1200: "14:58", format: "MM:SS" },
    gallery,
    accordions: { itemCount: 5, initiallyOpenCount: 0 },
    priceSamples: ["$29.00"],
    currencySymbol: "$",
    priceFormat: USD_FMT,
    marqueePresent: false,
    roleBoxes: [],
  };
}
function telemetry(gallery: CloneProbeTelemetry["gallery"]): CloneProbeTelemetry {
  return {
    url: "http://127.0.0.1:4173/verify/?run=x",
    capturedAt: new Date().toISOString(),
    images: { total: 4, broken: [] },
    videos: [],
    countdown: { present: true, slotOnly: false, textAt0: "14:52", textAt1200: "14:51", ticking: true },
    gallery,
    accordion: { present: true, itemCount: 5, openBefore: false, openAfter: true, clickChangesState: true },
    consoleErrors: [],
    failedRequests: [],
    priceSamples: ["$29.00"],
    marqueePresent: false,
    roleBoxes: [],
  };
}
const CLONE_GALLERY: CloneProbeTelemetry["gallery"] = {
  present: true, slideCount: 12, countVia: "dots",
  activeBefore: 0, activeAfter: 1, mediaBefore: "a.jpg", mediaAfter: "b.jpg",
  clickChangesMedia: true,
};
function galleryVerdict(m: SourceBehaviorManifest["gallery"]) {
  const report = computeVerificationReport({
    runId: "verify-b58-b1", analysisId: 7,
    sourceUrl: "https://example.com/products/x",
    bridgeOnline: true, telemetry: telemetry(CLONE_GALLERY), manifest: manifest(m), expected: EXPECTED,
  });
  return report.parityChecks.find((c) => c.id === "parity_gallery");
}

describe("Build 58 · B1 — parity_gallery probe_limit", () => {
  test("B61 law: source false + click never attempted + healthy clone = VERIFIED_PASS (source click is not a verdict input)", () => {
    const g = galleryVerdict({ present: true, slideCount: 12, clickChangesMedia: false, clickAttempted: false, countVia: "dots" });
    expect(g?.state).toBe("VERIFIED_PASS");
  });
  test("B61 law: a pre-B1 capture (no clickAttempted field) takes the same path", () => {
    const g = galleryVerdict({ present: true, slideCount: 12, clickChangesMedia: false, countVia: "dots" });
    expect(g?.state).toBe("VERIFIED_PASS");
  });
  test("B61 law: click attempted and source truly did not change + healthy clone = VERIFIED_PASS (source non-change is an artifact class)", () => {
    const g = galleryVerdict({ present: true, slideCount: 12, clickChangesMedia: false, clickAttempted: true, countVia: "dots" });
    expect(g?.state).toBe("VERIFIED_PASS");
  });
  test("B61 law: the FAIL now comes from the clone side — clone click changes nothing = VERIFIED_FAIL", () => {
    const report = computeVerificationReport({
      runId: "verify-b61-q3", analysisId: 7,
      sourceUrl: "https://example.com/products/x",
      bridgeOnline: true,
      telemetry: telemetry({ ...CLONE_GALLERY, clickChangesMedia: false }),
      manifest: manifest({ present: true, slideCount: 12, clickChangesMedia: true, clickAttempted: true, countVia: "dots" }),
      expected: EXPECTED,
    });
    const g = report.parityChecks.find((c) => c.id === "parity_gallery");
    expect(g?.state).toBe("VERIFIED_FAIL");
  });
  test("counterfactual: both sides change = VERIFIED_PASS", () => {
    const g = galleryVerdict({ present: true, slideCount: 12, clickChangesMedia: true, clickAttempted: true, countVia: "dots" });
    expect(g?.state).toBe("VERIFIED_PASS");
  });
  test("the Companion records clickAttempted + the state signature (contract)", () => {
    const src = readFileSync("tools/chrome-companion/capture.js", "utf8");
    expect(src).toContain("clickAttempted: false");
    expect(src).toContain("result.clickAttempted = true");
    expect(src).toContain("stateSig");
  });
});
