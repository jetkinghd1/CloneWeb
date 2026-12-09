// Auto-Verification qua cầu nối + Chrome Companion (2026-11-28).
//
// The honesty contract under test: telemetry from the in-page probe
// (measured in the user's Chrome via the bridge) computes exactly
// three states per check — VERIFIED_PASS / VERIFIED_FAIL (with
// evidence) / UNVERIFIED (with a reason code) — the bridge being
// offline can never produce a guessed verdict; parity without a
// Source Behavior Manifest is UNVERIFIED; auto-patches come only
// from the allowlist and the guard rejects any patch that shrinks
// accounted regions or media. (Build 64: the auto-patch loop is
// abolished entirely — the verifier never mutates the artifact
// under test; see the de-mutation describe below.)

import { describe, expect, test } from "bun:test";
import { blankForm, type CloneForm } from "../client/src/clone-shared";
import { readFileSync } from "node:fs";
import {
  checkBridgeCapabilities,
  computeVerificationReport,
  derivePriceFormat,
  fetchBridgeManifest,
  fetchBridgeTelemetry,
  priceStringMatchesFormat,
  pushVerificationToBridge,
  timerFormatOf,
  type CloneProbeTelemetry,
  type SourceBehaviorManifest,
  type VerificationExpectation,
} from "../client/src/verification";
import {
  buildVerificationFiles,
  injectVerificationProbe,
} from "../client/src/verification-probe";
import type { PriceFormat } from "../client/src/price-format";

const VND_FMT: PriceFormat = {
  symbol: "₫",
  position: "suffix",
  thousandsSep: ".",
  decimalSep: ",",
  decimals: 0,
  symbolSpace: false,
};
const USD_FMT: PriceFormat = {
  symbol: "$",
  position: "prefix",
  thousandsSep: ",",
  decimalSep: ".",
  decimals: 2,
  symbolSpace: false,
};

const EXPECTED: VerificationExpectation = {
  currency: "VND",
  priceFormat: VND_FMT,
  hasCountdown: true,
  countdownSlotOnly: false,
  hydrationRequired: false,
  // Handoff 3A: the healthy fixture's draft has the measured
  // bundle Total behavior on, so parity_bundle_total binds.
  bundleShowTotal: true,
  // Build 65 (WS1): the healthy fixture's draft records a
  // t0 rest state and the probe measures the same indices.
  restState: {
    initialTierIndex: 1,
    initialVariantId: null,
    initialOptionIndices: [1, 2],
    initialGallerySlideIndex: 3,
    initialCarouselSlideIndex: null,
  },
};

function goodTelemetry(): CloneProbeTelemetry {
  return {
    url: "http://127.0.0.1:4173/verify/?run=x",
    capturedAt: new Date().toISOString(),
    // Build 64 (WS1c): a healthy run includes its Phase-2
    // mobile facts — the video survives at 380px, bands are
    // tight, the active rail card is contained, prose is
    // wide, nav glyphs paint, the footer is clear.
    phase2: "done",
    // Build 65 (WS3): healthy desktop Y-projection fact.
    deadSpace: { desktopMaxGapPx: 60 },
    // Build 65 (WS5): healthy section-identity population.
    sectionRoots: { total: 3, withSourceId: 3 },
    // Build 74 (WS1): healthy sections are disjoint.
    sectionOverlap: { maxOverlapPx: 0, pair: "" },
    // Build 74 (WS3): healthy layoutFrame spans matching
    // goodManifest's paintSpan (rho .556 / mu .347 / void 20).
    sectionSpans: [{ key: "s1", rho: 0.556, mu: 0.347, voidPx: 20 }],
    // Build 65 (WS1): healthy Phase-0 rest facts matching
    // EXPECTED.restState above.
    restState: {
      tierIndex: 1,
      radioChecked: [1],
      selectIndices: [2],
      controls: [1, 2],
      galleryIndex: 3,
    },
    // Build 65 (WS2): healthy provenance facts — the one
    // text node traces to the sec-main pool above.
    sectionTexts: [
      {
        id: "sec-main",
        texts: ["Welcome to the fixture store with the best insoles"],
      },
    ],
    faqPairs: [],
    mobile: {
      viewport: { w: 380, h: 768 },
      videosInDom: 1,
      videosPainted: 1,
      phase1Videos: 1,
      bands: [
        { id: "a", top: 0, bottom: 700 },
        { id: "b", top: 736, bottom: 1400 },
      ],
      gaps: [{ after: "a", px: 36 }],
      rails: [
        { id: "r1", activeLeft: 16, activeRight: 364, textOverflow: false },
      ],
      proseMinWidth: 348,
      tableFirstColMinWidth: 180,
      deadSpaceMaxGapPx: 60,
      nav: { buttons: 2, hasPaintedSvg: true, nextDisabledAtStart: false },
      footer: { bottom: 768, viewportH: 768, stickyBarH: 64, occluded: false },
    },
    images: { total: 12, broken: [] },
    videos: [
      {
        index: 0,
        src: "./blobs/intro",
        muted: true,
        playsInline: true,
        autoplay: true,
        paused: false,
        readyState: 4,
        t0: 0.4,
        t1: 1.8,
        isPlaying: true,
      },
    ],
    countdown: {
      present: true,
      slotOnly: false,
      textAt0: "14:52",
      textAt1200: "14:51",
      ticking: true,
    },
    gallery: {
      present: true,
      slideCount: 12,
      activeBefore: 0,
      activeAfter: 1,
      mediaBefore: "a.jpg",
      mediaAfter: "b.jpg",
      clickChangesMedia: true,
    },
    accordion: {
      present: true,
      itemCount: 5,
      openBefore: false,
      openAfter: true,
      clickChangesState: true,
    },
    // Handoff 3A: a healthy bundle Total row — visible, with
    // the selected tier's price.
    bundleTotal: {
      present: true,
      visible: true,
      text: "Total: 526.000₫",
      totalPrice: "526.000₫",
      tierPrice: "526.000₫",
      matchesTier: true,
    },
    // Reset 2B item 5: a healthy page's sweep finds controls
    // and every one of them produces an observable effect.
    interactionSweep: {
      total: 14,
      dead: 0,
      controls: [{ label: "ADD TO CART", module: "product_details", ok: true, effect: "dom-mutation" }],
    },
    // Build 49 (B49-3/B49-5): the healthy page carries no
    // visible or markup leaks and every section paints.
    rawTokenLeaks: 0,
    markupLeaks: 0,
    sectionPaint: [{ id: "s1", painted: true }],
    bundleCoherence: { present: true, coherent: true, detail: "" },
    consoleErrors: [],
    failedRequests: [],
    priceSamples: ["526.000₫", "967.840₫"],
    marqueePresent: true,
    roleBoxes: [
      {
        key: "s1",
        headingHash: "abcd1234",
        viewportWidth: 1440,
        moduleAR: 0.5,
        media: { fillH: 1, fillW: 1, frameAR: 1.5, contentAR: 1.5, naturalAR: 1.5, yOff: 0, frameX: 0, frameW: 1 },
        nav: { prevCx: 0.02, nextCx: 0.98, span: 0.96, cy: 0.4 },
      },
    ],
  };
}

