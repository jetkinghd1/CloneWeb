// Build 57 · WS1 — Phase-Invariant Carousel Matching (Gemini
// ruling 2026-12-06, three laws):
//   1. Loop-Clone Exclusion — a library clone duplicates a
//      real slide's identity; it never counts as an item.
//   2. Active-Slot Structural Predicates — item counts are
//      judged on the slides occupying the carousel's clip
//      window (the track), by majority presence, so the
//      count is the per-view structure, not the frozen phase.
//   3. Slide-Local Role Normalization — a heading carried by
//      a slide is expressed in that slide's own box; the
//      window's phase cancels. Frames are never mixed in one
//      comparison (diffRoleBoxes fails a frame mismatch).
// Exercised through the REAL source-side measurement path
// (deriveRoleBoxesFromGeometry -> measureRoleBoxes, the same
// function the verification probe serializes into the clone
// page) on synthetic geometry maps with known coordinates.
import { describe, expect, test } from "bun:test";
import { deriveRoleBoxesFromGeometry } from "../client/src/geometry-adapter";
import { diffRoleBoxes, type RoleBoxSection } from "../client/src/rolebox";

// A Splide-shaped section: 1200-wide section, a 1000-wide
// overflow-hidden track at x=100, slides 250 wide at stride
// 270. One loop clone precedes five real slides. Real slide 0
// and the clone each carry an H3; the clone's heading comes
// first in document order (the d62fc14a poison position).
function carouselMap(phase: number, cloneInTrack = false) {
  const slideX = (i: number) => 100 + i * 270 + phase;
  const entries: Record<string, unknown>[] = [
    { nid: 1, parentNid: 0, tag: "MAIN", cls: "", rect: [0, 0, 1440, 3000] },
    { nid: 2, parentNid: 1, tag: "SECTION", cls: "shopify-section", sec: "car-sec", secSelf: true, rect: [0, 100, 1200, 400] },
    { nid: 3, parentNid: 2, tag: "DIV", cls: "splide__track", sec: "car-sec", styles: { overflow: "hidden", overflowX: "hidden" }, rect: [100, 100, 1000, 400] },
    { nid: 4, parentNid: 3, tag: "UL", cls: "splide__list", sec: "car-sec", rect: [100, 100, 1750, 400] },
  ];
  let nid = 5;
  const cloneX = cloneInTrack ? slideX(0) : slideX(-1);
  entries.push({ nid: nid++, parentNid: 4, tag: "LI", cls: "splide__slide splide__slide--clone", sec: "car-sec", rect: [cloneX, 100, 250, 400] });
  entries.push({ nid: nid++, parentNid: nid - 1, tag: "H3", cls: "", sec: "car-sec", text: "Clone Heading", rect: [cloneX + 25, 200, 150, 40] });
  for (let i = 0; i < 5; i++) {
    const x = slideX(cloneInTrack ? i + 1 : i);
    const slideNid = nid++;
    entries.push({ nid: slideNid, parentNid: 4, tag: "LI", cls: "splide__slide", sec: "car-sec", rect: [x, 100, 250, 400] });
    if (i === 0) {
      entries.push({ nid: nid++, parentNid: slideNid, tag: "H3", cls: "", sec: "car-sec", text: "Real Heading", rect: [x + 25, 200, 150, 40] });
    }
  }
  return entries as never;
}

const derive = (map: unknown) => deriveRoleBoxesFromGeometry(map as never, 1440);

describe("Build 57 WS1 — phase-invariant carousel matching", () => {
  test("law 2: the item count is the active window's structure (4), not the frozen phase's slivers", () => {
    const boxes = derive(carouselMap(0));
    expect(boxes.length).toBe(1);
    // Section-box counting (the old rule) would read 6: the
    // clone at -170 intersects the wide section, and the 5th
    // real slide slivers in at x=1180. The track window holds
    // exactly 4 majority-visible real slides.
    expect(boxes[0]!.items?.count).toBe(4);
  });

  test("law 1: a loop clone majority-inside the track still never counts", () => {
    const boxes = derive(carouselMap(0, true));
    // The clone sits fully inside the track at slot 0 and the
    // real slides shift one stride right: without exclusion
    // the count would be 4 (clone + 3 majority-visible
    // reals); with exclusion it is exactly the 3 real slides
    // the window actually holds.
    expect(boxes[0]!.items?.count).toBe(3);
  });

  test("law 2 counterfactual: a small phase shift (+25px, inside one slot) changes neither count nor verdict", () => {
    const a = derive(carouselMap(0));
    const b = derive(carouselMap(25));
    expect(b[0]!.items?.count).toBe(a[0]!.items?.count);
    const diff = diffRoleBoxes(a, b);
    expect(diff.filter((d) => d.role === "repeatingItems" || d.role === "heading")).toEqual([]);
  });

  test("law 3: a slide-carried heading is slide-local, and its hash is the real slide's", () => {
    const boxes = derive(carouselMap(0));
    const b = boxes[0]!;
    expect(b.headingLocal).toBe(true);
    // slide-local: (125-100)/250, (200-100)/400, 150/250
    expect(b.heading).toEqual({ x: 0.1, y: 0.25, w: 0.6 });
    // the clone's heading (document-order first) never anchors
    expect(b.headingHash).not.toBe("clone");
    // Build 75 (WS1): the box key is the section's
    // canonical id when the section carries one — the
    // heading hash is the fallback key only.
    expect(b.key).toBe("car-sec");
  });

  test("law 3 counterfactual: the same window one stride later yields the identical local heading", () => {
    const a = derive(carouselMap(0));
    const b = derive(carouselMap(270));
    expect(b[0]!.heading).toEqual(a[0]!.heading);
    expect(b[0]!.headingLocal).toBe(true);
  });
});

