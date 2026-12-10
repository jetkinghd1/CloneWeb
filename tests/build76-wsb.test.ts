// Build 76 · WS-B — main/split mass distribution,
// mobile prose, voids: one mechanism family.
//  1. Flatten candidacy is the FORMATION (widest kid
//     share <= 0.85), not an absolute kid-width floor:
//     a prose column beside a narrow stat bar now
//     flattens; a single-owner row (share > 0.85) does
//     not (counterfactual pair).
//  2. Painted spans CLIP leaves to their overflow-
//     clipping ancestors on the source geometry: a
//     rail section's span is its window, not its track
//     (mutation: remove the overflow and the span
//     extends to the track's full extent).
//  3. Real draft: the Stepprs section-group child
//     (results rows, geometry key "sec-3") receives its
//     span/flatten data through the content join.
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { deriveSectionSpans, draftFromVaultPayload, parseVaultPayload } from "../server/src/actions";
import { deriveRoleBoxesFromGeometry } from "../client/src/geometry-adapter";

const entry = (nid: number, parentNid: number, cls: string, rect: number[], styles: Record<string, string> = {}) => ({
  nid, parentNid, tag: "DIV", cls, sec: "sec-x", rect,
  styles: { display: "flex", flexDirection: "row", visibility: "visible", ...styles },
});

describe("Build 76 · WS-B — flatten candidacy by formation share", () => {
  const spansFor = (kids: ReturnType<typeof entry>[], containerW = 1000) => {
    const map = [
      entry(1, 0, "wrap", [0, 0, containerW, 400]),
      { nid: 2, parentNid: 1, tag: "DIV", cls: "row", sec: "sec-x", rect: [0, 0, containerW, 200], styles: { display: "flex", flexDirection: "row", visibility: "visible" } },
      ...kids,
    ];
    return deriveSectionSpans(map as never, 1000).get("sec-x");
  };
  test("prose column + narrow stat bar (share 0.68) flattens", () => {
    const kids = [
      entry(10, 2, "results__text", [0, 0, 260, 90]),
      entry(11, 2, "results__bar", [270, 0, 90, 90]),
    ];
    expect(spansFor(kids, 380)?.flattenSelectors).toContain(".row");
  });
  test("single-owner row (share 0.95) does not flatten", () => {
    const kids = [
      entry(10, 2, "label", [0, 0, 950, 90]),
      entry(11, 2, "badge", [960, 0, 40, 90]),
    ];
    expect(spansFor(kids)?.flattenSelectors).toEqual([]);
  });
});

describe("Build 76 · WS-B — painted spans clip to the rail window", () => {
  const geom = (overflow: boolean) => [
    { nid: 1, parentNid: 0, tag: "SECTION", cls: "shopify-section", sec: "s1", secSelf: true, rect: [0, 0, 1000, 400], styles: { display: "block", visibility: "visible" } },
    { nid: 2, parentNid: 1, tag: "DIV", cls: "splide__track", sec: "s1", rect: [0, 0, 1000, 300], styles: { display: "block", visibility: "visible", ...(overflow ? { overflow: "hidden", overflowX: "hidden" } : {}) } },
    { nid: 3, parentNid: 2, tag: "DIV", cls: "splide__list", sec: "s1", rect: [0, 0, 3000, 300], styles: { display: "flex", visibility: "visible" } },
    { nid: 4, parentNid: 3, tag: "DIV", cls: "splide__slide", sec: "s1", rect: [0, 0, 480, 300], styles: { display: "block", visibility: "visible" }, text: "Alpha heading" },
    { nid: 5, parentNid: 3, tag: "DIV", cls: "splide__slide", sec: "s1", rect: [500, 0, 480, 300], styles: { display: "block", visibility: "visible" } },
    { nid: 6, parentNid: 3, tag: "DIV", cls: "splide__slide", sec: "s1", rect: [2500, 0, 480, 300], styles: { display: "block", visibility: "visible" } },
  ];
  test("with an overflow-hidden track the span stops at the window", () => {
    const boxes = deriveRoleBoxesFromGeometry(geom(true) as never, 1000) as { paintSpan?: { leafRight: number } }[];
    expect(boxes[0]?.paintSpan?.leafRight).toBeLessThanOrEqual(1000);
  });
  test("mutation: without the clipping ancestor the span extends to the track", () => {
    const boxes = deriveRoleBoxesFromGeometry(geom(false) as never, 1000) as { paintSpan?: { leafRight: number } }[];
    expect(boxes[0]?.paintSpan?.leafRight).toBeGreaterThan(2000);
  });
});

const db = new Database("app.db", { readonly: true });
test("Build 76 · WS-B — real draft: the group-child section gets its flatten via the content join", () => {
  const row = db.query("SELECT payload_json FROM capture_vault WHERE url LIKE '%stepprs%' ORDER BY captured_at DESC LIMIT 1").get() as { payload_json: string };
  const payload = parseVaultPayload(row.payload_json) as never;
  const { draft } = draftFromVaultPayload(payload, "https://stepprs.com/products/massage") as {
    draft: { preservedSections: { sourceSectionId?: string; mobileFlatten?: string[] | null }[] };
  };
  const results = draft.preservedSections.find((s) => (s.sourceSectionId ?? "").includes("64c96926"));
  expect(results?.mobileFlatten ?? []).toContain(".results__row");
}, 60000);
