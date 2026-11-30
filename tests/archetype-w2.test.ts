// Archetype wave 2 — split-media-text unification + the eBook /
// before-after construct rebuilds. The constructs are pinned to
// the SOURCE's own evidence, not the clone's old measurements:
//  - eBook: Dawn image-with-text --adapt (analyzer-captured
//    markup): cover at NATURAL aspect in the media column of a
//    page-width section. The old 165px / 5:8 / object-fit-cover
//    frame cropped the square mockup and shrank the painted
//    book — the "sách bị co" defect. (The media/text split was
//    first locked at 40% of 955px from clone-side geometry and
//    corrected to the source's DECLARED 35%/65% in the Stage-3
//    repair round — see the ebook test below.)
//  - Before/After: Dawn comparison-slider CSS (captured
//    stepprs-base.css): widget max-width 45rem (=450px at the
//    62.5% root), underlay image in flow defining the box height,
//    overlay clipped at the handle (source input value=50),
//    labels inside the top corners, dark circle handle, divider
//    overshooting the box (~50px visible below on the live page).

import { describe, expect, test } from "bun:test";
import { blankForm, type CloneForm } from "../client/src/clone-shared";
import { sectionHtml } from "../client/src/export";

function ebookForm(): CloneForm {
  const form = blankForm();
  form.ebookTitle = "Foot Health Mastery";
  form.ebookText = "A free guide.";
  form.ebookImage = "https://cdn.example.com/files/book.jpg";
  return form;
}

function baForm(): CloneForm {
  const form = blankForm();
  form.beforeImage = "https://cdn.example.com/files/left.jpg";
  form.afterImage = "https://cdn.example.com/files/right.jpg";
  return form;
}

describe("archetype w2 — ebook --adapt construct", () => {
  const html = sectionHtml("ebook", ebookForm(), {}) ?? "";

  test("cover paints at natural aspect — no crop frame", () => {
    expect(html).toContain('style="width:100%;height:auto;');
    expect(html).not.toContain("aspect-ratio:5/8");
    expect(html).not.toContain("object-fit:cover");
  });

  // IR-DRIVEN SPLIT (Stage-3 repair, 2026-11-30, oracle rule):
  // the media column follows form.ebookMediaPct — the value the
  // analyzer measured from the source section's declared styles
  // (on the sample: 35%). This test originally pinned "40% of
  // 955px" (a pair of compensating errors), then briefly a
  // hardcoded 35% — both wrong in the same way: the renderer
  // must follow the IR at ANY value, and fall back to the
  // archetype's neutral 50 (Dawn's medium tier) when unmeasured.
  test("media column follows the measured IR split", () => {
    const measured = ebookForm();
    measured.ebookMediaPct = 35;
    expect(sectionHtml("ebook", measured, {}) ?? "").toContain("flex:0 0 35%");
  });

  test("counterfactual: a different store's 42% split renders 42%", () => {
    const other = ebookForm();
    other.ebookMediaPct = 42;
    expect(sectionHtml("ebook", other, {}) ?? "").toContain("flex:0 0 42%");
  });

  test("unmeasured drafts render the neutral 50, not a fitted value", () => {
    expect(html).toContain("flex:0 0 50%");
    expect(html).not.toContain("flex:0 0 35%");
  });
});

describe("archetype w2 — before/after comparison-slider construct", () => {
  const html = sectionHtml("difference", baForm(), {}) ?? "";

  test("widget is the source's 45rem (450px), height from the underlay image", () => {
    expect(html).toContain("max-width:450px");
    expect(html).toContain(".cspba-under img{width:100%;height:auto");
    expect(html).not.toContain("aspect-ratio:19/20");
    expect(html).not.toContain("max-width:680px");
  });

  test("labels sit inside the box corners; dark handle; divider overshoots", () => {
    expect(html).toContain("data-ba-labels");
    expect(html).toContain("cspba-label cspba-label-b");
    expect(html).toContain("cspba-label cspba-label-a");
    expect(html).toContain("background:#111");
    expect(html).toContain("height:calc(100% + 50px)");
  });

  test("empty pair renders nothing (wave 1 flag semantics)", () => {
    const empty = blankForm();
    expect(sectionHtml("difference", empty, {}) ?? "").not.toContain("cspba");
  });
});

describe("archetype w2 — split-media layout records reproduce historical geometry", () => {
  test("intro row: text flex 1/min 240, media flex 1/min 260", () => {
    const form = blankForm();
    form.tagline = "Walk Pain-Free";
    form.introImage = "https://cdn.example.com/files/intro.jpg";
    const html = sectionHtml("intro", form, {}) ?? "";
    expect(html).toContain("flex:1;min-width:240px");
    expect(html).toContain("flex:1;min-width:260px");
    expect(html).toContain("flex-direction:row");
  });

  test("expert side row: container 900, media flex 1/min 240, text flex 1.2/min 260", () => {
    const form = blankForm();
    form.expertQuote = "It works.";
    form.expertImage = "https://cdn.example.com/files/expert.jpg";
    form.moduleStyles = {
      ...(form.moduleStyles ?? {}),
      expert: { mediaSide: "left" },
    } as CloneForm["moduleStyles"];
    const html = sectionHtml("expert", form, {}) ?? "";
    expect(html).toContain("max-width:900px;margin:0 auto;display:flex");
    expect(html).toContain("flex:1;min-width:240px");
    expect(html).toContain("flex:1.2;min-width:260px");
  });
});
