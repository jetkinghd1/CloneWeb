// Wave 0 item 4 (2026-12-01) — draft 104 regression, UPDATED
// for the Architectural Reset P1.2 (2026-12-02).
//
// Draft 104 is a REAL production CloudSole analysis (fixture =
// its stored form_json, byte-for-byte). It was saved but could
// never be reopened: an overlay wrote a 101-char diagnostic
// string into bundleDiagWarnings (old schema cap 80) AFTER the
// builders' own parse, the row reached the DB unvalidated, and
// getAnalysis's parse threw on every open.
//
// [SUPERSEDED MECHANISM, 2026-12-02] Wave 0 fixed this by
// CLAMPING every field to caps derived from the schema
// (normalizeDraftCaps) — the row reopened, but silently
// truncated. Directive 3.2 of the Architectural Reset removes
// the destructive caps themselves: formDraftSchema no longer
// carries string-length or array-count caps, so the stored row
// parses AS-IS, the write path (serializeDraft) validates and
// serializes WITHOUT trimming, and the 101-char warning
// round-trips at full length. These tests pin the new contract
// on the same real fixture.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  formDraftSchema,
  serializeDraft,
  type FormDraft,
} from "../server/src/actions";

const stored104 = readFileSync(
  "tests/fixtures/draft-104-cloudsole-form.json",
  "utf8",
);

const LONG_WARNING =
  "cross_sell_rail: tier candidates are distinct products, not quantities of one product — tiers dropped, gate stays flag_ambiguous";

describe("Wave 0 — draft 104 round-trip (Reset P1.2 contract)", () => {
  test("the stored row carries the over-old-cap warning — and now parses as-is", () => {
    const raw = JSON.parse(stored104) as Record<string, unknown>;
    const warnings = raw.bundleDiagWarnings as string[];
    expect(warnings.some((w) => w.length > 80)).toBe(true);
    // Caps removed: no migration, no clamping — the raw row is
    // valid under the current schema.
    const draft = formDraftSchema.parse(JSON.parse(stored104));
    expect(
      (draft.bundleDiagWarnings as string[]).some(
        (w) => w.startsWith("cross_sell_rail") && w.length > 80,
      ),
    ).toBe(true);
  });

  test("write path: serializeDraft validates and emits rows that parse back, untrimmed", () => {
    const draft = formDraftSchema.parse(
      JSON.parse(stored104),
    ) as FormDraft;
    (draft as { bundleDiagWarnings: string[] }).bundleDiagWarnings = [
      LONG_WARNING,
    ];
    const stored = serializeDraft(draft);
    const reopened = formDraftSchema.parse(JSON.parse(stored));
    // Full length preserved — the Reset forbids silent trims.
    expect(reopened.bundleDiagWarnings[0]).toBe(LONG_WARNING);
    expect(reopened.schemaTruncations).toEqual([]);
  });

  test("long diagnostics round-trip at full length (no 80/200 clamps anywhere)", () => {
    const draft = formDraftSchema.parse(
      JSON.parse(stored104),
    ) as FormDraft;
    (draft as { countdownWarnings: string[] }).countdownWarnings = [
      "x".repeat(500),
    ];
    (draft as { bundleDiagReason: string }).bundleDiagReason =
      "y".repeat(500);
    const reopened = formDraftSchema.parse(
      JSON.parse(serializeDraft(draft)),
    );
    expect(reopened.countdownWarnings[0]!.length).toBe(500);
    expect(reopened.bundleDiagReason.length).toBe(500);
  });

  test("serializeDraft fails LOUD on a genuinely invalid shape (validate step is real)", () => {
    const draft = formDraftSchema.parse(
      JSON.parse(stored104),
    ) as unknown as Record<string, unknown>;
    draft.detectedSections = "not-an-array";
    expect(() =>
      serializeDraft(draft as unknown as FormDraft),
    ).toThrow();
  });
});
