/**
 * verify:oracle self-check (G2, 2026-12-01): the gate must
 * pass on the real src tree (only the declared allowlist
 * presets appear) and must CATCH an injected fingerprint —
 * the inject-and-remove proof the handoff requires.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error plain .mjs gate module
import { scanOracle, stripComments } from "../scripts/verify-oracle.mjs";

describe("verify:oracle gate", () => {
  test("the real src tree is clean outside the declared allowlist", () => {
    const violations = scanOracle(join(import.meta.dir, ".."));
    expect(violations).toEqual([]);
  });

  test("an injected fingerprint in code is caught; the same text in a comment is not", () => {
    const root = join(import.meta.dir, "..", ".oracle-selftest");
    try {
      mkdirSync(join(root, "client/src"), { recursive: true });
      writeFileSync(
        join(root, "client/src/injected.ts"),
        `export const demo = "https://stepprs.com/products/massage";\n// provenance note: measured on stepprs, see report\n`,
      );
      const violations = scanOracle(root);
      // The injected line matches two patterns (domain + brand);
      // the comment line must match none.
      expect(violations.length).toBeGreaterThanOrEqual(1);
      expect(violations.every((v) => v.file === "client/src/injected.ts" && v.line === 1)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("comment stripping keeps string contents intact", () => {
    const src = `const u = "https://x.com//a"; // stepprs\nconst v = 'feetyfirst';`;
    const stripped = stripComments(src);
    expect(stripped).toContain("https://x.com//a");
    expect(stripped).toContain("feetyfirst");
    expect(stripped).not.toContain("stepprs");
  });
});
