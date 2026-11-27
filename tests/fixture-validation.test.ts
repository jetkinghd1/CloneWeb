// Fixture-validation suite (2026-11-26): the regression net for
// every major parser/exporter change. Each of the 3 real page
// snapshots in tests/fixtures/ (provenance: tests/fixtures/
// README.md) runs the full offline pipeline — deterministic
// analysis from the saved HTML (+ product JSON when the page has
// one) → module assembly → comparison gate → Shopify OS 2.0 .zip
// export — and the invariants below are asserted per fixture:
//
//   1. Every assembled module is in the whitelist, in canonical
//      (normalized) form.
//   2. The Buy Box is pure: when the source page has a buy box the
//      clone has the Gallery + Product Details pair with name and
//      price, and no description bullet leaks into the buy box's
//      benefit lines (benefits ∩ descriptionPoints = ∅).
//   3. Media resolves at the gate's render level: no empty gallery
//      slide, no use-case slide without a matching photo, no
//      section whose source media the clone lost.
//   4. The gate baseline holds: criticals = 0, and the score +
//      warning set equal the recorded baseline for the fixture —
//      a NEW warning fails this suite until the baseline here is
//      updated consciously in the same change.
//   5. The .zip export is structurally valid: the template file
//      parses, every section's {% schema %} parses, every
//      asset_url reference resolves to a packaged asset, the
//      pre-export validator passes, and the zip roundtrips.
//
// The drafts are composed by tests/fixture-compose.ts from the
// deterministic extractors only (no inference in the test lane);
// fields only an inference pass can fill stay empty by design.

import { describe, expect, test } from "bun:test";
import {
  buildSourceInventory,
  compareDraftWithSource,
  gateCriticals,
  MODULE_WHITELIST,
  MODULE_ZONES,
  normalizeDetectedSections,
  parseShopifyJson,
} from "../server/src/actions";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
} from "../client/src/clone-shared";
import {
  buildShopifyProject,
  buildZipBytes,
  exportShopifyZip,
  listZipEntries,
  validateShopifyProject,
} from "../client/src/shopify-export";
import {
  composeFixture,
  FIXTURE_PAGES,
  type ComposedFixture,
} from "./fixture-compose";

const OPTS = { showImageFrames: true, showVideoFrame: true };

// Recorded gate baselines per fixture (Step 4 verdicts on the
// deterministic draft). Warnings are listed by gate code, sorted;
// any drift — a new warning, a lost one, a score change — fails
// the suite until this block is updated in the same change that
// caused it, with the reason noted in the commit/PR description.
const GATE_BASELINE: Record<string, { score: number; warnings: string[] }> = {
  // The one known divergence: the deterministic assembly's module
  // order differs slightly from the source page's section order
  // (the same single warning the live-verified analysis carries).
  "stepprs-massage": { score: 96, warnings: ["order_diff"] },
  "bloom-energy-sticks": { score: 100, warnings: [] },
  "mudwtr-home": { score: 100, warnings: [] },
};

const composed = new Map<string, ComposedFixture>();
for (const page of FIXTURE_PAGES) {
  composed.set(page.id, await composeFixture(page));
}

const normText = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9à-ỹ]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

