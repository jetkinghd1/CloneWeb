// Bridge transport — Direct fetch → Companion relay → honest
// failure code (auto-verification transport, 2026-11-28).
//
// Why this layer exists: inside the Muse app shell, the page's
// CSP (connect-src) refuses every fetch to the Local Preview
// bridge at http://127.0.0.1:4173 BEFORE it leaves the page
// (console: "Refused to connect because it violates the
// document's Content Security Policy") — the bridge never sees
// the request, so no bridge-side header can fix it. The Chrome
// Companion's service worker lives OUTSIDE the page CSP and
// holds host_permissions for the bridge, so the page asks the
// Companion (window.postMessage → relay content script →
// service worker) to place the call instead.
//
// Chain: (1) direct fetch — works when the app runs outside the
// shell; (2) Companion relay — the shell route; (3) a SPECIFIC
// failure code, never a lumped "bridge not running":
//   CSP_BLOCKED_NO_COMPANION    direct blocked + no Companion
//   BRIDGE_NOT_RUNNING          Companion reached, bridge down
//   BRIDGE_UPLOAD_FAILED        bridge refused the upload
//   BRIDGE_TRANSPORT_INTERRUPTED the relay died mid-upload
import { bytesToBase64 } from "@hatch/space-sdk/client";

export type BridgeFailureCode =
  | "CSP_BLOCKED_NO_COMPANION"
  | "BRIDGE_NOT_RUNNING"
  | "BRIDGE_UPLOAD_FAILED"
  | "BRIDGE_TRANSPORT_INTERRUPTED";

export type BridgeCallResult =
  | { ok: true; status: number; body: unknown; via: "direct" | "companion" }
  | { ok: false; code: BridgeFailureCode; via: "companion" | null };

export interface CompanionReply {
  ok: boolean;
  status?: number;
  body?: unknown;
  error?: string;
}

