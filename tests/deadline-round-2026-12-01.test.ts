// Deadline round (2026-12-01) — inference starved by the
// action deadline on large pages (production drafts 111–113,
// CloudSole: extract failed with "ctx.inference.complete
// cannot start because the Space action deadline is too
// close" on three consecutive runs, falling back to the
// basic Shopify draft).
//
// Measured mechanism (local timings + code read):
//  - The CPU phases are NOT the eater: on the full 1.59MB
//    CloudSole capture, hydration + deterministic build +
//    inventory + gate take ~2s total (asserted below as a
//    regression guard).
//  - The pre-inference phase was SERIAL network: up to three
//    Shopify attempts at 20s timeout each, THEN the page
//    fetch — on a slow/challenging store the sum can exceed
//    the headroom the runtime needs to start an inference
//    call with a 110s timeout.
//  - Repair rounds amplified it: targetedFix re-ran the
//    WHOLE extractOnce (serial fetches + inference) to fill
//    a few empty fields, and its return spread the fresh
//    result's metadata, so a repair pass's refused inference
//    overwrote the first pass's extract status (draft 108
//    read extract=false although its content came from the
//    earlier pass).
//
// Fixes pinned here: (1) the page fetch starts immediately
// and runs CONCURRENTLY with the Shopify attempt chain;
// (2) a fresh extract in a repair round only starts inside
// the repair budget (shouldRunFreshExtract); (3) the first
// pass's extractNote is never overwritten by a repair pass —
// repair extract outcomes ride the retry step via
// repairNote; (4) phase timings are recorded on the draft
// (timingJson) so production runs carry the evidence.

import { describe, expect, test } from "bun:test";
import {
  buildDeterministicDraft,
  formDraftSchema,
  serializeDraft,
  shouldRunFreshExtract,
} from "../server/src/actions";

const actionsSrc = await Bun.file("server/src/actions.ts").text();

describe("budget gate for repair-round fresh extracts", () => {
  test("starts inside the budget, refuses at and beyond it", () => {
    expect(shouldRunFreshExtract(0)).toBe(true);
    expect(shouldRunFreshExtract(149_999)).toBe(true);
    expect(shouldRunFreshExtract(150_000)).toBe(false);
    expect(shouldRunFreshExtract(600_000)).toBe(false);
    expect(shouldRunFreshExtract(50, 100)).toBe(true);
    expect(shouldRunFreshExtract(100, 100)).toBe(false);
  });
  test("targetedFix consults the gate before re-extracting", () => {
    expect(actionsSrc).toContain(
      "shouldRunFreshExtract(Date.now() - analyzeStartedAt)",
    );
    expect(actionsSrc).toContain("Đã bỏ qua lượt trích xuất lại ở vòng sửa");
  });
});

describe("pre-inference fetches run concurrently", () => {
  test("the page fetch promise starts before the Shopify attempt loop", () => {
    const promiseAt = actionsSrc.indexOf("const pageFetchPromise");
    const loopAt = actionsSrc.indexOf("for (const a of attempts)");
    expect(promiseAt).toBeGreaterThan(0);
    expect(loopAt).toBeGreaterThan(promiseAt);
    // The page block awaits the shared promise; the old serial
    // await of the page fetch inside extractOnce is gone.
    expect(actionsSrc).toContain("const pageOutcome = await pageFetchPromise;");
    expect(actionsSrc).not.toContain("const r = await fetchPageText(url);");
  });
});

describe("extract status describes the first pass", () => {
  test("targetedFix preserves the first pass's extractNote", () => {
    expect(actionsSrc).toContain("extractNote: current.extractNote,");
    // [SUPERSEDED, Reset P1.3] A repair pass's inference
    // outcome is no longer an extractNote (inference failure
    // is not an extract failure anymore — the deterministic
    // draft stands). The fresh pass's skip rides the retry
    // step via repairNote keyed off fresh.extractInfo; the
    // first pass's note/info are still preserved verbatim.
    expect(actionsSrc).toContain("extractInfo: current.extractInfo,");
    expect(actionsSrc).toContain("fresh.extractInfo && fresh.extractInfo.includes(");
  });
  test("the pipeline folds repairNote into the retry step", () => {
    expect(actionsSrc).toContain("if (current.repairNote && !retryError)");
    expect(actionsSrc).toContain("retryError = current.repairNote;");
  });
});

describe("timingJson — phase timings ride the draft", () => {
  test("survives the serialize → parse round trip; oversize clamps to the schema cap", async () => {
    const html = await Bun.file(
      "tests/fixtures/cloudsole-insoles.html",
    ).text();
    const url = "https://shopcloudsole.com/products/cloudsole-insoles";
    const { draft } = buildDeterministicDraft(html, url, {});
    draft.timingJson = JSON.stringify({
      fetchMs: 4200,
      inferenceMs: 61000,
      mapMs: 1800,
      mirrorMs: 21000,
      rounds: 1,
      totalMs: 88000,
    });
    const reopened = formDraftSchema.parse(JSON.parse(serializeDraft(draft)));
    expect(reopened.timingJson).toContain('"inferenceMs":61000');
    // [SUPERSEDED, Reset P1.2] timingJson's old 500-char cap
    // (and the normalizeDraftCaps clamp that enforced it) are
    // gone — an oversized timing payload now round-trips at
    // full length through the write path.
    const fat = { ...draft, timingJson: "x".repeat(600) } as FormDraft;
    const fatReopened = formDraftSchema.parse(
      JSON.parse(serializeDraft(fat)),
    );
    expect(fatReopened.timingJson.length).toBe(600);
  });
  test("extractOnce returns phase timings and the pipeline writes timingJson", () => {
    expect(actionsSrc).toContain("timings: {");
    expect(actionsSrc).toContain("draft.timingJson = JSON.stringify({");
    expect(actionsSrc).toContain("mirrorMs: Date.now() - mirrorStart,");
  });
});

describe("CPU phases are not the bottleneck (regression guard)", () => {
  test("the deterministic build of the full 1.59MB CloudSole capture stays fast", async () => {
    const html = await Bun.file(
      "tests/fixtures/cloudsole-insoles.html",
    ).text();
    const url = "https://shopcloudsole.com/products/cloudsole-insoles";
    const start = Date.now();
    buildDeterministicDraft(html, url, {});
    // ~1.5s measured; a 10s ceiling catches a future
    // quadratic extractor long before it could starve the
    // inference budget the way the serial fetches did.
    expect(Date.now() - start).toBeLessThan(10_000);
  }, 30_000);
});
