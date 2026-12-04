// Build 53 (Carbon ruling C): section-scoped rem -> px
// resolution. The package-level document-context restore
// is REVERTED: no html font-size, no :root dump anywhere
// in the preview shell (the invariant: Stage 3 certifies
// exactly what the Liquid export ships). The source root
// size is derived as a pure evaluator, stored as
// documentContext.rootFontSizePx, and rem tokens inside
// each preserved section's distilled CSS resolve to px at
// distillation time — one artifact for preview + Liquid.
import { describe, expect, test } from "bun:test";
import {
  deriveSourceRootFontSizePx,
  resolveRemToPx,
  resolveInlineStyleRem,
} from "../server/src/preservation";
import { buildPreviewHtml } from "../client/src/export";
import { blankForm, applyDraft } from "../client/src/clone-shared";

const DAWN_BUNDLE = [
  ":root{--font-body-scale:1.0;--font-heading-scale:1.0;--page-width:120rem}",
  "html{font-size:calc(var(--font-body-scale) * 62.5%)}",
  ".multicolumn-card{max-width:72rem}",
].join("\n");

describe("Build 53 · deriveSourceRootFontSizePx (Carbon fail-closed semantics)", () => {
  test("the Dawn shape derives 10px from the bundle", () => {
    expect(deriveSourceRootFontSizePx([DAWN_BUNDLE])).toBe(10);
  });
  test("counterfactual: a 1.2 body scale derives 12px (measured, not a constant)", () => {
    const css = DAWN_BUNDLE.replace("--font-body-scale:1.0", "--font-body-scale:1.2");
    expect(deriveSourceRootFontSizePx([css])).toBe(12);
  });
  test("no root font-size rule anywhere = the deterministic initial 16px (NOT fail-closed)", () => {
    expect(deriveSourceRootFontSizePx([".a{font-size:2rem;color:red}"])).toBe(16);
    expect(deriveSourceRootFontSizePx([])).toBe(16);
  });
  test("fail-closed ONLY when a rule exists but cannot be resolved", () => {
    expect(
      deriveSourceRootFontSizePx(["html{font-size:calc(var(--missing-scale) * 62.5%)}"]),
    ).toBeNull();
    expect(deriveSourceRootFontSizePx(["html{font-size:400%}"])).toBeNull();
  });
  test("the scale var living in an inline <style> of renderedHtml is read (Dawn's real layout)", () => {
    const bundle = "html{font-size:calc(var(--font-body-scale) * 62.5%)}";
    const html =
      "<html><head><style>:root{--font-body-scale:1.0}</style></head><body></body></html>";
    expect(deriveSourceRootFontSizePx([bundle], html)).toBe(10);
  });
  test("an html[style] font-size is read", () => {
    const html = '<html lang="en" style="font-size: 62.5%"><body></body></html>';
    expect(deriveSourceRootFontSizePx([], html)).toBe(10);
  });
});

describe("Build 53 · resolveRemToPx (section-scoped, @media-exempt)", () => {
  test("declarations resolve against the source root", () => {
    const r = resolveRemToPx(".multicolumn-card{max-width:72rem;padding:1.5rem}", 10);
    expect(r.css).toContain("max-width:720px");
    expect(r.css).toContain("padding:15px");
    expect(r.hits).toBe(2);
  });
  test("@container conditions resolve (var() could not ride here — concrete px can)", () => {
    const r = resolveRemToPx("@container (min-width: 40rem){.a{width:10rem}}", 10);
    expect(r.css).toContain("@container (min-width: 400px)");
    expect(r.css).toContain("width:100px");
  });
  test("@media PRELUDES stay untouched (spec: rem there is the initial 16px); @media bodies still resolve", () => {
    const r = resolveRemToPx(
      "@media screen and (min-width: 75rem){.a{width:10rem}}",
      10,
    );
    expect(r.css).toContain("(min-width: 75rem)");
    expect(r.css).toContain("width:100px");
    expect(r.hits).toBe(1);
  });
  test("a 16px root resolves to numerically identical values (the control cohort: Δ=0)", () => {
    const r = resolveRemToPx(".a{width:72rem;font-size:1.6rem}", 16);
    expect(r.css).toContain("width:1152px");
    expect(r.css).toContain("font-size:25.6px");
  });
  test("inline style attributes resolve too", () => {
    const r = resolveInlineStyleRem('<div style="width: 72rem; margin-top: .5rem"></div>', 10);
    expect(r.html).toContain("width: 720px");
    expect(r.html).toContain("margin-top: 5px");
    expect(r.hits).toBe(2);
  });
});

