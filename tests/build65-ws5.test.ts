// Build 65 (WS5) — verifier population contract (Gemini
// ruling Q7): data-source-section-id on every modeled
// construct root; every population-shaped check reports
// {expected, measured, passed}; measured < expected is a
// FAIL, never a PASS/UNVERIFIED/dropped row; and
// EXEMPT_DYNAMIC_SLOT is narrowed to recognised app
// signatures WITH a clone placeholder AND zero failed
// content predicates. Counterfactuals: strip the id from
// 2/10 sections -> the identity check FAILs 8/10; tag a
// 5-failure section as an app slot -> the exemption itself
// fails; remove the clone counterpart -> no exemption.

import { describe, expect, test } from "bun:test";
import {
  evaluateRoleBoxGeometry,
  type RoleBoxSection,
} from "../client/src/rolebox";
import {
  computeVerificationReport,
  type CloneProbeTelemetry,
  type SourceBehaviorManifest,
  type VerificationExpectation,
} from "../client/src/verification";

const box = (
  key: string,
  ar: number,
  extra: Partial<RoleBoxSection> = {},
): RoleBoxSection => ({
  key,
  headingHash: key,
  viewportWidth: 1456,
  moduleAR: ar,
  ...extra,
});

describe("Build 65 WS5 — EXEMPT_DYNAMIC_SLOT narrowing", () => {
  test("genuine app slot: signature + placeholder + <=2 widget fails -> EXEMPT", () => {
    const src = [
      box("aaaa1111", 0.34),
      box("slot3333", 0.9, { appSlot: true }),
    ];
    const clone = [box("aaaa1111", 0.34), box("slot3333", 0.2)];
    const ev = evaluateRoleBoxGeometry(src, clone, []);
    const byKey = new Map(ev.records.map((r) => [r.key, r.verdict]));
    expect(byKey.get("slot3333")).toBe("EXEMPT");
    expect(ev.accounting.exempt).toBe(1);
  });

  test("app slot with NO clone counterpart -> no exemption (never a silent pass)", () => {
    const src = [
      box("aaaa1111", 0.34),
      box("slot3333", 0.9, { appSlot: true }),
    ];
    const clone = [box("aaaa1111", 0.34)];
    const ev = evaluateRoleBoxGeometry(src, clone, []);
    const byKey = new Map(ev.records.map((r) => [r.key, r.verdict]));
    expect(byKey.get("slot3333")).not.toBe("EXEMPT");
    expect(byKey.get("slot3333")).not.toBe("PASS");
    expect(ev.accounting.exempt).toBe(0);
    expect(ev.state).not.toBe("VERIFIED_PASS");
  });

  test("5-failure section tagged appSlot -> the exemption itself fails", () => {
    // One section failing module box, media frame, columns,
    // nav, items and heading at once: six failed predicates.
    const src = [
      box("slot9999", 0.9, {
        appSlot: true,
        media: {
          fillW: 0.9,
          frameAR: 1.8,
          contentAR: 1.8,
          naturalAR: 1.8,
          yOff: 0,
          frameX: 0,
          frameW: 0.9,
        },
        columns: {
          boxes: [
            { x: 0, y: 0, w: 0.5, h: 0.5 },
            { x: 0.5, y: 0, w: 0.5, h: 0.5 },
          ],
          mediaTextHRatio: 1,
        },
        nav: { prevCx: 0.05, nextCx: 0.95, span: 0.9, cy: 0.5 },
        items: { count: 4, axis: "x", w: 0.2, h: 0.3 },
        heading: { x: 0.1, y: 0.05, w: 0.6 },
      }),
    ];
    const clone = [
      box("slot9999", 0.3, {
        media: {
          fillW: 0.3,
          frameAR: 0.8,
          contentAR: 0.8,
          naturalAR: 0.8,
          yOff: 0.4,
          frameX: 0.3,
          frameW: 0.3,
        },
        columns: {
          boxes: [{ x: 0, y: 0, w: 1, h: 0.2 }],
          mediaTextHRatio: 0.2,
        },
        nav: { prevCx: 0.4, nextCx: 0.6, span: 0.2, cy: 0.1 },
        items: { count: 1, axis: "y", w: 0.9, h: 0.05 },
        heading: { x: 0.7, y: 0.6, w: 0.2 },
      }),
    ];
    const ev = evaluateRoleBoxGeometry(src, clone, []);
    const rec = ev.records.find((r) => r.key === "slot9999");
    expect(rec?.verdict).toBe("FAIL");
    expect(ev.accounting.exempt).toBe(0);
    expect(ev.state).toBe("VERIFIED_FAIL");
  });

  test("10 sections, clone missing 2 -> geometry population 8/10, state FAIL", () => {
    const src = Array.from({ length: 10 }, (_, i) =>
      box(`sec${i}xxxx`, 0.4),
    );
    const clone = src.slice(0, 8).map((b) => box(b.key, 0.4));
    const ev = evaluateRoleBoxGeometry(src, clone, []);
    expect(ev.accounting.totalSourceSections).toBe(10);
    expect(ev.accounting.passed).toBeLessThanOrEqual(8);
    // The population may never round up: 8 measured of 10
    // expected is not a PASS in any form.
    expect(ev.state).not.toBe("VERIFIED_PASS");
    expect(ev.accounting.passed + ev.accounting.failed).toBeLessThanOrEqual(8);
  });
});

describe("Build 65 WS5 — population contract in the report", () => {
  const telemetry = (roots: { total: number; withSourceId: number }) =>
    ({
      url: "https://example.com/products/x",
      capturedAt: new Date().toISOString(),
      phase2: "done",
      mobile: null,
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
      interactionSweep: { total: 0, dead: 0, controls: [] },
      rawTokenLeaks: 0,
      markupLeaks: 0,
      sectionPaint: [],
      bundleCoherence: { present: false, coherent: true, detail: "" },
      consoleErrors: [],
      failedRequests: [],
      priceSamples: [],
      marqueePresent: false,
      roleBoxes: [],
      sectionRoots: roots,
    }) as unknown as CloneProbeTelemetry;
  const exp = {
    url: "https://example.com/products/x",
  } as unknown as VerificationExpectation;
  const manifest = null as SourceBehaviorManifest | null;
  const call = (t: CloneProbeTelemetry) =>
    computeVerificationReport({
      runId: "ws5-test",
      analysisId: 1,
      sourceUrl: "https://example.com/products/x",
      bridgeOnline: true,
      telemetry: t,
      manifest,
      expected: exp,
    });

  test("strip id from 2/10 sections -> population_section_identity FAIL 8/10", () => {
    const r = call(telemetry({ total: 10, withSourceId: 8 }));
    const c = r.checks.find((x) => x.id === "population_section_identity");
    expect(c?.state).toBe("VERIFIED_FAIL");
    expect(c?.population).toEqual({ expected: 10, measured: 8, passed: 8 });
  });

  test("all roots identified -> PASS with full population", () => {
    const r = call(telemetry({ total: 10, withSourceId: 10 }));
    const c = r.checks.find((x) => x.id === "population_section_identity");
    expect(c?.state).toBe("VERIFIED_PASS");
    expect(c?.population).toEqual({ expected: 10, measured: 10, passed: 10 });
  });
});
