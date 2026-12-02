// Analyze run lifecycle tests (2026-11-27): a fresh analysis run
// that dies mid-pipeline used to leave NO server trace, and the
// client kept rendering the PREVIOUS run's draft (partial box +
// gate score) under the new link. The fix: the server records an
// analysis_jobs row keyed by a client-supplied runId the moment
// the run starts and updates it per stage; the client clears
// lastAnalysis at submit, polls the job during recovery (a failed
// job stops the wait immediately with its stage), and drops late
// results from superseded runs via shouldApplyRunResult.

import { describe, expect, test } from "bun:test";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import { analysisJobs } from "../server/src/schema";
import {
  FRESH_LANDING_WINDOW_MS,
  isFreshAnalysisLanding,
  pollForRecoveredAnalysis,
  shouldApplyRunResult,
  VERIFICATION_JOB_NOT_STARTED_FAIL_MS,
  VERIFICATION_JOB_SETTLE_FAIL_MS,
  verificationJobSupervision,
  type AnalysisJobLite,
} from "../client/src/clone-shared";

const URL = "https://stepprs.com/products/massage";
const actionsSrc = await Bun.file("server/src/actions.ts").text();
const appSrc = await Bun.file("client/src/App.tsx").text();
const schemaSrc = await Bun.file("server/src/schema.ts").text();
const editorSrc = await Bun.file("client/src/editor.tsx").text();
const exportSrc = await Bun.file("client/src/export.ts").text();

describe("T1 — server: the job record exists before the pipeline runs", () => {
  test("analysis_jobs table carries the run lifecycle columns", () => {
    expect(schemaSrc).toContain('sqliteTable(\n  "analysis_jobs"');
    const cfg = getTableConfig(analysisJobs);
    expect(cfg.name).toBe("analysis_jobs");
    const cols = cfg.columns.map((c) => c.name);
    expect(cols).toContain("run_id");
    expect(cols).toContain("url");
    expect(cols).toContain("status");
    expect(cols).toContain("stage");
    expect(cols).toContain("error_message");
    expect(cols).toContain("analysis_id");
    expect(cols).toContain("created_at");
    expect(cols).toContain("updated_at");
    // run_id is unique: one row per run, updated in place.
    expect(cfg.indexes.length + cfg.uniqueConstraints.length).toBeGreaterThan(0);
  });

  test("analyzeUrl accepts runId and inserts the job BEFORE the repair loop", () => {
    expect(actionsSrc).toContain(
      "runId: z.string().trim().min(1).max(64).optional()",
    );
    const handlerAt = actionsSrc.indexOf("analyzeUrl: defineAction");
    const jobInsertAt = actionsSrc.indexOf(
      ".insert(schema.analysisJobs)",
      handlerAt,
    );
    const loopAt = actionsSrc.indexOf(
      "for (let round = 1; round <= MAX_ANALYZE_ATTEMPTS; round++)",
      handlerAt,
    );
    const extractAt = actionsSrc.indexOf("const extractOnce", handlerAt);
    expect(handlerAt).toBeGreaterThan(-1);
    expect(jobInsertAt).toBeGreaterThan(handlerAt);
    // The job row lands before extraction AND before the loop —
    // a run dying in either phase still leaves its record.
    expect(jobInsertAt).toBeLessThan(extractAt);
    expect(jobInsertAt).toBeLessThan(loopAt);
    // Stage tracking + terminal states are wired.
    expect(actionsSrc).toContain('await setStage("extract")');
    expect(actionsSrc).toContain("await setStage(`repair_round_${round}`)");
    expect(actionsSrc).toContain('await setStage("mirror")');
    expect(actionsSrc).toContain('await setStage("save")');
    expect(actionsSrc).toContain('"completed_with_warnings"');
    expect(actionsSrc).toContain('status: "failed"');
    // Repair rounds carry a time budget below the UI wait window.
    expect(actionsSrc).toContain("ANALYZE_REPAIR_BUDGET_MS = 150_000");
    expect(actionsSrc).toContain("ANALYZE_REPAIR_BUDGET_MS");
  });

  test("getAnalysisJob exists in Actions and reads by runId", () => {
    expect(actionsSrc).toContain("getAnalysisJob: defineAction");
    const at = actionsSrc.indexOf("getAnalysisJob: defineAction");
    const slice = actionsSrc.slice(at, at + 2500);
    expect(slice).toContain("eq(schema.analysisJobs.runId, args.runId)");
    expect(slice).toContain("analysisId: row.analysisId ?? null");
  });
});

