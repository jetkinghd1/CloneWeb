// Wave 0 coverage/hydration core tests (2026-11-27).
// Spec: clone-studio-pro-component-library-architecture-2026-11-27.md
// + FeetyFirst addendum (Mandatory Structural Anchors, Stage 0.5
// HydrationDetector, Reconciler, UnknownComponentCandidate).

import { describe, expect, test } from "bun:test";
import {
  detectHydration,
  inventoryRegions,
  reconcileRegions,
  unknownCandidates,
} from "../server/src/coverage";

const FEETY_URL = "https://feetyfirst.com/products/cloud-insoles";

// FeetyFirst-like skeleton: stock Dawn shape whose ProductInfo holds
// only a "View full details" link (17 chars) — the whole buy box is
// JS-injected — while the product facts are rich (24 variants).
const FEETY_HTML = `<!doctype html><html><head>
<script src="https://cdn.shopify.com/s/files/1/0000/theme.js"></script>
<script>Shopify.asyncLoad = function(){ Shopify.routes = []; };</script>
<script src="https://cdn.example-apps.com/bundle-widget/loader.js"></script>
</head><body>
<header class="header"><nav><a href="/">Home</a> <a href="/collections">Shop all products</a></nav></header>
<main id="MainContent">
  <section class="product-section">
    <div class="product">
      <product-info id="ProductInfo-template--1" class="product__info-container">
        <a href="/products/cloud-insoles">View full details</a>
      </product-info>
    </div>
  </section>
</main>
<footer class="footer"><p>Copyright FeetyFirst — all rights reserved, worldwide shipping</p></footer>
<div class="cookie-banner" style="position:fixed">We use cookies to improve your shopping experience. <button>Accept</button></div>
</body></html>`;

const FEETY_FACTS = {
  title: "Cloud Insoles — All-Day Comfort",
  price: 499000,
  variantsCount: 24,
  imagesCount: 10,
};

// Stepprs-like rich buy box: title, price, variant picker and the
// cart form are all in the server HTML.
const RICH_HTML = `<!doctype html><html><body>
<header class="header"><a href="/">Brand home page navigation</a></header>
<main>
  <section class="main-product">
    <div id="ProductInfo-main" class="product__info-container">
      <h1>Massage Insoles for Everyday Comfort</h1>
      <div class="price">$29.00 <span>Sale</span></div>
      <form method="post" action="/cart/add">
        <select name="id"><option>Orange / US 8</option><option>Black / US 9</option></select>
        <button type="submit" name="add">Add to cart</button>
      </form>
    </div>
  </section>
  <section class="features">
    <h2>Why your feet will thank you every single day</h2>
    <p>Deep heel cup, arch support and all-day cushioning for long shifts on hard floors.</p>
    <img src="https://cdn.example.com/feature.jpg" width="600" height="400" alt="Feature">
  </section>
</main>
<footer><p>Footer links and store policies for customers</p></footer>
</body></html>`;

describe("inventoryRegions — mandatory anchors", () => {
  test("FeetyFirst skeleton: buy-box anchor registered despite < 20 chars", () => {
    const inv = inventoryRegions(FEETY_HTML, FEETY_URL);
    const buyBox = inv.regions.find((r) => r.placement === "buy_box");
    expect(buyBox).toBeDefined();
    expect(buyBox?.kind).toBe("anchor");
    expect(buyBox?.selector).toContain("ProductInfo");
    expect(buyBox?.textPreview).toContain("View full details");
    // The direct <main> <section> child is an anchor too.
    const sections = inv.regions.filter((r) => r.placement === "main_section");
    expect(sections.length).toBeGreaterThanOrEqual(1);
    expect(sections.some((r) => r.kind === "anchor")).toBe(true);
  });

  test("inventory registers main sections and ignores a cookie banner", () => {
    const inv = inventoryRegions(RICH_HTML, "https://example.com/products/x");
    const sections = inv.regions.filter((r) => r.placement === "main_section");
    expect(sections.length).toBe(2);
    expect(sections.some((r) => r.textPreview.includes("Why your feet"))).toBe(true);
    const feature = sections.find((r) => r.textPreview.includes("Why your feet"));
    expect(feature?.mediaCount).toBe(1);

    const feety = inventoryRegions(FEETY_HTML, FEETY_URL);
    expect(feety.ignoredCount).toBeGreaterThanOrEqual(1);
    expect(
      feety.regions.some((r) => /cookie/i.test(r.selector)),
    ).toBe(false);
    expect(
      feety.regions.some((r) => r.textPreview.includes("We use cookies")),
    ).toBe(false);
  });
});

