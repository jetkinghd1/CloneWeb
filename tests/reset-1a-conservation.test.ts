// Architectural Reset P1.4 (2026-12-02) — Conservation-of-Mass.
//
// The Steppillow class: a draft scoring 92/100 while silently
// missing the source's entire lower half. These tests pin the
// fail-closed gate (Directive 3.3): detector-independent source
// totals vs the FINAL draft — any unaccounted region, word
// ratio < 0.80, or media ratio < 0.85 caps the score at 55 and
// names the missing regions; a complete draft passes uncapped.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  applyConservationGate,
  buildDeterministicDraft,
  computeSourceMassFromHtml,
  evaluateConservation,
  sourceMassFromManifest,
  type AnalysisDiff,
  type FormDraft,
  type SourceMass,
} from "../server/src/actions";

const CLOUDSOLE_HTML = readFileSync(
  "tests/fixtures/cloudsole-insoles.html",
  "utf8",
);
const CLOUDSOLE_URL =
  "https://shopcloudsole.com/products/cloudsole-insoles";

function cloudsoleDraft(): FormDraft {
  return buildDeterministicDraft(CLOUDSOLE_HTML, CLOUDSOLE_URL, {})
    .draft;
}

function gate(score: number): AnalysisDiff {
  return { rounds: 1, score, items: [] };
}

describe("Reset P1.4 — source totals", () => {
  test("structural totals from raw HTML: regions + words + media counted independently of classifiers", () => {
    const mass = computeSourceMassFromHtml(CLOUDSOLE_HTML, CLOUDSOLE_URL);
    expect(mass.origin).toBe("html");
    expect(mass.regionIds.length).toBeGreaterThan(3);
    expect(mass.wordMass).toBeGreaterThan(200);
    expect(mass.mediaMass).toBeGreaterThan(3);
    // Static HTML cannot measure span — honestly null, and
    // the span check is skipped (never silently passed).
    expect(mass.spanY).toBeNull();
  });

  test("manifest totals are validated + preferred shape", () => {
    const m = sourceMassFromManifest({
      regionIds: ["#a", "section.b"],
      wordMass: 900,
      mediaMass: 12,
      spanY: 4200,
    });
    expect(m?.origin).toBe("manifest");
    expect(m?.spanY).toBe(4200);
    expect(sourceMassFromManifest(null)).toBeNull();
    expect(sourceMassFromManifest({ wordMass: "x" })).toBeNull();
  });
});

describe("Reset P1.4 — fail-closed evaluation", () => {
  test("counterfactual (b): a draft missing the source's lower-half regions caps at 55 + partial-forcing critical", () => {
    const draft = cloudsoleDraft();
    const mass = computeSourceMassFromHtml(CLOUDSOLE_HTML, CLOUDSOLE_URL);
    // Simulate the Steppillow loss: the lower half of the
    // source regions unaccounted + the draft's copy/media
    // gutted to match (word/media ratios collapse too).
    const lowerHalf = mass.regionIds.slice(
      Math.floor(mass.regionIds.length / 2),
    );
    expect(lowerHalf.length).toBeGreaterThan(0);
    const gutted = {
      ...draft,
      genericBlocks: [],
      images: [],
      videos: [],
      ugcImages: [],
      colorGallery: [],
    } as FormDraft;
    const g = gate(92);
    const verdict = applyConservationGate(gutted, g, mass, lowerHalf);
    expect(verdict.ok).toBe(false);
    expect(verdict.missingRegions).toEqual(lowerHalf);
    expect(g.score).toBe(55);
    const item = g.items.find((i) => i.code === "conservation_mass_fail");
    expect(item?.level).toBe("critical");
    // The missing regions are NAMED in the persisted record.
    const persisted = JSON.parse(gutted.sourceMassJson) as {
      missingRegions: string[];
      capped: boolean;
    };
    expect(persisted.capped).toBe(true);
    expect(persisted.missingRegions).toEqual(lowerHalf);
    expect(item!.message).toContain(lowerHalf[0]!);
    // Build 61: explicit timeout — this test builds a full
    // production draft (cloudsoleDraft) and crossed bun's
    // 5s default under full-suite load (chain run 3:
    // 5853ms vs 2322ms in run 1; passes standalone). The
    // repo's heavy production-path tests carry explicit
    // timeouts for exactly this class.
  }, 120_000);

  test("word-mass collapse alone (all regions 'accounted') still caps", () => {
    const draft = cloudsoleDraft();
    const mass: SourceMass = {
      regionIds: ["#only-region"],
      wordMass: 100_000,
      mediaMass: 0,
      spanY: null,
      origin: "manifest",
    };
    const verdict = evaluateConservation(draft, mass, []);
    expect(verdict.ok).toBe(false);
    expect(verdict.wordRatio).toBeLessThan(0.8);
    expect(verdict.missingRegions).toEqual([]);
  });

  test("a complete draft passes uncapped and records its ratios", () => {
    const draft = cloudsoleDraft();
    const mass = computeSourceMassFromHtml(CLOUDSOLE_HTML, CLOUDSOLE_URL);
    const g = gate(92);
    const verdict = applyConservationGate(draft, g, mass, []);
    // The deterministic CloudSole draft accounts its regions
    // and carries the page's copy/media — no cap.
    expect(verdict.ok).toBe(true);
    expect(g.score).toBe(92);
    expect(
      g.items.some((i) => i.code === "conservation_mass_fail"),
    ).toBe(false);
    const persisted = JSON.parse(draft.sourceMassJson) as {
      capped: boolean;
      ratios: { words: number; media: number };
    };
    expect(persisted.capped).toBe(false);
    expect(persisted.ratios.words).toBeGreaterThanOrEqual(0.8);
  });
});
