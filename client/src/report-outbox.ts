// Build 51 (A2): the report outbox flush, shared by every
// surface that can rescue a finished-but-unsaved verification
// report. Build 50 stashed the report in localStorage before
// the first save attempt and recovered it on editor MOUNT —
// but jobs 51, 52 and 62 (2026-12-04) expired unsaved because
// no mount happened in time. The flush now also runs on the
// App claim-loop poll tick, on visibilitychange, and on a
// slow interval while the tab lives: it scans EVERY outbox
// key (any analysis), re-saves through the retry ladder, and
// links the owning job (claimed or expired) to the saved id.
import { api } from "./api";
import { REPORT_SAVE_RETRY_DELAYS_MS } from "./clone-shared";

export const REPORT_OUTBOX_PREFIX = "csp-report-outbox:";

export interface OutboxFlushResult {
  saved: { analysisId: number; runId: string; reportId: number }[];
  stillPending: number;
}

let flushInFlight = false;

export async function flushReportOutbox(): Promise<OutboxFlushResult> {
  const result: OutboxFlushResult = { saved: [], stillPending: 0 };
  if (flushInFlight || typeof window === "undefined") return result;
  flushInFlight = true;
  try {
    const keys: string[] = [];
    try {
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(REPORT_OUTBOX_PREFIX)) keys.push(k);
      }
    } catch {
      return result;
    }
    for (const key of keys) {
      const analysisId = Number(key.slice(REPORT_OUTBOX_PREFIX.length));
      let entry: { runId?: string; reportJson?: string } | null = null;
      try {
        const raw = window.localStorage.getItem(key);
        entry = raw
          ? (JSON.parse(raw) as { runId?: string; reportJson?: string })
          : null;
      } catch {
        entry = null;
      }
      if (!Number.isFinite(analysisId) || !entry?.runId || !entry.reportJson) {
        continue;
      }
      let savedId: number | null = null;
      for (const delay of REPORT_SAVE_RETRY_DELAYS_MS) {
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        try {
          const saved = await api.saveVerificationReport({
            analysisId,
            runId: entry.runId,
            reportJson: entry.reportJson,
          });
          savedId = saved.id;
          break;
        } catch {
          // Next rung of the ladder; the entry stays.
        }
      }
      if (savedId == null) {
        result.stillPending += 1;
        continue;
      }
      try {
        const raw = window.localStorage.getItem(key);
        if (
          raw &&
          (JSON.parse(raw) as { runId?: string }).runId === entry.runId
        ) {
          window.localStorage.removeItem(key);
        }
      } catch {
        // Best effort.
      }
      result.saved.push({ analysisId, runId: entry.runId, reportId: savedId });
      try {
        const l = await api.listVerificationJobs({ limit: 10 });
        const job = l.jobs.find(
          (j) =>
            j.analysisId === analysisId &&
            j.reportId == null &&
            (j.state === "claimed" || j.state === "expired"),
        );
        if (job) {
          await api.completeVerificationJob({
            jobId: job.id,
            reportId: savedId,
          });
        }
      } catch {
        // The report is saved; the server sweep links it too.
      }
    }
    return result;
  } finally {
    flushInFlight = false;
  }
}
