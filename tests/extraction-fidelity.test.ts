// Extraction fidelity regressions (2026-11-27 evening round) — the
// three production defects from the user's FRESH Stepprs analysis
// plus the FeetyFirst F1–F4 follow-ups. Every fix lives at the
// extraction layer (never a per-page patch); these tests pin the
// general mechanisms:
//   D1 benefit icons follow the SOURCE glyph (uniform glyph →
//      uniform icon; an unmapped glyph is preserved as the glyph
//      itself, never silently substituted);
//   D2 a module with no source heading carries an explicit heading
//      ABSENCE — renderers emit no default heading for analyzed
//      modules, and the grounding gate inventories the heading a
//      renderer WOULD invent for legacy drafts (the Simulation
//      Drift hole: the gate checked the model, the renderer
//      invented the text afterwards);
//   F1 use-case slides exist only as a real slide construct
//      (label + image paired in one slide element);
//   F2 the gallery is never shrunk by a liveness probe, and
//      applyDraft never inherits a DIFFERENT page's form state;
//   F3 the source currency is read deterministically from the
//      page and reaches every rendered price;
//   F4 testimonial avatars bind from the source's own cards,
//      including BEM/AI-block card shapes.

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  applyMediaMirror,
  benefitIconForGlyph,
  buildDeterministicDraft,
  buildSourceInventory,
  compareDraftWithSource,
  computeHeadingAbsent,
  extractBuyBoxBenefitIcons,
  extractBuyBoxBenefits,
  extractDesignTokens,
  extractPageHeadings,
  extractSourceCurrency,
  extractSourceQuoteCards,
  extractUseCaseSlides,
  faqQuestionsOffset,
  fillQuoteAvatars,
  headingRecordsForModules,
  mainSectionEnd,
  mapHeadingsToModules,
  parseShopifyJson,
  type FormDraft,
} from "../server/src/actions";
import {
  applyDraft,
  blankForm,
  defaultHeadingFor,
  modulesFromDetected,
  type CloneForm,
  type Draft,
} from "../client/src/clone-shared";
import { buildOfflineHtml, buildPreviewHtml, money } from "../client/src/export";
import { slotIconHtml } from "../client/src/icons";
import { Preview } from "../client/src/preview";
import { composeFixture, FIXTURE_PAGES } from "./fixture-compose";

const STEPPRS_URL = "https://stepprs.com/products/massage";
const FEETY_URL = "https://feetyfirst.com/products/cloud-insoles";
const stepprsHtml = await Bun.file(
  "tests/fixtures/stepprs-massage.html",
).text();
const feetyHtml = await Bun.file(
  "tests/fixtures/feetyfirst-cloud-insoles.html",
).text();
const feetyJsonRaw = await Bun.file(
  "tests/fixtures/feetyfirst-cloud-insoles.js.json",
).text();
const stepprsFacts = parseShopifyJson(
  await Bun.file("tests/fixtures/stepprs-massage.json").text(),
);
const draft48 = JSON.parse(
  await Bun.file("tests/fixtures/stepprs-draft-48.json").text(),
) as FormDraft;
const stepprsPage = FIXTURE_PAGES.find((p) => p.id === "stepprs-massage")!;
const composedStepprs = await composeFixture(stepprsPage);
const feetyDet = buildDeterministicDraft(feetyHtml, FEETY_URL, {
  productJsonRaw: feetyJsonRaw,
  inputSource: "browser_snapshot",
}).draft;

const opts = { baseUrl: "./", forExport: false } as const;

// A FRESH Stepprs analysis as the handler assembles it: the
// deterministic composition plus the FAQ module the inference pass
// contributes (its Q&As verbatim from the page — draft-48's, which
// are the fixture's own questions), with heading records and
// heading absences computed by the handler's own heading layer.
const stepprsCss = stepprsPage.cssFile
  ? await Bun.file(`tests/fixtures/${stepprsPage.cssFile}`).text()
  : null;
