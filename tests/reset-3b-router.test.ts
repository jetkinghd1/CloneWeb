// Tier B router inversion (Reset Phase 2, Handoff 3B, Việc 1):
// BODY regions try preservation FIRST; the archetype claim is
// the recorded fallback. Tier A containment (buy box, intro)
// is untouched. Counterfactuals: no CSS pool → archetype +
// tier_b_fallback_reason "missing_inputs"; a pool that
// distills empty for the section → "empty_distilled_css".

import { describe, expect, test } from "bun:test";
import {
  applyCoverageToDraft,
  extractSectionPaddingPx,
  resolveSplitMedia,
  sectionHeadingText,
  type FormDraft,
} from "../server/src/actions";
import { inventoryRegions } from "../server/src/coverage";
import { blankForm, type CloneForm } from "../client/src/clone-shared";
import {
  genericBlocksHtml,
  preservedSectionHtml,
  sectionHtml,
} from "../client/src/export";

const OPTS = { showImageFrames: true, showVideoFrame: true };

const BASE = "https://example.com/products/x";

function draft(overrides: Record<string, unknown> = {}): FormDraft {
  return {
    detectedSections: ["product_details", "faq", "stats", "intro"],
    countdownRenderTier: 0,
    bundleRenderTier: 0,
    marqueeItems: [],
    introHeading: "Walk Pain-Free Every Day",
    ugcHeading: "",
    comparisonTitle: "",
    statsHeading: "Proven Results From Real Customers",
    testimonialsHeading: "",
    ctaHeadline: "",
    ebookTitle: "",
    genericBlocks: [],
    preservedSections: [],
    animations: [],
    coverageJson: "",
    ...overrides,
  } as unknown as FormDraft;
}

const BUY_BOX = `
<div id="shopify-section-template--1__main" class="shopify-section">
  <div class="product-wrap">
    <img src="https://cdn.example.com/p1.jpg" alt="Insole">
    <img src="https://cdn.example.com/p2.jpg" alt="Insole side">
    <h1>Massage Insoles</h1>
    <form action="/cart/add" method="post">
      <button type="submit" name="add">Add to cart</button>
    </form>
  </div>
</div>`;

const FAQ_SECTION = `
<div id="shopify-section-template--1__faq" class="shopify-section">
  <section class="faq-sec">
    <h2 class="faq-title">Questions, answered</h2>
    <div class="faq-item"><h3>How soon will I feel a difference?</h3><p>Most customers feel relief within the first week of daily wear.</p></div>
    <div class="faq-item"><h3>Can I trim them to fit?</h3><p>Yes — trim along the guided lines to fit any shoe size.</p></div>
    <div class="faq-item"><h3>How long do they last?</h3><p>A pair lasts about six months of everyday use.</p></div>
  </section>
</div>`;

const FAQ_CSS = `
<style>
  .faq-sec { background: #f7f3ee; padding: 40px 20px; }
  .faq-title { font-size: 28px; color: #22303c; }
  .faq-item { border-bottom: 1px solid #dddddd; padding: 12px 0; }
  .faq-item h3 { font-size: 17px; margin: 0 0 6px; }
  .unrelated-thing { color: #00ff00; }
</style>`;

const INTRO_SECTION = `
<div id="shopify-section-template--1__intro" class="shopify-section">
  <section class="intro-sec">
    <h2>Walk Pain-Free Every Day</h2>
    <p>Our insoles cushion every step you take through a long working day on hard floors.</p>
    <img src="https://cdn.example.com/intro.jpg" alt="Walking">
  </section>
</div>`;

function page(...mainChildren: string[]): string {
  return `<!doctype html><html><head><title>x</title></head><body>
<header class="site-header"><div class="header-inner">Shop</div></header>
<main>${mainChildren.join("\n")}</main>
<footer class="site-footer"><p>Footer</p></footer>
</body></html>`;
}

function assignmentsOf(d: FormDraft): any[] {
  return JSON.parse(d.coverageJson).assignments;
}

