// Wave 0 (2026-12-01) — evidence-tagged IR + anti-vacuity.
//
// The defect class this closes: IR values travelled without
// provenance, so fallbacks masqueraded as measurements (the 50%
// split that "looked measured", the empty gallery that read as
// "none", the 0 === 0 parity PASS of report 117). Now every core
// value carries { provenance, source }; a fallback is stamped
// `unknown`; parity never PASSes on two absences (VACUOUS_SKIP =
// UNVERIFIED/vacuous_both_absent, outside the pass count); and
// the comparison gate HARD FAILs when the source inventory
// proves a capability the draft's own envelope calls unknown.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDeterministicDraft,
  buildSourceInventory,
  compareDraftWithSource,
  formDraftSchema,
} from "../server/src/actions";
import { parseEvidence } from "../client/src/clone-shared";
import {
  computeVerificationReport,
  type CloneProbeTelemetry,
  type SourceBehaviorManifest,
} from "../client/src/verification";
import type { CloneForm } from "../client/src/clone-shared";

const stepprs = readFileSync("tests/fixtures/stepprs-massage.html", "utf8");
const stepprsJson = readFileSync("tests/fixtures/stepprs-massage.json", "utf8");
const cloudsole = readFileSync("tests/fixtures/cloudsole-insoles.html", "utf8");
const feety = readFileSync(
  "tests/fixtures/feetyfirst-cloud-insoles.html",
  "utf8",
);

describe("Wave 0 — evidence envelope", () => {
  test("Stepprs deterministic: measured values carry their provenance", () => {
    const r = buildDeterministicDraft(
      stepprs,
      "https://stepprs.com/products/massage",
      { productJsonRaw: stepprsJson },
    );
    const ev = parseEvidence(r.draft as unknown as CloneForm);
    expect(ev?.splitMedia).toMatchObject({
      pct: 35,
      provenance: "inferred",
      source: "css-declaration",
    });
    expect(ev?.marquee).toMatchObject({ count: 5, provenance: "observed" });
    expect(ev?.colorGallery).toMatchObject({
      sets: 6,
      provenance: "observed",
    });
    expect(ev?.countdown?.provenance).toBe("inferred");
  });

  test("CloudSole deterministic: the 50% fallback is stamped UNKNOWN, never measured", () => {
    const r = buildDeterministicDraft(
      cloudsole,
      "https://shopcloudsole.com/products/cloudsole-insoles",
      {},
    );
    const ev = parseEvidence(r.draft as unknown as CloneForm);
    expect(ev?.splitMedia).toMatchObject({
      pct: 50,
      provenance: "unknown",
      source: "renderer-default",
    });
    expect(ev?.marquee).toMatchObject({ provenance: "observed_absent" });
    // No product JSON on this path: gallery sets were never
    // measurable — unknown, NOT observed_absent.
    expect(ev?.colorGallery).toMatchObject({ provenance: "unknown" });
  });

  test("the envelope survives the schema round-trip", () => {
    const r = buildDeterministicDraft(
      stepprs,
      "https://stepprs.com/products/massage",
      { productJsonRaw: stepprsJson },
    );
    const parsed = formDraftSchema.parse(
      JSON.parse(JSON.stringify(r.draft)),
    );
    expect(parsed.evidenceJson).toContain('"provenance":"inferred"');
  });
});

describe("Wave 0 — gate hard-fails on unknown evidence for a proven capability", () => {
  test("sentinel-positive source + countdown evidence unknown → critical evidence_unknown", () => {
    const inv = buildSourceInventory(feety, "https://feetyfirst.com/products/cloud-insoles", "", []);
    expect(inv.countdownSentinelPositive).toBe(true);
    const r = buildDeterministicDraft(
      feety,
      "https://feetyfirst.com/products/cloud-insoles",
      {},
    );
    const draft = { ...r.draft };
    const ev = JSON.parse(draft.evidenceJson) as Record<string, unknown>;
    ev.countdown = {
      present: false,
      provenance: "unknown",
      source: "unscanned",
    };
    draft.evidenceJson = JSON.stringify(ev);
    const gate = compareDraftWithSource(draft, inv, []);
    const hit = gate.items.find((i) => i.code === "evidence_unknown");
    expect(hit?.level).toBe("critical");
  });

  test("the same draft with measured evidence does NOT trip the rule", () => {
    const inv = buildSourceInventory(feety, "https://feetyfirst.com/products/cloud-insoles", "", []);
    const r = buildDeterministicDraft(
      feety,
      "https://feetyfirst.com/products/cloud-insoles",
      {},
    );
    const gate = compareDraftWithSource(r.draft, inv, []);
    expect(gate.items.some((i) => i.code === "evidence_unknown")).toBe(
      false,
    );
  });
});

describe("Wave 0 — parity anti-vacuity", () => {
  const absentTelemetry: CloneProbeTelemetry = {
    url: "http://127.0.0.1:4173/verify/?run=x",
    capturedAt: new Date().toISOString(),
    images: { total: 0, broken: [] },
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
    marqueePresent: false,
    marqueeStrips: [],
  };
  const absentManifest: SourceBehaviorManifest = {
    url: "https://example.com/products/x",
    capturedAt: new Date().toISOString(),
    source: "chrome-companion",
    videos: [],
    countdown: { present: false, textAt0: null, textAt1200: null, format: null },
    gallery: { present: false, slideCount: 0, clickChangesMedia: false },
    accordions: { itemCount: 0, initiallyOpenCount: 0 },
    priceSamples: [],
    currencySymbol: "",
    priceFormat: null,
    marqueePresent: false,
    marqueeStrips: [],
  };

  test("0 === 0 is VACUOUS_SKIP (UNVERIFIED), never a parity PASS", () => {
    const report = computeVerificationReport({
      runId: "wave0-vacuity",
      analysisId: null,
      sourceUrl: "https://example.com/products/x",
      bridgeOnline: true,
      telemetry: absentTelemetry,
      manifest: absentManifest,
      expected: {
        currency: "USD",
        priceFormat: null,
        hasCountdown: false,
        countdownSlotOnly: false,
        hydrationRequired: false,
      } as never,
    });
    for (const id of [
      "parity_videos",
      "parity_countdown",
      "parity_gallery",
      "parity_accordion",
      "parity_marquee",
    ]) {
      const c = report.parityChecks.find((x) => x.id === id)!;
      expect(c, id).toBeDefined();
      expect(c.state, id).toBe("UNVERIFIED");
      expect(c.reason, id).toBe("vacuous_both_absent");
    }
    expect(
      report.parityChecks.every((c) => c.state !== "VERIFIED_PASS"),
    ).toBe(true);
  });
});
