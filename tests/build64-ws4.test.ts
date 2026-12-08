// Build 64 (WS4) — auto-ingestion (Gemini ruling Q-D).
// A pasted link becomes a capture job; the app page claims
// it, the Companion captures with full geometry, the draft
// builds from the Vault. Lifecycle honesty is the contract:
// a lapsed claim RE-QUEUES (auto-resume), a job past its
// window EXPIRES, needs_companion_capture is claimable
// again (that IS the resume), and analyzeUrl can no longer
// build a geometry-less server-fetch draft — it enqueues a
// capture job and refuses with CAPTURE_REQUIRED.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  CAPTURE_JOB_CLAIM_TTL_MS,
  CAPTURE_JOB_QUEUE_TTL_MS,
  captureJobTransitionAllowed,
  effectiveCaptureJobState,
  pickClaimableCaptureJob,
  type CaptureJobLike,
} from "../server/src/actions";

const T0 = new Date("2026-12-08T07:00:00Z");
const job = (
  patch: Partial<CaptureJobLike> & { id: number },
): CaptureJobLike & { id: number } => ({
  state: "queued",
  createdAt: T0,
  claimedAt: null,
  expiresAt: new Date(T0.getTime() + CAPTURE_JOB_QUEUE_TTL_MS),
  ...patch,
});

describe("Build 64 WS4 — capture job lifecycle", () => {
  test("queued is claimable inside its window, expired after", () => {
    const j = job({ id: 1 });
    expect(effectiveCaptureJobState(j, T0)).toBe("queued");
    expect(
      effectiveCaptureJobState(
        j,
        new Date(T0.getTime() + CAPTURE_JOB_QUEUE_TTL_MS + 1),
      ),
    ).toBe("expired");
  });

  test("a lapsed claim re-queues (auto-resume) instead of expiring", () => {
    const j = job({ id: 2, state: "capturing", claimedAt: T0 });
    expect(
      effectiveCaptureJobState(
        j,
        new Date(T0.getTime() + CAPTURE_JOB_CLAIM_TTL_MS + 1),
      ),
    ).toBe("queued");
    // ...but the job's own expiry still bounds the loop.
    expect(
      effectiveCaptureJobState(
        j,
        new Date(T0.getTime() + CAPTURE_JOB_QUEUE_TTL_MS + 1),
      ),
    ).toBe("expired");
  });

  test("needs_companion_capture persists until the job window closes", () => {
    const j = job({ id: 3, state: "needs_companion_capture", claimedAt: T0 });
    expect(
      effectiveCaptureJobState(j, new Date(T0.getTime() + 20 * 60_000)),
    ).toBe("needs_companion_capture");
    expect(
      effectiveCaptureJobState(
        j,
        new Date(T0.getTime() + CAPTURE_JOB_QUEUE_TTL_MS + 1),
      ),
    ).toBe("expired");
  });

  test("terminal states never move", () => {
    for (const s of ["ready", "failed", "expired"] as const) {
      expect(
        effectiveCaptureJobState(
          job({ id: 4, state: s }),
          new Date(T0.getTime() + 10 * CAPTURE_JOB_QUEUE_TTL_MS),
        ),
      ).toBe(s);
    }
  });

  test("pick: oldest claimable first; needs_companion is claimable; active and terminal are not", () => {
    const rows = [
      job({ id: 5, state: "capturing", claimedAt: T0 }),
      job({ id: 6, state: "needs_companion_capture", claimedAt: T0, createdAt: new Date(T0.getTime() + 1000) }),
      job({ id: 7, state: "queued", createdAt: new Date(T0.getTime() + 2000) }),
      job({ id: 8, state: "ready", createdAt: new Date(T0.getTime() - 1000) }),
    ];
    const pick = pickClaimableCaptureJob(rows, new Date(T0.getTime() + 60_000));
    expect(pick?.id).toBe(6);
    expect(
      pickClaimableCaptureJob(
        rows.filter((r) => r.id !== 6),
        new Date(T0.getTime() + 60_000),
      )?.id,
    ).toBe(7);
    expect(pickClaimableCaptureJob([], T0)).toBeNull();
  });

  test("transitions: the pipeline advances, parks, or fails — never skips or resurrects", () => {
    expect(captureJobTransitionAllowed("claimed", "capturing")).toBe(true);
    expect(captureJobTransitionAllowed("capturing", "building_draft")).toBe(true);
    expect(captureJobTransitionAllowed("building_draft", "ready")).toBe(true);
    expect(captureJobTransitionAllowed("capturing", "needs_companion_capture")).toBe(true);
    expect(captureJobTransitionAllowed("claimed", "failed")).toBe(true);
    expect(captureJobTransitionAllowed("claimed", "ready")).toBe(false);
    expect(captureJobTransitionAllowed("queued", "capturing")).toBe(false);
    expect(captureJobTransitionAllowed("ready", "failed")).toBe(false);
    expect(captureJobTransitionAllowed("needs_companion_capture", "capturing")).toBe(false);
  });
});

describe("Build 64 WS4 — production wiring (source locks)", () => {
  const actionsSrc = readFileSync("server/src/actions.ts", "utf8");
  const schemaSrc = readFileSync("server/src/schema.ts", "utf8");
  const appSrc = readFileSync("client/src/App.tsx", "utf8");

  test("the capture_jobs table + queue actions exist", () => {
    expect(schemaSrc).toContain('"capture_jobs"');
    for (const name of [
      "enqueueCaptureJob: defineAction",
      "claimCaptureJobFromPage: defineAction",
      "setCaptureJobState: defineAction",
      "getCaptureJob: defineAction",
    ]) {
      expect(actionsSrc).toContain(name);
    }
  });

  test("analyzeUrl refuses a capture-less URL BEFORE the fetch pipeline runs", () => {
    const handlerAt = actionsSrc.indexOf("analyzeUrl: defineAction");
    const gateAt = actionsSrc.indexOf("CAPTURE_REQUIRED:", handlerAt);
    const pipelineAt = actionsSrc.indexOf(
      "const result = await runAnalyzePipeline();",
      handlerAt,
    );
    expect(gateAt).toBeGreaterThan(handlerAt);
    expect(pipelineAt).toBeGreaterThan(gateAt);
  });

  test("the app page runs the claim loop through the Companion relay", () => {
    expect(appSrc).toContain("api.claimCaptureJobFromPage({})");
    expect(appSrc).toContain('"bridge:sync_capture"');
    expect(appSrc).toContain("probeCompanionVersion(");
    expect(appSrc).toContain('settle("needs_companion_capture"');
    expect(appSrc).toContain("api.buildDraftFromVault({ url: job.url })");
    expect(appSrc).toContain("CAPTURE_REQUIRED:");
  });
});