describe("router inversion — inventory (Handoff 3B)", () => {
  test("shopify-section wrapper divs register as main_section anchors", () => {
    const inv = inventoryRegions(page(BUY_BOX, FAQ_SECTION), BASE);
    const mains = inv.regions.filter((r) => r.placement === "main_section");
    // The two wrapper divs were invisible to coverage before
    // 3B (only <section> tags and custom elements registered).
    expect(mains.length).toBeGreaterThanOrEqual(2);
    expect(
      mains.some((r) => r.selector.includes("template--1__faq")),
    ).toBe(true);
  });
});

describe("router inversion — the flip (Handoff 3B)", () => {
  test("a body FAQ region is preserved FIRST and linked to its module; the buy box stays Tier A", () => {
    const d = draft();
    applyCoverageToDraft(d, page(BUY_BOX, FAQ_SECTION + FAQ_CSS), BASE);
    const assignments = assignmentsOf(d);
    const faqA = assignments.find((a) =>
      a.selector.includes("template--1__faq"),
    );
    expect(faqA).toBeTruthy();
    expect(faqA.engine).toBe("preservation");
    expect(faqA.module).toBe("faq");
    expect(faqA.tier_b_fallback_reason).toBeUndefined();
    const preserved = (d.preservedSections ?? []).find(
      (p) => p.moduleId === "faq",
    );
    expect(preserved).toBeTruthy();
    expect(preserved!.css).toContain(".faq-sec");
    // Tier A containment untouched: the product section is the
    // buy-box core's Tier 1 archetype claim.
    const mainA = assignments.find((a) =>
      a.selector.includes("template--1__main"),
    );
    expect(mainA.by).toBe("product_details");
    expect(mainA.tier).toBe(1);
    expect(mainA.engine).toBe("archetype");
  });

  test("counterfactual — no CSS pool at all: archetype fallback with missing_inputs", () => {
    const d = draft();
    applyCoverageToDraft(d, page(BUY_BOX, FAQ_SECTION), BASE);
    const faqA = assignmentsOf(d).find((a) =>
      a.selector.includes("template--1__faq"),
    );
    expect(faqA.by).toBe("faq");
    expect(faqA.tier).toBe(1);
    expect(faqA.engine).toBe("archetype");
    expect(faqA.tier_b_fallback_reason).toBe("missing_inputs");
    expect(
      (d.preservedSections ?? []).some((p) => p.moduleId === "faq"),
    ).toBe(false);
  });

  test("counterfactual — CSS pool exists but distills empty for the section: empty_distilled_css", () => {
    const d = draft();
    const alienCss = `<style>.something-else { color: #123456; margin: 9px; }</style>`;
    applyCoverageToDraft(d, page(BUY_BOX, FAQ_SECTION + alienCss), BASE);
    const faqA = assignmentsOf(d).find((a) =>
      a.selector.includes("template--1__faq"),
    );
    expect(faqA.by).toBe("faq");
    expect(faqA.engine).toBe("archetype");
    expect(faqA.tier_b_fallback_reason).toBe("empty_distilled_css");
  });

  test("protected module: the intro region keeps its Tier 1 archetype claim (2A containment ruling)", () => {
    const d = draft();
    applyCoverageToDraft(
      d,
      page(BUY_BOX, INTRO_SECTION + FAQ_CSS.replaceAll("faq", "intro")),
      BASE,
    );
    const introA = assignmentsOf(d).find((a) =>
      a.selector.includes("template--1__intro"),
    );
    expect(introA).toBeTruthy();
    expect(introA.by).toBe("intro");
    expect(introA.tier).toBe(1);
    expect(introA.engine).toBe("archetype");
    expect(introA.tier_b_fallback_reason).toBeUndefined();
    expect(
      (d.preservedSections ?? []).some((p) => p.moduleId === "intro"),
    ).toBe(false);
  });

  test("first region in document order wins a module link; the second renders in the generic flow", () => {
    const d = draft();
    const faq2 = FAQ_SECTION.replaceAll("template--1__faq", "template--1__faq2");
    applyCoverageToDraft(d, page(BUY_BOX, FAQ_SECTION + FAQ_CSS, faq2), BASE);
    const linked = (d.preservedSections ?? []).filter(
      (p) => p.moduleId === "faq",
    );
    expect(linked.length).toBe(1);
    const faqAssignments = assignmentsOf(d).filter((a) =>
      a.selector.includes("__faq"),
    );
    expect(
      faqAssignments.filter((a) => a.engine === "preservation").length,
    ).toBe(2);
  });
});

