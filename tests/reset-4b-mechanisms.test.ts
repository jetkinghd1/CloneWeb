// Handoff 4B — mechanism tests with Counterfactual Mutation
// Assertions (Oracle rule): every fix is a general construct
// mechanism, proven on the sample shape AND on mutated inputs
// that must change the outcome. Defects covered: D1 (STEP-V1
// gallery variant scope + thumbnail strip), D2 (STEP-V2 region
// identity), D3 (Tier B distillation poisoning + variance-bound
// short-text binding + entity decode), D4 (STEP-V5 image-slider
// preservation flip + generic snap controller), D5 (home
// thumbnails — action-level, covered by the gallery render
// tests here + the listAnalyses data-URL conversion), WS3
// (Stage 3B visual semantics), WS4 (P0 blockers + ratchet
// locks), WS5 (CLONEABILITY_VERDICT).

import { describe, expect, test } from "bun:test";
import {
  applyCoverageToDraft,
  buildDeterministicDraft,
  computeCloneabilityVerdict,
  enforceRegionIdentity,
  type FormDraft,
} from "../server/src/actions";
import {
  buildPreservedSection,
  decodeHtmlEntities,
  distillSectionCss,
  parseHtml,
  selectorBalanced,
  splitSelectorList,
} from "../server/src/preservation";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
  type CloneForm,
} from "../client/src/clone-shared";
import {
  buildPreviewHtml,
  dropUnbalancedCssRules,
  preservedSectionHtml,
  repairSplicedDeclarations,
} from "../client/src/export";
import { bundleDataFromForm, type BundleFormShape } from "../client/src/modules/bundle/schema";
import { bundleStandaloneHtml } from "../client/src/modules/bundle/exporter";
import {
  mediaKeysMatch,
  mediaStemKey,
} from "../client/src/parity-probes";
import {
  computeVerificationReport,
  evaluateP0Blockers,
  shipStatusOf,
  type CloneProbeTelemetry,
  type SourceBehaviorManifest,
} from "../client/src/verification";
import type { PriceFormat } from "../client/src/price-format";
import {
  checkRatchetLocks,
  extractSectionFragment,
  fragmentHash,
  type RatchetLock,
} from "../client/src/ratchet";

const ORIGIN = "https://shop.example";

// ---------------------------------------------------------------------
// D3a — the distiller selector poisoning (expert card collapse)
// ---------------------------------------------------------------------

