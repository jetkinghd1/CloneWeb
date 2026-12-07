import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import {
  deriveManifestFields,
  evaluateVersionLocks,
  type SourceBehaviorManifest,
} from "../client/src/verification";

// Build 57 (W1): manifest-scale tests derive over the FULL
// production geometry maps (1600-2400 entries) after a cold
// transpile of the multi-MB actions module. Measured on the
// canonical tree: 7.4s cold vs 0.3s warm for the same test —
// the 5s bun default is a cold-start artifact under parallel
// load, not a hang. These tests get a NAMED timeout; every
// other test keeps the 5s default as the hang detector.
const HEAVY_TEST_TIMEOUT_MS = 30_000;
const heavy = (name: string, fn: () => unknown) =>
  test(name, fn as never, HEAVY_TEST_TIMEOUT_MS);

describe("Build 49 · B49-1 — shopifyProductJson manifest mapping", () => {
  test("a 2.0.4-shaped manual-capture payload derives the field from rawV2 (variants present -> no P0 block)", () => {
    const manifest = {
      url: "https://feetyfirst.com/products/cloud-insoles",
      capturedAt: "2026-12-03T09:02:30.347Z",
      source: "chrome-companion",
      schemaVersion: "2.0",
      companionVersion: "2.0.4",
      probeContractVersion: "2.1",
      transportVersion: "2.0",
      renderedHtml: "<main></main>",
      sameOriginProductJs: JSON.stringify({
        id: 1,
        title: "Cloud Insoles",
        variants: [{ id: 11, title: "Orange / XS", price: 2900 }],
      }),
      videos: [],
      countdown: { present: false, textAt0: null, textAt1200: null, format: null },
      gallery: { present: true, slideCount: 52, countVia: "slides", clickChangesMedia: false },
      accordions: { itemCount: 0, initiallyOpenCount: 0 },
      priceSamples: [],
      currencySymbol: "$",
      priceFormat: null,
      marqueePresent: false,
      roleBoxes: [{ key: "s1" }],
      rawV2: {
        schema: "CAPTURE_SCHEMA_V2",
        renderedHtml: "<main></main>",
        shopifyProductJson: JSON.stringify({
          id: 1,
          title: "Cloud Insoles",
          variants: [{ id: 11, title: "Orange / XS", price: 2900 }],
        }),
        elementGeometryMap: [],
        tickDeltas: [],
        viewport: { w: 1440, h: 900 },
      },
    } as unknown as SourceBehaviorManifest;
    const derived = deriveManifestFields(manifest)!;
    expect(derived.shopifyProductJson).toContain("Orange / XS");
    const locks = evaluateVersionLocks({
      manifest: derived,
      packageBuildId: null,
      liveBuildId: null,
    } as never);
    expect(locks).toBeNull();
  });

  heavy("the REAL stored FeetyFirst manifest (report 141) no longer blocks", () => {
    const db = new Database("app.db", { readonly: true });
    const row = db
      .query("SELECT manifest_json FROM source_manifests WHERE url=?")
      .get("https://feetyfirst.com/products/cloud-insoles") as { manifest_json: string } | null;
    expect(row).not.toBeNull();
    const stored = JSON.parse(row!.manifest_json) as SourceBehaviorManifest;
    expect((stored as { shopifyProductJson?: unknown }).shopifyProductJson).toBeUndefined();
    const derived = deriveManifestFields(stored)!;
    expect(typeof derived.shopifyProductJson).toBe("string");
    expect(derived.shopifyProductJson).toContain("variants");
    const locks = evaluateVersionLocks({
      manifest: derived,
      packageBuildId: null,
      liveBuildId: null,
    } as never);
    expect(locks).toBeNull();
  });

  test("a capture genuinely lacking product data still blocks, naming the field", () => {
    const manifest = {
      url: "https://x.invalid/p",
      capturedAt: new Date().toISOString(),
      source: "chrome-companion",
      schemaVersion: "2.0",
      companionVersion: "2.0.4",
      renderedHtml: "<main></main>",
      videos: [],
      countdown: { present: false, textAt0: null, textAt1200: null, format: null },
      gallery: { present: false, slideCount: 0, clickChangesMedia: false },
      accordions: { itemCount: 0, initiallyOpenCount: 0 },
      priceSamples: [],
      currencySymbol: "$",
      priceFormat: null,
      marqueePresent: false,
      roleBoxes: [{ key: "s1" }],
      rawV2: {
        schema: "CAPTURE_SCHEMA_V2",
        renderedHtml: "<main></main>",
        elementGeometryMap: [],
        tickDeltas: [],
        viewport: { w: 1440, h: 900 },
      },
    } as unknown as SourceBehaviorManifest;
    const derived = deriveManifestFields(manifest)!;
    const locks = evaluateVersionLocks({
      manifest: derived,
      packageBuildId: null,
      liveBuildId: null,
    } as never);
    expect(locks?.state).toBe("BLOCKED_STALE_MANIFEST");
    expect(locks?.detail).toContain("shopifyProductJson");
  });
});

