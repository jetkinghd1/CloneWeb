import { describe, expect, test } from "bun:test";

// Build 55C · R1 — the Dawn media belt is a true fallback:
// it must not fire over a section ratio rule that distillation
// carried, at ANY ratio value (counterfactual), and must not
// double-form a box a ::before spacer already forms.
describe("Build 55C · R1 — Dawn media belt vs section ratio rules", () => {
  const base = {
    id: "sec-x",
    regionId: "x",
    moduleId: "generic_block",
    settings: [],
    blocks: [],
  } as never;

  test("a distilled modifier-class ratio rule (125%) keeps the belt's ratio part OFF", async () => {
    const { preservedSectionHtml } = await import("../client/src/export");
    const out = preservedSectionHtml({
      ...base,
      html: `<div class="multicolumn-card"><div class="media media--transparent media--portrait"><img src="x.jpg"></div></div>`,
      css: "#csp-sec-sec-x .media--portrait{padding-bottom:125%}",
    } as never);
    expect(out).not.toContain(":where(.media){padding-bottom");
    expect(out).toContain("media--portrait{padding-bottom:125%}");
  });

  test("counterfactual: the same shape at 75% (landscape) also keeps the belt OFF", async () => {
    const { preservedSectionHtml } = await import("../client/src/export");
    const out = preservedSectionHtml({
      ...base,
      html: `<div class="multicolumn-card"><div class="media media--transparent media--landscape"><img src="x.jpg"></div></div>`,
      css: "#csp-sec-sec-x .media--landscape{padding-bottom:75%}",
    } as never);
    expect(out).not.toContain(":where(.media){padding-bottom");
  });

  test("a ::before spacer rule (Shrine .ratio shape) keeps the belt OFF — no double-forming", async () => {
    const { preservedSectionHtml } = await import("../client/src/export");
    const out = preservedSectionHtml({
      ...base,
      html: `<div class="image-slide__image media media--transparent ratio" style="--ratio-percent: 133.33%"><div class="video-container"></div></div>`,
      css: "#csp-sec-sec-x .ratio::before{content:\"\";padding-bottom:var(--ratio-percent)}",
    } as never);
    expect(out).not.toContain(":where(.media){padding-bottom");
  });

  test("no ratio rule anywhere: the belt still forms the box (B6 fallback intact)", async () => {
    const { preservedSectionHtml } = await import("../client/src/export");
    const out = preservedSectionHtml({
      ...base,
      html: `<div class="card"><div class="card__media"><div class="media media--transparent"><img src="x.jpg"></div></div></div>`,
      css: ".card{display:block}",
    } as never);
    expect(out).toContain(":where(.media){padding-bottom:var(--ratio-percent,100%)}");
    expect(out).toContain(".card__media{position:relative");
  });

  test("an aspect-ratio forming rule also counts (not only padding)", async () => {
    const { preservedSectionHtml } = await import("../client/src/export");
    const out = preservedSectionHtml({
      ...base,
      html: `<div class="media media--square"><img src="x.jpg"></div>`,
      css: "#csp-sec-sec-x .media--square{aspect-ratio:1/1}",
    } as never);
    expect(out).not.toContain(":where(.media){padding-bottom");
  });
});

describe("Build 55C · R1 — Gemini mutation counterfactual (--ratio-percent)", () => {
  const base = {
    id: "sec-x",
    regionId: "x",
    moduleId: "generic_block",
    settings: [],
    blocks: [],
  } as never;

  // The SAME section shape at two ratio values: the emitted
  // clone must carry each value verbatim (the ::before
  // spacer forms padding-bottom from it), with no belt rule
  // competing — so the rendered heights follow the mutated
  // values (56.25% -> 16:9 box, 125% -> 4:5 box).
  for (const pct of ["56.25%", "125%"]) {
    test(`--ratio-percent ${pct}: value flows through, belt stays OFF`, async () => {
      const { preservedSectionHtml } = await import("../client/src/export");
      const out = preservedSectionHtml({
        ...base,
        html: `<div class="image-slide__image media ratio" style="--ratio-percent: ${pct}"><img src="x.jpg"></div>`,
        css: "#csp-sec-sec-x .ratio::before{content:\\\"\\\";padding-bottom:var(--ratio-percent)}",
      } as never);
      expect(out).toContain(`--ratio-percent: ${pct}`);
      expect(out).toContain("padding-bottom:var(--ratio-percent)");
      expect(out).not.toContain(":where(.media){padding-bottom");
    });
  }
});
