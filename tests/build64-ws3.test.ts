// Build 64 (WS3) — layout primitives (Gemini consolidated
// ruling Q-C/Q-E): SectionShell, FreeformProse shell,
// CarouselRail nav laws, sticky-bar clearance, and the
// mobile formation law for card rails. Renderer-owned
// formation: no foreign breakpoint parsing, no viewport-
// conditional DOM swaps.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import {
  buildPreviewHtml,
  cardRailBeltCss,
  isProseDominantSection,
  preservedSectionHtml,
  sectionShellCss,
  stripProseInlineBoxes,
} from "../client/src/export";
import { buildPreservedSection } from "../server/src/preservation";
import {
  draftFromVaultPayload,
  parseVaultPayload,
} from "../server/src/actions";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
  type PreservedSectionForm,
} from "../client/src/clone-shared";

const LONG_PROSE =
  " ".repeat(0) +
  Array.from({ length: 30 }, (_, i) => `Sentence ${i} about long hours on your feet and the relief a good insole brings.`).join(" ");

describe("Build 64 WS3 — SectionShell + FreeformProse", () => {
  test("the shell law carries margin reset + mobile clamp + height collapse", () => {
    const css = sectionShellCss("csp-sec-x", false);
    expect(css).toContain("margin-block:0");
    expect(css).toContain("padding-block:clamp(24px,5vw,40px)!important");
    expect(css).toContain("min-height:0!important");
    expect(css).not.toContain("max-width:760px");
  });

  test("prose detection: long text without media is prose; media or short text is not", () => {
    expect(isProseDominantSection(`<div><p>${LONG_PROSE}</p></div>`)).toBe(true);
    expect(
      isProseDominantSection(`<div><img src="x.jpg"><p>${LONG_PROSE}</p></div>`),
    ).toBe(false);
    expect(isProseDominantSection(`<div><p>short</p></div>`)).toBe(false);
  });

  test("prose detection (EXIT adjudication): fragmented structured text is NOT prose", () => {
    // Counterfactual: a stats band whose expanded blocks
    // carry 500+ chars of short values/labels must NOT get
    // the 760px reading column — that capped Steppillow's
    // results section at 54% of the 1400px primary at 1920
    // (PACKAGE regression). A single genuine paragraph of
    // the same total length IS prose.
    const fragments = Array.from(
      { length: 12 },
      (_, i) =>
        `<div class="stat"><span class="v">${90 + i}%</span><span class="l">customers felt real relief within two weeks of daily use</span></div>`,
    ).join("");
    expect(isProseDominantSection(`<div>${fragments}</div>`)).toBe(false);
    const oneParagraph = `<p>${"A genuine paragraph of flowing prose about the product and its benefits for people on their feet all day. ".repeat(6)}</p>`;
    expect(isProseDominantSection(`<div>${oneParagraph}</div>`)).toBe(true);
    // The Steppillow results shape itself: 593 chars total,
    // longest block 113 — must not shell.
    const resultsShape = `<div><h2>The Future of Pain-Free Comfort</h2>${Array.from({ length: 8 }, () => `<div><span>95%</span><span>reported less foot pain after two weeks of use</span></div>`).join("")}</div>`;
    expect(isProseDominantSection(resultsShape)).toBe(false);
  });

  test("inline box stripping removes width/margin/padding but keeps other declarations and bindings", () => {
    const out = stripProseInlineBoxes(
      `<div style="width:600px;margin:0 auto;padding:12px;color:#333;max-width:90%">x</div>` +
        `<div style="width:[[csp-set:w]];font-weight:700">y</div>`,
    );
    expect(out).toContain("color:#333");
    expect(out).not.toContain("width:600px");
    expect(out).not.toContain("margin:0 auto");
    expect(out).not.toContain("padding:12px");
    expect(out).toContain("width:[[csp-set:w]]");
    expect(out).toContain("font-weight:700");
  });

  test("a prose preserved section renders with the prose shell; a media section does not", () => {
    const base: PreservedSectionForm = {
      id: "sec-prose",
      regionId: "r1",
      label: "Prose",
      order: 0,
      basis: "preservation",
      html: `<div class="rich-text"><div style="width:500px;margin:0 auto"><p>${LONG_PROSE}</p></div></div>`,
      css: "",
      settings: [],
      blocks: [],
      animations: [],
    };
    const html = preservedSectionHtml(base);
    expect(html).toContain("csp-prose-shell");
    expect(html).toContain("max-width:760px");
    expect(html).not.toContain("width:500px");
    const mediaHtml = preservedSectionHtml({
      ...base,
      id: "sec-media",
      html: `<div><img src="x.jpg"><p>${LONG_PROSE}</p></div>`,
    });
    expect(mediaHtml).not.toContain("csp-prose-shell");
    expect(mediaHtml).toContain("margin-block:0");
  });
});