for (const page of FIXTURE_PAGES) {
  const entry = composed.get(page.id);
  if (!entry) throw new Error(`fixture not composed: ${page.id}`);
  const { html, draft } = entry;

  describe(`fixture validation — ${page.id} (${page.url})`, () => {
    const factsPromise = page.jsonFile
      ? Bun.file(`tests/fixtures/${page.jsonFile}`).text()
      : Promise.resolve(null);

    test("the snapshot is a real, substantial page capture", async () => {
      expect(html.length).toBeGreaterThan(100_000);
      expect(html.toLowerCase()).toContain("<html");
      const raw = await factsPromise;
      if (page.jsonFile) {
        // A Shopify fixture keeps its product JSON next to the
        // HTML, and the analyzer's fast path must read it.
        expect(raw).not.toBeNull();
        expect(parseShopifyJson(raw ?? "")).not.toBeNull();
      } else {
        // The long-form landing fixture deliberately has no
        // product JSON: the HTML path carries it alone.
        expect(page.jsonFile).toBeUndefined();
      }
    });

    test("every assembled module maps to the whitelist, canonically", () => {
      expect(draft.detectedSections.length).toBeGreaterThan(1);
      for (const id of draft.detectedSections) {
        expect(MODULE_WHITELIST).toContain(id);
      }
      // Assembly output is already in normalized form (no legacy
      // ids, no duplicates, buy-box pair adjacent).
      expect(normalizeDetectedSections(draft.detectedSections)).toEqual(
        draft.detectedSections,
      );
      expect(new Set(draft.detectedSections).size).toBe(
        draft.detectedSections.length,
      );
    });

    test("Buy Box purity: pair present when the source has one, no description leak", async () => {
      const raw = await factsPromise;
      const facts = raw ? parseShopifyJson(raw) : null;
      const inv = buildSourceInventory(
        html,
        page.url,
        facts?.descriptionText ?? "",
      );
      if (inv.sections.includes("product_details")) {
        expect(draft.detectedSections).toContain("gallery");
        expect(draft.detectedSections).toContain("product_details");
        expect(draft.productName.trim()).not.toBe("");
        expect(draft.price.trim()).not.toBe("");
      }
      // The hard split, checked on the draft itself: no buy-box
      // benefit line is (or contains / is contained by) a
      // description bullet.
      const descNorm = draft.descriptionPoints.map(normText).filter(Boolean);
      for (const b of draft.benefits.map(normText).filter(Boolean)) {
        for (const d of descNorm) {
          expect(d.includes(b)).toBe(false);
          expect(b.includes(d)).toBe(false);
        }
      }
      // Only the buy-box-zone modules may sit in the buy box, and
      // they are exactly the product core pair (+ in-box upsell).
      const buyBoxModules = draft.detectedSections.filter(
        (id) => MODULE_ZONES[id] === "buybox",
      );
      for (const id of buyBoxModules) {
        expect(["gallery", "product_details", "upsell"]).toContain(id);
      }
      // And the gate agrees: no buy-box divergence of any kind.
      const gate = compareDraftWithSource(draft, inv, []);
      expect(
        gate.items.filter((i) => i.code.startsWith("buybox_")),
      ).toEqual([]);
    });

    test("media resolves: no empty rendered frame at the gate's render level", async () => {
      const raw = await factsPromise;
      const facts = raw ? parseShopifyJson(raw) : null;
      // Every extracted image carries a URL — a URL-less entry is
      // a broken slide waiting to render.
      expect(draft.images.length).toBeGreaterThan(0);
      for (const im of draft.images) {
        expect(im.url.trim()).not.toBe("");
      }
      // Shopify fixtures: the gallery is the product JSON's own
      // image list, complete and in order.
      if (facts) {
        const gallery = draft.images.filter(
          (im) => (im.origin ?? "gallery") === "gallery",
        );
        expect(gallery.length).toBe(facts.imageUrls.length);
      }
      const inv = buildSourceInventory(
        html,
        page.url,
        facts?.descriptionText ?? "",
      );
      const gate = compareDraftWithSource(draft, inv, []);
      const renderMedia = gate.items.filter((i) =>
        ["usecase_image_missing", "gallery_image_missing", "missing_main_media"].includes(
          i.code,
        ),
      );
      expect(renderMedia).toEqual([]);
    });

    test("gate baseline: zero criticals, score and warnings match the recorded baseline", async () => {
      const raw = await factsPromise;
      const facts = raw ? parseShopifyJson(raw) : null;
      const inv = buildSourceInventory(
        html,
        page.url,
        facts?.descriptionText ?? "",
      );
      const gate = compareDraftWithSource(draft, inv, []);
      expect(gateCriticals(gate)).toEqual([]);
      const baseline = GATE_BASELINE[page.id];
      expect(baseline).toBeDefined();
      const warnings = gate.items
        .filter((i) => i.level === "warning")
        .map((i) => i.code)
        .sort();
      expect(warnings).toEqual([...(baseline?.warnings ?? [])].sort());
      expect(gate.score).toBe(baseline?.score ?? -1);
    });

    test("Shopify .zip export is structurally valid and roundtrips", async () => {
      const form = applyDraft(blankForm(), draft as never, page.url);
      const modules = modulesFromDetected(
        draft.detectedSections as string[],
      );
      const project = buildShopifyProject(form, modules, OPTS);

      // Template file: templates/product.<handle>.json, parseable,
      // with a section order.
      expect(project.templateFile).toMatch(/^product\.[a-z0-9-]+\.json$/);
      const templateEntry = project.files.find(
        (f) => f.path === `templates/${project.templateFile}`,
      );
      expect(templateEntry).toBeDefined();
      const template = JSON.parse(templateEntry?.content ?? "{}") as {
        order?: unknown;
        sections?: Record<string, { type: string }>;
      };
      expect(Array.isArray(template.order)).toBe(true);
      expect(Object.keys(template.sections ?? {}).length).toBeGreaterThan(0);

      // Every section file's {% schema %} block parses with a name.
      const sectionFiles = project.files.filter((f) =>
        f.path.startsWith("sections/"),
      );
      expect(sectionFiles.length).toBeGreaterThan(0);
      for (const f of sectionFiles) {
        const m = f.content.match(/\{% schema %\}([\s\S]*?)\{% endschema %\}/);
        expect(m, f.path).not.toBeNull();
        const schema = JSON.parse(m?.[1] ?? "{}") as { name?: string };
        expect(typeof schema.name).toBe("string");
        expect((schema.name ?? "").length).toBeGreaterThan(0);
      }

      // Every asset_url reference resolves to a packaged asset,
      // and the pre-export validator passes the whole package.
      const assetNames = new Set(project.assets.map((a) => a.fileName));
      for (const f of project.files) {
        if (!f.path.endsWith(".liquid")) continue;
        const refs = [
          ...f.content.matchAll(/\{\{\s*'([^']+)'\s*\|\s*asset_url\s*\}\}/g),
        ].map((x) => x[1] ?? "");
        for (const r of refs) expect(assetNames.has(r), `${f.path} -> ${r}`).toBe(true);
      }
      expect(validateShopifyProject(project).errors).toEqual([]);

      // Zip roundtrip with a stub fetcher (offline): the archive
      // carries the template, every section file and every asset.
      let captured: { name: string; bytes: Uint8Array } | null = null;
      const res = await exportShopifyZip(
        form,
        modules,
        OPTS,
        async () => new Uint8Array([1, 2, 3]),
        (name, bytes) => {
          captured = { name, bytes };
        },
      );
      expect(res.ok).toBe(true);
      const entries = listZipEntries(captured?.bytes ?? new Uint8Array());
      expect(entries).toContain(`templates/${project.templateFile}`);
      for (const f of sectionFiles) expect(entries).toContain(f.path);
      expect(entries.length).toBe(
        project.files.length + project.assets.length,
      );
      // The raw zip builder agrees on the entry inventory.
      const enc = new TextEncoder();
      const rawZip = buildZipBytes(
        project.files.map((f) => ({
          path: f.path,
          data: enc.encode(f.content),
        })),
      );
      expect(listZipEntries(rawZip).length).toBe(project.files.length);
    });
  });
}

// Fixture-shape pins: each fixture exists to exercise a page shape
// the others don't. If a future re-capture quietly changes shape
// (e.g. the store drops its bundle variants), these fail loudly
// instead of letting the regression net silently weaken.
describe("fixture shapes stay what they were captured for", () => {
  test("fixture 1 — Stepprs: COLOR × SHOE SIZE, 66 variants, 12 gallery images", async () => {
    const raw = JSON.parse(
      await Bun.file("tests/fixtures/stepprs-massage.json").text(),
    ) as {
      options: { name: string; values: unknown[] }[];
      variants: unknown[];
      images: unknown[];
    };
    expect(raw.options.map((o) => o.name)).toEqual(["COLOR", "SHOE SIZE"]);
    expect(raw.variants.length).toBe(66);
    expect(raw.images.length).toBe(12);
  });

  test("fixture 2 — Bloom: Flavor(7) × Count(3) = 21 variants, bundle buy box, no colour/size options", async () => {
    const raw = JSON.parse(
      await Bun.file("tests/fixtures/bloom-energy-sticks.json").text(),
    ) as {
      options: { name: string; values: unknown[] }[];
      variants: unknown[];
      images: unknown[];
    };
    expect(raw.options.map((o) => `${o.name}(${o.values.length})`)).toEqual([
      "Flavor(7)",
      "Count(3)",
    ]);
    expect(raw.variants.length).toBe(21);
    expect(raw.images.length).toBe(18);
    const entry = composed.get("bloom-energy-sticks");
    if (!entry) throw new Error("bloom fixture not composed");
    const inv = buildSourceInventory(
      entry.html,
      "https://bloomnu.com/products/energy-sticks",
      "",
    );
    // The bundle/combo construct is visible to the analyzer's own
    // inventory, and the option names are NOT colour/size — the
    // analyzer must not force them into the colour/size model.
    expect(inv.buyBox.hasBundles).toBe(true);
    expect(entry.draft.colors).toEqual([]);
    expect(entry.draft.sizes).toEqual([]);
  });

  test("fixture 3 — MUD\\WTR landing: long-form HTML, many sections, no buy box in the static markup", async () => {
    const entry = composed.get("mudwtr-home");
    if (!entry) throw new Error("mudwtr fixture not composed");
    expect((entry.html.match(/<h2/gi) ?? []).length).toBeGreaterThanOrEqual(10);
    expect((entry.html.match(/<h3/gi) ?? []).length).toBeGreaterThanOrEqual(30);
    const inv = buildSourceInventory(entry.html, "https://mudwtr.com/", "");
    // No cart form in the static HTML → the inventory proves no
    // buy box, and the HTML path still assembles a multi-module
    // page (FAQ + intro at minimum) with its media read.
    expect(inv.sections).not.toContain("product_details");
    expect(entry.draft.detectedSections.length).toBeGreaterThan(1);
    expect(entry.draft.images.length).toBeGreaterThan(0);
    expect(entry.draft.videoPlayers.length).toBeGreaterThan(0);
  });
});