const freshDetected = [...composedStepprs.draft.detectedSections];
{
  const at = freshDetected.indexOf("upsell");
  freshDetected.splice(at >= 0 ? at + 1 : freshDetected.length, 0, "faq");
}
const freshHeadingMap = mapHeadingsToModules(
  extractPageHeadings(stepprsHtml),
  {
    contentStart: mainSectionEnd(stepprsHtml),
    detected: freshDetected,
    knownTexts: {
      ugc: composedStepprs.draft.ugcHeading,
      stats: composedStepprs.draft.statsHeading,
      comparison: composedStepprs.draft.comparisonTitle,
      cta: composedStepprs.draft.ctaHeadline,
      testimonials: composedStepprs.draft.testimonialsHeading,
    },
    faqTexts: draft48.faqs.map((f) => f.q),
    faqOffset: faqQuestionsOffset(
      stepprsHtml,
      draft48.faqs.map((f) => f.q),
    ),
  },
);
const freshRecords = headingRecordsForModules(stepprsHtml, freshHeadingMap, {
  stylesheets: stepprsCss
    ? [{ url: stepprsPage.cssUrl ?? STEPPRS_URL, css: stepprsCss }]
    : [],
  baseUrl: STEPPRS_URL,
  accentFallback: extractDesignTokens(stepprsHtml).accentColor,
});
const freshStepprs = {
  ...composedStepprs.draft,
  faqs: draft48.faqs,
  detectedSections: freshDetected,
  headingRecords: freshRecords,
  headingAbsent: computeHeadingAbsent(freshDetected, freshRecords),
} as FormDraft;

describe("D1 — benefit icons follow the source glyph", () => {
  test("the sample's uniform ✔ extracts as one shared icon", () => {
    expect(extractBuyBoxBenefits(stepprsHtml)).toEqual([
      "Instant Relief",
      "Clinically Tested",
      "Podiatrist Recommended",
    ]);
    expect(extractBuyBoxBenefitIcons(stepprsHtml)).toEqual([
      "check",
      "check",
      "check",
    ]);
  });

  test("the check family (✔/✓) maps to the one shared check icon", () => {
    const html = `<div class="emoji-benefits-container">
      <p><strong>✔ Instant Relief</strong></p>
      <p><strong>✓ Easy Returns</strong></p>
    </div>`;
    expect(extractBuyBoxBenefitIcons(html)).toEqual(["check", "check"]);
  });

  test("an unmapped glyph is preserved as the glyph, never substituted", () => {
    // The glyph→icon mapping never invents: known glyphs map to
    // their faithful icon; an unknown glyph maps to "" at this
    // layer and extractBuyBoxBenefitIcons turns it into a
    // glyph:<char> sentinel that the renderer draws as the
    // original character — a sparkle (or any other icon) is never
    // silently substituted for a glyph the source printed.
    expect(benefitIconForGlyph("✔")).toBe("check");
    expect(benefitIconForGlyph("★")).toBe("star");
    expect(benefitIconForGlyph("➜")).toBe("");
    const rendered = slotIconHtml(
      { icon: "glyph:➜", iconImage: "", iconWidth: 20 },
      { color: "#111111", filled: true, fallback: "check" },
    );
    expect(rendered).toContain("➜");
    expect(rendered).toContain("data-icon-glyph");
    expect(rendered).not.toContain("flare");
  });

  test("applyDraft prefers the extracted glyph icons over the keyword guess", () => {
    const form = applyDraft(
      blankForm(),
      composedStepprs.draft as unknown as Draft,
      STEPPRS_URL,
    );
    expect(form.benefits.map((b) => b.icon)).toEqual([
      "check",
      "check",
      "check",
    ]);
  });
});