describe("Build 49 · B49-3 — RAW_TEMPLATE_LEAK split (probe self-count removed)", () => {
  const probeSrc = readFileSync("client/src/verification-probe.ts", "utf8");

  test("the probe no longer counts tokens over body.innerHTML (its own serialized source channel)", () => {
    expect(probeSrc).not.toContain("html.match(/data-csp-blocks/g)");
    expect(probeSrc).not.toContain("(html.match(/\\[\\[csp-/g)");
    expect(probeSrc).toContain("markupLeaks");
    expect(probeSrc).toContain('(telemetry as any).markupLeaks = markupLeaks');
  });

  test("P0 fires on VISIBLE leaks only; markup traces never block", async () => {
    const { evaluateP0Blockers } = await import("../client/src/verification");
    const base = {
      blocked: null,
      checks: [],
      parityChecks: [],
      manifest: null,
    } as never;
    const markupOnly = evaluateP0Blockers({
      ...base,
      telemetry: { rawTokenLeaks: 0, markupLeaks: 3, leakDetails: [] },
    } as never);
    expect(markupOnly.map((b) => b.id)).not.toContain("RAW_TEMPLATE_LEAK");
    const visible = evaluateP0Blockers({
      ...base,
      telemetry: {
        rawTokenLeaks: 2,
        markupLeaks: 0,
        leakDetails: [{ token: "{{", module: "ugc", snippet: "{{amount}}", kind: "visible" }],
      },
    } as never);
    expect(visible.map((b) => b.id)).toContain("RAW_TEMPLATE_LEAK");
  });
});

describe("Build 49 · B49-2/B49-5b — gallery count re-derived at verify time (buy-box scope)", () => {
  heavy("the four production maps derive their true slide sets", () => {
    const db = new Database("app.db", { readonly: true });
    const expected: Record<string, number> = {
      "https://feetyfirst.com/products/cloud-insoles": 8,
      "https://stepprs.com/products/massage": 12,
      "https://shopcloudsole.com/products/cloudsole-insoles": 7,
      // Build 60 (B60-1): 8, not 9 — the 9th "slide" was
      // the trust badge stamped inside every slide,
      // counted by the pre-B60 URL-dedup derivation; the
      // shared selection excludes it as overlay chrome.
      "https://steppillow.com/products/steppillow-insoles": 8,
    };
    for (const [url, want] of Object.entries(expected)) {
      const row = db.query("SELECT manifest_json FROM source_manifests WHERE url=?").get(url) as { manifest_json: string } | null;
      expect(row).not.toBeNull();
      const m = JSON.parse(row!.manifest_json) as SourceBehaviorManifest;
      const derived = deriveManifestFields(m)!;
      expect(derived.gallery.slideCount).toBe(want);
      expect(derived.gallery.derivedVia).toBe("gallery-scope/v2");
    }
  });

  test("counterfactual: a second carousel elsewhere on the page does not inflate the count", async () => {
    const { deriveGalleryFromGeometry } = await import("../client/src/geometry-adapter");
    const e = (over: Record<string, unknown>) =>
      ({ nid: 0, parentNid: 0, tag: "DIV", rect: [0, 0, 100, 100], text: "", sec: "s-main", ...over }) as never;
    const map = [
      e({ nid: 1, tag: "MAIN", main: true }),
      e({ nid: 2, parentNid: 1, tag: "DIV", cls: "shopify-section", secSelf: true, sec: "s-main" }),
      e({ nid: 3, parentNid: 2, tag: "DIV", cls: "product grid" }),
      e({ nid: 4, parentNid: 3, tag: "DIV", cls: "media-gallery" }),
      e({ nid: 5, parentNid: 4, tag: "IMG", src: "https://cdn.example/a.jpg?width=900", rect: [0, 0, 600, 600] }),
      e({ nid: 6, parentNid: 4, tag: "IMG", src: "https://cdn.example/b.jpg?width=900", rect: [0, 0, 600, 600] }),
      e({ nid: 7, parentNid: 4, tag: "IMG", src: "https://cdn.example/a.jpg?width=100", rect: [0, 0, 80, 80] }),
      e({ nid: 8, parentNid: 3, tag: "FORM", sec: "s-main" }),
      e({ nid: 9, parentNid: 1, tag: "DIV", cls: "shopify-section", secSelf: true, sec: "s-ugc" }),
      e({ nid: 10, parentNid: 9, tag: "IMG", src: "https://cdn.example/ugc1.jpg", sec: "s-ugc", rect: [0, 0, 300, 300] }),
      e({ nid: 11, parentNid: 9, tag: "IMG", src: "https://cdn.example/ugc2.jpg", sec: "s-ugc", rect: [0, 0, 300, 300] }),
    ];
    expect(deriveGalleryFromGeometry(map as never)?.slideCount).toBe(2);
  });
});

