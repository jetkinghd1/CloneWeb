// Build 75 · WS2 — section-identity stamping 100% +
// unified draft→package schema (Gemini ruling,
// Clusters I + J.1). Counterfactuals:
//  1. the Stepprs draft's announcement bar — a
//     synthesized header-group construct — carries a
//     sourceSectionId, and EVERY construct root in the
//     assembled package carries data-source-section-id;
//  2. the Mirel draft (whose FAQ is a preserved
//     collapsible_content section linked to the faq
//     module, nested in the buy-box cluster) builds its
//     verification package — the stamp-74
//     package_build_failed (job 142) does not recur.
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  draftFromVaultPayload,
  parseVaultPayload,
} from "../server/src/actions";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
} from "../client/src/clone-shared";
import { buildLocalPreviewFiles } from "../client/src/shopify-export";

const db = new Database("app.db", { readonly: true });

function vaultPayload(like: string): never {
  const row = db
    .query(
      "SELECT payload_json FROM capture_vault WHERE url LIKE ? ORDER BY captured_at DESC LIMIT 1",
    )
    .get(like) as { payload_json: string } | null;
  if (!row) throw new Error(`no vault capture for ${like}`);
  return parseVaultPayload(row.payload_json) as never;
}

const offlineFetcher = (async () => {
  throw new Error("offline");
}) as never;

async function buildPackage(like: string, url: string) {
  const payload = vaultPayload(like);
  const { draft } = draftFromVaultPayload(payload, url) as {
    draft: never;
  };
  const form = applyDraft(blankForm(), draft, url);
  const modules = modulesFromDetected(
    (draft as { detectedSections: string[] }).detectedSections,
  );
  const built = await buildLocalPreviewFiles(
    form,
    modules,
    { showImageFrames: true, showVideoFrame: true },
    { sourceUrl: url },
    offlineFetcher,
  );
  return { draft, built };
}

describe("Build 75 WS2 — stamping 100% + Mirel packages", () => {
  test("Stepprs: the announcement bar carries a source identity; every root is stamped", async () => {
    const { draft, built } = await buildPackage(
      "%stepprs%",
      "https://stepprs.com/products/massage",
    );
    const bar = (
      draft as unknown as {
        preservedSections: {
          id: string;
          sourceSectionId?: string;
        }[];
      }
    ).preservedSections.find((p) => p.id === "sec-announcement-bar");
    expect(bar).toBeDefined();
    expect((bar!.sourceSectionId ?? "").length).toBeGreaterThan(0);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const html = new TextDecoder().decode(
      built.files.find((f) => f.path === "index.html")!.data,
    );
    const roots =
      html.match(
        /<[a-z0-9-]+[^>]*(?:data-csp-module|data-preserved-section|data-generic-block)[^>]*>/gi,
      ) ?? [];
    expect(roots.length).toBeGreaterThanOrEqual(20);
    const unstamped = roots.filter(
      (t) => !/data-source-section-id="[^"]+"/.test(t),
    );
    expect(unstamped).toEqual([]);
  }, 60000);

  test("Mirel: the draft builds its package (no package_build_failed)", async () => {
    const { built } = await buildPackage(
      "%mirel%",
      "https://mirelsleep.store/products/mirel",
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const html = new TextDecoder().decode(
      built.files.find((f) => f.path === "index.html")!.data,
    );
    // The preserved FAQ section mounts (nested in the
    // buy-box cluster) instead of being dropped.
    expect(html).toContain('data-preserved-section="sec-region-37"');
  }, 60000);
});
