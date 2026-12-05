import { describe, expect, test } from "bun:test";
import { diffRoleBoxes, type RoleBoxSection } from "../client/src/rolebox";

const box = (key: string, ar: number, hash?: string): RoleBoxSection =>
  ({ key, headingHash: hash, moduleAR: ar, viewportWidth: 1467 }) as RoleBoxSection;

describe("Build 54 · B2 — shape-anchored leftover pairing", () => {
  // The report-173 shape: hash pairs anchor the middle;
  // leftovers are a heading-less thin bar (idx:0), a
  // reworded-heading section (hash differs), and a thin
  // end strip (idx:8). The clone segments extra strips,
  // so counts differ and strict positional pairing is off.
  const source = [
    box("idx:0", 0.04),
    box("aaa", 1.31, "aaa"),
    box("reworded", 0.58, "00001505"),
    box("bbb", 0.78, "bbb"),
    box("idx:8", 0.09),
    box("ccc", 0.23, "ccc"),
  ];
  const clone = [
    box("idx:0", 0.03),
    box("aaa", 1.02, "aaa"),
    box("strip-x", 0.03),
    box("clone-reworded", 0.3, "d62fc14a"),
    box("bbb", 0.72, "bbb"),
    box("strip-y", 0.04),
    box("ccc", 0.23, "ccc"),
    box("strip-z", 0.01),
  ];
  test("leftovers pair by monotone window + moduleAR shape, labelled 'shape'", () => {
    const diffs = diffRoleBoxes(source, clone);
    const unpaired = diffs.filter((d) => d.status === "unpaired" && d.role === "module");
    const srcUnpaired = unpaired.filter((d) => ["idx:0", "reworded", "idx:8"].includes(d.key));
    expect(srcUnpaired).toEqual([]);
    const rewordedDiffs = diffs.filter((d) => d.key === "reworded");
    expect(rewordedDiffs.length).toBeGreaterThan(0);
    expect(rewordedDiffs[0]!.pairing).toBe("shape");
  });
  test("counterfactual: a leftover with no in-window shape candidate stays unpaired WITH the specific reason", () => {
    const src = [box("aaa", 1.0, "aaa"), box("huge", 4.5, "ffff"), box("ccc", 0.2, "ccc")];
    const cl = [box("aaa", 1.0, "aaa"), box("tiny", 0.05), box("ccc", 0.2, "ccc"), box("extra-strip", 0.03)];
    const diffs = diffRoleBoxes(src, cl);
    const un = diffs.find((d) => d.key === "huge" && d.status === "unpaired");
    expect(un).toBeDefined();
    expect(un!.detail).toContain("none within moduleAR tolerance");
  });
  test("counterfactual: shape pairing never crosses a paired neighbour (monotone window is hard)", () => {
    const src = [box("aaa", 1.0, "aaa"), box("mid", 0.5, "eeee"), box("ccc", 0.2, "ccc")];
    const cl = [box("before-window", 0.5), box("aaa", 1.0, "aaa"), box("ccc", 0.2, "ccc"), box("extra-strip", 0.03)];
    const diffs = diffRoleBoxes(src, cl);
    const un = diffs.find((d) => d.key === "mid" && d.status === "unpaired");
    expect(un).toBeDefined();
    expect(un!.detail).toContain("monotone window");
  });
});
