// Tier B — Scoped Section Preservation (Reset Phase 2, Handoff
// 2A). The engine's counterfactuals: distilled CSS carries the
// SOURCE's values (mutate the fixture → the output mutates);
// reveal traps render visible; parameterization respects the
// Shopify 25-setting cap; repeating groups become blocks.

import { describe, expect, test } from "bun:test";
import {
  buildPreservedSection,
  distillSectionCss,
  parseHtml,
  MAX_SECTION_SETTINGS,
} from "../server/src/preservation";

const SECTION_HTML = `
<section class="intro-wrap">
  <div class="intro-grid">
    <div class="intro-media"><img src="https://cdn.example.com/hero.jpg" alt="Hero"></div>
    <div class="intro-copy">
      <h2 class="intro-title">Walk lighter every day</h2>
      <p class="intro-text">A short paragraph that describes the product benefit in plain words for shoppers.</p>
      <a class="intro-cta" href="/products/x">Shop now</a>
    </div>
  </div>
</section>`;

const PAGE_CSS = `
  body { margin: 0; }
  .site-header { background: #111111; }
  .intro-wrap { background: #faf7f2; }
  .intro-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; padding: 48px; }
  .intro-title { color: #e4571d; font-size: 32px; }
  .intro-text { color: #e4571d; line-height: 1.6; }
  .intro-cta { background: #e4571d; color: #ffffff; }
  .unrelated-widget { color: #00ff00; }
  @keyframes fadeUp { from { opacity: 0; } to { opacity: 1; } }
  .intro-copy { animation: fadeUp 0.8s ease both; }
  @media (max-width: 749px) { .intro-grid { grid-template-columns: 1fr; } .other { color: red; } }
`;

describe("Tier B distillation", () => {
  test("keeps only section rules, scoped, with keyframes namespaced", () => {
    const root = parseHtml(SECTION_HTML);
    const { css } = distillSectionCss([PAGE_CSS], root, "sec-intro");
    expect(css).toContain("#csp-sec-sec-intro .intro-grid");
    expect(css).toContain("grid-template-columns: 1fr 1fr");
    expect(css).not.toContain(".site-header");
    expect(css).not.toContain(".unrelated-widget");
    expect(css).not.toContain("body {");
    expect(css).toContain("@keyframes fadeUp__secintro");
    expect(css).toContain("animation: fadeUp__secintro");
    // @media wrapper survives with only the matching inner rule
    expect(css).toContain("@media (max-width: 749px)");
    expect(css).not.toContain(".other");
  });

  test("(b) COUNTERFACTUAL: mutating the source CSS mutates the distilled CSS", () => {
    const root = parseHtml(SECTION_HTML);
    const mutated = PAGE_CSS.replace("padding: 48px", "padding: 13px").replaceAll("#e4571d", "#0055ff");
    const { css } = distillSectionCss([mutated], root, "sec-intro");
    expect(css).toContain("padding: 13px");
    expect(css).toContain("#0055ff");
    expect(css).not.toContain("48px");
    expect(css).not.toContain("#e4571d");
  });

  test("(c) reveal traps are neutralized and recorded", () => {
    const trapped = `
      <section class="story" data-aos="fade-up">
        <h2 class="story-title">Our story</h2>
        <p class="story-text" style="opacity: 0">Some story text that must be visible in the clone render.</p>
      </section>`;
    const trapCss = `
      .story { opacity: 0; transform: translateY(120px); }
      .story-title { visibility: hidden; }
      .story-text { color: #222222; }
    `;
    const data = buildPreservedSection({
      sectionId: "sec-story",
      rawHtml: trapped,
      sourceOrigin: "https://shop.example.com",
      cssTexts: [trapCss],
    });
    expect(data.css).not.toMatch(/opacity\s*:\s*0(\.0+)?\s*;/);
    expect(data.css).not.toContain("visibility: hidden");
    expect(data.css).not.toContain("translateY(120px)");
    expect(data.html).not.toContain("opacity: 0");
    expect(data.html).not.toContain("data-aos");
    const neutralized = data.animations.filter((a) => a.action === "neutralized");
    expect(neutralized.length).toBeGreaterThanOrEqual(3);
    expect(neutralized.some((a) => a.trigger === "scroll-reveal")).toBe(true);
  });
});

