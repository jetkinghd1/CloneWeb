import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

// ---------------------------------------------------------------------------
// Build 80 — Gemini ruling migration (2026-12-10): Option A,
// the server is the single source of truth for job state;
// tabs are hands that claim, heartbeat, and report — never
// invent outcomes. Five steps: (1) attemptId/lease/version +
// transition table + LEASE_STALE fence; (2) paste flow
// follows one status point, 48-poll guesser deleted;
// (3) 30s lease + 8s heartbeat + step caps, wedged job frees
// the queue ≤30s, requeue ≤2 then FAILED LEASE_EXPIRED_WEDGED;
// (4) interactive lane preempts background verification;
// (5) tab-invented outcome clocks deleted.
// ---------------------------------------------------------------------------

describe("Build 80 step 1 — server transition table + attempt fence", () => {
  test("transition table admits only legal moves per flow", async () => {
    const { jobTransitionAllowed } = await import(
      "../server/src/job-state"
    );
    // Verification: QUEUED -> CLAIMED -> REPORTED/FAILED/QUEUED/EXPIRED
    expect(jobTransitionAllowed("verification", "queued", "claimed")).toBe(true);
    expect(jobTransitionAllowed("verification", "claimed", "reported")).toBe(true);
    expect(jobTransitionAllowed("verification", "claimed", "failed")).toBe(true);
    expect(jobTransitionAllowed("verification", "claimed", "queued")).toBe(true);
    expect(jobTransitionAllowed("verification", "claimed", "expired")).toBe(true);
    expect(jobTransitionAllowed("verification", "expired", "reported")).toBe(true);
    expect(jobTransitionAllowed("verification", "reported", "claimed")).toBe(false);
    expect(jobTransitionAllowed("verification", "failed", "queued")).toBe(false);
    expect(jobTransitionAllowed("verification", "queued", "reported")).toBe(false);
    // Analysis: RUNNING -> terminal only
    expect(jobTransitionAllowed("analysis", "running", "completed")).toBe(true);
    expect(jobTransitionAllowed("analysis", "running", "failed")).toBe(true);
    expect(jobTransitionAllowed("analysis", "completed", "failed")).toBe(false);
    expect(jobTransitionAllowed("analysis", "failed", "completed")).toBe(false);
    // Capture: the Build 64 lifecycle
    expect(jobTransitionAllowed("capture", "queued", "claimed")).toBe(true);
    expect(jobTransitionAllowed("capture", "claimed", "capturing")).toBe(true);
    expect(jobTransitionAllowed("capture", "capturing", "building_draft")).toBe(true);
    expect(jobTransitionAllowed("capture", "building_draft", "ready")).toBe(true);
    expect(jobTransitionAllowed("capture", "ready", "capturing")).toBe(false);
  });

  test("lease constants match the ruling (30s lease, 8s heartbeat, 2 requeues)", async () => {
    const m = await import("../server/src/job-state");
    expect(m.JOB_LEASE_MS).toBe(30_000);
    expect(m.JOB_HEARTBEAT_MS).toBe(8_000);
    expect(m.JOB_MAX_REQUEUES).toBe(2);
    expect(m.LEASE_EXPIRED_WEDGED).toBe("LEASE_EXPIRED_WEDGED");
    expect(m.LEASE_STALE).toBe("LEASE_STALE");
  });

  test("attempt fence: stale attempt writes are rejected, current and legacy pass", async () => {
    const { attemptFence } = await import("../server/src/job-state");
    expect(attemptFence("att-2", "att-1")).toBe("LEASE_STALE");
    expect(attemptFence("att-2", "att-2")).toBeNull();
    // Legacy tab that presents no attempt (pre-migration
    // client) is not fenced out mid-flight.
    expect(attemptFence("att-2", undefined)).toBeNull();
    expect(attemptFence(null, "att-1")).toBe("LEASE_STALE");
  });

  test("lease sweep decision: wedged job requeues twice, then FAILED LEASE_EXPIRED_WEDGED", async () => {
    const { leaseSweepDecision } = await import("../server/src/job-state");
    const now = new Date("2026-12-10T10:00:00Z");
    const expiredLease = new Date(now.getTime() - 1_000);
    const liveLease = new Date(now.getTime() + 20_000);
    // Live lease: untouched.
    expect(
      leaseSweepDecision(
        { state: "claimed", leaseExpiresAt: liveLease, attempts: 1 },
        now,
      ),
    ).toBe("keep");
    // Wedged, first and second attempt: requeue.
    expect(
      leaseSweepDecision(
        { state: "claimed", leaseExpiresAt: expiredLease, attempts: 1 },
        now,
      ),
    ).toBe("requeue");
    expect(
      leaseSweepDecision(
        { state: "claimed", leaseExpiresAt: expiredLease, attempts: 2 },
        now,
      ),
    ).toBe("requeue");
    // Third wedge (2 requeues spent): terminal failure.
    expect(
      leaseSweepDecision(
        { state: "claimed", leaseExpiresAt: expiredLease, attempts: 3 },
        now,
      ),
    ).toBe("fail_wedged");
    // Legacy claimed row without a lease: old TTL path owns it.
    expect(
      leaseSweepDecision(
        { state: "claimed", leaseExpiresAt: null, attempts: 0 },
        now,
      ),
    ).toBe("keep");
    // Queued rows are not lease-swept.
    expect(
      leaseSweepDecision(
        { state: "queued", leaseExpiresAt: expiredLease, attempts: 1 },
        now,
      ),
    ).toBe("keep");
  });
});