describe("D2 — no fabricated FAQ heading; the gate sees renderer inventions", () => {
  test("the fresh Stepprs draft records the FAQ heading ABSENCE", () => {
    expect(freshStepprs.detectedSections).toContain("faq");
    expect(freshStepprs.headingRecords?.faq).toBeUndefined();
    expect(freshStepprs.headingAbsent).toContain("faq");
  });

  test("no surface renders an FAQ heading for the heading-less source FAQ", () => {
    const form = applyDraft(
      blankForm(),
      freshStepprs as unknown as Draft,
      STEPPRS_URL,
    );
    expect(defaultHeadingFor(form, "faq")).toBe("");
    const modules = modulesFromDetected(freshStepprs.detectedSections);
    const markup = renderToStaticMarkup(
      createElement(Preview, {
        form,
        modules,
        opts,
        full: true,
        editorSelected: null,
      }),
    );
    expect(markup).not.toContain("Frequently Asked Questions");
    expect(buildPreviewHtml(form, modules, opts)).not.toContain(
      "Frequently Asked Questions",
    );
    expect(buildOfflineHtml(form, modules, opts)).not.toContain(
      "Frequently Asked Questions",
    );
  });

  test("the grounding gate is silent for the fresh draft (absence recorded)", () => {
    const inv = buildSourceInventory(
      stepprsHtml,
      STEPPRS_URL,
      stepprsFacts?.descriptionText ?? "",
    );
    const gate = compareDraftWithSource(freshStepprs, inv, []);
    expect(
      gate.items.filter((i) => i.code === "fabricated_content_detected"),
    ).toEqual([]);
  });

  test("a LEGACY draft (no absence record) is flagged for the invented default", () => {
    // draft-48 predates headingAbsent: the renderer would invent
    // "Frequently Asked Questions" for its FAQ — the gate now
    // inventories that invention and flags it against the source
    // lexicon (which does not contain the phrase at all).
    expect(
      (draft48 as unknown as Record<string, unknown>).headingAbsent,
    ).toBeUndefined();
    const inv = buildSourceInventory(
      stepprsHtml,
      STEPPRS_URL,
      stepprsFacts?.descriptionText ?? "",
    );
    const gate = compareDraftWithSource(draft48, inv, []);
    const hit = gate.items.find(
      (i) => i.code === "fabricated_content_detected",
    );
    expect(hit).toBeDefined();
    expect(hit?.level).toBe("critical");
    expect(hit?.message).toContain("Frequently Asked Questions");
  });

  test("a source FAQ WITH a heading keeps it (FeetyFirst)", () => {
    expect(feetyDet.headingRecords?.faq?.text).toBe(
      "Frequently Asked Questions",
    );
    expect(feetyDet.headingAbsent).not.toContain("faq");
    const form = applyDraft(
      blankForm(),
      feetyDet as unknown as Draft,
      FEETY_URL,
    );
    expect(defaultHeadingFor(form, "faq")).toBe(
      "Frequently Asked Questions",
    );
    const modules = modulesFromDetected(feetyDet.detectedSections);
    expect(buildPreviewHtml(form, modules, opts)).toContain(
      "Frequently Asked Questions",
    );
  });
});

describe("F1 — use-case slides only from a real slide construct", () => {
  test("the sample's slider yields its 7 labelled slides, images paired", () => {
    const slides = extractUseCaseSlides(stepprsHtml, STEPPRS_URL);
    expect(slides.map((s) => s.label)).toEqual([
      "Adventure",
      "Athlete",
      "Long Shifts",
      "Lifestyle",
      "Social",
      "On Site",
      "Saving Lives",
    ]);
    for (const s of slides) expect(s.image).toContain("cdn/shop/files/");
  });

  test("prose mentioning activities is not a construct (FeetyFirst)", () => {
    expect(extractUseCaseSlides(feetyHtml, FEETY_URL)).toEqual([]);
    expect(feetyDet.useCases).toEqual([]);
    expect(feetyDet.detectedSections).not.toContain("use_cases");
    const inv = buildSourceInventory(feetyHtml, FEETY_URL, "");
    const gate = compareDraftWithSource(feetyDet, inv, []);
    expect(
      gate.items.filter((i) => i.code === "usecase_image_missing"),
    ).toEqual([]);
  });
});

describe("F3 — source currency parity", () => {
  test("the page's declared currency is read deterministically", () => {
    expect(extractSourceCurrency(feetyHtml)).toBe("VND");
    expect(extractSourceCurrency(stepprsHtml)).toBe("USD");
    expect(feetyDet.currency).toBe("VND");
  });

  test("rendered prices carry the source currency, never a $ substitution", () => {
    const form = applyDraft(
      blankForm(),
      feetyDet as unknown as Draft,
      FEETY_URL,
    );
    expect(form.currency).toBe("VND");
    // Superseded in part 2026-11-28 (supplement item 5): this
    // assertion used to pin the legacy "₫526000" (symbol prefix +
    // raw digits). Prices now render in the source's OWN display
    // format — "526.000₫" — which keeps this test's parity intent
    // (the source's ₫, never a $ substitution) and strengthens it
    // (right symbol AND right grouping/position).
    expect(money(form, form.price)).toBe("526.000₫");
    const modules = modulesFromDetected(feetyDet.detectedSections);
    const html = buildPreviewHtml(form, modules, opts);
    expect(html).toContain("526.000₫");
    expect(html).not.toContain("$526000");
    expect(html).not.toContain("$526.000");
  });
});