function goodManifest(): SourceBehaviorManifest {
  return {
    url: "https://example.com/products/x",
    capturedAt: new Date().toISOString(),
    source: "chrome-companion",
    // Build 65 (WS2): healthy provenance data matching
    // goodTelemetry's sectionTexts below.
    sectionTextPools: {
      "sec-main":
        "welcome to the fixture store with the best insoles for tired feet",
    },
    faqPairs: [],
    videos: [
      {
        playing: true,
        muted: true,
        hasProgressBar: false,
        hasVolumeControl: false,
        startsWithSound: false,
      },
    ],
    countdown: {
      present: true,
      textAt0: "14:59",
      textAt1200: "14:58",
      format: "MM:SS",
    },
    gallery: { present: true, slideCount: 12, clickChangesMedia: true },
    accordions: { itemCount: 5, initiallyOpenCount: 1 },
    priceSamples: ["526.000₫"],
    currencySymbol: "₫",
    priceFormat: VND_FMT,
    marqueePresent: true,
    roleBoxes: [
      {
        key: "s1",
        headingHash: "abcd1234",
        viewportWidth: 1440,
        moduleAR: 0.5,
        media: { fillH: 1, fillW: 1, frameAR: 1.5, contentAR: 1.5, naturalAR: 1.5, yOff: 0, frameX: 0, frameW: 1 },
        nav: { prevCx: 0.02, nextCx: 0.98, span: 0.96, cy: 0.4 },
        // Build 74 (WS3): healthy layoutFrame — rho .556 /
        // mu .347 / void 20px, matching goodTelemetry's
        // sectionSpans below.
        paintSpan: {
          boxTop: 0,
          boxBottom: 400,
          leafTop: 10,
          leafBottom: 390,
          leafLeft: 100,
          leafRight: 900,
        },
      },
    ],
  };
}

function compute(
  overrides: Partial<Parameters<typeof computeVerificationReport>[0]> = {},
) {
  return computeVerificationReport({
    runId: "verify-test",
    analysisId: 42,
    sourceUrl: "https://example.com/products/x",
    bridgeOnline: true,
    telemetry: goodTelemetry(),
    manifest: goodManifest(),
    expected: EXPECTED,
    ...overrides,
  });
}

