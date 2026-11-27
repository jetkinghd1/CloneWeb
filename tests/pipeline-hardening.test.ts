// Pipeline hardening tests (2026-11-26): a real-run failure in
// ONE step of analyzeUrl must degrade that step — never collapse
// the whole analysis — and the step's verbatim error must be
// recorded on the draft (stepStatuses) and rendered by the UI.
// Plus the client-side twin: an analyze call that returns the
// platform's "could not confirm" / confirmation-timeout error is
// NOT an analysis failure — the client polls the history until
// the still-running server run's row appears.

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildSourceInventory,
  buildStepStatuses,
  compareDraftWithSource,
  fallbackGate,
  formDraftSchema,
  parseShopifyJson,
  safeGate,
  safeSanitize,
  sanitizeDraftTraces,
  type FormDraft,
} from "../server/src/actions";
import {
  applyDraft,
  blankForm,
  findRecoveredAnalysis,
  isUnconfirmedResultError,
  modulesFromDetected,
  pollForRecoveredAnalysis,
  recoveryTimeoutMessage,
} from "../client/src/clone-shared";
import { EditorView } from "../client/src/editor";

const URL = "https://stepprs.com/products/massage";
const html = await Bun.file("tests/fixtures/stepprs-massage.html").text();
const shopifyRaw = await Bun.file("tests/fixtures/stepprs-massage.json").text();
const facts = parseShopifyJson(shopifyRaw);
const draftJson = (await Bun.file(
  "tests/fixtures/stepprs-draft.json",
).json()) as Record<string, unknown>;
const fixtureDraft = (): FormDraft =>
  formDraftSchema.parse(JSON.parse(JSON.stringify(draftJson)));

const actionsSrc = await Bun.file("server/src/actions.ts").text();
const appSrc = await Bun.file("client/src/App.tsx").text();
const editorSrc = await Bun.file("client/src/editor.tsx").text();

describe("step isolation — the gate (Step 4)", () => {
  test("a throwing comparison degrades to the fallback gate with the verbatim message", () => {
    const draft = fixtureDraft();
    const inv = buildSourceInventory(html, URL, facts?.descriptionText ?? "");
    const { gate, error } = safeGate(draft, inv, [], () => {
      throw new Error("Cannot read properties of undefined (reading 'children')");
    });
    expect(error).toBe(
      "Cannot read properties of undefined (reading 'children')",
    );
    expect(gate.score).toBe(0);
    expect(gate.items).toHaveLength(1);
    expect(gate.items[0]?.code).toBe("gate_error");
    // A warning, never a critical: the retry loop stops and the
    // draft still saves and opens.
    expect(gate.items[0]?.level).toBe("warning");
    expect(gate.items[0]?.message).toContain(
      "Lỗi khi đối chiếu với trang gốc",
    );
    expect(gate.items[0]?.message).toContain("undefined");
  });

  test("a healthy comparison passes through untouched", () => {
    const draft = fixtureDraft();
    const inv = buildSourceInventory(html, URL, facts?.descriptionText ?? "");
    const direct = compareDraftWithSource(draft, inv, []);
    const { gate, error } = safeGate(draft, inv, []);
    expect(error).toBeNull();
    expect(gate.score).toBe(direct.score);
    expect(gate.items.length).toBe(direct.items.length);
  });

  test("fallbackGate carries rounds and exactly one warning item", () => {
    const g = fallbackGate("boom", 2);
    expect(g.rounds).toBe(2);
    expect(g.items[0]?.level).toBe("warning");
  });
});

describe("step isolation — sanitize / map (Steps 2–3)", () => {
  test("a throwing sanitize keeps the original draft and records the error", () => {
    const draft = fixtureDraft();
    const { draft: out, error } = safeSanitize(draft, URL, () => {
      throw new Error("sanitize exploded on a weird draft");
    });
    expect(error).toBe("sanitize exploded on a weird draft");
    expect(out).toBe(draft);
  });

  test("the real sanitize passes through with no error", () => {
    const draft = fixtureDraft();
    const { error } = safeSanitize(draft, URL);
    expect(error).toBeNull();
    const direct = sanitizeDraftTraces(fixtureDraft(), URL);
    expect(direct).toBeDefined();
  });
});

