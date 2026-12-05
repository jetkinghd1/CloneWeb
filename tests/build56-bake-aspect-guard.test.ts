import { describe, expect, test } from "bun:test";
import { untrustedMediaPaths } from "../server/src/baking";

// Build 56 · bake aspect guard (restored from the 55C
// inventory): a replay aspect that contradicts the live
// geometry map is never stamped.
describe("Build 56 · bake aspect guard — untrustedMediaPaths", () => {
  const el = (tag: string, w: number, h: number, path: string) =>
    ({ tag, path, rect: { w, h }, props: {}, neutralized: [] }) as never;
  test("JS-sized video: replay 510x150 vs live 510x510 → untrusted", () => {
    const bad = untrustedMediaPaths([el("video", 510, 150, "s/v")] as never, [{ w: 510, h: 510 }]);
    expect([...bad]).toEqual(["s/v"]);
  });
  test("counterfactual: replay aspect agrees with the map → trusted", () => {
    const bad = untrustedMediaPaths([el("img", 400, 300, "s/i")] as never, [{ w: 800, h: 600 }]);
    expect(bad.size).toBe(0);
  });
  test("count divergence (loop clones) abandons pairing — nothing un-trusted", () => {
    const bad = untrustedMediaPaths([el("img", 100, 300, "s/i")] as never, [{ w: 100, h: 100 }, { w: 100, h: 100 }, { w: 100, h: 100 }]);
    expect(bad.size).toBe(0);
  });
  test("no map media → no un-trusting", () => {
    expect(untrustedMediaPaths([el("img", 100, 300, "s/i")] as never, []).size).toBe(0);
  });
});
