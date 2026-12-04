// Build 53 (Carbon B): the physical hold guard. When Main
// holds a handoff, the worktree's .lease.json flips to
// HELD and every verify entrypoint must refuse to run —
// a stop order is a filesystem fact, not a chat request.
// Absent file (the canonical tree, Main's own runs) =
// no lease, no restriction.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const leasePath = join(process.cwd(), ".lease.json");
if (existsSync(leasePath)) {
  let lease = null;
  try {
    lease = JSON.parse(readFileSync(leasePath, "utf8"));
  } catch {
    lease = null;
  }
  if (lease && lease.state !== "ACTIVE") {
    console.error(
      `FATAL: LEASE HELD BY MAIN (${lease.heldReason ?? "no reason recorded"}) — STOP ALL WORK IMMEDIATELY`,
    );
    process.exit(78);
  }
}
