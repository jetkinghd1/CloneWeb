// Stage-3 repair round (build 21 → next): the three defects the
// user + main-agent measured on the production verification page.
// Each fix lands as a GENERAL construct, not a page patch:
//  1. Seamless marquee — the loop is two identical groups, each
//     repeated until it spans >= ~300 chars, animated by exactly
//     one group width. The old mechanism (padding-left:100% +
//     sequence x2 + translateX(-100%) of the whole track) had
//     entry/exit empty phases by construction (~31% of the cycle
//     draining on the 🧡 strip the user photographed).
//  2. UGC chrome — the play toggle is a FIXED 56px (source
//     re-measured Ø55-60 with a thin ring), not a %-of-frame
//     clamp that rendered up to 72px; prev/next WRAP (the body-
//     carousel loop standard) instead of clamping + disabling
//     at the ends.
//  3. eBook — covered in archetype-w2.test.ts (declared 35/65
//     split) + analyzer.test.ts (declared-width evidence).

import { describe, expect, test } from "bun:test";
import { blankForm, type CloneForm } from "../client/src/clone-shared";
import { marqueeStripHtml, sectionHtml } from "../client/src/export";
import {
  extractImageWithTextSide,
  extractImageWithTextSplit,
  extractMarqueeFontPx,
  extractUgcPlayPx,
} from "../server/src/actions";

