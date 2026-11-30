// Universal Bundle Cloning — dedicated E2E suite for the bundle
// module (client/src/modules/bundle). Exercises the whole chain
// against the REAL Stepprs fixture page (the quantity-breaks
// construct) plus synthetic edge fixtures:
//
//   scrape (scraper.ts) → normalize (schema.ts bundleDataFromForm)
//   → render (BundleRenderer.tsx, SSR) → export (exporter.ts
//   custom-liquid, 100% CSS scoped) → analyzer wiring (the server
//   action reads the widget deterministically).
//
// Spec: .agents/skills/bundle-cloning/SKILL.md. Run via
// `npm run verify` (bun test tests/ discovers this file).

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import {
  extractBundleWidget,
  sanitizeBundleFallback,
} from "../../client/src/modules/bundle/scraper";
import {
  BUNDLE_TIER_FIELDS,
  BUNDLE_WIDGET_FIELDS,
  DEFAULT_BUNDLE_TYPOGRAPHY,
  bundleDataFromForm,
  bundleFormPatchFromModel,
  normalizeBundleTypography,
  selectedTierIndex,
  type BundleFormShape,
} from "../../client/src/modules/bundle/schema";
import {
  BundleDiagnosticCard,
  BundleRenderer,
} from "../../client/src/modules/bundle/BundleRenderer";
import {
  bundleCustomLiquid,
  bundleStandaloneHtml,
} from "../../client/src/modules/bundle/exporter";
import {
  analyzePastedBundleHtml,
  detectBundle,
} from "../../client/src/modules/bundle/detect";
import {
  applyBundleModelToDraft,
  buildSourceInventory,
  compareDraftWithSource,
  formDraftSchema,
  type FormDraft,
} from "../../server/src/actions";

const stepprsHtml = readFileSync(
  new URL("../fixtures/stepprs-massage.html", import.meta.url),
  "utf8",
);

describe("scraper — the quantity-breaks construct (real Stepprs page)", () => {
  const data = extractBundleWidget(stepprsHtml);

  test("finds the widget and its header line, verbatim", () => {
    expect(data).not.toBeNull();
    expect(data?.header).toBe("OFFER ENDS SOON");
  });

  test("extracts all four tiers with their dynamic fields", () => {
    const tiers = data?.tiers ?? [];
    expect(tiers.map((t) => t.title)).toEqual([
      "1 Pair",
      "2 Pairs",
      "3 Pairs",
      "5 Pairs",
    ]);
    expect(tiers.map((t) => t.qty)).toEqual([1, 2, 3, 5]);
    expect(tiers.map((t) => t.discountBadge)).toEqual([
      "SAVE 50%",
      "SAVE 60%",
      "SAVE 70%",
      "SAVE 75%",
    ]);
    expect(tiers.map((t) => t.discountPct)).toEqual([50, 60, 70, 75]);
    // Caption lines are the rendered text, not the widget's
    // "[amount_saved]" template.
    expect(tiers[0]?.subtitle).toBe("Save $22 + FREE eBook");
    expect(tiers[1]?.subtitle).toBe("Save $52.80 + FREE eBook");
  });

  test("reads highlight badges and the pre-selected tier (checked radio)", () => {
    const tiers = data?.tiers ?? [];
    expect(tiers[1]?.highlightBadge).toContain("Most Popular");
    expect(tiers[3]?.highlightBadge).toContain("Best Value");
    expect(tiers.map((t) => t.selected)).toEqual([false, true, false, false]);
  });

  test("reads per-tier prices, compare-at and unit suffix", () => {
    const tiers = data?.tiers ?? [];
    expect(tiers[0]?.price).toBe("22");
    expect(tiers[0]?.compareAtPrice).toBe("44");
    expect(tiers[1]?.price).toBe("17.60");
    expect(tiers[1]?.unitSuffix).toBe("each");
    expect(tiers[1]?.compareAtPrice).toBe("44");
  });

  test("reads the widget's real CSS tokens, not hardcoded colours", () => {
    // --color-accent-1: 255, 91, 0 in the page's theme variables.
    expect(data?.tokens.accent).toBe("#FF5B00");
    // --border-radius: 1.0rem at the Shopify 10px rem base.
    expect(data?.tokens.radiusPx).toBe(10);
    expect(data?.tokens.badgeStyle).toBe("floating");
    expect(data?.tokens.selectedBg).toContain("255, 91, 0");
  });

  test("a normal stacked widget is Tier 1 (no fallback fragment)", () => {
    expect(data?.layout).toBe("stack");
    expect(data?.renderTier).toBe(1);
    expect(data?.fallbackHtml).toBe("");
  });
});

