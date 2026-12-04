import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";

// Build 50 AMENDMENT — Stage 3 findings for Steppillow draft
// 156 (report 145 + Main eye pass, run verify-mx7rnbt8-a4hk,
// 2026-12-03 23:33) and CloudSole draft 154 (report 147),
// appended to the Build 50 manifest before scope closed.

describe("Build 50 amendment · S1 — Judge.me grid widget is an app slot; its data payload is pruned", () => {
  test("the grid-widget root marker classifies as Judge.me; the data-jdgm-json element is pruned", async () => {
    const { buildPreservedSection, appWidgetOf } = await import("../server/src/preservation");
    expect(appWidgetOf('<div class="jdgm-widget jdgm-reviews-grid-widget"></div>')).toBe("Judge.me");
    const payload = JSON.stringify({ number_of_reviews: 135, blob: "x".repeat(600) });
    const raw = `<div class="jdgm-widget jdgm-reviews-grid-widget"><div class="jdgm-reviews-grid-widget-data-json" hidden data-jdgm-json="${payload.replace(/"/g, "&quot;")}"></div><p>Reviews header text here</p></div>`;
    const data = buildPreservedSection({ sectionId: "sec-j", rawHtml: raw, sourceOrigin: "https://x.com", cssTexts: [] });
    expect(data.appWidget).toBe("Judge.me");
    expect(data.html.includes("data-jdgm-json")).toBe(false);
  });
});

describe("Build 50 amendment · S2 — stats labels with <strong> lead-ins bind on every item", () => {
  test("the real Steppillow rebuild: region-47 items carry all four distinct labels", async () => {
    if (!existsSync("app.db")) return;
    const { Database } = await import("bun:sqlite");
    const db = new Database("app.db", { readonly: true });
    const row = db.query("SELECT manifest_json FROM source_manifests WHERE url=?").get("https://steppillow.com/products/steppillow-insoles") as { manifest_json: string } | null;
    if (!row) return;
    const { vaultArgsFromManifest } = await import("../client/src/vault-contract");
    const conv = vaultArgsFromManifest(JSON.parse(row.manifest_json), "https://steppillow.com/products/steppillow-insoles") as { args?: unknown };
    const { parseVaultPayload, draftFromVaultPayload } = await import("../server/src/actions");
    const payload = parseVaultPayload(JSON.stringify(conv.args));
    const { draft } = draftFromVaultPayload(payload!, "https://steppillow.com/products/steppillow-insoles");
    const d = draft as unknown as {
      preservedSections?: { regionId: string; blocks?: { items: { values: Record<string, string> }[] }[] }[];
      detectedSections: string[];
      countdownHeading: string;
      bundleTiers: { label: string; nestedVariants: string[] }[];
    };
    // Build 51 Step 1 (assertion correction, evidence retained):
    // this test originally pinned region-47 — the stats
    // section's number under the amendment-era capture. The
    // local DB's Steppillow manifest is an older capture
    // (Companion 2.0.1, 2026-12-03T04:10Z) whose coverage
    // enumeration numbers the SAME section region-46. The
    // failure reproduces identically on pristine Build 50
    // code (worktree b904f42) with this manifest: the first
    // divergence is the input capture, not any code stage,
    // and the S2 behavior itself is intact (all four labels
    // bind, in order). Region numbers are capture-volatile;
    // the section is therefore located by its content
    // identity. The expected content below is UNCHANGED.
    const statsSection = (d.preservedSections ?? []).find((p) =>
      (p.blocks?.[0]?.items ?? []).some((i) =>
        Object.values(i.values).join(" ").includes("Reduce Injury Risk"),
      ),
    );
    const labels = (statsSection?.blocks?.[0]?.items ?? []).map((i) => Object.values(i.values).join(" "));
    expect(labels.length).toBe(4);
    expect(labels[0]).toContain("Reduce Injury Risk");
    expect(labels[1]).toContain("Improved Comfort");
    expect(labels[3]).toContain("Noticed that this product");
    // S6: the phantom intro is gone from the same rebuild.
    expect(d.detectedSections).not.toContain("intro");
    // S10: the countdown heading carries no timer text.
    expect(/\d{1,2}\s*:\s*\d{2}/.test(d.countdownHeading)).toBe(false);
    // S4: tier pill sets collapsed to one period each.
    for (const t of d.bundleTiers) expect(t.nestedVariants.length).toBeLessThanOrEqual(10);
  }, 60_000);
});

describe("Build 50 amendment · S3 — variant thumbnails do not partition the gallery", () => {
  test("5/1/1/1 color sets stay one shared gallery; 4/4 sets partition", async () => {
    const { galleryColorSets } = await import("../client/src/export");
    const imgs = Array.from({ length: 8 }, (_, i) => ({ url: `https://cdn.example.com/p${i}.png` }));
    const thin = {
      colorGallery: [
        { color: "Orange", images: imgs.slice(0, 5).map((x) => x.url) },
        { color: "Green", images: [imgs[5]!.url] },
        { color: "Grey", images: [imgs[6]!.url] },
        { color: "Black", images: [imgs[7]!.url] },
      ],
    } as never;
    expect(galleryColorSets(thin, imgs)).toBeNull();
    const rich = {
      colorGallery: [
        { color: "Orange", images: imgs.slice(0, 4).map((x) => x.url) },
        { color: "Black", images: imgs.slice(4).map((x) => x.url) },
      ],
    } as never;
    expect(galleryColorSets(rich, imgs)).not.toBeNull();
    // Counterfactual (Reset 2B shape): two colors with one
    // image each DO partition — each color owns its gallery.
    const pair = {
      colorGallery: [
        { color: "Orange", images: [imgs[0]!.url] },
        { color: "Grey", images: [imgs[1]!.url] },
      ],
    } as never;
    expect(galleryColorSets(pair, imgs.slice(0, 2))).not.toBeNull();
  });
});

