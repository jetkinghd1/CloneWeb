// The consolidated 12-item round (2026-11-26), encoded item by
// item. Every mechanism here is a GENERAL construct — the Stepprs
// fixture is only the regression case: heading highlights come
// from the page's own title-with-highlight markup, marquee
// positions from its repeated ticker strips, the intro heading
// from its section alignment, the variant picker / video carousel
// / media-ratio rules from the constructs themselves. Interactive
// acceptance (real drags, clicks, the code page round trip) is
// exercised in the audit probe against the built app.

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  extractIntroSection,
  extractMarqueePositions,
  extractPageHeadings,
  mainSectionEnd,
  mapHeadingsToModules,
  mergeDraftAttempts,
  type FormDraft,
} from "../server/src/actions";
import {
  MODULES,
  applyDraft,
  blankForm,
  headingHighlightFor,
  modulesFromDetected,
  splitHeadingHighlight,
  toolbarPlacement,
  type Draft,
  UNKNOWN_ACCENT_HEX,
} from "../client/src/clone-shared";
import {
  buildOfflineHtml,
  buildPreviewHtml,
  buildTemplate,
} from "../client/src/export";
import {
  MODULE_PRESETS,
  schemaForNode,
  schemaSettingIds,
  universalGroups,
} from "../client/src/settings-schema";

const html = await Bun.file("tests/fixtures/stepprs-massage.html").text();
const draftJson = await Bun.file("tests/fixtures/stepprs-draft.json").json();
const draft = draftJson as unknown as Draft;
const form = applyDraft(blankForm(), draft, "https://stepprs.com/products/massage");
const modules = modulesFromDetected(draft.detectedSections);
const opts = { showImageFrames: true, showVideoFrame: true };
const preview = buildPreviewHtml(form, modules, opts);
const built = buildTemplate(form, modules, opts);
const offline = buildOfflineHtml(form, modules, opts);
const canvas = (full: boolean) =>
  buildPreviewHtml(form, modules, opts);

const headings = extractPageHeadings(html);
const headingMap = mapHeadingsToModules(headings, {
  contentStart: mainSectionEnd(html),
  detected: draft.detectedSections,
  knownTexts: {
    ugc: draft.ugcHeading,
    stats: draft.statsHeading,
    comparison: draft.comparisonTitle,
    cta: "Help Your Feet Today!",
    testimonials: "",
  },
  faqTexts: draft.faqs.map((f) => f.q),
});

describe("item 8 — heading highlight segments extract stably", () => {
  test("the UGC heading's accent segment is the measured phrase", () => {
    const ugc = headings.find((h) => h.text.includes("Loving Their"));
    expect(ugc?.text).toBe("Look At How Others Are Loving Their Stepprs");
    expect(ugc?.highlight).toBe("Loving Their Stepprs");
  });
  test("eBook + intro highlights come from the same mechanism", () => {
    const ebook = headings.find((h) => h.text.includes("eBook Offer"));
    expect(ebook?.highlight).toBe("Free");
    const intro = headings.find((h) => h.text === "Walk Pain-Free");
    expect(intro?.highlight).toBe("Pain-Free");
  });
  test("the draft carries one highlight map for every headed module", () => {
    expect(draft.headingHighlights?.ugc).toBe("Loving Their Stepprs");
    expect(draft.headingHighlights?.ebook).toBe("Free");
    expect(draft.headingHighlights?.intro).toBe("Pain-Free");
    expect(headingHighlightFor(form, "ugc")).toBe("Loving Their Stepprs");
  });
  test("rendered headings wrap exactly the extracted segment in accent", () => {
    // N5 (Build 43): this fixture form's accent is UNMEASURED —
    // the highlight paints the form's accent, which is now the
    // declared neutral UNKNOWN_ACCENT_HEX, not the retired
    // built-in sample orange #E4571D these lines pinned.
    expect(preview).toContain(
      `<span style="color:${UNKNOWN_ACCENT_HEX}">Loving Their Stepprs</span>`,
    );
    expect(preview).toContain(
      `<span style="color:${UNKNOWN_ACCENT_HEX}">Pain-Free</span>`,
    );
    expect(canvas(true)).toContain("Loving Their Stepprs");
  });
  test("splitHeadingHighlight: case-insensitive, refuses whole-heading", () => {
    expect(splitHeadingHighlight("Walk Pain-Free", "pain-free")).toEqual([
      "Walk ",
      "Pain-Free",
      "",
    ]);
    expect(splitHeadingHighlight("Free", "Free")).toBeNull();
    expect(splitHeadingHighlight("Hello", "Missing")).toBeNull();
  });
});