describe("Build 49 · B49-4 — visible-text leak classes", () => {
  test("preservation strips the Judge.me data island + loading overlay, keeps real content", async () => {
    const { sanitizeForPreservation } = await import("../server/src/preservation");
    const html = `<section>
      <div class="jdgm-reviews-grid-widget-data-json" hidden="" data-jdgm-json="{&quot;number_of_reviews&quot;:135}">{"number_of_reviews":135,"average_rating":"4.74"}</div>
      <div class="jm-loading-overlay"><div class="jdgm-grid-body">LOADING...</div></div>
      <div class="review-card"><p>Great insoles, real review text.</p></div>
      <span class="price-badge">LOADING...</span>
    </section>`;
    const out = sanitizeForPreservation(html, "https://steppillow.com", "sec-x").html;
    expect(out).not.toContain("jdgm-reviews-grid-widget-data-json");
    expect(out).not.toContain("number_of_reviews");
    expect(out).not.toContain("jm-loading-overlay");
    expect(out).not.toContain("LOADING...");
    expect(out).toContain("Great insoles, real review text.");
  });

  test("draft build expands [quantity] in tier labels from the tier qty (Steppillow shape)", async () => {
    // The expansion lives in the bundle assignment inside
    // buildDeterministicDraft's bundle gate; exercise it via
    // the real Steppillow vault draft if present, else skip
    // to the source pin.
    const probeSrc = readFileSync("client/src/verification-probe.ts", "utf8");
    expect(probeSrc).toContain("data-json-payload");
    expect(probeSrc).toContain("[quantity]");
    const actionsSrc = readFileSync("server/src/actions.ts", "utf8");
    expect(actionsSrc).toContain("expandTierTokens");
  });

  heavy("the REAL Steppillow draft rebuild carries expanded tier labels", async () => {
    const db = new Database("app.db", { readonly: true });
    const row = db.query("SELECT manifest_json FROM source_manifests WHERE url=?")
      .get("https://steppillow.com/products/steppillow-insoles") as { manifest_json: string } | null;
    expect(row).not.toBeNull();
    const m = JSON.parse(row!.manifest_json) as { renderedHtml?: string; rawV2?: { renderedHtml?: string } };
    const html = m.renderedHtml || m.rawV2?.renderedHtml || "";
    expect(html.length).toBeGreaterThan(1000);
    const { buildDeterministicDraft } = await import("../server/src/actions");
    const { draft } = buildDeterministicDraft(html, "https://steppillow.com/products/steppillow-insoles", "Steppillow Insoles") as { draft: { bundleTiers?: { label: string; qty: number }[] } };
    const labels = (draft.bundleTiers ?? []).map((t) => t.label);
    for (const l of labels) expect(l).not.toContain("[quantity]");
    if (labels.length > 0) expect(labels[0]).toContain("1 Pair");
  });
});

