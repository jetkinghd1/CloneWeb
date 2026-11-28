// Drizzle schema for Clone Studio Pro.
//
// One row per page analysis: the URL the user pasted, what the page was,
// which fetch path produced the data, and the full extracted form draft
// (JSON) so a past clone can be reopened and re-exported later.

import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const analyses = sqliteTable("analyses", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  url: text("url").notNull(),
  pageTitle: text("page_title").notNull(),
  // "shopify-json" when the store's /products/<handle>.js endpoint answered,
  // "html" when only the raw page HTML was readable.
  source: text("source", { enum: ["shopify-json", "html"] }).notNull(),
  formJson: text("form_json").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// One row per editor Save snapshot of a project (an analyses row):
// the full editor state (form + module list) as one JSON payload, so
// Version History can roll the project back to any saved point.
export const snapshots = sqliteTable("snapshots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  analysisId: integer("analysis_id").notNull(),
  label: text("label").notNull(),
  payloadJson: text("payload_json").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// One row per Auto-Verification report (2026-11-28): the per-check
// states computed from the telemetry the in-page probe measured in
// the user's own Chrome via the Local Preview bridge, stored with
// the draft so the editor panel reopens with its last verdict.
export const verificationReports = sqliteTable("verification_reports", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  analysisId: integer("analysis_id").notNull(),
  runId: text("run_id").notNull(),
  reportJson: text("report_json").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// One row per Source Behavior Manifest captured by the Chrome
// Companion on a source page, keyed by the page URL: the runtime
// behavior (video playing/muted, countdown ticking, gallery and
// accordion behavior, rendered price format) a static fetch can
// never observe. A later analysis of the same URL attaches it and
// the parity checks compare clone probes against it; no row means
// parity stays UNVERIFIED.
export const sourceManifests = sqliteTable(
  "source_manifests",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    url: text("url").notNull(),
    manifestJson: text("manifest_json").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("source_manifests_url_unique").on(t.url)],
);

// One row per analyzeUrl run, keyed by the client-supplied runId:
// created the moment a run starts (status "running") and updated as
// the pipeline advances, so a run that dies mid-pipeline still
// leaves a trace the client can poll — instead of 4 minutes of
// silence followed by a stale draft from an earlier run.
export const analysisJobs = sqliteTable(
  "analysis_jobs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    runId: text("run_id").notNull(),
    url: text("url").notNull(),
    status: text("status", {
      enum: ["running", "completed", "completed_with_warnings", "failed"],
    }).notNull(),
    stage: text("stage").notNull(),
    errorMessage: text("error_message").notNull().default(""),
    analysisId: integer("analysis_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("analysis_jobs_run_id_unique").on(t.runId)],
);
