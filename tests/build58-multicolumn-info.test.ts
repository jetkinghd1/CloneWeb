import { describe, expect, test } from "bun:test";
import { deriveMulticolumnBelt } from "../server/src/actions";

// Build 58 · A5a — the multicolumn belt learns the card's
// full internal formation from the geometry map: the info
// box's measured padding (25px on FeetyFirst, from the
// component stylesheet the capture's cssBundle lacks) and
// the card's measured background (white — its absence also
// broke the geometry probe's frame-climb symmetry: the
// source's media frame is the card, the clone's stopped
// at the image wrapper). Both ride the existing belt and
// its absence gates in the renderers.

const entry = (o: Record<string, unknown>) => o as never;
const SEC = "tpl__multicolumn_1";
const MAP = [
  entry({ nid: 1, parentNid: 0, sec: `shopify-section-${SEC}`, secSelf: true, tag: "SECTION", cls: "shopify-section", rect: [0, 0, 1400, 489] }),
  entry({ nid: 2, parentNid: 1, sec: `shopify-section-${SEC}`, tag: "LI", cls: "multicolumn-list__item", rect: [170, 36, 269, 417] }),
  entry({ nid: 3, parentNid: 2, sec: `shopify-section-${SEC}`, tag: "DIV", cls: "multicolumn-card content-container", rect: [170, 36, 269, 417], styles: { backgroundColor: "rgb(255, 255, 255)" } }),
  entry({ nid: 4, parentNid: 3, sec: `shopify-section-${SEC}`, tag: "DIV", cls: "multicolumn-card__image-wrapper", rect: [195, 36, 219, 244] }),
  entry({ nid: 5, parentNid: 3, sec: `shopify-section-${SEC}`, tag: "DIV", cls: "multicolumn-card__info", rect: [170, 280, 269, 173] }),
  entry({ nid: 6, parentNid: 5, sec: `shopify-section-${SEC}`, tag: "H3", cls: "inline-richtext", rect: [195, 305, 219, 27], text: "Improve Your Posture" }),
  entry({ nid: 7, parentNid: 5, sec: `shopify-section-${SEC}`, tag: "DIV", cls: "rte", rect: [195, 342, 219, 86], text: "Structured arch support helps." }),
];
describe("Build 58 · A5a — multicolumn belt info formation", () => {
  const belt = deriveMulticolumnBelt(MAP as never, SEC);
  test("infoPad is measured from the info box vs its content union", () => {
    expect(belt?.infoPad).toEqual({ top: 25, side: 25, bottom: 25 });
  });
  test("cardBg is the median card's measured background", () => {
    expect(belt?.cardBg).toBe("rgb(255, 255, 255)");
  });
  test("counterfactual: a transparent card background yields no cardBg", () => {
    const clear = MAP.map((e) =>
      (e as { cls?: string }).cls?.includes("multicolumn-card content")
        ? { ...e, styles: { backgroundColor: "rgba(0, 0, 0, 0)" } }
        : e,
    );
    expect(deriveMulticolumnBelt(clear as never, SEC)?.cardBg).toBeUndefined();
  });
  test("counterfactual: flush info content yields no infoPad", () => {
    const flush = MAP.map((e) => {
      const c = { ...e } as { rect?: number[] };
      if (c.rect && (e as { nid: number }).nid >= 5) c.rect = [170, 280, 269, 173].map((v, i) => (i === 0 ? 170 : v)) as number[];
      return e;
    });
    // move content children flush against the info box edges
    const moved = MAP.map((e) => {
      const n = (e as { nid: number }).nid;
      if (n === 6) return { ...e, rect: [170, 280, 269, 27] };
      if (n === 7) return { ...e, rect: [170, 307, 269, 146] };
      return e;
    });
    expect(deriveMulticolumnBelt(moved as never, SEC)?.infoPad).toBeUndefined();
    void flush;
  });
});
