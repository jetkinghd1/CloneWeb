// Build 63 (WS-E) — disclosure_group. Two halves:
// (1) The verification probe's control sweep clicks EVERY
//     interactive element (its dead-control test) — that,
//     not the page, opened all of FeetyFirst's disclosures
//     on the stamp-68 verify page. The probe now snapshots
//     the t0 rest state before any step and restores it
//     after the sweep (initialOpenIndices read at t0).
// (2) Preserved div-accordions (button[aria-expanded] +
//     panel) get a real toggle runtime that enforces the
//     captured rest state at init — the source theme's JS
//     never ships with the clone.

import { describe, expect, test } from "bun:test";
import {
  PRESERVED_DISCLOSURE_SCRIPT,
  sectionHasDisclosureGroup,
} from "../client/src/export";

const probeSrc = await Bun.file(
  "client/src/verification-probe.ts",
).text();

describe("Build 63 WS-E — probe t0 snapshot + restore", () => {
  test("rest state is snapshotted at run() start (details + aria-expanded)", () => {
    const runAt = probeSrc.indexOf("function run(): any {");
    const snapAt = probeSrc.indexOf("disclosureRest");
    const firstStepAt = probeSrc.indexOf('step("images"');
    expect(runAt).toBeGreaterThan(0);
    expect(snapAt).toBeGreaterThan(runAt);
    expect(snapAt).toBeLessThan(firstStepAt);
    expect(probeSrc).toContain("restOpenCount");
    expect(probeSrc).toContain("restItemCount");
  });

  test("a restore step runs after the sweep and before telemetry posts", () => {
    const sweepAt = probeSrc.indexOf('step("sweep"');
    const restoreAt = probeSrc.indexOf('step("restore"');
    const postAt = probeSrc.indexOf('telemetry.consoleErrors = collected.errors');
    expect(sweepAt).toBeGreaterThan(0);
    expect(restoreAt).toBeGreaterThan(sweepAt);
    expect(restoreAt).toBeLessThan(postAt);
    expect(probeSrc).toContain("restoredAfterSweep");
    // details are restored by property (exact t0 flags),
    // triggers by re-click (their own runtime state).
    expect(probeSrc).toContain("d.el.open = d.open");
    expect(probeSrc).toContain("t.el.click()");
  });
});

describe("Build 63 WS-E — disclosure runtime", () => {
  test("the script enforces captured rest state and toggles on click", () => {
    expect(PRESERVED_DISCLOSURE_SCRIPT).toContain("aria-expanded");
    expect(PRESERVED_DISCLOSURE_SCRIPT).toContain("p.hidden=!open");
    expect(PRESERVED_DISCLOSURE_SCRIPT).toContain('addEventListener("click"');
    expect(PRESERVED_DISCLOSURE_SCRIPT).toContain("aria-controls");
  });

  test("inclusion predicate: only sections carrying disclosure triggers", () => {
    expect(
      sectionHasDisclosureGroup('<button aria-expanded="false">Q</button>'),
    ).toBe(true);
    expect(sectionHasDisclosureGroup("<details><summary>Q</summary></details>")).toBe(false);
    expect(sectionHasDisclosureGroup("<p>plain prose</p>")).toBe(false);
  });
});
