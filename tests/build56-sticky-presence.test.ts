import { describe, expect, test } from "bun:test";
import { deriveStickyBarPresence } from "../server/src/actions";

// Build 56 · G-BEHAVIOR (d) — sticky-bar presence is a
// rendered-geometry fact, not an html markup mention.
describe("Build 56 · G-BEHAVIOR (d) — deriveStickyBarPresence", () => {
  const e = (over: Record<string, unknown>) =>
    ({ nid: 1, parentNid: 0, tag: "DIV", cls: "", rect: [0, 0, 100, 40], styles: { position: "fixed" }, ...over }) as never;
  test("Stepprs-shaped: STICKY-ATC fixed at the viewport's bottom edge → present", () => {
    const map = [e({ tag: "STICKY-ATC", cls: "sticky-atc color-background-1", rect: [0, 975, 1662, 72] })];
    expect(deriveStickyBarPresence(map as never, 1662, 975)).toBe(true);
  });
  test("CloudSole-shaped: fixed canvas + a small currency widget, no bar → absent", () => {
    const map = [
      e({ tag: "CANVAS", rect: [0, 0, 1441, 823] }),
      e({ tag: "DIV", cls: "vitals-currency-converter", rect: [0, 756, 166, 51], text: "AUD" }),
    ];
    expect(deriveStickyBarPresence(map as never, 1441, 823)).toBe(false);
  });
  test("counterfactual: a wide fixed bottom bar with an ATC label under a custom name → present", () => {
    const map = [e({ cls: "my-shop-buybar", rect: [0, 830, 1400, 64], text: "Cloud Insoles — Add to Cart" })];
    expect(deriveStickyBarPresence(map as never, 1440, 900)).toBe(true);
  });
  test("counterfactual: a sticky-atc element that is not fixed/bottom (in-flow template mention) → absent", () => {
    const map = [e({ tag: "STICKY-ATC", cls: "sticky-atc", rect: [0, 200, 1400, 64], styles: { position: "static" } })];
    expect(deriveStickyBarPresence(map as never, 1440, 900)).toBe(false);
  });
});