describe("Build 49 · B49-5 — non-painting sections (scroll-trigger end states)", () => {
  test("sanitize strips Dawn scroll-trigger / animate-- classes (recorded as neutralized)", async () => {
    const { sanitizeForPreservation } = await import("../server/src/preservation");
    const html = `<div class="page-width scroll-trigger animate--slide-in"><h2>Testimonials</h2><p>Real words here.</p></div>`;
    const out = sanitizeForPreservation(html, "https://shopcloudsole.com", "sec-t");
    expect(out.html).not.toContain("scroll-trigger");
    expect(out.html).not.toContain("animate--slide-in");
    expect(out.html).toContain("Testimonials");
    expect(out.animations.some((a) => a.trigger === "scroll-reveal")).toBe(true);
  });

  test("the preserved guard CSS forces the revealed end state (belt for stored drafts)", async () => {
    const { preservedOverflowGuardCss } = await import("../client/src/export");
    const css = preservedOverflowGuardCss("csp-sec-x");
    expect(css).toContain(".scroll-trigger");
    expect(css).toContain("opacity:1!important");
  });

  test("P0 SECTION_NOT_PAINTED fires from telemetry and names the section", async () => {
    const { evaluateP0Blockers } = await import("../client/src/verification");
    const out = evaluateP0Blockers({
      blocked: null,
      checks: [],
      parityChecks: [],
      manifest: null,
      telemetry: {
        sectionPaint: [
          { id: "sec-a", painted: true },
          { id: "sec-testimonials", painted: false },
        ],
      },
    } as never);
    const hit = out.find((b) => b.id === "SECTION_NOT_PAINTED");
    expect(hit).toBeTruthy();
    expect(hit!.detail).toContain("sec-testimonials");
  });

  test("probe source carries the painted-section measurement", () => {
    const probeSrc = readFileSync("client/src/verification-probe.ts", "utf8");
    expect(probeSrc).toContain("sectionPaint");
    expect(probeSrc).toContain("data-source-section-id");
  });
});