describe("Build 57 WS1 — diff frame discipline", () => {
  const base = (over: Partial<RoleBoxSection>): RoleBoxSection => ({
    key: "k1",
    headingHash: "abcd1234",
    viewportWidth: 1440,
    moduleAR: 0.5,
    ...over,
  });
  test("both slide-local with equal local coords pass", () => {
    const s = base({ heading: { x: 0.1, y: 0.25, w: 0.6 }, headingLocal: true });
    const c = base({ heading: { x: 0.1, y: 0.25, w: 0.6 }, headingLocal: true });
    expect(diffRoleBoxes([s], [c]).filter((d) => d.role === "heading")).toEqual([]);
  });
  test("slide-local vs section-relative is a frame-mismatch FAIL, never averaged", () => {
    const s = base({ heading: { x: 0.1, y: 0.25, w: 0.6 }, headingLocal: true });
    const c = base({ heading: { x: 0.1, y: 0.25, w: 0.6 } });
    const entries = diffRoleBoxes([s], [c]).filter((d) => d.role === "heading");
    expect(entries.length).toBe(1);
    expect(entries[0]!.status).toBe("fail");
    expect(entries[0]!.detail).toContain("frame mismatch");
  });
  test("section-relative drift still fails exactly as before (no loosening)", () => {
    const s = base({ heading: { x: 0.18, y: 0.62, w: 0.25 } });
    const c = base({ heading: { x: -0.04, y: 0.68, w: 0.25 } });
    const entries = diffRoleBoxes([s], [c]).filter((d) => d.role === "heading");
    expect(entries.length).toBe(1);
    expect(entries[0]!.status).toBe("fail");
  });
});

describe("Build 57 WS3 — primary-CTA pick is the dominant conversion control", () => {
  // A Dawn /cart/add form whose FIRST empty-type button is a
  // 23px icon at the info column's top-right (Steppillow's
  // measured source pick before this calibration) and whose
  // real ATC is a large submit lower down. The adapter's
  // getAttribute returns "" for everything except the pinned
  // set — action IS pinned, so the form test can bite.
  function buyBoxMap() {
    const entries: Record<string, unknown>[] = [
      { nid: 1, parentNid: 0, tag: "MAIN", cls: "", rect: [0, 0, 1440, 3000] },
      { nid: 2, parentNid: 1, tag: "SECTION", cls: "shopify-section", sec: "bb-sec", secSelf: true, rect: [0, 100, 1200, 800] },
      { nid: 3, parentNid: 2, tag: "FORM", cls: "product-form", sec: "bb-sec", act: "/cart/add", rect: [600, 100, 500, 800] },
      { nid: 4, parentNid: 3, tag: "BUTTON", cls: "icon-btn", sec: "bb-sec", rect: [1050, 120, 23, 24] },
      { nid: 5, parentNid: 3, tag: "BUTTON", cls: "atc-button product-form__submit", sec: "bb-sec", text: "ADD TO CART", rect: [620, 600, 460, 50] },
    ];
    return entries as never;
  }

  test("the pick is the form's large ATC, not its first small icon button", () => {
    const boxes = derive(buyBoxMap());
    expect(boxes.length).toBe(1);
    // ATC at (620,600) in a (0,100,1200,800) section:
    // x = 620/1200 = 0.517, y = (600-100)/800 = 0.625.
    expect(boxes[0]!.cta?.x).toBeCloseTo(0.517, 2);
    expect(boxes[0]!.cta?.y).toBeCloseTo(0.625, 2);
    expect(boxes[0]!.cta?.w).toBeCloseTo(460 / 1200, 2);
  });
});
