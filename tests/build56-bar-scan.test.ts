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
    // Build 64 (EXIT adjudication): the sale NAME is seasonal
    // copy — the source's live bar already reads "HOLIDAY
    // SALE" where this test pinned "CYBER WEEK SALE" (a
    // capture-generation drift, pre-existing on canonical
    // 0b37d93). Assert the SHAPE instead: a non-empty sale
    // heading + the timer. Never hardcode a season's name.
    const head = /data-sbf-head[^>]*>([^<]+)</.exec(bar!.html);
    expect(head?.[1]?.trim().length).toBeGreaterThan(0);
    expect(head?.[1]).toMatch(/SALE/i);
    expect(bar!.html).toContain("sbf-timer");
  });
  test("the bar element itself is the section root (its padding rule can scope)", () => {
    expect(bar!.html.trimStart().startsWith('<div class="sbf-bar"')).toBe(true);
    expect(bar!.css).toContain(".sbf-bar");
  });
});