describe("computeVerificationReport — clone-side checks", () => {
  test("healthy telemetry → every clone check VERIFIED_PASS", () => {
    const r = compute();
    // 9 since Reset 2B item 5 added the interaction_sweep
    // check; 11 since Build 49 (B49-3 markup_hygiene +
    // B49-5 section_paint); 12 since Build 50 (B50-B2
    // bundle_coherence); 18 since Build 64 (WS1c Phase-2
    // mobile checks ride the same report); 20 since
    // Build 65 (WS3 desktop + mobile Y-projection checks);
    // 21 since Build 65 (WS5 section-identity population);
    // 22 since Build 74 (WS1 section-overlap check);
    // 23 since Build 74 (WS3 layoutFrame fidelity check).
    expect(r.checks).toHaveLength(23);
    expect(r.checks.every((c) => c.state === "VERIFIED_PASS")).toBe(true);
  });

  test("sweep with a dead control → interaction_sweep VERIFIED_FAIL naming it (Reset 2B)", () => {
    const t = goodTelemetry();
    t.interactionSweep = {
      total: 10,
      dead: 1,
      controls: [
        { label: "SIZE CHART", module: "product_details", ok: false, effect: "none" },
      ],
    };
    const r = compute({ telemetry: t });
    const sweep = r.checks.find((c) => c.id === "interaction_sweep");
    expect(sweep?.state).toBe("VERIFIED_FAIL");
    expect(sweep?.evidence).toContain("deadInteractiveCount = 1/10");
    expect(sweep?.evidence).toContain("SIZE CHART");
  });

  test("sweep absent (old probe) → interaction_sweep UNVERIFIED, never a hollow pass", () => {
    const t = goodTelemetry();
    delete t.interactionSweep;
    const r = compute({ telemetry: t });
    const sweep = r.checks.find((c) => c.id === "interaction_sweep");
    expect(sweep?.state).toBe("UNVERIFIED");
  });

  test("bridge offline → all UNVERIFIED with bridge_offline, never guessed", () => {
    const r = compute({ bridgeOnline: false, telemetry: null });
    expect(r.checks.every((c) => c.state === "UNVERIFIED")).toBe(true);
    expect(r.checks.every((c) => c.reason === "bridge_offline")).toBe(true);
  });

  test("bridge online but no telemetry → telemetry_timeout", () => {
    const r = compute({ telemetry: null });
    expect(r.checks.every((c) => c.state === "UNVERIFIED")).toBe(true);
    expect(r.checks.every((c) => c.reason === "telemetry_timeout")).toBe(true);
  });

  test("broken image → VERIFIED_FAIL with selector evidence", () => {
    const t = goodTelemetry();
    t.images.broken = [
      { src: "./blobs/dead", alt: "hero", selector: "div[0]>img[2]", alternates: [] },
    ];
    const r = compute({ telemetry: t });
    const images = r.checks.find((c) => c.id === "images")!;
    expect(images.state).toBe("VERIFIED_FAIL");
    expect(images.selector).toBe("div[0]>img[2]");
    expect(images.evidence).toContain("1/12");
    // No alternate URL anywhere → nothing to rebind → code/data fault label.
    expect(images.needsCodeFix).toBe(true);
  });

  test("broken image WITH an alternate is patchable (no code-fix label)", () => {
    const t = goodTelemetry();
    t.images.broken = [
      {
        src: "./blobs/dead",
        alt: "",
        selector: "img[0]",
        alternates: ["https://cdn.example.com/hero.jpg"],
      },
    ];
    const r = compute({ telemetry: t });
    expect(r.checks.find((c) => c.id === "images")!.needsCodeFix).toBe(false);
  });

  test("autoplay video not advancing → FAIL + needs_code_fix", () => {
    const t = goodTelemetry();
    t.videos[0]!.isPlaying = false;
    t.videos[0]!.t1 = t.videos[0]!.t0;
    const r = compute({ telemetry: t });
    const v = r.checks.find((c) => c.id === "videos")!;
    expect(v.state).toBe("VERIFIED_FAIL");
    expect(v.needsCodeFix).toBe(true);
  });

  test("countdown slot only → UNVERIFIED js_hydration_required", () => {
    const t = goodTelemetry();
    t.countdown = {
      present: false,
      slotOnly: true,
      textAt0: null,
      textAt1200: null,
      ticking: false,
    };
    const r = compute({ telemetry: t });
    const cd = r.checks.find((c) => c.id === "countdown")!;
    expect(cd.state).toBe("UNVERIFIED");
    expect(cd.reason).toBe("js_hydration_required");
  });

  test("absent probe targets → UNVERIFIED probe_target_not_present", () => {
    const t = goodTelemetry();
    t.images = { total: 0, broken: [] };
    t.videos = [];
    t.gallery.present = false;
    t.accordion.present = false;
    t.priceSamples = [];
    const r = compute({ telemetry: t, manifest: null });
    for (const id of ["images", "videos", "gallery", "accordion", "prices"]) {
      const c = r.checks.find((x) => x.id === id)!;
      expect(c.state).toBe("UNVERIFIED");
      expect(c.reason).toBe("probe_target_not_present");
    }
  });

  test("wrong rendered price format → prices FAIL", () => {
    const t = goodTelemetry();
    t.priceSamples = ["₫526000", "₫967840"];
    const r = compute({ telemetry: t });
    expect(r.checks.find((c) => c.id === "prices")!.state).toBe(
      "VERIFIED_FAIL",
    );
  });

  test("console errors → FAIL + needs_code_fix", () => {
    const t = goodTelemetry();
    t.consoleErrors = ["TypeError: x is not a function"];
    const r = compute({ telemetry: t });
    const c = r.checks.find((x) => x.id === "console")!;
    expect(c.state).toBe("VERIFIED_FAIL");
    expect(c.needsCodeFix).toBe(true);
  });

  // 2026-11-28, clusters 2+3 (drafts 75/76 on the user's machine):
  // the probe's mid-run failure left every later section at its
  // "absent" defaults and the panel presented them as missing
  // elements + a code-fix countdown FAIL. A section whose
  // measurement threw is probe_error — never absent, never FAIL.
  test("a section step error → UNVERIFIED probe_error, never absent/FAIL", () => {
    const t = goodTelemetry();
    t.videos = [];
    t.gallery.present = false;
    t.priceSamples = [];
    t.countdown = {
      present: false,
      slotOnly: false,
      textAt0: null,
      textAt1200: null,
      ticking: false,
    };
    t.stepErrors = {
      videos: "boom in videos",
      gallery: "boom in gallery",
      prices: "boom in prices",
      countdown: "boom in countdown",
    };
    const r = compute({ telemetry: t });
    for (const id of ["videos", "gallery", "prices", "countdown"]) {
      const c = r.checks.find((x) => x.id === id)!;
      expect(c.state).toBe("UNVERIFIED");
      expect(c.reason).toBe("probe_error");
      expect(c.needsCodeFix).toBeFalsy();
    }
    // Untouched sections keep their honest verdicts.
    expect(r.checks.find((c) => c.id === "images")!.state).toBe(
      "VERIFIED_PASS",
    );
  });

  test("countdown present + ticking wins over a legacy slot elsewhere", () => {
    const t = goodTelemetry();
    t.countdown = {
      present: true,
      slotOnly: true,
      textAt0: "07:59:41",
      textAt1200: "07:59:40",
      ticking: true,
    };
    const r = compute({ telemetry: t });
    const cd = r.checks.find((c) => c.id === "countdown")!;
    expect(cd.state).toBe("VERIFIED_PASS");
  });
});

