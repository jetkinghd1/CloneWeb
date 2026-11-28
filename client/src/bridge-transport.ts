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

export const windowCompanionChannel: CompanionChannel = {
  request(command, payload, timeoutMs = 6000) {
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
  },
};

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
  kind: "verify" | "preview";
  runId?: string;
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
// Auto-verification jobs (2026-11-28): the Companion's service
// worker claims server-queued verification jobs with the pairing
// secret and either pushes one to this page (relay kind
// "auto_job") or opens this app in a tab — in which case the page
// ASKS for the job through the relay claim command below. The
// claim/hand-out/settle bookkeeping lives in the service worker;
// the page only receives { id, analysisId } and later reports the
// settle so the worker can release the job (and close a tab it
// opened for it).
// --------------------------------------------------------------------

export interface AutoVerificationJobRef {
  id: number;
  analysisId: number;
}

export async function requestAutoVerificationJob(
  deps?: BridgeDeps,
): Promise<AutoVerificationJobRef | null> {
  const companion = resolveCompanion(deps);
  if (!companion) return null;
  const r = (await companion.request(
    "bridge:auto_job_claim",
    {},
    10_000,
  )) as { ok?: boolean; job?: AutoVerificationJobRef | null };
  if (!r?.ok || !r.job) return null;
  return r.job;
}

export async function notifyAutoJobSettled(
  jobId: number,
  deps?: BridgeDeps,
): Promise<void> {
  const companion = resolveCompanion(deps);
  if (!companion) return;
  await companion
    .request("bridge:auto_job_settled", { jobId }, 4000)
    .catch(() => ({ ok: false }));
}
