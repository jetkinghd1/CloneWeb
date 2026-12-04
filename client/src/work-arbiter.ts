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

export type WorkKind = "pipeline" | "verification";

interface Waiter {
  kind: WorkKind;
  resolve: (release: () => void) => void;
}

let active: WorkKind | null = null;
let activeToken: object | null = null;
const waiters: Waiter[] = [];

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
  let released = false;
  w.resolve(() => {
    if (released || activeToken !== token) return;
    released = true;
    active = null;
    activeToken = null;
    grantNext();
  });
}

/** Acquire the tab's single work slot. Resolves with the
 *  release function when this kind may run. */
export function acquireWork(kind: WorkKind): Promise<() => void> {
  return new Promise((resolve) => {
    waiters.push({ kind, resolve });
    grantNext();
  });
}

/** Test/panel visibility into the arbiter's state. */
export function workSnapshot(): {
  active: WorkKind | null;
  waiting: WorkKind[];
} {
  return { active, waiting: waiters.map((w) => w.kind) };
}