describe("T2 — client: a completed job resolves the recovery poll", () => {
  test("job completed + analysisId → found with that id, no history needed", async () => {
    const job: AnalysisJobLite = {
      status: "completed",
      stage: "done",
      errorMessage: "",
      analysisId: 42,
    };
    const { found, polls, jobFailed } = await pollForRecoveredAnalysis({
      url: URL,
      baseline: { maxId: 10, startedAt: Date.now() },
      sleep: async () => {},
      list: async () => [],
      job: async () => job,
    });
    expect(found?.id).toBe(42);
    expect(found?.url).toBe(URL);
    expect(polls).toBe(1);
    expect(jobFailed).toBeNull();
  });

  test("job still RUNNING → the save-early history row is NOT accepted (pre-mirror draft trap, 2026-11-28)", async () => {
    // The user's production run: analyzeUrl saved its early row
    // (pre-mirror: source links, gate score 0) minutes before the
    // final mirrored save; the recovery poll grabbed that row
    // while the job was still running and the form was never
    // refreshed. The poll must wait for the job to turn terminal.
    const startedAt = Date.now();
    let jobCalls = 0;
    const { found, polls } = await pollForRecoveredAnalysis({
      url: URL,
      baseline: { maxId: 10, startedAt },
      sleep: async () => {},
      list: async () => [
        {
          id: 11,
          url: URL,
          createdAt: new Date(startedAt + 30_000).toISOString(),
        },
      ],
      job: async () => {
        jobCalls += 1;
        return jobCalls < 3
          ? {
              status: "running",
              stage: "mirror",
              errorMessage: "",
              analysisId: null,
            }
          : {
              status: "completed",
              stage: "done",
              errorMessage: "",
              analysisId: 11,
            };
      },
    });
    expect(found?.id).toBe(11);
    // Resolved on the tick the job completed — not on tick 1,
    // when only the early row existed.
    expect(polls).toBe(3);
  });

  test("job record absent (null) → the legacy history shortcut still applies", async () => {
    const startedAt = Date.now();
    const { found, polls } = await pollForRecoveredAnalysis({
      url: URL,
      baseline: { maxId: 10, startedAt },
      sleep: async () => {},
      list: async () => [
        {
          id: 12,
          url: URL,
          createdAt: new Date(startedAt + 30_000).toISOString(),
        },
      ],
      job: async () => null,
    });
    expect(found?.id).toBe(12);
    expect(polls).toBe(1);
  });

  test("job completed_with_warnings also resolves with its analysisId", async () => {
    const { found } = await pollForRecoveredAnalysis({
      url: URL,
      baseline: null,
      sleep: async () => {},
      list: async () => [],
      job: async () => ({
        status: "completed_with_warnings",
        stage: "done",
        errorMessage: "",
        analysisId: 7,
      }),
    });
    expect(found?.id).toBe(7);
  });

  test("startAnalyze resets the previous draft at submit", () => {
    const at = appSrc.indexOf("function startAnalyze()");
    expect(at).toBeGreaterThan(-1);
    const body = appSrc.slice(at, at + 1600);
    expect(body).toContain("setLastAnalysis(null)");
    expect(body).toContain("createAnalyzeRunId()");
    expect(body).toContain("activeRunIdRef.current = runId");
    expect(body).toContain("analyze.mutate({ url: urlInput.trim(), runId })");
  });
});

