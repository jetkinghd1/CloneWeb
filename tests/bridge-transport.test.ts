// Bridge transport chain (2026-11-28): Direct fetch → Companion
// relay → specific failure code. The shell CSP failure cannot be
// reproduced in a sandbox (its origin is local), so the chain is
// pinned here with a fake Companion channel that plays the
// service worker + bridge session protocol in memory.
import { describe, expect, test } from "bun:test";
import { bytesToBase64 } from "../client/src/local-client";

const base64ToBytes = (b64: string) =>
  new Uint8Array(Buffer.from(b64, "base64"));
import {
  bridgeCall,
  uploadFilesViaCompanion,
  windowCompanionChannel,
  BRIDGE_CHUNK_BYTES,
  type CompanionChannel,
  type CompanionReply,
} from "../client/src/bridge-transport";
import {
  checkBridgeCapabilities,
  fetchBridgeTelemetry,
  pushVerificationToBridge,
  unverifiedReasonForBridgeFailure,
  computeVerificationReport,
  type VerificationExpectation,
} from "../client/src/verification";

const BASE = "http://127.0.0.1:4173";
const throwingFetch = (async () => {
  throw new TypeError("Failed to fetch");
}) as never;

/** In-memory stand-in for the Companion SW + bridge pair. */
class FakeCompanion implements CompanionChannel {
  calls: { command: string; seq?: number }[] = [];
  plan = new Map<number, { path: string; offset: number; size: number }>();
  held = new Map<number, Uint8Array>();
  assembled = new Map<string, Uint8Array>();
  bridgeDown = false;
  dropAckForSeqOnce = -1;
  private dropped = new Set<number>();
  statusDown = false;
  healthBody = {
    ok: true,
    app: "clone-studio-preview-bridge",
    version: 2,
    capabilities: ["preview", "verify", "telemetry", "manifest"],
  };

  async request(
    command: string,
    payload?: Record<string, unknown>,
  ): Promise<CompanionReply> {
    const p = payload ?? {};
    this.calls.push({ command, seq: p.seq as number | undefined });
    if (this.bridgeDown) return { ok: false, error: "bridge_down" };
    switch (command) {
      case "bridge:health":
        return { ok: true, status: 200, body: this.healthBody };
      case "bridge:ping":
        return { ok: true, status: 200, body: { ok: true } };
      case "bridge:telemetry":
        return {
          ok: true,
          status: 200,
          body: {
            ok: true,
            runId: p.runId,
            telemetry: { images: { total: 3, broken: [] } },
          },
        };
      case "bridge:session_start": {
        this.plan.clear();
        this.held.clear();
        for (const c of p.chunks as {
          seq: number;
          path: string;
          offset: number;
          size: number;
        }[]) {
          this.plan.set(c.seq, c);
        }
        return { ok: true, status: 200, body: { ok: true, received: [] } };
      }
      case "bridge:upload_chunk": {
        const seq = p.seq as number;
        this.held.set(seq, base64ToBytes(p.base64 as string));
        if (seq === this.dropAckForSeqOnce && !this.dropped.has(seq)) {
          this.dropped.add(seq);
          return { ok: false, error: "timeout" }; // ack lost, chunk held
        }
        return { ok: true, status: 200, body: { ok: true, seq } };
      }
      case "bridge:session_status": {
        if (this.statusDown) return { ok: false, error: "timeout" };
        return {
          ok: true,
          status: 200,
          body: { ok: true, received: [...this.held.keys()].sort() },
        };
      }
      case "bridge:session_commit": {
        const byPath = new Map<string, { offset: number; data: Uint8Array }[]>();
        for (const [seq, meta] of this.plan) {
          const arr = byPath.get(meta.path) ?? [];
          arr.push({ offset: meta.offset, data: this.held.get(seq)! });
          byPath.set(meta.path, arr);
        }
        for (const [path, parts] of byPath) {
          parts.sort((a, b) => a.offset - b.offset);
          const total = parts.reduce((n, x) => n + x.data.length, 0);
          const out = new Uint8Array(total);
          let at = 0;
          for (const part of parts) {
            out.set(part.data, at);
            at += part.data.length;
          }
          this.assembled.set(path, out);
        }
        return {
          ok: true,
          status: 200,
          body: { ok: true, url: `${BASE}/verify/?run=x` },
        };
      }
      default:
        return { ok: false, error: "unknown_command" };
    }
  }
}

