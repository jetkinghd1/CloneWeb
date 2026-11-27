// Size-chart regression suite (2026-11-27). The user reported a
// production analysis of the Stepprs product page that silently
// dropped the page's SIZE CHART element (the underlined popup
// trigger beside the SHOE SIZE picker + its "Shoe Sizing Chart"
// conversion table) while the comparison gate still scored the
// clone 96/100 with a single minor order warning.
//
// Root cause, pinned by these tests so it cannot regress:
// the gate only ever diffed (a) the module whitelist and (b) the
// buy-box name/price fields. The size chart is a buy-box ELEMENT,
// not a module; no draft field, no extractor and no inventory
// entry knew it existed, so its absence was invisible — a gate
// cannot report what its inventory never counted.
//
// The fix, in the analyzer (never as a surface patch):
//   1. extractSizeChart reads the construct deterministically
//      (trigger → dialog → table/image) on ANY page that has one;
//   2. the draft carries it as first-class buy-box fields and the
//      renderers show the trigger + dialog in the buy column;
//   3. buildSourceInventory inventories the element independently
//      of the extraction result, and the gate raises a CRITICAL
//      (buybox_element_missing) when the source has it and the
//      clone does not — which feeds the Step 5 retry loop and the
//      partial flag like every other buy-box hole.

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildSourceInventory,
  compareDraftWithSource,
  draftHasSizeChart,
  extractSizeChart,
  formDraftSchema,
  gateCriticals,
  parseShopifyJson,
  shouldRunAnotherRound,
  type FormDraft,
} from "../server/src/actions";
import {
  applyDraft,
  blankForm,
  detailsBlockPresent,
  modulesFromDetected,
  sizeChartFor,
} from "../client/src/clone-shared";
import { buildPreviewHtml } from "../client/src/export";
import { buildShopifyProject } from "../client/src/shopify-export";
import { Preview } from "../client/src/preview";
import { composeFixture, FIXTURE_PAGES } from "./fixture-compose";

const URL = "https://stepprs.com/products/massage";
const html = await Bun.file("tests/fixtures/stepprs-massage.html").text();
const shopifyRaw = await Bun.file("tests/fixtures/stepprs-massage.json").text();
const facts = parseShopifyJson(shopifyRaw);
const draftJson = (await Bun.file(
  "tests/fixtures/stepprs-draft.json",
).json()) as Record<string, unknown>;
const fixtureDraft = formDraftSchema.parse(draftJson);
const cloneDraft = (): FormDraft =>
  formDraftSchema.parse(JSON.parse(JSON.stringify(fixtureDraft)));

describe("extractSizeChart — the source page's own construct", () => {
  test("reads trigger, icon, dialog title and the full conversion table verbatim", () => {
    const sc = extractSizeChart(html, URL);
    expect(sc).not.toBeNull();
    expect(sc?.label).toBe("SIZE CHART");
    expect(sc?.icon).toBe("straighten");
    expect(sc?.title).toBe("Shoe Sizing Chart");
    expect(sc?.columns).toEqual([
      "US (🇺🇸) Men's",
      "US (🇺🇸) Women's",
      "UK (🇬🇧)",
      "EU (🇪🇺)",
      "Length (cm)",
    ]);
    expect(sc?.rows.length).toBe(11);
    expect(sc?.rows[0]).toEqual(["5", "6", "4", "35-36", "23.5"]);
    expect(sc?.rows[10]).toEqual(["15", "16", "14", "55-56", "33.5"]);
    expect(sc?.image).toBe("");
  });

  test("pages without the element yield null (no invented chart)", async () => {
    const mud = await Bun.file("tests/fixtures/mudwtr-home.html").text();
    expect(extractSizeChart(mud, "https://mudwtr.com/")).toBeNull();
    const bloom = await Bun.file(
      "tests/fixtures/bloom-energy-sticks.html",
    ).text();
    expect(
      extractSizeChart(bloom, "https://bloomnu.com/products/energy-sticks"),
    ).toBeNull();
  });

  test("the product-media popup opener is not mistaken for the size chart", () => {
    // The same page carries an earlier <modal-opener> for the
    // product media gallery; the extractor must skip it and still
    // land on the sizing opener.
    const sc = extractSizeChart(html, URL);
    expect(sc?.label).toBe("SIZE CHART");
  });
});

