// Universal Bundle Cloning — detection pipeline unit tests
// (client/src/modules/bundle/detect.ts). Covers the locked
// Muse×Gemini spec: Pass A structural scoring (Jaccard sibling
// similarity AFTER nested variant selectors are stripped, the two
// −70 disqualifiers), fetch-state handling, footprint detection,
// the inferred-price guardrails, the external-CSS caps and
// fallback order, multi-shape routing, the Tier 2 boundary, and
// the media caps. Run via `npm run verify` (bun test tests/).

import { describe, expect, test } from "bun:test";
import {
  analyzePastedBundleHtml,
  applyInferredPrices,
  classifyFetch,
  detectBundle,
  inferredPriceGateViolations,
  jaccardSimilarity,
  mineEmbeddedBundleJson,
  parseHtmlTree,
  planBundleMedia,
  resolveBundleTokens,
  routeBundleRenderTier,
  scoreBundleCandidates,
  tierShellSignature,
  type PassACandidate,
} from "../../client/src/modules/bundle/detect";
import type {
  BundleModel,
  BundleModelTier,
} from "../../client/src/modules/bundle/schema";

function firstByTag(html: string, tag: string) {
  const root = parseHtmlTree(html);
  const stack = [root];
  while (stack.length > 0) {
    const n = stack.pop();
    if (!n) break;
    if (n.tag === tag) return n;
    stack.push(...n.children);
  }
  return null;
}

function blankModelTier(partial: Partial<BundleModelTier>): BundleModelTier {
  return {
    id: "tier-1",
    qty: 1,
    title: "Tier",
    subtitle: "",
    discountPct: 0,
    discountBadge: "",
    highlightBadge: "",
    price: "",
    compareAtPrice: "",
    unitSuffix: "",
    giftBar: "",
    nestedVariants: [],
    selected: false,
    inferredPrice: false,
    priceConfirmed: false,
    is_default_selected: false,
    bundle_price: null,
    price_source: "missing",
    included_products: [],
    ...partial,
  };
}

describe("Pass A — Jaccard similarity strips nested variant selectors", () => {
  const tierA = `<div class="offer"><input type="radio"><strong>2 Pairs</strong><span>$35</span><select name="variant"><option>Red</option></select></div>`;
  const tierB = `<div class="offer"><input type="radio"><strong>3 Pairs</strong><span>$46</span><select name="variant"><option>Blue</option><option>Green</option><option>XL</option></select></div>`;

  test("shells that differ only inside <select> have identical signatures", () => {
    const a = firstByTag(tierA, "div");
    const b = firstByTag(tierB, "div");
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    const sim = jaccardSimilarity(
      tierShellSignature(a as never),
      tierShellSignature(b as never),
    );
    expect(sim).toBe(1);
  });

  test("a widget whose tiers carry different variant pickers still scores >= 70", () => {
    const html = `<main><form action="/cart/add" method="post">
      <div class="offers">${tierA}${tierB}
        <div class="offer"><input type="radio"><strong>5 Pairs</strong><span>$70</span><select name="variant"><option>Red</option></select></div>
      </div>
      <button name="add" type="submit">Add to Cart</button>
    </form></main>`;
    const cand = scoreBundleCandidates(html);
    expect(cand).not.toBeNull();
    expect(cand?.confidence).toBeGreaterThanOrEqual(70);
    expect(cand?.disqualifiers).toEqual([]);
  });
});