describe("computeVerificationReport — đợt 2 vòng 3 diagnostics", () => {
  const appCanvas = {
    buildId: "18 · b1822ff",
    baseURI: "https://shell.example/app/",
    origin: "https://shell.example",
    href: "https://shell.example/app/",
    chip: { total: 43, broken: 40, pending: 0 },
    canvas: { total: 43, loaded: 3, broken: 40, pending: 0 },
    sampleImg: {
      src: "./blobs/dGVzdA",
      currentSrc: "https://shell.example/app/blobs/dGVzdA",
      complete: true,
      naturalWidth: 0,
    },
    blobResources: [
      {
        name: "https://shell.example/app/blobs/dGVzdA",
        responseStatus: 404,
        transferSize: 0,
      },
    ],
    testImg: {
      src: "./blobs/dGVzdA",
      currentSrc: "https://shell.example/app/blobs/dGVzdA",
      complete: true,
      naturalWidth: 0,
    },
  };

  test("appCanvas rides the report on the success path", () => {
    const r = compute({ appCanvas });
    expect(r.appCanvas).toEqual(appCanvas);
  });

  test("appCanvas rides the report on the bridge-offline path too", () => {
    const r = compute({ bridgeOnline: false, telemetry: null, appCanvas });
    expect(r.appCanvas).toEqual(appCanvas);
    expect(r.standaloneLayout).toBeNull();
  });

  test("telemetry layout section lands as standaloneLayout", () => {
    const layout = {
      dpr: 1,
      innerWidth: 1920,
      pageW: 1920,
      ebook: {
        display: "flex",
        block: { x: 498, y: 10, w: 925, h: 595 },
        cover: { x: 498, y: 10, w: 165, h: 264 },
        coverImg: { x: 498, y: 10, w: 165, h: 264 },
        head: { x: 695, y: 10, w: 610, h: 55 },
      },
      ba: {
        wrap: { x: 620, y: 20, w: 680, h: 700 },
        box: { x: 620, y: 20, w: 680, h: 680 },
        labels: { x: 620, y: 20, w: 680, h: 680 },
      },
    };
    const t = { ...goodTelemetry(), layout };
    const r = compute({ telemetry: t });
    expect(r.standaloneLayout).toEqual(layout);
  });

  test("no diagnostics supplied → both fields null, checks unchanged", () => {
    const r = compute();
    expect(r.appCanvas).toBeNull();
    expect(r.standaloneLayout).toBeNull();
    expect(r.checks.every((c) => c.state === "VERIFIED_PASS")).toBe(true);
  });
});

