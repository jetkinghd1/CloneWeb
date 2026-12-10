// Build 80 — Gemini ruling (2026-12-10), Option A: the
// server is the single source of truth for job state; tabs
// are hands that claim, heartbeat, and report. This module
// is the pure state plane both sides share: the transition
// table the server enforces on every write, the lease
// constants, the attempt fence, and the lease-sweep
// decision. No I/O — every rule here is unit-testable, and
// the actions layer is a thin shell over it.

/** Claim lease: a claimed job whose heartbeat stops is
 *  reclaimable after this window (ruling step 3). */
export const JOB_LEASE_MS = 30_000;
/** Heartbeat cadence while a job runs. */
export const JOB_HEARTBEAT_MS = 8_000;
/** Lease-expired requeues before the job fails terminally. */
export const JOB_MAX_REQUEUES = 2;
/** Terminal failure code for a job that wedged past its
 *  requeue budget. */
export const LEASE_EXPIRED_WEDGED = "LEASE_EXPIRED_WEDGED";
/** Rejection code for writes from a superseded attempt. */
export const LEASE_STALE = "LEASE_STALE";

export type JobFlow = "analysis" | "capture" | "verification";

// The transition table. The server is the only writer
// allowed to move a job between phases; every settle /
// complete / heartbeat endpoint checks its move here.
const TRANSITIONS: Record<JobFlow, Record<string, readonly string[]>> = {
  analysis: {
    running: ["completed", "completed_with_warnings", "failed"],
    completed: [],
    completed_with_warnings: [],
    failed: [],
  },
  capture: {
    queued: ["claimed", "expired"],
    claimed: ["capturing", "needs_companion_capture", "failed", "expired", "queued"],
    capturing: ["building_draft", "needs_companion_capture", "failed", "expired"],
    building_draft: ["ready", "failed", "expired"],
    needs_companion_capture: ["claimed", "expired"],
    ready: [],
    failed: [],
    expired: [],
  },
  verification: {
    queued: ["claimed", "expired"],
    claimed: ["reported", "failed", "queued", "expired"],
    // Recovery: a finished run's report may revive an
    // expired job (Build 50 A2) — the one non-terminal
    // exit from expired.
    expired: ["reported"],
    reported: [],
    failed: [],
  },
};

export function jobTransitionAllowed(
  flow: JobFlow,
  from: string,
  to: string,
): boolean {
  return (TRANSITIONS[flow][from] ?? []).includes(to);
}

/** The attempt fence: a write presenting an attemptId that
 *  is not the job's current attempt is rejected LEASE_STALE
 *  (a wedged tab waking after its lease expired must not
 *  double-run or lock the queue). A write presenting NO
 *  attempt (pre-migration client mid-flight) is not fenced
 *  out; the transition table still guards it. */
export function attemptFence(
  currentAttemptId: string | null,
  presentedAttemptId: string | undefined,
): typeof LEASE_STALE | null {
  if (presentedAttemptId === undefined) return null;
  return presentedAttemptId === currentAttemptId ? null : LEASE_STALE;
}

export type LeaseSweepDecision = "keep" | "requeue" | "fail_wedged";

/** What the server sweep does with a claimed job whose
 *  lease has lapsed: requeue while the requeue budget
 *  lasts (attempts counts claims; the first claim plus
 *  JOB_MAX_REQUEUES re-claims), then fail terminally with
 *  LEASE_EXPIRED_WEDGED. Rows without a lease (legacy
 *  claims) stay on the old TTL path. */
export function leaseSweepDecision(
  job: {
    state: string;
    leaseExpiresAt: Date | null;
    attempts: number;
  },
  now: Date,
): LeaseSweepDecision {
  if (job.state !== "claimed") return "keep";
  if (!job.leaseExpiresAt) return "keep";
  if (job.leaseExpiresAt.getTime() > now.getTime()) return "keep";
  return job.attempts > JOB_MAX_REQUEUES ? "fail_wedged" : "requeue";
}
