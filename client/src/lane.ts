// Build 80 (ruling step 4): lane separation. The
// interactive lane (opening a draft, wizard steps, pushing
// the canvas package to the bridge) is high priority and
// never queues behind the background lane (verification).
// Background bridge reads defer while an interactive push
// is in flight; the deferral is bounded so a stuck
// interactive operation cannot starve verification either.

let interactiveActive = 0;
const waiters: Array<() => void> = [];

/** Run `fn` in the interactive lane: background bridge
 *  reads wait until it finishes. */
export async function withInteractiveLane<T>(fn: () => Promise<T>): Promise<T> {
  interactiveActive += 1;
  try {
    return await fn();
  } finally {
    interactiveActive -= 1;
    if (interactiveActive === 0) {
      const pending = waiters.splice(0, waiters.length);
      for (const wake of pending) wake();
    }
  }
}

export function interactiveLaneBusy(): boolean {
  return interactiveActive > 0;
}

/** Background lane: wait (bounded) for the interactive
 *  lane to clear before touching the bridge. */
export async function waitForInteractiveLane(
  maxWaitMs = 10_000,
): Promise<void> {
  if (interactiveActive === 0) return;
  await Promise.race([
    new Promise<void>((resolve) => waiters.push(resolve)),
    new Promise<void>((resolve) => setTimeout(resolve, maxWaitMs)),
  ]);
}
