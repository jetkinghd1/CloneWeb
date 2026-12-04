import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// Build 50 — self-learning layer (ChatGPT's settled design,
// user-approved 2026-12-03): the check registry, the incident
// cases, and the expected-vs-ran reconciliation. "Green
// because nothing ran" is a verification-system failure.

describe("Build 50 · learning layer — registry ↔ code agreement", () => {
  test("checks.json ids equal the code's check defs + parity", async () => {
    const { CLONE_CHECK_DEFS } = await import("../client/src/verification");
    const registry = JSON.parse(readFileSync("docs/qa/checks.json", "utf8")) as {
      checks: { id: string; applicability: { kind: string } }[];
    };
    const registryIds = registry.checks.map((c) => c.id).sort();
    const codeIds = [...CLONE_CHECK_DEFS.map((d) => d.id), "parity"].sort();
    expect(registryIds).toEqual(codeIds);
    for (const c of registry.checks) {
      expect(["always", "manifest", "manifest_present"]).toContain(c.applicability.kind);
    }
  });

  test("the five Carbon Q1–Q5 case files exist and parse", () => {
    for (const id of [
      "carbon-q1-geometry-unit",
      "carbon-q2-versioned-verdicts",
      "carbon-q3-manual-capture",
      "carbon-q4-videos-scope",
      "carbon-q5-opaque-dom",
    ]) {
      const rec = JSON.parse(readFileSync(`docs/qa/cases/${id}.json`, "utf8")) as {
        id: string;
        ruling: string;
        guard: string;
      };
      expect(rec.id).toBe(id);
      expect(rec.ruling.length).toBeGreaterThan(40);
      expect(rec.guard.length).toBeGreaterThan(10);
    }
  });

  test("LEARNINGS.md declares no PASS/FAIL authority", () => {
    const text = readFileSync("docs/qa/LEARNINGS.md", "utf8");
    expect(text).toContain("no PASS/FAIL authority");
  });
});

describe("Build 50 · learning layer — expected-vs-ran reconciliation", () => {
  const manifest = {
    videos: [{ playing: true, muted: true, hasProgressBar: false, hasVolumeControl: false, startsWithSound: false }],
    videosScoped: { total: 3, regions: [] },
    countdown: { present: true, textAt0: "14:59", textAt1200: "14:58", format: "MM:SS" },
    gallery: { present: true, slideCount: 8, clickChangesMedia: true },
    accordions: { itemCount: 6, initiallyOpenCount: 0 },
    priceSamples: ["536.000₫"],
    bundleBehavior: { measured: true, themeOwned: true },
  } as never;

  test("expectedChecksFor derives applicability from SOURCE evidence only", async () => {
    const { expectedChecksFor } = await import("../client/src/verification");
    const expected = expectedChecksFor(manifest);
    expect(expected).toContain("countdown");
    expect(expected).toContain("gallery");
    expect(expected).toContain("accordion");
    expect(expected).toContain("prices");
    expect(expected).toContain("videos");
    expect(expected).toContain("bundle_coherence");
    expect(expected).toContain("parity");
    // No manifest → only the always-on clone-health checks.
    expect(expectedChecksFor(null)).toEqual([
      "images",
      "interaction_sweep",
      "console",
      "requests",
      "markup_hygiene",
      "section_paint",
    ]);
    // A source with no bundle evidence never expects the bundle check.
    const noBundle = expectedChecksFor({ ...manifest, bundleBehavior: null } as never);
    expect(noBundle).not.toContain("bundle_coherence");
  });

  test("a missing expected check is a system failure; a complete run is not", async () => {
    const { reconcileChecks, CLONE_CHECK_DEFS } = await import("../client/src/verification");
    const allChecks = CLONE_CHECK_DEFS.map((d) => ({ id: d.id }) as never);
    const complete = reconcileChecks({
      manifest,
      checks: allChecks,
      // Build 51 (Step 2) fixture correction: reconciliation
      // identity is now EXACT (parity-aggregate/v1) — a
      // complete run carries the aggregate's nine child ids,
      // never the bare "parity" id this fixture used under
      // the old registry fiction. Expectations unchanged.
      parityChecks: [
        "parity_accordion",
        "parity_bundle_total",
        "parity_countdown",
        "parity_gallery",
        "parity_geometry",
        "parity_marquee",
        "parity_prices",
        "parity_videos",
        "parity_visual_semantics",
      ].map((id) => ({ id }) as never),
    });
    expect(complete.systemFailure).toBe(false);
    expect(complete.missing).toEqual([]);

    const dropped = reconcileChecks({
      manifest,
      checks: allChecks.filter((c) => (c as { id: string }).id !== "countdown"),
      // Build 51 (Step 2) fixture correction: reconciliation
      // identity is now EXACT (parity-aggregate/v1) — a
      // complete run carries the aggregate's nine child ids,
      // never the bare "parity" id this fixture used under
      // the old registry fiction. Expectations unchanged.
      parityChecks: [
        "parity_accordion",
        "parity_bundle_total",
        "parity_countdown",
        "parity_gallery",
        "parity_geometry",
        "parity_marquee",
        "parity_prices",
        "parity_videos",
        "parity_visual_semantics",
      ].map((id) => ({ id }) as never),
    });
    expect(dropped.systemFailure).toBe(true);
    expect(dropped.missing).toEqual(["countdown"]);
  });
});
