// Heading typography fidelity (2026-11-27): the analyzer records
// every module heading's own typography from the source page's CSS
// (server/src/heading-css.ts), the renderers paint each heading
// from its record, the Shopify export carries highlight colours
// through the inline_richtext + scoped-style strategy (Gemini
// addendum), and the comparison gate fails closed on drift.
//
// REGRESSION GROUND TRUTH (verified against the LIVE Stepprs page
// markup + its base.css on 2026-11-27, not the fix spec's prose):
// the spec text claimed the Experts heading is plain with no spans
// and "The Future Is Foot Pain-Free" has two spans — the source
// disagrees on both, and the source wins:
//   - Experts: `See Why <strong>Experts Recommend</strong> Stepprs`
//     inside .title-with-highlight (theme rule paints the strong
//     var(--hightlight-color) = #ff5b00) → ONE span, orange.
//   - Future: ONE <strong> Foot Pain-Free</strong> → ONE span
//     ("Foot Pain-Free"); the "two spans" were a line-wrap in the
//     user's screenshot.
//   - UGC: span "Loving Their Stepprs" #FF5B00 (as the spec said).
// All h0 section headings: 42.5px desktop / 32.5px mobile, weight
// 700, colour #000, line-height 1.3, letter-spacing 0.6px, Poppins,
// root font-size 10px (html { font-size: calc(var(--font-body-scale)
// * 62.5%) }).

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  applyDraft,
  blankForm,
  buildEditorTree,
  headingSegmentsFor,
  modulesFromDetected,
  type CloneForm,
} from "../client/src/clone-shared";
import { buildPreviewHtml, generatedCodeForNode } from "../client/src/export";
import { Preview } from "../client/src/preview";
import {
  applyShopifyTemplateToState,
  buildShopifyProject,
  headingExportPlan,
} from "../client/src/shopify-export";
import {
  buildSourceInventory,
  compareDraftWithSource,
  formDraftSchema,
  gateCriticals,
  type FormDraft,
} from "../server/src/actions";
import { extractHeadingRecords } from "../server/src/heading-css";
import { composeFixture, FIXTURE_PAGES } from "./fixture-compose";

const page = FIXTURE_PAGES[0]!;
const html = await Bun.file(`tests/fixtures/${page.htmlFile}`).text();
const baseCss = await Bun.file("tests/fixtures/stepprs-base.css").text();
const sheets = [{ url: page.cssUrl ?? page.url, css: baseCss }];

const engine = extractHeadingRecords(html, {
  stylesheets: sheets,
  baseUrl: page.url,
});
const byText = (t: string) =>
  [...engine.values()].find((r) => r.text.includes(t));

