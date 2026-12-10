// Build 76 · WS-E — provenance crediting.
//  1. Page-level credit: modeled modules aggregate copy
//     across source sections (announcement bar carries
//     the ticker's sale text; the buy box carries a
//     tagline another section owns). A clone text that
//     exists VERBATIM in any source section's pool, no
//     more times page-wide than the source has it
//     page-wide, is the source's own copy — credited.
//  2. Anti-fabrication is NOT weakened: text in no pool
//     still fails, and page-wide over-repetition of a
//     borrowed text still fails (counterfactuals).
//  3. The related-products shell (Shopify runtime-owned)
//     carries data-csp-app-slot, so the probe's F9
//     structural exclusion covers its placeholder label
//     (real Stepprs draft).
// Local matched-capture repros (preview surface):
// Stepprs 95 checked / 0 failed (stamp 75: 89/98),
// Steppillow 66 / 1 (the last flag is "The WeRDream
// Difference" — a fabricated module-default heading in
// NO source pool; the gate working as designed, logged
// as a separate finding), Mirel 31 / 0, FeetyFirst
// control 70 / 0.
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  draftFromVaultPayload,
  parseVaultPayload,
} from "../server/src/actions";
import { evaluateContentProvenance } from "../client/src/verification";

const TICKER = "save up to 60 percent this week only";
const TAGLINE = "every step should not hurt at all";

describe("Build 76 · WS-E — page-level provenance credit", () => {
  const pools = {
    "sec-ticker": `welcome ${TICKER} friends ${TICKER}`,
    "sec-main": `the product title and price live here now`,
    "sec-story": `our story begins with ${TAGLINE} written plainly`,
  };

  test("a text borrowed from another section's pool is credited", () => {
    const res = evaluateContentProvenance(
      [{ id: "sec-main", texts: [TAGLINE] }],
      pools,
      null,
    );
    expect(res.failed).toEqual([]);
    expect(res.checked).toBe(1);
  });

  test("counterfactual: page-wide over-repetition of the borrowed text fails", () => {
    const res = evaluateContentProvenance(
      [
        { id: "sec-main", texts: [TAGLINE, TAGLINE] },
        { id: "sec-ticker", texts: [TAGLINE] },
      ],
      pools,
      null,
    );
    expect(res.failed.length).toBeGreaterThan(0);
  });

  test("counterfactual: fabricated text (in no pool) still fails", () => {
    const res = evaluateContentProvenance(
      [{ id: "sec-main", texts: ["an invented claim about nothing real"] }],
      pools,
      null,
    );
    expect(res.failed).toEqual([
      { section: "sec-main", text: "an invented claim about nothing real" },
    ]);
  });

  test("own-pool text still traces (control)", () => {
    const res = evaluateContentProvenance(
      [{ id: "sec-ticker", texts: [TICKER] }],
      pools,
      null,
    );
    expect(res.failed).toEqual([]);
  });
});

describe("Build 76 · WS-E — related-products shell stamp (real draft)", () => {
  test("Stepprs related shell carries data-csp-app-slot", () => {
    const db = new Database("app.db", { readonly: true });
    const row = db
      .query(
        "SELECT payload_json FROM capture_vault WHERE url LIKE '%stepprs%' ORDER BY captured_at DESC LIMIT 1",
      )
      .get() as any;
    const payload: any = parseVaultPayload(row.payload_json);
    const { draft }: any = draftFromVaultPayload(
      payload,
      "https://stepprs.com/products/massage",
    );
    const shell = (draft.genericBlocks ?? []).find((g: any) =>
      /csp-related-shell/.test(g.html ?? ""),
    );
    expect(shell).toBeDefined();
    expect(shell.html).toContain('data-csp-app-slot="true"');
  }, 30000);
});