describe("detectHydration — Stage 0.5", () => {
  test("FeetyFirst skeleton + rich facts (24 variants) → hydration required", () => {
    const diag = detectHydration(FEETY_HTML, FEETY_FACTS);
    expect(diag.buyBoxHydrationRequired).toBe(true);
    expect(diag.missingElements).toContain("h1_title");
    expect(diag.missingElements).toContain("price");
    expect(diag.missingElements).toContain("variant_picker");
    expect(diag.missingElements.length).toBeGreaterThanOrEqual(2);
    expect(diag.bodySkeleton).toBe(true);
    expect(
      diag.suspectedScriptUrls.some((u) => u.includes("loader.js")),
    ).toBe(true);
  });

  test("rich buy-box HTML → hydration NOT required", () => {
    const diag = detectHydration(RICH_HTML, {
      title: "Massage Insoles for Everyday Comfort",
      price: 29,
      variantsCount: 66,
      imagesCount: 12,
    });
    expect(diag.buyBoxHydrationRequired).toBe(false);
    expect(diag.missingElements).toEqual([]);
  });

  test("poor facts → no hydration verdict even on a skeleton page", () => {
    const diag = detectHydration(FEETY_HTML, null);
    expect(diag.buyBoxHydrationRequired).toBe(false);
  });
});

describe("reconcileRegions + unknownCandidates", () => {
  const PAGE_HTML = `<!doctype html><html><body>
<main>
  <section class="story">
    <h2>Our workshop story, told in full detail here</h2>
    <p>We started in a small workshop and still check every single pair by hand before shipping.</p>
    <button type="button">Read more</button>
  </section>
  <my-bundle-widget data-app="bundle"></my-bundle-widget>
</main>
</body></html>`;
  const PAGE_URL = "https://example.com/products/x";

  test("unclaimed static section → tier2, empty custom-element mount → tier3, unaccounted = 0", () => {
    const inv = inventoryRegions(PAGE_HTML, PAGE_URL);
    const result = reconcileRegions(inv, []);
    expect(result.unaccounted).toEqual([]);
    const tier2 = result.assignments.filter((a) => a.tier === 2);
    const tier3 = result.assignments.filter((a) => a.tier === 3);
    expect(tier2.length).toBeGreaterThanOrEqual(1);
    expect(tier2[0]?.by).toBe("generic_static_block");
    expect(tier2[0]?.htmlSnippet).toContain("workshop");
    expect(tier3.length).toBeGreaterThanOrEqual(1);
    expect(tier3[0]?.by).toBe("diagnostic_stub");
    expect(result.coverageScore.total).toBe(inv.regions.length);
    expect(
      result.coverageScore.tier1 +
        result.coverageScore.tier2 +
        result.coverageScore.tier3 +
        result.coverageScore.hydration,
    ).toBe(result.coverageScore.total);
  });

  test("double-claim records a conflict and keeps the highest-priority claim", () => {
    const inv = inventoryRegions(PAGE_HTML, PAGE_URL);
    const target = inv.regions[0];
    expect(target).toBeDefined();
    const result = reconcileRegions(inv, [
      { regionId: target?.id ?? "", by: "generic_static_block", tier: 2 },
      { regionId: target?.id ?? "", by: "bundle", tier: 1 },
    ]);
    expect(result.conflicts.length).toBe(1);
    expect(result.conflicts[0]?.keptBy).toBe("bundle");
    expect(result.conflicts[0]?.rejectedBy).toBe("generic_static_block");
    const kept = result.assignments.find((a) => a.regionId === target?.id);
    expect(kept?.tier).toBe(1);
    expect(result.unaccounted).toEqual([]);
  });

  test("unknownCandidates emits fingerprint + snippet for the tier2 region", () => {
    const inv = inventoryRegions(PAGE_HTML, PAGE_URL);
    const result = reconcileRegions(inv, []);
    const candidates = unknownCandidates(inv, result.assignments, PAGE_URL, PAGE_HTML);
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    const tier2Assignment = result.assignments.find((a) => a.tier === 2);
    const region = inv.regions.find((r) => r.id === tier2Assignment?.regionId);
    const candidate = candidates.find(
      (c) => c.text_preview === region?.textPreview.slice(0, 140),
    );
    expect(candidate).toBeDefined();
    expect(candidate?.fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(candidate?.tag_signature).toContain("section");
    expect(candidate?.html_fixture_snippet).toContain("workshop");
    expect(candidate?.html_fixture_snippet.length).toBeLessThanOrEqual(32_768);
    expect(candidate?.source_url).toBe(PAGE_URL);
    expect(candidate?.text_preview.length).toBeLessThanOrEqual(140);
    expect(() => new Date(candidate?.seen_at ?? "").toISOString()).not.toThrow();
  });
});