describe("Tier B parameterization", () => {
  test("leaves become settings; placeholders land in html + css; cap respected", () => {
    const data = buildPreservedSection({
      sectionId: "sec-intro",
      rawHtml: SECTION_HTML,
      sourceOrigin: "https://shop.example.com",
      cssTexts: [PAGE_CSS],
    });
    const types = data.settings.map((s) => s.type);
    expect(types).toContain("text"); // heading + paragraph
    expect(types).toContain("image_picker");
    expect(types).toContain("url");
    expect(types).toContain("color");
    expect(data.settings.length).toBeLessThanOrEqual(MAX_SECTION_SETTINGS);
    const colorSetting = data.settings.find((s) => s.type === "color");
    expect(colorSetting?.value).toBe("#e4571d");
    expect(data.css).toContain(`[[csp-set:${colorSetting!.id}]]`);
    expect(data.html).toContain("[[csp-set:");
    // the heading text survives as a setting value, verbatim
    expect(data.settings.some((s) => s.value === "Walk lighter every day")).toBe(true);
  });

  test("repeating uniform groups become a block group", () => {
    const cards = `
      <section class="perks">
        <div class="perk-list">
          ${[1, 2, 3, 4].map((i) => `<div class="perk-card"><h3>Perk number ${i} heading</h3><p>Perk ${i} description text here.</p></div>`).join("")}
        </div>
      </section>`;
    const data = buildPreservedSection({
      sectionId: "sec-perks",
      rawHtml: cards,
      sourceOrigin: "https://shop.example.com",
      cssTexts: [".perk-card { padding: 12px; } .perk-list { display: flex; }"],
    });
    expect(data.blocks.length).toBe(1);
    expect(data.blocks[0]!.items.length).toBe(4);
    expect(data.blocks[0]!.itemHtml).toContain("[[csp-block:");
    expect(data.html).toContain('data-csp-blocks="items"');
    expect(data.blocks[0]!.items[2]!.values.item_1).toContain("Perk number 3");
  });

  test("sanitize strips scripts, iframes and source-domain links", () => {
    const dirty = `
      <section class="x"><script>alert(1)</script>
      <iframe src="https://evil.example.com"></iframe>
      <a href="https://shop.example.com/collections/all">All</a>
      <p onclick="hack()">Text that is long enough to parameterize fully.</p></section>`;
    const data = buildPreservedSection({
      sectionId: "sec-x",
      rawHtml: dirty,
      sourceOrigin: "https://shop.example.com",
      cssTexts: [".x { color: #123456; } .x { background: #123456; }"],
    });
    expect(data.html).not.toContain("<script");
    expect(data.html).not.toContain("<iframe");
    expect(data.html).not.toContain("onclick");
    expect(data.html).not.toContain("shop.example.com/collections");
  });
});

import { buildDeterministicDraft } from "../server/src/actions";
import { blankForm } from "../client/src/clone-shared";
import {
  buildShopifyProject,
  validateShopifyProject,
} from "../client/src/shopify-export";
import { modulesFromDetected } from "../client/src/clone-shared";
import { genericBlocksHtml } from "../client/src/export";

const STORY_PAGE = `<!doctype html><html><head><title>Story page</title></head>
<body><main>
<section class="hero"><h2>Welcome to our store</h2><p>Intro copy that stays a generic capture here.</p></section>
<section class="press">
  <p class="press-note">As featured in fine publications</p>
  <div class="press-grid">
    <img src="https://cdn.example.com/logo-a.png" alt="A">
    <img src="https://cdn.example.com/logo-b.png" alt="B">
    <img src="https://cdn.example.com/logo-c.png" alt="C">
    <img src="https://cdn.example.com/logo-d.png" alt="D">
  </div>
</section>
</main></body></html>`;

