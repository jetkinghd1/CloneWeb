import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { followAnalysisJobStatus } from "../client/src/clone-shared";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

const noSleep = async () => {};

// ---------------------------------------------------------------------------
// Build 79 — the aervena incident (stamp 78 live, 2026-12-10
// 17:08 +07): paste -> capture id 11 in Vault -> draft 266
// saved -> wizard never advanced -> false 5-minute timeout
// "chưa thấy bản phân tích được lưu". Server records:
// analysis job 109 stuck {running, capturing, null} (never
// settled by the capture flow); capture job 14 ready with
// analysis_id 266.
//
// Build 79 settled the record server-side; Build 80
// (ruling step 2) deleted the history-guessing poller —
// the paste tab follows the ONE status point. These tests
// pin that contract against the same incident shapes.
// ---------------------------------------------------------------------------

describe("Build 79/80 — analyze completion is a server-record fact", () => {
  test("aervena oracle: capturing record settles completed+266 — the follower lands the wizard", async () => {
    let calls = 0;
    const res = await followAnalysisJobStatus({
      sleep: noSleep,
      maxPolls: 6,
      fetchStatus: async () => {
        calls += 1;
        return calls < 3
          ? { status: "running", stage: "capturing", errorMessage: "", analysisId: null }
          : { status: "completed", stage: "done", errorMessage: "", analysisId: 266 };
      },
    });
    expect(res.outcome).toBe("completed");
    expect(res.analysisId).toBe(266);
  });

  test("two tabs: whichever tab builds, the record settles and the paste tab lands from it alone", async () => {
    const res = await followAnalysisJobStatus({
      sleep: noSleep,
      maxPolls: 4,
      fetchStatus: async () => ({
        status: "completed",
        stage: "done",
        errorMessage: "",
        analysisId: 266,
      }),
    });
    expect(res.outcome).toBe("completed");
    expect(res.analysisId).toBe(266);
    expect(res.polls).toBe(1);
  });

  test("still capturing at the follow cap: reported still_running with its stage, never a fabricated failure", async () => {
    const res = await followAnalysisJobStatus({
      sleep: noSleep,
      maxPolls: 3,
      fetchStatus: async () => ({
        status: "running",
        stage: "capturing",
        errorMessage: "",
        analysisId: null,
      }),
    });
    expect(res.outcome).toBe("still_running");
    expect(res.stage).toBe("capturing");
  });

  test("a capture-flow failure settles the record failed — the follower surfaces stage + reason", async () => {
    const res = await followAnalysisJobStatus({
      sleep: noSleep,
      maxPolls: 3,
      fetchStatus: async () => ({
        status: "failed",
        stage: "capturing",
        errorMessage: "build_failed: 1 captured unit(s) DROPPED",
        analysisId: null,
      }),
    });
    expect(res.outcome).toBe("failed");
    expect(res.stage).toBe("capturing");
    expect(res.errorMessage).toContain("build_failed");
  });

  test("server wiring: both completion points settle capturing analysis jobs", () => {
    const actions = read("server/src/actions.ts");
    expect(actions).toContain("settleCapturingAnalysisJobs");
    // Called from the capture-job settle AND the vault build.
    const calls = actions.split("settleCapturingAnalysisJobs(").length - 1;
    expect(calls).toBeGreaterThanOrEqual(3); // definition + 2 call sites
  });
});