describe("scraper — edge cases", () => {
  test("a page with no bundle widget yields null (never invented tiers)", () => {
    expect(
      extractBundleWidget("<html><body><p>Just a product.</p></body></html>"),
    ).toBeNull();
    expect(extractBundleWidget("")).toBeNull();
  });

  test("an exotic horizontal layout falls back to Tier 2, sanitized + scoped", () => {
    const html = `<div class="quantity-breaks quantity-breaks--horizontal">
      <style>.qb-x { color: red; }</style>
      <label class="quantity-break" data-quantity="1" data-input="i1">
        <span class="quantity-break__label-text" data-text="1 Pair">1 Pair</span>
      </label>
      <label class="quantity-break" data-quantity="2" data-input="i2">
        <span class="quantity-break__label-text" data-text="2 Pairs">2 Pairs</span>
      </label>
      <script>alert("x")</script>
    </div>`;
    const data = extractBundleWidget(html);
    expect(data?.renderTier).toBe(2);
    expect(data?.fallbackHtml).toContain("csp-bundle-scope");
    expect(data?.fallbackHtml).not.toContain("<script");
    expect(data?.fallbackHtml).not.toContain("alert");
  });

  test("generic radio-card bundle groups are read too", () => {
    const html = `<div class="kaching-bundles">
      <div class="kb-tier"><input type="radio" name="kb" value="1">
        <strong>Buy 1</strong><span class="kb-price">$30</span></div>
      <div class="kb-tier"><input type="radio" name="kb" value="2" checked>
        <strong>Buy 2</strong><span class="badge">Most Popular</span>
        <span class="kb-price">$24</span><s>$30</s></div>
      <div class="kb-tier"><input type="radio" name="kb" value="3">
        <strong>Buy 3</strong><span class="kb-price">$20</span><s>$30</s></div>
    </div>`;
    const data = extractBundleWidget(html);
    expect(data?.renderTier).toBe(1);
    expect(data?.tiers.length).toBe(3);
    expect(data?.tiers[1]?.selected).toBe(true);
    expect(data?.tiers[1]?.highlightBadge).toContain("Most Popular");
  });

  test("sanitizeBundleFallback strips handlers, scripts and off-page links", () => {
    const out = sanitizeBundleFallback(
      `<div onclick="hack()"><a href="https://competitor.example/x">go</a><script>bad()</script><p id="dup">ok</p></div>`,
    );
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("<script");
    expect(out).not.toContain("competitor.example");
    expect(out).not.toContain('id="dup"');
    expect(out).toContain("ok");
  });

  test("sanitizeBundleFallback kills dangerous URL schemes and foreign elements", () => {
    const out = sanitizeBundleFallback(
      `<a href="javascript:alert(1)">x</a>` +
        `<img src="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">` +
        `<svg onload="alert(2)"><circle r="1"/></svg>` +
        `<math><mtext><script>alert(3)</script></mtext></math>` +
        `<a href="/products/ok">relative survives</a>`,
    );
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("data:text/html");
    expect(out).not.toContain("<svg");
    expect(out).not.toContain("<math");
    expect(out).not.toContain("onload");
    expect(out).toContain("/products/ok");
  });

  test("Tier 2 fragments pass through DOMPurify before render and export", () => {
    const renderer = readFileSync(
      new URL("../../client/src/modules/bundle/BundleRenderer.tsx", import.meta.url),
      "utf8",
    );
    const exporter = readFileSync(
      new URL("../../client/src/modules/bundle/exporter.ts", import.meta.url),
      "utf8",
    );
    const purify = readFileSync(
      new URL("../../client/src/modules/bundle/purify.ts", import.meta.url),
      "utf8",
    );
    expect(purify).toContain('from "dompurify"');
    expect(purify).toContain("DOMPurify.sanitize");
    expect(renderer).toContain("purifyBundleHtml(data.fallbackHtml)");
    expect(exporter).toContain("purifyBundleHtml(data.fallbackHtml)");
    // The raw fragment must never reach dangerouslySetInnerHTML.
    expect(renderer).not.toContain("__html: data.fallbackHtml");
  });
});

