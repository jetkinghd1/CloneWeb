// Handover return (cross-platform Bun, no shell scripts).
// Collects your work for the owner: git status, diff stat, full patch of tracked
// changes, and a JSON summary — written into handover-data/inbox/.
// Zip that inbox folder (or the whole tree) and send it back. Nothing is uploaded.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const run = (args: string[]) => {
  const p = Bun.spawnSync(["git", ...args], { cwd: root });
  return p.stdout.toString();
};
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const inbox = join(root, "handover-data", "inbox");
mkdirSync(inbox, { recursive: true });

const summary = {
  returnedAt: new Date().toISOString(),
  baseStamp: "80 · 4082f36",
  head: run(["rev-parse", "HEAD"]).trim(),
  branch: run(["rev-parse", "--abbrev-ref", "HEAD"]).trim(),
  status: run(["status", "--short"]).split("\n").filter(Boolean),
  diffStat: run(["diff", "--stat", "HEAD"]).trim(),
  logSinceBase: run(["log", "--oneline", "762f2fb..HEAD"]).split("\n").filter(Boolean),
};
writeFileSync(join(inbox, `return-${stamp}.json`), JSON.stringify(summary, null, 1));
writeFileSync(join(inbox, `return-${stamp}.patch`), run(["diff", "HEAD"]));
console.log(`return package written: handover-data/inbox/return-${stamp}.json + .patch`);
console.log("Zip handover-data/inbox/ (or the whole folder) and send it to the owner.");
