// Build 57 · WS2 — Tier-B structural belts (Gemini ruling
// 2026-12-06): the Contained-Frame Belt and the Inner
// Media-Frame Belt are CSS recreation from MEASUREMENT
// (geometry map), emitted identically on both surfaces via
// the shared structuralBeltCss helper, and gated so a belt
// never overrides a surviving theme rule. The overflow
// guard's media rule is zero-specificity so formed media
// (.media>img{height:100%}) obeys the theme again.
import { describe, expect, test } from "bun:test";
import { deriveStructuralBeltsBySection } from "../server/src/actions";
import {
  preservedOverflowGuardCss,
  structuralBeltCss,
} from "../client/src/export";

// A full-width section (1440) whose content wrapper sits
// contained + centered at `wrapW`, holding a grid of cards.
function containedMap(wrapW: number, wrapX: number) {
  const entries: Record<string, unknown>[] = [
    { nid: 1, parentNid: 0, tag: "MAIN", cls: "", rect: [0, 0, 1440, 3000] },
    { nid: 2, parentNid: 1, tag: "SECTION", cls: "shopify-section", sec: "sec-contained", secSelf: true, rect: [0, 0, 1440, 900] },
    { nid: 3, parentNid: 2, tag: "DIV", cls: "slider-mobile-gutter page-width", sec: "sec-contained", rect: [wrapX, 0, wrapW, 800] },
    { nid: 4, parentNid: 3, tag: "UL", cls: "grid product-grid", sec: "sec-contained", rect: [wrapX + 50, 0, wrapW - 100, 800] },
  ];
  let nid = 5;
  for (let i = 0; i < 10; i++) {
    entries.push({ nid: nid++, parentNid: 4, tag: "LI", cls: "grid__item", sec: "sec-contained", rect: [wrapX + 50 + i * 90, 0, 85, 300] });
  }
  return entries as never;
}

// A section whose largest media (715x715) is hugged by a
// tall wrapper (722x1985) — the stretched-frame formation.
function mediaFrameMap() {
  return [
    { nid: 1, parentNid: 0, tag: "MAIN", cls: "", rect: [0, 0, 1440, 3000] },
    { nid: 2, parentNid: 1, tag: "SECTION", cls: "shopify-section", sec: "sec-frame", secSelf: true, rect: [0, 0, 1440, 2100] },
    { nid: 3, parentNid: 2, tag: "DIV", cls: "media-wrap", sec: "sec-frame", rect: [100, 0, 722, 1985] },
    { nid: 4, parentNid: 3, tag: "IMG", cls: "", sec: "sec-frame", styles: { objectFit: "cover" }, rect: [100, 0, 715, 715] },
  ] as never;
}

describe("Build 57 WS2 — structural belt derivation", () => {
  test("contained frame: a centered 1200px wrapper in a 1440 viewport earns the belt", () => {
    const belts = deriveStructuralBeltsBySection(containedMap(1200, 120));
    const b = belts.get("sec-contained");
    expect(b?.contained).toEqual({ cls: "slider-mobile-gutter page-width", w: 1200 });
  });

  test("Counterfactual Mutation Assertion: at wrapper width 900 the belt carries 900 (columns scale with the measured width)", () => {
    const belts = deriveStructuralBeltsBySection(containedMap(900, 270));
    const b = belts.get("sec-contained");
    expect(b?.contained?.w).toBe(900);
    const css = structuralBeltCss("csp-sec-x", { containedFrameBelt: b!.contained }, `<div class="slider-mobile-gutter page-width"></div>`, "");
    expect(css).toContain("max-width:900px");
  });

  test("no belt for a wrapper that is not contained (0.97x viewport) or not centered", () => {
    // At 1400 the outer wrapper is disqualified; the belt
    // falls to the next genuinely contained container (the
    // 1300px grid it holds) — never to the wide wrapper.
    const wide = deriveStructuralBeltsBySection(containedMap(1400, 20)).get("sec-contained");
    expect(wide?.contained?.cls).toBe("grid product-grid");
    expect(wide?.contained?.w).toBe(1300);
    // Off-center: wrapper AND grid both break the 24px
    // symmetry bound, so no contained belt exists.
    expect(deriveStructuralBeltsBySection(containedMap(1200, 10)).get("sec-contained")?.contained ?? null).toBeNull();
  });

  test("media frame: the hugging wrapper's measured box + the media's object-fit", () => {
    const belts = deriveStructuralBeltsBySection(mediaFrameMap());
    const b = belts.get("sec-frame");
    expect(b?.mediaFrame).toEqual({ cls: "media-wrap", w: 722, h: 1985, objectFit: "cover" });
  });
});

describe("Build 57 WS2 — belt emission gates (shared helper, both surfaces)", () => {
  const html = `<div class="slider-mobile-gutter page-width"><div class="media-wrap"><img src="x"></div></div>`;
  const belts = {
    containedFrameBelt: { cls: "slider-mobile-gutter page-width", w: 1200 },
    mediaFrameBelt: { cls: "media-wrap", w: 722, h: 1985, objectFit: "cover" },
  };
  test("both belts fire on clean distilled CSS with the measured values", () => {
    const out = structuralBeltCss("csp-sec-x", belts, html, "");
    expect(out).toContain("display:block;max-width:1200px;width:100%;margin-inline:auto;box-sizing:border-box");
    expect(out).toContain("aspect-ratio:722/1985");
    expect(out).toContain("object-fit:cover");
  });
  test("belts fire even when a same-value theme rule exists (a harmless duplicate — the belt value IS the measured box)", () => {
    const css = ".page-width{max-width:1200px;margin:0 auto}.media-wrap{aspect-ratio:722/1985}";
    const out = structuralBeltCss("csp-sec-x", belts, html, css);
    expect(out).toContain("max-width:1200px");
    expect(out).toContain("aspect-ratio:722/1985");
  });
  test("no belt when the measured element is absent from the section html", () => {
    const out = structuralBeltCss("csp-sec-x", belts, `<div class="other"></div>`, "");
    expect(out).toBe("");
  });
});

describe("Build 57 WS2 — overflow guard downgrade", () => {
  test("the media guard is zero-specificity; the scope blowout backstop keeps its strength", () => {
    const css = preservedOverflowGuardCss("scope-x");
    expect(css).toContain(":where(#scope-x) img:where(:not([data-csp-cover]))");
    expect(css).toContain(":where(#scope-x) video:where(:not([data-csp-cover]))");
    expect(css).not.toContain("#scope-x img");
    expect(css).toContain("#scope-x{overflow-x:clip}");
  });
});