describe("schema — form normalization keeps the scraper's truth", () => {
  const scraped = extractBundleWidget(stepprsHtml);
  const form: BundleFormShape = {
    price: "22",
    compareAtPrice: "44",
    currency: "USD",
    accentHex: "#E4571D",
    bundleTiers: (scraped?.tiers ?? []).map((t) => ({
      qty: String(t.qty),
      label: t.title,
      discountPct: String(t.discountPct),
      subtitle: t.subtitle,
      discountBadge: t.discountBadge,
      highlightBadge: t.highlightBadge,
      price: t.price,
      compareAtPrice: t.compareAtPrice,
      unitSuffix: t.unitSuffix,
      giftBar: t.giftBar,
      nestedVariants: t.nestedVariants,
      selected: t.selected,
    })),
    bundleHeader: scraped?.header,
    bundleAccent: scraped?.tokens.accent,
    bundleSelectedBg: scraped?.tokens.selectedBg,
    bundleBadgeStyle: scraped?.tokens.badgeStyle,
    bundleRadius: scraped?.tokens.radiusPx,
    bundleLayout: scraped?.layout,
    bundleFallbackHtml: scraped?.fallbackHtml,
  };
  const data = bundleDataFromForm(form);

  test("round-trips header, tokens and tiers", () => {
    expect(data.header).toBe("OFFER ENDS SOON");
    expect(data.tokens.accent).toBe("#FF5B00");
    expect(data.tiers.length).toBe(4);
    expect(selectedTierIndex(data.tiers)).toBe(1);
    expect(data.tiers[1]?.selected).toBe(true);
  });

  test("captured highlight badges are never second-guessed", () => {
    expect(data.tiers[1]?.highlightBadge).toContain("Most Popular");
    expect(data.tiers[3]?.highlightBadge).toContain("Best Value");
    expect(data.tiers[0]?.highlightBadge).toBe("");
  });

  test("legacy tiers (qty/label/pct only) still derive badges + prices", () => {
    const legacy = bundleDataFromForm({
      price: "22",
      compareAtPrice: "44",
      currency: "USD",
      accentHex: "#E4571D",
      bundleTiers: [
        { qty: "1", label: "1 Pair", discountPct: "50" },
        { qty: "2", label: "2 Pairs", discountPct: "60" },
      ],
    });
    expect(legacy.tiers[1]?.highlightBadge).toBe("Most Popular");
    expect(legacy.tiers[1]?.price).toBe("17.60");
    expect(legacy.tiers[1]?.discountBadge).toBe("−60%");
    expect(legacy.tiers[1]?.unitSuffix).toBe("per pair");
  });

  test("the inspector schema names the spec's controls", () => {
    const widgetKeys = BUNDLE_WIDGET_FIELDS.map((f) => f.key);
    expect(widgetKeys).toContain("accent");
    expect(widgetKeys).toContain("header");
    const tierKeys = BUNDLE_TIER_FIELDS.map((f) => f.key);
    for (const key of [
      "title",
      "subtitle",
      "price",
      "compareAtPrice",
      "highlightBadge",
    ]) {
      expect(tierKeys).toContain(key);
    }
  });
});

describe("renderer — Tier 1 interactive component (SSR)", () => {
  const data = bundleDataFromForm({
    price: "22",
    compareAtPrice: "44",
    currency: "USD",
    accentHex: "#E4571D",
    bundleHeader: "OFFER ENDS SOON",
    bundleAccent: "#FF5B00",
    bundleTiers: [
      {
        qty: "1", label: "1 Pair", discountPct: "50",
        subtitle: "Save $22 + FREE eBook", discountBadge: "SAVE 50%",
        price: "22", compareAtPrice: "44",
      },
      {
        qty: "2", label: "2 Pairs", discountPct: "60",
        subtitle: "Save $52.80 + FREE eBook", discountBadge: "SAVE 60%",
        highlightBadge: "🔥 Most Popular",
        price: "17.60", compareAtPrice: "44", unitSuffix: "each",
        selected: true,
      },
    ],
  });
  const html = renderToStaticMarkup(createElement(BundleRenderer, { data }));

  test("renders the header with its flanking rules and every tier field", () => {
    expect(html).toContain("OFFER ENDS SOON");
    expect(html).toContain("Save $52.80 + FREE eBook");
    expect(html).toContain("SAVE 60%");
    expect(html).toContain("$17.60");
    expect(html).toContain("each");
  });

  test("the highlight badge floats and can never wrap (nowrap)", () => {
    expect(html).toContain("Most Popular");
    expect(html).toContain("white-space:nowrap");
    // Floating = absolutely positioned over the card's top edge.
    expect(html).toContain("-top-[11px]");
  });

  test("exactly the source's selected tier starts pressed", () => {
    const pressed = html.match(/aria-pressed="true"/g) ?? [];
    expect(pressed.length).toBe(1);
  });

  test("Tier 2 data renders the sanitized fragment, not cards", () => {
    const t2 = renderToStaticMarkup(
      createElement(BundleRenderer, {
        data: { ...data, renderTier: 2, fallbackHtml: "<p>exotic</p>" },
      }),
    );
    expect(t2).toContain("csp-bundle-scope");
    expect(t2).toContain("exotic");
    expect(t2).not.toContain("OFFER ENDS SOON");
  });
});

