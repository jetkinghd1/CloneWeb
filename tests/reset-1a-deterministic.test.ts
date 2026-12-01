// Architectural Reset P1.3 (2026-12-02) — deterministic
// extraction owns the critical path (Directive 3.1).
//
// The CloudSole deadline class: on large pages the runtime
// refused to START the inference call ("Space action deadline
// is too close"), the pass fell back to a thin basicDraft, and
// the whole inference overlay never ran — 3/3 production runs.
// After P1.3 the deterministic builder produces the draft
// FIRST; inference is fill-empty enrichment only, and its
// refusal changes nothing about completion. These tests pin
// the merge semantics + the pipeline's source contracts.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDeterministicDraft,
  buildStepStatuses,
  mergeInferenceFillEmpty,
  type FormDraft,
} from "../server/src/actions";

const actionsSrc = readFileSync("server/src/actions.ts", "utf8");

function detDraft(): FormDraft {
  return buildDeterministicDraft(
    readFileSync("tests/fixtures/stepprs-massage.html", "utf8"),
    "https://stepprs.com/products/massage",
    {
      productJsonRaw: readFileSync(
        "tests/fixtures/stepprs-massage.json",
        "utf8",
      ),
    },
  ).draft;
}

describe("Reset P1.3 — mergeInferenceFillEmpty semantics", () => {
  test("deterministic values win; only empty string/array fields are filled", () => {
    const base = detDraft();
    const nameBefore = base.productName;
    const sectionsBefore = [...base.detectedSections];
    const inferred = {
      ...base,
      productName: "INFERENCE NAME — must not win",
      tagline: base.tagline.trim() ? base.tagline : "inferred tagline",
      testimonialsHeading: "Trusted by inferred customers",
      testimonials: [
        { quote: "Inferred quote", name: "Inferred Person", avatar: "" },
      ],
    } as FormDraft;
    // Force the gap the merge is allowed to fill.
    (base as { testimonialsHeading: string }).testimonialsHeading = "";
    (base as { testimonials: unknown[] }).testimonials = [];
    mergeInferenceFillEmpty(base, inferred);
    expect(base.productName).toBe(nameBefore);
    expect(base.detectedSections).toEqual(sectionsBefore);
    expect(base.testimonialsHeading).toBe(
      "Trusted by inferred customers",
    );
    expect(base.testimonials.length).toBe(1);
  });

  test("numbers and booleans are deterministic-owned: a measured 0/false is never 'filled'", () => {
    const base = detDraft();
    const inferred = {
      ...base,
      countdownDurationSec: 9999,
      hasCountdown: true,
      guaranteeDays: 365,
    } as FormDraft;
    const before = {
      dur: base.countdownDurationSec,
      has: base.hasCountdown,
      days: base.guaranteeDays,
    };
    mergeInferenceFillEmpty(base, inferred);
    expect(base.countdownDurationSec).toBe(before.dur);
    expect(base.hasCountdown).toBe(before.has);
    expect(base.guaranteeDays).toBe(before.days);
  });

  test("layoutHints merge per-section: new sections appended, existing kept", () => {
    const base = detDraft();
    const existing = base.layoutHints[0];
    const inferred = {
      ...base,
      layoutHints: [
        ...(existing
          ? [{ ...existing, layout: "grid" as const, columns: 6 }]
          : []),
        {
          section: "footer" as const,
          layout: "list" as const,
          columns: 4,
          headingPx: 0,
        },
      ],
    } as unknown as FormDraft;
    const beforeCount = base.layoutHints.length;
    mergeInferenceFillEmpty(base, inferred);
    if (existing) {
      const kept = base.layoutHints.find(
        (h) => h.section === existing.section,
      );
      expect(kept?.layout).toBe(existing.layout);
    }
    expect(base.layoutHints.length).toBeGreaterThanOrEqual(beforeCount);
  });
});

describe("Reset P1.3 — pipeline source contracts", () => {
  test("extractOnce builds the deterministic draft BEFORE any inference call", () => {
    const detIdx = actionsSrc.indexOf(
      "draft = buildDeterministicDraft(pageHtml, url, {",
    );
    const infIdx = actionsSrc.indexOf("ctx.inference.complete(");
    expect(detIdx).toBeGreaterThan(-1);
    expect(infIdx).toBeGreaterThan(detIdx);
    expect(actionsSrc).toContain("mergeInferenceFillEmpty(draft, inferred)");
  });

  test("the old degradation path is gone: no basic fallback on inference failure, no throw without facts", () => {
    expect(actionsSrc).not.toContain(
      "đã dùng bản trích xuất cơ bản từ dữ liệu Shopify JSON",
    );
    expect(actionsSrc).not.toContain(
      "Đọc được trang nhưng không trích xuất được nội dung (trang quá nặng hoặc cấu trúc lạ)",
    );
    // The skip is recorded as extract INFO (enrichment
    // refused → deterministic stands), not as an extract
    // failure note.
    expect(actionsSrc).toContain("AI bổ sung bị bỏ qua/từ chối");
    expect(actionsSrc).toContain("đầy đủ, không hạ cấp");
  });

  test("step statuses state the mode honestly: extractInfo renders ok:true, extractNote still fails the step", () => {
    const okStatuses = buildStepStatuses({
      extractInfo: "Trích xuất chính: deterministic.",
    });
    const extract = okStatuses.find((s) => s.step === "extract");
    expect(extract?.ok).toBe(true);
    expect(extract?.message).toContain("deterministic");
    const badStatuses = buildStepStatuses({
      extractNote: "lỗi thật",
      extractInfo: "Trích xuất chính: deterministic.",
    });
    expect(badStatuses.find((s) => s.step === "extract")?.ok).toBe(
      false,
    );
  });
});
