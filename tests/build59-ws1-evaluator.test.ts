// Build 59 (WS1, Gemini Q1 ruling): ONE reconciled geometry
// evaluator, basis locked to the capture viewport. The
// formal report and the witness CLI both call
// evaluateRoleBoxGeometry (rolebox.ts) — same diff, same
// exemption classification, same eligibility filter. A
// clone measured on a different viewport basis ABORTS the
// evaluation (VERIFY_ABORTED: viewport_mismatch): every
// module is UNVERIFIED and no PASS/FAIL is issued (report
// 187's FeetyFirst FAILs were source 1456 vs clone 2048).
import { describe, expect, test } from "bun:test";
import {
  evaluateRoleBoxGeometry,
  validateReportAccounting,
  type RoleBoxSection,
} from "../client/src/rolebox";

const box = (
  key: string,
  ar: number,
  vw: number,
  extra: Partial<RoleBoxSection> = {},
): RoleBoxSection => ({
  key,
  headingHash: key,
  viewportWidth: vw,
  moduleAR: ar,
  ...extra,
});

describe("Build 59 WS1 — evaluateRoleBoxGeometry", () => {
  test("matched basis: verdicts issue per module (PASS + FAIL by AR drift)", () => {
    const src = [box("aaaa1111", 0.34, 1456), box("bbbb2222", 0.5, 1456)];
    const clone = [box("aaaa1111", 0.345, 1456), box("bbbb2222", 0.3, 1456)];
    const ev = evaluateRoleBoxGeometry(src, clone, []);
    expect(ev.aborted).toBe(false);
    expect(ev.state).toBe("VERIFIED_FAIL");
    const byKey = new Map(ev.records.map((r) => [r.key, r.verdict]));
    expect(byKey.get("aaaa1111")).toBe("PASS");
    expect(byKey.get("bbbb2222")).toBe("FAIL");
    expect(validateReportAccounting(ev)).toBeNull();
  });

  test("mismatched basis (1456 vs 2048) ABORTS: no verdicts, all UNVERIFIED, accounting reconciles", () => {
    const src = [box("aaaa1111", 0.34, 1456), box("bbbb2222", 0.5, 1456)];
    const clone = [box("aaaa1111", 0.24, 2048), box("bbbb2222", 0.35, 2048)];
    const ev = evaluateRoleBoxGeometry(src, clone, []);
    expect(ev.aborted).toBe(true);
    expect(ev.state).toBe("VERIFY_ABORTED");
    expect(ev.sourceViewportWidth).toBe(1456);
    expect(ev.cloneViewportWidth).toBe(2048);
    expect(ev.records.every((r) => r.verdict === "UNVERIFIED")).toBe(true);
    expect(ev.accounting.failed).toBe(0);
    expect(ev.accounting.passed).toBe(0);
    expect(validateReportAccounting(ev)).toBeNull();
  });

  test("denominator lock: records cover every source section exactly once; app-slot is EXEMPT, never PASS/FAIL", () => {
    const src = [
      box("aaaa1111", 0.34, 1456),
      box("slot3333", 0.9, 1456, { appSlot: true }),
    ];
    const clone = [box("aaaa1111", 0.34, 1456), box("slot3333", 0.2, 1456)];
    const ev = evaluateRoleBoxGeometry(src, clone, []);
    expect(ev.records.length).toBe(2);
    const byKey = new Map(ev.records.map((r) => [r.key, r.verdict]));
    expect(byKey.get("slot3333")).toBe("EXEMPT");
    expect(ev.accounting.exempt).toBe(1);
    expect(ev.accounting.eligible).toBe(1);
    expect(validateReportAccounting(ev)).toBeNull();
  });

  test("±1px basis tolerance: 1456 vs 1457 still evaluates", () => {
    const src = [box("aaaa1111", 0.34, 1456)];
    const clone = [box("aaaa1111", 0.34, 1457)];
    const ev = evaluateRoleBoxGeometry(src, clone, []);
    expect(ev.aborted).toBe(false);
    expect(ev.records[0]!.verdict).toBe("PASS");
  });
});