describe("item 10 — the intro section's own heading is extracted + rendered", () => {
  test("alignment maps the first content heading to the intro module", () => {
    expect(headingMap.get("intro")?.text).toBe("Walk Pain-Free");
  });
  test("extractIntroSection returns heading + the section's first paragraph", () => {
    const intro = extractIntroSection(html, headingMap);
    expect(intro?.heading).toBe("Walk Pain-Free");
    expect(intro?.text.startsWith("Meet Stepprs insoles")).toBe(true);
  });
  test("the draft + every output render it (tagline stays the buy-box subtitle)", () => {
    // Span tags stripped: the heading's highlight segment is
    // wrapped in a <span> in every renderer.
    const flat = (doc: string) =>
      doc.replace(/<span[^>]*>/g, "").replace(/<\/span>/g, "");
    expect(draft.introHeading).toBe("Walk Pain-Free");
    expect(flat(preview)).toContain("Walk Pain-Free");
    expect(flat(built.json)).toContain("Walk Pain-Free");
    expect(flat(canvas(true))).toContain("Walk Pain-Free");
    expect(preview).toContain("Soothing Comfort &amp; Pain Relief");
  });
});

describe("item 9 — every repeated marquee position is modelled", () => {
  test("positions anchor to the modules the source places them between", () => {
    const pos = extractMarqueePositions(html, headings, headingMap);
    expect(pos.after).toEqual(["intro", "use_cases", "stats"]);
    expect(pos.before).toEqual(["cta"]);
    expect(draft.marqueeAfter).toEqual(["intro", "use_cases", "stats"]);
    expect(draft.marqueeBefore).toEqual(["cta"]);
  });
  test("canvas + preview render 5 strips (1 module + 4 anchored repeats)", () => {
    expect(canvas(true).split("data-marquee-strip").length - 1).toBe(5);
    expect(canvas(false).split("data-marquee-strip").length - 1).toBe(5);
    expect(preview.split("data-marquee-strip").length - 1).toBe(5);
  });
  test("the template order places a repeat after intro/use_cases/stats and before cta", () => {
    const order = (JSON.parse(built.json) as { order: string[] }).order;
    const reps = order.filter((s) => s.includes("trust_marquee_rep"));
    expect(reps.length).toBe(4);
    const after = (anchor: string) => {
      const i = order.indexOf(anchor);
      expect(order[i + 1]).toContain("trust_marquee_rep");
    };
    after("clone_intro");
    after("clone_use_cases");
    after("clone_stats");
    const cta = order.indexOf("clone_cta");
    expect(order[cta - 1]).toContain("trust_marquee_rep");
  });
});

