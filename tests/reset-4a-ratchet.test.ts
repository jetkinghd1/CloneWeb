// Handoff 4A (Carbon Ratchet) — engine mechanisms + counterfactuals.
//
// WS2 (CS-1..CS-4): path-bound repeater binding, @font-face
// rewrite, PUA fallback, lazy promotion + overflow guard,
// fail-closed token sweep on every rendered surface.
// WS3 (STEP-V2/V4/V6 mechanisms): the buy-box details wall,
// mountZone tagging + announcement-bar preservation, domIndex
// assembly order + visible-flow filter.
// WS4: deterrent strip. WS1: benchmark bundles + ingestion
// payload markers.
import { describe, expect, test } from "bun:test";
import {
  buildDeterministicDraft,
  buyBoxRangeOf,
  collectDetailsPairs,
  extractFaqPairs,
  mountZoneOfPlacement,
} from "../server/src/actions";
import {
  buildPreservedSection,
  sanitizeForPreservation,
} from "../server/src/preservation";
import { inventoryRegions, reconcileRegions } from "../server/src/coverage";
import { sanitizeSnippet } from "../server/src/coverage";
import {
  applyDraft,
  blankForm,
} from "../client/src/clone-shared";
import { buildPreviewHtml, preservedSectionHtml } from "../client/src/export";
import { buildShopifyProject } from "../client/src/shopify-export";
import {
  listBenchmarkBundles,
  loadBenchmarkBundle,
  parseBenchmarkBundle,
} from "../fixtures/benchmarks/bundle";

const ORIGIN = "https://shop.example";

describe("CS-1/CS-2 — repeater items bind by structural path, never positionally", () => {
  const section = `<section class="cards">
    <div class="card"><h3>Alpha</h3><p class="auth">Written by Ann Lee</p></div>
    <div class="card"><span class="badge">SALE ENDS SOON</span><h3>Beta</h3><p class="auth">Written by Bob Ray</p></div>
    <div class="card"><h3>Gamma</h3></div>
  </section>`;
  const built = buildPreservedSection({
    sectionId: "sec-cards",
    rawHtml: section,
    sourceOrigin: ORIGIN,
    cssTexts: [".card h3 { font-size: 20px; }"],
  });

  test("every item carries every template key (empty when absent) — no token can leak", () => {
    expect(built).not.toBeNull();
    const group = built!.blocks[0];
    expect(group).toBeDefined();
    const keys = group.settings.map((s) => s.id);
    for (const item of group.items) {
      expect(Object.keys(item.values).sort()).toEqual([...keys].sort());
    }
  });

  test("each card binds its OWN title/author — the badge does not shift the binding", () => {
    const group = built!.blocks[0];
    const titles = group.items.map((it) =>
      Object.entries(it.values).find(([, v]) => ["Alpha", "Beta", "Gamma"].includes(v))?.[1],
    );
    expect(titles).toEqual(["Alpha", "Beta", "Gamma"]);
    const joined = group.items.map((it) => Object.values(it.values).join(" ")).join(" | ");
    expect(joined).toContain("Written by Ann Lee");
    expect(joined).toContain("Written by Bob Ray");
    // The badge belongs to Beta's card only.
    const badgeCarrier = group.items.filter((it) => Object.values(it.values).includes("SALE ENDS SOON"));
    expect(badgeCarrier.length).toBe(1);
    expect(Object.values(badgeCarrier[0].values).join(" ")).toContain("Beta");
  });

  test("counterfactual: mutating one card's title changes only that card's values", () => {
    const mutated = buildPreservedSection({
      sectionId: "sec-cards",
      rawHtml: section.replace("Beta", "Zeta"),
      sourceOrigin: ORIGIN,
      cssTexts: [".card h3 { font-size: 20px; }"],
    })!;
    const joined = mutated.blocks[0].items.map((it) => Object.values(it.values).join(" "));
    expect(joined.some((t) => t.includes("Zeta"))).toBe(true);
    expect(joined.some((t) => t.includes("Beta"))).toBe(false);
    expect(joined.some((t) => t.includes("Alpha"))).toBe(true);
  });

  test("rendered surfaces contain zero raw tokens (fail-closed sweep)", async () => {
    const form = blankForm();
    form.preservedSections = [
      {
        id: "sec-cards",
        sourceOrigin: ORIGIN,
        html: built!.html,
        css: built!.css,
        settings: built!.settings,
        blocks: built!.blocks,
      },
    ] as never;
    const html = preservedSectionHtml(form.preservedSections[0] as never);
    expect(html).not.toContain("[[csp-");
    // A legacy stored section whose block values are missing a
    // key still renders clean — the sweep strips the token.
    const legacy = {
      id: "sec-legacy",
      sourceOrigin: ORIGIN,
      html: `<div>[[csp-block:item_1]]</div>`,
      css: "",
      settings: [],
      blocks: [
        {
          type: "item",
          settings: [{ id: "item_1", type: "text", label: "Item 1" }],
          items: [{ values: {} }],
        },
      ],
    };
    const legacyHtml = preservedSectionHtml(legacy as never);
    expect(legacyHtml).not.toContain("[[csp-");
  });
});