describe("Build 50 amendment · S4 — repeated variant periods collapse", () => {
  test("collapseRepeatedPeriod tiles exactly and passes non-tiling lists through", async () => {
    const { collapseRepeatedPeriod } = await import("../client/src/modules/bundle/schema");
    const set = ["Orange", "Green", "EU43-44", "EU45-46"];
    expect(collapseRepeatedPeriod([...set, ...set, ...set])).toEqual(set);
    expect(collapseRepeatedPeriod(["a", "b", "c"])).toEqual(["a", "b", "c"]);
    expect(collapseRepeatedPeriod(["a", "a", "b", "a"])).toEqual(["a", "a", "b", "a"]);
  });
});

describe("Build 50 amendment · S5 — the flagged tier is the pressed tier (Steppillow shape)", () => {
  test("flag on tier 1 with badges on later tiers: pressed = tier 1 only", async () => {
    const { bundleDataFromForm, selectedTierIndex } = await import("../client/src/modules/bundle/schema");
    const { bundleStandaloneHtml } = await import("../client/src/modules/bundle/exporter");
    const form = {
      bundleTiers: [
        { qty: 1, label: "1 Pair", price: "26", compareAtPrice: "42", discountPct: 35, subtitle: "", discountBadge: "", highlightBadge: "", unitSuffix: "", giftBar: "", nestedVariants: [], selected: true, inferredPrice: false, priceConfirmed: false },
        { qty: 2, label: "2 Pairs", price: "46", compareAtPrice: "84", discountPct: 45, subtitle: "", discountBadge: "", highlightBadge: "🔥 Most Popular", unitSuffix: "", giftBar: "", nestedVariants: [], selected: false, inferredPrice: false, priceConfirmed: false },
        { qty: 5, label: "5 Pairs", price: "99", compareAtPrice: "210", discountPct: 53, subtitle: "", discountBadge: "", highlightBadge: "Best Value", unitSuffix: "", giftBar: "", nestedVariants: [], selected: false, inferredPrice: false, priceConfirmed: false },
      ],
    } as never;
    const data = bundleDataFromForm(form);
    expect(selectedTierIndex(data.tiers)).toBe(0);
    const html = bundleStandaloneHtml(data);
    const pressed = [...html.matchAll(/aria-pressed="(true|false)"/g)].map((m) => m[1]);
    expect(pressed).toEqual(["true", "false", "false"]);
  });
});

describe("Build 50 amendment · S6 — phantom intro drop", () => {
  test("a foreign-section heading echo drops intro; its own section's echo keeps it", async () => {
    const { dropPhantomIntro } = await import("../server/src/actions");
    const foreign = {
      detectedSections: ["gallery", "intro", "use_cases"],
      introHeading: "Designed for Any Activity",
      sectionSourceIds: { intro: "sec-hero", use_cases: "sec-activity" },
      preservedSections: [
        { regionId: "r1", sourceSectionId: "sec-activity", html: "<div><h2>Designed for Any Activity</h2><p>Adventure</p></div>" },
      ],
    } as never;
    dropPhantomIntro(foreign);
    expect((foreign as { detectedSections: string[] }).detectedSections).not.toContain("intro");
    const own = {
      detectedSections: ["gallery", "intro"],
      introHeading: "Walk Without Pain",
      sectionSourceIds: { intro: "sec-hero" },
      preservedSections: [
        { regionId: "r1", sourceSectionId: "sec-hero", html: "<div><h2>Walk Without Pain</h2></div>" },
      ],
    } as never;
    dropPhantomIntro(own);
    expect((own as { detectedSections: string[] }).detectedSections).toContain("intro");
  });
});

describe("Build 50 amendment · S7 — Material ligatures become SVG icons", () => {
  test("replaceMaterialLigatures converts icon spans and leaves prose alone", async () => {
    const { replaceMaterialLigatures } = await import("../client/src/export");
    const out = replaceMaterialLigatures('<span class="material-symbols-outlined">health_and_safety</span><p>health_and_safety is a class name in prose</p>');
    expect(out).toContain('data-csp-icon="material:health_and_safety"');
    expect(out).toContain("health_and_safety is a class name in prose");
    expect(out).not.toContain(">health_and_safety</span>");
  });
});

describe("Build 50 amendment · S8 — preserved <source data-src> promotes to src", () => {
  test("the hero video's source URL survives preservation", async () => {
    const { buildPreservedSection } = await import("../server/src/preservation");
    const raw = `<div class="image-with-text"><video poster="//x.com/p.jpg" loop muted playsinline><source data-src="//x.com/v.mp4" type="video/mp4"></video></div>`;
    const data = buildPreservedSection({ sectionId: "sec-vid", rawHtml: raw, sourceOrigin: "https://x.com", cssTexts: [] });
    expect(data.html).toContain('src="https://x.com/v.mp4"');
    expect(data.html).not.toContain("data-src");
  });
});

describe("Build 50 amendment · CloudSole C2 — the announcement hydration handles unit-labelled timers", () => {
  test("a preserved announcement bar's render carries the labelled-unit branch", async () => {
    const { preservedSectionHtml } = await import("../client/src/export");
    const html = preservedSectionHtml({
      id: "region-bar",
      label: "bar",
      html: "<div><p>CYBER SALE ENDS: 00 Days 16 Hrs 24 Mins 05 Secs</p></div>",
      css: "",
      settings: [],
      blocks: [],
      zone: "announcement_bar",
    } as never);
    expect(html).toContain("unit-labelled timers");
  });
});
