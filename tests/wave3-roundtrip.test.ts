// Wave 3 (2026-12-01) — Round-Trip Persistence gate.
//
// Every standard draft, carrying WORST-CASE diagnostics, must
// survive the full persistence round trip through the REAL
// schema: build → inject over-cap diagnostics → serializeDraft
// (the write path) → JSON → formDraftSchema.parse (the read
// validator) → assert it opens with its content intact. This
// is the draft-104 failure turned into a standing gate: a
// draft that saves but cannot reopen is a critical defect,
// and no future diagnostic string may reintroduce it. Runs
// in verify:unit AND as its own verify step
// (verify:roundtrip).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDeterministicDraft,
  formDraftSchema,
  normalizeDraftCaps,
  serializeDraft,
  type FormDraft,
} from "../server/src/actions";
import { parseEvidence } from "../client/src/clone-shared";
import type { CloneForm } from "../client/src/clone-shared";

const PAGES: {
  name: string;
  html: string;
  url: string;
  json?: string;
}[] = [
  {
    name: "stepprs",
    html: "tests/fixtures/stepprs-massage.html",
    url: "https://stepprs.com/products/massage",
    json: "tests/fixtures/stepprs-massage.json",
  },
  {
    name: "bloom",
    html: "tests/fixtures/bloom-energy-sticks.html",
    url: "https://bloomnu.com/products/energy-sticks",
    json: "tests/fixtures/bloom-energy-sticks.json",
  },
  {
    name: "mudwtr",
    html: "tests/fixtures/mudwtr-home.html",
    url: "https://mudwtr.com/",
  },
  {
    name: "feetyfirst",
    html: "tests/fixtures/feetyfirst-cloud-insoles.html",
    url: "https://feetyfirst.com/products/cloud-insoles",
    json: "tests/fixtures/feetyfirst-cloud-insoles.js.json",
  },
  {
    name: "cloudsole",
    html: "tests/fixtures/cloudsole-insoles.html",
    url: "https://shopcloudsole.com/products/cloudsole-insoles",
  },
];

const LONG = "x".repeat(500);

function poisonDiagnostics(draft: FormDraft): FormDraft {
  const d = { ...draft } as FormDraft & Record<string, unknown>;
  // Every capped diagnostic surface, filled past its cap —
  // the exact draft-104 shape, generalized.
  d.bundleDiagWarnings = [LONG, LONG, LONG];
  d.countdownWarnings = [LONG, LONG];
  d.bundleDiagReason = LONG;
  d.countdownDiagReason = LONG;
  d.hydrationReason = LONG;
  d.suspectedScripts = [LONG, LONG, LONG];
  return d as FormDraft;
}

describe("Wave 3 — round-trip persistence", () => {
  for (const page of PAGES) {
    test(`${page.name}: full draft + poisoned diagnostics → serialize → schema → reopens`, () => {
      const built = buildDeterministicDraft(
        readFileSync(page.html, "utf8"),
        page.url,
        {
          productJsonRaw: page.json
            ? readFileSync(page.json, "utf8")
            : undefined,
        },
      );
      const poisoned = poisonDiagnostics(built.draft);
      // The WRITE path alone must produce a reopenable row —
      // no read-side rescue involved in this assertion.
      const stored = serializeDraft(poisoned);
      const reopened = formDraftSchema.parse(JSON.parse(stored));
      expect(reopened.productName).toBe(built.draft.productName);
      expect(reopened.detectedSections).toEqual(
        built.draft.detectedSections,
      );
      // Diagnostics survive, clamped to the schema's own caps.
      expect(
        reopened.bundleDiagWarnings.every((w) => w.length <= 80),
      ).toBe(true);
      expect(reopened.bundleDiagWarnings.length).toBeGreaterThan(0);
      expect(reopened.suspectedScripts.every((s) => s.length <= 300)).toBe(
        true,
      );
      // The evidence envelope survives the round trip too.
      const ev = parseEvidence(reopened as unknown as CloneForm);
      expect(ev).not.toBeNull();
      expect(ev!.splitMedia).toBeDefined();
    });
  }

  test("a legacy over-cap row (draft-104 shape) reopens via the read-side migration", () => {
    const built = buildDeterministicDraft(
      readFileSync("tests/fixtures/cloudsole-insoles.html", "utf8"),
      "https://shopcloudsole.com/products/cloudsole-insoles",
      {},
    );
    const legacy = poisonDiagnostics(built.draft) as unknown as Record<
      string,
      unknown
    >;
    // Stored WITHOUT the write path (the pre-Wave-0 world)…
    const rawStored = JSON.stringify(legacy);
    const parsedRaw = JSON.parse(rawStored) as Record<string, unknown>;
    expect(() =>
      formDraftSchema.parse(parsedRaw),
    ).toThrow();
    // …and reopened the way getAnalysis reopens it today.
    normalizeDraftCaps(parsedRaw);
    const reopened = formDraftSchema.parse(parsedRaw);
    expect(reopened.productName).toBe(built.draft.productName);
  });
});