describe("CS-3 — @font-face urls resolve against the stylesheet's own URL", () => {
  const sheet = {
    url: "https://cdn.example/assets/theme.css",
    css: `@font-face { font-family: "ShopIcons"; src: url("fonts/icons.woff2") format("woff2"); }
.shop-star { font-family: "ShopIcons"; color: #f5a623; }`,
  };
  const distill = (cssTexts: (string | { url: string; css: string })[], rawHtml: string) =>
    buildPreservedSection({
      sectionId: "sec-x",
      rawHtml,
      sourceOrigin: ORIGIN,
      cssTexts,
    })!.css;
  const root = `<section class="s"><span class="shop-star">Rated five stars</span></section>`;

  test("a referenced face survives distillation with its url rewritten", () => {
    const out = distill([sheet], root);
    expect(out).toContain("@font-face");
    expect(out).toContain("https://cdn.example/assets/fonts/icons.woff2");
  });

  test("counterfactual: the resolved url follows the SHEET url, not the page", () => {
    const out = distill(
      [{ url: "https://other.example/deep/dir/main.css", css: sheet.css }],
      root,
    );
    expect(out).toContain("https://other.example/deep/dir/fonts/icons.woff2");
    expect(out).not.toContain("cdn.example");
  });

  test("PUA glyphs in the section keep the face even without a font-family rule", () => {
    const out = distill(
      [{ url: sheet.url, css: `@font-face { font-family: "Ico"; src: url("i.woff2"); } .x { color: red; }` }],
      `<section class="s"><span class="x"></span></section>`,
    );
    expect(out).toContain("@font-face");
    expect(out).toContain("https://cdn.example/assets/i.woff2");
  });

  test("an unreferenced face on a PUA-free section is still dropped", () => {
    const out = distill(
      [{ url: sheet.url, css: `@font-face { font-family: "Ico"; src: url("i.woff2"); } .x { color: red; }` }],
      `<section class="s"><span class="x">plain text here</span></section>`,
    );
    expect(out).not.toContain("@font-face");
  });
});

describe("CS-4 — lazy media promotion + overflow guard", () => {
  test("data-src / protocol-relative urls are promoted before mirroring", () => {
    const out = sanitizeForPreservation(
      `<section><img data-src="//cdn.example/a.jpg" alt="a"><img src="data:image/gif;base64,R0" data-src="https://cdn.example/b.jpg" alt="b"></section>`,
      ORIGIN,
      "sec-m",
    ).html;
    expect(out).toContain(`src="https://cdn.example/a.jpg"`);
    expect(out).toContain(`src="https://cdn.example/b.jpg"`);
  });

  test("the preserved render carries the scoped overflow guard; cover media is exempt", () => {
    const form = blankForm();
    const section = {
      id: "sec-g",
      sourceOrigin: ORIGIN,
      html: `<div><img src="https://cdn.example/wide.jpg" alt=""><img data-csp-cover="1" src="https://cdn.example/bg.jpg" alt=""></div>`,
      css: "",
      settings: [],
      blocks: [],
    };
    form.preservedSections = [section] as never;
    const html = preservedSectionHtml(section as never);
    expect(html).toContain("max-width:100%");
    expect(html).toContain(":not([data-csp-cover])");
  });
});

describe("WS4 — deterrent mechanisms never survive distillation", () => {
  test("handlers + user-select:none are stripped; honest styles survive", () => {
    const out = sanitizeForPreservation(
      `<section oncontextmenu="return false"><p style="user-select: none; color: red" oncopy="return false">Text here</p></section>`,
      ORIGIN,
      "sec-d",
    ).html;
    expect(out).not.toContain("oncontextmenu");
    expect(out).not.toContain("oncopy");
    expect(out.toLowerCase()).not.toContain("user-select");
    expect(out).toContain("color: red");
    const snip = sanitizeSnippet(
      `<div style="-webkit-user-select: none; margin: 0" onselectstart="x()">hi</div>`,
      ORIGIN,
    );
    expect(snip.toLowerCase()).not.toContain("user-select");
    expect(snip).not.toContain("onselectstart");
    expect(snip).toContain("margin: 0");
  });
});

