// Build 75 · WS6 — parity_videos custom-chrome protocol
// (Gemini ruling, Cluster J.6). Counterfactuals:
//  1. a wired custom player PASSes: controls=false,
//     rest paused at 0, trigger visible, click starts it;
//  2. SABOTAGE polarity: a click that does not start
//     playback FAILs;
//  3. an AMBIENT source video the probe judged as
//     click-to-play is out of click scope — it rides the
//     ambient count only (the Stepprs intro was the
//     fifth "click-to-play failure" on stamp 74);
//  4. the probe's trigger search names the custom
//     chrome's own toggles and falls back to a centre
//     hit-target click when no trigger node exists.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  computeVerificationReport,
  type CloneProbeTelemetry,
  type SourceBehaviorManifest,
  type VerificationExpectation,
} from "../client/src/verification";

const EXPECTED: VerificationExpectation = {
  currency: "USD",
  priceFormat: null,
  hasCountdown: false,
  countdownSlotOnly: false,
  hydrationRequired: false,
} as VerificationExpectation;

function manifest(): SourceBehaviorManifest {
  return {
    url: "https://example.com/products/x",
    capturedAt: new Date().toISOString(),
    source: "chrome-companion",
    videos: [
      {
        playing: false,
        muted: false,
        hasProgressBar: true,
        hasVolumeControl: true,
        startsWithSound: true,
      },
      {
        playing: true,
        muted: true,
        hasProgressBar: false,
        hasVolumeControl: false,
        startsWithSound: false,
      },
    ],
    videoModes: ["click_to_play", "ambient_autoplay"],
    videoChromeKinds: ["custom", "none"],
    videosScoped: {
      total: 2,
      regions: [{ region: "main", count: 2 }],
    },
    countdown: { present: false, textAt0: "", textAt1200: "", format: "" },
    gallery: { present: false, slideCount: 0, clickChangesMedia: false },
    accordions: { itemCount: 0, initiallyOpenCount: 0 },
    priceSamples: [],
    currencySymbol: "$",
    priceFormat: null,
    marqueePresent: false,
  } as SourceBehaviorManifest;
}

function telemetry(
  videos: CloneProbeTelemetry["videos"],
): CloneProbeTelemetry {
  return {
    url: "http://127.0.0.1:4173/verify/?run=x",
    capturedAt: new Date().toISOString(),
    phase2: "done",
    phase2Status: "COMPLETED",
    images: { total: 0, broken: [] },
    videos,
    videosScoped: {
      total: 2,
      regions: [{ region: "main", count: 2 }],
    },
    countdown: {
      present: false,
      slotOnly: false,
      textAt0: "",
      textAt1200: "",
      ticking: false,
    },
    gallery: {
      present: false,
      slideCount: 0,
      activeBefore: 0,
      activeAfter: 0,
      mediaBefore: "",
      mediaAfter: "",
      clickChangesMedia: false,
    },
    accordion: {
      present: false,
      itemCount: 0,
      openBefore: false,
      openAfter: false,
      clickChangesState: false,
    },
    consoleErrors: [],
    failedRequests: [],
    priceSamples: [],
  } as unknown as CloneProbeTelemetry;
}

function parityState(t: CloneProbeTelemetry) {
  const r = computeVerificationReport({
    runId: "verify-ws6",
    analysisId: 1,
    sourceUrl: "https://example.com/products/x",
    bridgeOnline: true,
    telemetry: t,
    manifest: manifest(),
    expected: EXPECTED,
  });
  return r.parityChecks.find((c) => c.id === "parity_videos");
}

const wiredCustom = {
  index: 0,
  src: "./blobs/ugc1",
  muted: false,
  playsInline: true,
  autoplay: false,
  paused: true,
  readyState: 4,
  t0: 0,
  t1: 0,
  isPlaying: false,
  observedAmbient: false,
  restPaused: true,
  triggerVisible: true,
  clickStarted: true,
  controls: false,
};
const ambientJudgedAsClick = {
  index: 1,
  src: "./blobs/intro",
  muted: true,
  playsInline: true,
  autoplay: true,
  paused: false,
  readyState: 4,
  t0: 0.2,
  t1: 1.4,
  isPlaying: true,
  observedAmbient: true,
  controls: false,
};

describe("Build 75 WS6 — custom-chrome parity protocol", () => {
  test("wired custom player + ambient intro → PASS", () => {
    const c = parityState(
      telemetry([wiredCustom, ambientJudgedAsClick] as never),
    );
    expect(c?.state).toBe("VERIFIED_PASS");
  });

  test("sabotage: the click does not start playback → FAIL", () => {
    const c = parityState(
      telemetry([
        { ...wiredCustom, clickStarted: false },
        ambientJudgedAsClick,
      ] as never),
    );
    expect(c?.state).toBe("VERIFIED_FAIL");
  });

  test("ambient source judged as click-to-play stays out of click scope", () => {
    const misjudged = {
      ...ambientJudgedAsClick,
      observedAmbient: false,
      clickStarted: false,
      restPaused: false,
      triggerVisible: false,
    };
    const c = parityState(telemetry([wiredCustom, misjudged] as never));
    // The ambient count still misses (cloneAmbient 0 ≠
    // source 1) — but the evidence must not blame the
    // click-to-play scope for it.
    expect(c?.state).toBe("VERIFIED_FAIL");
    expect(c?.evidence ?? "").not.toContain("bấm-để-phát không đạt");
  });

  test("probe names the custom toggles + centre fallback", () => {
    const src = readFileSync("client/src/verification-probe.ts", "utf8");
    expect(src).toContain("[data-ugc-play], [data-ugc-toggle]");
    expect(src).toContain("hit && hit !== v");
  });
});
