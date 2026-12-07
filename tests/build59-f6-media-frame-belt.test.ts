// Build 59 (F6): the Build 57 media-frame belt crowned a
// product-card LI as the CloudSole FBW section's "media
// frame" — the width-hugging climb out of the largest media
// stops at the first wider ancestor, and a card LI is
// exactly its card's width (340x461), so the belt stamped
// aspect-ratio:340/461 + overflow:hidden on every
// .grid__item. At desktop the LI's natural box matched, so
// the belt looked like a harmless duplicate; at 380px the
// ratio forced the LI to 244px and clipped its 444px card
// (effective paint 64% — the B58-FBW-MOBILE-PAINT
// remainder). Fix: a media frame must be media-EXCLUSIVE —
// its subtree carries no visible text. A content box (a
// card with heading + price) is not a media frame.
import { describe, expect, test } from "bun:test";
import { deriveStructuralBeltsBySection } from "../server/src/actions";
import type { GeometryEntry } from "../client/src/parity-probes";

const SEC = "shopify-section-template--1__fbw";

function entry(partial: Partial<GeometryEntry> & { nid: number }): GeometryEntry {
  return {
    parentNid: 0,
    tag: "DIV",
    rect: [0, 0, 0, 0],
    sec: SEC,
    ...partial,
  } as GeometryEntry;
}

describe("Build 59 F6 — media-frame belt exclusivity", () => {
  test("a product-card LI (text-carrying) is NOT crowned a media frame", () => {
    const map: GeometryEntry[] = [
      entry({ nid: 1, tag: "SECTION", secSelf: true, rect: [0, 0, 1200, 600] }),
      entry({
        nid: 2, tag: "LI", parentNid: 1, cls: "grid__item",
        rect: [0, 0, 340, 461],
        text: "CloudSole Wide Insoles $59.00 $79.00 Sale",
      }),
      entry({ nid: 3, tag: "IMG", parentNid: 2, rect: [0, 0, 340, 340], text: "" }),
    ];
    const belts = deriveStructuralBeltsBySection(map);
    expect(belts.get("template--1__fbw")?.mediaFrame ?? null).toBeNull();
  });

  test("a text-less media wrapper still earns its belt (counterfactual)", () => {
    const map: GeometryEntry[] = [
      entry({ nid: 1, tag: "SECTION", secSelf: true, rect: [0, 0, 1200, 600] }),
      entry({
        nid: 2, tag: "DIV", parentNid: 1, cls: "media media--portrait",
        rect: [100, 0, 400, 500], text: "",
      }),
      entry({ nid: 3, tag: "IMG", parentNid: 2, rect: [100, 0, 400, 500], text: "" }),
    ];
    const belts = deriveStructuralBeltsBySection(map);
    const mf = belts.get("template--1__fbw")?.mediaFrame;
    expect(mf).toBeTruthy();
    expect(mf!.cls).toBe("media media--portrait");
    expect(mf!.w).toBe(400);
    expect(mf!.h).toBe(500);
  });
});