describe("T3 — client: a failed job stops the poll early with its stage", () => {
  test("job failed → jobFailed carries stage + errorMessage after one poll", async () => {
    let listCalls = 0;
    const { found, polls, jobFailed } = await pollForRecoveredAnalysis({
      url: URL,
      baseline: { maxId: 0, startedAt: Date.now() },
      maxPolls: 48,
      sleep: async () => {},
      list: async () => {
        listCalls += 1;
        return [];
      },
      job: async () => ({
        status: "failed",
        stage: "extract",
        errorMessage: "inference exploded",
        analysisId: null,
      }),
    });
    expect(found).toBeNull();
    expect(polls).toBe(1);
    expect(listCalls).toBe(0);
    expect(jobFailed).toEqual({
      stage: "extract",
      errorMessage: "inference exploded",
    });
  });

  test("a throwing job fetcher skips the tick; recovery still resolves when the job completes", async () => {
    // Updated 2026-11-28: the original version of this test let a
    // RUNNING job fall through to the history row — that fall-
    // through is the pre-mirror trap (the only new row that can
    // exist while this run is still running is its save-early
    // row). Throw-resilience is what this test pins: the throw
    // costs one tick, then the completed job resolves the wait.
    const startedAt = Date.now();
    let jobCalls = 0;
    const { found, jobFailed } = await pollForRecoveredAnalysis({
      url: URL,
      baseline: { maxId: 0, startedAt },
      sleep: async () => {},
      job: async () => {
        jobCalls += 1;
        if (jobCalls < 2) throw new Error("job read failed");
        return {
          status: "completed",
          stage: "done",
          errorMessage: "",
          analysisId: 5,
        };
      },
      list: async () => [
        {
          id: 5,
          url: URL,
          createdAt: new Date(startedAt + 30_000).toISOString(),
        },
      ],
    });
    expect(found?.id).toBe(5);
    expect(jobFailed).toBeNull();
  });

  test("App surfaces jobFailed as the red error, naming the failing stage", () => {
    expect(appSrc).toContain("jobFailed");
    expect(appSrc).toContain("Phân tích thất bại ở khâu ${jobFailed.stage}");
    expect(appSrc).toContain("(await api.getAnalysisJob({ runId })).job");
    expect(appSrc).toContain("startAnalyzeRecovery(v.url, v.runId)");
  });
});

describe("T4 — shouldApplyRunResult: only the active run applies", () => {
  test("matching ids apply; mismatched or missing ids never do", () => {
    expect(shouldApplyRunResult("a", "a")).toBe(true);
    expect(shouldApplyRunResult("a", "b")).toBe(false);
    expect(shouldApplyRunResult(null, "a")).toBe(false);
    expect(shouldApplyRunResult("a", null)).toBe(false);
    expect(shouldApplyRunResult(null, null)).toBe(false);
  });

  test("App guards both analyze callbacks with it", () => {
    expect(appSrc).toContain(
      "if (!shouldApplyRunResult(activeRunIdRef.current, v.runId)) return;",
    );
    expect(
      appSrc.split(
        "shouldApplyRunResult(activeRunIdRef.current, v.runId)",
      ).length - 1,
    ).toBeGreaterThanOrEqual(2);
  });
});

