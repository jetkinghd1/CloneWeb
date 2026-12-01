// Archetype wave 4 — commerce layer, bundle detection:
// the app-config cue. Quantity-break apps declare each tier's
// selection model as data attributes (quantity + machine price)
// inside the tier card's subtree, while the click wiring stays
// JS. That declaration is Tier 1 platform evidence and fills
// the selection-evidence slot (+20) — FeetyFirst's bundle goes
// 55 → 75, meeting the plan's ≥0.75 commerce-claim threshold,
// with its tiers byte-identical. The render tier stays 2
// (static fallback) on the raw-capture path: Tier 1 ALSO needs
// the widget's design tokens resolved, and those live in the
// app's external stylesheet, which only the production path
// supplies. [SUPERSEDED 2026-12-01, bench round Mục 6: the
// premise was falsified for this page — the widget's tokens
// live in its OWN inline token block (role-named custom
// properties: --<app>-selected-tier-border, --<app>-radio-
// color, …), which accentFromCss now reads by consensus, so
// the tokens resolve on the raw-capture path too and the
// model renders Tier 1 with reason preset_match. The test
// below pins the new, measured outcome.] Two wider bonus
// changes (member-class construct
// bonus, singular quantity-break regex) were tried and REVERTED
// in this wave: they flipped Pass A's winner-take-all candidate
// selection to a looser cluster that scraped worse — a scoring
// cue must be validated against candidate selection, not only
// against the target page's final score.

import { expect, test } from "bun:test";
import {
  detectBundle,
  scoreBundleCandidates,
} from "../client/src/modules/bundle/detect";

test("feetyfirst bundle: app-config cue lifts confidence 55 → 75, tiers intact", async () => {
  const html = await Bun.file(
    "tests/fixtures/feetyfirst-cloud-insoles.html",
  ).text();
  const cand = scoreBundleCandidates(html);
  expect(cand?.appConfigCue).toBe(true);
  expect(cand?.confidence).toBe(75);
  const model = detectBundle({
    html,
    sourceUrl: "https://feetyfirst.com/products/cloud-insoles",
  });
  expect(model?.detection_confidence).toBe(75);
  expect(model?.tiers.map((t) => t.title)).toEqual([
    "Starter",
    "Value Pack",
    "Multi-Shoe Pack",
  ]);
  // Tier 1 + preset_match since the bench round's Mục 6 fix
  // (see the header note): the accent resolves from the
  // widget's inline role-named token block (#20414f), so the
  // static-fallback tier no longer applies to this page.
  expect(model?.renderTier).toBe(1);
  expect(model?.diagnostics.reason).toBe("preset_match");
  expect(model?.tokens.accent.toLowerCase()).toBe("#20414f");
  expect(model?.diagnostics.tokenSource).toBe("inline_css");
});

test("app-config cue: synthetic app-declared tiers score the selection slot", () => {
  const doc = `<form action="/cart/add" method="post">
    <div class="tiers">
      <div class="card"><div class="tier simple-quantity-break" data-quantity="1" data-bundle-cents="1000" data-tpl-title="One">Buy 1 — $10.00</div></div>
      <div class="card"><div class="tier simple-quantity-break" data-quantity="2" data-bundle-cents="1800" data-tpl-title="Two">Buy 2 — $18.00 Save 10%</div></div>
      <div class="card"><div class="tier simple-quantity-break" data-quantity="3" data-bundle-cents="2400" data-tpl-title="Three">Buy 3 — $24.00 Save 20%</div></div>
    </div>
    <button name="add">Add to Cart</button>
  </form>`;
  const cand = scoreBundleCandidates(doc);
  expect(cand?.appConfigCue).toBe(true);
  expect(cand?.confidence).toBeGreaterThanOrEqual(75);
});

test("app-config cue: plain priced cards without data-config do not gain the slot", () => {
  const doc = `<form action="/cart/add" method="post">
    <div class="tiers">
      <div class="card">Buy 1 — $10.00</div>
      <div class="card">Buy 2 — $18.00 Save 10%</div>
      <div class="card">Buy 3 — $24.00 Save 20%</div>
    </div>
    <button name="add">Add to Cart</button>
  </form>`;
  const cand = scoreBundleCandidates(doc);
  expect(cand?.appConfigCue).toBe(false);
  expect(cand?.confidence).toBeLessThan(75);
});