describe("Pass A — the −70 disqualifiers", () => {
  test("a priced size picker is rejected even though its prices differ", () => {
    const html = `<main><form action="/cart/add" method="post">
      <fieldset class="size-picker"><legend>Size</legend>
        <label class="opt"><input type="radio" name="size"> S — $40</label>
        <label class="opt"><input type="radio" name="size"> M — $45</label>
        <label class="opt"><input type="radio" name="size"> L — $50</label>
      </fieldset>
      <button name="add" type="submit">Add to Cart</button>
    </form></main>`;
    const cand = scoreBundleCandidates(html) as PassACandidate | null;
    expect(cand?.disqualifiers).toContain("variant_picker");
    expect(cand?.confidence ?? 99).toBeLessThan(45);
    expect(detectBundle({ html, httpStatus: 200 })).toBeNull();
  });

  test("a related-product carousel with Save badges is rejected", () => {
    const card = (name: string, price: string) =>
      `<div class="card"><a href="/products/${name}"><img alt="${name}"></a><strong>${name}</strong><span>$${price}</span><span class="badge">Save 20%</span></div>`;
    const html = `<main><section class="related-products"><h2>You may also like</h2>
      <div class="row">${card("alpha", "20")}${card("beta", "25")}${card("gamma", "30")}</div>
    </section></main>`;
    const cand = scoreBundleCandidates(html);
    expect(cand?.disqualifiers).toContain("related_carousel");
    expect(cand?.confidence ?? 99).toBeLessThan(45);
    expect(detectBundle({ html, httpStatus: 200 })).toBeNull();
  });

  test("FAQ accordions are rejected", () => {
    const html = `<main><div class="faq-accordion">
      <details><summary>Shipping?</summary><p>Ships in 2 days for $5.</p></details>
      <details><summary>Returns?</summary><p>30 days, save your receipt.</p></details>
      <details><summary>Sizing?</summary><p>True to size, $0 exchanges.</p></details>
    </div></main>`;
    const cand = scoreBundleCandidates(html);
    expect(cand?.disqualifiers).toContain("accordion");
    expect(detectBundle({ html, httpStatus: 200 })).toBeNull();
  });
});

describe("fetch state & footprint — never a silent no-bundle", () => {
  const plainPage = `<html><body><main><h1>Plain product</h1><p>$25</p></main></body></html>`;

  test("200 OK with no bundle and zero footprint returns null", () => {
    expect(detectBundle({ html: plainPage, httpStatus: 200 })).toBeNull();
  });

  test("403 is blocked + flag_requires_review + Tier 3, never null", () => {
    const model = detectBundle({ html: plainPage, httpStatus: 403 });
    expect(model).not.toBeNull();
    expect(model?.diagnostics.fetchStatus).toBe("blocked");
    expect(model?.diagnostics.blockSignature).toBe("http_403");
    expect(model?.gate_status).toBe("flag_requires_review");
    expect(model?.renderTier).toBe(3);
  });

  test("a Cloudflare challenge page classifies as blocked", () => {
    const cf = `<html><head><title>Just a moment...</title></head><body>Checking your browser (Cloudflare)</body></html>`;
    expect(classifyFetch(cf, 200).status).toBe("blocked");
    expect(classifyFetch(cf, 200).blockSignature).toBe("cloudflare_challenge");
    expect(detectBundle({ html: cf, httpStatus: 200 })?.gate_status).toBe(
      "flag_requires_review",
    );
  });

  test("an empty app mount is app_mount_only + Tier 3", () => {
    const html = `<main><form action="/cart/add" method="post">
      <div class="kaching-bundle-app"></div>
      <button name="add" type="submit">Add to Cart</button>
    </form></main>`;
    const model = detectBundle({ html, httpStatus: 200 });
    expect(model?.detection_source).toBe("app_mount_only");
    expect(model?.renderTier).toBe(3);
    expect(model?.gate_status).toBe("flag_requires_review");
  });

  test("a lone loader script is script_footprint_only + Tier 3", () => {
    const html = `<html><head><script src="https://cdn.example.com/kaching-app.js"></script></head>
      <body><main><h1>Product</h1></main></body></html>`;
    const model = detectBundle({ html, httpStatus: 200 });
    expect(model?.detection_source).toBe("script_footprint_only");
    expect(model?.renderTier).toBe(3);
    expect(model?.gate_status).toBe("flag_ambiguous");
  });
});