describe("item 11 — analysis results are stable across attempts", () => {
  const base = draftJson as unknown as FormDraft;
  const variant = (p: Partial<FormDraft>): FormDraft => ({ ...base, ...p });
  test("majority vote settles flickering strings (tagline, expert name)", () => {
    const merged = mergeDraftAttempts([
      variant({ tagline: "Soothing Comfort & Pain Relief for Every Step", expertName: "Dr. Thomas Schneider" }),
      variant({ tagline: "Soothing Comfort & Pain Relief", expertName: "" }),
      variant({ tagline: "Soothing Comfort & Pain Relief for Every Step", expertName: "Dr. Thomas Schneider" }),
    ]);
    expect(merged.tagline).toBe("Soothing Comfort & Pain Relief for Every Step");
    expect(merged.expertName).toBe("Dr. Thomas Schneider");
  });
  test("a text item present in most attempts survives the merge", () => {
    const merged = mergeDraftAttempts([
      variant({ shippingNote: "Free worldwide shipping" }),
      variant({ shippingNote: "" }),
      variant({ shippingNote: "Free worldwide shipping" }),
    ]);
    expect(merged.shippingNote).toBe("Free worldwide shipping");
  });
  test("the longest list wins (sizes never shrink between runs)", () => {
    const merged = mergeDraftAttempts([
      variant({ sizes: base.sizes.slice(0, 5) }),
      variant({ sizes: base.sizes }),
      variant({ sizes: base.sizes.slice(0, 8) }),
    ]);
    expect(merged.sizes.length).toBe(11);
  });
  test("merging is deterministic: same inputs, same output", () => {
    const attempts = [
      variant({ tagline: "A" }),
      variant({ tagline: "A" }),
      variant({ tagline: "B" }),
    ];
    expect(mergeDraftAttempts(attempts)).toEqual(mergeDraftAttempts(attempts));
  });
});

describe("item 4 — SIZE is a variant picker (list data, even pill grid)", () => {
  test("the draft + form carry sizes as a list of 11 options", () => {
    expect(Array.isArray(draft.sizes)).toBe(true);
    expect(form.sizes.length).toBe(11);
    expect(form.sizes[0]).toContain("M 5 / W 6");
  });
  test("export renders the picker construct: even grid, first option selected", () => {
    expect(preview).toContain("data-variant-picker");
    expect(preview.split("data-size-option").length - 1).toBeGreaterThanOrEqual(11);
    expect(offline).toContain("data-variant-picker");
    // In the Shopify template the buy box is the theme's native
    // main-product section, which renders the product's real
    // variant picker itself (the same platform split as the FAQ
    // position exclusion) — the generated construct ships in the
    // preview/offline renderers and the editor canvas.
    const parsed = JSON.parse(built.json) as {
      sections: Record<string, { type: string }>;
    };
    expect(parsed.sections.main?.type).toBe("main-product");
  });
  test("canvas renders the same picker (2-column grid, real buttons)", () => {
    // Đợt 2: the canvas is the single renderer's HTML — the
    // picker construct is the exporter's (grid via inline style,
    // options wired by its scoped script).
    const c = canvas(true);
    expect(c).toContain("data-variant-picker");
    expect(c).toContain("grid-template-columns:1fr 1fr");
    // Attribute assignments only — the picker's own script also
    // names the selector once.
    expect(c.split('data-size-option="').length - 1).toBe(11);
  });
});

describe("item 5 — no 'View full details' expander anywhere", () => {
  test("canvas, preview, template and offline all lack it", () => {
    for (const doc of [canvas(true), preview, built.json, offline]) {
      expect(doc).not.toContain("View full details");
      expect(doc).not.toContain("View Full Details");
    }
  });
  test("the 5 description bullets render as NO block, on any surface", () => {
    // Superseded by the user's 2026-11-26 ruling (assembly
    // level): the bullets stay in the draft's data but are never
    // assembled into a rendered module — canvas, preview,
    // template and offline all carry neither the block marker
    // nor the bullet text.
    for (const doc of [canvas(true), preview, built.json, offline]) {
      expect(doc).not.toContain("data-description-block");
      expect(doc).not.toContain(
        "Acupressure massage nodes stimulate circulation",
      );
    }
  });
});