describe("T5 — isFreshAnalysisLanding: the interrupted-landing window (2026-11-30)", () => {
  const NOW = Date.parse("2026-11-30T08:37:00.000Z");
  const iso = (ms: number) => new Date(ms).toISOString();

  test("a just-saved analysis counts as a missed landing", () => {
    expect(isFreshAnalysisLanding(iso(NOW - 60_000), NOW)).toBe(true);
    expect(isFreshAnalysisLanding(iso(NOW - 14 * 60_000), NOW)).toBe(true);
  });

  test("the window boundary is exact", () => {
    expect(
      isFreshAnalysisLanding(iso(NOW - FRESH_LANDING_WINDOW_MS), NOW),
    ).toBe(true);
    expect(
      isFreshAnalysisLanding(iso(NOW - FRESH_LANDING_WINDOW_MS - 1_000), NOW),
    ).toBe(false);
  });

  test("an old saved clone seeds silently", () => {
    expect(isFreshAnalysisLanding(iso(NOW - 2 * 3_600_000), NOW)).toBe(false);
    expect(isFreshAnalysisLanding("2026-11-20T08:00:00.000Z", NOW)).toBe(false);
  });

  test("clock skew: slightly-in-the-future still counts, far-future does not", () => {
    expect(isFreshAnalysisLanding(iso(NOW + 30_000), NOW)).toBe(true);
    expect(isFreshAnalysisLanding(iso(NOW + 10 * 60_000), NOW)).toBe(false);
  });

  test("an unparseable timestamp never pops the wizard", () => {
    expect(isFreshAnalysisLanding("", NOW)).toBe(false);
    expect(isFreshAnalysisLanding("not-a-date", NOW)).toBe(false);
  });

  test("App wires the seed load through it and the panel offers re-entry", () => {
    expect(appSrc).toContain(
      "seedWizard: isFreshAnalysisLanding(newest.createdAt, Date.now())",
    );
    expect(appSrc).toContain("if (v.seedWizard)");
    // The result panels (success + partial) are the user's way
    // back into steps 2/3 when a landing was lost (remount) or
    // the wizard was closed: one re-entry button per panel.
    expect(appSrc).toContain('className="btn-primary px-4 py-2 text-sm"');
    expect(appSrc).toContain("border-[#f59e0b] px-4 py-2");
    expect(
      appSrc.split("snapshotSourceSwatches(form.colors)").length - 1,
    ).toBe(2);
  });
});

describe("T6 — dashboard card click opens the editor; the seed never does (2026-11-30)", () => {
  test("reopen carries an explicit openEditor flag, applied only when set", () => {
    expect(appSrc).toContain("if (v.openEditor) setShowEditor(true);");
    expect(appSrc).toContain(
      "reopenAnalysis(a.id, { openEditor: true })",
    );
    // The auto-verify refresh reopens without the flag.
    expect(appSrc).toContain("reopenAnalysis(job.analysisId);");
  });

  test("a superseded reopen is dropped, never applied over the newer one", () => {
    expect(appSrc).toContain("if (v.seq !== reopenSeqRef.current) return;");
  });

  test("only the clicked card locks, with a visible Đang mở sign", () => {
    expect(appSrc).toContain("reopen.variables?.id === a.id");
    expect(appSrc).toContain("Đang mở…");
  });
});

describe("T7 — a claimed verification job can never expire silently (Mục 8, đợt 1)", () => {
  const T0 = 1_000_000_000;
  test("supervision deadlines: terminal → done; started waits; never-started flips at 5:00; settle deadline at 8:30 < claim TTL", () => {
    expect(
      verificationJobSupervision({ state: "reported", claimedAtMs: T0, started: true }, T0 + 999_999),
    ).toBe("done");
    expect(
      verificationJobSupervision({ state: "expired", claimedAtMs: T0, started: false }, T0),
    ).toBe("done");
    expect(
      verificationJobSupervision({ state: "claimed", claimedAtMs: T0, started: true }, T0 + VERIFICATION_JOB_SETTLE_FAIL_MS - 1),
    ).toBe("wait");
    expect(
      verificationJobSupervision({ state: "claimed", claimedAtMs: T0, started: false }, T0 + VERIFICATION_JOB_NOT_STARTED_FAIL_MS - 1),
    ).toBe("wait");
    expect(
      verificationJobSupervision({ state: "claimed", claimedAtMs: T0, started: false }, T0 + VERIFICATION_JOB_NOT_STARTED_FAIL_MS),
    ).toBe("fail_editor_not_open");
    expect(
      verificationJobSupervision({ state: "claimed", claimedAtMs: T0, started: true }, T0 + VERIFICATION_JOB_SETTLE_FAIL_MS),
    ).toBe("fail_settle_timeout");
    expect(VERIFICATION_JOB_SETTLE_FAIL_MS).toBeLessThan(600_000);
  });

  test("App supervises the claimed job and adopts orphans", () => {
    expect(appSrc).toContain("autoJobWatchRef");
    expect(appSrc).toContain("verificationJobSupervision(");
    expect(appSrc).toContain('"editor_not_open"');
    expect(appSrc).toContain('"settle_timeout"');
    expect(appSrc).toContain("listVerificationJobs");
    expect(appSrc).toContain("onAutoJobStarted={(jobId)");
  });

  test("editor signals the run start and settles only on {ok:true}, retrying once", () => {
    expect(editorSrc).toContain("onAutoJobStarted?.(jobId);");
    expect(editorSrc).toContain("attemptSettle");
    expect(editorSrc).toContain("return r.ok === true;");
    expect(editorSrc).toContain("KHÔNG chốt được kết quả về app");
    // The old silent-expiry blessing must stay gone.
    expect(editorSrc).not.toContain("the claim expires on its own");
  });
});

