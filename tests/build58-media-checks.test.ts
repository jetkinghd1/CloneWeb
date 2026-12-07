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

// Build 58 · B3 — clone-side media checks in context.
// Report 185 (CloudSole) failed 2/26 images + 1 video while
// the eye pass showed both fine: the probe never scrolled,
// so lazy media (IntersectionObserver swaps, native lazy,
// video sources attached on view) had never loaded when
// the verdicts ran; and the video verdict demanded ambient
// playback from a player the SOURCE runs as click-to-play.
// Fixes: the probe makes one stepped scroll-through pass
// before judging media (contract-pinned below), and the
// videos check excuses a non-advancing clone video only
// with source parity evidence that the source's videos are
// click-to-play too.

const USD_FMT: PriceFormat = {
  symbol: "$", position: "prefix", thousandsSep: ",", decimalSep: ".", decimals: 2, symbolSpace: false,
};
const EXPECTED: VerificationExpectation = {
  currency: "USD", priceFormat: USD_FMT, hasCountdown: false, countdownSlotOnly: false, hydrationRequired: false,
};

type SrcVideo = SourceBehaviorManifest["videos"][number];
type CloneVideo = CloneProbeTelemetry["videos"][number];

function manifest(videos: SrcVideo[]): SourceBehaviorManifest {
  return {
    url: "https://example.com/products/x",
    capturedAt: new Date().toISOString(),
    source: "chrome-companion",
    schemaVersion: "2.0",
    companionVersion: "2.1.1",
    probeContractVersion: PROBE_CONTRACT_VERSION,
    videos,
    countdown: { present: false, textAt0: null, textAt1200: null, format: null },
    gallery: { present: false, slideCount: 0, clickChangesMedia: false },
    accordions: { itemCount: 0, initiallyOpenCount: 0 },
    priceSamples: ["$29.00"],
    currencySymbol: "$",
    priceFormat: USD_FMT,
    marqueePresent: false,
    roleBoxes: [],
  };
}

function telemetry(videos: CloneVideo[]): CloneProbeTelemetry {
  return {
    url: "http://127.0.0.1:4173/verify/?run=x",
    capturedAt: new Date().toISOString(),
    images: { total: 4, broken: [] },
    videos,
    countdown: { present: false, slotOnly: false, textAt0: null, textAt1200: null, ticking: false },
    gallery: { present: false, slideCount: 0, countVia: "none", activeBefore: 0, activeAfter: 0, mediaBefore: "", mediaAfter: "", clickChangesMedia: false },
    accordion: { present: false, itemCount: 0, openBefore: false, openAfter: false, clickChangesState: false },
    consoleErrors: [],
    failedRequests: [],
    priceSamples: ["$29.00"],
    marqueePresent: false,
    roleBoxes: [],
  };
}

const SRC_CLICK_TO_PLAY: SrcVideo = {
  playing: false, muted: false, hasProgressBar: true, hasVolumeControl: true, startsWithSound: false,
};
const SRC_AMBIENT: SrcVideo = {
  playing: true, muted: true, hasProgressBar: false, hasVolumeControl: false, startsWithSound: false,
};
// The report-185 clone shape: autoplay-marked, muted +
// playsInline (attributes fine), but currentTime frozen.
const CLONE_STUCK: CloneVideo = {
  index: 0, src: "movie.mp4", muted: true, playsInline: true,
  autoplay: true, paused: true, readyState: 0, t0: 0, t1: 0, isPlaying: false,
};

function videosVerdict(src: SrcVideo[], clone: CloneVideo[]) {
  const report = computeVerificationReport({
    runId: "verify-b58-b3", analysisId: 7,
    sourceUrl: "https://example.com/products/x",
    bridgeOnline: true, telemetry: telemetry(clone), manifest: manifest(src), expected: EXPECTED,
  });
  return report.checks.find((c) => c.id === "videos");
}

describe("Build 58 · B3 — videos check click-to-play parity", () => {
  test("clone video waiting at rest + source click-to-play = VERIFIED_PASS", () => {
    const v = videosVerdict([SRC_CLICK_TO_PLAY], [CLONE_STUCK]);
    expect(v?.state).toBe("VERIFIED_PASS");
  });
  test("counterfactual: source plays ambiently = the stuck clone video still FAILs", () => {
    const v = videosVerdict([SRC_AMBIENT], [CLONE_STUCK]);
    expect(v?.state).toBe("VERIFIED_FAIL");
  });
  test("counterfactual: no source video evidence = the strict FAIL stands", () => {
    const v = videosVerdict([], [CLONE_STUCK]);
    expect(v?.state).toBe("VERIFIED_FAIL");
  });
  test("counterfactual: mixed source (one ambient) = strict FAIL stands", () => {
    const v = videosVerdict([SRC_CLICK_TO_PLAY, SRC_AMBIENT], [CLONE_STUCK]);
    expect(v?.state).toBe("VERIFIED_FAIL");
  });
});

describe("Build 58 · B3 — probe scrolls before judging media (contract)", () => {
  const src = readFileSync("client/src/verification-probe.ts", "utf8");
  test("the probe defines and runs a stepped scroll-through", () => {
    expect(src).toContain("function scrollThrough()");
    expect(src).toContain("scrollThrough()");
    expect(src).toContain("win.scrollTo(0, yy)");
    expect(src).toContain("win.scrollTo(0, 0)");
  });
  test("the scroll pass is chained before the images step", () => {
    const scrollAt = src.indexOf("return scrollThrough()");
    const imagesAt = src.indexOf('step("images"');
    expect(scrollAt).toBeGreaterThan(0);
    expect(imagesAt).toBeGreaterThan(scrollAt);
  });
});