export interface CompanionChannel {
  request(
    command: string,
    payload?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<CompanionReply>;
}

// ---------------------------------------------------------------------
// Default Companion channel: window.postMessage to the relay
// content script. The app document sits in a sandboxed iframe
// (origin "null"), so messages use targetOrigin "*" and are
// matched by namespace + request id + event.source === window.
// ---------------------------------------------------------------------

const RELAY_NS = "clone-studio-bridge-relay";
let relaySeq = 0;

// Relay (re)attachment signal (Companion 1.4.0): the relay
// posts CSP_RELAY_READY every time it (re)injects into the tab
// — first install, an extension update (the service worker
// re-injects it into open tabs, no manual F5), or a manual
// re-injection. The channel tracks the latest signal: a
// request that times out while a READY arrived during its
// wait was waiting on a dead or absent old relay, so it is
// retried ONCE against the fresh relay instead of failing
// with "no companion".
// A monotonic SEQUENCE, never a wall-clock comparison
// (Build 54, A3: Date.now() granularity in some runtimes
// makes a READY that lands in the same tick as the
// request's start compare EQUAL to the start, so a strict
// > timestamp check dropped the retry at random — the
// true mechanism behind the relay-retry flake).
let relayReadySeq = 0;
let relayReadyBoundWindow: unknown = null;
const relayReadyListeners = new Set<(version: string) => void>();

function onRelayReadyMessage(event: MessageEvent) {
  if (typeof window === "undefined" || event.source !== window) return;
  const d = event.data as {
    ns?: string;
    kind?: string;
    version?: string;
  } | null;
  if (!d || d.ns !== RELAY_NS || d.kind !== "CSP_RELAY_READY") return;
  relayReadySeq += 1;
  for (const l of [...relayReadyListeners]) {
    try {
      l(d.version ?? "");
    } catch {
      // A listener's failure never breaks the channel.
    }
  }
}

function ensureRelayReadyTracking() {
  if (typeof window === "undefined") return;
  // Bind to the CURRENT window, and RE-bind when it changes
  // (Build 54, A3: the bind-once version kept the tracker on
  // whichever window existed at first use — a replaced
  // window's READY signals never arrived, so the retry
  // silently never fired; the flake was this mechanism, not
  // test timing). In production the window is stable per
  // document, so this still binds exactly once there.
  if (relayReadyBoundWindow === window) return;
  relayReadyBoundWindow = window;
  window.addEventListener("message", onRelayReadyMessage);
}

/** Subscribe to the relay's (re)attachment signal. Returns the
 *  unsubscribe function. */
export function onCompanionRelayReady(
  listener: (version: string) => void,
): () => void {
  ensureRelayReadyTracking();
  relayReadyListeners.add(listener);
  return () => {
    relayReadyListeners.delete(listener);
  };
}

function relayRequestOnce(
  command: string,
  payload: Record<string, unknown> | undefined,
  timeoutMs: number,
): Promise<CompanionReply> {
  return new Promise<CompanionReply>((resolve) => {
    if (typeof window === "undefined") {
      resolve({ ok: false, error: "no_window" });
      return;
    }
    relaySeq += 1;
    const id = `relay-${Date.now().toString(36)}-${relaySeq}`;
    let done = false;
    const finish = (r: CompanionReply) => {
      if (done) return;
      done = true;
      window.removeEventListener("message", onMsg);
      clearTimeout(timer);
      resolve(r);
    };
    const onMsg = (event: MessageEvent) => {
      if (event.source !== window) return;
      const d = event.data as {
        ns?: string;
        kind?: string;
        id?: string;
        result?: CompanionReply;
      } | null;
      if (!d || d.ns !== RELAY_NS || d.kind !== "response" || d.id !== id) {
        return;
      }
      finish(d.result ?? { ok: false, error: "empty_reply" });
    };
    const timer = setTimeout(
      () => finish({ ok: false, error: "timeout" }),
      timeoutMs,
    );
    window.addEventListener("message", onMsg);
    window.postMessage(
      { ns: RELAY_NS, kind: "request", id, command, payload: payload ?? {} },
      "*",
    );
  });
}

export const windowCompanionChannel: CompanionChannel = {
  async request(command, payload, timeoutMs = 6000) {
    ensureRelayReadyTracking();
    const readySeqAtStart = relayReadySeq;
    const first = await relayRequestOnce(command, payload, timeoutMs);
    if (first.error === "timeout" && relayReadySeq > readySeqAtStart) {
      // The relay (re)attached while this request was waiting
      // on its dead predecessor — one retry against the fresh
      // instance, then the result stands either way.
      return relayRequestOnce(command, payload, timeoutMs);
    }
    return first;
  },
};

/** Build 44 (presence handshake): ask the Companion, through
 *  the relay channel, for its own version — the extension
 *  manifest version reported by the service worker. Returns
 *  "" when no Companion answers: presence must be MEASURED
 *  at heartbeat time, never remembered from an unrelated
 *  flow (the pre-44 heartbeat read a sessionStorage key whose
 *  only writer was the editor's verification path, so every
 *  fresh tab reported "" and preflight failed forever). */
export async function probeCompanionVersion(
  channel: CompanionChannel,
  timeoutMs = 4000,
): Promise<string> {
  try {
    const r = await channel.request(
      "bridge:companion_info",
      {},
      timeoutMs,
    );
    if (!r.ok) return "";
    const body = r.body as { companionVersion?: string } | null;
    return typeof body?.companionVersion === "string"
      ? body.companionVersion
      : "";
  } catch {
    return "";
  }
}

/** The bridge's /health body names its release as `release`
 *  (bridge 2.x); older shapes used `buildId`. Read both —
 *  the pre-44 heartbeat read ONLY `buildId`, so
 *  bridgeBuildId was always "" against bridge 2.4. */
export function bridgeReleaseOf(body: unknown): string {
  const b = body as { release?: string; buildId?: string } | null;
  if (!b) return "";
  if (typeof b.release === "string" && b.release) return b.release;
  if (typeof b.buildId === "string" && b.buildId) return b.buildId;
  return "";
}

export interface BridgeDeps {
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  /** Pass null to disable the Companion leg (tests, non-shell). */
  companion?: CompanionChannel | null;
}

const defaultFetch = (url: string, init?: RequestInit) => fetch(url, init);

function resolveCompanion(deps?: BridgeDeps): CompanionChannel | null {
  if (deps && "companion" in deps) return deps.companion ?? null;
  return windowCompanionChannel;
}

/** One bridge call through the chain. HTTP responses (any
 *  status) count as success at this layer — callers interpret
 *  status/body; only transport-level failures produce codes. */
export async function bridgeCall(opts: {
  base: string;
  path: string;
  command: string;
  payload?: Record<string, unknown>;
  timeoutMs?: number;
  deps?: BridgeDeps;
}): Promise<BridgeCallResult> {
  const fetchImpl = opts.deps?.fetchImpl ?? defaultFetch;
  const timeoutMs = opts.timeoutMs ?? 4000;
  // (1) Direct fetch.
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${opts.base}${opts.path}`, {
        signal: ctrl.signal,
      });
      const body = await res.json().catch(() => null);
      return { ok: true, status: res.status, body, via: "direct" };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Direct refused (CSP in the shell, or bridge down outside
    // it) — try the Companion relay before concluding anything.
  }
  // (2) Companion relay.
  const companion = resolveCompanion(opts.deps);
  if (!companion) {
    return { ok: false, code: "CSP_BLOCKED_NO_COMPANION", via: null };
  }
  const r = await companion.request(
    opts.command,
    opts.payload,
    Math.max(timeoutMs, 3000),
  );
  if (!r.ok) {
    if (r.error === "bridge_down") {
      return { ok: false, code: "BRIDGE_NOT_RUNNING", via: "companion" };
    }
    return { ok: false, code: "CSP_BLOCKED_NO_COMPANION", via: null };
  }
  return { ok: true, status: r.status ?? 200, body: r.body, via: "companion" };
}

// ---------------------------------------------------------------------
// Chunked upload through the Companion (session protocol on the
// bridge: start → stop-and-wait chunks → commit). The service
// worker never buffers the package — each chunk is one message,
// acked by the bridge only after it is written to disk. A lost
// ack triggers ONE status probe + resume from the bridge's own
// received list; a second failure is BRIDGE_TRANSPORT_INTERRUPTED.
// ---------------------------------------------------------------------

export const BRIDGE_CHUNK_BYTES = 512 * 1024;

export interface BridgeUploadFile {
  path: string;
  data: Uint8Array;
}

export async function uploadFilesViaCompanion(opts: {
  files: BridgeUploadFile[];
  kind: "verify" | "preview" | "canvas";
  runId?: string;
  /** Canvas sessions only: the bridge opens the canvas tab on
   *  commit ONLY when this is set — edit re-pushes must not spam
   *  tabs (the open canvas page polls state and reloads). */
  openTab?: boolean;
  companion: CompanionChannel;
  sessionId?: string;
}): Promise<BridgeCallResult> {
  const companion = opts.companion;
  const sessionId =
    opts.sessionId ??
    `sess-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
  // Chunk plan: global sequence numbers, per-file offsets.
  const plan: { seq: number; path: string; offset: number; size: number }[] =
    [];
  const slices: Uint8Array[] = [];
  for (const f of opts.files) {
    for (let off = 0; off < f.data.length; off += BRIDGE_CHUNK_BYTES) {
      const slice = f.data.subarray(off, off + BRIDGE_CHUNK_BYTES);
      plan.push({
        seq: plan.length,
        path: f.path,
        offset: off,
        size: slice.length,
      });
      slices.push(slice);
    }
    if (f.data.length === 0) {
      plan.push({ seq: plan.length, path: f.path, offset: 0, size: 0 });
      slices.push(new Uint8Array(0));
    }
  }
  // Keepalive ping ~20s for the duration of the upload (the
  // short messages themselves are the SW's wakefulness beat).
  const ping = setInterval(() => {
    void companion.request("bridge:ping", {}, 2000).catch(() => {});
  }, 20000);
  try {
    const started = await companion.request("bridge:session_start", {
      sessionId,
      kind: opts.kind,
      runId: opts.runId ?? "",
      openTab: opts.openTab === true,
      chunks: plan,
    });
    if (!started.ok) {
      return {
        ok: false,
        code:
          started.error === "bridge_down"
            ? "BRIDGE_NOT_RUNNING"
            : "BRIDGE_UPLOAD_FAILED",
        via: "companion",
      };
    }
    const received = new Set<number>();
    for (const chunk of plan) {
      if (received.has(chunk.seq)) continue;
      let ack = await companion.request(
        "bridge:upload_chunk",
        {
          sessionId,
          seq: chunk.seq,
          base64: bytesToBase64(slices[chunk.seq]!),
        },
        20000,
      );
      if (!ack.ok) {
        // One resume probe: ask the bridge what it actually
        // holds; the lost message may have been the ack, not
        // the chunk.
        const status = await companion.request("bridge:session_status", {
          sessionId,
        });
        if (!status.ok) {
          return {
            ok: false,
            code: "BRIDGE_TRANSPORT_INTERRUPTED",
            via: "companion",
          };
        }
        const held = new Set<number>(
          ((status.body as { received?: number[] } | null)?.received ?? []),
        );
        for (const s of held) received.add(s);
        if (received.has(chunk.seq)) continue;
        ack = await companion.request(
          "bridge:upload_chunk",
          {
            sessionId,
            seq: chunk.seq,
            base64: bytesToBase64(slices[chunk.seq]!),
          },
          20000,
        );
        if (!ack.ok) {
          return {
            ok: false,
            code: "BRIDGE_TRANSPORT_INTERRUPTED",
            via: "companion",
          };
        }
      }
      received.add(chunk.seq);
    }
    const committed = await companion.request("bridge:session_commit", {
      sessionId,
    });
    if (!committed.ok) {
      return {
        ok: false,
        code: "BRIDGE_TRANSPORT_INTERRUPTED",
        via: "companion",
      };
    }
    if (
      (committed.status ?? 200) >= 400 ||
      (committed.body as { ok?: boolean } | null)?.ok !== true
    ) {
      return { ok: false, code: "BRIDGE_UPLOAD_FAILED", via: "companion" };
    }
    return {
      ok: true,
      status: committed.status ?? 200,
      body: committed.body,
      via: "companion",
    };
  } finally {
    clearInterval(ping);
  }
}

// --------------------------------------------------------------------
// Auto-verification jobs (2026-11-28): the job reference shape
// shared by the App poller (which claims jobs server-side via
// claimVerificationJobFromPage) and the editor (which runs and
// settles them). The Companion service worker is NOT part of the
// job channel — the platform rejects its /actions calls (403);
// it remains the bridge transport + source-behavior recorder.
// --------------------------------------------------------------------

export interface AutoVerificationJobRef {
  id: number;
  analysisId: number;
  /** Build 80: the claim attempt — heartbeat + settle
   *  writes present it; the server fences stale attempts. */
  attemptId?: string | null;
}
