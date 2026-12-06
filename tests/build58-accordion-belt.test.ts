import { describe, expect, test } from "bun:test";
import { deriveAccordionBeltsBySection } from "../server/src/actions";
import { accordionBeltCss } from "../client/src/export";

// Build 58 · A5b — the accordion belt: a preserved
// DETAILS/SUMMARY section's summary formation (flex row +
// measured padding + margin-free title) lives in a linked
// component stylesheet the clone never loads; the clone's
// rows stacked and grew (FeetyFirst 79 vs measured 50,
// moduleBox drift 33%). The belt is derived only from
// summaries the map RECORDS as flex.

const entry = (o: Record<string, unknown>) => o as never;
const SEC = "shopify-section-tpl__collapsible_1";
const row = (base: number, y: number) => [
  entry({ nid: base, parentNid: 1, sec: SEC, tag: "DETAILS", cls: "accordion", rect: [368, y, 704, 50] }),
  entry({ nid: base + 1, parentNid: base, sec: SEC, tag: "SUMMARY", cls: "", rect: [368, y, 704, 50], styles: { display: "flex" } }),
  entry({ nid: base + 2, parentNid: base + 1, sec: SEC, tag: "H3", cls: "accordion__title inline-richtext h4", rect: [393, y + 15, 600, 20], text: "Question?" }),
];
const MAP = [
  entry({ nid: 1, parentNid: 0, sec: SEC, secSelf: true, tag: "SECTION", cls: "shopify-section", rect: [0, 0, 1439, 461] }),
  ...row(10, 100), ...row(20, 151), ...row(30, 202), ...row(40, 253),
];
describe("Build 58 · A5b — deriveAccordionBeltsBySection + accordionBeltCss", () => {
  test("the belt is measured from the recorded flex summaries", () => {
    const belts = deriveAccordionBeltsBySection(MAP as never);
    expect(belts.get("tpl__collapsible_1")).toEqual({
      summaryH: 50, padY: 15, titleCls: "accordion__title inline-richtext h4",
    });
  });
  test("counterfactual: summaries not recorded as flex derive nothing", () => {
    const block = MAP.map((e) =>
      (e as { tag?: string }).tag === "SUMMARY" ? { ...e, styles: { display: "block" } } : e,
    );
    expect(deriveAccordionBeltsBySection(block as never).size).toBe(0);
  });
  test("counterfactual: fewer than 3 rows derives nothing", () => {
    expect(deriveAccordionBeltsBySection(MAP.slice(0, 7) as never).size).toBe(0);
  });
  test("the CSS restates the measured formation; foreign summary rules do not suppress it", () => {
    const p = { accordionBelt: { summaryH: 50, padY: 15, titleCls: "accordion__title inline-richtext h4" } } as never;
    const html = `<details><summary><h3 class="accordion__title inline-richtext h4">Q</h3></summary></details>`;
    const css = accordionBeltCss("csp-sec-s1", p, html, "");
    expect(css).toContain("details summary{display:flex;align-items:center;padding:15px 0}");
    expect(css).toContain("margin:0;flex:1");
    // The distilled bundle's cart-drawer summary rule is a
    // foreign component's formation — it must not gate the
    // accordion belt (the FeetyFirst false gate).
    const foreign = ".drawer__footer summary { display: flex; padding: 15px 28px 15px 0px; }";
    expect(accordionBeltCss("csp-sec-s1", p, html, foreign)).toContain("padding:15px 0");
    expect(accordionBeltCss("csp-sec-s1", {} as never, html, "")).toBe("");
  });
});
