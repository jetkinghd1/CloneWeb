import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import {
  ClaimLoopController,
  CLAIM_LEASE_TTL_MS,
  CLAIM_LOOP_STALE_MS,
  CLAIM_WATCHDOG_MS,
  type ClaimLoopStorage,
} from "../client/src/claim-loop";
import { queueWatchdog } from "../client/src/clone-shared";
import {
  viewportAdmissionGate,
  viewportLockMismatchReason,
} from "../client/src/verification";
import { emulatorHostPage } from "../client/src/verification-probe";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

// ---------------------------------------------------------------------------
// WS-3 — the self-healing, leader-elected claim loop.
// Two simulated tabs share one storage (the lease) and one
// server queue (claims are atomic). Tab A's run #2 HANGS.
// ---------------------------------------------------------------------------

function fakeStorage(): ClaimLoopStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe("Build 77 WS-3 — claim loop self-healing + leader election", () => {
  test("the ruling's constants: renew cadence inside a 45s TTL, watchdog 30s, staleness 35s", () => {
    expect(CLAIM_LEASE_TTL_MS).toBe(45_000);
    expect(CLAIM_WATCHDOG_MS).toBe(30_000);
    expect(CLAIM_LOOP_STALE_MS).toBe(35_000);
  });

  test("two tabs: leader A hangs inside run #2 — the watchdog recovers and job #3 is claimed ≤ 35s after the stall threshold", async () => {
    const storage = fakeStorage();
    let now = 1_000_000;
    const queue = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const claims: { jobId: number; tab: string; at: number }[] = [];
    const claimFor =
      (tab: string) =>
      async (): Promise<{ id: number } | null> => {
        const job = queue.shift() ?? null;
        if (job) claims.push({ jobId: job.id, tab, at: now });
        return job;
      };
    const tabA = new ClaimLoopController<{ id: number }>({
      tabId: "tab-A",
      machineId: "machine-1",
      storage,
      now: () => now,
      claim: claimFor("A"),
      run: async (job) => {
        if (job.id === 2) {
          // The wedge: a run that never settles.
          await new Promise<void>(() => {});
        }
      },
    });
    const tabB = new ClaimLoopController<{ id: number }>({
      tabId: "tab-B",
      machineId: "machine-2",
      storage,
      now: () => now,
      claim: claimFor("B"),
      run: async () => {},
    });

    await tabA.tick(); // claims + runs job 1 cleanly
    expect(claims).toEqual([{ jobId: 1, tab: "A", at: 1_000_000 }]);
    expect(tabA.isLeader()).toBe(true);

    // B is standby while A's lease is live: it must not claim.
    await tabB.tick();
    expect(claims.length).toBe(1);
    expect(tabB.isLeader()).toBe(false);

    // A claims job 2 and wedges inside the run (never awaited).
    const stallStart = now;
    void tabA.tick();
    // Let the claim half of the cycle land.
    await new Promise((r) => setTimeout(r, 10));
    expect(claims.map((c) => c.jobId)).toEqual([1, 2]);

    // The heartbeat is frozen while A is wedged. Advance past
    // the staleness threshold; B's watchdog fires (its 30s
    // cadence lands it at the first cycle after 35s).
    now = stallStart + CLAIM_LOOP_STALE_MS + 1;
    const recovered = await tabB.watchdog();
    expect(recovered).toBe(true);
    expect(tabB.isLeader()).toBe(true);
    const job3 = claims.find((c) => c.jobId === 3);
    expect(job3?.tab).toBe("B");
    expect((job3?.at ?? Infinity) - stallStart).toBeLessThanOrEqual(
      CLAIM_LOOP_STALE_MS + 1,
    );

    // The queue watchdog's claim_loop_silent alarm cannot
    // fire for job 3: it left the queued state within the
    // recovery window, long before the 120s alarm threshold.
    const alarm = queueWatchdog({
      jobs: [{ id: 3, state: "claimed", createdAtMs: stallStart }],
      presenceReady: true,
      claimBlockedReason: "",
      nowMs: stallStart + 120_000,
    });
    expect(alarm).toBeNull();
  });

  test("self-healing in one tab: a throwing run and a throwing claim never exit the loop", async () => {
    const storage = fakeStorage();
    let now = 5_000_000;
    const queue = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const errors: string[] = [];
    let claimCalls = 0;
    const tab = new ClaimLoopController<{ id: number }>({
      tabId: "tab-solo",
      machineId: "machine-1",
      storage,
      now: () => now,
      claim: async () => {
        claimCalls += 1;
        if (claimCalls === 3) throw new Error("claim transport down");
        return queue.shift() ?? null;
      },
      run: async (job) => {
        if (job.id === 1) throw new Error("run exploded");
      },
      onError: (phase) => {
        errors.push(phase);
      },
    });
    await tab.tick(); // job 1: run throws — contained
    expect(errors).toEqual(["run"]);
    await tab.tick(); // job 2: clean
    await tab.tick(); // claim throws — contained
    expect(errors).toEqual(["run", "claim"]);
    now += 1;
    await tab.tick(); // job 3: the loop is alive and claims it
    expect(queue.length).toBe(0);
    expect(tab.isRunning()).toBe(false);
  });

  test("production wiring: App runs its claim poll inside the controller; the editor guards an escaping rejection", () => {
    const app = read("client/src/App.tsx");
    expect(app).toContain("new ClaimLoopController");
    expect(app).toContain("controller.watchdog()");
    expect(app).toContain("CLAIM_LOOP_TICK_MS");
    const editor = read("client/src/editor.tsx");
    expect(editor).toContain("run_exception");
    expect(editor).toContain("outcomeSeen");
  });
});