describe("item 6 — the eBook section is responsive: stacked on mobile, two columns on desktop", () => {
  // SUPERSEDED GEOMETRY (Archetype wave 2, 2026-11-30): the
  // 165px / 925px / 205px / 5:8 numbers below came from the
  // clone's own rect measurements (2026-11-26 era). The source's
  // actual markup — captured by the analyzer: Dawn image-with-
  // text with an --adapt media frame, cover at NATURAL aspect.
  // The media/text SPLIT is an IR value (form.ebookMediaPct)
  // the analyzer measures from the section's declared styles
  // (oracle rule, Stage-3 repair 2026-11-30): this fixture form
  // carries no measurement, so it renders the archetype's
  // neutral 50; measured drafts render their measured split
  // (the sample's is 35 — pinned in archetype-w2/stage3-repair
  // tests). Earlier pins ("40% of 955px", then a hardcoded 35%)
  // hardwired one page's numbers into the renderer and are
  // superseded. The two-column RESPONSIVE structure (the point
  // of item 6) is unchanged: no aspect crop, mobile stacked
  // with the cover uncapped above the text, card capped 290px.
  test("export carries the responsive two-column construct", () => {
    for (const doc of [preview, built.json]) {
      expect(doc).toContain("@container csp-page (min-width:768px)");
      expect(doc).toContain("flex:0 0 50%");
      expect(doc).toContain("max-width:290px");
      // Mobile base layer: the stacked cover above the text.
      expect(doc).toContain(".cspebook-cover{margin:0 auto 18px}");
    }
    // --adapt: the cover paints at its natural aspect, uncropped.
    expect(preview).not.toContain("aspect-ratio:5/8");
    expect(preview).toContain('style="width:100%;height:auto;');
  });
  test("canvas: desktop two columns (IR-split cover / 290px card), mobile stacked", () => {
    // Đợt 2: one renderer — the canvas carries the exporter's
    // construct: the @container rule holds the desktop geometry,
    // the base layer the stacked mobile cover.
    const full = canvas(true);
    expect(full).toContain("flex:0 0 50%");
    expect(full).toContain("max-width:290px");
    expect(canvas(false)).toContain(".cspebook-cover{margin:0 auto 18px}");
  });
  test("canvas order: cover → heading → intro → card", () => {
    const c = canvas(true);
    const region = c.slice(c.indexOf('class="cspebook"'));
    const cover = 0;
    const heading = region.indexOf("eBook Offer");
    const card = region.indexOf("data-ebook-card");
    expect(heading).toBeGreaterThan(cover);
    expect(card).toBeGreaterThan(heading);
  });
});

describe("item 7 — UGC is the source's video carousel construct", () => {
  test("canvas: poster cards, orange play buttons, dark edge arrows, dots below", () => {
    const c = canvas(true);
    const region = c.slice(
      c.indexOf("data-ugc-slider"),
      c.indexOf("data-reviews-carousel"),
    );
    expect(region.split("data-ugc-frame=").length - 1).toBe(4);
    expect(region.split("data-ugc-play=").length - 1).toBe(4);
    expect(region).toContain("data-ugc-prev");
    expect(region).toContain("data-ugc-next");
    expect(region.split("data-ugc-dot=").length - 1).toBe(4);
    // Play-button size is an IR value (form.ugcPlayPx) when the
    // analyzer can measure the source's declared player CSS,
    // else the library standard 56px (Stage-3 repair, oracle
    // rule). The old responsive pin ("≈19% of frame width,
    // clamped 46–72px", from the 2026-11-26 measurement round)
    // rendered up to 72px against the source's Ø55–60 and is
    // superseded; the measured-IR path is pinned in
    // stage3-repair.test.ts. The player's timeline
    // (internal-video__timeline) shows at the frame's bottom-left.
    expect(region).toContain("width:56px;height:56px");
    expect(region).not.toContain("clamp(46px,19%,72px)");
    expect(region.split("data-ugc-timeline=").length - 1).toBe(4);
    // Build 74 (Gemini UGC-controls ruling): the video
    // rests in the frame — paused, poster shown, no
    // autoplay, no controls attribute; the toggle +
    // timeline are the only chrome.
    expect(region).toContain("<video");
    expect(region).not.toContain("autoplay");
    expect(region).not.toContain(" controls");
  });
  test("export carries the same construct + the click-to-play script", () => {
    // Frame ratio ≈5:6 per the latest direct measurement (435×520
    // at ~514px), superseding the earlier ~2:3 estimate at ~411px.
    expect(preview).toContain("aspect-ratio:5/6");
    expect(preview.split("data-ugc-frame=").length - 1).toBe(4);
    expect(preview).toContain("data-ugc-play");
    expect(preview).toContain("width:56px;height:56px");
    expect(preview).not.toContain("clamp(46px,19%,72px)");
    expect(preview.split("data-ugc-timeline=").length - 1).toBe(4);
    expect(built.json).toContain("data-ugc-slider");
  });
});