describe("engine — Stepprs records from the page's own CSS", () => {
  test("UGC heading: exact text, one orange span, h0 typography", () => {
    const rec = byText("Loving Their");
    expect(rec?.text).toBe("Look At How Others Are Loving Their Stepprs");
    expect(rec?.spans.length).toBe(1);
    expect(rec?.spans[0]?.text).toBe("Loving Their Stepprs");
    expect(rec?.spans[0]?.color.toLowerCase()).toBe("#ff5b00");
    expect(rec?.spans[0]?.accentFallback).toBe(false);
    expect(rec?.text.slice(rec?.spans[0]?.start, rec?.spans[0]?.end)).toBe(
      "Loving Their Stepprs",
    );
    expect(rec?.fontSizeDesktop.value).toBeCloseTo(42.5, 1);
    expect(rec?.fontSizeMobile.value).toBeCloseTo(32.5, 1);
    expect(rec?.fontWeight.value).toBe(700);
    expect(rec?.color.value.toLowerCase()).toBe("#000000");
    expect(rec?.lineHeight.value).toBeCloseTo(1.3, 2);
    expect(rec?.letterSpacing.value).toBe("0.6px");
    expect(rec?.trace.rootFontSizePx).toBe(10);
    expect(rec?.needsReview).toBe(false);
  });

  test("stats heading: ONE span 'Foot Pain-Free' (source markup wins over the spec prose)", () => {
    const rec = byText("Future Is");
    expect(rec?.text).toBe("The Future Is Foot Pain-Free");
    expect(rec?.spans.map((s) => s.text)).toEqual(["Foot Pain-Free"]);
    expect(rec?.spans[0]?.color.toLowerCase()).toBe("#ff5b00");
  });

  test("expert heading: span 'Experts Recommend' IS orange on the source", () => {
    const rec = byText("Experts Recommend");
    expect(rec?.text).toBe("See Why Experts Recommend Stepprs");
    expect(rec?.spans.map((s) => s.text)).toEqual(["Experts Recommend"]);
    expect(rec?.spans[0]?.color.toLowerCase()).toBe("#ff5b00");
    expect(rec?.spans[0]?.accentFallback).toBe(false);
  });

  test("without the stylesheet the spans survive via the construct fallback, flagged for review", () => {
    const bare = extractHeadingRecords(html, {});
    const rec = [...bare.values()].find((r) => r.text.includes("Loving Their"));
    expect(rec?.spans[0]?.color.toLowerCase()).toBe("#ff5b00");
    expect(rec?.spans[0]?.accentFallback).toBe(false);
    expect(rec?.needsReview).toBe(true);
    expect(rec?.trace.cssAvailable).toBe(false);
  });
});

describe("assembly — the composed fixture draft carries the records", () => {
  test("records for the firmly-mapped modules + aligned hints", async () => {
    const { draft } = await composeFixture(page);
    const recs = draft.headingRecords ?? {};
    expect(recs.ugc?.spans[0]?.text).toBe("Loving Their Stepprs");
    expect(recs.stats?.spans.map((s) => s.text)).toEqual(["Foot Pain-Free"]);
    expect(recs.expert?.text).toBe("See Why Experts Recommend Stepprs");
    expect(recs.expert?.spans[0]?.text).toBe("Experts Recommend");
    const ugcHint = (draft.layoutHints ?? []).find((h) => h.section === "ugc");
    expect(ugcHint?.headingPxDesktop).toBe(42);
    expect(ugcHint?.headingPx).toBe(32);
  });
});

const OPTS = {
  showImageFrames: true,
  includeHeader: true,
  includeFooter: true,
} as never;

async function fixtureForm(): Promise<{
  form: CloneForm;
  modules: ReturnType<typeof modulesFromDetected>;
  draft: FormDraft;
}> {
  // A realistic fresh analysis: the saved production draft (its
  // inference-filled fields — expert quote, FAQ answers…) merged
  // with the composed draft's deterministic heading layer
  // (records + highlights + aligned hints).
  const composed = (await composeFixture(page)).draft;
  const savedJson = (await Bun.file(
    "tests/fixtures/stepprs-draft.json",
  ).json()) as Record<string, unknown>;
  const draft = formDraftSchema.parse({
    ...savedJson,
    headingRecords: composed.headingRecords,
    headingHighlights: composed.headingHighlights,
    layoutHints: composed.layoutHints,
  });
  const form = applyDraft(blankForm(), draft as never, page.url);
  const modules = modulesFromDetected(draft.detectedSections);
  return { form, modules, draft };
}

