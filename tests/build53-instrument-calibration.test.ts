// Build 53 · Step 1 — instrument calibration.
//
// The plan's first step: prove the measuring instrument
// before trusting any of its verdicts. A synthetic geometry
// map with KNOWN coordinates runs through the REAL source-
// side measurement path (deriveRoleBoxesFromGeometry →
// measureRoleBoxes — the same function the verification
// probe serializes into the clone page, identity pinned by
// tests/rolebox.test.ts), and every derived value is
// asserted against the hand-computed ground truth:
//   - moduleAR = section height / width
//   - media fill = content box / frame box (frame = the
//     width-hugging wrapper)
//   - heading x/y = heading's top-left corner normalized
//     by the module box
//   - repeating items = the similar-width visible children
// Then: the invariant pair (map vs itself) must produce
// ZERO diff entries (positive control); a page-offset shift
// must change nothing (coordinate compatibility: document
// coordinates, ratios normalize the offset away); and three
// deliberate over-tolerance mutations must each fail
// EXACTLY the mutated predicate with the measured delta
// EQUAL to the constructed delta (arithmetic offset = 0 —
// negative controls).
import { describe, expect, test } from "bun:test";
import { deriveRoleBoxesFromGeometry } from "../client/src/geometry-adapter";
import { diffRoleBoxes } from "../client/src/rolebox";

// Section 1200x600 at document y=2000 (a deliberate page
// offset). Media column 480 wide on the left; heading at
// (600, +60); three 190-wide cards in a row.
const MAP = [
  { nid: 1, parentNid: 0, tag: "MAIN", cls: "", rect: [0, 0, 1440, 4000] },
  { nid: 2, parentNid: 1, tag: "SECTION", cls: "shopify-section", sec: "calibration-sec", secSelf: true, rect: [0, 2000, 1200, 600] },
  { nid: 3, parentNid: 2, tag: "DIV", cls: "", sec: "calibration-sec", rect: [0, 2000, 480, 600] },
  { nid: 4, parentNid: 3, tag: "IMG", cls: "", sec: "calibration-sec", rect: [0, 2000, 480, 600] },
  { nid: 5, parentNid: 2, tag: "H2", cls: "", sec: "calibration-sec", text: "Calibration Heading", rect: [600, 2060, 400, 50] },
  { nid: 6, parentNid: 2, tag: "DIV", cls: "", sec: "calibration-sec", rect: [600, 2200, 600, 200] },
  { nid: 7, parentNid: 6, tag: "DIV", cls: "card", sec: "calibration-sec", rect: [600, 2200, 190, 200] },
  { nid: 8, parentNid: 6, tag: "DIV", cls: "card", sec: "calibration-sec", rect: [800, 2200, 190, 200] },
  { nid: 9, parentNid: 6, tag: "DIV", cls: "card", sec: "calibration-sec", rect: [1000, 2200, 190, 200] },
] as never;

const derive = (map: unknown) => deriveRoleBoxesFromGeometry(map as never, 1440);
const cloneMap = (fn: (e: Record<string, unknown>) => void) => {
  const m = (MAP as unknown as Record<string, unknown>[]).map((e) => ({ ...e, rect: [...(e.rect as number[])] }));
  m.forEach(fn);
  return m as never;
};

describe("Build 53 · Step 1 — instrument calibration", () => {
  test("known coordinates derive to the hand-computed ground truth", () => {
    const boxes = derive(MAP);
    expect(boxes.length).toBe(1);
    const b = boxes[0];
    // Build 75 (WS1) supersedes the old instrument
    // property: the geometry adapter now exposes the
    // section's canonical id as the element id property,
    // so the box key IS the source section id when the
    // section carries one (the heading-hash key starved
    // layout-frame pairing at 0 on every benchmark). The
    // heading hash remains the fallback for sections
    // with no canonical identity.
    expect(b.key).toBe("calibration-sec");
    expect(b.headingHash).toMatch(/^[0-9a-f]{8}$/);
    expect(b.moduleAR).toBeCloseTo(0.5, 9);
    expect(b.media?.fillW).toBeCloseTo(1, 9);
    expect(b.media?.fillH).toBeCloseTo(1, 9);
    expect(b.media?.frameAR).toBeCloseTo(0.8, 9);
    expect(b.media?.contentAR).toBeCloseTo(0.8, 9);
    expect(b.media?.frameX).toBeCloseTo(0, 9);
    expect(b.media?.frameW).toBeCloseTo(0.4, 9);
    expect(b.heading?.x).toBeCloseTo(0.5, 9);
    expect(b.heading?.y).toBeCloseTo(0.1, 9);
    expect(b.items?.count).toBe(3);
  });

  test("positive control: the invariant pair produces zero diff entries", () => {
    const boxes = derive(MAP);
    const entries = diffRoleBoxes(boxes, boxes);
    expect(entries.filter((e) => e.status === "fail" || e.status === "missing_clone")).toEqual([]);
  });

  test("coordinate compatibility: a pure page-offset shift changes no normalized value", () => {
    const shifted = cloneMap((e) => {
      (e.rect as number[])[1] += 1500;
    });
    const a = derive(MAP)[0];
    const b = derive(shifted)[0];
    expect(b.moduleAR).toBeCloseTo(a.moduleAR, 9);
    expect(b.media?.frameAR).toBeCloseTo(a.media!.frameAR, 9);
    expect(b.heading?.x).toBeCloseTo(a.heading!.x, 9);
    expect(b.heading?.y).toBeCloseTo(a.heading!.y, 9);
    expect(b.items?.count).toBe(a.items!.count);
  });

  test("negative control: a +0.20 heading shift fails ONLY heading, with the measured delta equal to the constructed one", () => {
    const src = derive(MAP);
    const moved = cloneMap((e) => {
      if (e.tag === "H2") (e.rect as number[])[0] = 840; // 240px / 1200 = +0.20
    });
    const entries = diffRoleBoxes(src, derive(moved));
    const bad = entries.filter((e) => e.status === "fail" || e.status === "missing_clone");
    expect(bad.length).toBe(1);
    expect(bad[0].role).toBe("heading");
    expect(bad[0].detail).toContain("(0.50,0.10)→(0.70,0.10)");
  });

  test("negative control: a +30% module height fails ONLY moduleBox at exactly 30% drift", () => {
    const src = derive(MAP);
    const taller = cloneMap((e) => {
      if (e.secSelf) (e.rect as number[])[3] = 780;
    });
    const entries = diffRoleBoxes(src, derive(taller));
    const bad = entries.filter((e) => e.status === "fail" || e.status === "missing_clone");
    expect(bad.length).toBe(1);
    expect(bad[0].role).toBe("moduleBox");
    expect(bad[0].detail).toContain("drift 30%");
    expect(bad[0].detail).toContain("source 0.50 vs clone 0.65");
  });

  test("negative control: widening the media frame 0.80 → 1.00 fails ONLY mediaFrame on frameAR", () => {
    const src = derive(MAP);
    const wider = cloneMap((e) => {
      if (e.tag === "IMG" || (e.tag === "DIV" && (e.rect as number[])[2] === 480))
        (e.rect as number[])[2] = 600;
    });
    const entries = diffRoleBoxes(src, derive(wider));
    const bad = entries.filter((e) => e.status === "fail" || e.status === "missing_clone");
    expect(bad.length).toBe(1);
    expect(bad[0].role).toBe("mediaFrame");
    expect(bad[0].detail).toContain("frameAR 0.80→1.00");
  });
});