describe("section measurements (Handoff 3B, Việc 2/3)", () => {
  const PAD_HTML = `
<div id="shopify-section-template--1__image_slider_fAEw6n" class="shopify-section">
  <style data-shopify>
    .section-template--1__image_slider_fAEw6n-padding { padding-top: 27px; padding-bottom: 66px; }
    @media screen and (min-width: 750px) {
      .section-template--1__image_slider_fAEw6n-padding { padding-top: 36px; padding-bottom: 84px; }
    }
  </style>
  <div class="section-template--1__image_slider_fAEw6n-padding"><h2>Built for All Purposes</h2></div>
</div>`;

  test("padding: desktop (min-width) values win over the base rule", () => {
    expect(
      extractSectionPaddingPx(PAD_HTML, "template--1__image_slider_fAEw6n"),
    ).toEqual({ topPx: 36, bottomPx: 84 });
  });

  test("padding counterfactual: base-only rules read the base values; no rule → null", () => {
    const baseOnly = PAD_HTML.replace(
      /@media[\s\S]*?\n    \}/,
      "",
    );
    expect(
      extractSectionPaddingPx(baseOnly, "template--1__image_slider_fAEw6n"),
    ).toEqual({ topPx: 27, bottomPx: 66 });
    expect(
      extractSectionPaddingPx(PAD_HTML, "template--1__nope"),
    ).toBeNull();
  });

  test("section heading: the section's own first h1/h2 text", () => {
    expect(
      sectionHeadingText(PAD_HTML, "template--1__image_slider_fAEw6n"),
    ).toBe("Built for All Purposes");
    expect(sectionHeadingText(PAD_HTML, "template--1__nope")).toBe("");
  });
});

describe("difference split derivation (Handoff 3B, Việc 3)", () => {
  // The production Stepprs role box for the difference
  // section (Companion 1.12.0 capture): NO column pair (the
  // grid is not a direct child of the section element), media
  // frame at x .188 w .274, heading at (.515, .413).
  const RB: any = {
    key: "template--1__1dec15b6",
    headingHash: "a25f9dc2",
    viewportWidth: 1644,
    moduleAR: 0.339,
    sectionId: "template--1__1dec15b6",
    media: {
      fillH: 1, fillW: 1, frameAR: 1, contentAR: 1, naturalAR: 1,
      yOff: 0, frameX: 0.1882603406326034, frameW: 0.2737226277372263,
    },
    heading: { x: 0.5152068126520681, y: 0.41321675837253585, w: 0.3193430656934307 },
  };

  test("media + heading disjoint → observed split derived from rendered geometry", () => {
    const res = resolveSplitMedia({
      roleBoxes: [RB],
      sectionId: "template--1__1dec15b6",
      headingText: "The Stepprs Difference",
      inferredPct: null,
      inferredSide: null,
      fallbackPct: undefined,
    });
    expect(res.provenance).toBe("observed");
    expect(res.source).toBe("companion-geometry");
    expect(res.pct).toBe(48.2);
    expect(res.side).toBe("left");
    expect(res.textVAlign).toBe("center");
  });

  test("counterfactual: heading overlapping the media frame → no derivation (unknown, never a guessed split)", () => {
    const overlap = {
      ...RB,
      heading: { x: 0.25, y: 0.4, w: 0.3 },
    };
    const res = resolveSplitMedia({
      roleBoxes: [overlap],
      sectionId: "template--1__1dec15b6",
      headingText: "The Stepprs Difference",
      inferredPct: null,
      inferredSide: null,
      fallbackPct: undefined,
    });
    expect(res.provenance).toBe("unknown");
  });

  test("counterfactual: media on the right mirrors the derivation", () => {
    const right = {
      ...RB,
      media: { ...RB.media, frameX: 0.538, frameW: 0.274 },
      heading: { x: 0.166, y: 0.413, w: 0.319 },
    };
    const res = resolveSplitMedia({
      roleBoxes: [right],
      sectionId: "template--1__1dec15b6",
      headingText: "The Stepprs Difference",
      inferredPct: null,
      inferredSide: null,
      fallbackPct: undefined,
    });
    expect(res.provenance).toBe("observed");
    expect(res.side).toBe("right");
    expect(res.pct).toBe(48.2);
  });
});