describe("exporter — one scoped custom-liquid block", () => {
  const data = bundleDataFromForm({
    price: "22",
    compareAtPrice: "44",
    currency: "USD",
    accentHex: "#E4571D",
    bundleHeader: "OFFER ENDS SOON",
    bundleAccent: "#FF5B00",
    bundleTiers: [
      { qty: "1", label: "1 Pair", discountPct: "50", price: "22", compareAtPrice: "44", discountBadge: "SAVE 50%" },
      { qty: "2", label: "2 Pairs", discountPct: "60", price: "17.60", compareAtPrice: "44", unitSuffix: "each", discountBadge: "SAVE 60%", highlightBadge: "🔥 Most Popular", selected: true },
    ],
  });

  test("default scope is the canonical #bundle-{{ block.id }}", () => {
    const out = bundleCustomLiquid(data);
    expect(out).toContain('id="bundle-{{ block.id }}"');
    expect(out).toContain("#bundle-{{ block.id }} .csp-bundle-tier");
  });

  test("every CSS rule is scoped under the bundle id (no leaks)", () => {
    const out = bundleCustomLiquid(data, { scopeId: "bundle-b5" });
    const style = /<style>([\s\S]*?)<\/style>/.exec(out)?.[1] ?? "";
    expect(style.length).toBeGreaterThan(0);
    for (const rule of style.split("\n")) {
      expect(rule.startsWith("#bundle-b5")).toBe(true);
    }
    expect(out).toContain('id="bundle-b5"');
  });

  test("ships the tier-switching script and the selected state", () => {
    const out = bundleCustomLiquid(data);
    expect(out).toContain("data-bundle-tier");
    expect(out).toContain("is-selected");
    expect(out).toContain("addEventListener");
    expect(out).toContain("Most Popular");
    expect(out).toContain("white-space:nowrap");
  });

  test("the standalone HTML export uses its own fixed scope", () => {
    const out = bundleStandaloneHtml(data);
    expect(out).toContain('id="bundle-clone"');
    expect(out).toContain("#bundle-clone .csp-bundle-tier");
  });
});

describe("detection pipeline — Stepprs locked regression", () => {
  const model = detectBundle({
    html: stepprsHtml,
    sourceUrl: "https://stepprs.com/products/massage",
    httpStatus: 200,
  });

  test("routes to Tier 1 / kaching-stack with confidence >= 90 and a passing gate", () => {
    expect(model).not.toBeNull();
    expect(model?.renderTier).toBe(1);
    expect(model?.preset).toBe("kaching-stack");
    expect(model?.detection_confidence).toBeGreaterThanOrEqual(90);
    expect(model?.gate_status).toBe("pass");
    expect(model?.detection_source).toBe("dom_scoring");
  });

  test("keeps the locked facts: header, accent, 4 tiers, stacked prices, top-right badge", () => {
    expect(model?.header).toBe("OFFER ENDS SOON");
    expect(model?.tokens.accent).toBe("#FF5B00");
    expect(model?.tokens.tokenSource).toBe("inline_css");
    expect(model?.tiers.length).toBe(4);
    expect(model?.tokens.priceLayout).toBe("stacked");
    expect(model?.tokens.badgePlacement).toBe("top_right_float");
  });

  test("no module source hardcodes the Stepprs accent", () => {
    for (const file of [
      "scraper.ts",
      "detect.ts",
      "schema.ts",
      "BundleRenderer.tsx",
      "exporter.ts",
      "purify.ts",
    ]) {
      const src = readFileSync(
        new URL(`../../client/src/modules/bundle/${file}`, import.meta.url),
        "utf8",
      );
      expect(src.toUpperCase()).not.toContain("#FF5B00");
    }
  });
});