describe("stage3 repair — seamless marquee", () => {
  const form = blankForm();
  const html = marqueeStripHtml(form, [
    "🧡 Relief from pain, strain & discomfort",
    "🧡 Arch support & massage points",
    "🧡 Temperature regulation & ventilation",
    "🧡 Boost in self-confidence",
    "🧡 Removes bad odor",
  ]) as string;

  test("track is two identical groups animated by one group width", () => {
    expect(html).toContain("data-marquee-track");
    expect(html).toContain("transform:translateX(-50%)");
    expect(html).not.toContain("padding-left:100%");
    const groups = html.match(/<span style="display:inline-block;padding-right:0\.6em">/g) ?? [];
    expect(groups.length).toBe(2);
  });

  test("each group spans at least ~300 chars of sequence", () => {
    const first = html.split('padding-right:0.6em">')[1] ?? "";
    const groupHtml = first.split("</span>")[0] ?? "";
    const text = groupHtml.replace(/&nbsp;|•|<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    expect(text.length).toBeGreaterThanOrEqual(280);
  });

  test("short sequences repeat more times than long ones", () => {
    const short = marqueeStripHtml(form, ["SALE", "FREE EBOOK"]) as string;
    const occurrences = short.split("SALE").length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(20);
  });
});

describe("stage3 repair — ugc chrome", () => {
  function ugcForm(): CloneForm {
    const form = blankForm();
    form.ugcImages = [
      { url: "https://cdn.example.com/a.jpg", video: "https://cdn.example.com/a.mp4", alt: "a" },
      { url: "https://cdn.example.com/b.jpg", video: "https://cdn.example.com/b.mp4", alt: "b" },
    ] as CloneForm["ugcImages"];
    return form;
  }
  const html = sectionHtml("ugc", ugcForm(), {}) ?? "";

  test("unmeasured pages render the library-standard 56px toggle", () => {
    expect(html).toContain("width:56px;height:56px");
    expect(html).not.toContain("clamp(46px,19%,72px)");
  });

  test("counterfactual: a measured 72px toggle renders 72px", () => {
    const other = ugcForm();
    other.ugcPlayPx = 72;
    const rendered = sectionHtml("ugc", other, {}) ?? "";
    expect(rendered).toContain("width:72px;height:72px");
  });

  test("prev/next wrap: no disabled-at-ends state remains", () => {
    expect(html).not.toContain("prev.disabled");
    expect(html).not.toContain("next.disabled");
    expect(html).toContain("((n%len)+len)%len");
  });

  test("arrows anchor to the carousel frame edges, never to a card (2026-12-01 recurrence)", () => {
    // The arrows belong to the stage: prev centre 22px from
    // the stage's left edge, next centre 22px from its right
    // edge, at EVERY width. A desktop container rule once
    // re-anchored the next arrow to the first card's right
    // edge (right:calc(38% - 22px) — the card is 62% wide),
    // which read as a control row bunched over card 1 while
    // every behaviour gate stayed green. The geometric proof
    // lives in verify:layout (it measures the rendered
    // boxes and went red with exactly that rule restored);
    // this contract keeps the rule from coming back.
    expect(html).toContain(".cspugc-arrow.prev{left:22px;");
    expect(html).toContain(".cspugc-arrow.next{right:22px;");
    expect(html).not.toContain(".cspugc-arrow.next{right:calc(");
  });

  test("counterfactual: the toggle colour follows the form's measured accent", () => {
    // Gemini's mutation example: a page whose accent measures
    // #00AA44 must render a #00AA44 toggle with no code change —
    // the colour is IR (design tokens), never a fitted constant.
    const other = ugcForm();
    other.accentHex = "#00AA44";
    const rendered = sectionHtml("ugc", other, {}) ?? "";
    expect(rendered).toContain("background:#00AA44");
  });
});

describe("stage3 repair — IR extractors (oracle rule)", () => {
  test("ebook split is measured from the fixture's declared styles", async () => {
    const fixture = await Bun.file("tests/fixtures/stepprs-massage.html").text();
    expect(
      extractImageWithTextSplit(
        fixture,
        "https://stepprs.com/cdn/shop/files/Stepprs_eBook_-_Foot_Health_Mastery_Your_Guide_to_Happy_Feet.jpg",
      ),
    ).toBe(35);
    // Mirrored (blob-token) field values measure the same.
    const key = "analysis-media/v7jpaw/Stepprs_eBook_-_Foot_Health_Mastery_Your.webp";
    const token = `./blobs/${Buffer.from(key, "utf8").toString("base64url")}`;
    expect(extractImageWithTextSplit(fixture, token)).toBe(35);
    // A page without the construct measures nothing (no default
    // is smuggled in at the extractor layer).
    expect(extractImageWithTextSplit("<html><body></body></html>", token)).toBeNull();
  });

  test("ebook media side is measured from the grid modifier", async () => {
    const fixture = await Bun.file("tests/fixtures/stepprs-massage.html").text();
    // The fixture's ebook grid carries no --reverse → left.
    expect(
      extractImageWithTextSide(
        fixture,
        "https://stepprs.com/cdn/shop/files/Stepprs_eBook_-_Foot_Health_Mastery_Your_Guide_to_Happy_Feet.jpg",
      ),
    ).toBe("left");
    // Counterfactual source: the same construct with the
    // --reverse modifier measures "right".
    const reversed = `<div class="image-with-text__grid grid image-with-text__grid--reverse"><img src="https://cdn.example.com/book.jpg"></div>`;
    expect(extractImageWithTextSide(reversed, "https://cdn.example.com/book.jpg")).toBe("right");
    expect(extractImageWithTextSide("<p>no construct</p>", "https://cdn.example.com/book.jpg")).toBeNull();
  });

  test("counterfactual ebook: a measured right side flips the desktop row", () => {
    const base = blankForm();
    base.ebookTitle = "Guide";
    base.ebookText = "A free guide.";
    base.ebookImage = "https://cdn.example.com/book.jpg";
    const right = sectionHtml("ebook", { ...base, ebookMediaSide: "right" as const }, {}) ?? "";
    expect(right).toContain("flex-direction:row-reverse");
    const unset = sectionHtml("ebook", base, {}) ?? "";
    expect(unset).toContain(".cspebook{display:flex");
    expect(unset).not.toContain("flex-direction:row-reverse");
  });

  test("ebook split: measured from the section's own style block when the id-keyed rule does not match (G4 production shape)", () => {
    // Production-shaped page (draft 98's failure): the section
    // declares its split in its OWN <style> block keyed by the
    // section class, not by #image-with-text-<id> — strategy 1
    // misses, the section-region strategy must still measure.
    const page = `<div id="shopify-section-template--999__ebook" class="shopify-section">
      <div class="image-with-text section-template--999__ebook">
      <style>@media screen and (min-width: 750px) { .section-template--999__ebook .image-with-text__media-item { width: 44%; } .section-template--999__ebook .image-with-text__text-item { width: 56%; } }</style>
      <div class="image-with-text__grid grid"><div class="image-with-text__media-item"><img src="https://cdn.example.com/files/book.jpg"></div></div>
      </div></div>
      <div id="shopify-section-template--999__next" class="shopify-section"><style>.image-with-text__media-item { width: 90%; }</style></div>`;
    expect(extractImageWithTextSplit(page, "https://cdn.example.com/files/book.jpg")).toBe(44);
  });

  test("play-toggle size is measured only when the page declares it", () => {
    const declared = `<style>.video-play-button{width:72px;height:72px}</style>`;
    expect(extractUgcPlayPx(declared)).toBe(72);
    expect(extractUgcPlayPx("<style>.a{color:red}</style>")).toBeNull();
    expect(extractUgcPlayPx("")).toBeNull();
  });

  test("marquee font size: measured when declared, IR-rendered at any value", () => {
    const declared = `<style>.horizontal-ticker__item{font-size:24px;font-weight:700}</style>`;
    expect(extractMarqueeFontPx(declared)).toBe(24);
    expect(extractMarqueeFontPx("<style>.a{font-size:24px}</style>")).toBeNull();
    expect(extractMarqueeFontPx("")).toBeNull();
    // Counterfactual: a form carrying a measured 24 renders
    // 24px with no code change; unmeasured renders the library
    // standard 19px (not any sample page's fitted value).
    const measured = marqueeStripHtml({ ...blankForm(), marqueeFontPx: 24 }, ["SALE"]) as string;
    expect(measured).toContain("font:700 24px/1.15");
    const unmeasured = marqueeStripHtml(blankForm(), ["SALE"]) as string;
    expect(unmeasured).toContain("font:700 19px/1.15");
  });

  test("counterfactual marquee: nine short items still form two full groups", () => {
    const form = blankForm();
    const nine = marqueeStripHtml(
      form,
      ["ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE"],
    ) as string;
    const groups = nine.match(/<span style="display:inline-block;padding-right:0\.6em">/g) ?? [];
    expect(groups.length).toBe(2);
    expect(nine).toContain("transform:translateX(-50%)");
  });
});
