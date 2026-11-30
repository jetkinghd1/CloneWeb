// One-time / on-demand sweep for orphaned derived transcode
// objects (2026-11-30). transcodeStoredVideo writes its result
// as an UNREGISTERED <key>-720p object in the blob store; the
// mirror reads it back into a registered put and — since the
// deleteDerivedBlob contract landed — deletes the derived
// file itself. Objects left behind by analyses that ran
// BEFORE that contract existed are swept by this script.
//
// The rule mirrors the contract exactly, fail-closed:
// a file is deleted only when (1) its key is the exact -720p
// derivation of a REGISTERED key, (2) the derived key itself
// is NOT registered, and (3) no registry row owns its
// object_id. Anything else on disk is left untouched.
//
// Usage: bun scripts/cleanup-derived-blobs.mjs [--dry-run]
import { createHash } from "node:crypto";
import { existsSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";

const dryRun = process.argv.includes("--dry-run");
const root = process.cwd();
const db = new Database(join(root, "blobs", "index.sqlite"), {
  readonly: true,
});
const rows = db.query("SELECT key, object_id FROM blobs").all();
db.close();

const registeredKeys = new Set(rows.map((r) => r.key));
const registeredIds = new Set(rows.map((r) => r.object_id));
const objectIdOf = (key) =>
  createHash("sha256").update(key).digest("hex");
const derivedOf = (key) =>
  key.toLowerCase().endsWith(".mp4")
    ? `${key.slice(0, -4)}-720p.mp4`
    : `${key}-720p`;

let deleted = 0;
let bytes = 0;
for (const { key } of rows) {
  const derived = derivedOf(key);
  if (registeredKeys.has(derived)) continue;
  const oid = objectIdOf(derived);
  if (registeredIds.has(oid)) continue;
  const file = join(root, "blobs", "objects", oid.slice(0, 2), oid);
  if (!existsSync(file)) continue;
  const size = statSync(file).size;
  console.log(`${dryRun ? "WOULD DELETE" : "DELETED"}  ${derived}  ${size} bytes`);
  if (!dryRun) rmSync(file);
  deleted += 1;
  bytes += size;
}
console.log(
  `${dryRun ? "DRY RUN — " : ""}${deleted} orphan object(s), ${bytes} bytes (${(bytes / 1024 / 1024).toFixed(2)} MiB)`,
);