const WORKSHOP_CSS = `
  .press-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 32px; }
  .press-note { text-align: center; }
`;

describe("Tier B engine selection (builder level)", () => {
  test("stylesheet-complete input preserves the unclaimed section and records the engine", () => {
    const { draft } = buildDeterministicDraft(STORY_PAGE, "https://shop.example.com/products/x", {
      stylesheets: [{ url: "https://shop.example.com/theme.css", css: WORKSHOP_CSS }],
      stylesheetComplete: true,
    });
    expect(draft.preservedSections.length).toBeGreaterThanOrEqual(1);
    const p = draft.preservedSections[0]!;
    expect(p.css).toContain("grid-template-columns: repeat(4, 1fr)");
    expect(p.css).toContain(`#csp-sec-${p.id}`);
    const coverage = JSON.parse(draft.coverageJson) as {
      assignments: { regionId: string; engine?: string }[];
    };
    expect(
      coverage.assignments.some(
        (a) => a.regionId === p.regionId && a.engine === "preservation",
      ),
    ).toBe(true);
  });

  test("no stylesheet input + no inline styles → generic fallback, never preservation", () => {
    const { draft } = buildDeterministicDraft(STORY_PAGE, "https://shop.example.com/products/x");
    expect(draft.preservedSections.length).toBe(0);
  });
});

describe("Tier B surfaces", () => {
  function formWithPreserved() {
    const { draft } = buildDeterministicDraft(STORY_PAGE, "https://shop.example.com/products/x", {
      stylesheets: [{ url: "https://shop.example.com/theme.css", css: WORKSHOP_CSS }],
      stylesheetComplete: true,
    });
    const form = blankForm();
    form.preservedSections = draft.preservedSections;
    form.detectedSections = ["generic_block"];
    return form;
  }

  test("standalone render carries the scoped CSS + substituted values", () => {
    const form = formWithPreserved();
    const html = genericBlocksHtml(form);
    expect(html).toContain("data-preserved-section=");
    expect(html).toContain("grid-template-columns: repeat(4, 1fr)");
    expect(html).toContain("As featured in fine publications");
    expect(html).not.toContain("[[csp-set:");
  });

  test("(a) exported preserved section is a real .liquid file whose schema validates", () => {
    const form = formWithPreserved();
    const modules = modulesFromDetected(["generic_block"]);
    const project = buildShopifyProject(form, modules, {});
    const liquidFile = project.files.find((f) =>
      f.path.startsWith("sections/csp-"),
    );
    expect(liquidFile).toBeDefined();
    expect(liquidFile!.content).toContain("{% schema %}");
    expect(liquidFile!.content).toContain("grid-template-columns: repeat(4, 1fr)");
    expect(liquidFile!.content).toContain("{{ section.settings.");
    const schemaMatch = liquidFile!.content.match(
      /\{%\s*schema\s*%\}([\s\S]*?)\{%\s*endschema\s*%\}/,
    );
    const schema = JSON.parse(schemaMatch![1]!) as {
      settings: { id: string; type: string }[];
    };
    expect(schema.settings.length).toBeLessThanOrEqual(25);
    expect(schema.settings.length).toBeGreaterThan(0);
    const verdict = validateShopifyProject(project);
    expect(verdict.errors).toEqual([]);
  });
});

describe("audio rule (Directive 2)", () => {
  test("the transcode path strips audio ONLY for ambient loops", () => {
    const { readFileSync } = require("node:fs");
    const src = readFileSync(
      new URL("../server/src/privileged.ts", import.meta.url),
      "utf8",
    );
    const anFlags = src.match(/"-an"/g) ?? [];
    expect(anFlags.length).toBeGreaterThanOrEqual(1);
    // Every -an occurrence must sit inside the ambient-kind branch.
    for (const m of src.matchAll(/"-an"/g)) {
      const before = src.slice(Math.max(0, m.index! - 120), m.index!);
      expect(before).toContain('kind === "ambient"');
    }
    expect(src).toContain('"-c:a", "aac"');
  });
});