describe("Build 53 · production path (Stepprs Vault capture, unmocked)", () => {
  test("the fresh draft carries documentContext 10px; the expert section's CSS is resolved + stamped; the preview shell carries NO capture-derived CSS", async () => {
    const { Database } = await import("bun:sqlite");
    const { vaultArgsFromManifest } = await import("../client/src/vault-contract");
    const { parseVaultPayload, draftFromVaultPayload } = await import(
      "../server/src/actions"
    );
    const db = new Database("app.db", { readonly: true });
    const row = db
      .query("SELECT manifest_json FROM source_manifests WHERE url LIKE '%stepprs%'")
      .get() as { manifest_json: string };
    const man = JSON.parse(row.manifest_json);
    const conv = vaultArgsFromManifest(man);
    if ("violation" in conv) throw new Error("vault conversion refused");
    const payload = parseVaultPayload(JSON.stringify(conv.args));
    if (!payload) throw new Error("payload parse failed");
    const { draft } = draftFromVaultPayload(
      payload,
      "https://stepprs.com/products/massage",
    );
    expect(draft.documentContext?.rootFontSizePx).toBe(10);
    // Region ids are positional and shift between builds;
    // locate the traced section by its source signature
    // (the Dawn testimonials/multicolumn section of the
    // Build 53 causal trace).
    const expert = (draft.preservedSections ?? []).find((p) =>
      p.html.includes("testimonials_FxEfpK"),
    );
    expect(expert).toBeDefined();
    expect(expert!.sourceRemPx).toBe(10);
    expect(expert!.remHits ?? 0).toBeGreaterThan(0);
    expect(expert!.css).toContain("720px");
    expect(expert!.css).not.toContain("72rem");
    const form = applyDraft(blankForm(), draft, "https://stepprs.com/products/massage");
    const html = buildPreviewHtml(form, [], { showImageFrames: true } as never);
    // The Carbon invariant: the preview shell/head contains
    // ZERO capture-derived document CSS.
    expect(html).not.toContain("data-csp-doc-root");
    expect(html).not.toContain("html{font-size");
    expect(html).toContain('data-source-rem="10px"');
  }, 60_000);
});


