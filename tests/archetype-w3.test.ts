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
    expect(cov.score.tier1).toBeGreaterThanOrEqual(4);
    expect(cov.score.nativePct).toBeGreaterThanOrEqual(31);
    expect(r.draft.detectedSections).toContain("trust_marquee");
    const marqueeClaims = (cov.assignments ?? []).filter(
      (a: { by?: string; tier?: number }) =>
        a.by === "trust_marquee" && a.tier === 1,
    );
    expect(marqueeClaims.length).toBeGreaterThanOrEqual(1);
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
    expect(cov.score.total).toBe(41);
    expect(cov.score.tier1).toBe(32);
    expect(cov.score.nativePct).toBe(78);
  });
});