describe("computeVerificationReport — parity", () => {
  test("no manifest → parity UNVERIFIED no_source_runtime_snapshot", () => {
    const r = compute({ manifest: null });
    expect(r.parityChecks).toHaveLength(1);
    expect(r.parityChecks[0]!.state).toBe("UNVERIFIED");
    expect(r.parityChecks[0]!.reason).toBe("no_source_runtime_snapshot");
  });

  test("matching manifest → parity passes", () => {
    const r = compute();
    // parity_visual_semantics (Stage 3B, Handoff 4B) is
    // excluded from the sweep: this legacy fixture carries no
    // contract-2.0 semantic scans, so the check is honestly
    // UNVERIFIED here — its PASS/FAIL paths are covered in
    // tests/reset-4b-semantics.test.ts with real scan data.
    expect(
      r.parityChecks
        .filter((c) => c.id !== "parity_visual_semantics")
        .every((c) => c.state === "VERIFIED_PASS"),
    ).toBe(true);
    const sem = r.parityChecks.find(
      (c) => c.id === "parity_visual_semantics",
    );
    expect(sem?.state).toBe("UNVERIFIED");
  });

  // Definition change (2026-11-28, Việc B3): the manifest counts
  // slides page-wide (every carousel — 297 on the real Stepprs
  // page) while the probe counts the main product gallery. A
  // count gap between different scopes is UNVERIFIED, never a
  // FAIL; FAIL is reserved for same-definition deviation.
  // SUPERSEDED (2026-12-02, Handoff 3A): since Companion
  // 1.12.0 BOTH sides count with the shared scoped definition
  // (buy-box root, dots or deduped slides), so a count gap IS
  // a same-definition deviation of the Tier-A gallery and
  // FAILs with both numbers.
  test("slide count mismatch → parity_gallery VERIFIED_FAIL (same-definition counts, 3A)", () => {
    const m = goodManifest();
    m.gallery.slideCount = 297;
    m.gallery.countVia = "dots";
    const r = compute({ manifest: m });
    const g = r.parityChecks.find((c) => c.id === "parity_gallery")!;
    expect(g.state).toBe("VERIFIED_FAIL");
    expect(g.evidence).toContain("297");
    expect(g.evidence).toContain("12");
  });

  test("video + accordion count gaps → UNVERIFIED count_scope_mismatch", () => {
    const m = goodManifest();
    m.videos = Array.from({ length: 21 }, () => ({ ...m.videos[0]! }));
    m.accordions.itemCount = 9;
    const r = compute({ manifest: m });
    const v = r.parityChecks.find((c) => c.id === "parity_videos")!;
    expect(v.state).toBe("UNVERIFIED");
    expect(v.reason).toBe("count_scope_mismatch");
    const a = r.parityChecks.find((c) => c.id === "parity_accordion")!;
    expect(a.state).toBe("UNVERIFIED");
    expect(a.reason).toBe("count_scope_mismatch");
  });

  // Việc B1: the manifest was recorded while the source store
  // geo-displayed VND; the draft is USD. Both price rows must be
  // UNVERIFIED currency_mismatch — not FAIL (the clone's "$22.00"
  // is correct) and not PASS.
  test("manifest in another currency → price rows UNVERIFIED currency_mismatch", () => {
    const t = goodTelemetry();
    t.priceSamples = ["$22.00", "$44.00"];
    const r = compute({
      telemetry: t,
      manifest: goodManifest(),
      expected: {
        currency: "USD",
        priceFormat: USD_FMT,
        hasCountdown: true,
        countdownSlotOnly: false,
        hydrationRequired: false,
      },
    });
    const prices = r.checks.find((c) => c.id === "prices")!;
    expect(prices.state).toBe("UNVERIFIED");
    expect(prices.reason).toBe("currency_mismatch");
    const pp = r.parityChecks.find((c) => c.id === "parity_prices")!;
    expect(pp.state).toBe("UNVERIFIED");
    expect(pp.reason).toBe("currency_mismatch");
  });

  // Việc B2: the source capture could not read the SBF timer's
  // text ("" → "") while the clone ticks — UNVERIFIED, never FAIL.
  test("empty source countdown samples → parity_countdown UNVERIFIED source_sample_unreadable", () => {
    const m = goodManifest();
    m.countdown = { present: true, textAt0: "", textAt1200: "", format: null };
    const r = compute({ manifest: m });
    const cd = r.parityChecks.find((c) => c.id === "parity_countdown")!;
    expect(cd.state).toBe("UNVERIFIED");
    expect(cd.reason).toBe("source_sample_unreadable");
  });

  test("countdown format mismatch → parity_countdown FAIL", () => {
    const m = goodManifest();
    m.countdown.format = "HH:MM:SS";
    const r = compute({ manifest: m });
    expect(
      r.parityChecks.find((c) => c.id === "parity_countdown")!.state,
    ).toBe("VERIFIED_FAIL");
  });

  // G1 (2026-12-01): marquee parity compares REAL strip
  // samples — never again a hollow PASS from two blind
  // detectors (report 117: source ran 4 ticker strips, the
  // manifest said none, the clone probe saw none of its own
  // rendered strips, and the check passed on false === false).
  test("marquee parity: equal strip counts + matching content → PASS with counts", () => {
    const m = goodManifest();
    m.marqueeStrips = ["SALE UP TO 50% OFF TODAY", "Free shipping worldwide on all orders"];
    const t = goodTelemetry();
    t.marqueeStrips = ["sale up to 50% off today • sale up to 50% off today", "Free shipping worldwide on all orders"];
    const r = compute({ manifest: m, telemetry: t });
    const mq = r.parityChecks.find((c) => c.id === "parity_marquee")!;
    expect(mq.state).toBe("VERIFIED_PASS");
    expect(mq.evidence).toContain("2 dải");
  });

  test("marquee parity: source strips the clone lacks → FAIL (the report-117 shape, inverted)", () => {
    const m = goodManifest();
    m.marqueeStrips = ["SALE", "Free shipping", "30 day returns", "Secure checkout"];
    const t = goodTelemetry();
    t.marqueePresent = false;
    t.marqueeStrips = [];
    const r = compute({ manifest: m, telemetry: t });
    const mq = r.parityChecks.find((c) => c.id === "parity_marquee")!;
    expect(mq.state).toBe("VERIFIED_FAIL");
    expect(mq.evidence).toContain("4 dải");
  });

  test("marquee parity: same count, different content → FAIL", () => {
    const m = goodManifest();
    m.marqueeStrips = ["Alpha beta gamma delta"];
    const t = goodTelemetry();
    t.marqueeStrips = ["Completely unrelated words here"];
    const r = compute({ manifest: m, telemetry: t });
    expect(
      r.parityChecks.find((c) => c.id === "parity_marquee")!.state,
    ).toBe("VERIFIED_FAIL");
  });

  test("rolebox parity: nav span drift (UGC seam signature) → VERIFIED_FAIL", () => {
    const t = goodTelemetry();
    t.roleBoxes = [
      {
        key: "s1",
        headingHash: "abcd1234",
        viewportWidth: 1440,
        moduleAR: 0.5,
        media: { fillH: 1, fillW: 1, frameAR: 1.5, contentAR: 1.5, naturalAR: 1.5, yOff: 0, frameX: 0, frameW: 1 },
        nav: { prevCx: 0.02, nextCx: 0.64, span: 0.62, cy: 0.4 },
      },
    ];
    const r = compute({ telemetry: t });
    const chk = r.parityChecks.find((c) => c.id === "parity_geometry")!;
    expect(chk.state).toBe("VERIFIED_FAIL");
    expect(chk.evidence).toContain("navControls");
  });

  test("geometry parity: a source section with no clone counterpart → UNVERIFIED, never a silent pass", () => {
    const m = goodManifest();
    m.roleBoxes = [
      ...m.roleBoxes!,
      { key: "extra", headingHash: "ffff0000", viewportWidth: 1440, moduleAR: 0.4 },
    ];
    const r = compute({ manifest: m });
    const chk = r.parityChecks.find((c) => c.id === "parity_geometry")!;
    expect(chk.state).toBe("UNVERIFIED");
    expect(chk.evidence).toContain("VACUOUS_SKIP");
  });

  test("rolebox parity: role missing in clone → VERIFIED_FAIL; legacy records → UNVERIFIED", () => {
    const t = goodTelemetry();
    t.roleBoxes = [
      { key: "s1", headingHash: "abcd1234", viewportWidth: 1440, moduleAR: 0.5 },
    ];
    const r = compute({ telemetry: t });
    expect(r.parityChecks.find((c) => c.id === "parity_geometry")!.state).toBe("VERIFIED_FAIL");
    const m2 = goodManifest();
    delete m2.roleBoxes;
    const t2 = goodTelemetry();
    delete t2.roleBoxes;
    const r2 = compute({ manifest: m2, telemetry: t2 });
    const chk2 = r2.parityChecks.find((c) => c.id === "parity_geometry")!;
    expect(chk2.state).toBe("UNVERIFIED");
    expect(chk2.reason).toBe("vacuous_both_absent");
  });
});