describe("Build 53 · zone_placement — an unmeasured source distribution is UNVERIFIED, never FAIL", () => {
  const SEM = {
    regions: [
      { key: "faq", heading: "Frequently Asked Questions", media: 0, mediaKeys: [], firstMediaKey: "", cards: 0, firstRow: 0, cardTexts: [] },
    ],
  };
  function zoneEvidence(srcAcc: unknown[]): string {
    const telemetry = {
      url: "http://127.0.0.1:4173/verify/?run=x",
      capturedAt: new Date().toISOString(),
      images: { total: 2, broken: [] },
      videos: [],
      countdown: { present: false, slotOnly: false, textAt0: "", textAt1200: "", ticking: false },
      gallery: { present: true, slideCount: 2, activeBefore: 0, activeAfter: 1, mediaBefore: "a.jpg", mediaAfter: "b.jpg", clickChangesMedia: true },
      accordion: { present: true, itemCount: 6, openBefore: false, openAfter: true, clickChangesState: true, regions: [{ region: "faq", kind: "faq", count: 6 }] },
      bundleTotal: { present: false, visible: false, text: "", totalPrice: "", tierPrice: "", matchesTier: false },
      interactionSweep: { total: 3, dead: 0, controls: [] },
      consoleErrors: [],
      failedRequests: [],
      priceSamples: ["$29.95"],
      marqueePresent: false,
      semantics: SEM,
      overflowX: { px: 0, widest: "" },
      rawTokenLeaks: 0,
      tofuGlyphs: 0,
    } as unknown;
    const manifest = {
      url: "https://example.com/products/x",
      capturedAt: new Date().toISOString(),
      source: "chrome-companion",
      schemaVersion: "2.0",
      companionVersion: "2.0.7",
      probeContractVersion: "2.1",
      videos: [],
      countdown: { present: false, textAt0: null, textAt1200: null, format: null },
      gallery: { present: true, slideCount: 2, clickChangesMedia: true },
      accordions: { itemCount: 17, initiallyOpenCount: 0, regions: srcAcc },
      videosScoped: { total: 0, regions: [] },
      priceSamples: ["$29.95"],
      currencySymbol: "$",
      priceFormat: { symbol: "$", decimals: 2, thousandsSep: ",", decimalSep: ".", symbolFirst: true, spaceAfterSymbol: false },
      marqueePresent: false,
      bundleBehavior: { measured: true, showsTotal: false },
      semantics: SEM,
    } as unknown;
    const { computeVerificationReport } = require("../client/src/verification") as typeof import("../client/src/verification");
    const r = computeVerificationReport({
      runId: "verify-b53",
      analysisId: 1,
      sourceUrl: "https://example.com/products/x",
      bridgeOnline: true,
      telemetry: telemetry as never,
      manifest: manifest as never,
      expected: {
        currency: "USD",
        priceFormat: { symbol: "$", decimals: 2, thousandsSep: ",", decimalSep: ".", symbolFirst: true, spaceAfterSymbol: false } as never,
        hasCountdown: false,
        countdownSlotOnly: false,
        hydrationRequired: false,
        bundleShowTotal: false,
      },
    });
    return r.parityChecks.find((c) => c.id === "parity_visual_semantics")?.evidence ?? "";
  }
  test("the FeetyFirst shape: source recorded zero accordion regions → UNVERIFIED (report 169's 0≠6 was an artifact)", () => {
    const ev = zoneEvidence([]);
    expect(ev).toContain("zone_placement_match=UNVERIFIED");
    expect(ev).not.toContain("faq|faq nguồn 0 ≠ clone 6");
  });
  test("counterfactual: a MEASURED source distribution that mismatches still FAILs", () => {
    const ev = zoneEvidence([
      { region: "template--9__collapsible_content_x", kind: "faq", count: 3 },
    ]);
    expect(ev).toContain("zone_placement_match=FAIL");
  });
});

describe("Build 53 · Carbon (iii) — accordion regions derived from renderedHtml (the single producer)", () => {
  test("a synthetic page: FAQ section classifies by heading, buy-box details stay disclosures", async () => {
    const { deriveAccordionRegionsFromHtml } = await import("../client/src/parity-probes");
    const html = [
      '<section id="shopify-section-template--1__main"><h1>Product</h1><details><summary>Find Your Fit</summary><p>x</p></details></section>',
      '<section id="shopify-section-template--1__collapsible_content_x"><h2>Frequently Asked Questions</h2>',
      "<details><summary>Q1?</summary><p>a</p></details><details><summary>Q2?</summary><p>a</p></details>",
      "</section>",
      '<section id="shopify-section-sections--1__header"><details><summary>Search</summary></details></section>',
    ].join("");
    const regions = deriveAccordionRegionsFromHtml(html);
    expect(regions).toContainEqual({
      region: "shopify-section-template--1__main",
      kind: "disclosure",
      count: 1,
      headingFaq: false,
    });
    expect(regions).toContainEqual({
      region: "shopify-section-template--1__collapsible_content_x",
      kind: "faq",
      count: 2,
      headingFaq: true,
    });
    // header chrome is skipped
    expect(regions.some((r) => r.region.includes("header"))).toBe(false);
  });
  test("the real FeetyFirst capture: enrichment derives the regions the stored observation never recorded", async () => {
    const { Database } = await import("bun:sqlite");
    const { deriveManifestFields } = await import("../client/src/verification");
    const db = new Database("app.db", { readonly: true });
    const man = JSON.parse(
      (db.query("SELECT manifest_json FROM source_manifests WHERE url LIKE '%feetyfirst%'").get() as { manifest_json: string }).manifest_json,
    );
    expect(man.accordions.regions).toEqual([]);
    const out = deriveManifestFields(man);
    const faq = (out?.accordions?.regions ?? []).find((r) => r.kind === "faq");
    expect(faq?.count).toBe(6);
    expect(faq?.headingFaq).toBe(true);
    const dis = (out?.accordions?.regions ?? []).find((r) => r.kind === "disclosure");
    expect(dis?.count).toBe(1);
  }, 60_000);
});