describe("gate — the blind spot is closed", () => {
  const inv = buildSourceInventory(html, URL, facts?.descriptionText ?? "");

  test("the inventory counts the element independently of the draft", () => {
    expect(inv.buyBox.hasSizeChart).toBe(true);
  });

  test("a draft WITH the chart raises no buy-box element divergence", () => {
    expect(draftHasSizeChart(fixtureDraft)).toBe(true);
    const gate = compareDraftWithSource(fixtureDraft, inv, []);
    expect(
      gate.items.filter((i) => i.code === "buybox_element_missing"),
    ).toEqual([]);
    // The size-chart baseline itself is untouched (zero buy-box
    // divergences, the same single order warning). The gate's
    // totals DID move on 2026-11-27 — deliberately: the saved
    // fixture draft predates heading typography records, and the
    // heading gate (fail-closed, same standard as this file's
    // size-chart fix) now surfaces heading_records_missing for the
    // six firmly-mapped modules instead of scoring the draft as
    // if headings had been checked. A fresh analysis carries the
    // records and gates at the old 96 (fixture-validation pins
    // that baseline).
    // Totals moved once more later the same day, same pattern:
    // the saved draft also predates testimonial-avatar extraction,
    // so the avatar gate (fail-closed from the source quote cards
    // themselves) surfaces testimonial_avatar_missing for the
    // three short-quote items whose source cards carry author
    // photos the draft never stored. A fresh analysis fills the
    // avatars and the item disappears (tests/testimonial-avatars).
    // And once more the same evening, same pattern again: the
    // saved draft predates heading-absence records, so the
    // grounding gate — which now inventories the heading the
    // renderers would INVENT for a record-less, absence-less
    // module — surfaces fabricated_content_detected for the FAQ's
    // default "Frequently Asked Questions" (the source FAQ has no
    // heading at all). A fresh analysis records the absence and
    // the item disappears (tests/extraction-fidelity).
    const criticals = gateCriticals(gate);
    expect(
      criticals.every(
        (i) =>
          i.code === "heading_records_missing" ||
          i.code === "testimonial_avatar_missing" ||
          i.code === "fabricated_content_detected",
      ),
    ).toBe(true);
    expect(
      criticals
        .filter((i) => i.code !== "fabricated_content_detected")
        .map((i) => i.module)
        .sort(),
    ).toEqual([
      "comparison",
      "difference",
      "ebook",
      "expert",
      "stats",
      "testimonials",
      "ugc",
    ]);
    // The one new critical: the invented FAQ default heading,
    // flagged by the grounding gate's renderer-mirror inventory.
    const fabricated = criticals.filter(
      (i) => i.code === "fabricated_content_detected",
    );
    expect(fabricated.length).toBe(1);
    expect(fabricated[0]?.message).toContain("Frequently Asked Questions");
    expect(gate.score).toBe(0);
  });

  test("REGRESSION: removing the size chart from the draft makes the gate flag it as critical", () => {
    const draft = cloneDraft();
    draft.sizeChartLabel = "";
    draft.sizeChartIcon = "";
    draft.sizeChartTitle = "";
    draft.sizeChartColumns = [];
    draft.sizeChartRows = [];
    draft.sizeChartImage = "";
    expect(draftHasSizeChart(draft)).toBe(false);
    const gate = compareDraftWithSource(draft, inv, []);
    const hit = gate.items.find((i) => i.code === "buybox_element_missing");
    expect(hit).toBeDefined();
    expect(hit?.level).toBe("critical");
    expect(hit?.module).toBe("product_details");
    expect(hit?.message).toContain("SIZE CHART");
    // A critical feeds the Step 5 retry loop and drops the score
    // far below the old silent 96.
    expect(gate.score).toBeLessThanOrEqual(96 - 15);
    expect(shouldRunAnotherRound({ ...gate, rounds: 1 }, 1)).toBe(true);
  });

  test("the composed fixture draft (analyzer assembly path) carries the chart", async () => {
    const page = FIXTURE_PAGES.find((p) => p.id === "stepprs-massage");
    expect(page).toBeDefined();
    const composed = await composeFixture(page!);
    expect(composed.draft.sizeChartLabel).toBe("SIZE CHART");
    expect(composed.draft.sizeChartRows.length).toBe(11);
    const gate = compareDraftWithSource(
      composed.draft,
      buildSourceInventory(
        composed.html,
        URL,
        facts?.descriptionText ?? "",
      ),
      [],
    );
    expect(
      gate.items.filter((i) => i.code === "buybox_element_missing"),
    ).toEqual([]);
  });
});

