#!/usr/bin/env node
// Git Checkpoint & Rollback — dev-only helper (not app runtime).
//
//   node scripts/checkpoint.mjs save [name]     commit + annotated tag
//   node scripts/checkpoint.mjs list            newest checkpoints first
//   node scripts/checkpoint.mjs restore <tag> [--hard]
//
// `save` stages everything (git add -A), commits when there is
// anything to commit ("checkpoint: <name>"), and always lands an
// annotated tag named checkpoint-YYYYMMDD-HHMM-<slug> on the
// resulting HEAD — the timestamp keeps tag names unique, and a
// same-minute repeat gets a numeric suffix instead of colliding.
// `restore` is SAFE by default: it creates (or switches to) a
// recovery branch restore/<tag> from the tag and never touches the
// current branch's history. Only an explicit --hard resets the
// current branch to the tag.

import { execFileSync } from "node:child_process";

function git(args, { inherit = false } = {}) {
  const out = execFileSync("git", args, {
    encoding: "utf8",
    stdio: inherit ? "inherit" : "pipe",
  });
  return typeof out === "string" ? out.trim() : "";
}

function fail(message) {
  console.error(`checkpoint: ${message}`);
  process.exit(1);
}

function ensureRepo() {
  try {
    git(["rev-parse", "--git-dir"]);
  } catch {
    fail("this folder is not a git repository yet — run `git init` first.");
  }
}

function slugify(name) {
  const slug = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug || "manual";
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function tagExists(tag) {
  try {
    git(["rev-parse", "-q", "--verify", `refs/tags/${tag}`]);
    return true;
  } catch {
    return false;
  }
}

function cmdSave(rawName) {
  ensureRepo();
  const name = (rawName ?? "").trim() || "manual";
  git(["add", "-A"]);
  const staged = git(["status", "--porcelain"]);
  if (staged) {
    git(["commit", "-m", `checkpoint: ${name}`], { inherit: true });
  } else {
    console.log("checkpoint: no changes to commit — tagging the current HEAD.");
  }
  const base = `checkpoint-${timestamp()}-${slugify(name)}`;
  let tag = base;
  for (let n = 2; tagExists(tag); n++) tag = `${base}-${n}`;
  git(["tag", "-a", tag, "-m", `checkpoint: ${name}`]);
  console.log(tag);
}

function cmdList() {
  ensureRepo();
  let out = "";
  try {
    out = git([
      "tag",
      "-l",
      "checkpoint-*",
      "--sort=-creatordate",
      "--format=%(refname:short)%09%(creatordate:iso-local)%09%(subject)",
    ]);
  } catch {
    out = "";
  }
  if (!out) {
    console.log("checkpoint: no checkpoints yet — create one with `npm run checkpoint:save -- <name>`.");
    return;
  }
  for (const line of out.split("\n")) {
    const [tag, when, ...rest] = line.split("\t");
    console.log(`${tag}  ${when ?? ""}  ${rest.join("\t")}`);
  }
}

function cmdRestore(tag, hard) {
  ensureRepo();
  if (!tag) fail("restore needs a tag — run `npm run checkpoint:list` to see them.");
  if (!tagExists(tag)) fail(`tag "${tag}" does not exist — run \`npm run checkpoint:list\` to see the checkpoints.`);
  if (hard) {
    git(["reset", "--hard", tag], { inherit: true });
    console.log(`checkpoint: HARD restore done — the current branch was reset to ${tag}. Uncommitted work and later commits on this branch are no longer in its history (recoverable via git reflog).`);
    return;
  }
  const branch = `restore/${tag}`;
  const branchExists = (() => {
    try {
      git(["rev-parse", "-q", "--verify", `refs/heads/${branch}`]);
      return true;
    } catch {
      return false;
    }
  })();
  try {
    if (branchExists) {
      git(["switch", branch], { inherit: true });
      console.log(`checkpoint: switched to the existing recovery branch ${branch} (created earlier from ${tag}). Your previous branch and its work are untouched.`);
    } else {
      git(["switch", "-c", branch, tag], { inherit: true });
      console.log(`checkpoint: now on recovery branch ${branch}, created from ${tag}. Your previous branch and its work are untouched — switch back any time with \`git switch -\`.`);
    }
  } catch {
    fail("could not switch branches — you likely have uncommitted changes that conflict with the checkpoint. Save them first (`npm run checkpoint:save -- <name>`) or stash them, then restore again.");
  }
}

const [command, ...rest] = process.argv.slice(2);
switch (command) {
  case "save":
    cmdSave(rest.join(" "));
    break;
  case "list":
    cmdList();
    break;
  case "restore": {
    const hard = rest.includes("--hard");
    const tag = rest.find((a) => a !== "--hard");
    cmdRestore(tag, hard);
    break;
  }
  default:
    console.log("Usage:");
    console.log("  node scripts/checkpoint.mjs save [name]");
    console.log("  node scripts/checkpoint.mjs list");
    console.log("  node scripts/checkpoint.mjs restore <tag> [--hard]");
    process.exit(command ? 1 : 0);
}
