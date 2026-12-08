// Architectural Reset — Handoff 1B (UI Shell & Build Stamp).
//
// Counterfactuals from the handoff:
// (a) a manifest with schemaVersion "1.8" / missing roleBoxes
//     yields BLOCKED_STALE_MANIFEST, never a PASS posture;
// (b) a BUILD_ID/SHA mismatch between the verifying tab and
//     the verified package yields BLOCKED_BUILD_MISMATCH;
// (c) the shell bundle contains no in-shell clone-media render
//     path (grep-level: zero <img> JSX in the shell's .tsx
//     files; media renders only on the bridge canvas/export).
// Plus: CloneForm round-trips the 1A server fields
// (schemaTruncations, sourceMassJson) through applyDraft, the
// Draft Overview + conservation surface exist in the editor,
// the bridge carries Cache-Control: no-store, and the
// standalone preview carries the csp-build-id stamp the probe
// reads back.
import { describe, expect, test } from "bun:test";
import {
  applyDraft,
  blankForm,
  type Draft,
} from "../client/src/clone-shared";
import { buildDeterministicDraft } from "../server/src/actions";
import {
  computeVerificationReport,
  evaluateVersionLocks,
  CURRENT_MANIFEST_SCHEMA_VERSION,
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
};

function telemetry(
  overrides: Partial<CloneProbeTelemetry> = {},
): CloneProbeTelemetry {
  return {
    url: "http://127.0.0.1:4173/verify/?run=x",
    capturedAt: new Date().toISOString(),
    images: { total: 3, broken: [] },
    videos: [],
    countdown: {
      present: false,
      slotOnly: false,
      textAt0: null,
      textAt1200: null,
      ticking: false,
    },
    gallery: {
      present: false,
      slideCount: 0,
      activeBefore: -1,
      activeAfter: -1,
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
    marqueePresent: false,
    roleBoxes: [],
    spanY: 4200,
    packageBuildId: "33 · abc1234",
    ...overrides,
  };
}

function manifest(
  overrides: Partial<SourceBehaviorManifest> = {},
): SourceBehaviorManifest {
  return {
    url: "https://example.com/products/x",
    capturedAt: new Date().toISOString(),
    source: "chrome-companion",
    schemaVersion: "2.0",
    // Handoff 3A supersession: a "fresh" manifest now also
    // carries the Companion capture stamps — without them the
    // freshness gate blocks as BLOCKED_STALE_COMPANION_CAPTURE
    // before the build-mismatch check these tests exercise.
    companionVersion: "2.0.4", // current capture (1.15.0 in 4B; Build 43 Frozen Companion 2.0 raises the floor; 2.0.1 in Build 44/45; 2.0.2 in Build 46)
    probeContractVersion: "2.0",
    videos: [],
    countdown: { present: false, textAt0: null, textAt1200: null, format: null },
    gallery: { present: false, slideCount: 0, clickChangesMedia: false },
    accordions: { itemCount: 0, initiallyOpenCount: 0 },
    priceSamples: [],
    currencySymbol: "$",
    priceFormat: null,
    marqueePresent: false,
    roleBoxes: [
      {
        key: "s1",
        headingHash: "abcd1234",
        viewportWidth: 1440,
        moduleAR: 0.5,
        media: null,
        nav: null,
      } as never,
    ],
    ...overrides,
  };
}

describe("version locks — evaluateVersionLocks", () => {
  test("(a) schemaVersion 1.8 blocks as BLOCKED_STALE_MANIFEST", () => {
    const b = evaluateVersionLocks({
      manifest: manifest({ schemaVersion: "1.8" }),
    });
    expect(b?.state).toBe("BLOCKED_STALE_MANIFEST");
  });

  test("(a) a manifest with NO schemaVersion blocks (pre-Reset capture)", () => {
    const m = manifest();
    delete m.schemaVersion;
    expect(evaluateVersionLocks({ manifest: m })?.state).toBe(
      "BLOCKED_STALE_MANIFEST",
    );
  });

  test("(a) schemaVersion 2.0 but roleBoxes missing blocks", () => {
    const b = evaluateVersionLocks({
      manifest: manifest({ roleBoxes: undefined }),
    });
    expect(b?.state).toBe("BLOCKED_STALE_MANIFEST");
  });

  test("(b) tab BUILD_ID != package BUILD_ID blocks as BLOCKED_BUILD_MISMATCH", () => {
    const b = evaluateVersionLocks({
      manifest: manifest(),
      appBuildId: "33 · abc1234",
      packageBuildId: "32 · b1243fe",
    });
    expect(b?.state).toBe("BLOCKED_BUILD_MISMATCH");
  });

  test("fresh manifest + matching stamps + no manifest all pass the lock", () => {
    expect(
      evaluateVersionLocks({
        manifest: manifest(),
        appBuildId: "33 · abc1234",
        packageBuildId: "33 · abc1234",
      }),
    ).toBeNull();
    expect(evaluateVersionLocks({ manifest: null })).toBeNull();
    expect(CURRENT_MANIFEST_SCHEMA_VERSION).toBe("2.0");
  });
});

describe("version locks — report integration", () => {
  test("(a) a report built on a stale manifest carries the block, whatever the checks say", () => {
    const report = computeVerificationReport({
      runId: "r1",
      analysisId: 7,
      sourceUrl: "https://example.com/products/x",
      bridgeOnline: true,
      telemetry: telemetry(),
      manifest: manifest({ schemaVersion: "1.8" }),
      appBuildId: "33 · abc1234",
      expected: EXPECTED,
    });
    expect(report.blocked?.state).toBe("BLOCKED_STALE_MANIFEST");
  });

  test("(b) a report whose package stamp differs carries BLOCKED_BUILD_MISMATCH + the clone span", () => {
    const report = computeVerificationReport({
      runId: "r2",
      analysisId: 7,
      sourceUrl: "https://example.com/products/x",
      bridgeOnline: true,
      telemetry: telemetry({ packageBuildId: "32 · b1243fe", spanY: 2600 }),
      manifest: manifest(),
      appBuildId: "33 · abc1234",
      expected: EXPECTED,
    });
    expect(report.blocked?.state).toBe("BLOCKED_BUILD_MISMATCH");
    expect(report.clonedSpanY).toBe(2600);
  });

  test("fresh everything → blocked is null", () => {
    const report = computeVerificationReport({
      runId: "r3",
      analysisId: 7,
      sourceUrl: "https://example.com/products/x",
      bridgeOnline: true,
      telemetry: telemetry(),
      manifest: manifest(),
      appBuildId: "33 · abc1234",
      expected: EXPECTED,
    });
    expect(report.blocked).toBeNull();
    expect(report.clonedSpanY).toBe(4200);
  });
});

describe("CloneForm carries the 1A fields", () => {
  test("blankForm defaults + applyDraft preserves schemaTruncations/sourceMassJson", async () => {
    const blank = blankForm();
    expect(blank.schemaTruncations).toEqual([]);
    expect(blank.sourceMassJson).toBe("");
    const mass = JSON.stringify({
      source: { regionIds: ["#a"], wordMass: 100, mediaMass: 5, spanY: 900 },
      capped: true,
      missingRegions: ["#a"],
    });
    // A real deterministic draft (the shape the API returns),
    // carrying the two 1A fields the way analyzeUrl persists
    // them.
    const html = await Bun.file(
      "tests/fixtures/stepprs-massage.html",
    ).text();
    const url = "https://stepprs.com/products/massage";
    const { draft } = buildDeterministicDraft(html, url, {});
    draft.sourceMassJson = mass;
    draft.schemaTruncations = ["ghi chú kiểm toán"];
    const form = applyDraft(
      blankForm(),
      draft as unknown as Draft,
      url,
    );
    expect(form.sourceMassJson).toBe(mass);
    expect(form.schemaTruncations).toEqual(["ghi chú kiểm toán"]);
  });
});

describe("Architecture D shell contract (grep-level)", () => {
  test("(c) no <img> JSX anywhere in the shell .tsx files — clone media renders only on the bridge canvas / export", async () => {
    const files = [
      "client/src/App.tsx",
      "client/src/editor.tsx",
      "client/src/image-picker.tsx",
      "client/src/icon-glyph.tsx",
    ];
    for (const f of files) {
      const src = await Bun.file(f).text();
      if (f === "client/src/App.tsx") {
        // UI Round P4 (2026-12-07, user decision 3B) scoped
        // exception: the dashboard card carries ONE preview
        // thumbnail <img> (the analysis's own previewImage,
        // alt="" + onError fallback to a letter tile) — it is a
        // saved-project thumbnail, not clone media rendering;
        // the clone itself still renders only on the bridge
        // canvas / export.
        const imgs = src.match(/<img\b[\s\S]{0,300}?>/g) ?? [];
        const dashboard = imgs.filter((t) => t.includes("onError"));
        expect(dashboard.length).toBe(1);
        expect(dashboard[0]).toContain('alt=""');
        // Build 63 (WS-G — Gemini ruling 2026-12-08) scoped
        // exception: the step-2 CONFIRMATION screen renders
        // the fetched product's own HTTPS thumbnails as
        // plain <img data-confirm-media> so the owner can
        // verify the right product was fetched. Architecture
        // D bans storefront rendering in the shell, not
        // confirmation-UI thumbnails; every non-dashboard
        // <img> in App.tsx must carry the confirm marker.
        const confirm = imgs.filter((t) => !t.includes("onError"));
        expect(confirm.length).toBeGreaterThan(0);
        for (const t of confirm) expect(t).toContain("data-confirm-media");
      } else {
        expect(src.match(/<img[\s\n]/g) ?? []).toEqual([]);
      }
      expect(src).toContain("data-shell-media-placeholder");
    }
  });

  test("the editor center column is the bridge-canvas iframe; Draft Overview is its overlay panel (UI Round P0/2B)", async () => {
    const src = await Bun.file("client/src/editor.tsx").text();
    // UI Round P0 (2026-12-07, decision 2B) supersedes the
    // control-plane center: the center IS the canvas (framed
    // bridge page); the Draft Overview survives as an overlay
    // panel behind the "Tổng quan" toggle, and the single open
    // action is "Mở tab canvas" (the 127.0.0.1 button retired).
    expect(src).toContain("Canvas — trang cầu nối");
    expect(src).toContain("data-draft-overview");
    expect(src).toContain("Tổng quan bản nháp");
    expect(src).toContain("Bảo toàn khối");
    expect(src).not.toContain("Mở Live Preview (127.0.0.1:4173)");
    expect(src).toContain("BLOCKED_STALE_MANIFEST");
    expect(src).toContain("BLOCKED_BUILD_MISMATCH");
  });

  test("bridge: Cache-Control no-store + release 2.8 in every operative place", async () => {
    // Release history: 2.3 (Reset 1B) → 2.4 (Build 43
    // amendment Q2: Stage-3 harness + /draft routes) → 2.5
    // (Build 46: /manifest cap to the vault contract's 64MB).
    const ps1 = await Bun.file(
      "tools/local-preview-bridge/bridge.ps1",
    ).text();
    expect(ps1).toContain("Cache-Control");
    expect(ps1).toContain("no-store");
    expect(ps1).toContain('"release":"2.8"');
    expect(ps1).toContain("v2.8 dang chay");
    const bat = await Bun.file(
      "tools/local-preview-bridge/Mo-Cau-Noi-Local-Preview.bat",
    ).text();
    expect(bat).toContain("v2.8");
    expect(ps1).toContain("/__stage3-harness/");
    expect(ps1).toContain("/draft/");
  });

  test("the standalone preview stamps the build the probe reads back", async () => {
    const src = await Bun.file("client/src/export.ts").text();
    expect(src).toContain('name="csp-build-id"');
    expect(src).toContain('from "./build-info"');
    const probe = await Bun.file(
      "client/src/verification-probe.ts",
    ).text();
    expect(probe).toContain("csp-build-id");
    expect(probe).toContain("telemetry.spanY");
    expect(probe).toContain("telemetry.packageBuildId");
  });
});