describe("Build 53 · Carbon (D) — report persistence contract", () => {
  const box = (key: string, ar: number, frameW: number) => ({
    key,
    headingHash: `h-${key}`,
    viewportWidth: 1440,
    moduleAR: ar,
    media: { frameAR: 1, frameX: 0.28, frameY: 0.1, frameW, fillW: 1, fillH: 1 },
    heading: { x: 0.25, y: 0.06, w: 0.5 },
    items: { count: 3, axis: "x" as const, w: 0.3, h: 0.8 },
  });
  test("every source section persists a verdict; accounting reconciles; a sliced copy is refused", async () => {
    const { computeVerificationReport } = await import("../client/src/verification");
    const { validateReportAccounting } = await import("../client/src/rolebox");
    const src = [box("sec-a", 0.69, 0.43), box("sec-b", 0.5, 0.4)];
    const clone = [box("sec-a", 0.69, 0.43), box("sec-b", 0.95, 0.4)]; // sec-b moduleAR drifts 90% → FAIL
    const telemetry = {
      url: "http://127.0.0.1:4173/verify/?run=x",
      capturedAt: new Date().toISOString(),
      images: { total: 0, broken: [] },
      videos: [],
      countdown: { present: false, slotOnly: false, textAt0: "", textAt1200: "", ticking: false },
      gallery: { present: false, slideCount: 0, activeBefore: 0, activeAfter: 0, mediaBefore: "", mediaAfter: "", clickChangesMedia: false },
      accordion: { present: false, itemCount: 0, openBefore: false, openAfter: false, clickChangesState: false, regions: [] },
      bundleTotal: { present: false, visible: false, text: "", totalPrice: "", tierPrice: "", matchesTier: false },
      interactionSweep: { total: 0, dead: 0, controls: [] },
      consoleErrors: [],
      failedRequests: [],
      priceSamples: [],
      marqueePresent: false,
      overflowX: { px: 0, widest: "" },
      rawTokenLeaks: 0,
      tofuGlyphs: 0,
      roleBoxes: clone,
    } as never;
    const manifest = {
      url: "https://example.com/products/x",
      capturedAt: new Date().toISOString(),
      source: "chrome-companion",
      schemaVersion: "2.0",
      companionVersion: "2.0.7",
      probeContractVersion: "2.1",
      videos: [],
      countdown: { present: false, textAt0: null, textAt1200: null, format: null },
      gallery: { present: false, slideCount: 0, clickChangesMedia: false },
      accordions: { itemCount: 0, initiallyOpenCount: 0, regions: [] },
      videosScoped: { total: 0, regions: [] },
      priceSamples: [],
      marqueePresent: false,
      bundleBehavior: { measured: true, showsTotal: false },
      roleBoxes: src,
    } as never;
    const r = computeVerificationReport({
      runId: "verify-b53-contract",
      analysisId: 1,
      sourceUrl: "https://example.com/products/x",
      bridgeOnline: true,
      telemetry,
      manifest,
      expected: {
        currency: "USD",
        hasCountdown: false,
        countdownSlotOnly: false,
        hydrationRequired: false,
        bundleShowTotal: false,
      } as never,
    });
    expect(r.moduleVerdicts?.length).toBe(2);
    expect(r.moduleVerdicts?.find((v) => v.key === "sec-a")?.verdict).toBe("PASS");
    const b = r.moduleVerdicts?.find((v) => v.key === "sec-b");
    expect(b?.verdict).toBe("FAIL");
    expect(b?.failedPredicates).toContain("moduleBox");
    expect(r.accounting).toEqual({
      totalSourceSections: 2,
      eligible: 2,
      exempt: 0,
      passed: 1,
      failed: 1,
      unverified: 0,
    });
    expect(validateReportAccounting(r)).toBeNull();
    // A sliced payload (the Failure Class 3 shape) is refused.
    const sliced = { ...r, moduleVerdicts: r.moduleVerdicts!.slice(0, 1) };
    expect(validateReportAccounting(sliced)).toContain("moduleVerdicts 1 != totalSourceSections 2");
    // A tally-tampered payload is refused.
    const tampered = { ...r, accounting: { ...r.accounting!, passed: 2, failed: 0 } };
    expect(validateReportAccounting(tampered)).not.toBeNull();
    // Pre-contract reports (no verdicts) pass through.
    expect(validateReportAccounting({})).toBeNull();
  });
});

