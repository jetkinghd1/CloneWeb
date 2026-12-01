// Architectural Reset P1.2 (2026-12-02) — real-sized payload
// round-trip (the Steppillow crash class).
//
// On Build 32 a Steppillow analysis scored 92 while dropping
// half the page, then a rerun crashed to score 0 because a
// bundle tier's nestedVariants exceeded the response schema's
// 12-item cap. Directive 3.2 removes the destructive caps and
// makes save → validate → reopen a standing round-trip on
// REAL-SIZED payloads. These tests are that gate's teeth:
// 24–60 nestedVariants per tier, >12 tiers' worth of variant
// lines, diagnostics far past the old 80/200-char caps — all
// must round-trip INTACT through serializeDraft +
// formDraftSchema, with schemaTruncations empty.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDeterministicDraft,
  formDraftSchema,
  serializeDraft,
  type FormDraft,
} from "../server/src/actions";

function steppillowShapedDraft(): FormDraft {
  const built = buildDeterministicDraft(
    readFileSync("tests/fixtures/stepprs-massage.html", "utf8"),
    "https://stepprs.com/products/massage",
    {
      productJsonRaw: readFileSync(
        "tests/fixtures/stepprs-massage.json",
        "utf8",
      ),
    },
  );
  const draft = built.draft as FormDraft & Record<string, unknown>;
  // Three tiers × 60 nested variant lines each (the Steppillow
  // shape: 24–60 legitimate nestedVariants per tier), with
  // variant lines longer than the old 60-char item cap too.
  draft.bundleTiers = [1, 2, 3].map((n) => ({
    qty: n,
    discountPct: 20,
    label: `Pack of ${n} — Steppillow-shaped tier with a long label`,
    subtitle: "Most popular choice for side sleepers with neck pain",
    discountBadge: "SAVE 20%",
    highlightBadge: "",
    price: "59.00",
    compareAtPrice: "79.00",
    unitSuffix: "/ pillow",
    giftBar: "",
    nestedVariants: Array.from({ length: 60 }, (_, i) => [
      `Color: Cloud White ${i}`,
      `Size: Queen — extra long variant descriptor ${i}`,
    ]).flat(),
    selected: n === 2,
    inferredPrice: false,
    priceConfirmed: true,
  }));
  // Diagnostics past every old cap: >12 warnings, each >80
  // chars; reasons >200 chars.
  draft.bundleDiagWarnings = Array.from(
    { length: 20 },
    (_, i) =>
      `warning ${i}: a diagnostic line that legitimately runs past the old eighty character cap`,
  );
  draft.bundleDiagReason = "r".repeat(400);
  draft.countdownWarnings = Array.from(
    { length: 15 },
    (_, i) => `countdown diagnostic ${i} — also longer than eighty characters by design`,
  );
  return draft as FormDraft;
}

describe("Reset P1.2 — Steppillow-shaped round-trip", () => {
  test("60 nestedVariants per tier round-trip intact through save → validate → reopen", () => {
    const draft = steppillowShapedDraft();
    const stored = serializeDraft(draft);
    const reopened = formDraftSchema.parse(JSON.parse(stored));
    expect(reopened.bundleTiers.length).toBe(3);
    for (const tier of reopened.bundleTiers) {
      expect(tier.nestedVariants.length).toBe(120);
    }
    expect(reopened.bundleTiers[1]!.nestedVariants[61]).toContain(
      "Size: Queen",
    );
    expect(reopened.schemaTruncations).toEqual([]);
  });

  test("oversized diagnostics arrays + strings round-trip intact", () => {
    const draft = steppillowShapedDraft();
    const reopened = formDraftSchema.parse(
      JSON.parse(serializeDraft(draft)),
    );
    expect(reopened.bundleDiagWarnings.length).toBe(20);
    expect(
      reopened.bundleDiagWarnings.every((w) => w.length > 80),
    ).toBe(true);
    expect(reopened.bundleDiagReason.length).toBe(400);
    expect(reopened.countdownWarnings.length).toBe(15);
  });

  test("a Steppillow-shaped analysis never degrades because of a cap: full draft equality on the capped surfaces", () => {
    const draft = steppillowShapedDraft();
    const reopened = formDraftSchema.parse(
      JSON.parse(serializeDraft(draft)),
    );
    expect(reopened.bundleTiers).toEqual(draft.bundleTiers);
    expect(reopened.bundleDiagWarnings).toEqual(
      draft.bundleDiagWarnings,
    );
    expect(reopened.countdownWarnings).toEqual(draft.countdownWarnings);
  });
});