describe("Pass B — embedded JSON mining", () => {
  test("tiers embedded in an application/json script restore detection", () => {
    const html = `<html><body><main>
      <script type="application/json">{"bundle":{"tiers":[{"title":"1 Pair","quantity":1,"price":22},{"title":"2 Pairs","quantity":2,"price":17.6},{"title":"3 Pairs","quantity":3,"price":15.4}]}}</script>
      <p>A product page whose widget renders from JSON.</p>
    </main></body></html>`;
    const mined = mineEmbeddedBundleJson(html);
    expect(mined?.tiers.length).toBe(3);
    expect(mined?.tiers[1]?.price).toBe("17.6");
    const model = detectBundle({ html, httpStatus: 200 });
    expect(model?.detection_source).toBe("embedded_json");
    expect(model?.tiers.length).toBe(3);
  });

  test("selling_plan_groups mark the subscription layer", () => {
    const mined = mineEmbeddedBundleJson(
      `<script type="application/json">{"selling_plan_groups":[{"name":"Subscribe"}]}</script><script src="https://cdn.example.com/recharge.js"></script>`,
    );
    expect(mined?.subscriptionLayer).toBe(true);
  });
});

describe("inferred prices — guardrails", () => {
  test("only single-SKU quantity_break tiers may be inferred", () => {
    const tiers = [
      blankModelTier({ qty: 2, discountPct: 60, price: "" }),
    ];
    expect(applyInferredPrices(tiers, "quantity_break", "44")).toBe(true);
    expect(tiers[0]?.price).toBe("17.60");
    expect(tiers[0]?.inferredPrice).toBe(true);
    for (const shape of [
      "bogo_gift",
      "multi_product_kit",
      "subscription_bundle",
      "addon_upsell",
    ] as const) {
      const forbidden = [blankModelTier({ qty: 2, discountPct: 60, price: "" })];
      expect(applyInferredPrices(forbidden, shape, "44")).toBe(false);
      expect(forbidden[0]?.price).toBe("");
    }
  });

  test("inference needs an explicit base price, integer qty and discount %", () => {
    const noBase = [blankModelTier({ qty: 2, discountPct: 60, price: "" })];
    expect(applyInferredPrices(noBase, "quantity_break", "")).toBe(false);
    const noPct = [blankModelTier({ qty: 2, discountPct: 0, price: "" })];
    expect(applyInferredPrices(noPct, "quantity_break", "44")).toBe(false);
    const priced = [blankModelTier({ qty: 2, discountPct: 60, price: "20" })];
    expect(applyInferredPrices(priced, "quantity_break", "44")).toBe(false);
    expect(priced[0]?.inferredPrice).toBe(false);
  });

  test("an end-to-end inferred tier flags the gate and hard-fails verify until confirmed", () => {
    const html = `<div class="kaching-bundles">
      <div class="kb-tier"><input type="radio" name="kb" value="1"><strong>Buy 1</strong><span class="kb-price">$44</span></div>
      <div class="kb-tier"><input type="radio" name="kb" value="2" checked><strong>Buy 2</strong><span class="badge">SAVE 60%</span></div>
    </div>`;
    const model = detectBundle({ html, httpStatus: 200, basePrice: "44" });
    expect(model?.tiers[1]?.inferredPrice).toBe(true);
    expect(model?.tiers[1]?.price).toBe("17.60");
    expect(model?.gate_status).toBe("flag_uncertain");
    expect(inferredPriceGateViolations(model as BundleModel).length).toBe(1);
    const tier = (model as BundleModel).tiers[1];
    if (tier) tier.priceConfirmed = true;
    expect(inferredPriceGateViolations(model as BundleModel)).toEqual([]);
  });
});

