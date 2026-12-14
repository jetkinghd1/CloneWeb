#!/usr/bin/env bun
// scripts/capture-fixtures.mjs
// Helper to capture new fixture stores via Chrome Companion
// Run this MANUALLY when you want to add new test stores

import { existsSync, mkdirSync, writeFileSync, readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = join(__dirname, "..");
const FIXTURES_DIR = join(ROOT, "tests", "fixtures");

mkdirSync(FIXTURES_DIR, { recursive: true });

// ============================================================================
// Target Stores for Fixture Expansion
// ============================================================================

const TARGET_STORES = [
  {
    id: "pagefly-demo",
    name: "PageFly Demo Store",
    url: "https://pagefly-demo.myshopify.com/products/demo-product",
    type: "pagefly",
    priority: 1,
    notes: "Official PageFly demo — captures pf-* custom elements, section structure",
  },
  {
    id: "gempages-demo",
    name: "GemPages Demo Store",
    url: "https://gempages-demo.myshopify.com/products/demo-product",
    type: "gempages",
    priority: 1,
    notes: "Official GemPages demo — captures gem-* elements, grid system",
  },
  {
    id: "shogun-demo",
    name: "Shogun Demo Store",
    url: "https://shogun-demo.myshopify.com/products/demo-product",
    type: "shogun",
    priority: 2,
    notes: "Shogun page builder — custom elements, lazy-load patterns",
  },
  {
    id: "sticky-atc-store",
    name: "Store with Sticky ATC + Countdown",
    url: "https://example-sticky.myshopify.com/products/demo",
    type: "custom",
    priority: 1,
    notes: "Tests sticky add-to-cart bar + countdown app block interaction",
  },
  {
    id: "variant-swatches-store",
    name: "Complex Variant Picker (Swatches + Dropdown)",
    url: "https://example-variants.myshopify.com/products/demo",
    type: "custom",
    priority: 2,
    notes: "Color swatches, size dropdown, radio buttons — tests all picker types",
  },
  {
    id: "lazy-load-store",
    name: "Heavy Lazy-Load Page",
    url: "https://example-lazy.myshopify.com/products/demo",
    type: "custom",
    priority: 2,
    notes: "Native loading=lazy + IntersectionObserver data-src — tests scroll capture",
  },
  {
    id: "popup-heavy-store",
    name: "Popup/Modal Heavy Store",
    url: "https://example-popups.myshopify.com/products/demo",
    type: "custom",
    priority: 3,
    notes: "Size chart modal, video popup, age gate, newsletter popup — tests dialog detection",
  },
];

// ============================================================================
// Capture Instructions
// ============================================================================

function printInstructions() {
  console.log(`
╔═══════════════════════════════════════════════════════════════════════════╗
║           @CloneWeb — Fixture Capture Instructions                        ║
╠═══════════════════════════════════════════════════════════════════════════╣
║                                                                           ║
║  This script lists TARGET STORES for expanding the test fixture library. ║
║  Capture is done MANUALLY via Chrome Companion (not automated).           ║
║                                                                           ║
║  STEPS TO CAPTURE A NEW FIXTURE:                                         ║
║                                                                           ║
║  1. Start the app:     bun run start                                     ║
║  2. Open Chrome + Companion extension (v1.15.0+)                         ║
║  3. Navigate to the target store URL                                     ║
║  4. Click Companion "Capture" — wait for full scroll + fonts.ready       ║
║  5. In app UI: "Save as Fixture" → enter fixture ID (e.g., pagefly-demo) ║
║  6. Files saved to: tests/fixtures/<id>.html + <id>.json                 ║
║                                                                           ║
║  TARGET STORES (priority order):                                         ║
║  ${TARGET_STORES.map(s => `  [P${s.priority}] ${s.id} (${s.type}) — ${s.name}`).join("\n  ")}
║                                                                           ║
║  AFTER CAPTURE:                                                          ║
║  - Run: bun scripts/overnight-test.mjs                                   ║
║  - Or add to FIXTURES array in overnight-test.mjs                        ║
║                                                                           ║
╚═══════════════════════════════════════════════════════════════════════════╝
  `);
}

printInstructions();

// Write target list as JSON for reference
const targetPath = join(FIXTURES_DIR, "TARGET_STORES.json");
writeFileSync(targetPath, JSON.stringify(TARGET_STORES, null, 2));
console.log(`\n📝 Target list written to: ${targetPath}`);