describe("STEP-V2 — the buy-box details wall", () => {
  const page = (withForm: boolean) => `<!doctype html><html><body>
    <main>
      <section id="shopify-section-template--1__main">
        ${withForm ? `<form method="post" action="/cart/add"><button>Add</button></form>` : ""}
        <details><summary>Size Guide Question</summary><p>The size guide answer body text.</p></details>
        <details><summary>Shipping Speed Question</summary><p>The shipping answer body text here.</p></details>
      </section>
      <section id="shopify-section-template--1__faq">
        <h2>Frequently Asked Questions</h2>
        <details><summary>Care Instructions?</summary><p>Wash cold and air dry flat always.</p></details>
        <details><summary>Warranty Length?</summary><p>Covered for twelve full months.</p></details>
      </section>
    </main></body></html>`;

  test("buy-box pairs land in disclosures; the FAQ section keeps its own identity", () => {
    const { draft } = buildDeterministicDraft(page(true), "https://shop.example/products/x", {});
    const disclosureQ = (draft.buyBoxDisclosures ?? []).map((d) => d.q).join(" ");
    expect(disclosureQ).toContain("Size Guide");
    expect(disclosureQ).toContain("Shipping Speed");
    const faqQ = (draft.faqs ?? []).map((f) => f.q).join(" ");
    expect(faqQ).toContain("Care Instructions");
    expect(faqQ).toContain("Warranty Length");
    expect(faqQ).not.toContain("Size Guide");
  });

  test("counterfactual: without a buy box there is no wall — every pair is an FAQ candidate", () => {
    const { draft } = buildDeterministicDraft(page(false), "https://shop.example/products/x", {});
    expect(draft.buyBoxDisclosures ?? []).toEqual([]);
    const faqQ = (draft.faqs ?? []).map((f) => f.q).join(" ");
    expect(faqQ).toContain("Size Guide");
    expect(faqQ).toContain("Care Instructions");
  });

  test("extractFaqPairs honours excludeRanges directly", () => {
    const html = page(true);
    const range = buyBoxRangeOf(html)!;
    expect(range).not.toBeNull();
    const all = collectDetailsPairs(html);
    expect(all.length).toBe(4);
    const outside = extractFaqPairs(html, { excludeRanges: [range] });
    expect(outside.map((p) => p.q).join(" ")).toContain("Care Instructions");
    expect(outside.map((p) => p.q).join(" ")).not.toContain("Size Guide");
  });
});

describe("STEP-V4 — mountZone tagging", () => {
  test("placement values map to mount zones", () => {
    expect(mountZoneOfPlacement("announcement_bar")).toBe("announcement_bar");
    expect(mountZoneOfPlacement("buy_box")).toBe("buy_box");
    expect(mountZoneOfPlacement("cart_drawer")).toBe("cart_drawer");
    expect(mountZoneOfPlacement("section_banner")).toBe("body_section");
    expect(mountZoneOfPlacement("")).toBe("body_section");
  });

  test("the Stepprs fixture's marquee measures into the announcement zone", () => {
    return (async () => {
      const html = await Bun.file("tests/fixtures/stepprs-massage.html").text();
      const { draft } = buildDeterministicDraft(html, "https://stepprs.com/products/massage", {});
      expect(draft.marqueeMountZone).toBe("announcement_bar");
    })();
  });
});

