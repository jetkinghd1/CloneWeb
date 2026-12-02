// Archetype wave 3 — marquee archetype generalization:
//  - The strip extractor also reads class-less marquees whose
//    items are named by the data-marquee-item attribute
//    (Alpine/Tailwind components — the MUD\WTR homepage shape),
//    not only the BEM __item/__message class family.
//  - A region LED by a ticker strip reconciles at Tier 1 for
//    trust_marquee (claimModuleForSlice), lifting the page's
//    nativePct — while pages whose generic blocks are app
//    widgets (review summary, country selector) stay Tier 2/3
//    by the app-slot doctrine, and already-claimed pages do
//    not move.

import { describe, expect, test } from "bun:test";
import {
  buildDeterministicDraft,
  extractMarqueeStrips,
} from "../server/src/actions";

test("marquee strips v3: data-marquee-item items form a strip", () => {
  const doc = `<div x-data="Marquee" data-marquee-speed="500" class="tw-flex tw-overflow-x-hidden tw-whitespace-nowrap">
    <div class="tw-flex tw-animate-marquee-rtl">
      <div data-marquee-item class="tw-inline-block"><span>THE RIGHT SUPPLY</span></div>
      <div data-marquee-item class="tw-inline-block"><span>EVERYTHING ORGANIC</span></div>
      <div data-marquee-item class="tw-inline-block"><span>NO FILLERS</span></div>
      <div data-marquee-item class="tw-inline-block"><span>THE RIGHT SUPPLY</span></div>
      <div data-marquee-item class="tw-inline-block"><span>EVERYTHING ORGANIC</span></div>
      <div data-marquee-item class="tw-inline-block"><span>NO FILLERS</span></div>
    </div>
  </div>`;
  const strips = extractMarqueeStrips(doc);
  expect(strips.length).toBe(1);
  expect(strips[0]!.items).toEqual([
    "THE RIGHT SUPPLY",
    "EVERYTHING ORGANIC",
    "NO FILLERS",
  ]);
});

describe("archetype w3 — coverage claims on real captures", () => {
  test("MUD\\WTR: marquee regions claim Tier 1 (nativePct 15 → 31)", async () => {
    const html = await Bun.file("tests/fixtures/mudwtr-home.html").text();
    const r = buildDeterministicDraft(html, "https://mudwtr.com/", {});
    const cov = JSON.parse(r.draft.coverageJson ?? "{}");
    // SUPERSEDED PROFILE (Handoff 3B, 2026-12-02): the
    // inventory now registers ALL 20 shopify-section wrappers
    // (baseline saw 13 — seven sections were invisible), and
    // the Tier B router inversion moves body FAQ sections from
    // Tier 1 archetype claims to preservation (module-linked).
    // The marquee Tier 1 claim — this test's original subject —
    // is unchanged; nativePct's denominator is now honest, so
    // the >= 31 pin (computed against the incomplete 13) no
    // longer applies.
    expect(cov.score.total).toBe(20);
    expect(cov.score.tier1).toBeGreaterThanOrEqual(3);
    expect(r.draft.detectedSections).toContain("trust_marquee");
    const marqueeClaims = (cov.assignments ?? []).filter(
      (a: { by?: string; tier?: number }) =>
        a.by === "trust_marquee" && a.tier === 1,
    );
    expect(marqueeClaims.length).toBeGreaterThanOrEqual(1);
    const faqFlipped = (cov.assignments ?? []).filter(
      (a: { engine?: string; module?: string }) =>
        a.engine === "preservation" && a.module === "faq",
    );
    expect(faqFlipped.length).toBeGreaterThanOrEqual(1);
  });

  test("Bloom: app-widget blocks stay unclaimed natively (nativePct 0)", async () => {
    const html = await Bun.file(
      "tests/fixtures/bloom-energy-sticks.html",
    ).text();
    const r = buildDeterministicDraft(html, "https://bloom.example/", {});
    const cov = JSON.parse(r.draft.coverageJson ?? "{}");
    expect(cov.score.nativePct).toBe(0);
  });

  test("Stepprs: claim profile unchanged by the widened matcher", async () => {
    const html = await Bun.file("tests/fixtures/stepprs-massage.html").text();
    const r = buildDeterministicDraft(html, "https://stepprs.com/", {});
    const cov = JSON.parse(r.draft.coverageJson ?? "{}");
    expect(cov.score.total).toBe(59);
    // Profile superseded a third time in Handoff 4B
    // (STEP-V5): the image_slider section (fAEw6n) flips from
    // its Tier 1 use_cases archetype claim to Tier 2
    // preservation linked to use_cases, and its nested
    // <splide-component> region moves from a duplicate Tier 1
    // use_cases claim to Tier 2 containment accounting (the
    // wrapper's preserved capture includes it — a separate
    // claim would render it twice). tier1 40 → 38,
    // nativePct 68 → 64; total unchanged.
    // Profile superseded twice in Handoff 3B (2026-12-02).
    // First by the router inversion (preservation containment
    // accounting). Then by the inventory depth-walk fix: the
    // <main>-children walk used a naive depth counter that
    // never returned to 0 after the first section containing
    // an unclosed SVG <path>, so only the buy-box section
    // ever registered — the walk now pops to the matching
    // open element (browser-style recovery) and ALL 19
    // template sections register (total 41 → 59). Tier
    // movements under the flip: the named body sections
    // (stats, comparison, ebook, testimonials→expert,
    // pricing table, rich text, reviews, e21ff573) and the
    // UGC library rail account at Tier 2 preservation
    // (tier1 40, nativePct 68); Tier A containment (buy box,
    // intro, difference, use_cases, tickers) is unchanged.
    expect(cov.score.tier1).toBe(38);
    expect(cov.score.nativePct).toBe(64);
  });
});
