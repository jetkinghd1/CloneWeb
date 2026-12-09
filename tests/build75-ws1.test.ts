// Build 75 · WS1 — measurement plane (Gemini ruling,
// Cluster A + J.4). Counterfactual fixtures: a 1456px
// capture in a 1920px host with an alias section id and
// a Phase-2 stall. Mechanisms under test:
//  1. the geometry adapter exposes the section id as an
//     element `id` property, so source role boxes carry
//     canonical sourceSectionIds (never heading hashes);
//  2. layout-frame pairing canonicalises the
//     "shopify-section-" prefix on both sides and falls
//     back to DOM-order pairing for unalignable ids;
//  3. the Phase-2 completion barrier: a report whose
//     phase2Status is INCOMPLETE fails phase2_completion,
//     COMPLETED passes it;
//  4. the emulator host locks the frame (flex:none, a
//     40-try fit loop) instead of shrinking it.
import { describe, expect, test } from "bun:test";
import { deriveRoleBoxesFromGeometry } from "../client/src/geometry-adapter";
import {
  computeVerificationReport,
  type CloneProbeTelemetry,
  type SourceManifest,
} from "../client/src/verification";
import {
  buildVerificationFiles,
  emulatorHostPage,
} from "../client/src/verification-probe";

const entry = (partial: Record<string, unknown>) => ({
  nid: 0,
  parentNid: 0,
  tag: "DIV",
  cls: "",
  text: "",
  rect: [0, 0, 0, 0],
  ...partial,
}) as never;

describe("Build 75 WS1 — canonical source identity from geometry", () => {
  test("role boxes carry the section id, not a heading hash", () => {
    const map = [
      entry({
        nid: 1,
        parentNid: 0,
        tag: "SECTION",
        sec: "shopify-section-template--111__alpha",
        secSelf: true,
        cls: "shopify-section section",
        rect: [0, 0, 1456, 400],
      }),
      entry({
        nid: 2,
        parentNid: 1,
        tag: "P",
        sec: "shopify-section-template--111__alpha",
        text: "Alpha body copy with enough words to paint",
        rect: [145, 40, 1166, 60],
      }),
      entry({
        nid: 3,
        parentNid: 0,
        tag: "SECTION",
        sec: "shopify-section-template--111__beta",
        secSelf: true,
        cls: "shopify-section section",
        rect: [0, 420, 1456, 300],
      }),
      entry({
        nid: 4,
        parentNid: 3,
        tag: "P",
        sec: "shopify-section-template--111__beta",
        text: "Beta body copy",
        rect: [200, 460, 900, 50],
      }),
    ];
    const boxes = deriveRoleBoxesFromGeometry(map as never[], 1456);
    expect(boxes.length).toBeGreaterThanOrEqual(2);
    for (const b of boxes) {
      expect(b.sourceSectionId ?? "").toContain("template--111__");
      expect(b.key).not.toMatch(/^[0-9a-f]{8}$/);
    }
  });
});

const manifestWithSpan = (key: string, sourceSectionId?: string) =>
  ({
    url: "https://example.com/products/x",
    videos: [],
    countdown: { present: false, slotOnly: false, observedTick: false },
    gallery: { present: false, slideCount: 0 },
    accordions: [],
    marqueePresent: false,
    priceSamples: [],
    roleBoxes: [
      {
        key,
        ...(sourceSectionId ? { sourceSectionId } : {}),
        viewportWidth: 1456,
        headingHash: "h",
        moduleAR: 0.3,
        paintSpan: {
          boxTop: 0,
          boxBottom: 400,
          leafTop: 10,
          leafBottom: 390,
          leafLeft: 145,
          leafRight: 1311,
        },
      },
    ],
  }) as unknown as SourceManifest;

