import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import { COLOR_HEX, hexForColorName } from "../client/src/clone-shared";

// Build 57 · W2 — the shared colour table carried one
// sample page's proper-name colourways (freedom/spooky/
// santa) mapped to that page's palette. A name is not a
// colour: another store's "Freedom" variant must not inherit
// Stepprs' navy. Unmeasured names resolve to the neutral
// fallback; the generic names keep their hexes.

describe("Build 57 · W2 — COLOR_HEX carries no page-proper names", () => {
  test("the sample names are gone from the client table", () => {
    expect(COLOR_HEX["freedom"]).toBeUndefined();
    expect(COLOR_HEX["spooky"]).toBeUndefined();
    expect(COLOR_HEX["santa"]).toBeUndefined();
    expect(hexForColorName("Freedom")).toBe("#CCCCCC");
    expect(hexForColorName("Spooky")).toBe("#CCCCCC");
    expect(hexForColorName("Santa")).toBe("#CCCCCC");
  });

  test("counterfactual: the same hexes survive only under their generic names", () => {
    expect(hexForColorName("Navy")).toBe("#1E3A5F");
    expect(hexForColorName("Purple")).toBe("#7C3AED");
    expect(hexForColorName("Red")).toBe("#DC2626");
    expect(hexForColorName("Orange")).toBe("#F97316");
  });

  test("the server mirror table carries no sample names either", () => {
    const src = readFileSync(join(import.meta.dir, "../server/src/actions.ts"), "utf8");
    const start = src.indexOf("const COLOR_HEX");
    const block = src.slice(start, src.indexOf("};", start));
    expect(block).not.toContain("freedom");
    expect(block).not.toContain("spooky");
    expect(block).not.toContain("santa");
    expect(block).toContain('navy: "#1E3A5F"');
  });
});