describe("F4 — testimonial avatars from the source's own cards", () => {
  const cards = extractSourceQuoteCards(feetyHtml, FEETY_URL);

  test("AI-block testimonial cards extract with names + avatars", () => {
    expect(cards.length).toBe(6);
    const byName = new Map(cards.map((c) => [c.name, c]));
    expect(byName.get("Ethan Cole")?.avatar).toContain("ethan-cole.jpg");
    expect(byName.get("Marcus Hill")?.avatar).toContain("marcus-hill.jpg");
    expect(byName.get("Tomás Rivera")?.avatar).toContain(
      "tomas-rivera.jpg",
    );
    for (const c of cards) {
      expect(c.avatar).not.toBe("");
      expect(c.text.length).toBeGreaterThan(30);
    }
  });

  test("inference-style testimonials (text, no avatar) are filled from the cards", () => {
    const items = [
      {
        name: "Marcus Hill",
        text: "I walk several miles each shift on hard floors. These insoles softened the impact right away and my feet don’t feel nearly as drained after work.",
        avatar: "",
      },
      {
        name: "Ethan Cole",
        text: "I wasn’t expecting this level of comfort from an insole. The cushioning feels soft at first step but still supportive after hours of walking.",
        avatar: "",
      },
    ];
    const filled = fillQuoteAvatars(items, cards);
    expect(filled[0]?.avatar).toContain("marcus-hill.jpg");
    expect(filled[1]?.avatar).toContain("ethan-cole.jpg");
    // …and with the avatars bound, the gate's avatar check passes.
    const draft = {
      ...feetyDet,
      testimonials: filled.map((t) => ({ ...t, role: "" })),
    } as FormDraft;
    const inv = buildSourceInventory(feetyHtml, FEETY_URL, "");
    const gate = compareDraftWithSource(draft, inv, []);
    expect(
      gate.items.filter((i) => i.code === "testimonial_avatar_missing"),
    ).toEqual([]);
  });
});

describe("F2 — gallery integrity + cross-page form isolation", () => {
  test("the mirror step never drops gallery images (failures stay, flagged)", () => {
    const gallery = feetyDet.images.filter(
      (im) => (im.origin ?? "gallery") === "gallery",
    );
    expect(gallery.length).toBe(10);
    const results = new Map<string, string | null>();
    gallery.forEach((im, i) => {
      results.set(im.url, i < 3 ? null : `./blobs/stand-in-${i}`);
    });
    const mirrored = applyMediaMirror(
      JSON.parse(JSON.stringify(feetyDet)) as FormDraft,
      results,
    );
    const after = mirrored.images.filter(
      (im) => (im.origin ?? "gallery") === "gallery",
    );
    expect(after.length).toBe(10);
    expect(after.filter((im) => im.mirrorFailed).length).toBe(3);
    expect(after.filter((im) => im.mirrored).length).toBe(7);
  });

  test("applying a DIFFERENT page's draft inherits nothing from the current form", () => {
    const stepprsForm = applyDraft(
      blankForm(),
      draft48 as unknown as Draft,
      STEPPRS_URL,
    );
    expect(stepprsForm.videos.length).toBe(5);
    expect(stepprsForm.benefits.length).toBeGreaterThan(0);
    const foreign = {
      ...draft48,
      videos: [],
      benefits: [],
      benefitIcons: [],
      currency: "VND",
    } as unknown as Draft;
    const applied = applyDraft(stepprsForm, foreign, FEETY_URL);
    expect(applied.videos).toEqual([]);
    // Benefits: nothing with the previous page's text survives —
    // only the blank form's own empty seed row may remain.
    expect(applied.benefits.every((b) => b.text === "")).toBe(true);
    expect(applied.currency).toBe("VND");
    expect(applied.sourceUrl).toBe(FEETY_URL);
  });

  test("re-applying the SAME page (variant query differs) preserves the form", () => {
    const stepprsForm = applyDraft(
      blankForm(),
      draft48 as unknown as Draft,
      STEPPRS_URL,
    );
    const reapplied = applyDraft(
      stepprsForm,
      { ...draft48, currency: "" } as unknown as Draft,
      `${STEPPRS_URL}?variant=52560326623599`,
    );
    expect(reapplied.currency).toBe("USD");
    expect(reapplied.videos.length).toBe(5);
  });
});