describe("bridgeCall — chain order + failure codes", () => {
  test("direct success never touches the Companion", async () => {
    const companion = new FakeCompanion();
    const r = await bridgeCall({
      base: BASE,
      path: "/health",
      command: "bridge:health",
      deps: {
        fetchImpl: (async () =>
          ({
            ok: true,
            status: 200,
            json: async () => ({ ok: true }),
          }) as Response) as never,
        companion,
      },
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.via).toBe("direct");
    expect(companion.calls.length).toBe(0);
  });

  test("direct refused + Companion answers → via companion", async () => {
    const companion = new FakeCompanion();
    const r = await bridgeCall({
      base: BASE,
      path: "/health",
      command: "bridge:health",
      deps: { fetchImpl: throwingFetch, companion },
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.via).toBe("companion");
      expect((r.body as { version?: number }).version).toBe(2);
    }
  });

  test("Companion reports the bridge down → BRIDGE_NOT_RUNNING", async () => {
    const companion = new FakeCompanion();
    companion.bridgeDown = true;
    const r = await bridgeCall({
      base: BASE,
      path: "/health",
      command: "bridge:health",
      deps: { fetchImpl: throwingFetch, companion },
    });
    expect(r).toEqual({
      ok: false,
      code: "BRIDGE_NOT_RUNNING",
      via: "companion",
    });
  });

  test("no Companion at all → CSP_BLOCKED_NO_COMPANION", async () => {
    const r = await bridgeCall({
      base: BASE,
      path: "/health",
      command: "bridge:health",
      deps: { fetchImpl: throwingFetch, companion: null },
    });
    expect(r).toEqual({
      ok: false,
      code: "CSP_BLOCKED_NO_COMPANION",
      via: null,
    });
  });

  test("Companion silent (timeout) → CSP_BLOCKED_NO_COMPANION", async () => {
    const silent: CompanionChannel = {
      request: async () => ({ ok: false, error: "timeout" }),
    };
    const r = await bridgeCall({
      base: BASE,
      path: "/health",
      command: "bridge:health",
      deps: { fetchImpl: throwingFetch, companion: silent },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("CSP_BLOCKED_NO_COMPANION");
  });
});

describe("uploadFilesViaCompanion — session protocol", () => {
  test("a multi-chunk file round-trips byte-exact, stop-and-wait in seq order", async () => {
    const companion = new FakeCompanion();
    const big = new Uint8Array(BRIDGE_CHUNK_BYTES + 12345);
    for (let i = 0; i < big.length; i += 1) big[i] = i % 251;
    const small = new TextEncoder().encode("<html>probe</html>");
    const r = await uploadFilesViaCompanion({
      files: [
        { path: "index.html", data: small },
        { path: "blobs/big.mp4", data: big },
      ],
      kind: "verify",
      runId: "run-1",
      companion,
    });
    expect(r.ok).toBe(true);
    expect(companion.assembled.get("blobs/big.mp4")).toEqual(big);
    expect(companion.assembled.get("index.html")).toEqual(small);
    const chunkSeqs = companion.calls
      .filter((c) => c.command === "bridge:upload_chunk")
      .map((c) => c.seq);
    expect(chunkSeqs).toEqual([0, 1, 2]);
    expect(companion.calls[0]!.command).toBe("bridge:session_start");
    expect(companion.calls[companion.calls.length - 1]!.command).toBe(
      "bridge:session_commit",
    );
  });

  test("a lost ack resumes from the bridge's received list — the held chunk is NOT resent", async () => {
    const companion = new FakeCompanion();
    companion.dropAckForSeqOnce = 0;
    const data = new TextEncoder().encode("x".repeat(100));
    const r = await uploadFilesViaCompanion({
      files: [{ path: "index.html", data }],
      kind: "preview",
      companion,
    });
    expect(r.ok).toBe(true);
    const sends = companion.calls.filter(
      (c) => c.command === "bridge:upload_chunk" && c.seq === 0,
    );
    expect(sends.length).toBe(1);
    expect(
      companion.calls.some((c) => c.command === "bridge:session_status"),
    ).toBe(true);
  });

  test("chunk lost AND status unreachable → BRIDGE_TRANSPORT_INTERRUPTED", async () => {
    const companion = new FakeCompanion();
    companion.dropAckForSeqOnce = 0;
    companion.statusDown = true;
    // Status down also hides the held chunk: simulate by clearing.
    const origStatus = companion.request.bind(companion);
    companion.request = async (command, payload) => {
      if (command === "bridge:session_status") {
        return { ok: false, error: "timeout" };
      }
      return origStatus(command, payload);
    };
    const r = await uploadFilesViaCompanion({
      files: [{ path: "index.html", data: new Uint8Array(10) }],
      kind: "verify",
      companion,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("BRIDGE_TRANSPORT_INTERRUPTED");
  });

  test("bridge down at session start → BRIDGE_NOT_RUNNING", async () => {
    const companion = new FakeCompanion();
    companion.bridgeDown = true;
    const r = await uploadFilesViaCompanion({
      files: [{ path: "index.html", data: new Uint8Array(3) }],
      kind: "verify",
      companion,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("BRIDGE_NOT_RUNNING");
  });
});

describe("verification flows ride the chain", () => {
  test("checkBridgeCapabilities via Companion reports via + no reason", async () => {
    const caps = await checkBridgeCapabilities(
      BASE,
      100,
      throwingFetch,
      new FakeCompanion(),
    );
    expect(caps.online).toBe(true);
    expect(caps.via).toBe("companion");
    expect(caps.unreachableReason).toBeNull();
    expect(caps.verify).toBe(true);
  });

  test("checkBridgeCapabilities with a down bridge names BRIDGE_NOT_RUNNING", async () => {
    const companion = new FakeCompanion();
    companion.bridgeDown = true;
    const caps = await checkBridgeCapabilities(
      BASE,
      100,
      throwingFetch,
      companion,
    );
    expect(caps.online).toBe(false);
    expect(caps.unreachableReason).toBe("BRIDGE_NOT_RUNNING");
  });

  test("fetchBridgeTelemetry falls back to the Companion", async () => {
    const got = await fetchBridgeTelemetry(
      "run-9",
      BASE,
      throwingFetch,
      new FakeCompanion(),
    );
    expect(got?.images.total).toBe(3);
  });

  test("pushVerificationToBridge falls back to the session upload", async () => {
    const companion = new FakeCompanion();
    const res = await pushVerificationToBridge(
      [{ path: "index.html", data: new TextEncoder().encode("<html/>") }],
      "r1",
      BASE,
      throwingFetch,
      companion,
    );
    expect(res.ok).toBe(true);
    expect(companion.assembled.get("index.html")).toEqual(
      new TextEncoder().encode("<html/>"),
    );
  });

  test("report carries the specific transport reason, not bridge_offline", () => {
    const expected: VerificationExpectation = {
      currency: "USD",
      priceFormat: null,
      hasCountdown: false,
      countdownSlotOnly: false,
      hydrationRequired: false,
    };
    const r = computeVerificationReport({
      runId: "run-x",
      analysisId: null,
      sourceUrl: "https://example.com/p",
      bridgeOnline: false,
      bridgeUnreachableReason: unverifiedReasonForBridgeFailure(
        "CSP_BLOCKED_NO_COMPANION",
      ),
      telemetry: null,
      manifest: null,
      expected,
    });
    expect(r.checks.length).toBeGreaterThan(0);
    expect(
      r.checks.every((c) => c.reason === "csp_blocked_no_companion"),
    ).toBe(true);
    expect(unverifiedReasonForBridgeFailure(null)).toBe("bridge_offline");
    expect(unverifiedReasonForBridgeFailure("BRIDGE_NOT_RUNNING")).toBe(
      "bridge_not_running",
    );
  });

  test("base64 helpers round-trip (fake companion sanity)", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252]);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
  });
});

// Relay re-attachment (Companion 1.4.0): the window channel
// retries a timed-out request ONCE when the relay's
// CSP_RELAY_READY signal lands during the wait — the exact
// shape of "user updated the extension while a verification
// was trying to reach the bridge": the old relay never
// answers, the fresh one announces itself, the call completes
// without the user pressing anything.
class FakeWindow {
  listeners = new Set<(e: { source: unknown; data: unknown }) => void>();
  posted: { ns?: string; kind?: string; id?: string }[] = [];
  addEventListener(_t: string, fn: (e: { source: unknown; data: unknown }) => void) {
    this.listeners.add(fn);
  }
  removeEventListener(_t: string, fn: (e: { source: unknown; data: unknown }) => void) {
    this.listeners.delete(fn);
  }
  postMessage(data: { ns?: string; kind?: string; id?: string }) {
    this.posted.push(data);
  }
  emit(data: unknown) {
    const ev = { source: this, data };
    for (const fn of [...this.listeners]) fn(ev);
  }
}

describe("window companion channel — relay re-attachment retry", () => {
  test("READY during the wait → one retry, answered by the fresh relay", async () => {
    const fw = new FakeWindow();
    (globalThis as { window?: unknown }).window = fw;
    // Deterministic choreography (Build 54, A3 — second
    // flake of the fixed-sleep version): poll on CONDITIONS
    // with generous deadlines instead of sleeping fixed
    // milliseconds against a short request timeout. The
    // first request's 300ms window only has to contain the
    // READY emit, which now fires immediately after the
    // first post is observed.
    const until = async (cond: () => boolean, ms: number) => {
      const t0 = Date.now();
      while (!cond()) {
        if (Date.now() - t0 > ms) throw new Error("condition not met in time");
        await new Promise((r) => setTimeout(r, 5));
      }
    };
    try {
      const p = windowCompanionChannel.request("bridge:health", {}, 300);
      await until(() => fw.posted.length === 1, 2000);
      fw.emit({
        ns: "clone-studio-bridge-relay",
        kind: "CSP_RELAY_READY",
        version: "1.4.0",
      });
      // The retry posts when the first request times out
      // (~300ms) and sees the READY that landed in its wait.
      await until(() => fw.posted.length === 2, 3000);
      expect(fw.posted.length).toBe(2);
      const second = fw.posted[1]!;
      fw.emit({
        ns: "clone-studio-bridge-relay",
        kind: "response",
        id: second.id,
        result: { ok: true, status: 200, body: { ok: true } },
      });
      const res = await p;
      expect(res.ok).toBe(true);
      expect(res.status).toBe(200);
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  }, 30_000);

  test("no READY → a timed-out request is NOT retried", async () => {
    const fw = new FakeWindow();
    (globalThis as { window?: unknown }).window = fw;
    try {
      const res = await windowCompanionChannel.request(
        "bridge:health",
        {},
        150,
      );
      expect(res.ok).toBe(false);
      expect(res.error).toBe("timeout");
      // A buggy retry would post immediately at the timeout;
      // watch long enough to catch one, asserting none comes.
      const t0 = Date.now();
      while (Date.now() - t0 < 400) {
        expect(fw.posted.length).toBe(1);
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(fw.posted.length).toBe(1);
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });
});
