import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  transferCapturedManifestToVault,
  type IngestSaveResult,
} from "../client/src/capture-ingest";

// Build 64 WS4 follow-up — the Mirel cold-paste failure
// (2026-12-09): the claim loop fired bridge:sync_capture,
// got outcome "captured", then called buildDraftFromVault
// directly. sync_capture posts manifests to the BRIDGE store
// only; buildDraftFromVault reads the Vault — so a cold URL
// always failed build_failed. The transfer step (bridge ->
// Vault) existed only in the benchmark Sync. These tests pin
// the shared transfer: happy path + every failure NAMED.

const MIREL_URL = "https://mirelsleep.store/products/mirel";

const minimalManifest: Record<string, unknown> = {
  companionVersion: "2.2.0",
  capturedAt: "2026-12-09T01:21:53.000Z",
  captureMethod: "automated_sync",
  rawV2: {
    renderedHtml: "<html><body><main>mirel</main></body></html>",
    cssBundle: [],
    shopifyProductJson: "",
    capturedCurrency: "EUR",
    viewport: { w: 1470, h: 950 },
    elementGeometryMap: [],
    tickDeltas: [],
  },
};

function fakeDeps(overrides: {
  manifest?: Record<string, unknown> | null;
  saveResult?: IngestSaveResult;
}) {
  const savedArgs: Record<string, unknown>[] = [];
  return {
    savedArgs,
    deps: {
      fetchManifest: async () =>
        overrides.manifest === undefined
          ? minimalManifest
          : overrides.manifest,
      saveVaultCapture: async (args: Record<string, unknown>) => {
        savedArgs.push(args);
        return overrides.saveResult ?? { ok: true, id: 5 };
      },
    },
  };
}

describe("Build 64 WS4 — bridge -> Vault transfer (Mirel fix)", () => {
  test("happy path: manifest converts and saves with the behavior payload attached", async () => {
    const { deps, savedArgs } = fakeDeps({});
    const r = await transferCapturedManifestToVault(MIREL_URL, deps);
    expect(r.ok).toBe(true);
    expect(savedArgs).toHaveLength(1);
    expect(savedArgs[0].url).toBe(MIREL_URL);
    expect(savedArgs[0].behaviorManifestJson).toBe(
      JSON.stringify(minimalManifest),
    );
  });

  test("manifest missing from the bridge store -> named failure, no save attempted", async () => {
    const { deps, savedArgs } = fakeDeps({ manifest: null });
    const r = await transferCapturedManifestToVault(MIREL_URL, deps);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toStartWith("capture_ok_but_manifest_missing");
    }
    expect(savedArgs).toHaveLength(0);
  });

  test("error manifest -> contract violation reason, no save attempted", async () => {
    const { deps, savedArgs } = fakeDeps({
      manifest: { captureError: "tab crashed" },
    });
    const r = await transferCapturedManifestToVault(MIREL_URL, deps);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("capture_error: tab crashed");
    expect(savedArgs).toHaveLength(0);
  });

  test("Vault rejects the save -> vault_rejected with the server's message", async () => {
    const { deps } = fakeDeps({
      saveResult: { ok: false, error: { message: "db down" } },
    });
    const r = await transferCapturedManifestToVault(MIREL_URL, deps);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("vault_rejected: db down");
  });

  test("wiring: the App claim loop transfers before it builds", () => {
    const src = readFileSync(
      new URL("../client/src/App.tsx", import.meta.url),
      "utf8",
    );
    expect(src).toContain("transferCapturedManifestToVault(job.url");
    // The transfer must sit between the capture outcome and
    // the draft build inside the claim loop's runJob.
    const transferAt = src.indexOf("transferCapturedManifestToVault(job.url");
    // Other buildDraftFromVault calls exist earlier in the
    // file (Sync handlers) — the claim loop's build is the
    // first one AFTER the transfer.
    const buildAt = src.indexOf(
      "api.buildDraftFromVault({ url: job.url })",
      transferAt,
    );
    expect(transferAt).toBeGreaterThan(0);
    expect(buildAt).toBeGreaterThan(transferAt);
  });
});