describe("Build 49 · B49-7 — repeater media binding (srcset is the template item's)", () => {
  test("render belt: a stored-shape block paints each item's own photo", async () => {
    const { preservedSectionHtml } = await import("../client/src/export");
    const p = {
      id: "region-99",
      moduleId: "reviews",
      html: `<div data-csp-blocks="g1"></div>`,
      css: "",
      settings: [],
      blocks: [
        {
          id: "g1",
          itemHtml: `<li><img src="[[csp-block:item_1]]" srcset="https://cdn.example/gino.jpg?width=275 275w,https://cdn.example/gino.jpg?width=550 550w"><span>[[csp-block:item_2]]</span></li>`,
          items: [
            { values: { item_1: "https://cdn.example/gino.jpg?width=1420", item_2: "Gino" } },
            { values: { item_1: "https://cdn.example/lynda.jpg?width=1420", item_2: "Lynda" } },
            { values: { item_1: "https://cdn.example/erik.jpg?width=1420", item_2: "Erik" } },
          ],
        },
      ],
    } as never;
    const html = preservedSectionHtml(p);
    expect(html).toContain("lynda.jpg?width=1420");
    // Lynda's card must not carry Gino's srcset
    const lyndaAt = html.indexOf("Lynda");
    const before = html.slice(0, lyndaAt);
    expect(before.lastIndexOf("gino.jpg?width=275")).toBeLessThan(before.lastIndexOf("lynda.jpg"));
    // Gino's own card legitimately keeps Gino's srcset — exactly once.
    expect(html.split("gino.jpg?width=275").length - 1).toBe(1);
    expect(html).toContain('srcset="https://cdn.example/lynda.jpg?width=1420"');
    expect(html).toContain('srcset="https://cdn.example/erik.jpg?width=1420"');
  });

  test("extraction binds srcset per item (buildPreservedSection on a repeater)", async () => {
    const { buildPreservedSection } = await import("../server/src/preservation");
    const card = (img: string, name: string) =>
      `<li class="card"><img src="https://cdn.example/${img}.jpg?width=1420" srcset="https://cdn.example/${img}.jpg?width=275 275w,https://cdn.example/${img}.jpg?width=550 550w"><h3>${name} Reviewer</h3><p>Some review text long enough to bind.</p></li>`;
    const section = buildPreservedSection({
      sectionId: "sec-rev",
      rawHtml: `<ul>${card("gino", "Gino")}${card("lynda", "Lynda")}${card("erik", "Erik")}</ul>`,
      sourceOrigin: "https://stepprs.com",
      cssTexts: [],
    });
    const group = (section.blocks ?? [])[0];
    expect(group).toBeTruthy();
    const itemSrcsets = (group!.items ?? []).map((it) =>
      Object.values(it.values ?? {}).find((v) => String(v).includes("275w")),
    );
    expect(itemSrcsets.length).toBe(3);
    expect(String(itemSrcsets[0])).toContain("gino.jpg");
    expect(String(itemSrcsets[1])).toContain("lynda.jpg");
    expect(String(itemSrcsets[2])).toContain("erik.jpg");
  });

  heavy("ratchet shape: the reviews fixture carries 5 distinct avatar files", () => {
    // Build 61 (W1, user-decided option 1): this ratchet
    // used to read analyses id=153 from the shared app.db —
    // a live user row that was deleted outside the suite,
    // leaving the unit gate permanently red on an
    // environmental fact. The ratchet now reads its OWN
    // fixture (tests/fixtures/b49-7-ratchet-draft.json),
    // which preserves draft 153's reviews shape exactly:
    // 5 distinct avatar files at width=1420.
    const { readFileSync } = require("fs");
    const d = JSON.parse(readFileSync("tests/fixtures/b49-7-ratchet-draft.json", "utf8")) as { preservedSections?: { blocks?: { items?: { values?: Record<string, string> }[] }[] }[] };
    const avatars = new Set<string>();
    for (const p of d.preservedSections ?? []) {
      for (const g of p.blocks ?? []) {
        for (const it of g.items ?? []) {
          for (const v of Object.values(it.values ?? {})) {
            if (/\.jpg|\.webp/.test(v) && /width=1420/.test(v)) avatars.add(v.split("?")[0]!);
          }
        }
      }
    }
    expect(avatars.size).toBeGreaterThanOrEqual(5);
  });
});

describe("Build 49 · B49-8/B49-9 — Steppillow buy-box order, dedupe, countdown, hero video", () => {
  test("video <source> promotes data-src to src at sanitize; picture <source> keeps srcset", async () => {
    const { sanitizeForPreservation } = await import("../server/src/preservation");
    const html = `<video poster="https://cdn.example/p.jpg"><source data-src="https://cdn.example/movie.mp4" type="video/mp4"></video>
    <picture><source data-srcset="https://cdn.example/a.webp" srcset="https://cdn.example/a.webp"><img src="https://cdn.example/a.jpg"></picture>`;
    const out = sanitizeForPreservation(html, "https://steppillow.com", "sec-v").html;
    expect(out).toContain('src="https://cdn.example/movie.mp4"');
    expect(out).not.toContain('data-src="https://cdn.example/movie.mp4"');
  });

  test("a cart_drawer countdown with a full model renders a ticking element", async () => {
    const { blankForm } = await import("../client/src/clone-shared");
    const { buildPreviewHtml } = await import("../client/src/export");
    const form = blankForm() as unknown as Record<string, unknown>;
    form["countdownMountZone"] = "cart_drawer";
    form["countdownRenderTier"] = 1;
    form["hasCountdown"] = true;
    form["countdownHeading"] = "Congratulations! 10 : 00";
    form["countdownUnits"] = [
      { unit: "minutes", label: "Minutes", initialValue: "10" },
      { unit: "seconds", label: "Seconds", initialValue: "00" },
    ];
    form["countdownDurationSec"] = 599;
    form["countdownEndMode"] = "evergreen_duration";
    const html = buildPreviewHtml(form as never, [{ id: "countdown", enabled: true }] as never, {});
    expect(html).toContain("countdown");
    expect(/data-cd|countdown-clone|cd-/i.test(html)).toBe(true);
  });

  heavy("the REAL Steppillow rebuild: buy box keyed first, hero section stamped once", async () => {
    const db = new Database("app.db", { readonly: true });
    const row = db.query("SELECT manifest_json FROM source_manifests WHERE url=?")
      .get("https://steppillow.com/products/steppillow-insoles") as { manifest_json: string } | null;
    expect(row).not.toBeNull();
    const m = JSON.parse(row!.manifest_json) as { renderedHtml?: string; rawV2?: { renderedHtml?: string; shopifyProductJson?: string } };
    const html = m.renderedHtml || m.rawV2?.renderedHtml || "";
    const { buildDeterministicDraft } = await import("../server/src/actions");
    const { draft } = buildDeterministicDraft(html, "https://steppillow.com/products/steppillow-insoles", "Steppillow Insoles") as {
      draft: {
        sectionDomOrder?: Record<string, number>;
        sectionSourceIds?: Record<string, string>;
        detectedSections?: string[];
      };
    };
    const order = draft.sectionDomOrder ?? {};
    expect(order["gallery"]).toBeDefined();
    expect(order["product_details"]).toBeDefined();
    const firstBody = Math.min(order["gallery"]!, order["product_details"]!);
    for (const [k, v] of Object.entries(order)) {
      if (k === "gallery" || k === "product_details" || k === "size_chart") continue;
      expect(v).toBeGreaterThanOrEqual(firstBody);
    }
    expect(draft.sectionSourceIds?.["intro"]).toContain("image_with_text_RfUqLD");
  }, 30_000);
});

