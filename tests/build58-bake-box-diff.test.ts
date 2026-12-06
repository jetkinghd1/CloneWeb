import { describe, expect, test } from "bun:test";
import { buildBakedCss, type SectionMeasure } from "../server/src/baking";

// Build 58 · D3 — the bake's mobile layer could never
// correct box properties: declarationsFor's mobile pass
// excluded padding/margin/max-width (the !mobile guard),
// so a centered wrapper's desktop-resolved box (margin
// 0 120px + padding 0 50px at 1440) was baked as a fixed
// base rule and squeezed every mobile column inside it
// (Stepprs sec-region-42 measured 40px of content width
// at 380px — the C1 letter-columns). The mobile layer now
// diffs the box explicitly.

function measure(elements: SectionMeasure["elements"]): SectionMeasure {
  return { found: true, elements };
}
const el = (
  path: string,
  props: Record<string, string>,
): SectionMeasure["elements"][number] => ({
  path,
  tag: "div",
  props,
  neutralized: [],
  rect: { w: 1200, h: 200 },
});

const WRAPPER = "section > div:nth-of-type(1)";

describe("Build 58 · D3 — bake mobile box diff", () => {
  test("mobile margin/padding corrections land in the @media layer", () => {
    const desktop = measure([
      el(WRAPPER, {
        display: "block",
        padding: "0px 50px 0px 50px",
        margin: "0px 120px 0px 120px",
        maxWidth: "1200px",
      }),
    ]);
    const mobile = measure([
      el(WRAPPER, {
        display: "block",
        padding: "0px 15px 0px 15px",
        margin: "0px 0px 0px 0px",
        maxWidth: "1200px",
      }),
    ]);
    const { css } = buildBakedCss("sec-x", desktop, mobile);
    expect(css).toContain("margin: 0px 120px 0px 120px");
    expect(css).toContain("@media (max-width: 767px)");
    const mediaBlock = css.slice(css.indexOf("@media"));
    expect(mediaBlock).toContain("margin: 0px 0px 0px 0px");
    expect(mediaBlock).toContain("padding: 0px 15px 0px 15px");
    // max-width is identical on both sides — no correction
    // (the media QUERY line itself mentions max-width; the
    // rule body must not re-declare it).
    const ruleBody = mediaBlock.slice(mediaBlock.indexOf("{"));
    expect(ruleBody).not.toContain("max-width:");
  });

  test("counterfactual: an identical box emits no mobile box rule", () => {
    const desktop = measure([
      el(WRAPPER, {
        display: "block",
        padding: "0px 20px 0px 20px",
        margin: "0px 0px 0px 0px",
      }),
    ]);
    const mobile = measure([
      el(WRAPPER, {
        display: "block",
        padding: "0px 20px 0px 20px",
        margin: "0px 0px 0px 0px",
      }),
    ]);
    const { css } = buildBakedCss("sec-x", desktop, mobile);
    expect(css).not.toContain("@media");
  });

  test("a max-width that exists only on desktop is released at mobile", () => {
    const desktop = measure([
      el(WRAPPER, { display: "block", maxWidth: "1200px" }),
    ]);
    const mobile = measure([el(WRAPPER, { display: "block" })]);
    const { css } = buildBakedCss("sec-x", desktop, mobile);
    const mediaBlock = css.slice(css.indexOf("@media"));
    expect(mediaBlock).toContain("max-width: none");
  });

  test("a mobile-only padding is emitted (union diff, not intersection)", () => {
    const desktop = measure([el(WRAPPER, { display: "block" })]);
    const mobile = measure([
      el(WRAPPER, { display: "block", padding: "10px 10px 10px 10px" }),
    ]);
    const { css } = buildBakedCss("sec-x", desktop, mobile);
    const mediaBlock = css.slice(css.indexOf("@media"));
    expect(mediaBlock).toContain("padding: 10px 10px 10px 10px");
  });
});