describe("renderer + exporter — the four Stepprs fidelity points", () => {
  const data = bundleDataFromForm({
    price: "22",
    compareAtPrice: "44",
    currency: "USD",
    accentHex: "#E4571D",
    bundleHeader: "OFFER ENDS SOON",
    bundleAccent: "#FF5B00",
    bundleTiers: [
      {
        qty: "2", label: "2 Pairs", discountPct: "60",
        subtitle: "Save $52.80 + FREE eBook", discountBadge: "SAVE 60%",
        highlightBadge: "🔥 Most Popular",
        price: "17.60", compareAtPrice: "44", unitSuffix: "each",
        giftBar: "+ FREE GIFT: Massage Ball",
        selected: true,
      },
    ],
  });
  const html = renderToStaticMarkup(createElement(BundleRenderer, { data }));
  const liquid = bundleCustomLiquid(data);

  test("1) the highlight badge floats at the TOP-RIGHT over the top border", () => {
    expect(html).toContain("-top-[11px] right-4");
    expect(liquid).toContain(".csp-bundle-badge{position:absolute;top:-11px;right:16px");
  });

  test("2) the gift bar is a full-width strip flush with the card's bottom edge", () => {
    expect(html).toContain("+ FREE GIFT: Massage Ball");
    expect(html).toContain("block w-full px-3.5 py-1.5");
    expect(html).toContain("border-bottom-left-radius");
    expect(liquid).toContain(".csp-bundle-gift{display:block;width:100%");
    expect(liquid).toContain("border-radius:0 0");
  });

  test("3) prices render stacked: main price large, compare-at below", () => {
    expect(html).toContain("flex shrink-0 flex-col items-end");
    expect(html).toContain("text-[17px] font-bold");
    expect(liquid).toContain(".csp-bundle-price strong{display:block");
    expect(liquid).toContain(".csp-bundle-price s{display:block");
    const inline = bundleCustomLiquid(
      bundleDataFromForm({
        price: "22", compareAtPrice: "44", currency: "USD", accentHex: "#123456",
        bundlePriceLayout: "inline",
        bundleTiers: [
          { qty: "1", label: "1 Pair", discountPct: "50", price: "22", compareAtPrice: "44" },
        ],
      }),
    );
    expect(inline).toContain(".csp-bundle-price s{margin-left:6px");
  });

  test("4) the selection indicator is a small ROUND tick, not a square checkbox", () => {
    expect(html).toContain("rounded-full");
    // The white check path inside the round tick.
    expect(html).toContain("M2.4 6.4 4.9 8.9 9.6 3.4");
    expect(liquid).toContain(".csp-bundle-radio{flex-shrink:0;width:18px;height:18px;border-radius:50%");
    expect(liquid).toContain('content:"✓"');
  });

  test("an unconfirmed inferred price carries the 'Estimated — verify' marker everywhere", () => {
    const inferred = bundleDataFromForm({
      price: "22", compareAtPrice: "44", currency: "USD", accentHex: "#123456",
      bundleTiers: [
        {
          qty: "2", label: "2 Pairs", discountPct: "60",
          price: "17.60", compareAtPrice: "44",
          inferredPrice: true, priceConfirmed: false,
        },
      ],
    });
    const rendered = renderToStaticMarkup(
      createElement(BundleRenderer, { data: inferred }),
    );
    expect(rendered).toContain("Estimated — verify");
    expect(bundleCustomLiquid(inferred)).toContain("Estimated — verify");
    const confirmed = bundleDataFromForm({
      price: "22", compareAtPrice: "44", currency: "USD", accentHex: "#123456",
      bundleTiers: [
        {
          qty: "2", label: "2 Pairs", discountPct: "60",
          price: "17.60", compareAtPrice: "44",
          inferredPrice: true, priceConfirmed: true,
        },
      ],
    });
    expect(bundleCustomLiquid(confirmed)).not.toContain("Estimated — verify");
  });
});

