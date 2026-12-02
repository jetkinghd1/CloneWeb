// FeetyFirst regression (Wave 0, 2026-11-27) — the locked case from
// the component-library architecture addendum, with the CORRECTED
// ground truth from the raw capture: feetyfirst.com/products/
// cloud-insoles is stock Dawn whose ProductInfo DOES contain the
// full buy-box markup in server HTML (the earlier "whole buy box is
// JS-injected" claim was wrong). What IS JS/app-driven on the page:
// the Vairo countdown (an app block with an inline `countdonw*`
// config + an empty mount) and the Vitals quantity-break bundle
// (embedded config). The deterministic pipeline — composed here
// exactly like tests/fixture-compose.ts composes the other
// fixtures, via buildDeterministicDraft — must account for all of
// it: no silent drops, no fabricated copy, no Stepprs leakage.

import { describe, expect, test } from "bun:test";
import {
  applyCountdownModelToDraft,
  applyMediaMirror,
  buildDeterministicDraft,
  buildSourceInventory,
  compareDraftWithSource,
  flagEmptyModules,
  extractBeforeAfterPair,
  extractComparisonTable,
  extractFeatureCards,
  extractPriceFormat,
  extractTrustItems,
  htmlMediaUrls,
  findHotlinkedMedia,
  formDraftSchema,
  parseShopifyJson,
  planMediaMirror,
} from "../server/src/actions";
import { trustItemsFor } from "../client/src/clone-shared";
import { formatPriceDisplay } from "../client/src/price-format";
import { detectHydration } from "../server/src/coverage";
import {
  countdownSentinel,
  detectCountdown,
} from "../client/src/modules/countdown/detect";
import { detectBundle } from "../client/src/modules/bundle/detect";

const URL = "https://feetyfirst.com/products/cloud-insoles";
const html = await Bun.file(
  "tests/fixtures/feetyfirst-cloud-insoles.html",
).text();
const productJsonRaw = await Bun.file(
  "tests/fixtures/feetyfirst-cloud-insoles.js.json",
).text();
const facts = parseShopifyJson(productJsonRaw);
const variantCount = (
  JSON.parse(productJsonRaw) as { variants?: unknown[] }
).variants?.length;

const built = buildDeterministicDraft(html, URL, {
  productJsonRaw,
  inputSource: "browser_snapshot",
});
const draft = built.draft;
const inv = buildSourceInventory(html, URL, facts?.descriptionText ?? "");
inv.coverageUnaccounted = built.coverageUnaccounted;
const gate = compareDraftWithSource(draft, inv, []);

