import { vaultArgsFromManifest } from "./vault-contract";

/**
 * Build 64 WS4 follow-up (Mirel cold-paste failure, 2026-12-09):
 * the bridge -> Vault transfer step of auto-ingestion.
 *
 * bridge:sync_capture posts each captured manifest to the
 * local BRIDGE store only (see tools/chrome-companion/sw.js),
 * while buildDraftFromVault reads the Cloud Capture Vault.
 * The benchmark Sync (autopilot.tsx) has always performed the
 * transfer per URL — fetchBridgeManifest -> vaultArgsFromManifest
 * -> saveVaultCapture — but the WS4 claim loop in App.tsx
 * skipped it and called buildDraftFromVault directly, so any
 * URL not already in the Vault failed with a generic
 * build_failed (Mirel capture job 1: outcome "captured", no
 * Vault row, draft build threw). This module is that missing
 * step, shared and unit-testable; every failure names its
 * real cause instead of collapsing into a generic error.
 */

export type IngestSaveResult = {
  ok: boolean;
  id?: number;
  error?: { message?: string } | string | null;
};

export type IngestDeps = {
  fetchManifest: (
    url: string,
  ) => Promise<Record<string, unknown> | null>;
  saveVaultCapture: (
    args: Record<string, unknown>,
  ) => Promise<IngestSaveResult>;
};

export type IngestResult = { ok: true } | { ok: false; reason: string };

export async function transferCapturedManifestToVault(
  url: string,
  deps: IngestDeps,
): Promise<IngestResult> {
  const manifest = await deps.fetchManifest(url).catch(() => null);
  if (!manifest) {
    return {
      ok: false,
      reason:
        "capture_ok_but_manifest_missing: Companion reported the page captured but no manifest for this URL reached the bridge store",
    };
  }
  const converted = vaultArgsFromManifest(manifest, url);
  if ("violation" in converted) {
    return { ok: false, reason: converted.violation.reason };
  }
  const saved = await deps
    .saveVaultCapture({
      ...converted.args,
      // The same capture refreshes source_manifests
      // server-side in the same call (Build 51 A4, as the
      // benchmark Sync does).
      behaviorManifestJson: JSON.stringify(manifest),
    })
    .catch((e: unknown) => ({
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    }) as IngestSaveResult);
  if (!saved.ok) {
    const detail =
      typeof saved.error === "string"
        ? saved.error
        : (saved.error?.message ?? "unknown");
    return { ok: false, reason: `vault_rejected: ${detail}` };
  }
  return { ok: true };
}

/**
 * Build 65 (WS4): the claim loop's sync watchdog. The
 * pre-65 loop fired bridge:sync_capture with a flat 300s
 * channel timeout and no liveness check: a wedged capture
 * (CloudSole job 4 — claimed, never returned) held the job
 * until its TTL expired in silence. Now the loop polls the
 * capture heartbeat while the sync runs: 20s of silence
 * (or a 135s ceiling per attempt) aborts the sync, ONE
 * retry runs, and a second failure throws so the caller
 * settles the job FAILED in its finally path.
 */
export interface SyncCaptureReply {
  ok: boolean;
  error?: unknown;
  outcomes?: { url: string; status: string; reason: string }[];
}

export interface CaptureHeartbeat {
  phase: string;
  url: string;
  at: number;
}

export interface SyncWatchdogDeps {
  requestSync: () => Promise<SyncCaptureReply>;
  fetchHeartbeat: () => Promise<CaptureHeartbeat | null>;
  abort: () => Promise<unknown>;
  now?: () => number;
  sleepMs?: (ms: number) => Promise<void>;
}

export interface SyncWatchdogOpts {
  silenceMs?: number;
  ceilingMs?: number;
  pollMs?: number;
  maxAttempts?: number;
}

export async function runSyncCaptureWithWatchdog(
  url: string,
  deps: SyncWatchdogDeps,
  opts?: SyncWatchdogOpts,
): Promise<{ reply: SyncCaptureReply; attempts: number }> {
  const silenceMs = opts?.silenceMs ?? 20_000;
  const ceilingMs = opts?.ceilingMs ?? 135_000;
  const pollMs = opts?.pollMs ?? 2_000;
  const maxAttempts = opts?.maxAttempts ?? 2;
  const now = deps.now ?? (() => Date.now());
  const sleepMs =
    deps.sleepMs ??
    ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let lastError = "";
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const startedAt = now();
    let lastBeatAt = startedAt;
    let settled = false;
    let reply: SyncCaptureReply | null = null;
    let syncError: unknown = null;
    const p = deps
      .requestSync()
      .then((r) => {
        reply = r;
        settled = true;
      })
      .catch((e) => {
        syncError = e;
        settled = true;
      });
    let timedOut = "";
    while (!settled) {
      await sleepMs(pollMs);
      if (settled) break;
      const hb = await deps.fetchHeartbeat().catch(() => null);
      if (hb && hb.url === url && hb.at > lastBeatAt) lastBeatAt = hb.at;
      const t = now();
      if (t - lastBeatAt > silenceMs) {
        timedOut = `no capture heartbeat for ${Math.round((t - lastBeatAt) / 1000)}s`;
        break;
      }
      if (t - startedAt > ceilingMs) {
        timedOut = `capture exceeded the ${Math.round(ceilingMs / 1000)}s attempt ceiling`;
        break;
      }
    }
    if (!timedOut && settled) {
      if (syncError) throw syncError;
      return { reply: reply as unknown as SyncCaptureReply, attempts: attempt };
    }
    // Wedged attempt: abort (closes the sync window) and
    // let the abandoned promise settle on its own.
    await deps.abort().catch(() => null);
    void p;
    lastError = timedOut || "capture attempt failed";
    if (attempt >= maxAttempts) {
      throw new Error(
        `capture_watchdog_timeout: ${lastError} (attempts=${attempt})`,
      );
    }
  }
  throw new Error(`capture_watchdog_timeout: ${lastError || "no attempt ran"}`);
}
