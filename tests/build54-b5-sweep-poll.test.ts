import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// Build 54 (B5/A5b): the interaction sweep marked a healthy
// navigation anchor dead with effect "error" (CloudSole
// "stats: learn more", reports 174 + local reproduction).
// Mechanism: testOne's poll() returns a PLAIN result object
// when the effect is already visible on the first call —
// exactly what a pure navigation anchor produces, because
// the capture handler raises the intent sequence
// synchronously during el.click(). Calling .then on the
// plain object threw TypeError, and the sweep's catch
// recorded the control as dead. The fix wraps the first
// poll in Promise.resolve so both shapes flow through the
// same continuation. Behavioral proof lives in the Build 54
// witness notes (local probe run: dead 1/37 -> 0/37, the
// control reporting VALID_NAV_INTENT); this pin keeps the
// wrap from being refactored away.
const probe = readFileSync("client/src/verification-probe.ts", "utf8");

describe("Build 54 · B5 — sweep poll() result is always a promise", () => {
  test("testOne wraps poll() in Promise.resolve", () => {
    expect(probe).toContain("return Promise.resolve(poll()).then(function (res: any) {");
    expect(probe).not.toContain("return poll().then(function (res: any) {");
  });
});
