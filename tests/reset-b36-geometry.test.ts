// Build-36 round, Mục A — shared primitives consume role-box
// geometry: split basis/valign, envelope merge, CTA semantics,
// use-case carousel geometry.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDeterministicDraft,
  resolveSplitMedia,
  resolveUseCaseGeometry,
  stampEvidence,
} from "../server/src/actions.ts";
import { blankForm, applyDraft } from "../client/src/clone-shared.ts";
import { sectionHtml } from "../client/src/export.ts";
import type { RoleBoxSection } from "../client/src/rolebox.ts";

const introBox: RoleBoxSection = {
  key: "s1",
  headingHash: "",
  viewportWidth: 1662,
  moduleAR: 0.374,
  sectionId: "sec-intro",
  media: { fillH: 1, fillW: 1, frameAR: 1, contentAR: 1, naturalAR: 1, yOff: 0, frameX: 0.5, frameW: 0.3308 },
  columns: {
    boxes: [
      { x: 0.5, y: 0.058, w: 0.3308, h: 0.884 },
      { x: 0.169, y: 0.058, w: 0.3308, h: 0.884 },
    ],
    mediaTextHRatio: 1,
  },
  heading: { x: 0.231, y: 0.362, w: 0.207 },
} as RoleBoxSection;

describe("split resolution — columns-relative basis + valign", () => {
  test("Stepprs intro role box resolves to 50% right + centered text (not 33.1 module-relative)", () => {
    const res = resolveSplitMedia({ roleBoxes: [introBox], sectionId: "sec-intro", headingText: "" });
    expect(res.provenance).toBe("observed");
    expect(res.pct).toBe(50);
    expect(res.side).toBe("right");
    expect(res.textVAlign).toBe("center");
  });

  test("counterfactual: a 35/65 split with a top heading resolves 35 + top", () => {
    const box = structuredClone(introBox) as RoleBoxSection;
    box.columns!.boxes = [
      { x: 0.169, y: 0, w: 0.2316, h: 1 },
      { x: 0.4007, y: 0, w: 0.4301, h: 1 },
    ];
    box.media = { ...box.media!, frameX: 0.169, frameW: 0.2316 };
    box.heading = { x: 0.42, y: 0.03, w: 0.22 };
    const res = resolveSplitMedia({ roleBoxes: [box], sectionId: "sec-intro", headingText: "" });
    expect(res.pct).toBe(35);
    expect(res.side).toBe("left");
    expect(res.textVAlign).toBe("top");
  });
});

describe("stampEvidence merge", () => {
  test("a second stamp without introSplit preserves introSplitMedia", () => {
    const draft = buildDeterministicDraft("", "https://example.com/p", {}).draft;
    const split = { pct: 35, side: "left" as const, provenance: "observed" as const, source: "companion-geometry" };
    stampEvidence(draft, { split, introSplit: { pct: 50, side: "right", provenance: "observed", source: "companion-geometry", textVAlign: "center" }, marqueeScanned: true, colorJsonScanned: true, countdownScanned: true });
    stampEvidence(draft, { split, marqueeScanned: true, colorJsonScanned: true, countdownScanned: true });
    const ev = JSON.parse(draft.evidenceJson);
    expect(ev.introSplitMedia?.pct).toBe(50);
    expect(ev.introSplitMedia?.textVAlign).toBe("center");
    expect(ev.splitMedia?.pct).toBe(35);
  });
});

describe("use-case carousel geometry", () => {
  const sliderBox: RoleBoxSection = {
    key: "s2",
    headingHash: "",
    viewportWidth: 1662,
    moduleAR: 0.442,
    media: { fillH: 0.91, fillW: 0.241, frameAR: 3.77, contentAR: 1, naturalAR: 1, yOff: 0, frameX: 0, frameW: 1 },
    items: { count: 5, axis: "x", w: 0.241, h: 0.6 },
    nav: { prevCx: 0.015, nextCx: 0.985, span: 0.97, cy: 0.557 },
    heading: { x: 0.362, y: 0.117, w: 0.276 },
  } as unknown as RoleBoxSection;

  test("Stepprs-shaped slider box resolves slidePct 24.1, aspect 1, nav, full-bleed, centered heading", () => {
    const { headingHashOf } = require("../server/src/actions.ts");
    const box = { ...sliderBox, headingHash: headingHashOf("Built for All Purposes") };
    const geo = resolveUseCaseGeometry([box as RoleBoxSection], "Built for All Purposes");
    expect(geo).toMatchObject({ slidePct: 24.1, mediaAspect: 1, nav: true, fullBleed: true, headingAlign: "center" });
  });

  test("renderer consumes the IR: measured basis + arrows + square aspect; unmeasured keeps defaults", () => {
    const base = blankForm();
    base.useCases = [
      { label: "Adventure", image: "https://cdn.example.com/a.jpg" },
      { label: "Lifestyle", image: "https://cdn.example.com/b.jpg" },
      { label: "Work", image: "https://cdn.example.com/c.jpg" },
    ];
    base.images = base.useCases.map((u) => ({ url: u.image, alt: "", included: true, origin: "page" }) as never);
    const measured = sectionHtml("use_cases", { ...base, useCaseSlidePct: 24.1, useCaseMediaAspect: 1, useCaseNav: true, useCaseFullBleed: true, useCaseHeadingAlign: "center" }, { showImageFrames: false } as never);
    expect(measured).toContain("flex-basis:24.1%");
    expect(measured).toContain('class="cspuc-arrow prev"');
    expect(measured).toContain("aspect-ratio:1/1");
    expect(measured).toContain("width:100cqw");
    const plain = sectionHtml("use_cases", base, { showImageFrames: false } as never);
    expect(plain).toContain("flex-basis:33.333%");
    expect(plain).not.toContain('class="cspuc-arrow prev"');
    expect(plain).toContain("aspect-ratio:4/5");
  });

  test("intro renderer: measured split stretches columns + centers text", () => {
    const base = blankForm();
    base.tagline = "Walk Pain-Free";
    base.introHeading = "Walk Pain-Free";
    base.introText = "Some intro copy.";
    base.introImage = "https://cdn.example.com/intro.jpg";
    const html = sectionHtml("intro", { ...base, introMediaPct: 50, introMediaSide: "right", introTextVAlign: "center" }, { showImageFrames: false } as never);
    expect(html).toContain("align-items:stretch");
    expect(html).toContain("justify-content:center");
    expect(html).toContain("flex:50 1 0%");
  });
});

describe("split row side composition", () => {
  test("intro (text-first DOM): side right renders media rightmost, side left mirrors", () => {
    const base = blankForm();
    base.introHeading = "Walk Pain-Free";
    base.introText = "Copy.";
    base.introImage = "https://cdn.example.com/intro.jpg";
    const right = sectionHtml("intro", { ...base, introMediaPct: 50, introMediaSide: "right" }, { showImageFrames: false } as never)!;
    // text-first DOM + flex-direction:row → media is the last
    // (rightmost) column.
    expect(right).toContain("flex-direction:row\"");
    expect(right.indexOf("Walk Pain-Free")).toBeLessThan(right.indexOf("cdn.example.com/intro.jpg"));
    const left = sectionHtml("intro", { ...base, introMediaPct: 50, introMediaSide: "left" }, { showImageFrames: false } as never)!;
    expect(left).toContain("flex-direction:row-reverse\"");
  });
});