describe("clone surfaces — trigger + dialog render everywhere", () => {
  const form = applyDraft(blankForm(), fixtureDraft as never, URL);
  const modules = modulesFromDetected(fixtureDraft.detectedSections);
  const opts = { showImageFrames: true, showVideoFrame: true };

  test("applyDraft carries the chart into the form; the block is present", () => {
    const chart = sizeChartFor(form);
    expect(chart?.label).toBe("SIZE CHART");
    expect(chart?.title).toBe("Shoe Sizing Chart");
    expect(chart?.rows.length).toBe(11);
    expect(detailsBlockPresent(form, "sizechart")).toBe(true);
  });

  test("the canvas/preview renders the trigger beside the size picker", () => {
    const markup = renderToStaticMarkup(
      createElement(Preview, {
        form,
        modules,
        opts,
        full: true,
        editorSelected: null,
      }),
    );
    expect(markup).toContain('data-editor-block="details:sizechart"');
    expect(markup).toContain("data-size-chart-open");
    expect(markup).toContain("SIZE CHART");
    // The trigger sits in the buy column AFTER the size picker,
    // where the source page puts it.
    const sizesAt = markup.indexOf('data-editor-block="details:sizes"');
    const chartAt = markup.indexOf('data-editor-block="details:sizechart"');
    expect(sizesAt).toBeGreaterThan(-1);
    expect(chartAt).toBeGreaterThan(sizesAt);
  });

  test("the exported HTML carries the working dialog with the table", () => {
    const out = buildPreviewHtml(form, modules, opts);
    expect(out).toContain("data-size-chart-open");
    expect(out).toContain("data-size-chart-modal");
    expect(out).toContain("Shoe Sizing Chart");
    expect(out).toContain("Length (cm)");
    expect(out).toContain("23.5");
    expect(out).toContain("55-56");
  });

  test("the OS 2.0 project carries the sizechart block (template JSON keeps the native main-product section, as designed)", () => {
    // buildTemplate maps Product Details onto the theme's native
    // main-product section, so the generated block markup lives in
    // the OS 2.0 export's own Product Details section instead.
    const project = buildShopifyProject(form, modules, opts);
    const all = project.files.map((f) => f.content).join("\n");
    expect(all).toContain("data-size-chart-open");
    const templateFile = project.files.find(
      (f) => f.path === `templates/${project.templateFile}`,
    );
    expect(templateFile?.content).toContain('"sizechart"');
  });

  test("a form with no chart renders no Size Chart block anywhere", () => {
    const bare = blankForm();
    expect(sizeChartFor(bare)).toBeNull();
    expect(detailsBlockPresent(bare, "sizechart")).toBe(false);
    const bareModules = modulesFromDetected(["gallery", "product_details"]);
    expect(buildPreviewHtml(bare, bareModules, opts)).not.toContain(
      "data-size-chart-open",
    );
  });
});