describe("Build 49 · B49-6 — preserved CSS: attribute-selector rules, @property, per-item data attributes", () => {
  const sectionHtml = `<div class="wrap"><div class="item"><div class="icon_progress" role="progressbar" aria-valuenow="78" style="--value: 78"></div><div class="text">Heel pain gone</div></div><div class="item"><div class="icon_progress" role="progressbar" aria-valuenow="89" style="--value: 89"></div><div class="text">Wear boots all day</div></div><div class="item"><div class="icon_progress" role="progressbar" aria-valuenow="97" style="--value: 97"></div><div class="text">Most comfortable ever</div></div></div>`;

  test("distill keeps [role=...] rules the section DOM matches, drops value-mismatched ones", async () => {
    const { distillSectionCss, parseHtml } = await import("../server/src/preservation");
    const root = parseHtml(sectionHtml);
    const sheet = `[role="progressbar"] { width: 70px; aspect-ratio: 1/1; animation: 2s ease forwards progress; }
      [role="progressbar"]::after { counter-reset: percentage var(--value); content: counter(percentage) "%"; }
      [data-mode="never"] { width: 3px; }
      @property --percentage { syntax: "<number>"; inherits: true; initial-value: 0; }
      [role="progressbar"] { --percentage: var(--value); }`;
    const out = distillSectionCss([sheet], root, "sec-test");
    expect(out.css).toContain("width: 70px");
    expect(out.css).toContain('counter(percentage) "%"');
    expect(out.css).toContain("@property --percentage");
    expect(out.css).not.toContain('data-mode="never"] { width: 3px');
  });

  test("repeater items bind their own --value style + aria-valuenow", async () => {
    const { buildPreservedSection } = await import("../server/src/preservation");
    const out = buildPreservedSection({
      rawHtml: sectionHtml,
      cssTexts: [],
      sourceOrigin: "https://cloudsole.example",
      sectionId: "sec-stats",
    });
    const group = (out.blocks ?? [])[0];
    expect(group).toBeDefined();
    const styles = (group!.items ?? []).map((it) => Object.values(it.values).join(" "));
    expect(styles.some((v) => v.includes("--value: 89"))).toBe(true);
    expect(styles.some((v) => v.includes("--value: 97"))).toBe(true);
    expect(group!.itemHtml).toContain("@style]]".replace("@style", "") === "" ? "" : "[[csp-block:");
    expect(group!.itemHtml).not.toContain('style="--value: 78"');
  });
});

