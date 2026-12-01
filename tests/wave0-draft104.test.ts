// Wave 0 item 4 (2026-12-01) — draft 104 regression.
//
// Draft 104 is a REAL production CloudSole analysis (fixture =
// its stored form_json, byte-for-byte). It was saved but could
// never be reopened: an overlay wrote a 101-char diagnostic
// string into bundleDiagWarnings (schema cap 80) AFTER the
// builders' own parse, the row reached the DB unvalidated, and
// getAnalysis's parse threw on every open. The fix is at the
// WRITE path (serializeDraft normalizes every capped field to
// caps DERIVED from formDraftSchema) plus the same normalization
// as a legacy migration on the read path. The schema itself is
// NOT loosened — the first test pins that the raw stored row
// still fails the unmodified schema.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  formDraftSchema,
  normalizeDraftCaps,
  serializeDraft,
  type FormDraft,
} from "../server/src/actions";

const stored104 = readFileSync(
  "tests/fixtures/draft-104-cloudsole-form.json",
  "utf8",
);

describe("Wave 0 — draft 104 round-trip", () => {
  test("the stored row really is invalid under the unmodified schema", () => {
    const raw = JSON.parse(stored104) as Record<string, unknown>;
    const warnings = raw.bundleDiagWarnings as string[];
    expect(warnings.some((w) => w.length > 80)).toBe(true);
    expect(() => formDraftSchema.parse(JSON.parse(stored104))).toThrow();
  });

  test("read path: cap normalization (legacy migration) reopens draft 104", () => {
    const raw = JSON.parse(stored104) as Record<string, unknown>;
    normalizeDraftCaps(raw);
    const draft = formDraftSchema.parse(raw);
    expect(draft.url ?? "").toBeDefined();
    expect(
      (draft.bundleDiagWarnings as string[]).every((w) => w.length <= 80),
    ).toBe(true);
    // The diagnostic content survives, clamped — not dropped.
    expect(
      draft.bundleDiagWarnings.some((w) => w.startsWith("cross_sell_rail")),
    ).toBe(true);
  });

  test("write path: serializeDraft emits rows that always parse back", () => {
    const raw = JSON.parse(stored104) as Record<string, unknown>;
    normalizeDraftCaps(raw);
    const draft = formDraftSchema.parse(raw) as FormDraft;
    // Re-inject the exact over-cap defect the overlay produced.
    (draft as { bundleDiagWarnings: string[] }).bundleDiagWarnings = [
      "cross_sell_rail: tier candidates are distinct products, not quantities of one product — tiers dropped, gate stays flag_ambiguous",
    ];
    const stored = serializeDraft(draft);
    const reopened = formDraftSchema.parse(JSON.parse(stored));
    expect(reopened.bundleDiagWarnings[0]!.length).toBeLessThanOrEqual(80);
    expect(reopened.bundleDiagWarnings[0]).toContain("cross_sell_rail");
  });

  test("caps are the schema's own: an unrelated capped field is clamped too", () => {
    const raw = JSON.parse(stored104) as Record<string, unknown>;
    normalizeDraftCaps(raw);
    const draft = formDraftSchema.parse(raw) as FormDraft;
    (draft as { countdownWarnings: string[] }).countdownWarnings = [
      "x".repeat(500),
    ];
    (draft as { bundleDiagReason: string }).bundleDiagReason = "y".repeat(
      500,
    );
    const reopened = formDraftSchema.parse(
      JSON.parse(serializeDraft(draft)),
    );
    expect(reopened.countdownWarnings[0]!.length).toBe(80);
    expect(reopened.bundleDiagReason.length).toBe(200);
  });
});