describe("price format signatures", () => {
  test("priceStringMatchesFormat accepts the source's own renderings", () => {
    expect(priceStringMatchesFormat("526.000₫", VND_FMT)).toBe(true);
    expect(priceStringMatchesFormat("1.341.300₫", VND_FMT)).toBe(true);
    expect(priceStringMatchesFormat("$1,265.00", USD_FMT)).toBe(true);
    expect(priceStringMatchesFormat("$29.00", USD_FMT)).toBe(true);
  });

  test("priceStringMatchesFormat rejects wrong renders", () => {
    expect(priceStringMatchesFormat("₫526000", VND_FMT)).toBe(false);
    expect(priceStringMatchesFormat("526,000₫", VND_FMT)).toBe(false);
    expect(priceStringMatchesFormat("526.000$", VND_FMT)).toBe(false);
    expect(priceStringMatchesFormat("$1265.00", USD_FMT)).toBe(false);
    expect(priceStringMatchesFormat("$1,265.0", USD_FMT)).toBe(false);
  });

  test("derivePriceFormat recovers signatures from rendered strings", () => {
    expect(derivePriceFormat("526.000₫")).toEqual(VND_FMT);
    expect(derivePriceFormat("$1,265.00")).toEqual(USD_FMT);
    expect(derivePriceFormat("không có giá")).toBeNull();
  });

  test("timerFormatOf reads unit patterns", () => {
    expect(timerFormatOf("14:52")).toBe("MM:SS");
    expect(timerFormatOf("02:14:52")).toBe("HH:MM:SS");
    expect(timerFormatOf("không phải giờ")).toBeNull();
    expect(timerFormatOf(null)).toBeNull();
  });
});

function formWithMedia(): CloneForm {
  const form = blankForm();
  form.images = [
    { url: "./blobs/dead", alt: "", included: true },
    { url: "./blobs/ok", alt: "", included: true },
  ] as CloneForm["images"];
  form.priceFormat = null;
  return form;
}