describe("renderers (Handoff 3B)", () => {
  test("difference: a measured split renders the split row; unmeasured stays stacked (frozen path)", () => {
    const form: CloneForm = blankForm();
    form.beforeImage = "https://cdn.example.com/before.jpg";
    form.afterImage = "https://cdn.example.com/after.jpg";
    const legacy = sectionHtml("difference", form, OPTS) ?? "";
    expect(legacy).not.toContain("cspsplit-row");
    form.differenceMediaPct = 50;
    form.differenceMediaSide = "left";
    form.differenceTextVAlign = "center";
    const split = sectionHtml("difference", form, OPTS) ?? "";
    expect(split).toContain("cspsplit-row");
    expect(split).toContain("flex:50 1 0%");
    expect(split).toContain("justify-content:center");
    // The frozen slider component itself is inside, untouched.
    expect(split).toContain("cspba");
  });

  test("use_cases: measured padding stamps --sec-pt / --sec-pb; unmeasured renders neither", () => {
    const form: CloneForm = blankForm();
    form.useCases = [{ label: "Desk workers", image: "" } as any];
    const plain = sectionHtml("use_cases", form, OPTS) ?? "";
    expect(plain).not.toContain("--sec-pt");
    form.useCasePadTopPx = 36;
    form.useCasePadBottomPx = 84;
    const measured = sectionHtml("use_cases", form, OPTS) ?? "";
    expect(measured).toContain("--sec-pt:36px");
    expect(measured).toContain("--sec-pb:84px");
    expect(measured).toContain("padding:var(--sec-pt) 16px var(--sec-pb)");
  });

  test("preserved substitution: a module-linked preserved section replaces the archetype render and never double-renders", () => {
    const form: CloneForm = blankForm();
    form.preservedSections = [
      {
        id: "sec-region-9",
        regionId: "region-9",
        label: "faq section",
        order: 1,
        basis: "inline_style",
        html: `<div class="faq-sec"><h2>Questions, answered</h2></div>`,
        css: ".faq-sec { background: #f7f3ee; }",
        settings: [],
        blocks: [],
        animations: [],
        moduleId: "faq",
      } as any,
    ];
    const html = sectionHtml("faq", form, OPTS) ?? "";
    expect(html).toContain('data-csp-module="faq"');
    expect(html).toContain("Questions, answered");
    expect(html).toContain("csp-preserved-scope");
    // The generic lump must not render it a second time.
    expect(genericBlocksHtml(form)).not.toContain("Questions, answered");
  });

  test("preserved slider sections gain the scroll-snap micro-controller", () => {
    const out = preservedSectionHtml({
      id: "sec-region-10",
      regionId: "region-10",
      label: "slider",
      order: 1,
      basis: "inline_style",
      html: `<div class="splide"><div class="splide__track"><ul class="splide__list"><li class="splide__slide">A</li><li class="splide__slide">B</li></ul></div><button class="splide__arrow--prev">p</button><button class="splide__arrow--next">n</button></div>`,
      css: ".splide__track { overflow: hidden; }",
      settings: [],
      blocks: [],
      animations: [],
    } as any);
    expect(out).toContain("scrollSnapType");
    expect(out).toContain("scrollBy");
    expect(out).toContain('data-csp-module="generic_block"');
  });
});

