import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { vaultArgsFromManifest } from "../client/src/vault-contract";
import { parseVaultPayload, draftFromVaultPayload } from "../server/src/actions";

// Build 56 · G-TIERA — the preserved announcement bar is the
// composed bar (message + timer + the bar's own padding),
// not the timer element alone.
describe("Build 56 · G-TIERA — announcement bar preservation (Stepprs capture)", () => {
  const db = new Database("app.db", { readonly: true });
  const man = JSON.parse(db.query("SELECT manifest_json FROM source_manifests WHERE url LIKE '%stepprs%'").get().manifest_json);
  const payload = parseVaultPayload(JSON.stringify(vaultArgsFromManifest(man).args));
  const { draft } = draftFromVaultPayload(payload, man.url);
  const bar = (draft.preservedSections ?? []).find((p) => p.id === "sec-announcement-bar");

  test("the bar section exists and carries the sale message + timer", () => {
    expect(bar).toBeTruthy();
    expect(bar!.html).toContain("CYBER WEEK SALE");
    expect(bar!.html).toContain("sbf-timer");
  });
  test("the bar element itself is the section root (its padding rule can scope)", () => {
    expect(bar!.html.trimStart().startsWith('<div class="sbf-bar"')).toBe(true);
    expect(bar!.css).toContain(".sbf-bar");
  });
});