describe("Build 64 — verifier de-mutation (all four patch types abolished)", () => {
  test("a failing report mutates NOTHING: the form is byte-identical after the run", () => {
    const t = goodTelemetry();
    t.images.broken = [
      {
        src: "./blobs/dead",
        alt: "",
        selector: "img[0]",
        alternates: ["https://cdn.example.com/hero.jpg"],
      },
    ];
    t.priceSamples = ["₫526000"];
    const form = formWithMedia();
    const before = JSON.stringify(form);
    const report = compute({ telemetry: t });
    expect(JSON.stringify(form)).toBe(before);
    expect(report.patchesApplied).toEqual([]);
    expect(report.patchesRejected).toEqual([]);
  });

  test("the patch machinery is gone from the verifier and the editor (source lock)", () => {
    const verificationSrc = readFileSync("client/src/verification.ts", "utf8");
    const editorSrc = readFileSync("client/src/editor.tsx", "utf8");
    for (const banned of [
      "planVerificationPatches",
      "applyVerificationPatch",
      "PATCH_ALLOWLIST",
      "guardVerificationPatch",
    ]) {
      expect(verificationSrc).not.toContain(banned);
      expect(editorSrc).not.toContain(banned);
    }
  });

  test("forged patches of ALL FOUR abolished types are no-ops — no application path exists", () => {
    // Main's integration condition (Build 64): the removal
    // is proven per type, not in aggregate. There is no
    // applier left to feed a forged patch to; the lock is
    // that none of the four type ids survives as CODE in
    // either file — in verification.ts they may appear only
    // inside the abolition comment, in editor.tsx not at all.
    const verificationLines = readFileSync(
      "client/src/verification.ts",
      "utf8",
    ).split("\n");
    const editorSrc = readFileSync("client/src/editor.tsx", "utf8");
    for (const type of [
      "currency_format",
      "rebind_broken_image",
      "clear_fabricated_fallback",
      "countdown_config",
    ]) {
      expect(editorSrc).not.toContain(type);
      const hits = verificationLines.filter((l) => l.includes(type));
      for (const line of hits) {
        expect(line.trimStart().startsWith("//")).toBe(true);
      }
    }
  });
});

describe("probe injection", () => {
  const html =
    "<!doctype html><html><head><title>x</title></head><body><p>clone</p></body></html>";

  test("injectVerificationProbe adds config, head hook and main probe", () => {
    const out = injectVerificationProbe(html, "verify-abc", "http://127.0.0.1:4173");
    expect(out).toContain("__CSP_VERIFY_CONFIG__");
    expect(out).toContain("verify-abc");
    expect(out).toContain("__cspVerifyCollected");
    expect(out).toContain("/telemetry");
    // The generated script must be syntactically valid JS.
    const scripts = [...out.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
      (m) => m[1]!,
    );
    expect(scripts.length).toBeGreaterThanOrEqual(3);
    for (const s of scripts) {
      expect(() => new Function(s)).not.toThrow();
    }
  });

  test("the serialized probe carries the layout step (đợt 2 vòng 3)", () => {
    const out = injectVerificationProbe(html, "verify-abc", "http://127.0.0.1:4173");
    // eBook + Before/After geometry measured in the verify tab
    // itself; the step uses plain page APIs only, like the rest
    // of the serialized probe (the no-setAttribute pin below
    // covers this step too).
    expect(out).toContain("cspebook");
    expect(out).toContain("data-ba-slider");
    expect(out).toContain("telemetry.layout");
  });

  test("the verify page declares an inline icon first in <head> (favicon-404 class, 2026-11-30)", () => {
    const out = injectVerificationProbe(html, "verify-abc", "http://127.0.0.1:4173");
    // Report 102 failed its "requests" check on exactly one
    // failed request: the bridge's 404 for /favicon.ico. Chrome
    // requests /favicon.ico for any tab whose page declares no
    // icon; the probe counts ANY >=400 resource, so a non-media
    // 404 failed the whole check. The fix is at the source —
    // an explicit inline icon link means the browser never
    // issues the fallback request, on any bridge version (the
    // bridge has served a 200 icon since 2026-11-28, but the
    // running bridge predates it). It must sit first in <head>,
    // before any script, so the browser resolves the icon while
    // parsing the head.
    const iconAt = out.indexOf('<link rel="icon" href="data:,">');
    expect(iconAt).toBeGreaterThan(-1);
    expect(out.indexOf("<script>", iconAt)).toBeGreaterThan(iconAt);
    expect(out.indexOf("<script>")).toBeGreaterThan(iconAt);
  });

  test("a genuinely broken media request still FAILs the requests check", () => {
    const t = goodTelemetry();
    t.failedRequests = [
      "http://127.0.0.1:4173/blobs/dead-image.jpg :: HTTP 404",
    ];
    const r = compute({ telemetry: t });
    const c = r.checks.find((x) => x.id === "requests");
    expect(c?.state).toBe("VERIFIED_FAIL");
    expect(c?.evidence).toContain("dead-image.jpg");
  });

  test("the probe carries the 2026-11-28 measurement fixes", () => {
    const out = injectVerificationProbe(html, "verify-abc", "http://127.0.0.1:4173");
    // Per-section step isolation + error recording.
    expect(out).toContain("stepErrors");
    // Countdown text excludes <style>/<script> bodies (TreeWalker).
    expect(out).toContain("createTreeWalker");
    // Gallery: thumbnails are a valid pagination control, the
    // active control is read from the clone's "on" class, and the
    // sliding track's transform is part of the change signal.
    expect(out).toContain("data-gallery-thumb");
    expect(out).toContain('classList.contains("on")');
    expect(out).toContain("data-gallery-track");
    expect(out).toContain("track.style.transform");
    // Price sampling reads whole price VALUES (anchored pattern
    // over text nodes), never amounts buried in prose — the
    // source's verbatim "Save $22 + FREE eBook" caption must not
    // be sampled as a price render.
    expect(out).toContain("^(?:");
  });

  test("the serialized probe carries no shell-rewritten API calls", () => {
    const out = injectVerificationProbe(html, "verify-abc", "http://127.0.0.1:4173");
    // The Muse Spaces compiler rewrites setAttribute into a call
    // on a shell global (__tunnel) that exists only in the app
    // document — in the bridge-served verify page it throws
    // "__tunnel is not defined" and kills the step that calls it
    // (bit twice on 2026-11-28: first as the hidden cause of the
    // all-absent cascade, then as probe_error on exactly the
    // video + countdown steps). The probe must contain neither
    // the call nor the global, in any form.
    expect(out).not.toContain("setAttribute");
    expect(out).not.toContain("__tunnel");
  });

  test("buildVerificationFiles only rewrites index.html", () => {
    const files = [
      { path: "index.html", data: new TextEncoder().encode(html) },
      { path: "blobs/x", data: new Uint8Array([1, 2, 3]) },
    ];
    const out = buildVerificationFiles(files, "run-1", "http://127.0.0.1:4173");
    expect(out[1]).toBe(files[1]);
    expect(new TextDecoder().decode(out[0]!.data)).toContain("run-1");
  });
});