describe("Tier 3 — diagnostic card", () => {
  test("a blocked fetch renders the diagnostic card with the Paste Rendered HTML recovery", () => {
    const model = detectBundle({
      html: "<html><body>nope</body></html>",
      httpStatus: 403,
    });
    expect(model).not.toBeNull();
    const html = renderToStaticMarkup(
      createElement(BundleDiagnosticCard, { model: model as never }),
    );
    expect(html).toContain("could not be cloned automatically");
    expect(html).toContain("Paste Rendered HTML");
    expect(html).toContain("fetch_blocked");
  });
});

describe("skill — Known Edge Cases carries the 10 pipeline entries", () => {
  test("each of the 10 locked entries appears exactly once", () => {
    const skill = readFileSync(
      new URL(
        "../../.agents/skills/bundle-cloning/SKILL.md",
        import.meta.url,
      ),
      "utf8",
    );
    const section = skill.split("## Known Edge Cases & Fixes")[1] ?? "";
    const titles = [
      "Blocked Host Fetches (403/Cloudflare/Bot Pages)",
      "JS-Only Mounts vs True No-Bundle Pages",
      "Nested Variant Selectors Breaking Sibling Similarity",
      "Inferred Price Guardrails",
      "External Stylesheet Caps & Uncertain Token Fallback",
      "Priced Variant Pickers & Related-Product Carousels (False Positives)",
      "Tier 2 Interactive Boundary",
      "Quantity-Break Tables, Dropdowns, Multi-Product Kits & Checkbox Totals",
      "Subscribe & Save Layering",
      "Sticky Bundle Bars & Media Caps",
    ];
    for (const title of titles) {
      expect(section.split(title).length - 1).toBe(1);
    }
  });
});

describe("analyzer wiring", () => {
  test("the live analyzeUrl path runs the detection pipeline", () => {
    const src = readFileSync(
      new URL("../../server/src/actions.ts", import.meta.url),
      "utf8",
    );
    expect(src).toContain("client/src/modules/bundle/detect");
    expect(src).toContain("detectBundle({");
    expect(src).toContain("applyBundleModelToDraft(draft, bundleModel)");
  });

  test("the editor inspector renders from the module's schema", () => {
    const src = readFileSync(
      new URL("../../client/src/editor.tsx", import.meta.url),
      "utf8",
    );
    expect(src).toContain("BUNDLE_TIER_FIELDS");
    expect(src).toContain("BUNDLE_WIDGET_FIELDS");
  });

  test("the editor carries the Paste Rendered HTML recovery", () => {
    const src = readFileSync(
      new URL("../../client/src/editor.tsx", import.meta.url),
      "utf8",
    );
    expect(src).toContain("analyzePastedBundleHtml");
    expect(src).toContain("Paste Rendered HTML");
    expect(src).toContain("bundleFormPatchFromModel(model)");
  });
});

// The wiring round (2026-11-27): the pipeline's results persist on
// the analysis draft and surface through the comparison gate, and
// the Tier 3 paste recovery upgrades a flagged draft. The draft
// base is the REAL saved Stepprs analysis (fixture draft 48),
// re-parsed through the live schema so pre-wiring fields default.
const stepprsUrl = "https://stepprs.com/products/massage";
function savedStepprsDraft(): FormDraft {
  const raw = readFileSync(
    new URL("../fixtures/stepprs-draft-48.json", import.meta.url),
    "utf8",
  );
  return formDraftSchema.parse(JSON.parse(raw));
}

