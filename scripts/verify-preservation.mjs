// Tier B preservation gate (Reset Phase 2, Handoff 2A).
//
// Proves on REAL rendered output:
//  1. The stored Stepprs fixture, analyzed deterministically,
//     yields preserved sections (inline-style basis) that reach
//     the standalone package with their scoped CSS.
//  2. (d) A preserved two-column split section — the report-128
//     intro geometry case — renders TWO columns on the standalone
//     surface (the archetype re-compile rendered one).
//  3. (c) A preserved section authored with scroll-reveal traps
//     (opacity:0 + translate + data-aos) renders VISIBLE.
// Exit paths all close the browser/server and process.exit.

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { chromium } from "playwright";
import { buildDeterministicDraft } from "../server/src/actions.ts";
import { buildPreservedSection } from "../server/src/preservation.ts";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
} from "../client/src/clone-shared.ts";
import { buildLocalPreviewFiles } from "../client/src/shopify-export.ts";
import { preservedSectionHtml } from "../client/src/export.ts";

const root = join(import.meta.dir, "..");
let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

const PNG_1PX = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
);
async function mediaFetcher() {
  return PNG_1PX;
}

// ---------- 1. Stepprs fixture → preserved sections in the package
const fixtureHtml = readFileSync(
  join(root, "tests/fixtures/stepprs-massage.html"),
  "utf8",
);
const { draft } = buildDeterministicDraft(
  fixtureHtml,
  "https://stepprs.com/products/massage",
  {},
);
check(
  "Stepprs fixture yields preserved sections",
  draft.preservedSections.length >= 1,
  `${draft.preservedSections.length} preserved`,
);
const coverage = JSON.parse(draft.coverageJson);
check(
  "coverage records the preservation engine",
  coverage.assignments.some((a) => a.engine === "preservation"),
);
const form = applyDraft(blankForm(), draft, "https://stepprs.com/products/massage");
const modules = modulesFromDetected(draft.detectedSections);
const built = await buildLocalPreviewFiles(
  form,
  modules,
  { showImageFrames: false, showVideoFrame: false },
  { sourceUrl: "https://stepprs.com/products/massage" },
  mediaFetcher,
);
if (!built.ok) {
  console.error("package build failed:", built.errors.join("; "));
  process.exit(1);
}
const indexFile = built.files.find((f) => f.path === "index.html");
const indexHtml = indexFile
  ? new TextDecoder().decode(indexFile.data)
  : "";
check(
  "standalone package carries preserved sections with scoped CSS",
  indexHtml.includes("data-preserved-section=") &&
    indexHtml.includes("#csp-sec-"),
);

// ---------- browser for the geometry + visibility cases
const browser = await chromium.launch();
try {
  // ---------- 2. (d) two-column preserved split section
  const intro = buildPreservedSection({
    sectionId: "sec-intro",
    rawHtml: `
      <section class="intro-wrap"><div class="intro-grid">
        <div class="intro-media"><img src="https://cdn.example.com/hero.jpg" alt="Hero"></div>
        <div class="intro-copy"><h2>Walk lighter every day</h2>
        <p>A short paragraph that describes the product benefit in plain words for shoppers.</p></div>
      </div></section>`,
    sourceOrigin: "https://shop.example.com",
    cssTexts: [
      ".intro-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; } .intro-media img { width: 100%; }",
    ],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.setContent(
    `<!doctype html><html><body style="margin:0">${preservedSectionHtml({
      id: "sec-intro",
      regionId: "region-intro",
      label: "section.intro-wrap",
      order: 1,
      basis: "inline_style",
      html: intro.html,
      css: intro.css,
      settings: intro.settings,
      blocks: intro.blocks,
      animations: [],
    })}</body></html>`,
  );
  const cols = await page.evaluate(() => {
    const grid = document.querySelector(".intro-grid");
    if (!grid) return null;
    const kids = [...grid.children].map((k) => {
      const r = k.getBoundingClientRect();
      return { x: Math.round(r.x), w: Math.round(r.width) };
    });
    return kids;
  });
  check(
    "(d) preserved intro renders two columns",
    !!cols && cols.length >= 2 && Math.abs(cols[0].x - cols[1].x) > 100,
    JSON.stringify(cols),
  );

  // ---------- 3. (c) reveal-trap section renders visible
  const trapped = buildPreservedSection({
    sectionId: "sec-story",
    rawHtml: `
      <section class="story" data-aos="fade-up">
        <h2 class="story-title">Our story</h2>
        <p class="story-text" style="opacity: 0">Some story text that must be visible in the clone render.</p>
      </section>`,
    sourceOrigin: "https://shop.example.com",
    cssTexts: [
      ".story { opacity: 0; transform: translateY(120px); } .story-title { visibility: hidden; }",
    ],
  });
  await page.setContent(
    `<!doctype html><html><body style="margin:0">${preservedSectionHtml({
      id: "sec-story",
      regionId: "region-story",
      label: "section.story",
      order: 1,
      basis: "inline_style",
      html: trapped.html,
      css: trapped.css,
      settings: trapped.settings,
      blocks: trapped.blocks,
      animations: [],
    })}</body></html>`,
  );
  const vis = await page.evaluate(() => {
    const el = document.querySelector(".story");
    if (!el) return null;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return { opacity: cs.opacity, visibility: cs.visibility, h: r.height };
  });
  check(
    "(c) reveal-trapped preserved section renders visible",
    !!vis && vis.opacity !== "0" && vis.visibility !== "hidden" && vis.h > 0,
    JSON.stringify(vis),
  );
  await page.close();
} finally {
  await browser.close();
}

console.log(
  failures === 0
    ? "PRESERVATION GATE: PASS"
    : `PRESERVATION GATE: FAIL (${failures})`,
);
process.exit(failures === 0 ? 0 : 1);
