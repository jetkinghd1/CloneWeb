// Role-Box Geometry Diff (2026-12-01) — the diff math, the
// anti-vacuity semantics, the frame-mode classification, and
// the two production defect signatures (UGC arrows anchored
// to a card; eBook frame stretched to its row) expressed as
// role geometry. The DOM measurement half is exercised by
// verify:layout on a real rendered page and by the probe /
// Companion contract tests.
import { describe, expect, test } from "bun:test";
import {
  classifyFrameMode,
  diffRoleBoxes,
  roleboxHeadingHash,
  type RoleBoxSection,
} from "../client/src/rolebox";
import { readFileSync } from "node:fs";

function section(partial: Partial<RoleBoxSection>): RoleBoxSection {
  return {
    key: "s1",
    headingHash: roleboxHeadingHash("Some Heading"),
    viewportWidth: 1440,
    moduleAR: 0.5,
    ...partial,
  };
}
const MEDIA_OK = { fillH: 1, fillW: 1, frameAR: 1, contentAR: 1, naturalAR: 1, yOff: 0, frameX: 0, frameW: 1 };

describe("rolebox diff — thresholds", () => {
  test("identical geometry produces no entries", () => {
    const s = section({ media: { ...MEDIA_OK }, nav: { prevCx: 0.02, nextCx: 0.98, span: 0.96, cy: 0.4 } });
    const c = section({ media: { ...MEDIA_OK }, nav: { prevCx: 0.02, nextCx: 0.98, span: 0.96, cy: 0.4 } });
    expect(diffRoleBoxes([s], [c])).toEqual([]);
  });

  test("UGC signature: next arrow pulled to the first card's edge fails navControls", () => {
    // Source: arrows at the frame's ends (span .96). Clone
    // (the defect): next arrow at the card1 seam (cx .64).
    const s = section({ nav: { prevCx: 0.02, nextCx: 0.98, span: 0.96, cy: 0.4 } });
    const c = section({ nav: { prevCx: 0.02, nextCx: 0.64, span: 0.62, cy: 0.4 } });
    const d = diffRoleBoxes([s], [c]);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ role: "navControls", status: "fail" });
    expect(d[0]!.detail).toContain("span");
  });

  test("eBook signature: frame stretched to the row fails mediaFrame fill", () => {
    // Source --adapt: fill 1. Clone (the defect): the square
    // cover fills only 385/595 of its frame's height.
    const s = section({ media: { ...MEDIA_OK } });
    const c = section({ media: { ...MEDIA_OK, fillH: 385 / 595, frameAR: 385 / 595 } });
    const d = diffRoleBoxes([s], [c]);
    expect(d.some((e) => e.role === "mediaFrame" && e.status === "fail")).toBe(true);
  });

  test("small drift inside thresholds passes", () => {
    const s = section({ media: { ...MEDIA_OK } });
    const c = section({ media: { ...MEDIA_OK, fillH: 0.95, frameAR: 1.05 } });
    expect(diffRoleBoxes([s], [c])).toEqual([]);
  });

  test("module H/W drift beyond 20% fails", () => {
    const s = section({});
    const c = section({ moduleAR: 0.65 });
    expect(diffRoleBoxes([s], [c]).some((e) => e.role === "moduleBox")).toBe(true);
  });
});

describe("rolebox diff — anti-vacuity", () => {
  test("role present in source, missing in clone = missing_clone HARD FAIL", () => {
    const s = section({ media: { ...MEDIA_OK }, items: { count: 4, axis: "x", w: 0.6, h: 0.8 } });
    const c = section({});
    const d = diffRoleBoxes([s], [c]);
    expect(d.filter((e) => e.status === "missing_clone").map((e) => e.role).sort()).toEqual(["mediaFrame", "repeatingItems"]);
  });

  test("role absent on BOTH sides produces no entry (vacuous skip)", () => {
    expect(diffRoleBoxes([section({})], [section({})])).toEqual([]);
  });

  test("width classes never pair (desktop source vs mobile clone) — both sides report unpaired", () => {
    const s = section({ media: { ...MEDIA_OK } });
    const c = section({ viewportWidth: 390 });
    const d = diffRoleBoxes([s], [c]);
    // No cross-class pairing, and no silence either: each
    // side's module is reported unpaired (→ UNVERIFIED at
    // the gate), per the anchoring rule.
    expect(d).toHaveLength(2);
    expect(d.every((e) => e.status === "unpaired")).toBe(true);
  });

  test("pairing is by heading hash, not by order", () => {
    const a = section({ key: "a", headingHash: roleboxHeadingHash("Alpha"), media: { ...MEDIA_OK } });
    const b = section({ key: "b", headingHash: roleboxHeadingHash("Beta") });
    const bClone = section({ key: "b2", headingHash: roleboxHeadingHash("Beta") });
    const aClone = section({ key: "a2", headingHash: roleboxHeadingHash("Alpha"), media: { ...MEDIA_OK } });
    const d = diffRoleBoxes([a, b], [bClone, aClone]);
    expect(d).toEqual([]);
  });
});

describe("classifyFrameMode — IR Promotion for split-media frames", () => {
  test("fill ≈ 1 and no crop = adapt (Dawn --adapt)", () => {
    expect(classifyFrameMode({ ...MEDIA_OK })).toBe("adapt");
  });
  test("frame taller than content = stretch", () => {
    expect(classifyFrameMode({ ...MEDIA_OK, fillH: 0.65, frameAR: 0.65 })).toBe("stretch");
  });
  test("content fills the frame but is cropped to another ratio = fixed", () => {
    expect(classifyFrameMode({ ...MEDIA_OK, contentAR: 1.5, naturalAR: 1 })).toBe("fixed");
  });
  test("counterfactual: the same numbers with a 4:5 natural stay adapt", () => {
    expect(classifyFrameMode({ ...MEDIA_OK, frameAR: 0.8, contentAR: 0.8, naturalAR: 0.8 })).toBe("adapt");
  });
});

describe("rolebox — shared-implementation contracts", () => {
  test("the Companion no longer carries the ES5 mirror (Build 43 — Frozen Companion 2.0)", () => {
    // SUPERSEDES the mirror pin: the six roles are now DERIVED
    // app-side from the raw geometry map
    // (deriveRoleBoxesFromGeometry in parity-probes.ts, covered
    // by tests/build43-vault-preflight.test.ts). capture.js
    // keeps only the legacy roleBoxes field ([] in both
    // manifest shapes) + the raw sensor.
    const src = readFileSync(new URL("../tools/chrome-companion/capture.js", import.meta.url), "utf8");
    expect(src).not.toContain("function captureRoleBoxes()");
    expect(src).toContain("roleBoxes: []");
    expect(src).toContain("elementGeometryMap");
  });
  test("the verification probe embeds the same measure via serialization", () => {
    const src = readFileSync(new URL("../client/src/verification-probe.ts", import.meta.url), "utf8");
    expect(src).toContain("measureRoleBoxes");
    expect(src).toContain("roleBoxes");
  });
});
