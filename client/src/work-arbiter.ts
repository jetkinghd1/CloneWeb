// Build 51 (Step 5): the serialized-work arbiter — the
// app-enforced form of the ONE supported formal-verification
// workflow (ChatGPT consult 2026-12-04, Round 2 §5). The
// pipeline (Sync → build drafts → queue jobs) and verification
// execution (claim → editor run → report) share this tab's
// editor and bridge; before this module they contended by
// timing luck — the claim loop starved behind a running
// pipeline (Build 50 morning) and a claimed job could be
// yanked into an editor the pipeline was driving.
//
// The contract:
// - One holder at a time. The other kind WAITS (a promise),
//   never fails terminally for being second.
// - Grant order when the lock frees: waiting VERIFICATION
//   work goes before waiting pipeline work, so a queued
//   verification always gets its turn before a later pipeline
//   request can starve it; within a kind, FIFO.
// - Release is idempotent; a stale release cannot free a
//   newer holder.
// - Build 79: a holder that never releases (hung verification
//   run, unmounted editor, lost supervisor) is RECLAIMED
//   after ARBITER_STALE_HOLDER_MS — waiters must not queue
//   forever behind a dead holder (stamp 78: jobs 162–166
//   sat queued unclaimed for 40+ minutes). The bound sits
//   above every legitimate hold: the supervisor settles a
//   verification by 510s, and a full pipeline Sync is
//   minutes, not a quarter hour. The token guard makes the
//   stale holder's late release harmless.

export type WorkKind = "pipeline" | "verification";

/** A holder older than this is presumed dead and reclaimed. */
export const ARBITER_STALE_HOLDER_MS = 12 * 60_000;

interface Waiter {
  kind: WorkKind;
  resolve: (release: () => void) => void;
  staleHolderMs: number;
}

let active: WorkKind | null = null;
let activeToken: object | null = null;
let activeSinceMs = 0;
const waiters: Waiter[] = [];
let reclaimTimer: ReturnType<typeof setTimeout> | null = null;

function grantNext(): void {
  if (active !== null || waiters.length === 0) return;
  // Verification first (anti-starvation), then FIFO.
  let idx = waiters.findIndex((w) => w.kind === "verification");
  if (idx < 0) idx = 0;
  const w = waiters.splice(idx, 1)[0];
  if (!w) return;
  const token = {};
  active = w.kind;
  activeToken = token;
  activeSinceMs = Date.now();
  let released = false;
  w.resolve(() => {
    if (released || activeToken !== token) return;
    released = true;
    active = null;
    activeToken = null;
    grantNext();
  });
}

/** Arm the stale-holder reclaim for the current waiters.
 *  One timer at a time, re-armed as waiters/holders change;
 *  it only fires while someone is actually waiting. */
function armReclaim(): void {
  if (reclaimTimer !== null) {
    clearTimeout(reclaimTimer);
    reclaimTimer = null;
  }
  if (active === null || waiters.length === 0) return;
  const bound = Math.min(...waiters.map((w) => w.staleHolderMs));
  const waitMs = Math.max(0, activeSinceMs + bound - Date.now());
  reclaimTimer = setTimeout(() => {
    reclaimTimer = null;
    if (active === null || waiters.length === 0) return;
    if (Date.now() - activeSinceMs < bound) {
      armReclaim();
      return;
    }
    // The holder is stale: reclaim the slot. Its release
    // closure still holds the old token, so a late release
    // cannot free the next holder.
    active = null;
    activeToken = null;
    grantNext();
    armReclaim();
  }, waitMs);
}

/** Acquire the tab's single work slot. Resolves with the
 *  release function when this kind may run. */
export function acquireWork(
  kind: WorkKind,
  opts?: { staleHolderMs?: number },
): Promise<() => void> {
  return new Promise((resolve) => {
    waiters.push({
      kind,
      resolve,
      staleHolderMs: opts?.staleHolderMs ?? ARBITER_STALE_HOLDER_MS,
    });
    grantNext();
    armReclaim();
  });
}

/** Test/panel visibility into the arbiter's state. */
export function workSnapshot(): {
  active: WorkKind | null;
  waiting: WorkKind[];
} {
  return { active, waiting: waiters.map((w) => w.kind) };
}
