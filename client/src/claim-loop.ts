// Build 77 (WS-3, Gemini ruling 2026-12-10): the verification
// claim loop as a self-healing, leader-elected controller.
//
// The asymmetry this closes: capture jobs are short and
// detached, but a verification run is a long in-tab job — one
// unguarded rejection (or a hang, or an editor unmount) wedged
// the loop while tab presence stayed alive, so the queue
// watchdog could only NAME the stall
// (queue_unclaimed:claim_loop_silent) and jobs expired
// unclaimed behind a run nobody was supervising.
//
// The controller owns the loop at the APP ROOT:
// - every claim + run cycle is wrapped in try/catch/finally —
//   an exception in one run can never exit the loop;
// - leadership is a cross-tab lease in shared storage
//   {holderTabId, machineId, leaseUntilMs, lastLoopTickMs},
//   renewed on a 10s tick with a 45s TTL; standby tabs do not
//   claim while a live leader holds the lease;
// - the heartbeat (lastLoopTickMs) advances only on cycles
//   that are not blocked inside a run, so a wedged run makes
//   the leader look silent within one tick;
// - a separate watchdog (30s cadence) force-takes-over when
//   the heartbeat is stale (> 35s): the standby claims the
//   next job itself, and a wedged leader abandons its wait
//   (the supervisor still owns the wedged job's verdict).
// Stall detection + recovery target: ≤ 1 watchdog cycle.

export interface ClaimLease {
  holderTabId: string;
  machineId: string;
  leaseUntilMs: number;
  lastLoopTickMs: number;
}

export const CLAIM_LEASE_KEY = "csp:claim-loop:lease:v1";
export const CLAIM_LEASE_TTL_MS = 45_000;
export const CLAIM_LOOP_TICK_MS = 10_000;
export const CLAIM_WATCHDOG_MS = 30_000;
export const CLAIM_LOOP_STALE_MS = 35_000;

export interface ClaimLoopStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function readClaimLease(
  storage: ClaimLoopStorage,
): ClaimLease | null {
  try {
    const raw = storage.getItem(CLAIM_LEASE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ClaimLease>;
    if (
      typeof parsed.holderTabId !== "string" ||
      typeof parsed.machineId !== "string" ||
      typeof parsed.leaseUntilMs !== "number" ||
      typeof parsed.lastLoopTickMs !== "number"
    ) {
      return null;
    }
    return parsed as ClaimLease;
  } catch {
    return null;
  }
}

export function writeClaimLease(
  storage: ClaimLoopStorage,
  lease: ClaimLease,
): void {
  try {
    storage.setItem(CLAIM_LEASE_KEY, JSON.stringify(lease));
  } catch {
    // Storage unavailable (private mode, quota) — the loop
    // degrades to single-tab behaviour rather than dying.
  }
}

export interface ClaimLoopDeps<J> {
  tabId: string;
  machineId: string;
  storage: ClaimLoopStorage;
  channel?: { postMessage: (msg: unknown) => void } | null;
  now: () => number;
  /** Claim the next queued job (server claim is atomic).
   *  Returns the job, or null when the queue is empty or a
   *  local gate says wait. May throw — the loop contains it. */
  claim: () => Promise<J | null>;
  /** Run one claimed job to its settle. May throw or hang —
   *  the loop contains a throw; a hang is abandoned by the
   *  watchdog path (the job's own supervisor still owns its
   *  terminal decision). */
  run: (job: J) => Promise<void>;
  onError?: (phase: "claim" | "run", err: unknown) => void;
}

export class ClaimLoopController<J> {
  private readonly deps: ClaimLoopDeps<J>;
  private running = false;
  private runGeneration = 0;
  private leader = false;

  constructor(deps: ClaimLoopDeps<J>) {
    this.deps = deps;
  }

  isLeader(): boolean {
    return this.leader;
  }

  isRunning(): boolean {
    return this.running;
  }

  private writeLease(lastLoopTickMs: number, now: number): void {
    writeClaimLease(this.deps.storage, {
      holderTabId: this.deps.tabId,
      machineId: this.deps.machineId,
      leaseUntilMs: now + CLAIM_LEASE_TTL_MS,
      lastLoopTickMs,
    });
  }

  /** One loop cycle. Never throws. */
  async tick(): Promise<void> {
    const now = this.deps.now();
    try {
      const lease = readClaimLease(this.deps.storage);
      if (
        !lease ||
        lease.holderTabId === this.deps.tabId ||
        now > lease.leaseUntilMs
      ) {
        this.leader = true;
        // Renew the lease; the heartbeat only advances on a
        // cycle that is not blocked inside a run.
        this.writeLease(
          this.running ? (lease?.lastLoopTickMs ?? now) : now,
          now,
        );
      } else {
        this.leader = false;
        return;
      }
      if (this.running) return;
      const generation = ++this.runGeneration;
      this.running = true;
      let phase: "claim" | "run" = "claim";
      try {
        const job = await this.deps.claim();
        if (job != null) {
          phase = "run";
          await this.deps.run(job);
        }
      } catch (err) {
        try {
          this.deps.onError?.(phase, err);
        } catch {
          // The error hook must not kill the loop either.
        }
      } finally {
        // A watchdog abandon (generation bump) supersedes
        // this cycle — its finally must not clear the new
        // cycle's running flag or heartbeat.
        if (this.runGeneration === generation) {
          this.running = false;
          this.writeLease(this.deps.now(), this.deps.now());
        }
      }
    } catch {
      // The loop itself never throws: a storage or clock
      // failure leaves the next tick to retry.
    }
  }

  /** One watchdog cycle (30s cadence). Never throws.
   *  Returns true when it forced a recovery. */
  async watchdog(): Promise<boolean> {
    try {
      const now = this.deps.now();
      const lease = readClaimLease(this.deps.storage);
      if (!lease) return false;
      const staleMs = now - lease.lastLoopTickMs;
      if (staleMs <= CLAIM_LOOP_STALE_MS) return false;
      if (lease.holderTabId !== this.deps.tabId) {
        // Force takeover: the leader's loop is silent (a
        // wedged run, a dead interval, a frozen tab). Claim
        // the lease and run a cycle immediately — the next
        // queued job is claimed within this watchdog cycle,
        // not after the wedged job's supervisor deadlines.
        this.writeLease(now, now);
        this.leader = true;
        try {
          this.deps.channel?.postMessage({
            type: "csp-claim-takeover",
            tabId: this.deps.tabId,
          });
        } catch {
          // The lease is the authority; the channel is only
          // a speed-up hint for the old leader to stand down.
        }
        await this.tick();
        return true;
      }
      if (this.running) {
        // Own loop is wedged inside a run: abandon the wait
        // (the job's supervisor still owns its terminal
        // decision) and re-arm the claim cycle now.
        this.runGeneration += 1;
        this.running = false;
        await this.tick();
        return true;
      }
      // Own heartbeat stale while idle: the interval died —
      // re-arm with an immediate cycle.
      await this.tick();
      return true;
    } catch {
      return false;
    }
  }
}