describe("router inversion — related-products shell (Handoff 3B)", () => {
  test("a product-recommendations app_slot region emits a clean shell (no fabricated heading)", () => {
    const d = draft();
    // The production shape (draft 134, region-48): a JS-populated
    // mount — no static text, no media → Tier 3 diagnostic stub.
    const related = `
<div id="shopify-section-template--1__related-products" class="shopify-section">
  <product-recommendations class="related-products" data-url="/recommendations/products?section_id=template--1__related-products">
    <div class="product-recommendations"></div>
  </product-recommendations>
</div>`;
    applyCoverageToDraft(d, page(BUY_BOX, related), BASE);
    const shell = (d.genericBlocks ?? []).find((g) =>
      g.html.includes('data-csp-module="related_products"'),
    );
    expect(shell).toBeTruthy();
    expect(shell!.html).toContain('data-recommendations-shell');
    // The source mount carries no heading — none is invented.
    expect(shell!.html).not.toContain("<h2>");
  });
});

describe("router inversion — inventory depth walk (Handoff 3B fix)", () => {
  test("an unclosed SVG <path> in the first section does not hide later sections", () => {
    // Browser-serialised HTML leaves SVG leaf elements
    // unclosed; a naive depth counter never returned to 0
    // after the first icon-bearing section, so every later
    // <main> child stayed invisible (Stepprs: only the
    // buy-box section registered). The walk now pops to the
    // matching open element, like the parser itself.
    const withSvg = `
<div id="shopify-section-template--1__icons" class="shopify-section">
  <section class="icon-sec">
    <svg viewBox="0 0 24 24"><path d="M12 2l3 7h7l-5.6 4.4L18.5 22 12 17.8 5.5 22l2.1-8.6L2 9h7z"><circle cx="12" cy="12" r="3"></svg>
    <p>Icons row</p>
  </section>
</div>`;
    const inv = inventoryRegions(page(withSvg, FAQ_SECTION), BASE);
    const mains = inv.regions.filter((r) => r.placement === "main_section");
    expect(
      mains.some((r) => r.selector.includes("template--1__icons")),
    ).toBe(true);
    expect(mains.some((r) => r.selector.includes("template--1__faq"))).toBe(
      true,
    );
  });
});

const USECASE_SECTION = `
<div id="shopify-section-template--1__usecases" class="shopify-section">
  <section class="usecase-sec">
    <h2>Built for All Purposes</h2>
    <div class="rail-wrap">
      <div class="usecase-slide"><img src="https://cdn.example.com/trail.jpg" alt="Trail"><div class="usecase-slide__desc">Trail Runs</div></div>
      <div class="usecase-slide"><img src="https://cdn.example.com/ward.jpg" alt="Ward"><div class="usecase-slide__desc">Long Shifts</div></div>
      <div class="usecase-slide"><img src="https://cdn.example.com/gym.jpg" alt="Gym"><div class="usecase-slide__desc">Gym Days</div></div>
    </div>
  </section>
</div>`;

const UGC_RAIL_SECTION = `
<div id="shopify-section-template--1__ugcrail" class="shopify-section">
  <section class="ugcrail-sec">
    <h2>Customers Are Loving Their Boots</h2>
    <div class="splide"><div class="splide__track"><ul class="splide__list">
      <li class="splide__slide"><video src="https://cdn.example.com/u1.mp4" poster="https://cdn.example.com/u1.jpg"></video></li>
      <li class="splide__slide"><video src="https://cdn.example.com/u2.mp4" poster="https://cdn.example.com/u2.jpg"></video></li>
    </ul></div></div>
  </section>
</div>`;

const UGC_RAIL_CSS = `
<style>
  .ugcrail-sec { padding: 40px 0; background: #ffffff; }
  .splide__track { overflow: hidden; }
  .splide__slide { width: 300px; }
</style>`;

