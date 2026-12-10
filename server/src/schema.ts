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

// Cloud Capture Vault (Build 43, WS2 — Carbon "Cloud Capture
// Vault"): one row per benchmark URL holding the full
// CAPTURE_SCHEMA_V2 payload (renderedHtml + cssBundle +
// shopifyProductJson + elementGeometryMap + tickDeltas) captured
// by Companion 2.0 in the user's own Chrome. A draft built from a
// non-expired vault entry needs ZERO HTTP requests to the store,
// and parity oracles pair against this same snapshot — the
// contract Render(Extract(S_T0)) === S_T0. Entries expire 14
// days after capture (expires_at stamped by the save action).
export const captureVault = sqliteTable(
  "capture_vault",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    url: text("url").notNull(),
    payloadJson: text("payload_json").notNull(),
    capturedCurrency: text("captured_currency").notNull().default(""),
    companionVersion: text("companion_version").notNull().default(""),
    capturedAt: integer("captured_at", { mode: "timestamp_ms" }).notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    // Build 43 amendment (Carbon Q5): the canonical-5 verdict
    // evaluated once on this snapshot at [Sync]; drafts
    // inherit it. verdictContract stamps the trigger
    // contract version that produced the verdict.
    cloneabilityVerdict: text("cloneability_verdict").notNull().default(""),
    cloneabilityTriggers: text("cloneability_triggers").notNull().default("[]"),
    verdictContract: text("verdict_contract").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("capture_vault_url_unique").on(t.url)],
);

// Client presence heartbeat (Build 43, WS3): the open app tab
// writes one row per machine every ~10s. The preflight gate reads
// the freshest row and refuses to queue verification work when
// the user side is not actually ready (stale presence, outdated
// Companion, unreachable bridge) instead of queueing jobs that
// silently expire — the owner-as-manual-bridge failure mode.
export const clientPresence = sqliteTable(
  "client_presence",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    machineLabel: text("machine_label").notNull(),
    appBuildId: text("app_build_id").notNull().default(""),
    companionVersion: text("companion_version").notNull().default(""),
    bridgeReachable: integer("bridge_reachable").notNull().default(0),
    bridgeBuildId: text("bridge_build_id").notNull().default(""),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("client_presence_machine_unique").on(t.machineLabel)],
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
    // Build 80 (ruling step 1): attempt/lease/version — the
    // server-authoritative state plane (see job-state.ts).
    attemptId: text("attempt_id"),
    leaseExpiresAt: integer("lease_expires_at", { mode: "timestamp_ms" }),
    version: integer("version").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("analysis_jobs_run_id_unique").on(t.runId)],
);

// Auto-verification jobs (2026-11-28): a verification run queued
// server-side (by the main chat) for a saved analysis, claimed by
// the user's own machine through the Chrome Companion's service
// worker (pairing-secret authenticated), executed by the app page
// with the exact manual "Chạy lại" core, and settled with the
// stored report's id. States: queued → claimed → reported |
// failed | expired. An expired job NEVER produces a report.
export const verificationJobs = sqliteTable("verification_jobs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  analysisId: integer("analysis_id").notNull(),
  state: text("state", {
    enum: ["queued", "claimed", "reported", "failed", "expired"],
  }).notNull(),
  reportId: integer("report_id"),
  failReason: text("fail_reason").notNull().default(""),
  // Build 80 (ruling steps 1+3): claim = 30s lease under a
  // unique attemptId, renewed by heartbeat; attempts counts
  // claims for the requeue budget (see job-state.ts).
  attemptId: text("attempt_id"),
  leaseExpiresAt: integer("lease_expires_at", { mode: "timestamp_ms" }),
  version: integer("version").notNull().default(0),
  attempts: integer("attempts").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Auto-ingestion capture jobs (Build 64 WS4, Gemini ruling
// Q-D): a pasted link becomes a job BEFORE any draft exists.
// The app page claims the job (session + active pairing,
// same gate as verification claims), fires bridge:sync_capture
// through the Companion relay, then builds the draft from the
// fresh Vault entry and settles READY with the analysis id.
// States: queued -> claimed -> capturing -> building_draft ->
// ready | failed; claimed/capturing with no Companion ->
// needs_companion_capture (auto-resuming: the job becomes
// claimable again when its claim window lapses). A job NEVER
// produces a geometry-less server-fetch draft.
export const captureJobs = sqliteTable("capture_jobs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  url: text("url").notNull(),
  state: text("state", {
    enum: [
      "queued",
      "claimed",
      "capturing",
      "building_draft",
      "needs_companion_capture",
      "ready",
      "failed",
      "expired",
    ],
  }).notNull(),
  analysisId: integer("analysis_id"),
  failReason: text("fail_reason").notNull().default(""),
  // Build 80 (ruling step 1): attempt/lease/version.
  attemptId: text("attempt_id"),
  leaseExpiresAt: integer("lease_expires_at", { mode: "timestamp_ms" }),
  version: integer("version").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Singleton (id = 1): the SHA-256 hash of the auto-verification
// pairing secret. The secret itself is generated in the Companion
// popup, kept in the extension's local storage, and typed ONCE
// into the app — only its hash ever reaches the server, and
// nothing about it is ever returned by an action.
export const appPairing = sqliteTable("app_pairing", {
  id: integer("id").primaryKey(),
  secretHash: text("secret_hash").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