describe("external CSS tokens — caps and fallback order", () => {
  const noVarHtml = `<html><body><main><p>Product</p></main></body></html>`;
  const sheet = (accent: string, extra: Partial<{ loadMs: number; url: string }> = {}) => ({
    url: extra.url ?? "https://cdn.shopify.com/s/files/theme.css",
    css: `:root { --color-base-accent-1: ${accent}; }`,
    loadMs: extra.loadMs ?? 100,
  });

  test("at most 3 stylesheets are read", () => {
    const res = resolveBundleTokens(noVarHtml, [
      sheet("10, 10, 10", { url: "https://cdn.shopify.com/a.css" }),
      sheet("20, 20, 20", { url: "https://cdn.shopify.com/b.css" }),
      sheet("30, 30, 30", { url: "https://cdn.shopify.com/c.css" }),
      sheet("255, 0, 0", { url: "https://cdn.shopify.com/d.css" }),
    ]);
    // The accent in file 4 is never reached; files 1-3 carry no
    // match for the FIRST one wins rule — file 1 wins.
    expect(res.accent).toBe("#0A0A0A");
    expect(res.tokenSource).toBe("stylesheet_css");
    const onlyFourth = resolveBundleTokens(noVarHtml, [
      { url: "https://cdn.shopify.com/a.css", css: "body{color:red}", loadMs: 10 },
      { url: "https://cdn.shopify.com/b.css", css: "body{color:blue}", loadMs: 10 },
      { url: "https://cdn.shopify.com/c.css", css: "body{color:green}", loadMs: 10 },
      sheet("255, 0, 0", { url: "https://cdn.shopify.com/d.css" }),
    ]);
    expect(onlyFourth.accent).toBe("#111827");
    expect(onlyFourth.warnings).toContain("css_file_skipped");
  });

  test("slow (>2500ms), oversized (>512KB) and cross-origin files are skipped", () => {
    const slow = resolveBundleTokens(noVarHtml, [
      sheet("255, 0, 0", { loadMs: 3000 }),
      sheet("0, 0, 255"),
    ]);
    expect(slow.accent).toBe("#0000FF");
    const big = resolveBundleTokens(noVarHtml, [
      { url: "https://cdn.shopify.com/big.css", css: "x".repeat(600 * 1024), loadMs: 10 },
      sheet("0, 255, 0"),
    ]);
    expect(big.accent).toBe("#00FF00");
    const cross = resolveBundleTokens(
      noVarHtml,
      [sheet("255, 0, 0", { url: "https://evil.example.com/x.css" }), sheet("0, 0, 255")],
      "https://shop.example.com",
    );
    expect(cross.accent).toBe("#0000FF");
  });

  test("fallbacks are uncertain: ATC colour, then neutral #111827 — never orange", () => {
    const atc = resolveBundleTokens(
      `<html><head><style>.product-form__submit { background: #3366ff; }</style></head><body></body></html>`,
      [],
    );
    expect(atc.accent).toBe("#3366FF");
    expect(atc.tokenSource).toBe("uncertain_tokens");
    const neutral = resolveBundleTokens(noVarHtml, []);
    expect(neutral.accent).toBe("#111827");
    expect(neutral.tokenSource).toBe("uncertain_tokens");
  });
});

describe("tier routing — the Tier 2 boundary", () => {
  const base = {
    archetype: "quantity_break" as const,
    preset: "kaching-stack" as const,
    statefulControls: [] as string[],
    allPricesScraped: true,
    tokensResolved: true,
    exoticLayout: false,
    kitMissingPrice: false,
    selectionIsSingleChoice: true,
  };

  test("a clean high-confidence preset match is Tier 1", () => {
    expect(routeBundleRenderTier({ ...base, confidence: 90 }).renderTier).toBe(1);
  });

  test("stateful controls route to Tier 3, never Tier 2", () => {
    for (const control of ["select", "checkbox_total", "subscription_toggle"]) {
      expect(
        routeBundleRenderTier({ ...base, confidence: 55, statefulControls: [control] })
          .renderTier,
      ).toBe(3);
    }
  });

  test("tables are never Tier 2 (Tier 1 preset or Tier 3)", () => {
    expect(
      routeBundleRenderTier({
        ...base, confidence: 55, archetype: "comparison_table", preset: "comparison_table",
      }).renderTier,
    ).toBe(3);
    expect(
      routeBundleRenderTier({
        ...base, confidence: 90, archetype: "comparison_table", preset: "comparison_table",
      }).renderTier,
    ).toBe(1);
  });

  test("checkbox lists and dropdowns never reach Tier 2", () => {
    expect(
      routeBundleRenderTier({
        ...base, confidence: 55, archetype: "checkbox_list", preset: "checkbox_list",
        selectionIsSingleChoice: false,
      }).renderTier,
    ).toBe(3);
    expect(
      routeBundleRenderTier({
        ...base, confidence: 55, archetype: "dropdown_select", preset: "dropdown_select",
      }).renderTier,
    ).toBe(3);
  });

  test("a kit missing its bundle_price is Tier 3", () => {
    expect(
      routeBundleRenderTier({
        ...base, confidence: 90, archetype: "multi_product_kit", preset: "",
        kitMissingPrice: true,
      }).renderTier,
    ).toBe(3);
  });

  test("a static mid-confidence stack with scraped prices is Tier 2", () => {
    expect(routeBundleRenderTier({ ...base, confidence: 55 }).renderTier).toBe(2);
    expect(routeBundleRenderTier({ ...base, confidence: 30 }).renderTier).toBe(3);
  });
});

