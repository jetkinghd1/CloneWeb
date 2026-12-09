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