describe("bridge v2 client", () => {
  function fakeFetch(handler: (url: string) => unknown) {
    return async (url: string) =>
      ({
        ok: true,
        status: 200,
        json: async () => handler(url),
      }) as Response;
  }

  test("checkBridgeCapabilities reads v2 capabilities", async () => {
    const caps = await checkBridgeCapabilities(
      "http://127.0.0.1:4173",
      100,
      fakeFetch(() => ({
        ok: true,
        app: "clone-studio-preview-bridge",
        version: 2,
        capabilities: ["preview", "verify", "telemetry", "manifest"],
      })) as never,
      null,
    );
    // Extended 2026-11-28 (Companion transport): the result now
    // also reports which transport leg answered and, when
    // offline, the specific failure code.
    expect(caps).toEqual({
      online: true,
      version: 2,
      verify: true,
      manifest: true,
      via: "direct",
      unreachableReason: null,
    });
  });

  test("checkBridgeCapabilities: v1 bridge is online but cannot verify", async () => {
    const caps = await checkBridgeCapabilities(
      "http://127.0.0.1:4173",
      100,
      fakeFetch(() => ({
        ok: true,
        app: "clone-studio-preview-bridge",
        version: 1,
      })) as never,
    );
    expect(caps.online).toBe(true);
    expect(caps.verify).toBe(false);
  });

  test("checkBridgeCapabilities: unreachable bridge → offline", async () => {
    const caps = await checkBridgeCapabilities(
      "http://127.0.0.1:4173",
      100,
      (async () => {
        throw new Error("ECONNREFUSED");
      }) as never,
    );
    expect(caps.online).toBe(false);
  });

  test("fetchBridgeTelemetry returns the stored telemetry", async () => {
    const t = goodTelemetry();
    const got = await fetchBridgeTelemetry(
      "run-9",
      "http://127.0.0.1:4173",
      fakeFetch(() => ({ ok: true, runId: "run-9", telemetry: t })) as never,
    );
    expect(got?.images.total).toBe(12);
  });

  test("fetchBridgeManifest returns null on 404", async () => {
    const got = await fetchBridgeManifest(
      "https://example.com/products/x",
      "http://127.0.0.1:4173",
      (async () =>
        ({ ok: false, status: 404, json: async () => ({}) }) as Response) as never,
    );
    expect(got).toBeNull();
  });

  test("pushVerificationToBridge posts runId + files to /verify", async () => {
    let seenUrl = "";
    let seenBody = "";
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      seenUrl = url;
      seenBody = String(init?.body ?? "");
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, url: "http://127.0.0.1:4173/verify/?run=r1" }),
      } as Response;
    }) as never;
    const res = await pushVerificationToBridge(
      [{ path: "index.html", data: new TextEncoder().encode("<html/>") }],
      "r1",
      "http://127.0.0.1:4173",
      fetchImpl,
    );
    expect(res.ok).toBe(true);
    expect(seenUrl).toBe("http://127.0.0.1:4173/verify");
    expect(seenBody).toContain('"runId":"r1"');
  });
});
