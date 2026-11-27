// Visual Proof Pack (2026-11-28): main chat must be able to pull
// visual proof of a saved draft (PNG viewport slices + telemetry
// JSON) without any browser route to the app. Mechanism chosen:
// the action runtime has no headless browser, so the server action
// `getVisualProofPack` returns the authenticated render pack and
// scripts/visual-proof.mjs (Playwright on the caller's machine)
// renders it into slices + telemetry. These tests lock the action
// wiring, the slice planner, and the script's telemetry contract.

import { describe, expect, test } from "bun:test";
// @ts-expect-error plain .mjs companion script, no type declarations
import { planSlices } from "../scripts/visual-proof.mjs";

const actionsSrc = await Bun.file("server/src/actions.ts").text();
const scriptSrc = await Bun.file("scripts/visual-proof.mjs").text();

describe("P1 — slice planner", () => {
  test("short page → a single slice at the top", () => {
    expect(planSlices(500, 800)).toEqual([0]);
    expect(planSlices(800, 800)).toEqual([0]);
  });

  test("slices step by viewport − overlap and the last one is clamped to the page end", () => {
    const starts = planSlices(2000, 800, 100);
    expect(starts[0]).toBe(0);
    expect(starts[1]).toBe(700);
    expect(starts[starts.length - 1]).toBe(1200); // 2000 − 800
    // Consecutive slices overlap by exactly the overlap amount.
    for (let i = 1; i < starts.length - 1; i++) {
      expect(starts[i]! - starts[i - 1]!).toBe(700);
    }
  });

  test("mobile viewport planning covers the whole page with no gaps", () => {
    const starts = planSlices(5000, 844, 100);
    for (let i = 1; i < starts.length; i++) {
      expect(starts[i]! - starts[i - 1]!).toBeLessThanOrEqual(744);
    }
    expect(starts[starts.length - 1]).toBe(5000 - 844);
  });
});

describe("P2 — server action wiring", () => {
  test("getVisualProofPack exists, reads one analysis by id and returns draft + gateReport", () => {
    const at = actionsSrc.indexOf("getVisualProofPack: defineAction");
    expect(at).toBeGreaterThan(-1);
    const slice = actionsSrc.slice(at, at + 3500);
    expect(slice).toContain("eq(schema.analyses.id, args.id)");
    expect(slice).toContain("draft: formDraftSchema");
    expect(slice).toContain("gateReport: draft.analysisDiff ?? null");
    // Pure read: the proof pack never re-fetches the source page.
    expect(slice).not.toContain("fetchText");
    expect(slice).not.toContain("transportFetch");
  });
});

describe("P3 — renderer script contract", () => {
  test("captures desktop 1280×800 and mobile 390×844 slices", () => {
    expect(scriptSrc).toContain("{ width: 1280, height: 800 }");
    expect(scriptSrc).toContain("{ width: 390, height: 844 }");
  });

  test("telemetry carries every required field", () => {
    for (const key of [
      "brokenImages",
      "videoChecks",
      "countdownTick",
      "computedTypography",
      "consoleErrors",
      "failedNetworkRequests",
      "isPlaying",
      "slotOnly",
    ]) {
      expect(scriptSrc).toContain(key);
    }
  });

  test("video proof samples currentTime twice ~1500ms apart; countdown ~1200ms apart", () => {
    expect(scriptSrc).toContain("waitForTimeout(1500)");
    expect(scriptSrc).toContain("waitForTimeout(1200)");
  });

  test("stored media is served with its recorded content type (extensionless tokens)", () => {
    expect(scriptSrc).toContain("blobTypes");
    expect(scriptSrc).toContain('"Content-Type": type');
  });

  test("output is overwritten per draft id under proof/<id>/", () => {
    expect(scriptSrc).toContain('join(outRoot, String(pack.id))');
    expect(scriptSrc).toContain("rmSync(outDir, { recursive: true, force: true })");
  });
});
