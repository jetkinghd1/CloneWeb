// Shared single-instance lock for the verify gates that bind
// the stub bridge port 4173 (verify:ambient, verify:canvasbridge,
// verify:ui). Two gates running at once used to collide with
// EADDRINUSE and report a fake FAIL (twice on 2026-11-30, incl.
// a full-chain run whose canvasbridge leg died 0/1 while a
// standalone canvasbridge held the port). The lock makes a
// second gate WAIT for the first (up to the timeout) and then
// fail fast with a clear reason — never a red herring.
//
// Usage: import { acquireVerifyLock } from "./verify-lock.mjs";
//        await acquireVerifyLock("verify:canvasbridge");
// The lock auto-releases on process exit (including crashes,
// via the exit hook + a stale-pid check on acquire).

import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Portable script dir: import.meta.dir is Bun-only — verify:ui
// runs this module under plain node, where it is undefined
// (first full-chain run of the lock died on exactly that).
const LOCK_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  ".verify-gates.lock",
);
const WAIT_MS = 180_000;
const POLL_MS = 500;

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function acquireVerifyLock(gateName) {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    try {
      writeFileSync(
        LOCK_PATH,
        JSON.stringify({ pid: process.pid, gate: gateName, at: new Date().toISOString() }),
        { flag: "wx" },
      );
      break;
    } catch {
      // Lock exists: inspect the holder.
      let holder = null;
      try {
        holder = JSON.parse(readFileSync(LOCK_PATH, "utf8"));
      } catch {}
      if (holder && !pidAlive(holder.pid)) {
        try { unlinkSync(LOCK_PATH); } catch {}
        continue; // stale lock — take it
      }
      if (Date.now() > deadline) {
        throw new Error(
          `verify lock busy: ${holder?.gate ?? "unknown gate"} (pid ${holder?.pid ?? "?"}) has held the 4173 gate lock since ${holder?.at ?? "?"} — refusing to collide (EADDRINUSE guard)`,
        );
      }
      await sleep(POLL_MS);
    }
  }
  const release = () => {
    try {
      const cur = JSON.parse(readFileSync(LOCK_PATH, "utf8"));
      if (cur.pid === process.pid) unlinkSync(LOCK_PATH);
    } catch {}
  };
  process.on("exit", release);
  return release;
}

export function verifyLockPath() {
  return LOCK_PATH;
}

export function verifyLockExists() {
  return existsSync(LOCK_PATH);
}