describe("step statuses — one flag per failing step", () => {
  const steps = ["fetch", "extract", "mirror", "map", "gate", "retry"];

  test("a clean run records all six steps ok, in pipeline order", () => {
    const s = buildStepStatuses({});
    expect(s.map((x) => x.step)).toEqual(steps);
    expect(s.every((x) => x.ok)).toBe(true);
  });

  test("each step's failure flags exactly that step, message verbatim", () => {
    const cases: [Parameters<typeof buildStepStatuses>[0], string, string][] = [
      [{ fetchNote: "HTTP 403 khi tải HTML" }, "fetch", "HTTP 403 khi tải HTML"],
      [{ extractNote: "AI timeout" }, "extract", "AI timeout"],
      [{ mapError: "mapper undefined" }, "map", "mapper undefined"],
      [{ gateError: "gate undefined" }, "gate", "gate undefined"],
      [{ retryError: "fix round blew up" }, "retry", "fix round blew up"],
      [{ mirrorError: "blob store read-only" }, "mirror", "blob store read-only"],
    ];
    for (const [notes, step, msg] of cases) {
      const s = buildStepStatuses(notes);
      const bad = s.filter((x) => !x.ok);
      expect(bad).toHaveLength(1);
      expect(bad[0]?.step).toBe(step);
      expect(bad[0]?.message).toContain(msg);
    }
  });

  test("partial mirror failures read as a count, originals kept", () => {
    const s = buildStepStatuses({ mirrorFailed: 3, mirrorTotal: 12 });
    const mirror = s.find((x) => x.step === "mirror");
    expect(mirror?.ok).toBe(false);
    expect(mirror?.message).toContain("3/12");
    expect(mirror?.message).toContain("mirrorFailed");
  });

  test("statuses round-trip through the draft schema (save + reopen)", () => {
    const d = fixtureDraft();
    d.stepStatuses = buildStepStatuses({ gateError: "kaboom" });
    const saved = JSON.stringify(d);
    const reopened = formDraftSchema.parse(JSON.parse(saved));
    expect(reopened.stepStatuses.find((x) => x.step === "gate")?.ok).toBe(
      false,
    );
    // Drafts saved before the field existed still parse, defaulted.
    const legacy = JSON.parse(saved) as Record<string, unknown>;
    delete legacy.stepStatuses;
    expect(formDraftSchema.parse(legacy).stepStatuses).toEqual([]);
  });

  test("analyzeUrl wires every safe wrapper and records the statuses", () => {
    expect(actionsSrc).toContain("safeGate(");
    expect(actionsSrc).toContain("safeSanitize(");
    expect(actionsSrc).toContain("buildStepStatuses(");
    expect(actionsSrc).toContain("draft.stepStatuses = buildStepStatuses(");
    // A broken retry round stops the loop instead of crashing.
    expect(actionsSrc).toContain("retryError = stepErrorMessage(e)");
    // The fetch step records its failure detail instead of
    // swallowing it.
    expect(actionsSrc).toContain("htmlFetchFailed");
  });
});

describe("step statuses — the UI renders the failing step", () => {
  test("the editor's gate badge + modal name the failed step with its verbatim message", () => {
    const draft = fixtureDraft();
    draft.stepStatuses = buildStepStatuses({
      gateError: "Cannot read properties of undefined (reading 'children')",
    });
    draft.analysisDiff = fallbackGate(
      "Cannot read properties of undefined (reading 'children')",
      1,
    );
    const form = applyDraft(blankForm(), draft, URL);
    const markup = renderToStaticMarkup(
      createElement(EditorView, {
        form,
        modules: modulesFromDetected(draft.detectedSections),
        opts: { showImageFrames: true, showVideoFrame: true },
        onPatch: () => {},
        onModulesChange: () => {},
        onClose: () => {},
      }),
    );
    // Shell round (2026-11-27): the always-open sidebar gate box
    // became a subtle badge; the failed step's name + verbatim
    // message live in the badge's modal, rendered from the same
    // stepStatuses data (the Playwright flow opens it for real).
    expect(markup).toContain("Đối chiếu trang gốc");
    expect(markup).toContain("Xem chi tiết đối chiếu trang gốc");
    expect(editorSrc).toContain("Chi tiết đối chiếu trang gốc");
    expect(editorSrc).toContain("BƯỚC LỖI");
    expect(editorSrc).toContain("stepStatusLabel(s.step)");
    expect(editorSrc).toContain("{s.message}");
  });

  test("the analysis result UI renders the per-step list", () => {
    expect(appSrc).toContain("Trạng thái từng bước phân tích");
    expect(appSrc).toContain("stepStatusLabel(s.step)");
    expect(appSrc).toContain("steps: d.stepStatuses ?? []");
    expect(editorSrc).toContain("form.stepStatuses");
  });
});