describe("multi-shape detection end-to-end", () => {
  test("a dropdown <select> widget is dropdown_select and routes to Tier 3", () => {
    const html = `<main><form action="/cart/add" method="post">
      <div class="pack-picker"><label>Choose a pack</label>
        <select name="pack">
          <option value="1">1 Pair — $22 (Save 50%)</option>
          <option value="2">2 Pairs — $35.20 (Save 60%)</option>
          <option value="3">3 Pairs — $46.20 (Save 70%)</option>
        </select>
      </div>
      <button name="add" type="submit">Add to Cart</button>
    </form></main>`;
    const model = detectBundle({ html, httpStatus: 200 });
    expect(model?.archetype).toBe("dropdown_select");
    expect(model?.renderTier).toBe(3);
    expect(model?.diagnostics.statefulControls).toContain("select");
  });

  test("a checkbox list with a running total routes to Tier 3", () => {
    const html = `<main><div class="addons">
      <label class="addon"><input type="checkbox"> Gift wrap — $4.99</label>
      <label class="addon"><input type="checkbox"> Priority shipping — $7.99</label>
      <p class="total">Total: $12.98</p>
    </div></main>`;
    const model = detectBundle({ html, httpStatus: 200 });
    expect(model?.archetype).toBe("checkbox_list");
    expect(model?.renderTier).toBe(3);
    expect(model?.diagnostics.statefulControls).toContain("checkbox_total");
  });

  test("a multi-product kit keeps its authoritative total (no inference)", () => {
    const kit = (title: string, total: string, extra: string) =>
      `<div class="kit"><a href="/products/shampoo">Shampoo</a><a href="/products/conditioner">Conditioner</a>${extra}<strong>${title}</strong><span class="total">Total: $${total}</span></div>`;
    const html = `<main><div class="kits">
      ${kit("Starter Kit", "49", "")}
      ${kit("Deluxe Kit", "79", `<a href="/products/mask">Hair Mask</a>`)}
    </div></main>`;
    const model = detectBundle({ html, httpStatus: 200 });
    expect(model?.archetype).toBe("multi_product_kit");
    expect(model?.tiers[0]?.included_products.length).toBeGreaterThanOrEqual(2);
    expect(model?.tiers[0]?.bundle_price).toBe(49);
    expect(model?.tiers[0]?.price_source).toBe("scraped");
  });

  test("a kit with no total is Tier 3 (inference forbidden for kits)", () => {
    const kit = (title: string) =>
      `<div class="kit"><a href="/products/shampoo">Shampoo — $25</a><a href="/products/conditioner">Conditioner — $25</a><strong>${title}</strong></div>`;
    const html = `<main><div class="kits">${kit("Starter Kit")}${kit("Deluxe Kit")}</div></main>`;
    const model = detectBundle({ html, httpStatus: 200 });
    expect(model?.archetype).toBe("multi_product_kit");
    expect(model?.tiers[0]?.bundle_price).toBeNull();
    expect(model?.tiers[0]?.price_source).toBe("missing");
    expect(model?.renderTier).toBe(3);
    expect(model?.diagnostics.reason).toBe("kit_missing_bundle_price");
  });

  test("a one-time vs subscribe toggle is a subscription_bundle at Tier 3", () => {
    const html = `<main><div class="plans">
      <div class="plan"><input type="radio" name="p"><strong>One-time purchase</strong><span>$30</span></div>
      <div class="plan"><input type="radio" name="p" checked><strong>Subscribe &amp; Save 20%</strong><span>$24</span><em>Deliver every 30 days</em></div>
    </div></main>`;
    const model = detectBundle({ html, httpStatus: 200 });
    expect(model?.archetype).toBe("subscription_bundle");
    expect(model?.renderTier).toBe(3);
  });

  test("a subscribe banner over quantity tiers is a layer, not the archetype", () => {
    const html = `<main><div class="qb-wrap">
      <div class="tier"><input type="radio" name="q"><strong>2 Pairs</strong><span>$35</span><s>$88</s></div>
      <div class="tier"><input type="radio" name="q"><strong>3 Pairs</strong><span>$46</span><s>$132</s></div>
      <p>Or subscribe &amp; save an extra 10% — deliver every month</p>
    </div></main>`;
    const model = detectBundle({ html, httpStatus: 200 });
    expect(model?.archetype).toBe("quantity_break");
    expect(model?.subscription_layer).toBe(true);
  });

  test("pasted rendered HTML re-runs detection locally (pasted_html)", () => {
    const html = `<div class="kaching-bundles">
      <div class="kb-tier"><input type="radio" name="kb" value="1"><strong>Buy 1</strong><span class="kb-price">$30</span></div>
      <div class="kb-tier"><input type="radio" name="kb" value="2" checked><strong>Buy 2</strong><span class="badge">Most Popular</span><span class="kb-price">$24</span><s>$30</s></div>
      <div class="kb-tier"><input type="radio" name="kb" value="3"><strong>Buy 3</strong><span class="kb-price">$20</span><s>$30</s></div>
    </div>`;
    const model = analyzePastedBundleHtml(html);
    expect(model?.detection_source).toBe("pasted_html");
    expect(model?.tiers.length).toBe(3);
  });

  test("a sticky bundle bar is a secondary surface, never the primary", () => {
    const html = `<body>
      <div class="sticky-buy-bar" style="position:fixed;bottom:0">Bundle &amp; Save — 2 Pairs for $35 <button>Buy 2</button></div>
      <main><div class="kaching-bundles">
        <div class="kb-tier"><input type="radio" name="kb" value="1"><strong>Buy 1</strong><span class="kb-price">$30</span></div>
        <div class="kb-tier"><input type="radio" name="kb" value="2" checked><strong>Buy 2</strong><span class="kb-price">$24</span><s>$30</s></div>
      </div></main>
    </body>`;
    const model = detectBundle({ html, httpStatus: 200 });
    expect(model?.tiers.length).toBe(2);
    expect(model?.secondary_surfaces.map((s) => s.archetype)).toContain("sticky_bar");
  });
});

