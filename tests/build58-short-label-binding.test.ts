import { describe, expect, test } from "bun:test";
import { buildPreservedSection } from "../server/src/preservation";

// Build 58 · D3/C3 — comparison-table row labels vanished for
// SHORT labels only (Steppillow: Cushioning / Breathable /
// Costs empty; Bad-Odor Removal fine). Root cause: one logical
// leaf was keyed at two depths by text length — the main
// collector keys an inline-only text block at the BLOCK
// (td, text >= 12), the short-text collector keyed at the
// inner <strong> (text < 12). The template (a long-label row)
// bound the td key; short-label rows only produced the strong
// key and read "". The short collector now keys inline-only
// blocks at the block level too, so both collectors share one
// key space.
const ROWS: [string, string][] = [
  ["Bad-Odor Removal", "keeps feet fresh all day"],
  ["Cushioning", "softens every single step"],
  ["Costs", "costs less than rivals do"],
  ["Arch Support", "supports the arch fully"],
  ["Fit", "fits true to normal size"],
];
const TABLE_HTML = `<section class="shopify-section"><table><tbody>${ROWS.map(
  ([label, note]) =>
    `<tr><td><strong>${label}</strong></td><td>${note}</td><td><span style="--icon-color:#53af01">y</span></td></tr>`,
).join("")}</tbody></table></section>`;

describe("Build 58 · D3/C3 — short row labels bind under the block key", () => {
  const data = buildPreservedSection({
    sectionId: "sec-cmp",
    rawHtml: TABLE_HTML,
    sourceOrigin: "https://example.com",
    cssTexts: ["table{border-collapse:collapse}"],
  });
  const group = (data.blocks ?? [])[0];

  test("the table rows form one block group", () => {
    expect(group).toBeDefined();
    expect(group!.items.length).toBe(ROWS.length);
  });

  test("every row's label survives in its item values — long AND short", () => {
    for (let i = 0; i < ROWS.length; i++) {
      const vals = Object.values(group!.items[i]!.values);
      expect(vals).toContain(ROWS[i]![0]);
    }
  });

  test("counterfactual: a label of exactly the short threshold still binds", () => {
    // "Cushioning" is 10 chars (< 12) — the failing shape.
    const vals = Object.values(group!.items[1]!.values);
    expect(vals).toContain("Cushioning");
    // "Costs" is 5 chars — the shortest failing label.
    expect(Object.values(group!.items[2]!.values)).toContain("Costs");
  });
});
