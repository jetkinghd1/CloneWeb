import { describe, expect, test } from "bun:test";
import { anchorMarqueeStrips } from "../server/src/actions";

describe("Build 54 · B4 — marquee strip anchoring", () => {
  const headings = [
    { text: "Difference", offset: 1000, level: 2 },
    { text: "Unmapped blurb", offset: 5000, level: 2 },
  ] as any;
  const mapped = new Map<string, any>([
    ["difference", { text: "Difference", offset: 1000, level: 2 }],
    ["faq", { text: "FAQ", offset: 9000, level: 2 }],
  ]);
  test("an end-of-page strip after an unmapped heading anchors after the last mapped module above it", () => {
    const out = anchorMarqueeStrips(
      [{ items: ["a"], offset: 100 } as any, { items: ["tail"], offset: 20000 } as any],
      headings,
      mapped,
    );
    expect(out[1]!.after).toBe("faq");
    expect(out[1]!.before).toBeUndefined();
  });
  test("a strip before every mapped module anchors before the first", () => {
    const out = anchorMarqueeStrips([{ items: ["top"], offset: 10 } as any], headings, mapped);
    expect(out[0]!.before).toBe("difference");
  });
  test("counterfactual: a strip right after a module heading still anchors to that module", () => {
    const out = anchorMarqueeStrips([{ items: ["x"], offset: 1500 } as any], headings, mapped);
    expect(out[0]!.after).toBe("difference");
  });
});