describe("T8 — layout mode follows the page container's width (đợt 1 phần B, đợt 2 hợp nhất)", () => {
  test("export constructs respond to the named csp-page container, never the window", () => {
    expect(exportSrc).toContain("container-type:inline-size");
    expect(exportSrc).toContain("container-name:csp-page");
    expect(exportSrc).toContain("@container csp-page (min-width:768px){.cspebook{display:flex;");
    // Build-36 round, Mục A: the card basis is the IR-measured
    // slide share (the ucBasis interpolation) — 33.333 stays the unmeasured
    // default in the ucBasis fallback (pinned by the
    // reset-b36-geometry renderer tests).
    expect(exportSrc).toContain("@container csp-page (min-width:768px){.cspuc-card{flex-basis:${ucBasis}%}}");
    expect(exportSrc).toContain("@container csp-page (min-width:990px){[data-csp-unit=\"gallery\"]{position:sticky;top:30px}}");
    expect(exportSrc).not.toContain("@media(min-width:768px)");
    expect(exportSrc).not.toContain("@media (min-width:990px)");
    // The use-case carousel's JS visible-count reads the same
    // named container the CSS queries, not window.innerWidth.
    expect(exportSrc).toContain("w.closest('.csp-page')");
    expect(exportSrc).not.toContain("window.innerWidth>=768?3:2");
  });

  test("editor canvas carries no JS-measured layout mode — the container answers", () => {
    // UPDATED 2026-11-30 (Lối A): the canvas left the app
    // document entirely (bridge-served page + overlay); the
    // invariant this test guards is unchanged — no JS-measured
    // layout mode anywhere: layout follows the .csp-page
    // container via @container, and the editor only publishes
    // the Desktop/Mobile device in its canvas control state.
    expect(editorSrc).toContain("buildCanvasFiles");
    expect(editorSrc).toContain("pushCanvasPackage");
    expect(editorSrc).not.toContain("ShadowPreviewHost");
    expect(editorSrc).not.toContain("canvasW");
    expect(editorSrc).not.toContain("full={device === \"desktop\"}");
  });

  test("the form's preview is the same bridge canvas, no measured mode", () => {
    // UPDATED 2026-11-30 (Lối A): the form's in-app preview
    // mounts retired with the editor's; both surfaces push the
    // same canvas package to the bridge.
    expect(appSrc).toContain("openFormCanvas");
    expect(appSrc).toContain("pushCanvasPackage");
    expect(appSrc).not.toContain("ShadowPreviewHost");
    expect(appSrc).not.toContain("buildShadowPreview");
    expect(appSrc).not.toContain("fullBoxW");
    expect(appSrc).not.toContain("opts={opts} full />");
  });
});
