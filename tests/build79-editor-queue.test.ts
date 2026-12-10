import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

// ---------------------------------------------------------------------------
// Build 79 extension — editor-open hang + verification queue
// freeze (stamp 78 live, 2026-12-10 17:12 +07, user
// screenshots): opening draft 266's editor stuck forever on
// "Đang đẩy bản clone lên cầu nối…" while a verification ran;
// job 160 claimed then expired report-less (+606s claim-TTL
// sweep, empty fail_reason), 161 editor_not_open, 162–166
// queued unclaimed long after both expired.
//
// One family: unbounded waits with no reclaim.
//  1. pushCanvasPackage's direct bridge POST had no timeout —
//     a stalled bridge hung the editor indefinitely; the
//     Companion fallback only ran on rejection, never on hang.
//  2. The work arbiter's waiters queued forever behind a
//     holder that never releases; poll() parked inside the
//     claim callback awaiting it, leaking claimGateRef — the
//     WS-3 watchdog recovered the loop but poll() stood down
//     on the leaked gate forever.
//  3. Supervisor settle calls swallowed errors and cleared
//     the watch anyway — a failed settle became a silent
//     claim-TTL expiry.
// ---------------------------------------------------------------------------

describe("Build 79 ext — no unbounded wait owns the editor or the queue", () => {
  test("arbiter: a hung holder is reclaimed after the stale bound; the next job proceeds", async () => {
    const { acquireWork, workSnapshot, ARBITER_STALE_HOLDER_MS } =
      await import("../client/src/work-arbiter");
    expect(ARBITER_STALE_HOLDER_MS).toBeGreaterThan(510_000);
    const releaseHung = await acquireWork("verification", {
      staleHolderMs: 60,
    });
    expect(workSnapshot().active).toBe("verification");
    // The hung run never releases. The next claim's acquire
    // must still be granted once the holder is stale.
    const started = Date.now();
    const releaseNext = await acquireWork("verification", {
      staleHolderMs: 60,
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(50);
    expect(workSnapshot().active).toBe("verification");
    // The stale holder's late release must not free the new
    // holder (token guard).
    releaseHung();
    expect(workSnapshot().active).toBe("verification");
    releaseNext();
    expect(workSnapshot().active).toBeNull();
  });

  test("arbiter: a live holder inside the bound is never reclaimed", async () => {
    const { acquireWork, workSnapshot } = await import(
      "../client/src/work-arbiter"
    );
    const release = await acquireWork("pipeline", { staleHolderMs: 5_000 });
    let granted = false;
    const pending = acquireWork("verification", {
      staleHolderMs: 5_000,
    }).then((rel) => {
      granted = true;
      return rel;
    });
    await new Promise((r) => setTimeout(r, 120));
    expect(granted).toBe(false);
    expect(workSnapshot().waiting).toEqual(["verification"]);
    release();
    const rel2 = await pending;
    expect(granted).toBe(true);
    rel2();
  });

  test("canvas push: a stalled bridge POST aborts and falls to the Companion lane", async () => {
    const { pushCanvasPackage } = await import(
      "../client/src/canvas-bridge"
    );
    const realFetch = globalThis.fetch;
    let fetchAborted = false;
    globalThis.fetch = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          fetchAborted = true;
          reject(new Error("aborted"));
        });
      })) as typeof fetch;
    try {
      const companion = {
        request: async (command: string) => {
          if (command === "bridge:session_start")
            return { ok: true, status: 200, body: {} };
          if (command === "bridge:upload_chunk")
            return { ok: true, status: 200, body: {} };
          if (command === "bridge:session_commit")
            return { ok: true, status: 200, body: { ok: true } };
          return { ok: true, status: 200, body: {} };
        },
      };
      const started = Date.now();
      const r = await pushCanvasPackage(
        [{ path: "index.html", data: new TextEncoder().encode("<p>x</p>") }],
        {
          canvasId: "test",
          base: "http://127.0.0.1:4173",
          companion: companion as never,
          directTimeoutMs: 80,
        },
      );
      expect(fetchAborted).toBe(true);
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(r.ok).toBe(true);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("canvas bridge: every direct fetch is abort-bounded", () => {
    const src = read("client/src/canvas-bridge.ts");
    // The three shell-side direct fetches (push / state /
    // events) ride the bounded helper; no raw unbounded
    // fetch remains outside the serialized overlay script.
    expect(src).toContain("boundedBridgeFetch");
    const shellSide = src.slice(src.indexOf("export async function pushCanvasPackage"));
    expect(shellSide).not.toContain("await fetch(");
  });

  test("claim poll: arbiter wait and claim call are bounded; the gate cannot leak", () => {
    const app = read("client/src/App.tsx");
    expect(app).toContain("CLAIM_ACQUIRE_WAIT_MS");
    expect(app).toContain("CLAIM_CALL_TIMEOUT_MS");
    // Standing down releases the gate for the next tick.
    const pollRegion = app.slice(
      app.indexOf("const poll = async () => {"),
      app.indexOf("const controller = new ClaimLoopController"),
    );
    expect(pollRegion).toContain("claimGateRef.current = false");
  });

  test("supervisor: watch and gate survive a failed settle until terminal", () => {
    const app = read("client/src/App.tsx");
    const supRegion = app.slice(
      app.indexOf("// Supervisor: every 30s"),
      app.indexOf("useEffect(() => {\n    if (autoVerifyJob"),
    );
    // The settle result is checked; clearing happens only on
    // success or a terminal read — never unconditionally
    // after a swallowed failure.
    expect(supRegion).toContain("settled");
    expect(supRegion).not.toContain('.catch(() => {});\n          }\n          autoJobWatchRef.current = null;');
  });
});