describe("live wiring — pipeline results persist on the draft", () => {
  test("(a) a fresh Stepprs analysis reports dom_scoring, confidence >= 90, gate pass", () => {
    const draft = savedStepprsDraft();
    const model = detectBundle({
      html: stepprsHtml,
      sourceUrl: stepprsUrl,
      httpStatus: 200,
    });
    applyBundleModelToDraft(draft, model);
    expect(draft.bundleDetectionSource).toBe("dom_scoring");
    expect(draft.bundleDetectionConfidence).toBeGreaterThanOrEqual(90);
    expect(draft.bundleGateStatus).toBe("pass");
    expect(draft.bundleRenderTier).toBe(1);
    expect(draft.bundlePreset).toBe("kaching-stack");
    expect(draft.bundleHeader).toBe("OFFER ENDS SOON");
    expect(draft.bundleAccent).toBe("#FF5B00");
    expect(draft.bundlePriceLayout).toBe("stacked");
    expect(draft.bundleTiers.length).toBe(4);
    // The comparison gate stays at its locked baseline: the pass
    // verdict adds no bundle item, no NEW critical, and no score
    // drop versus the same draft judged before the wiring ran.
    const inv = buildSourceInventory(stepprsHtml, stepprsUrl, "");
    const gateBefore = compareDraftWithSource(savedStepprsDraft(), inv, []);
    const gate = compareDraftWithSource(draft, inv, []);
    expect(gate.items.filter((i) => i.code.startsWith("bundle"))).toEqual([]);
    expect(
      gate.items
        .filter((i) => i.level === "critical")
        .map((i) => i.code)
        .sort(),
    ).toEqual(
      gateBefore.items
        .filter((i) => i.level === "critical")
        .map((i) => i.code)
        .sort(),
    );
    expect(gate.score).toBeGreaterThanOrEqual(gateBefore.score);
  });

  test("(b) a blocked fetch surfaces flag_requires_review on the draft and at the gate", () => {
    const draft = savedStepprsDraft();
    const model = detectBundle({
      html: "<html><body>Attention Required</body></html>",
      sourceUrl: stepprsUrl,
      httpStatus: 403,
    });
    applyBundleModelToDraft(draft, model);
    expect(draft.bundleGateStatus).toBe("flag_requires_review");
    expect(draft.bundleRenderTier).toBe(3);
    expect(draft.bundleDiagReason).toBe("fetch_blocked");
    const gate = compareDraftWithSource(
      draft,
      buildSourceInventory("", stepprsUrl, ""),
      [],
    );
    const item = gate.items.find((i) => i.code === "bundle_requires_review");
    expect(item).toBeDefined();
    expect(item?.message).toContain("Paste Rendered HTML");
  });

  test("(c) Paste Rendered HTML upgrades a Tier 3 draft from pasted hydrated HTML", () => {
    // Start where (b) left the user: a Tier 3 flagged bundle.
    const draft = savedStepprsDraft();
    applyBundleModelToDraft(
      draft,
      detectBundle({
        html: "<html><body>Attention Required</body></html>",
        sourceUrl: stepprsUrl,
        httpStatus: 403,
      }),
    );
    expect(draft.bundleRenderTier).toBe(3);
    // The editor's submit path, verbatim: analyze the paste
    // locally, project the model to a form patch, merge it in.
    const model = analyzePastedBundleHtml(stepprsHtml, stepprsUrl);
    if (!model) throw new Error("pasted Stepprs HTML must detect a bundle");
    expect(model.detection_source).toBe("pasted_html");
    const patch = bundleFormPatchFromModel(model);
    const form = {
      productName: "Massage Insoles",
      bundleRenderTier: draft.bundleRenderTier as number,
      bundleGateStatus: draft.bundleGateStatus as string,
      bundleTiers: [] as unknown[],
      bundleHeader: "",
      bundleAccent: "",
      bundleDetectionSource: "",
    };
    const upgraded = { ...form, ...patch };
    expect(upgraded.productName).toBe("Massage Insoles");
    expect(upgraded.bundleDetectionSource).toBe("pasted_html");
    expect(upgraded.bundleRenderTier).toBe(1);
    expect(upgraded.bundleGateStatus).toBe("pass");
    expect(upgraded.bundleTiers.length).toBe(4);
    expect(upgraded.bundleHeader).toBe("OFFER ENDS SOON");
    expect(upgraded.bundleAccent).toBe("#FF5B00");
  });
});

