import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pollForRecoveredAnalysis } from "../client/src/clone-shared";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

const AERVENA = "https://aervena.com/products/aervena-ankle-brace";
const noSleep = async () => {};

// ---------------------------------------------------------------------------
// Build 79 — the aervena incident (stamp 78 live, 2026-12-10
// 17:08 +07): paste -> capture id 11 in Vault -> draft 266
// saved -> wizard never advanced -> false 5-minute timeout
// "chưa thấy bản phân tích được lưu".
//
// Server records: analysis job 109 stuck at
// {status:"running", stage:"capturing", analysis_id:null}
// (never settled by the capture flow); capture job 14 ready
// with analysis_id 266; draft 266 in history from +86s.
//
// The paste tab lost the CAPTURE_REQUIRED response at the
// transport, so no capture-wait card existed there; the
// recovery poller ran instead and gated its history scan on
// the "running" job record for the whole window.
// ---------------------------------------------------------------------------

describe("Build 79 — analyze completion is a server-record fact", () => {
  test("aervena oracle: a capturing-stage job record does not blind the poller to the saved draft", async () => {
    const startedAt = Date.now() - 90_000;
    let listCalls = 0;
    const { found, jobFailed } = await pollForRecoveredAnalysis({
      url: AERVENA,
      baseline: { maxId: 265, startedAt },
      sleep: noSleep,
      delayMs: 1,
      maxPolls: 6,
      job: async () => ({
        status: "running",
        stage: "capturing",
        errorMessage: "",
        analysisId: null,
      }),
      list: async () => {
        listCalls += 1;
        // Draft 266 lands at the second poll (the other tab
        // finished building it).
        return listCalls < 2
          ? []
          : [
              {
                id: 266,
                url: AERVENA,
                createdAt: new Date(startedAt + 86_000).toISOString(),
              },
            ];
      },
    });
    expect(jobFailed).toBeNull();
    expect(found?.id).toBe(266);
  });

  test("two tabs: the building tab settles the job record — the paste tab lands from the record alone", async () => {
    let polls = 0;
    const { found } = await pollForRecoveredAnalysis({
      url: AERVENA,
      baseline: { maxId: 265, startedAt: Date.now() - 90_000 },
      sleep: noSleep,
      delayMs: 1,
      maxPolls: 6,
      job: async () => {
        polls += 1;
        // Tab B claims, captures, builds, settles. Tab A only
        // ever reads server records.
        return polls < 3
          ? {
              status: "running",
              stage: "capturing",
              errorMessage: "",
              analysisId: null,
            }
          : {
              status: "completed",
              stage: "done",
              errorMessage: "",
              analysisId: 266,
            };
      },
      list: async () => [],
    });
    expect(found?.id).toBe(266);
  });

  test("two tabs, unsettled record (pre-fix server): the history row alone still lands the paste tab", async () => {
    let listCalls = 0;
    const { found } = await pollForRecoveredAnalysis({
      url: AERVENA,
      baseline: { maxId: 265, startedAt: Date.now() - 90_000 },
      sleep: noSleep,
      delayMs: 1,
      maxPolls: 6,
      job: async () => ({
        status: "running",
        stage: "capturing",
        errorMessage: "",
        analysisId: null,
      }),
      list: async () => {
        listCalls += 1;
        return listCalls < 3
          ? []
          : [
              {
                id: 266,
                url: AERVENA,
                createdAt: new Date().toISOString(),
              },
            ];
      },
    });
    expect(found?.id).toBe(266);
  });

  test("timeout reconciliation: before any timeout verdict, the saved draft is re-checked by URL", async () => {
    const startedAt = Date.now() - 300_000;
    let listCalls = 0;
    const { found } = await pollForRecoveredAnalysis({
      url: AERVENA,
      baseline: { maxId: 265, startedAt },
      sleep: noSleep,
      delayMs: 1,
      maxPolls: 2,
      // A pipeline-stage record gates the history shortcut
      // during the window (the early-row guard) — but the
      // row that lands must be reconciled before the caller
      // is told "not found" and shows the timeout message.
      job: async () => ({
        status: "running",
        stage: "extract",
        errorMessage: "",
        analysisId: null,
      }),
      list: async () => {
        listCalls += 1;
        return [
          {
            id: 266,
            url: AERVENA,
            createdAt: new Date(startedAt + 200_000).toISOString(),
          },
        ];
      },
    });
    expect(found?.id).toBe(266);
    expect(listCalls).toBeGreaterThan(0);
  });

  test("teeth: the early-row guard survives — a pipeline-stage record still gates mid-window", async () => {
    let listCalls = 0;
    let jobCalls = 0;
    const { found, polls } = await pollForRecoveredAnalysis({
      url: AERVENA,
      baseline: { maxId: 265, startedAt: Date.now() - 60_000 },
      sleep: noSleep,
      delayMs: 1,
      maxPolls: 3,
      job: async () => {
        jobCalls += 1;
        // The pipeline completes on the third tick; until
        // then the early row must NOT be accepted.
        return jobCalls < 3
          ? {
              status: "running",
              stage: "mirror",
              errorMessage: "",
              analysisId: null,
            }
          : {
              status: "completed",
              stage: "done",
              errorMessage: "",
              analysisId: 266,
            };
      },
      list: async () => {
        listCalls += 1;
        return [
          {
            id: 266,
            url: AERVENA,
            createdAt: new Date().toISOString(),
          },
        ];
      },
    });
    expect(found?.id).toBe(266);
    expect(polls).toBe(3);
    // History was not consulted while the pipeline record
    // said running (only the final reconciliation may).
    expect(listCalls).toBe(0);
  });

  test("a capture-flow failure settles the analysis job record as failed with the reason", async () => {
    const { found, jobFailed } = await pollForRecoveredAnalysis({
      url: AERVENA,
      baseline: { maxId: 265, startedAt: Date.now() - 60_000 },
      sleep: noSleep,
      delayMs: 1,
      maxPolls: 3,
      job: async () => ({
        status: "failed",
        stage: "capturing",
        errorMessage: "build_failed: 1 captured unit(s) DROPPED",
        analysisId: null,
      }),
      list: async () => [],
    });
    expect(found).toBeNull();
    expect(jobFailed?.stage).toBe("capturing");
    expect(jobFailed?.errorMessage).toContain("build_failed");
  });

  test("server wiring: both completion points settle capturing analysis jobs", () => {
    const actions = read("server/src/actions.ts");
    expect(actions).toContain("settleCapturingAnalysisJobs");
    // Called from the capture-job settle AND the vault build.
    const calls = actions.split("settleCapturingAnalysisJobs(").length - 1;
    expect(calls).toBeGreaterThanOrEqual(3); // definition + 2 call sites
  });
});