describe("Build 80 step 2 — paste tab follows one status point", () => {
  test("status follower lands on completed, surfaces failed, never invents a timeout", async () => {
    const { followAnalysisJobStatus } = await import(
      "../client/src/clone-shared"
    );
    const noSleep = async () => {};
    // Capturing -> completed with draftId (the aervena shape,
    // response lost): the follower lands the wizard.
    let calls = 0;
    const done = await followAnalysisJobStatus({
      sleep: noSleep,
      maxPolls: 10,
      fetchStatus: async () => {
        calls += 1;
        return calls < 3
          ? { status: "running", stage: "capturing", errorMessage: "", analysisId: null }
          : { status: "completed", stage: "done", errorMessage: "", analysisId: 266 };
      },
    });
    expect(done.outcome).toBe("completed");
    expect(done.analysisId).toBe(266);
    // Server failure surfaces immediately with its code.
    const failed = await followAnalysisJobStatus({
      sleep: noSleep,
      maxPolls: 10,
      fetchStatus: async () => ({
        status: "failed",
        stage: "capturing",
        errorMessage: "build_failed: DROPPED",
        analysisId: null,
      }),
    });
    expect(failed.outcome).toBe("failed");
    expect(failed.errorMessage).toContain("build_failed");
    // Still running at the follow cap: reported as still
    // running — never a fabricated "chưa lưu" failure.
    const running = await followAnalysisJobStatus({
      sleep: noSleep,
      maxPolls: 3,
      fetchStatus: async () => ({
        status: "running",
        stage: "capturing",
        errorMessage: "",
        analysisId: null,
      }),
    });
    expect(running.outcome).toBe("still_running");
    expect(running.stage).toBe("capturing");
  });

  test("the 48-poll history guesser is deleted from the analyze path", () => {
    const app = read("client/src/App.tsx");
    expect(app).not.toContain("pollForRecoveredAnalysis");
    expect(app).not.toContain("recoveryTimeoutMessage");
    expect(app).toContain("followAnalysisJobStatus");
  });
});

describe("Build 80 steps 3-5 — lease wiring, lanes, deletions", () => {
  test("server: claim stamps attempt+lease, heartbeat renews, settles fence the attempt", () => {
    const actions = read("server/src/actions.ts");
    expect(actions).toContain("heartbeatVerificationJob");
    expect(actions).toContain("attemptId");
    expect(actions).toContain("leaseExpiresAt");
    expect(actions).toContain("LEASE_STALE");
    expect(actions).toContain("leaseSweepDecision");
  });

  test("client: editor heartbeats during the run and the run is capped", () => {
    const editor = read("client/src/editor.tsx");
    expect(editor).toContain("heartbeatVerificationJob");
    expect(editor).toContain("VERIFICATION_RUN_CAP_MS");
  });

  test("supervisor no longer fabricates settle_timeout (server sweep owns wedged)", () => {
    const app = read("client/src/App.tsx");
    expect(app).not.toContain("fail_settle_timeout");
    expect(app).not.toContain('"settle_timeout"');
  });

  test("interactive lane: canvas push preempts background bridge reads", () => {
    const lane = read("client/src/lane.ts");
    expect(lane).toContain("withInteractiveLane");
    expect(lane).toContain("waitForInteractiveLane");
    const canvas = read("client/src/canvas-bridge.ts");
    expect(canvas).toContain("withInteractiveLane");
  });

  test("schema + migration carry attempt/lease/version", () => {
    const schema = read("server/src/schema.ts");
    expect(schema).toContain("attempt_id");
    expect(schema).toContain("lease_expires_at");
    expect(schema).toContain("version");
    const mig = read("drizzle/0011_job_leases.sql");
    expect(mig).toContain("attempt_id");
    expect(mig).toContain("lease_expires_at");
  });
});