describe("typography — widget-wide type styles (inspector group)", () => {
  const baseForm: BundleFormShape = {
    price: "22",
    compareAtPrice: "44",
    currency: "USD",
    accentHex: "#E4571D",
    bundleHeader: "OFFER ENDS SOON",
    bundleAccent: "#FF5B00",
    bundleTiers: [
      {
        qty: "2", label: "2 Pairs", discountPct: "60",
        subtitle: "Save $52.80 + FREE eBook", discountBadge: "SAVE 60%",
        highlightBadge: "🔥 Most Popular",
        price: "17.60", compareAtPrice: "44", unitSuffix: "each",
        selected: true,
      },
    ],
  };

  test("a form with no typography values gets the defaults (legacy drafts render unchanged)", () => {
    const data = bundleDataFromForm(baseForm);
    expect(data.typography).toEqual(DEFAULT_BUNDLE_TYPOGRAPHY);
    // The defaults ARE the renderer's long-standing styling:
    // title 15px semibold, subtitle 13px snug, price 17px bold,
    // badge 11px bold.
    expect(data.typography.title).toEqual({
      fontSizePx: 15, bold: true, italic: false, letterSpacingPx: 0, lineHeight: 1.5,
    });
    expect(data.typography.price.fontSizePx).toBe(17);
    expect(data.typography.subtitle.lineHeight).toBe(1.375);
    expect(data.typography.badge.fontSizePx).toBe(11);
  });

  test("normalization fills partial values per element and clamps out-of-range numbers", () => {
    const typo = normalizeBundleTypography({
      title: { letterSpacingPx: 3 },
      price: { fontSizePx: 999, italic: true },
    });
    expect(typo.title.letterSpacingPx).toBe(3);
    expect(typo.title.fontSizePx).toBe(15);
    expect(typo.price.fontSizePx).toBe(40);
    expect(typo.price.italic).toBe(true);
    expect(typo.subtitle).toEqual(DEFAULT_BUNDLE_TYPOGRAPHY.subtitle);
    expect(normalizeBundleTypography(undefined)).toEqual(
      DEFAULT_BUNDLE_TYPOGRAPHY,
    );
  });

  test("the renderer applies edited title spacing/height/weight and price italic as inline styles", () => {
    const data = bundleDataFromForm({
      ...baseForm,
      bundleTypography: {
        title: { letterSpacingPx: 3, lineHeight: 2, bold: false },
        price: { italic: true },
      },
    });
    const html = renderToStaticMarkup(createElement(BundleRenderer, { data }));
    // React serializes the title span's style attribute.
    expect(html).toContain("letter-spacing:3px");
    expect(html).toContain("line-height:2");
    expect(html).toContain("font-weight:400");
    expect(html).toContain("font-style:italic");
    // The parts stay addressable for the editor's UI checks.
    expect(html).toContain('data-bundle-part="title"');
    expect(html).toContain('data-bundle-part="price"');
    expect(html).toContain('data-bundle-part="badge"');
  });

  test("at defaults the renderer's computed declarations match the pre-typography styling", () => {
    const data = bundleDataFromForm(baseForm);
    const html = renderToStaticMarkup(createElement(BundleRenderer, { data }));
    // Title: 15px / 600; price: 17px / 700 — the same values the
    // Tailwind classes (font-semibold, text-[17px] font-bold)
    // produced before the Typography group existed.
    expect(html).toContain("font-size:15px");
    expect(html).toContain("font-weight:600");
    expect(html).toContain("font-size:17px");
    expect(html).toContain("font-weight:700");
  });

  test("the exported custom-liquid carries the typography values in its scoped CSS", () => {
    const data = bundleDataFromForm({
      ...baseForm,
      bundleTypography: {
        title: { letterSpacingPx: 3, lineHeight: 2, bold: false },
        price: { italic: true },
      },
    });
    const out = bundleCustomLiquid(data, { scopeId: "bundle-b5" });
    const titleRule = /#bundle-b5 \.csp-bundle-title\{([^}]*)\}/.exec(out)?.[1] ?? "";
    expect(titleRule).toContain("letter-spacing:3px");
    expect(titleRule).toContain("line-height:2");
    expect(titleRule).toContain("font-weight:400");
    // Đợt 2: the price typography rule sits on the price block
    // itself (the editor's price part), the <strong> inherits.
    const priceRule = /#bundle-b5 \.csp-bundle-price\{([^}]*)\}/.exec(out)?.[1] ?? "";
    expect(priceRule).toContain("font-style:italic");
    const badgeRule = /#bundle-b5 \.csp-bundle-badge\{([^}]*)\}/.exec(out)?.[1] ?? "";
    expect(badgeRule).toContain("font-size:11px");
    // The standalone HTML export rides the same fragment.
    expect(bundleStandaloneHtml(data)).toContain("letter-spacing:3px");
  });

  test("the draft schema round-trips typography (older drafts parse without it)", () => {
    const withTypo = {
      ...savedStepprsDraft(),
      bundleTypography: {
        title: { fontSizePx: 18, bold: false, letterSpacingPx: 2 },
        price: { italic: true },
      },
    };
    const parsed = formDraftSchema.parse(withTypo);
    expect(parsed.bundleTypography?.title?.fontSizePx).toBe(18);
    expect(parsed.bundleTypography?.title?.bold).toBe(false);
    expect(parsed.bundleTypography?.price?.italic).toBe(true);
    const legacy = formDraftSchema.parse(savedStepprsDraft());
    expect(legacy.bundleTypography).toBeUndefined();
  });
});