const UGC_PLAIN_SECTION = `
<div id="shopify-section-template--1__ugcplain" class="shopify-section">
  <section class="ugcplain-sec">
    <h2>Customers Are Loving Their Boots</h2>
    <div class="plain-grid">
      <div class="plain-card"><video src="https://cdn.example.com/u1.mp4" poster="https://cdn.example.com/u1.jpg"></video></div>
      <div class="plain-card"><video src="https://cdn.example.com/u2.mp4" poster="https://cdn.example.com/u2.jpg"></video></div>
    </div>
  </section>
</div>`;

describe("router inversion — use_cases claim + UGC rail exception (Handoff 3B)", () => {
  test("a label+image slide rail claims use_cases at Tier 1 (Việc 2b: archetype stays, no duplicate capture)", () => {
    const d = draft({
      detectedSections: ["product_details", "faq", "stats", "intro", "use_cases"],
    });
    applyCoverageToDraft(d, page(BUY_BOX, USECASE_SECTION), BASE);
    const a = assignmentsOf(d).find((x) =>
      x.selector.includes("template--1__usecases"),
    );
    expect(a).toBeTruthy();
    expect(a.by).toBe("use_cases");
    expect(a.tier).toBe(1);
    expect(a.engine).toBe("archetype");
    expect(
      (d.preservedSections ?? []).some((p) => p.moduleId === "use_cases"),
    ).toBe(false);
  });

  test("Việc 2: a UGC-claimed section built on a library rail flips to preservation, linked to ugc", () => {
    const d = draft({
      detectedSections: ["product_details", "faq", "stats", "intro", "ugc"],
    });
    applyCoverageToDraft(d, page(BUY_BOX, UGC_RAIL_SECTION + UGC_RAIL_CSS), BASE);
    const a = assignmentsOf(d).find((x) =>
      x.selector.includes("template--1__ugcrail"),
    );
    expect(a).toBeTruthy();
    expect(a.engine).toBe("preservation");
    expect(a.module).toBe("ugc");
    expect(
      (d.preservedSections ?? []).some((p) => p.moduleId === "ugc"),
    ).toBe(true);
  });

  test("counterfactual: the same UGC section WITHOUT a library rail keeps its archetype claim", () => {
    const d = draft({
      detectedSections: ["product_details", "faq", "stats", "intro", "ugc"],
    });
    applyCoverageToDraft(d, page(BUY_BOX, UGC_PLAIN_SECTION), BASE);
    const a = assignmentsOf(d).find((x) =>
      x.selector.includes("template--1__ugcplain"),
    );
    expect(a).toBeTruthy();
    expect(a.by).toBe("ugc");
    expect(a.tier).toBe(1);
    expect(a.engine).toBe("archetype");
    expect(
      (d.preservedSections ?? []).some((p) => p.moduleId === "ugc"),
    ).toBe(false);
  });
});

describe("preserved media wiring (Handoff 3B)", () => {
  test("a preserved section with a video + overlay button gains the play/pause wiring; without video it does not", () => {
    const withVideo = preservedSectionHtml({
      id: "sec-region-20",
      regionId: "region-20",
      label: "video cards",
      order: 1,
      basis: "inline_style",
      html: `<div class="internal-video"><video src="https://cdn.example.com/v.mp4" poster="https://cdn.example.com/v.jpg"></video><button class="internal-video__play">Play</button></div>`,
      css: "",
      settings: [],
      blocks: [],
      animations: [],
    } as any);
    expect(withVideo).toContain("vid.play()");
    expect(withVideo).toContain("vid.pause()");
    const noVideo = preservedSectionHtml({
      id: "sec-region-21",
      regionId: "region-21",
      label: "text",
      order: 1,
      basis: "inline_style",
      html: `<div class="plain"><button class="plain-btn">Hi</button><p>Text</p></div>`,
      css: "",
      settings: [],
      blocks: [],
      animations: [],
    } as any);
    expect(noVideo).not.toContain("vid.play()");
  });
});