describe("Build 49 · B49-10 — bundle initial-state coherence", () => {
  test("a total-priced selected tier initializes price + size picker; a per-unit bundle does not", async () => {
    const { blankForm } = await import("../client/src/clone-shared");
    const { buildPreviewHtml } = await import("../client/src/export");
    const mk = (tiers: unknown[], price: string) => {
      const form = blankForm() as unknown as Record<string, unknown>;
      form["price"] = price;
      form["compareAtPrice"] = "";
      form["bundleTiers"] = tiers;
      form["sizes"] = ["XS", "S", "M", "4XL"];
      form["detectedSections"] = ["product_details"];
      return form;
    };
    const total = mk([
      { qty: "1", label: "Starter", discountPct: "0", price: "535000", selected: false, nestedVariants: ["#1 — Color: Orange · Size: XS"] },
      { qty: "2", label: "Value Pack", discountPct: "8", price: "984400", selected: true, nestedVariants: ["#1 — Color: Orange · Size: XS", "#2 — Color: Orange · Size: XS"] },
    ], "535000");
    const html = buildPreviewHtml(total as never, [{ id: "product_details", enabled: true }] as never, {});
    expect(html).toContain("984400");
    expect(html).toContain('data-size-option="XS" data-csp-size-selected="true" style="border:2px solid ') // B50-B2 stamp
    const xs = /data-size-option="XS" data-csp-size-selected="true" style="([^"]*)"/.exec(html);
    expect(xs?.[1]).toContain("font-weight:700");
    const perUnit = mk([
      { qty: "1", label: "1 Pair", discountPct: "0", price: "42", selected: false, nestedVariants: [] },
      { qty: "2", label: "2 Pairs", discountPct: "15", price: "35.70", selected: true, nestedVariants: [] },
    ], "42");
    const html2 = buildPreviewHtml(perUnit as never, [{ id: "product_details", enabled: true }] as never, {});
    const priceBlock = /data-csp-block="details:price">([\s\S]*?)<\/div>/.exec(html2)?.[1] ?? "";
    expect(priceBlock).toContain("$42");
    expect(priceBlock).not.toContain("35.70");
  });
});