describe("Build 64 WS3 — CarouselRail nav laws", () => {
  test("glyph-less preserved nav buttons gain an inline chevron; painted buttons and non-nav buttons are untouched", () => {
    const data = buildPreservedSection({
      sectionId: "sec-nav",
      rawHtml:
        `<div class="slider"><button class="splide__arrow splide__arrow--prev" aria-label="Previous slide"></button>` +
        `<button class="splide__arrow splide__arrow--next" aria-label="Next slide"><svg viewBox="0 0 10 10"><path d="M1 1"/></svg></button>` +
        `<button class="cta">Preview the guide</button></div>`,
      sourceOrigin: "https://example.com",
      cssTexts: [],
    });
    expect(data.html).toContain('data-csp-nav-glyph="prev"');
    expect(data.html).not.toContain('data-csp-nav-glyph="next"');
    expect(data.html).toContain("Preview the guide");
  });

  test("both carousel scripts manage disabled from the real index (source lock)", () => {
    const preview = readFileSync("client/src/export.ts", "utf8");
    const liquid = readFileSync("client/src/shopify-export.ts", "utf8");
    for (const src of [preview, liquid]) {
      expect(src).toContain("function paintNav()");
      expect(src).toContain("next.disabled=idx>=maxI()");
      expect(src).toContain("prev.disabled=idx<=0");
    }
    // The modeled carousel's nav paints SVG chevrons, not text glyphs.
    expect(preview).toContain('class="cspc-nav prev" aria-label="Previous slide"><svg');
    expect(preview).toContain('class="cspc-nav next" aria-label="Next slide"><svg');
  });
});

describe("Build 64 WS3 — sticky clearance + card formation law", () => {
  test("the Steppillow preview ships the clearance rule with its sticky bar; removing the bar removes the rule", () => {
    const db = new Database("app.db", { readonly: true });
    const row = db
      .query("SELECT payload_json FROM capture_vault WHERE id = 1")
      .get() as { payload_json: string } | null;
    db.close();
    const payload = parseVaultPayload(row!.payload_json)!;
    const { draft } = draftFromVaultPayload(
      payload,
      "https://steppillow.com/products/steppillow-insoles",
    );
    const form = applyDraft(
      blankForm(),
      draft as never,
      "https://steppillow.com/products/steppillow-insoles",
    );
    const mods = modulesFromDetected(draft.detectedSections ?? []);
    const withBar = buildPreviewHtml(form, mods);
    // Build 74 (WS3, ruling F3) supersedes the 88px
    // pre-allocation: the bar is in-flow (position sticky),
    // so no body padding is reserved for it.
    expect(withBar).toContain("--csp-sticky-bar-h:0px");
    expect(withBar).not.toContain("body{padding-bottom:calc(var(--csp-sticky-bar-h)");
    expect(withBar).toContain("position:sticky;bottom:0");
    const noBar = buildPreviewHtml({ ...form, stickyBar: false }, mods);
    expect(noBar).not.toContain("--csp-sticky-bar-h");
  }, 30000);

  test("card rail law: content rails stack at phone width; ultra-compact rails are exempt", () => {
    const mk = (compact?: boolean): PreservedSectionForm =>
      ({
        id: "sec-rail",
        cardRailBelt: {
          cols: 4,
          cardW: 260,
          gapPx: 16,
          trackCls: "grid grid--4-col",
          ...(compact ? { compact } : {}),
        },
      }) as PreservedSectionForm;
    expect(cardRailBeltCss("csp-sec-rail", mk())).toContain(
      "grid-template-columns:minmax(0,1fr)!important",
    );
    expect(cardRailBeltCss("csp-sec-rail", mk(true))).toBe("");
  });
});