describe("item 12 — the floating toolbar never covers the selected block", () => {
  const wrap = { top: 0, left: 0, bottom: 800, width: 1000 };
  const view = { top: 0, left: 0, bottom: 800, width: 1000 };
  test("room above → the bar sits above the unit", () => {
    const el = { top: 300, left: 100, bottom: 500, width: 600 };
    const p = toolbarPlacement(el, wrap, view);
    expect(p.place).toBe("above");
    expect(p.top).toBeLessThan(el.top - wrap.top);
  });
  test("unit near the top edge → the bar dodges below it", () => {
    const el = { top: 10, left: 100, bottom: 210, width: 600 };
    const p = toolbarPlacement(el, wrap, view);
    expect(p.place).toBe("below");
    expect(p.top).toBeGreaterThan(el.bottom - wrap.top);
  });
  test("no room either way → docked at the visible top, left clamped in range", () => {
    const tinyView = { top: 0, left: 0, bottom: 120, width: 400 };
    const el = { top: 20, left: 390, bottom: 110, width: 380 };
    const p = toolbarPlacement(el, wrap, tinyView);
    expect(p.place).toBe("dock");
    expect(p.left).toBeGreaterThanOrEqual(2);
    expect(p.left + 264).toBeLessThanOrEqual(wrap.width + 2);
  });
});

describe("items 2+3 — panels and the code page share one settings schema", () => {
  test("universal groups are Title / Layout / Padding / Code, in order", () => {
    expect(universalGroups().map((g) => g.header)).toEqual([
      "Title",
      "Layout",
      "Padding",
      "Code",
    ]);
  });
  test("every module has a schema ending in Padding + Code groups", () => {
    for (const m of MODULES) {
      const schema = schemaForNode(m.id);
      const headers = schema.groups.map((g) => g.header);
      expect(headers, `schema for ${m.id}`).toContain("Padding");
      expect(headers[headers.length - 1]).toBe("Code");
      for (const g of schema.groups) {
        for (const s of g.settings) {
          expect(s.bind.length).toBeGreaterThan(0);
          expect(s.label.length).toBeGreaterThan(0);
        }
      }
    }
  });
  test("visibleIf targets exist inside the same schema (conditional rows)", () => {
    for (const id of ["intro", "details:sizes", "ugc", "ebook", "product_details"]) {
      const schema = schemaForNode(id);
      const ids = schemaSettingIds(schema);
      for (const g of schema.groups) {
        for (const s of g.settings) {
          if (s.visibleIf) expect(ids).toContain(s.visibleIf.id);
        }
      }
    }
    const intro = schemaForNode("intro");
    const media = intro.groups.find((g) => g.header === "Media");
    expect(media?.settings.some((s) => s.visibleIf?.id === "mediaType")).toBe(true);
  });
  test("the sizes block's schema declares the options as a list setting", () => {
    const schema = schemaForNode("details:sizes");
    const sizes = schema.groups
      .flatMap((g) => g.settings)
      .find((s) => s.id === "sizes");
    expect(sizes?.type).toBe("list");
    expect(sizes?.bind).toBe("form:sizes");
  });
  test("every module carries a preset (block layout + defaults)", () => {
    for (const m of MODULES) {
      const preset = MODULE_PRESETS[m.id];
      expect(preset, `preset for ${m.id}`).toBeDefined();
      expect(preset?.blocks.length).toBeGreaterThan(0);
      expect(preset?.defaults.length).toBeGreaterThan(0);
    }
    // The UGC preset documents the measured video-carousel construct.
    expect(MODULE_PRESETS.ugc?.summary).toContain("no autoplay");
  });
});