const telemetryWithSpan = (key: string, extra: object = {}) =>
  ({
    url: "https://example.com/products/x",
    capturedAt: "2026-12-09T00:00:00Z",
    title: "X",
    headings: [],
    images: { total: 1, broken: [] },
    videos: [],
    countdown: { present: false, slotOnly: false, ticking: false },
    gallery: {
      present: false,
      slideCount: 0,
      activeBefore: 0,
      activeAfter: 0,
      mediaBefore: "",
      mediaAfter: "",
      clickChangesMedia: false,
    },
    accordion: { present: false, panelCount: 0, openAfter: false, clickChangesState: false },
    consoleErrors: [],
    failedRequests: [],
    priceSamples: [],
    sectionSpans: [{ key, rho: 0.801, mu: 0.5, voidPx: 12 }],
    ...extra,
  }) as unknown as CloneProbeTelemetry;

const report = (telemetry: CloneProbeTelemetry, manifest: SourceManifest) =>
  computeVerificationReport({
    runId: "b75-ws1",
    analysisId: null,
    sourceUrl: "https://example.com/products/x",
    bridgeOnline: true,
    telemetry,
    manifest,
    expected: {
      currency: "USD",
      priceFormat: {
        currency: "USD",
        decimals: 2,
        thousandsSep: ",",
        decimalSep: ".",
        symbolPosition: "prefix",
        symbolSpacing: false,
      },
      hasCountdown: false,
      countdownSlotOnly: false,
      hydrationRequired: false,
      bundleShowTotal: false,
      restState: null,
    } as never,
  });

describe("Build 75 WS1 — canonical layout-frame pairing", () => {
  test("prefix-ful source id pairs with the prefix-free clone stamp", () => {
    const r = report(
      telemetryWithSpan("template--111__alpha"),
      manifestWithSpan("k1", "shopify-section-template--111__alpha"),
    );
    const check = r.checks.find((c) => c.id === "layout_frame_fidelity");
    expect(check?.state).toBe("VERIFIED_PASS");
    expect(check?.population?.measured).toBe(1);
  });

  test("unalignable ids fall back to DOM-order pairing", () => {
    const r = report(
      telemetryWithSpan("clone-side-name"),
      manifestWithSpan("783757c3"),
    );
    const check = r.checks.find((c) => c.id === "layout_frame_fidelity");
    expect(check?.state).toBe("VERIFIED_PASS");
    expect(check?.population?.measured).toBe(1);
    expect(check?.evidence ?? "").toContain("thứ tự DOM");
  });
});

describe("Build 75 WS1 — Phase-2 completion barrier", () => {
  test("INCOMPLETE phase fails phase2_completion", () => {
    const r = report(
      telemetryWithSpan("template--111__alpha", {
        phase2: "done",
        phase2Status: "INCOMPLETE:deadline_60s",
        mobile: null,
      }),
      manifestWithSpan("k1", "shopify-section-template--111__alpha"),
    );
    const check = r.checks.find((c) => c.id === "phase2_completion");
    expect(check?.state).toBe("VERIFIED_FAIL");
  });

  test("COMPLETED phase passes phase2_completion", () => {
    const r = report(
      telemetryWithSpan("template--111__alpha", {
        phase2: "done",
        phase2Status: "COMPLETED",
        mobile: null,
      }),
      manifestWithSpan("k1", "shopify-section-template--111__alpha"),
    );
    const check = r.checks.find((c) => c.id === "phase2_completion");
    expect(check?.state).toBe("VERIFIED_PASS");
  });
});

describe("Build 75 WS1 — viewport lock", () => {
  test("the host page cannot shrink the frame and retries the fit", () => {
    const host = emulatorHostPage(1456, 911);
    expect(host).toContain("flex:none");
    expect(host).toContain("tries<40");
    expect(host).toContain("overflow-x:auto");
  });

  test("verification files route through the emulator host", () => {
    const files = buildVerificationFiles(
      [{ path: "index.html", data: new TextEncoder().encode("<html></html>") }],
      "run-b75",
      "http://127.0.0.1:4173",
      { innerWidth: 1456, innerHeight: 911 },
    );
    const host = files.find((f) => f.path === "index.html");
    expect(host).toBeDefined();
    expect(new TextDecoder().decode(host!.data)).toContain("csp-verify-frame");
    expect(files.some((f) => f.path === "pkg/index.html")).toBe(true);
  });
});
