// Build 62 (WS-A) — the PINNED Stage-3 capture set.
//
// Gemini pivot ruling (2026-12-07): Stage 3 split-brain dies
// here. Drafts 219–222 were judged against Dec-3 manifests
// while the owner believed the Dec-7 Companion captures were
// the basis — two generations silently in play. From this
// build, the four benchmark stores verify against ONE pinned
// capture generation: the Dec-7 captures (Companion 2.1.0)
// that drafts 215–218 were built from.
//
// A pin is (captureId, capturedAt): the vault upserts a URL's
// row IN PLACE on re-Sync (same id, new payload), so the id
// alone does not freeze the generation — capturedAt must
// match too. If a re-Sync replaces a pinned capture, Stage-3
// draft generation BLOCKS with PINNED_CAPTURE_MISMATCH until
// a human re-pins (edit this file) — never a silent swap.

export interface Stage3CapturePin {
  url: string;
  captureId: number;
  capturedAt: string; // ISO, capture_vault.captured_at
}

export const PINNED_STAGE3_CAPTURES: Stage3CapturePin[] = [
  {
    url: "https://steppillow.com/products/steppillow-insoles",
    captureId: 1,
    capturedAt: "2026-12-07T01:17:17.026Z",
  },
  {
    url: "https://stepprs.com/products/massage",
    captureId: 2,
    capturedAt: "2026-12-07T01:10:42.295Z",
  },
  {
    url: "https://shopcloudsole.com/products/cloudsole-insoles",
    captureId: 3,
    capturedAt: "2026-12-07T01:15:05.939Z",
  },
  {
    url: "https://feetyfirst.com/products/cloud-insoles",
    captureId: 4,
    capturedAt: "2026-12-07T01:18:14.795Z",
  },
];

export function pinnedCaptureFor(url: string): Stage3CapturePin | null {
  const u = String(url || "").trim().replace(/\/+$/, "");
  return (
    PINNED_STAGE3_CAPTURES.find((p) => p.url.replace(/\/+$/, "") === u) ??
    null
  );
}

/** The draft-generation assertion: a benchmark URL's vault
 *  row must BE the pinned capture (id + generation). Returns
 *  a blocker string, or null when the row is admissible
 *  (pinned match, or a non-benchmark URL with no pin). */
export function pinnedCaptureBlocker(
  url: string,
  row: { id: number; capturedAt: string } | null,
): string | null {
  const pin = pinnedCaptureFor(url);
  if (!pin) return null;
  if (!row) return `PINNED_CAPTURE_MISSING: no vault capture for pinned benchmark ${pin.url}`;
  if (row.id !== pin.captureId || row.capturedAt !== pin.capturedAt) {
    return (
      `PINNED_CAPTURE_MISMATCH: ${pin.url} is pinned to capture #${pin.captureId} @ ${pin.capturedAt} ` +
      `but the vault row is #${row.id} @ ${row.capturedAt} — a re-Sync replaced the pinned generation. ` +
      `Re-pin in client/src/stage3-pins.ts (a human decision) before Stage 3.`
    );
  }
  return null;
}

/** Report/readiness provenance: a Stage-3 draft for a
 *  benchmark URL must name the pinned capture and the LIVE
 *  build that created it. Returns blocker strings (possibly
 *  empty). */
export function draftProvenanceBlockers(
  url: string,
  draft: { vaultCaptureId?: number; createdBuildId?: string },
  liveBuildId: string,
): string[] {
  const out: string[] = [];
  const pin = pinnedCaptureFor(url);
  if (pin && (draft.vaultCaptureId ?? 0) !== pin.captureId) {
    out.push(
      `PROVENANCE_CAPTURE: draft names capture #${draft.vaultCaptureId ?? 0}, pinned is #${pin.captureId} (${pin.url})`,
    );
  }
  if (!draft.createdBuildId || draft.createdBuildId !== liveBuildId) {
    out.push(
      `PROVENANCE_BUILD: draft was created by "${draft.createdBuildId ?? ""}", live build is "${liveBuildId}" — regenerate the draft on the live build`,
    );
  }
  return out;
}