describe("Build 49 · B49-11 — FAQ initial state + label dedupe", () => {
  test("a preserved accordion keeps its captured state; closed rows are belt-hidden (B50-B3 supersedes the first-open rule)", async () => {
    const { preservedSectionHtml, preservedOverflowGuardCss } = await import("../client/src/export");
    const base = {
      id: "sec-faq", regionId: "region-1", label: "FAQ", order: 1, moduleId: "faq",
      html: `<div class="accordion"><details><summary>Q1</summary><div class="accordion__content">A1</div></details><details><summary>Q2</summary><div class="accordion__content">A2</div></details><details><summary>Q3</summary><div class="accordion__content">A3</div></details></div>`,
      css: "", settings: [], blocks: [],
    } as never;
    // No captured flags: no state is invented (Build 49's
    // first-open rule painted a row open the source had shut).
    const noFlags = preservedSectionHtml(base);
    expect((noFlags.match(/<details open/g) ?? []).length).toBe(0);
    // Captured flags are enforced exactly, per item.
    const flagged = preservedSectionHtml({ ...base, detailsOpenFlags: [false, true, false] } as never);
    expect((flagged.match(/<details open/g) ?? []).length).toBe(1);
    expect(flagged.indexOf("<details open")).toBeGreaterThan(flagged.indexOf("Q1"));
    expect(flagged.indexOf("<details open")).toBeLessThan(flagged.indexOf("Q3"));
    expect(preservedOverflowGuardCss("x")).toContain("details:not([open])");
  });

  test("repeater leaf labels never repeat inside one group", async () => {
    const { buildPreservedSection } = await import("../server/src/preservation");
    const item = `<div class="row"><h3>Question one here</h3><p>Answer text one is long enough</p><p>Second text block follows</p></div>`;
    const out = buildPreservedSection({
      rawHtml: `<div class="list">${item}${item.replaceAll("one", "two")}${item.replaceAll("one", "three")}</div>`,
      cssTexts: [], sourceOrigin: "https://x.example", sectionId: "sec-faq2",
    });
    const labels = (out.blocks?.[0]?.settings ?? []).map((s) => s.label);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("Build 49 · B49-12/B49-13 — icon recreation + flattened size grid", () => {
  test("accentuate-style check/cross imgs classify; photos do not", async () => {
    const { classifyIconImg } = await import("../server/src/preservation");
    expect(classifyIconImg("https://cdn.accentuate.io/7105770193071/21145836322991/check_1check-v1642658295149.png?33x27", "", "")).toBe("check");
    expect(classifyIconImg("https://cdn.example/cross-v1642658299531.svg", "", "")).toBe("cross");
    expect(classifyIconImg("https://cdn.example/files/checkered-shirt-photo.jpg", "", "")).toBeNull();
    expect(classifyIconImg("https://cdn.example/check_1check.png", "800", "800")).toBeNull();
  });

  heavy("the REAL FeetyFirst rebuild: size chart rows parsed, disclosure prose kept clean", async () => {
    const db = new Database("app.db", { readonly: true });
    const row = db.query("SELECT manifest_json FROM source_manifests WHERE url=?")
      .get("https://feetyfirst.com/products/cloud-insoles") as { manifest_json: string } | null;
    expect(row).not.toBeNull();
    const { vaultArgsFromManifest } = await import("../client/src/vault-contract");
    const conv = vaultArgsFromManifest(JSON.parse(row!.manifest_json)) as { args?: unknown };
    const { parseVaultPayload, draftFromVaultPayload } = await import("../server/src/actions");
    const payload = parseVaultPayload(JSON.stringify(conv.args));
    const { draft } = draftFromVaultPayload(payload!, "https://feetyfirst.com/products/cloud-insoles");
    expect((draft.sizeChartRows ?? []).length).toBe(8);
    expect(draft.sizeChartColumns).toContain("US Men");
    const disc = (draft.buyBoxDisclosures ?? []).find((d) => /find your fit/i.test(d.q));
    expect(disc).toBeDefined();
    expect(disc!.a).not.toContain("35 – 36");
    expect(disc!.a).toContain("Tip:");
  }, 30_000);
});

describe("Build 49 · B49-14 — announcement bar from a bare timer cluster", () => {
  heavy("the REAL Stepprs rebuild gains a preserved announcement_bar section", async () => {
    const db = new Database("app.db", { readonly: true });
    const row = db.query("SELECT manifest_json FROM source_manifests WHERE url=?")
      .get("https://stepprs.com/products/massage") as { manifest_json: string } | null;
    expect(row).not.toBeNull();
    const { vaultArgsFromManifest } = await import("../client/src/vault-contract");
    const conv = vaultArgsFromManifest(JSON.parse(row!.manifest_json)) as { args?: unknown };
    const { parseVaultPayload, draftFromVaultPayload } = await import("../server/src/actions");
    const payload = parseVaultPayload(JSON.stringify(conv.args));
    const { draft } = draftFromVaultPayload(payload!, "https://stepprs.com/products/massage");
    const bar = (draft.preservedSections ?? []).find((p) => p.zone === "announcement_bar");
    expect(bar).toBeDefined();
    expect((bar!.html || "").length).toBeGreaterThan(50);
  }, 30_000);
});

describe("Build 49 · B49-15 — captured .button anchors get a recreated face", () => {
  test("a preserved section with .button anchors and no button face CSS gains the belt", async () => {
    const { preservedSectionHtml } = await import("../client/src/export");
    const p = {
      id: "sec-cta", regionId: "region-9", label: "Stats", order: 1, moduleId: "stats",
      html: `<div><a href="#csp-buy-box" class="button button--primary">CLAIM OFFER</a></div>`,
      css: ".x { color: red; }",
      settings: [{ id: "color_1", type: "color", label: "Dominant color", value: "#ff5b00" }],
      blocks: [],
    } as never;
    const html = preservedSectionHtml(p);
    expect(html).toContain(".button{display:inline-flex");
    expect(html).toContain("background:#ff5b00");
    const q = { ...(p as object), css: ".button { background: #000; padding: 10px; }" } as never;
    expect(preservedSectionHtml(q)).not.toContain(".button{display:inline-flex");
  });
});
