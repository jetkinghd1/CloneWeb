import { describe, expect, test } from "bun:test";
import {
  aspectRatioOf,
  buildBakedCss,
  gridTracksToFr,
} from "../server/src/baking";

// Build 55 — baking's pure helpers: fr conversion under
// the structural constraints, and the mobile layer
// carrying ONLY differing properties.

describe("Build 55 · baking helpers", () => {
  test("gridTracksToFr converts px tracks to proportional fr", () => {
    expect(gridTracksToFr("550px 550px")).toBe("minmax(0, 0.5fr) minmax(0, 0.5fr)");
    expect(gridTracksToFr("880px 440px")).toBe("minmax(0, 0.667fr) minmax(0, 0.333fr)");
  });

  test("gridTracksToFr refuses already-fluid or non-track values", () => {
    expect(gridTracksToFr("1fr 2fr")).toBeNull();
    expect(gridTracksToFr("none")).toBeNull();
    expect(gridTracksToFr("")).toBeNull();
  });

  test("aspectRatioOf keeps two-decimal precision, rejects tiny boxes", () => {
    expect(aspectRatioOf(550, 412)).toBe("550/412");
    expect(aspectRatioOf(4, 4)).toBeNull();
  });

  test("buildBakedCss: neutralization folds in; mobile layer only diffs", () => {
    const el = {
      path: "section > div:nth-of-type(1)",
      tag: "div",
      props: {
        display: "grid",
        gridTemplateColumns: "600px 600px",
        columnGap: "24px",
        rowGap: "24px",
        padding: "10px 0px 10px 0px",
        margin: "0px 0px 0px 0px",
      },
      neutralized: ["opacity", "transform"],
      rect: { w: 1200, h: 300 },
    };
    const desktop = { found: true, elements: [el] };
    const mobile = {
      found: true,
      elements: [
        { ...el, props: { ...el.props, gridTemplateColumns: "350px" }, neutralized: [] },
      ],
    };
    const { css, neutralizedCount } = buildBakedCss("sec-x", desktop, mobile);
    expect(css).toContain("grid-template-columns: minmax(0, 0.5fr) minmax(0, 0.5fr)");
    expect(css).toContain("opacity: 1 !important");
    expect(css).toContain("transform: none !important");
    expect(neutralizedCount).toBe(2);
    // No fixed height anywhere (structural constraint).
    expect(css).not.toMatch(/[{;]\s*height:/);
    const mediaPart = css.split("@media (max-width: 767px)")[1] ?? "";
    expect(mediaPart).toContain("grid-template-columns");
    // Padding does not differ -> absent from mobile layer.
    expect(mediaPart).not.toContain("padding");
  });
});