describe("rendering — headings paint from their records", () => {
  test("canvas + HTML export carry the expert record text and its orange span", async () => {
    const { form, modules } = await fixtureForm();
    const canvas = renderToStaticMarkup(
      createElement(Preview, {
        form,
        modules,
        opts: OPTS,
        full: true,
        editorSelected: null,
      }),
    );
    expect(canvas).toContain("See Why");
    expect(canvas).toContain("Experts Recommend");
    expect(canvas).toContain("Stepprs");
    expect(canvas.toLowerCase()).toContain("#ff5b00");
    const doc = buildPreviewHtml(form, modules, OPTS);
    expect(doc).toContain("Experts Recommend");
    expect(doc.toLowerCase()).toContain("#ff5b00");
    // The clone's old invented default must NOT be what renders.
    expect(doc).not.toContain("See Why Experts Recommend Us");
  });

  test("applyDraft seeds the module style from the record (42/32, 700, 1.3, black)", async () => {
    const { form } = await fixtureForm();
    const st = form.moduleStyles?.ugc;
    expect(st?.titlePxDesktop).toBe(42);
    expect(st?.titlePxMobile).toBe(32);
    expect(st?.titleWeight).toBe(700);
    expect(st?.titleLineHeight).toBeCloseTo(1.3, 2);
    expect(st?.titleColor?.toLowerCase()).toBe("#000000");
  });

  test("segments re-anchor onto edited heading text (offsets are not editable truth)", async () => {
    const { form } = await fixtureForm();
    const segs = headingSegmentsFor(
      form,
      "ugc",
      "Look At How Others Are Loving Their Stepprs!",
    );
    const spanSegs = segs.filter((s) => s.span);
    expect(spanSegs.map((s) => s.text)).toEqual(["Loving Their Stepprs"]);
    expect(segs.map((s) => s.text).join("")).toBe(
      "Look At How Others Are Loving Their Stepprs!",
    );
    // A span whose words were edited away drops out cleanly.
    const gone = headingSegmentsFor(form, "ugc", "A Different Heading");
    expect(gone.every((s) => !s.span)).toBe(true);
  });
});