describe("feetyfirst — corrected ground truth", () => {
  test("ProductInfo carries the full Dawn buy box → hydration NOT required", () => {
    expect(facts).not.toBeNull();
    expect(variantCount).toBe(24);
    const diag = detectHydration(html, {
      title: facts?.title,
      price: facts?.priceMajor,
      variantsCount: variantCount,
      imagesCount: facts?.imageUrls.length,
    });
    expect(diag.buyBoxHydrationRequired).toBe(false);
    expect(diag.missingElements).toEqual([]);
    expect(draft.hydrationRequired).toBe(false);
  });

  test("buy box skeleton facts land from the product .js (title/price/variants/images)", () => {
    expect(draft.productName).toBe(facts?.title);
    expect(draft.price).toBe(facts?.priceMajor);
    expect(draft.colors.map((c) => c.name)).toEqual(facts?.colorValues);
    expect(draft.sizes).toEqual(facts?.sizeValues);
    const gallery = draft.images.filter(
      (im) => (im.origin ?? "gallery") === "gallery",
    );
    expect(gallery.length).toBe(facts?.imageUrls.length);
    expect(draft.detectedSections).toContain("gallery");
    expect(draft.detectedSections).toContain("product_details");
  });

  test("countdown → real model mined from the bundle widget's data-* config (Vairo mount itself stays unmineable)", () => {
    // Updated 2026-11-28 (was: "Vairo countdown → Tier 3"). The
    // Vairo app-block's inline config is product JSON only — no
    // timer settings — so that mount alone is honestly Tier 3.
    // But the page's OTHER countdown, the bundle widget's timer,
    // inlines its whole config as data attributes
    // (data-mode="fixedDuration" data-duration-minutes="15") with
    // the rendered copy beside it; Pass B2 (widget data-attribute
    // mining, app-agnostic) now builds the real model from it.
    // Live-measured truth: heading "Limited Time Offer", line
    // "⚡ Special Pricing Ends In MM:SS", MM:SS only, in the buy box.
    const model = detectCountdown(html, {});
    expect(model).not.toBeNull();
    expect(model?.diagnostics.tier).toBe("tier1_preset");
    expect(model?.diagnostics.detection_source).toBe("embedded_json");
    expect(model?.placement).toBe("buy_box");
    expect(model?.heading_text).toBe("Limited Time Offer");
    expect(model?.subtext).toBe("⚡ Special Pricing Ends In");
    expect(model?.units.map((u) => u.unit)).toEqual(["minutes", "seconds"]);
    expect(model?.units.map((u) => u.label)).toEqual(["", ""]);
    expect(model?.end_behavior.mode).toBe("evergreen_duration");
    expect(model?.end_behavior.evergreen_seconds).toBe(900);
    expect(countdownSentinel(html).positive).toBe(true);
    // The draft carries the real model, not a stub…
    expect(draft.countdownRenderTier).toBe(1);
    expect(draft.countdownDetectionSource).toBe("embedded_json");
    expect(draft.countdownHeading).toBe("Limited Time Offer");
    expect(draft.countdownDurationSec).toBe(900);
    expect(draft.detectedSections).toContain("countdown");
    // …so neither the sentinel critical nor the Tier 3 review
    // flag fires for this page anymore.
    expect(
      gate.items.filter((i) => i.code === "countdown_missed_silently"),
    ).toEqual([]);
    expect(
      gate.items.some((i) => i.code === "countdown_requires_review"),
    ).toBe(false);
  });

  test("Vitals quantity-break bundle is accounted (bundle model detected with tiers)", () => {
    const model = detectBundle({ html, sourceUrl: URL });
    expect(model).not.toBeNull();
    expect(model?.tiers.length).toBeGreaterThan(0);
    // …and the accounting lands on the draft: tiers + a non-zero
    // render tier, not a silent drop. (The region itself sits
    // inside the ProductInfo anchor, which coverage claims for the
    // buy-box core — the bundle model is the accounting here.)
    expect(draft.bundleTiers.length).toBe(model?.tiers.length);
    expect(draft.bundleRenderTier).toBeGreaterThan(0);
    expect(
      gate.items.filter((i) => i.code === "silent_drop_detected"),
    ).toEqual([]);
  });

  test("bundle tiers match the measured source values (locale prices, segmentation, selection, gifts)", () => {
    // Source truth measured on the live page 2026-11-28: three
    // radio cards with dot-thousands VND prices — the pre-fix read
    // glued title+pill+subtitle into one blob and parsed the
    // compare-at "1.265.000₫" as the decimal "1.26".
    const model = detectBundle({ html, sourceUrl: URL });
    const tiers = model?.tiers ?? [];
    expect(tiers.length).toBe(3);
    expect(tiers.map((t) => t.title)).toEqual([
      "Starter",
      "Value Pack",
      "Multi-Shoe Pack",
    ]);
    expect(tiers.map((t) => t.subtitle)).toEqual([
      "1 Pair • Great for Trying",
      "2 Pairs • Save More",
      "3+ Pairs • Best for Multiple Shoes",
    ]);
    expect(tiers.map((t) => t.price)).toEqual([
      "526000",
      "967840",
      "1341300",
    ]);
    expect(tiers.map((t) => t.compareAtPrice)).toEqual([
      "1265000",
      "1052000",
      "1578000",
    ]);
    expect(tiers[0]?.discountBadge).toBe("Today's Lowest Price");
    expect(tiers[1]?.discountBadge).toBe("SAVE 8% + FREE SHIPPING");
    expect(tiers[1]?.highlightBadge).toBe("Most Popular");
    expect(tiers[2]?.highlightBadge).toBe("Best Value ⭐");
    expect(tiers.map((t) => t.selected)).toEqual([false, true, false]);
    expect(tiers[0]?.giftBar).toContain("264.000₫ FREE");
    expect(tiers[2]?.giftBar).toContain("FeetyFirst™ Cloud Insoles");
    expect(tiers[2]?.giftBar).toContain("526.000₫ FREE");
    expect(tiers[1]?.nestedVariants).toEqual([
      "#1 — Color: Orange · Size: XS",
      "#2 — Color: Orange · Size: XS",
    ]);
  });

  test("trust row: the source's own icon-with-text items extract (SVG icon channel), and no default trio exists anymore", () => {
    // Stock Dawn icons are inline SVGs named by class tokens
    // (icon-star / icon-return / icon-truck); the old read only
    // understood material-icon spans, dropped all three items,
    // and the client then rendered a DIFFERENT page's default
    // trio ("Tracked & Shipped Fast / Try Risk-Free for 90 Days /
    // 24/7 Customer Support") — a Zero-Default violation.
    expect(extractTrustItems(html)).toEqual([
      { icon: "star", label: "Guaranteed Excellence" },
      { icon: "keyboard_return", label: "14-Day Free Return" },
      { icon: "local_shipping", label: "Worldwide Shipping" },
    ]);
    expect(draft.trustItems).toEqual(extractTrustItems(html));
    // An empty capture renders NO row — never borrowed defaults.
    expect(trustItemsFor({ trustItems: [] } as never)).toEqual([]);
  });

  test("benefits: the buy box's plain <ul> bullets extract with no invented glyph", () => {
    // Dawn prints the bullets as a bare list in the buy-box
    // column (no ✔/✓ prefix); the glyph-gated reader missed them
    // and the inference copies were split away into the
    // description. The plain-list construct reads them by
    // position + shape, glyph "" → no icon is fabricated.
    expect(draft.benefits).toEqual([
      "Instant relief from foot pain and pressure",
      "Arch support to improve posture",
      "Durable, breathable, odor-free materials",
    ]);
    expect(draft.benefitIcons).toEqual(["", "", ""]);
  });

  test("heading: the testimonials area's heading never binds to intro", () => {
    // "Comfort That Shows Up Daily" heads the quote area (author
    // line directly beneath it); "Comfort That Moves With You"
    // heads the intro section. The inventory's old standalone
    // first-unclaimed-heading heuristic bound the quote heading
    // to intro; the inventory now derives its intro heading from
    // the same detailed mapping the assembly runs, with the
    // quote-area heading consumed by a sink claim.
    expect(inv.headings.intro).toBe("Comfort That Moves With You");
    expect(
      gate.items.some(
        (i) => i.code === "heading_mismatch" && i.module === "intro",
      ),
    ).toBe(false);
  });

  test("difference: the before/after pair is claimed by its Before/After labels (stems need not match)", () => {
    // The pair lives in an AI-generated before-after block whose
    // two files share neither stem nor extension — filename
    // pairing missed it. The label-anchored strategy pairs the
    // images whose alt/filename carries a before vs after token
    // inside a before-after container.
    const pair = extractBeforeAfterPair(html, URL);
    expect(pair?.before).toContain("acupressure-insoles-before.png");
    expect(pair?.after).toContain("cloud-insoles-after.jpg");
    expect(draft.beforeImage).toContain("acupressure-insoles-before.png");
    expect(draft.afterImage).toContain("cloud-insoles-after.jpg");
    expect(draft.detectedSections).toContain("difference");
  });

  test("features: the multicolumn image-card grid is claimed with its real photos (testimonial cards are not)", () => {
    const cards = extractFeatureCards(html, URL);
    expect(cards.map((c) => c.title)).toEqual([
      "Improve Your Posture",
      "Energized Steps",
      "Personalized Fit",
      "Simple Care",
    ]);
    expect(cards.every((c) => c.image.startsWith("https://"))).toBe(true);
    expect(cards[0]?.image).toContain("improve-your-posture.png");
    expect(draft.features.map((f) => f.title)).toEqual(
      cards.map((c) => c.title),
    );
    expect(draft.detectedSections).toContain("features");
    // The gate's draft-media map must know the features image
    // field: live draft 70 carried all four mirrored photos yet
    // still warned missing_main_media, because the map predated
    // the field (2026-11-28 supplement, item 4).
    expect(
      gate.items.some(
        (i) => i.code === "missing_main_media" && i.module === "features",
      ),
    ).toBe(false);
  });

  test("comparison: the table's check/cross SVG cells read via class tokens + feather geometry", () => {
    // Every yes/no cell is an inline SVG whose meaning lives in
    // __check-*/__cross-* class names and the feather check
    // polyline — no glyphs, no aria-labels. The class-token /
    // geometry channel in cellYesNo reads them.
    const cmp = extractComparisonTable(html, URL);
    expect(cmp).not.toBeNull();
    expect((cmp?.rows.length ?? 0) >= 3).toBe(true);
    expect(cmp?.rows[0]).toEqual({
      label: "Responsive Cushioning",
      ours: true,
      theirs: false,
    });
    expect(draft.comparisonRows.length).toBe(cmp?.rows.length ?? 0);
    expect(draft.detectedSections).toContain("comparison");
    // No phantom flags for the now-filled modules.
    expect(
      gate.items.filter((i) => i.code === "phantom_module"),
    ).toEqual([]);
  });

  // SUPERSEDED SEMANTICS (Archetype wave 1, user-approved
  // 2026-11-30): the phantom-drop gate is gone. A module whose
  // required content is empty now STAYS in detectedSections and is
  // recorded in emptyModules (the gate turns that into an
  // empty_module coverage warning; renderers paint no empty
  // frame). This test previously pinned the drop itself.
  test("empty-module flagging: an unfilled module stays in the tree, flagged", () => {
    const empty = structuredClone(draft);
    empty.comparisonRows = [];
    empty.beforeImage = "";
    empty.afterImage = "";
    empty.features = [];
    empty.detectedSections = [
      "gallery",
      "product_details",
      "comparison",
      "difference",
      "features",
      "faq",
    ] as typeof empty.detectedSections;
    const guarded = flagEmptyModules(empty);
    expect(guarded.detectedSections).toContain("comparison");
    expect(guarded.detectedSections).toContain("difference");
    expect(guarded.detectedSections).toContain("features");
    expect(guarded.detectedSections).toContain("faq");
    expect(guarded.emptyModules).toEqual(
      expect.arrayContaining(["comparison", "difference", "features"]),
    );
    expect(guarded.emptyModules).not.toContain("faq");
  });

  test("mirror: generic-block media is planned, rewritten, and rescanned (protocol-relative included)", () => {
    // Draft 69's only unmirrored RENDERED media lived inside
    // genericBlocks[].html as protocol-relative URLs — invisible
    // to the old plan (https-only ingestion), the old rewrite
    // (named fields only) and the old rescan (https-only test).
    const plan = planMediaMirror(draft);
    const planned = plan.map((t) => t.url);
    expect(
      planned.some((u) => u.includes("acupressure-insoles-before.png")),
    ).toBe(true);
    expect(planned.some((u) => u.includes("improve-your-posture.png"))).toBe(
      true,
    );
    // A protocol-relative named field is planned + flagged too.
    const rel = structuredClone(draft);
    rel.beforeImage =
      "//feetyfirst.com/cdn/shop/files/acupressure-insoles-before.png?v=1757093391&width=800";
    expect(
      planMediaMirror(rel).some((t) =>
        t.url.startsWith("https://feetyfirst.com/cdn/shop/files/acupressure"),
      ),
    ).toBe(true);
    expect(
      findHotlinkedMedia(rel).some((h) => h.field === "beforeImage"),
    ).toBe(true);
    // After a fully successful mirror, no blob media stays hot.
    const results = new Map<string, string | null>();
    for (const t of plan) results.set(t.url, `./blobs/MIRRORED-${t.url.split("/").pop()?.split("?")[0]}`);
    const after = applyMediaMirror(structuredClone(draft), results);
    expect(
      findHotlinkedMedia(after).filter((h) => h.module === "generic_block"),
    ).toEqual([]);
    expect(
      after.genericBlocks.every((b) => !/src="\/\//.test(b.html)),
    ).toBe(true);
  });

  test("item 2: the media harvest sees srcset-only URLs", () => {
    // A URL that appears ONLY inside a srcset was invisible to
    // htmlMediaUrls, so it never entered the mirror plan and no
    // report ever missed it (the draft-69 manifest said
    // skipped: [] over 10 hotlinked <img> tags).
    const urls = htmlMediaUrls(
      `<img src="./blobs/TOKEN" srcset="//cdn.example.com/wide-800.jpg 800w, https://cdn.example.com/wide-1200.jpg 1200w">`,
    );
    expect(urls).toContain("https://cdn.example.com/wide-800.jpg");
    expect(urls).toContain("https://cdn.example.com/wide-1200.jpg");
  });

  test("item 1: video accounting — unconfirmed presence, flagged loss", () => {
    // The fixture carries NO video evidence, but the page is an
    // app-driven page (app-block mounts): presence must read
    // "unconfirmed", never an implied "none" — and the gate says
    // so instead of flagging a loss it cannot prove.
    expect(inv.videoCount).toBe(0);
    expect(inv.videoPresence).toBe("unconfirmed");
    expect(
      gate.items.some((i) => i.code === "video_presence_unconfirmed"),
    ).toBe(true);
    expect(gate.items.some((i) => i.code === "video_lost")).toBe(false);
    // A source that PROVABLY has a video + a draft with none =
    // critical video_lost.
    const withVideo = buildSourceInventory(
      `<html><body><main><video src="https://cdn.example.com/squeeze.mp4" poster="https://cdn.example.com/p.jpg"></video></main></body>`,
      URL,
    );
    expect(withVideo.videoCount).toBe(1);
    expect(withVideo.videoPresence).toBe("present");
    const lostGate = compareDraftWithSource(draft, withVideo, []);
    expect(
      lostGate.items.some(
        (i) => i.code === "video_lost" && i.level === "critical",
      ),
    ).toBe(true);
    // A previous draft of the same URL had videos, the new one
    // has none = the same flagged loss via the stamped count.
    const priorInv = buildSourceInventory(html, URL);
    priorInv.previousVideoCount = 2;
    const priorGate = compareDraftWithSource(draft, priorInv, []);
    expect(priorGate.items.some((i) => i.code === "video_lost")).toBe(true);
  });

  test("item 5: prices render in the source's own display format", () => {
    // Draft 70's data was right but rendered "₫526000"; the source
    // displays "526.000₫". The extracted signature must reproduce
    // the source display for the buy box AND every bundle tier.
    expect(draft.priceFormat).toEqual({
      symbol: "₫",
      position: "suffix",
      thousandsSep: ".",
      decimalSep: ",",
      decimals: 0,
      symbolSpace: false,
    });
    const fmt = draft.priceFormat;
    expect(formatPriceDisplay(draft.price, "VND", fmt)).toBe("526.000₫");
    expect(formatPriceDisplay(draft.compareAtPrice, "VND", fmt)).toBe(
      "1.265.000₫",
    );
    expect(formatPriceDisplay("967840", "VND", fmt)).toBe("967.840₫");
    expect(formatPriceDisplay("1341300", "VND", fmt)).toBe("1.341.300₫");
    // The mechanism is locale-general, not VND-shaped: a
    // comma-thousands source yields its own signature.
    const us = extractPriceFormat(
      `<div class="price">$1,265.00 <s>$2,530.00</s></div>`,
      "1265",
      "2530",
    );
    expect(us).toEqual({
      symbol: "$",
      position: "prefix",
      thousandsSep: ",",
      decimalSep: ".",
      decimals: 2,
      symbolSpace: false,
    });
    expect(formatPriceDisplay("1265", "USD", us)).toBe("$1,265.00");
    // No format evidence → legacy convention untouched.
    expect(formatPriceDisplay("526000", "VND", null)).toBe("₫526000");
  });

  test("coverage: nested regions are subsumed, never captured twice", () => {
    // The Judge.me app-block region sits INSIDE the review
    // section region; capturing both rendered the widget twice
    // (live draft 70). The reconciler subsumes the inner capture:
    // exactly one capture carries the widget markup.
    // [SUPERSEDED READING, Reset Phase 2 / Tier B 2026-12-02: the
    // capture may now be a PRESERVED section instead of a generic
    // block — the invariant is unchanged (exactly one capture,
    // never two), only the storage surface moved.]
    const withWidget = [
      ...draft.genericBlocks.filter((b) =>
        b.html.includes("jdgm-rev-widg__title"),
      ),
      ...(draft.preservedSections ?? []).filter((p) =>
        p.html.includes("jdgm-rev-widg__title"),
      ),
    ];
    expect(withWidget.length).toBe(1);
    const cov = JSON.parse(draft.coverageJson) as {
      assignments: { reason?: string; by?: string; tier?: number }[];
    };
    // The inner region's accounting: the reconciler's
    // subsumption reason (pre-3B) OR a preservation containment
    // claim (Handoff 3B: the review section is a deferred Tier
    // B region, so regions inside it are claimed by the
    // preservation engine at Tier 2 — the same doctrine, the
    // router's own accounting surface).
    expect(
      cov.assignments.some(
        (a) =>
          a.reason === "subsumed_by_ancestor_capture" ||
          (a.by === "preservation" && a.tier === 2),
      ),
    ).toBe(true);
  });

  test("coverage: every significant region accounted, unaccounted = 0", () => {
    expect(built.coverageUnaccounted).toEqual([]);
    const coverage = JSON.parse(draft.coverageJson) as {
      score: { total: number; tier1: number; tier2: number; tier3: number };
      unaccounted: number;
    };
    expect(coverage.unaccounted).toBe(0);
    expect(coverage.score.total).toBeGreaterThan(0);
    expect(
      coverage.score.tier1 + coverage.score.tier2 + coverage.score.tier3,
    ).toBe(coverage.score.total);
  });

  test("grounding: zero fabricated-content violations, no fixture leak, no 'Stepprs' anywhere in the draft", () => {
    expect(
      gate.items.filter((i) => i.code === "fabricated_content_detected"),
    ).toEqual([]);
    expect(
      gate.items.filter((i) => i.code === "fixture_leak_detected"),
    ).toEqual([]);
    expect(JSON.stringify(draft).toLowerCase()).not.toContain("stepprs");
  });
});

describe("countdown draft contract", () => {
  test("old drafts (no countdown/coverage fields) still parse with the locked defaults", () => {
    const parsed = formDraftSchema.parse({
      brand: "X",
      productName: "Y",
      tagline: "",
      price: "10",
      compareAtPrice: "",
      currency: "USD",
      colors: [],
      benefits: [],
      bundleTiers: [],
      guaranteeDays: 0,
      shippingNote: "",
      features: [],
      useCases: [],
      reviews: [],
      stats: [],
      expertName: "",
      expertRole: "",
      expertQuote: "",
      ebookTitle: "",
      ebookText: "",
      ctaHeadline: "",
      ctaSubtext: "",
      faqs: [],
      detectedSections: [],
    });
    expect(parsed.countdownRenderTier).toBe(0);
    expect(parsed.countdownLayout).toBe("boxed_digits");
    expect(parsed.countdownSeparator).toBe(":");
    expect(parsed.countdownEndMode).toBe("unknown");
    expect(parsed.countdownExpiryAction).toBe("show_zero");
    expect(parsed.countdownEndConfirmed).toBe(false);
    expect(parsed.countdownUnits).toEqual([]);
    expect(parsed.countdownWarnings).toEqual([]);
    expect(parsed.coverageJson).toBe("");
    expect(parsed.hydrationRequired).toBe(false);
    expect(parsed.suspectedScripts).toEqual([]);
    expect(parsed.genericBlocks).toEqual([]);
  });

  test("applyCountdownModelToDraft maps a Tier 1 model onto the flat fields and resets on null", () => {
    const d = buildDeterministicDraft("", "https://example.com/products/x", {})
      .draft;
    const model = detectCountdown(
      `<div class="countdown" data-end="2999-01-01T00:00:00.000Z">
         <strong>EXCLUSIVE SALE</strong>
         <span>05</span><label>Hours</label>
         <span>12</span><label>Minutes</label>
         <span>30</span><label>Seconds</label>
       </div>`,
      {},
    );
    expect(model?.diagnostics.tier).toBe("tier1_preset");
    applyCountdownModelToDraft(d, model);
    expect(d.countdownRenderTier).toBe(1);
    expect(d.countdownEndMode).toBe("fixed_datetime");
    expect(d.countdownEndIso).toContain("2999-01-01");
    expect(d.countdownUnits.map((u) => u.unit)).toEqual([
      "hours",
      "minutes",
      "seconds",
    ]);
    applyCountdownModelToDraft(d, null);
    expect(d.countdownRenderTier).toBe(0);
    expect(d.countdownDetectionSource).toBe("none");
    expect(d.countdownUnits).toEqual([]);
  });
});