// ---------------------------------------------------------------------------
// WS-4 — the viewport lock: structural frame + admission gate.
// ---------------------------------------------------------------------------

describe("Build 77 WS-4 — viewport admission gate", () => {
  test("host 2560 + capture 1454: telemetry at 1454 is admitted", () => {
    const gate = viewportAdmissionGate({
      targetW: 1454,
      telemetry: { viewport: { w: 1454, h: 900, hostW: 2560 } },
    });
    expect(gate.ok).toBe(true);
  });

  test("a frame forced to 1900 aborts INFRA_ABORTED before any check, with the ruling's payload", () => {
    const gate = viewportAdmissionGate({
      targetW: 1454,
      telemetry: { viewport: { w: 1900, h: 900, hostW: 2560 } },
    });
    expect(gate.ok).toBe(false);
    if (!gate.ok) {
      expect(gate.status).toBe("INFRA_ABORTED");
      expect(gate.code).toBe("VIEWPORT_LOCK_MISMATCH");
      expect(gate.expected).toBe(1454);
      expect(gate.actual).toBe(1900);
      expect(gate.hostInnerWidth).toBe(2560);
      expect(viewportLockMismatchReason(gate)).toContain(
        "infra_aborted: VIEWPORT_LOCK_MISMATCH",
      );
    }
  });

  test("no captured viewport target aborts too — full-bleed measurement is never admitted", () => {
    const gate = viewportAdmissionGate({
      targetW: null,
      telemetry: { viewport: { w: 2560, h: 1200, hostW: 2560 } },
    });
    expect(gate.ok).toBe(false);
  });

  test("the runner consults the gate BEFORE computing the report, and refuses a missing target before pushing", () => {
    const editor = read("client/src/editor.tsx");
    const gateAt = editor.indexOf("viewportAdmissionGate({");
    const reportAt = editor.indexOf(
      "const report = computeVerificationReport({",
      gateAt,
    );
    expect(gateAt).toBeGreaterThan(0);
    expect(reportAt).toBeGreaterThan(gateAt);
    expect(editor).toContain("VIEWPORT_LOCK_MISMATCH");
    // The probe posts the host width for the payload.
    const probe = read("client/src/verification-probe.ts");
    expect(probe).toContain("hostW");
  });

  test("the emulator host locks the frame at the captured size inside a 2560px host (real Chromium)", async () => {
    const host = emulatorHostPage(1454, 900);
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/pkg/index.html") {
          return new Response(
            "<!doctype html><html><body>pkg</body></html>",
            { headers: { "content-type": "text/html" } },
          );
        }
        return new Response(host, {
          headers: { "content-type": "text/html" },
        });
      },
    });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({
        viewport: { width: 2560, height: 1200 },
      });
      await page.goto(`http://127.0.0.1:${server.port}/index.html`);
      const frame = page.frameLocator("#csp-verify-frame");
      await frame.locator("body").waitFor({ timeout: 15_000 });
      // The fit loop compensates the frame's scrollbar delta
      // until the INNER width equals the target within 1px;
      // poll for convergence.
      let inner = 0;
      for (let i = 0; i < 40; i += 1) {
        inner = await page.evaluate(() => {
          const f = document.getElementById(
            "csp-verify-frame",
          ) as HTMLIFrameElement | null;
          return f?.contentWindow?.innerWidth ?? 0;
        });
        if (Math.abs(inner - 1454) <= 2) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      expect(Math.abs(inner - 1454)).toBeLessThanOrEqual(2);
    } finally {
      await browser.close();
      server.stop(true);
    }
  }, 60_000);
});