describe("client recovery — could-not-confirm is not an analysis error", () => {
  test("the platform's unconfirmed-result wordings are recognised", () => {
    expect(
      isUnconfirmedResultError(
        "The app could not confirm the result. Reload to check your changes before trying again.",
      ),
    ).toBe(true);
    expect(isUnconfirmedResultError("Request timed out after 60s")).toBe(true);
    expect(isUnconfirmedResultError("The operation was aborted")).toBe(true);
    expect(isUnconfirmedResultError("Failed to fetch")).toBe(true);
  });

  test("the SDK's generic crash/busy substitutes are recognised too", () => {
    // What the client actually receives when the worker dies
    // mid-analysis without a readable verdict (production,
    // 2026-11-27) or the gateway answers 429/5xx: the run's
    // outcome is unknown, so these poll like any unconfirmed
    // result instead of dead-ending as an "analysis error".
    expect(
      isUnconfirmedResultError("Something went wrong. Please try again."),
    ).toBe(true);
    expect(
      isUnconfirmedResultError(
        "The app is busy right now. Please try again in a moment.",
      ),
    ).toBe(true);
  });

  test("real server verdicts are NOT mistaken for transport failures", () => {
    expect(
      isUnconfirmedResultError(
        "Không đọc được trang này — trang có thể chặn truy cập tự động hoặc link đã hỏng.",
      ),
    ).toBe(false);
    expect(
      isUnconfirmedResultError(
        "Đọc được trang nhưng không trích xuất được nội dung (trang quá nặng hoặc cấu trúc lạ).",
      ),
    ).toBe(false);
    expect(isUnconfirmedResultError("Link không hợp lệ.")).toBe(false);
  });

  test("the poll finds the row once the server saves it, a few ticks in", async () => {
    const startedAt = Date.now();
    let calls = 0;
    const { found, polls } = await pollForRecoveredAnalysis({
      url: URL,
      baseline: { maxId: 10, startedAt },
      sleep: async () => {},
      list: async () => {
        calls += 1;
        if (calls < 3) return [];
        return [
          {
            id: 11,
            url: URL,
            createdAt: new Date(startedAt + 60_000).toISOString(),
          },
        ];
      },
    });
    expect(found?.id).toBe(11);
    expect(polls).toBe(3);
  });

  test("failed polls do not stop the wait", async () => {
    const startedAt = Date.now();
    let calls = 0;
    const { found } = await pollForRecoveredAnalysis({
      url: URL,
      baseline: { maxId: 0, startedAt },
      sleep: async () => {},
      list: async () => {
        calls += 1;
        if (calls < 3) throw new Error("history read failed");
        return [
          {
            id: 5,
            url: URL,
            createdAt: new Date(startedAt + 30_000).toISOString(),
          },
        ];
      },
    });
    expect(found?.id).toBe(5);
  });

  test("no row ever → the wait ends and the timeout message states the duration", async () => {
    const { found, polls } = await pollForRecoveredAnalysis({
      url: URL,
      baseline: { maxId: 10, startedAt: Date.now() },
      maxPolls: 3,
      sleep: async () => {},
      list: async () => [
        // Only an OLDER clone of the same page exists — it must
        // never be accepted as this run's result.
        { id: 9, url: URL, createdAt: new Date(Date.now() - 3_600_000).toISOString() },
      ],
    });
    expect(found).toBeNull();
    expect(polls).toBe(3);
    expect(recoveryTimeoutMessage(4 * 60_000)).toContain("Đã chờ 4 phút");
  });

  test("findRecoveredAnalysis enforces the baseline window", () => {
    const startedAt = Date.parse("2026-11-26T09:00:00Z");
    const rows = [
      { id: 12, url: URL, createdAt: "2026-11-26T08:00:00Z" }, // too old
      { id: 13, url: "https://other.com/products/x", createdAt: "2026-11-26T09:01:00Z" }, // wrong URL
    ];
    expect(
      findRecoveredAnalysis(rows, URL, { maxId: 10, startedAt }),
    ).toBeNull();
    const withNew = [
      ...rows,
      { id: 14, url: URL, createdAt: "2026-11-26T09:01:30Z" },
    ];
    expect(
      findRecoveredAnalysis(withNew, URL, { maxId: 10, startedAt })?.id,
    ).toBe(14);
  });

  test("App routes unconfirmed errors into recovery, never the error line", () => {
    expect(appSrc).toContain("isUnconfirmedResultError(message)");
    expect(appSrc).toContain("pollForRecoveredAnalysis({");
    expect(appSrc).toContain("recoveryTimeoutMessage(Date.now() - startedAt)");
  });
});

describe("save-early — a worker death during mirroring loses nothing", () => {
  test("analyzeUrl persists the winning draft BEFORE the media mirror runs", () => {
    const handlerAt = actionsSrc.indexOf("analyzeUrl: defineAction");
    const earlySaveAt = actionsSrc.indexOf(
      ".insert(schema.analyses)",
      handlerAt,
    );
    const mirrorAt = actionsSrc.indexOf("planMediaMirror(draft)", handlerAt);
    expect(handlerAt).toBeGreaterThan(-1);
    expect(earlySaveAt).toBeGreaterThan(handlerAt);
    expect(mirrorAt).toBeGreaterThan(earlySaveAt);
  });

  test("the final save updates the early row instead of inserting a second one", () => {
    expect(actionsSrc).toContain("let savedId: number | null = null;");
    expect(actionsSrc).toContain(".update(schema.analyses)");
    expect(actionsSrc).toContain(
      ".where(eq(schema.analyses.id, savedId))",
    );
  });

  test("mirror downloads videos one at a time, images five at a time", () => {
    // Peak-memory guard: base64 transport copies of several
    // 20MB videos in parallel are the heaviest moment of the run.
    expect(actionsSrc).toContain(
      'targets.filter((t) => t.kind === "video")',
    );
    expect(actionsSrc).toContain("for (const t of videoTargets)");
    expect(actionsSrc).toContain(
      "imageTargets.slice(i, i + 5).map((t) => mirrorOne(t))",
    );
  });
});
