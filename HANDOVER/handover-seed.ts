// Handover seed (cross-platform Bun, no shell, no symlinks).
// Materializes local data from handover-data/ into the working tree:
//   handover-data/blobs/  -> ./blobs/   (referenced media + filtered index)
//   handover-data/{drafts,vault,manifests,reports}/*.json -> ./app.db (local inspection DB)
// The LIVE app data stays server-side; this seed is for local Codex work only.
// Idempotent: existing ./blobs and ./app.db are backed up with a timestamp suffix first.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";

const root = join(import.meta.dir, "..");
const hd = join(root, "handover-data");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");

for (const name of ["blobs", "app.db"]) {
  const p = join(root, name);
  if (existsSync(p)) {
    renameSync(p, `${p}.pre-seed-${stamp}`);
    console.log(`backed up existing ${name}`);
  }
}

mkdirSync(join(root, "blobs"), { recursive: true });
cpSync(join(hd, "blobs", "objects"), join(root, "blobs", "objects"), { recursive: true });
cpSync(join(hd, "blobs", "index.sqlite"), join(root, "blobs", "index.sqlite"));
console.log("blobs materialized");

const db = new Database(join(root, "app.db"));
db.exec(`
CREATE TABLE analyses (id INTEGER PRIMARY KEY, url TEXT, page_title TEXT, source TEXT, form_json TEXT, created_at INTEGER);
CREATE TABLE capture_vault (id INTEGER PRIMARY KEY, url TEXT, payload_json TEXT, captured_currency TEXT, companion_version TEXT, captured_at TEXT, expires_at TEXT, created_at TEXT, updated_at TEXT, cloneability_verdict TEXT, cloneability_triggers TEXT, verdict_contract TEXT);
CREATE TABLE source_manifests (id INTEGER PRIMARY KEY, url TEXT, manifest_json TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE verification_reports (id INTEGER PRIMARY KEY, analysis_id INTEGER, run_id TEXT, report_json TEXT, created_at TEXT);
`);
const load = (dir: string) =>
  readdirSync(join(hd, dir)).filter((f) => f.endsWith(".json") && f !== "index.json")
    .map((f) => JSON.parse(readFileSync(join(hd, dir, f), "utf8")));

for (const d of load("drafts"))
  db.query("INSERT INTO analyses VALUES (?,?,?,?,?,?)")
    .run(d.id, d.url, d.pageTitle, d.source, JSON.stringify(d.form), d.createdAt);
for (const v of load("vault"))
  db.query("INSERT INTO capture_vault (id,url,payload_json,captured_currency,companion_version,captured_at,expires_at,cloneability_verdict) VALUES (?,?,?,?,?,?,?,?)")
    .run(v.id, v.url, JSON.stringify(v.payload), v.capturedCurrency, v.companionVersion, v.capturedAt, v.expiresAt, v.cloneabilityVerdict);
for (const m of load("manifests"))
  db.query("INSERT INTO source_manifests VALUES (?,?,?,?,?)")
    .run(m.id, m.url, JSON.stringify(m.manifest), m.createdAt, m.updatedAt);
for (const r of load("reports"))
  db.query("INSERT INTO verification_reports VALUES (?,?,?,?,?)")
    .run(r.id, r.analysisId, r.runId, JSON.stringify(r.report), r.createdAt);
db.close();
console.log("app.db seeded (drafts, vault captures, manifests, latest reports)");
console.log("seed OK");
