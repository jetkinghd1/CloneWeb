// Drizzle schema for Clone Studio Pro.
//
// One row per page analysis: the URL the user pasted, what the page was,
// which fetch path produced the data, and the full extracted form draft
// (JSON) so a past clone can be reopened and re-exported later.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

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