describe("STEP-V6 — visible-flow inventory + domIndex assembly order", () => {
  test("hidden template regions are flow-hidden and reconcile to stubs", () => {
    const html = `<main>
      <section id="shopify-section-a"><h2>Visible One</h2><p>body text here</p></section>
      <section id="shopify-section-upsell" hidden><h2>Hidden Upsell</h2><p>secret</p></section>
      <section id="shopify-section-b"><h2>Visible Two</h2><p>more body text</p></section>
    </main>`;
    const inv = inventoryRegions(html, ORIGIN);
    const main = inv.regions.filter((r) => r.placement === "main_section");
    expect(main.length).toBe(3);
    expect(main.map((r) => r.domIndex)).toEqual([0, 1, 2]);
    const hidden = main.find((r) => r.selector.includes("upsell"))!;
    expect(hidden.flowHidden).toBe(true);
    const rec = reconcileRegions(inv, []);
    const hiddenAssignment = rec.assignments.find((a) => a.regionId === hidden.id)!;
    expect(hiddenAssignment.tier).toBe(3);
  });

  test("the buy-box pair keys as ONE unit — no pair-adjacency inversion (FeetyFirst)", async () => {
    const html = await Bun.file("tests/fixtures/feetyfirst-cloud-insoles.html").text();
    const { draft } = buildDeterministicDraft(html, "https://feetyfirst.com/products/cloud-insoles", {});
    const order = draft.detectedSections;
    // Coverage claims the buy box under product_details alone;
    // gallery must inherit the pair key or the adjacency rule in
    // normalizeDetectedSections drags product_details to
    // gallery's unsorted slot and the body jumps the buy box.
    expect(order.indexOf("gallery")).toBe(0);
    expect(order.indexOf("product_details")).toBe(1);
    expect(order.indexOf("intro")).toBeLessThan(order.indexOf("difference"));
  });

  test("the Stepprs fixture assembles modules in DOM order (intro before difference before ebook)", async () => {
    const html = await Bun.file("tests/fixtures/stepprs-massage.html").text();
    const { draft } = buildDeterministicDraft(html, "https://stepprs.com/products/massage", {});
    const order = draft.detectedSections;
    expect(order.indexOf("intro")).toBeLessThan(order.indexOf("difference"));
    expect(order.indexOf("difference")).toBeLessThan(order.indexOf("use_cases"));
    expect(order.indexOf("use_cases")).toBeLessThan(order.indexOf("ebook"));
    // The buy-box pair stays adjacent through the sort.
    expect(order.indexOf("product_details")).toBe(order.indexOf("gallery") + 1);
  });
});

describe("WS1 — benchmark bundles are sufficient Companion payloads", () => {
  test("all five benchmark bundles load and validate", async () => {
    const names = await listBenchmarkBundles();
    expect(names).toEqual(["bloom", "cloudsole", "feetyfirst", "mudwtr", "stepprs"]);
    for (const name of names) {
      const b = await loadBenchmarkBundle(name);
      expect(b.renderedHtml.length).toBeGreaterThan(100_000);
      expect(b.url).toContain("http");
    }
    expect(() => parseBenchmarkBundle(`{"formatVersion": 2}`)).toThrow();
  });

  test("a bundle alone builds a real draft (browser_snapshot path, no network)", async () => {
    const b = await loadBenchmarkBundle("stepprs");
    const { draft } = buildDeterministicDraft(b.renderedHtml, b.url, {
      productJsonRaw: b.sameOriginProductJs ?? undefined,
      inputSource: "browser_snapshot",
      roleBoxes: (b.behaviorManifest?.roleBoxes as never) ?? undefined,
    });
    expect(draft.detectedSections.length).toBeGreaterThanOrEqual(10);
    expect(draft.productName.length).toBeGreaterThan(0);
  });

  test("Companion (1.14.0 lineage, now 1.15.0) carries the ingestion payload on both manifest shapes", async () => {
    const src = await Bun.file("tools/chrome-companion/capture.js").text();
    expect(src).toContain("function captureIngestion()");
    expect(src).toContain("sameOriginProductJs: ing.sameOriginProductJs");
    expect(src).toContain("renderedHtml: null");
    expect(src).toContain('var COMPANION_VERSION = "1.15.0"');
  });
});

describe("CS-1 — full-page fail-closed token check over the benchmark fixtures", () => {
  test("CloudSole standalone + zip contain zero raw tokens", async () => {
    const html = await Bun.file("tests/fixtures/cloudsole-insoles.html").text();
    const { draft } = buildDeterministicDraft(html, "https://shopcloudsole.com/products/cloudsole-insoles", {});
    const form = applyDraft(blankForm(), draft as never, "https://shopcloudsole.com/products/cloudsole-insoles");
    const standalone = buildPreviewHtml(form, (await import("../client/src/clone-shared")).modulesFromDetected(draft.detectedSections), {} as never);
    expect(standalone).not.toContain("[[csp-");
    const project = buildShopifyProject(form, (await import("../client/src/clone-shared")).modulesFromDetected(draft.detectedSections));
    for (const f of project.files) {
      expect(f.content).not.toContain("[[csp-");
    }
  });
});