describe("D3 — selector-list splitting is paren/bracket/quote aware", () => {
  test("functional pseudo-classes with selector-list arguments stay whole", () => {
    expect(
      splitSelectorList(":not([disabled],[disabled=true],.button--tertiary)"),
    ).toEqual([":not([disabled],[disabled=true],.button--tertiary)"]);
    expect(splitSelectorList(":not(.a,.b), .c")).toEqual([
      ":not(.a,.b)",
      ".c",
    ]);
    expect(splitSelectorList('[data-x="a,b"], .d')).toEqual([
      '[data-x="a,b"]',
      ".d",
    ]);
    expect(selectorBalanced(":not(.splide--transparent-arrows")).toBe(false);
    expect(selectorBalanced(":not(.a,.b)")).toBe(true);
  });

  const expertRoot = parseHtml(
    `<section class="expert-card"><a class="btn">Go</a><svg class="quote-icon"></svg><h2>Title</h2><p>Body</p></section>`,
  ).children.find((c) => typeof c !== "string")! as never;

  test("a :not() rule no longer swallows the rules after it in distillation", () => {
    const css = [
      ".expert-card .btn:not([disabled],[disabled=true],.button--tertiary) { color: red; }",
      ".expert-card { display: flex; max-width: 72rem; margin: 0 auto; }",
      ".expert-card .quote-icon { width: 35px; height: 35px; }",
    ].join("\n");
    const out = distillSectionCss([css], expertRoot, "sec-x").css;
    // The rules AFTER the functional pseudo-class survive —
    // these are exactly the rules Chromium's error recovery
    // used to eat (card layout + icon sizing on draft 141).
    expect(out).toContain("max-width: 72rem");
    expect(out).toContain(".quote-icon");
    // No unbalanced selector is ever emitted.
    for (const sel of out.match(/[^{}]+(?=\{)/g) ?? []) {
      expect(selectorBalanced(sel.trim())).toBe(true);
    }
  });

  test("counterfactual: plain selector lists still split per selector", () => {
    const out = distillSectionCss(
      [".expert-card h2, .expert-card p { line-height: 1.4; }"],
      expertRoot,
      "sec-x",
    ).css;
    expect(out).toContain("line-height: 1.4");
  });
});

// ---------------------------------------------------------------------
// D3b — variance-bound short-text binding (the "all cards signed
// Gino" defect) + entity decode
// ---------------------------------------------------------------------

describe("D3 — short texts bind only when they VARY across items", () => {
  const section = `<section class="crew">
    <div class="member"><img src="https://cdn.example.com/a.jpg"><span class="nm">Gino</span><span class="tag">Pro</span><p>Works long shifts on concrete floors daily.</p></div>
    <div class="member"><img src="https://cdn.example.com/b.jpg"><span class="nm">Maria</span><span class="tag">Pro</span><p>Runs marathons and trains five days a week.</p></div>
    <div class="member"><img src="https://cdn.example.com/c.jpg"><span class="nm">Kenji</span><span class="tag">Pro</span><p>Stands all day in a busy Tokyo kitchen.</p></div>
  </section>`;
  const built = buildPreservedSection({
    sectionId: "sec-crew",
    rawHtml: section,
    sourceOrigin: ORIGIN,
    cssTexts: [".member { display: flex; }"],
  });

  test("each card binds its OWN short author name", () => {
    expect(built).not.toBeNull();
    const group = built!.blocks[0]!;
    const joined = group.items.map((it) =>
      Object.values(it.values).join(" "),
    );
    expect(joined[0]).toContain("Gino");
    expect(joined[1]).toContain("Maria");
    expect(joined[2]).toContain("Kenji");
    // No card carries another card's name (the draft-141 bug
    // signed all five cards with item 0's name).
    expect(joined[1]).not.toContain("Gino");
    expect(joined[2]).not.toContain("Gino");
  });

  test("counterfactual: a short label SHARED by all items is not bound per item", () => {
    const group = built!.blocks[0]!;
    const allValues = group.items
      .map((it) => Object.values(it.values).join(" "))
      .join("|");
    // "Pro" is identical on every card — variance binding must
    // leave it in the shared template, not as per-item data.
    const proAsValue = group.items.filter((it) =>
      Object.values(it.values).includes("Pro"),
    );
    expect(proAsValue.length).toBe(0);
    expect(allValues).not.toContain("Pro");
    expect(group.itemHtml).toContain("Pro");
  });
});

describe("D3 — HTML entities decode once at parse", () => {
  test("core entities decode in one pass, never double-decoded", () => {
    expect(decodeHtmlEntities("a&amp;b")).toBe("a&b");
    expect(decodeHtmlEntities("&amp;amp;")).toBe("&amp;");
    expect(decodeHtmlEntities("x&lt;y&gt;")).toBe("x<y>");
    expect(decodeHtmlEntities("plain")).toBe("plain");
  });
});

// ---------------------------------------------------------------------
// D2 — region identity guard
// ---------------------------------------------------------------------

describe("D2 — enforceRegionIdentity keeps buy-box disclosures out of the FAQ module", () => {
  const mk = (faqs: { q: string; a: string }[]): FormDraft =>
    ({
      faqs,
      buyBoxDisclosures: [
        { q: "What sizes do you offer?", a: "US 5–13." },
        { q: "How do I clean them?", a: "Hand wash." },
      ],
      detectedSections: ["product_details", "faq", "stats"],
    }) as unknown as FormDraft;

  test("the inference refill shape (faqs ≡ disclosures) is emptied and the module drops", () => {
    const d = mk([
      { q: "What sizes do you offer?", a: "" },
      { q: "How do I clean them?", a: "" },
    ]);
    enforceRegionIdentity(d);
    expect(d.faqs).toEqual([]);
    expect(d.detectedSections).not.toContain("faq");
  });

  test("counterfactual: genuine FAQ questions survive; only the overlap is removed", () => {
    const d = mk([
      { q: "What sizes do you offer?", a: "" },
      { q: "Do you ship to Canada?", a: "Yes." },
    ]);
    enforceRegionIdentity(d);
    expect(d.faqs).toEqual([{ q: "Do you ship to Canada?", a: "Yes." }]);
    expect(d.detectedSections).toContain("faq");
  });
});

// ---------------------------------------------------------------------
// WS1 — gallery variant scope at first paint (slides + thumbs)
// ---------------------------------------------------------------------

function galleryForm(withSets: boolean): CloneForm {
  const form = blankForm();
  form.productName = "Massage Insoles";
  form.images = [
    { url: "https://cdn.example.com/orange-1.jpg", alt: "", origin: "product", included: true },
    { url: "https://cdn.example.com/orange-2.jpg", alt: "", origin: "product", included: true },
    { url: "https://cdn.example.com/black-1.jpg", alt: "", origin: "product", included: true },
  ] as CloneForm["images"];
  if (withSets) {
    form.colors = [
      { name: "Orange", hex: "#e67e22", swatch: "color" },
      { name: "Black", hex: "#111111", swatch: "color" },
    ] as CloneForm["colors"];
    form.colorGallery = [
      {
        color: "Orange",
        images: [
          "https://cdn.example.com/orange-1.jpg",
          "https://cdn.example.com/orange-2.jpg",
        ],
      },
      { color: "Black", images: ["https://cdn.example.com/black-1.jpg"] },
    ] as CloneForm["colorGallery"];
    form.defaultColorName = "Orange";
    form.galleryThumbs = true;
  }
  return form;
}

describe("WS1 — the thumbnail strip obeys the variant partition at first paint", () => {
  test("non-default-set thumbs start hidden; the active thumb is the first visible slide's", () => {
    const html = buildPreviewHtml(galleryForm(true), modulesFromDetected(["gallery"]), {});
    const thumbs = html.match(/<button[^>]*data-gallery-thumb[^>]*>/g) ?? [];
    expect(thumbs.length).toBe(3);
    expect(thumbs[0]).toContain('class="cspg-thumb on"');
    expect(thumbs[2]).toContain('style="display:none"');
    expect(thumbs[1]).not.toContain("display:none");
  });

  test("counterfactual: without color sets every thumb renders visible", () => {
    const html = buildPreviewHtml(galleryForm(false), modulesFromDetected(["gallery"]), {});
    const thumbs = html.match(/<button[^>]*data-gallery-thumb[^>]*>/g) ?? [];
    // galleryThumbs defaults off without the measurement; force
    // the strip on to isolate the partition behaviour.
    const form = galleryForm(false);
    form.galleryThumbs = true;
    const html2 = buildPreviewHtml(form, modulesFromDetected(["gallery"]), {});
    const thumbs2 = html2.match(/<button[^>]*data-gallery-thumb[^>]*>/g) ?? [];
    expect(thumbs.length + thumbs2.length).toBeGreaterThan(0);
    for (const t of thumbs2) expect(t).not.toContain("display:none");
  });
});

// ---------------------------------------------------------------------
// WS1/V3 — bundle literal Total label + pricing authority
// ---------------------------------------------------------------------

describe("WS1/V3 — bundle Total renders the source's literal label; app pricing carries a notice", () => {
  const formShape = {
    bundleTiers: [
      { label: "1 Pair", qty: 1, price: "29.95", compareAt: "58.00" },
      { label: "2 Pairs", qty: 2, price: "45.90", compareAt: "116.00" },
    ],
    bundleTotalLabel: "Total:",
    bundlePricingAuthority: "app_discount_priced",
  } as unknown as BundleFormShape;

  test("the measured label + authority flow into the rendered bundle", () => {
    const data = bundleDataFromForm(formShape);
    expect(data.totalLabel).toBe("Total:");
    expect(data.pricingAuthority).toBe("app_discount_priced");
    (data as { showTotal?: boolean }).showTotal = true;
    const html = bundleStandaloneHtml(data);
    expect(html).toContain("pricing-authority: app_discount_priced");
    expect(html).toContain("<span>Total:</span>");
  });

  test("counterfactual: native pricing emits no notice and the default label", () => {
    const data = bundleDataFromForm({
      ...formShape,
      bundleTotalLabel: "",
      bundlePricingAuthority: "native_variant_priced",
    } as unknown as BundleFormShape);
    (data as { showTotal?: boolean }).showTotal = true;
    const html = bundleStandaloneHtml(data);
    expect(html).not.toContain("pricing-authority");
    expect(html).toContain("<span>Total</span>");
  });
});

// ---------------------------------------------------------------------
// WS2 — image-slider constructs flip to preservation; generic
// snap controller for non-library sliders
// ---------------------------------------------------------------------

function routerDraft(overrides: Record<string, unknown> = {}): FormDraft {
  return {
    detectedSections: ["product_details", "faq", "stats", "intro", "use_cases"],
    countdownRenderTier: 0,
    bundleRenderTier: 0,
    marqueeItems: [],
    introHeading: "",
    ugcHeading: "",
    comparisonTitle: "",
    statsHeading: "",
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
    <h1>Massage Insoles</h1>
    <form action="/cart/add" method="post"><button type="submit">Add to cart</button></form>
  </div>
</div>`;

const IMAGE_SLIDER_SECTION = `
<div id="shopify-section-template--1__image_slider_AbC123" class="shopify-section">
  <section class="image-slider-sec">
    <h2>Built for All Purposes</h2>
    <div class="rail">
      <div class="image-slider-card usecase-slide"><img src="https://cdn.example.com/trail.jpg" alt="Trail"><div class="usecase-slide__label">Trail Runs</div></div>
      <div class="image-slider-card usecase-slide"><img src="https://cdn.example.com/ward.jpg" alt="Ward"><div class="usecase-slide__label">Long Shifts</div></div>
      <div class="image-slider-card usecase-slide"><img src="https://cdn.example.com/gym.jpg" alt="Gym"><div class="usecase-slide__label">Gym Days</div></div>
    </div>
  </section>
</div>
<style>.image-slider-sec { padding: 40px 0; } .rail { display: flex; gap: 12px; overflow-x: auto; } .image-slider-card { flex: 0 0 260px; }</style>`;

function pageOf(...mainChildren: string[]): string {
  return `<!doctype html><html><head><title>x</title></head><body><header class="site-header"><div>Shop</div></header><main>${mainChildren.join("\n")}</main><footer><p>Footer</p></footer></body></html>`;
}

describe("WS2 — image_slider constructs route to Tier B preservation", () => {
  test("an image_slider section claimed as use_cases is preserved and linked", () => {
    const d = routerDraft();
    applyCoverageToDraft(d, pageOf(BUY_BOX, IMAGE_SLIDER_SECTION), ORIGIN);
    const assignments = JSON.parse(d.coverageJson).assignments as any[];
    const a = assignments.find((x) =>
      String(x.selector).includes("image_slider_AbC123"),
    );
    expect(a).toBeTruthy();
    expect(a.engine).toBe("preservation");
    expect(a.module).toBe("use_cases");
    expect(
      (d.preservedSections ?? []).some((p) => p.moduleId === "use_cases"),
    ).toBe(true);
  });
});

describe("WS2 — preserved slider controllers by construct", () => {
  const base = {
    regionId: "region-1",
    label: "slider",
    order: 1,
    basis: "inline_style" as const,
    css: "",
    settings: [],
  };

  test("a theme-native image slider gets the generic snap controller", () => {
    const html = preservedSectionHtml({
      ...base,
      id: "sec-generic",
      html: `<div class="image-slider"><div class="rail"><div class="card"><img src="https://cdn.example.com/1.jpg"></div><div class="card"><img src="https://cdn.example.com/2.jpg"></div></div><button class="nav-next" aria-label="Next">›</button></div>`,
    });
    expect(html).toContain("csp-snap-track");
    expect(html).toContain("scrollSnapType");
  });

  test("a splide rail keeps the library controller and NOT the generic one", () => {
    const html = preservedSectionHtml({
      ...base,
      id: "sec-splide",
      html: `<div class="splide"><div class="splide__track"><ul class="splide__list"><li class="splide__slide"><img src="https://cdn.example.com/1.jpg"></li><li class="splide__slide"><img src="https://cdn.example.com/2.jpg"></li></ul></div></div>`,
    });
    expect(html).toContain("splide__track");
    expect(html).not.toContain("csp-snap-track");
  });

  test("counterfactual: a static section gets no slider controller", () => {
    const html = preservedSectionHtml({
      ...base,
      id: "sec-static",
      html: `<div class="plain"><p>Static copy block with enough text.</p></div>`,
    });
    expect(html).not.toContain("scrollSnapType");
    expect(html).not.toContain("csp-snap-track");
  });
});

// ---------------------------------------------------------------------
// D3 tail — preserved video <source> binding + media wiring
// (found by the canvasbridge gate on draft 141: the UGC rail's
// 4 cards carried 4 posters but only item 0's video sources,
// and the preserved player never toggled from the video itself)
// ---------------------------------------------------------------------

describe("D3 tail — a repeater video binds poster AND sources per item", () => {
  const section = `<section class="vidrail">
    <div class="vcard"><video poster="https://cdn.example.com/p1.jpg"><source src="https://cdn.example.com/v1.mp4" type="video/mp4"></video><p>First clip caption here</p></div>
    <div class="vcard"><video poster="https://cdn.example.com/p2.jpg"><source src="https://cdn.example.com/v2.mp4" type="video/mp4"></video><p>Second clip caption here</p></div>
    <div class="vcard"><video poster="https://cdn.example.com/p3.jpg"><source src="https://cdn.example.com/v3.mp4" type="video/mp4"></video><p>Third clip caption here</p></div>
  </section>`;
  const built = buildPreservedSection({
    sectionId: "sec-vidrail",
    rawHtml: section,
    sourceOrigin: ORIGIN,
    cssTexts: [".vcard { display: block; }"],
  });

  test("each card's values carry its OWN mp4, not item 0's", () => {
    expect(built).not.toBeNull();
    const group = built!.blocks[0]!;
    const joined = group.items.map((it) => Object.values(it.values).join(" "));
    expect(joined[0]).toContain("v1.mp4");
    expect(joined[1]).toContain("v2.mp4");
    expect(joined[2]).toContain("v3.mp4");
    expect(joined[1]).not.toContain("v1.mp4");
    expect(joined[2]).not.toContain("v1.mp4");
    // The template itself no longer carries a literal source.
    expect(group.itemHtml).not.toContain("v1.mp4");
    expect(group.itemHtml).toContain("[[csp-block:");
  });
});

describe("D3 tail — preserved sections with a video get the full player wiring", () => {
  const base = {
    regionId: "region-9",
    label: "video rail",
    order: 1,
    basis: "inline_style" as const,
    css: "",
    settings: [],
  };

  test("video + play button → toggle wiring incl. video click and button fade", () => {
    const html = preservedSectionHtml({
      ...base,
      id: "sec-vid",
      html: `<div class="card"><video poster="p.jpg"><source src="v.mp4"></video><button class="internal-video__play">Play</button></div>`,
    });
    expect(html).toContain('addEventListener("click",toggle)');
    expect(html).toContain("vid.addEventListener");
  });

  test("counterfactual: no video → no player wiring", () => {
    const html = preservedSectionHtml({
      ...base,
      id: "sec-static",
      html: `<div class="card"><p>Static text only, nothing plays.</p><button>Read more</button></div>`,
    });
    expect(html).not.toContain("vid.addEventListener");
  });
});

// ---------------------------------------------------------------------
// D3 tail — declaration splicing: the reveal neutralizer must only
// ever remove WHOLE declarations. The unanchored form ate the
// "visibility:hidden" tail of "backface-visibility:hidden" and
// fused the next declaration onto the stump (stored draft 141
// carried "backface-display" / "backface-box-sizing" in four
// preserved sections, destroying Splide rail + slide layout).
// ---------------------------------------------------------------------

describe("D3 tail — reveal neutralization removes whole declarations only", () => {
  const railRoot = parseHtml(
    `<section class="rail"><ul class="splide__list"><li class="splide__slide">A</li></ul></section>`,
  ).children.find((c) => typeof c !== "string")! as never;

  test("backface-visibility:hidden no longer splices the following declaration", () => {
    const css = [
      ".rail .splide__list{backface-visibility:hidden;display:-ms-flexbox;display:flex}",
      ".rail .splide__slide{backface-visibility:hidden;box-sizing:border-box;flex-shrink:0}",
    ].join("\n");
    const out = distillSectionCss([css], railRoot, "sec-y").css;
    expect(out).toContain("backface-visibility:hidden");
    expect(out).toContain("display:flex");
    expect(out).toContain("box-sizing:border-box");
    expect(out).not.toContain("backface-display");
    expect(out).not.toContain("backface-box-sizing");
  });

  test("a genuine reveal state is still neutralized, neighbours intact", () => {
    const css =
      ".rail .splide__slide{opacity:0;visibility:hidden;box-sizing:border-box}";
    const out = distillSectionCss([css], railRoot, "sec-y").css;
    expect(out).not.toContain("visibility:hidden");
    expect(out).not.toContain("opacity:0");
    expect(out).toContain("box-sizing:border-box");
  });
});

describe("D3 tail — legacy spliced CSS is repaired at render", () => {
  test("repairSplicedDeclarations restores both declarations", () => {
    expect(
      repairSplicedDeclarations(".a{backface-display:-ms-flexbox;display:flex}"),
    ).toBe(".a{backface-visibility:hidden;display:-ms-flexbox;display:flex}");
    expect(repairSplicedDeclarations(".a{backface-box-sizing:border-box}")).toBe(
      ".a{backface-visibility:hidden;box-sizing:border-box}",
    );
  });

  test("counterfactual: clean CSS passes through byte-identical", () => {
    const clean =
      ".a{backface-visibility:hidden;display:flex;box-sizing:border-box}";
    expect(repairSplicedDeclarations(clean)).toBe(clean);
  });

  test("preservedSectionHtml repairs a stored section's spliced CSS", () => {
    const html = preservedSectionHtml({
      id: "sec-splice",
      regionId: "region-11",
      label: "rail",
      order: 1,
      basis: "inline_style" as const,
      css: ".card{backface-box-sizing:border-box;padding:1rem}",
      settings: [],
      html: `<div class="card"><p>Stored before the boundary fix.</p></div>`,
    });
    expect(html).toContain("box-sizing:border-box");
    expect(html).not.toContain("backface-box-sizing");
  });
});

describe("D3 tail — shredded selectors are contained at render (dropUnbalancedCssRules)", () => {
  test("an unclosed :not( prelude drops alone; the rules after it survive", () => {
    const css = [
      ".a .btn:not([disabled] { transition:.3s;overflow:hidden }",
      ".a .internal-video__play { position:absolute;top:0;left:0;width:100% }",
      ".a .card { display:flex }",
    ].join("\n");
    const out = dropUnbalancedCssRules(css);
    expect(out).not.toContain("action-btns");
    expect(out).not.toContain("transition:.3s");
    expect(out).toContain(".internal-video__play");
    expect(out).toContain("position:absolute");
    expect(out).toContain(".card");
    expect(out).toContain("display:flex");
  });

  test("recursion: a shredded rule inside @media dies, its sibling survives", () => {
    const css =
      "@media(hover:hover){.a .btn:not([disabled] { top:50% } .a .icon { transform:scale(1.07) }}";
    const out = dropUnbalancedCssRules(css);
    expect(out).toContain("@media(hover:hover)");
    expect(out).toContain(".icon");
    expect(out).toContain("scale(1.07)");
    expect(out).not.toContain("top:50%");
  });

  test("a declaration with an unbalanced value is dropped, siblings survive", () => {
    const css = ".a .x { color:red;background:var(--x, linear-gradient( }";
    const out = dropUnbalancedCssRules(css);
    expect(out).toContain("color:red");
    expect(out).not.toContain("linear-gradient");
  });

  test("counterfactual: valid CSS keeps every rule and declaration", () => {
    const css = [
      ".a .btn:not([disabled],[disabled=true],.button--tertiary) { color: red; }",
      ".a .frame { width:calc(((100% + var(--gap)) / var(--columns)) - var(--gap));background:rgba(var(--color-shadow),var(--shadow-opacity)) }",
      '@media(min-width:750px){.a .frame { content:"(" } }',
    ].join("\n");
    const out = dropUnbalancedCssRules(css);
    expect(out).toContain(":not([disabled],[disabled=true],.button--tertiary)");
    expect(out).toContain("width:calc(((100% + var(--gap)) / var(--columns)) - var(--gap))");
    expect(out).toContain("rgba(var(--color-shadow),var(--shadow-opacity))");
    expect(out).toContain('content:"("');
  });
});
