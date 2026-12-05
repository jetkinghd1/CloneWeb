import { describe, expect, test } from "bun:test";
import { deriveMulticolumnBelt } from "../server/src/actions";
import { preservedSectionHtml } from "../client/src/export";

// Build 56 · G-COMPONENT-CSS — the Dawn multicolumn image
// wrapper is recreated from measured geometry when the
// capture's CSS bundle lacks the component rules.
describe("Build 56 · G-COMPONENT-CSS — deriveMulticolumnBelt", () => {
  const entry = (sec: string, cls: string, w: number, h: number) =>
    ({ nid: Math.random() * 1e6, parentNid: 0, tag: "DIV", cls, sec, secSelf: false, rect: [0, 0, w, h] }) as never;
  const grid = (cardW: number, wrapW: number, wrapH: number) => [
    entry("s-m", "multicolumn-card", cardW, 400), entry("s-m", "multicolumn-card__image-wrapper multicolumn-card__image-wrapper--full-width", wrapW, wrapH),
    entry("s-m", "multicolumn-card", cardW, 400), entry("s-m", "multicolumn-card__image-wrapper", wrapW, wrapH),
    entry("s-m", "multicolumn-card", cardW, 400), entry("s-m", "multicolumn-card__image-wrapper", wrapW, wrapH),
  ];
  test("FeetyFirst-shaped grid: 81.4% share, 219/244 box", () => {
    expect(deriveMulticolumnBelt(grid(269, 219, 244) as never, "s-m")).toEqual({ widthPct: 81.4, w: 219, h: 244 });
  });
  test("counterfactual CloudSole-shaped grid: 87.8%, 215/269", () => {
    expect(deriveMulticolumnBelt(grid(245, 215, 269) as never, "s-m")).toEqual({ widthPct: 87.8, w: 215, h: 269 });
  });
  test("full-width wrapper: nothing to recreate (null)", () => {
    expect(deriveMulticolumnBelt(grid(245, 245, 269) as never, "s-m")).toBeNull();
    expect(deriveMulticolumnBelt([] as never, "s-m")).toBeNull();
  });
});

describe("Build 56 · G-COMPONENT-CSS — renderer belt", () => {
  const section = (css: string) => ({
    id: "sec-m",
    html: `<ul class="multicolumn-list"><li class="multicolumn-card"><div class="multicolumn-card__image-wrapper"><div class="media"><img src="https://cdn.example.com/a.jpg"></div></div></li></ul>`,
    css,
    settings: [],
    blocks: [],
    multicolumnBelt: { widthPct: 81.4, w: 219, h: 244 },
  });
  test("belt fires when the distilled CSS has no wrapper sizing rule", () => {
    const html = preservedSectionHtml(section(".multicolumn-list{display:flex}") as never);
    expect(html).toContain(".multicolumn-card__image-wrapper{width:81.4%");
    expect(html).toContain("aspect-ratio:219/244");
  });
  test("counterfactual: a real wrapper rule in the CSS suppresses the belt", () => {
    const html = preservedSectionHtml(section(".multicolumn-card__image-wrapper{width:50%}") as never);
    expect(html).not.toContain("width:81.4%");
  });
});

describe("Build 56 · G-COMPONENT-CSS — real capture sec format", () => {
  test("map secs carry the shopify-section- prefix; the draft id does not", () => {
    const entry = (sec: string, cls: string, w: number, h: number) =>
      ({ nid: Math.random() * 1e6, parentNid: 0, tag: "DIV", cls, sec, secSelf: false, rect: [0, 0, w, h] }) as never;
    const map = [
      entry("shopify-section-template--1__multicolumn_x", "multicolumn-card", 269, 400),
      entry("shopify-section-template--1__multicolumn_x", "multicolumn-card__image-wrapper", 219, 244),
      entry("shopify-section-template--1__multicolumn_x", "multicolumn-card", 269, 400),
      entry("shopify-section-template--1__multicolumn_x", "multicolumn-card__image-wrapper", 219, 244),
    ];
    expect(deriveMulticolumnBelt(map as never, "template--1__multicolumn_x")).toEqual({ widthPct: 81.4, w: 219, h: 244 });
  });
});