describe("Shopify export — the Gemini richtext strategy", () => {
  test("one-colour headings: <em> value + scoped style, no <span style in the setting", async () => {
    const { form, modules } = await fixtureForm();
    const plan = headingExportPlan(form, "ugc");
    expect(plan.multiColor).toBe(false);
    expect(plan.settingValue).toContain("<em>Loving Their Stepprs</em>");
    expect(plan.settingValue).not.toContain("<span");
    expect(plan.styleTag).toContain("#shopify-section-{{ section.id }}");
    expect(plan.styleTag.toLowerCase()).toContain("#ff5b00");
    expect(plan.styleTag).toContain("font-style:normal");

    const project = buildShopifyProject(form, modules, OPTS);
    const ugc = project.template.sections?.clone_ugc as
      | { settings?: Record<string, unknown> }
      | undefined;
    expect(typeof ugc?.settings?.heading).toBe("string");
    expect(String(ugc?.settings?.heading)).toContain(
      "<em>Loving Their Stepprs</em>",
    );
    const ugcFile = project.files.find((f) =>
      f.path.endsWith("clone-ugc.liquid"),
    );
    expect(ugcFile?.content).toContain('class="csp-hl"');
    expect(ugcFile?.content.toLowerCase()).toContain("#ff5b00");
    // The heading schema type is inline_richtext, never plain text.
    expect(ugcFile?.content).toContain('"type": "inline_richtext"');
  });

  test("two distinct colours in one heading switch to the literal strategy", async () => {
    const { form } = await fixtureForm();
    const twoTone = JSON.parse(JSON.stringify(form)) as CloneForm;
    const rec = twoTone.headingRecords!.ugc!;
    rec.spans = [
      {
        text: "Loving",
        start: 22,
        end: 28,
        occurrence: 0,
        color: "#ff0000",
        gradient: "",
        weight: 0,
        italic: false,
        background: "",
        accentFallback: false,
      },
      {
        text: "Stepprs",
        start: 35,
        end: 42,
        occurrence: 0,
        color: "#0000ff",
        gradient: "",
        weight: 0,
        italic: false,
        background: "",
        accentFallback: false,
      },
    ];
    const plan = headingExportPlan(twoTone, "ugc");
    expect(plan.multiColor).toBe(true);
    expect(plan.settingValue).toBeNull();
  });

  test("apply-back strips the <em> wrapper back to plain heading words", async () => {
    const { form, modules } = await fixtureForm();
    const project = buildShopifyProject(form, modules, OPTS);
    const res = applyShopifyTemplateToState(
      form,
      modules,
      JSON.stringify(project.template),
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // No richtext residue may land in the editor's heading text.
    const ugcHeading = res.form.moduleHeadings?.ugc ?? "";
    expect(ugcHeading).not.toContain("<em>");
    expect(ugcHeading).not.toContain("&");
  });
});

describe("gate — heading drift fails closed", () => {
  const inv = buildSourceInventory(html, page.url, "", sheets);

  test("the composed draft passes with no heading criticals", async () => {
    const { draft } = await composeFixture(page);
    const gate = compareDraftWithSource(draft, inv, []);
    expect(
      gateCriticals(gate).filter((i) => i.code.startsWith("heading_")),
    ).toEqual([]);
  });

  test("a draft stripped of its records is flagged for every firm module", async () => {
    const { draft } = await composeFixture(page);
    const bare = { ...draft, headingRecords: {} } as FormDraft;
    const gate = compareDraftWithSource(bare, inv, []);
    const missing = gateCriticals(gate)
      .filter((i) => i.code === "heading_records_missing")
      .map((i) => i.module)
      .sort();
    expect(missing).toEqual([
      "comparison",
      "difference",
      "ebook",
      "expert",
      "stats",
      "ugc",
    ]);
  });

  test("span removed / colour changed / extra span each raise their critical", async () => {
    const { draft } = await composeFixture(page);
    const clone = (): FormDraft =>
      JSON.parse(JSON.stringify(draft)) as FormDraft;

    const noSpan = clone();
    noSpan.headingRecords!.ugc!.spans = [];
    let gate = compareDraftWithSource(noSpan, inv, []);
    expect(
      gateCriticals(gate).some((i) => i.code === "heading_span_count"),
    ).toBe(true);

    const wrongColor = clone();
    wrongColor.headingRecords!.ugc!.spans[0]!.color = "#00ff00";
    gate = compareDraftWithSource(wrongColor, inv, []);
    expect(
      gateCriticals(gate).some(
        (i) => i.code === "heading_highlight_color_mismatch",
      ),
    ).toBe(true);

    const extraSpan = clone();
    extraSpan.headingRecords!.expert!.spans = [
      ...extraSpan.headingRecords!.expert!.spans,
      { ...extraSpan.headingRecords!.expert!.spans[0]! },
    ];
    gate = compareDraftWithSource(extraSpan, inv, []);
    expect(
      gateCriticals(gate).some((i) => i.code === "heading_span_count"),
    ).toBe(true);

    const smallSize = clone();
    smallSize.headingRecords!.ugc!.fontSizeDesktop = {
      ...smallSize.headingRecords!.ugc!.fontSizeDesktop,
      value: 20,
    };
    gate = compareDraftWithSource(smallSize, inv, []);
    expect(
      gateCriticals(gate).some((i) => i.code === "heading_size_drift"),
    ).toBe(true);
  });

  test("a SOFT (positional) pairing that disagrees is not gate evidence", async () => {
    // Regression for the live sandbox analysis (id 59, 2026-11-27):
    // the assembly paired intro with "Walk Pain-Free" while the
    // inventory paired it with "Customer Reviews" — both positional
    // (step-3) guesses under different module orders — and the gate
    // manufactured 3 phantom criticals the retry loop could never
    // fix. Soft pairs must be skipped entirely; the same divergence
    // on a FIRM module must still fail.
    const { draft } = await composeFixture(page);
    const base = draft.headingRecords!.ugc!;
    const srcRec = { ...base, text: "Source Heading A", spans: [] };
    const cloneRec = {
      ...base,
      text: "Clone Heading B",
      spans: [],
      fontSizeDesktop: { ...base.fontSizeDesktop, value: 20 },
    };
    const softInv = {
      ...inv,
      headingRecords: { ...inv.headingRecords, intro: srcRec },
      headingFirmModules: (inv.headingFirmModules ?? []).filter(
        (m) => m !== "intro",
      ),
    };
    const softDraft = {
      ...draft,
      headingRecords: { ...draft.headingRecords, intro: cloneRec },
    } as FormDraft;
    let gate = compareDraftWithSource(softDraft, softInv, []);
    expect(
      gateCriticals(gate).filter(
        (i) => i.code.startsWith("heading_") && i.module === "intro",
      ),
    ).toEqual([]);

    const firmInv = {
      ...softInv,
      headingFirmModules: [...softInv.headingFirmModules, "intro"],
    };
    gate = compareDraftWithSource(softDraft, firmInv, []);
    expect(
      gateCriticals(gate).some(
        (i) => i.code === "heading_text_mismatch" && i.module === "intro",
      ),
    ).toBe(true);
  });
});

describe("tree eyes — nested blocks carry visibility ids", () => {
  test("Heading/Content/group rows all carry blockIds; hiding flows to every surface", async () => {
    const { form, modules } = await fixtureForm();
    const tree = buildEditorTree(form, modules);
    const flat: { id: string; blockId?: string; kind: string }[] = [];
    const walk = (ns: ReturnType<typeof buildEditorTree>) => {
      for (const n of ns) {
        flat.push(n);
        if (n.children) walk(n.children);
      }
    };
    walk(tree);
    const byId = (id: string) => flat.find((n) => n.id === id);
    expect(byId("faq:heading")?.blockId).toBe("faq:heading");
    expect(byId("faq")?.blockId).toBeUndefined(); // module row itself
    const faqContent = flat.find(
      (n) => n.kind === "content" && n.moduleId === "faq",
    );
    expect(faqContent?.blockId).toBe("faq:content");
    expect(byId("details:group")?.blockId).toBe("details:group");
    expect(byId("details:group-header")?.blockId).toBe(
      "details:group-header",
    );
    expect(byId("product_details:heading")?.blockId).toBe(
      "product_details:heading",
    );

    // Hide the FAQ heading: gone from canvas + exports, rows stay.
    const hidden: CloneForm = {
      ...form,
      hiddenBlocks: [...(form.hiddenBlocks ?? []), "faq:heading"],
    };
    const canvas = renderToStaticMarkup(
      createElement(Preview, {
        form: hidden,
        modules,
        opts: OPTS,
        full: true,
        editorSelected: null,
      }),
    );
    expect(canvas).not.toContain('data-heading="faq"');
    expect(generatedCodeForNode(hidden, OPTS, "faq:heading")).toBe("");
    const doc = buildPreviewHtml(hidden, modules, OPTS);
    expect(doc).not.toContain("Frequently Asked Questions");

    // Hide FAQ Content: heading stays, rows leave.
    const noContent: CloneForm = {
      ...form,
      hiddenBlocks: [...(form.hiddenBlocks ?? []), "faq:content"],
    };
    const canvas2 = renderToStaticMarkup(
      createElement(Preview, {
        form: noContent,
        modules,
        opts: OPTS,
        full: true,
        editorSelected: null,
      }),
    );
    expect(canvas2).toContain('data-heading="faq"');
    expect(canvas2).not.toContain("faq:row-");
    const doc2 = buildPreviewHtml(noContent, modules, OPTS);
    expect(doc2).not.toContain("Will Stepprs Fit my Shoes?");

    // Hide one FAQ row: only that row leaves the HTML export.
    const noRow: CloneForm = {
      ...form,
      hiddenBlocks: [...(form.hiddenBlocks ?? []), "faq:row-0"],
    };
    const doc3 = buildPreviewHtml(noRow, modules, OPTS);
    expect(doc3).not.toContain("Will Stepprs Fit my Shoes?");
    expect(doc3).toContain("Help my Foot Condition?");
  });
});
