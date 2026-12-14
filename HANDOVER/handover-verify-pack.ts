// Handover pack verification (cross-platform Bun).
// Checks: manifest SHA-256 inventory, build stamp, no symlinks, no .sh files,
// NTFS-safe names (reserved names, trailing dot/space, case collisions, path length).
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(import.meta.dir, "..");
let failures = 0;
const fail = (msg: string) => { failures++; console.log("FAIL", msg); };

// build stamp
const info = readFileSync(join(root, "client/src/build-info.ts"), "utf8");
if (!info.includes('BUILD_ID = "80 · 4082f36"')) fail("BUILD_ID is not 80 · 4082f36");
else console.log("stamp OK: 80 · 4082f36");

// manifest hashes (handover-data + HANDOVER only; source tree is git-verified)
const manifest = JSON.parse(readFileSync(join(root, "handover-data/manifest.json"), "utf8"));
let checked = 0;
for (const entry of manifest.files) {
  const p = join(root, entry.path);
  if (!existsSync(p)) { fail(`missing ${entry.path}`); continue; }
  const hash = createHash("sha256").update(readFileSync(p)).digest("hex");
  if (hash !== entry.sha256) fail(`hash mismatch ${entry.path}`);
  checked++;
}
console.log(`manifest files checked: ${checked}`);

// tree hygiene
const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const seen = new Map<string, string>();
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    if (name === ".git" || name === "node_modules") continue;
    const p = join(dir, name);
    const rel = relative(root, p).split("\\").join("/");
    const st = lstatSync(p);
    if (st.isSymbolicLink()) fail(`symlink ${rel}`);
    if (name.endsWith(".sh")) fail(`shell script ${rel}`);
    if (reserved.test(name) || /[. ]$/.test(name)) fail(`NTFS-unsafe name ${rel}`);
    if (rel.length > 200) fail(`path too long (${rel.length}) ${rel}`);
    const lower = rel.toLowerCase();
    if (seen.has(lower) && seen.get(lower) !== rel) fail(`case collision ${rel} vs ${seen.get(lower)}`);
    seen.set(lower, rel);
    if (st.isDirectory()) walk(p);
  }
};
walk(root);
console.log(failures === 0 ? "verify-pack OK" : `verify-pack FAILED (${failures})`);
process.exit(failures === 0 ? 0 : 1);
