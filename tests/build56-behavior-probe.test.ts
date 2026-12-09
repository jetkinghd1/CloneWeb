import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { classifyBehaviorProbe } from "../server/src/actions";

// Build 56 · G-PROBE — BehaviorProbe 2.1: the Companion
// records raw facts; the server classifies.
describe("Build 56 · G-PROBE — classifyBehaviorProbe", () => {
  const probe = (over: Record<string, unknown>) =>
    ({ version: "2.1", videoDims: [], sticky: null, disclosure: null, colorFallback: null, ...over }) as never;
  test("exclusive: item 1 closed at rest, opened by click 1, closed by click 2", () => {
    const p = probe({ disclosure: { shape: "details", count: 4, restOpen: [false, false], afterFirstOpen: [true, false], afterSecondOpen: [false, true] } });
    expect(classifyBehaviorProbe(p).disclosureGroupMode).toBe("exclusive");
  });
  test("counterfactual independent: item 1 stays open after click 2", () => {
    const p = probe({ disclosure: { shape: "aria", count: 3, restOpen: [false, false], afterFirstOpen: [true, false], afterSecondOpen: [true, true] } });
    expect(classifyBehaviorProbe(p).disclosureGroupMode).toBe("independent");
  });
  test("unclassifiable vectors → null (never a guessed mode)", () => {
    const p = probe({ disclosure: { shape: "details", count: 2, restOpen: [true, false], afterFirstOpen: [true, false], afterSecondOpen: [true, true] } });
    expect(classifyBehaviorProbe(p).disclosureGroupMode).toBeNull();
    expect(classifyBehaviorProbe(null).disclosureGroupMode).toBeNull();
    expect(classifyBehaviorProbe(null).stickyPresent).toBeNull();
  });
  test("sticky: hidden at rest, visible at the scroll checkpoint → present", () => {
    const vis = { display: "flex", visibility: "visible", opacity: "1", transform: "none", rect: [0, 800, 1400, 64] };
    const hid = { display: "flex", visibility: "visible", opacity: "1", transform: "matrix(1, 0, 0, 1, 0, 70)", rect: [0, 900, 1400, 0] };
    const p = probe({ sticky: { tag: "STICKY-ATC", cls: "sticky-atc", atRest: hid, afterScroll: vis, checkpointY: 900 } });
    expect(classifyBehaviorProbe(p).stickyPresent).toBe(true);
  });
});

describe("Build 56 · G-PROBE — Companion 2.1.0 lockstep + probe presence", () => {
  test("version homes read 2.2.0 (floor held at 2.1.1 pending Main)", () => {
    const manifest = JSON.parse(readFileSync("tools/chrome-companion/manifest.json", "utf8"));
    expect(manifest.version).toBe("2.2.0");
    expect(readFileSync("tools/chrome-companion/capture.js", "utf8")).toContain('var COMPANION_VERSION = "2.2.0"');
    expect(readFileSync("client/src/parity-probes.ts", "utf8")).toContain('CURRENT_COMPANION_VERSION = "2.2.0"');
    expect(readFileSync("server/src/actions.ts", "utf8")).toContain('PREFLIGHT_COMPANION_FLOOR = "2.1.1"');
  });
  test("capture.js carries the probe's four measurements", () => {
    const src = readFileSync("tools/chrome-companion/capture.js", "utf8");
    expect(src).toContain("captureBehaviorProbe");
    expect(src).toContain("videoWidth");
    expect(src).toContain("afterSecondOpen");
    expect(src).toContain("featured_media");
    // Build 65 (WS4): two-stage capture — Stage A locks
    // with behaviorProbe: null, the capped probe attaches
    // after (or is flagged in timedOutProbes).
    expect(src).toContain("behaviorProbe: null");
    expect(src).toContain("stageAManifest.behaviorProbe = behaviorProbe");
  });
});