describe("media caps", () => {
  test("at most 12 images are mirrored; skips warn, never fail", () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ url: `img-${i}.jpg` }));
    const plan = planBundleMedia(many);
    expect(plan.kept.length).toBe(12);
    expect(plan.warnings).toContain("media_cap_exceeded");
    const mixed = planBundleMedia([
      { url: "ok.jpg" },
      { url: "huge.jpg", sizeBytes: 900 * 1024 },
      { url: "slow.jpg", loadMs: 4500 },
    ]);
    expect(mixed.kept).toEqual(["ok.jpg"]);
    expect(mixed.warnings).toEqual(["media_skipped", "media_skipped"]);
  });
});

describe("locale-aware money parsing (2026-11-28)", () => {
  test("dot-thousands suffix-symbol amounts parse as integers, not decimals", async () => {
    const { parseBundleMoney, parseAllBundleMoney } = await import(
      "../../client/src/modules/bundle/scraper"
    );
    expect(parseBundleMoney("526.000₫")?.value).toBe("526000");
    expect(parseBundleMoney("1.265.000₫")?.value).toBe("1265000");
    expect(parseBundleMoney("967.840₫")?.value).toBe("967840");
    expect(
      parseAllBundleMoney("526.000₫ 1.265.000₫").map((m) => m.value),
    ).toEqual(["526000", "1265000"]);
  });

  test("comma-thousands and comma-decimal formats stay correct", async () => {
    const { parseBundleMoney } = await import(
      "../../client/src/modules/bundle/scraper"
    );
    expect(parseBundleMoney("$1,265.00")?.value).toBe("1265.00");
    expect(parseBundleMoney("$17.60")?.value).toBe("17.60");
    expect(parseBundleMoney("1.265,00 €")?.value).toBe("1265.00");
    expect(parseBundleMoney("526000 VND")?.value).toBe("526000");
  });
});