describe("Build 53 · Carbon (ii) — referenced :root vars", () => {
  test("evaluator: :root + html blocks collected, later wins, inline <style> read", async () => {
    const { deriveSourceRootVars } = await import("../server/src/preservation");
    const vars = deriveSourceRootVars(
      [
        ":root{--a: 1; --b: 2rem} html{--c: red} .x{--d: nope} :root{--a: 9}",
        { css: ":root{--e: var(--a)}" },
      ],
      "<style>:root{--f: 3px}</style>",
    );
    expect(vars["--a"]).toBe("9");
    expect(vars["--b"]).toBe("2rem");
    expect(vars["--c"]).toBe("red");
    expect(vars["--d"]).toBeUndefined();
    expect(vars["--e"]).toBe("var(--a)");
    expect(vars["--f"]).toBe("3px");
  });
  test("scoped emission: referenced∩defined only, chains closed, rem in values resolved", async () => {
    const { scopedReferencedRootVars } = await import("../server/src/preservation");
    const rootVars = {
      "--used": "10px",
      "--chain-a": "var(--chain-b)",
      "--chain-b": "7px",
      "--page-width": "120rem",
      "--unreferenced": "1px",
    };
    const out = scopedReferencedRootVars(
      ".x{width:var(--used);max-width:var(--page-width);color:var(--chain-a);border-color:var(--missing)}",
      "",
      rootVars,
      10,
    );
    expect(out["--used"]).toBe("10px");
    expect(out["--page-width"]).toBe("1200px");
    expect(out["--chain-a"]).toBe("var(--chain-b)");
    expect(out["--chain-b"]).toBe("7px");
    expect(out["--unreferenced"]).toBeUndefined();
    expect(out["--missing"]).toBeUndefined();
  });
  test("production path: the expert section emits its scoped vars incl. --font-heading-scale", async () => {
    const { Database } = await import("bun:sqlite");
    const { vaultArgsFromManifest } = await import("../client/src/vault-contract");
    const { parseVaultPayload, draftFromVaultPayload } = await import("../server/src/actions");
    const db = new Database("app.db", { readonly: true });
    const row = db.query("SELECT manifest_json FROM source_manifests WHERE url LIKE '%stepprs%'").get() as { manifest_json: string };
    const man = JSON.parse(row.manifest_json);
    const conv = vaultArgsFromManifest(man);
    if ("violation" in conv) throw new Error("conversion refused");
    const payload = parseVaultPayload(JSON.stringify(conv.args));
    if (!payload) throw new Error("payload parse failed");
    const { draft } = draftFromVaultPayload(payload, man.url);
    expect(Object.keys(draft.documentContext?.rootVars ?? {}).length).toBeGreaterThan(50);
    const expert = (draft.preservedSections ?? []).find((p) => p.html.includes("testimonials_FxEfpK"));
    expect(expert?.rootVarHits ?? 0).toBeGreaterThan(0);
    expect(expert?.css).toContain("--font-heading-scale:");
    expect(expert?.css.startsWith(`#csp-sec-${expert?.id}{`)).toBe(true);
    // The invariant: no section CSS carries a bare :root rule.
    for (const p of draft.preservedSections ?? [])
      expect(p.css).not.toMatch(/(^|\n)\s*:root\s*\{/);
  }, 60_000);
});
