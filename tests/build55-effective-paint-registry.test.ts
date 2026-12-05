import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import {
  effectivePaintFailures,
  type EffectivePaintSection,
} from "../client/src/effective-paint";

// Build 55 — the sabotage-backed executable check
// registry (Gemini consult 2026-12-05): every Build 54
// eye-pass case names an enforcing check, the paint check
// is executable (verifyFn + sabotageFn, surface
// rendered_visual), and the verdict math is pinned.

describe("Build 55 · executable check registry", () => {
  const registry = JSON.parse(readFileSync("docs/qa/checks.json", "utf8")) as {
    checks: { id: string }[];
    executableChecks: {
      checkId: string;
      surface: string;
      status: string;
      verifyFn: string;
      sabotageFn: string;
      enforcedCases: string[];
    }[];
  };

  test("visual.section_effective_paint is registered active with both polarities named", () => {
    const ep = registry.executableChecks.find(
      (c) => c.checkId === "visual.section_effective_paint",
    );
    expect(ep).toBeDefined();
    expect(ep!.surface).toBe("rendered_visual");
    expect(ep!.status).toBe("active");
    expect(ep!.verifyFn).toContain("measureEffectivePaint");
    expect(ep!.sabotageFn).toContain("sabotageUnpaintedSection");
  });

  test("every b54 case file names an enforcing check that exists", () => {
    const known = new Set([
      ...registry.checks.map((c) => c.id),
      "parity",
      // The parity aggregate's nine child ids are real
      // report check ids (parity-aggregate/v1).
      "parity_accordion",
      "parity_bundle_total",
      "parity_countdown",
      "parity_gallery",
      "parity_geometry",
      "parity_marquee",
      "parity_prices",
      "parity_videos",
      "parity_visual_semantics",
      ...registry.executableChecks.map((c) => c.checkId),
    ]);
    const files = readdirSync("docs/qa/cases").filter((f) => f.startsWith("b54-"));
    expect(files.length).toBe(10);
    for (const f of files) {
      const rec = JSON.parse(readFileSync(`docs/qa/cases/${f}`, "utf8")) as {
        id: string;
        enforcedByCheckId: string;
      };
      expect(rec.id).toBe(f.replace(".json", ""));
      expect(known.has(rec.enforcedByCheckId)).toBe(true);
    }
  });

  test("verdict math: <80% painted fails; vacuous sections never fail", () => {
    const sec = (id: string, painted: number, total: number): EffectivePaintSection => ({
      id,
      totalLeaves: total,
      paintedLeaves: painted,
      ratio: total === 0 ? 1 : painted / total,
      unpainted: [],
    });
    const fails = effectivePaintFailures([
      sec("healthy", 9, 10),
      sec("borderline", 4, 5),
      sec("dead", 0, 26),
      sec("mostly-dead", 3, 10),
      sec("vacuous", 0, 0),
    ]);
    expect(fails.map((f) => f.id)).toEqual(["dead", "mostly-dead"]);
  });
});
