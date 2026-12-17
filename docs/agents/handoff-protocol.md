# Multi-Chat Handoff Protocol — Clone Studio Pro

Adopted with the Architectural Reset (user-approved 2026-12-02). This document holds the
operational detail behind the workflow rules in `AGENTS.md` and `CLAUDE.md`.
this file is the working reference for formats and gates.

## Roles

- **Main Chat — Architect & Publisher.** Owns the plan, the rulebook (`AGENTS.md`/`CLAUDE.md`),
  and all publishing. Issues scoped handoffs, re-reads every fix report against the real
  `git diff --stat` + changed files, publishes to Live, verifies the live `BUILD_ID`, and is
  the ONLY chat that asks the user to test anything.
- **Side-Chat Fixer — Scoped Writer (backend / scraper / gates).** Executes one handoff at a
  time inside its allowed scope. Never publishes. Never asks the user to test.
- **Side-Chat UI Polish — Scoped Writer (client shell only).** Small presentation/copy tweaks:
  max 2 client UI files (3 only with a shared CSS token file), ZERO backend, analyzer,
  exporter, schema, state/logic, `package.json`, or rulebook changes. Never publishes.

## Single-Writer Lock

Exactly ONE chat writes files, runs git operations, or runs `npm run verify` at a time on the
shared working tree. Zone/file splitting does NOT make parallel writing safe (shared
`.git/index`, dev server, and verify runs collide). While a side chat holds the lock, Main is
frozen on code. True parallelism requires separate git worktrees on separate branches with a
declared non-overlapping scope, merged one branch at a time by Main with the verify gate run
after each merge.

## Bookend Checkpoints

- Main runs `npm run checkpoint:save -- <name>` immediately BEFORE issuing a handoff.
- The writer runs `npm run checkpoint:save -- <name>` as soon as `npm run verify` passes 100%.
- Every report names its checkpoint tags exactly. `*.tsbuildinfo` is gitignored and never
  counts as tree dirt.

## Bounded Repair Loop (hard ceiling: 3 rounds)

A handoff is executed in at most 3 repair rounds. The writer STOPS and escalates immediately
when any of these holds:

- the scoped work is not fixed within 3 rounds;
- the identical error repeats across 2 consecutive rounds (wrong root-cause diagnosis);
- the fix would need a Do-Not-Touch file or a shared schema/architecture change;
- verify shows a regression in another module.

An unbounded "retry until green" loop is PROHIBITED — it invites gaming the gate (loosening
assertions, unrelated hacks) instead of fixing the root cause. A partial green is an
ESCALATED report, never a PASS.

## Verify Gate

Never report PASS unless `npm run verify` passes 100%, locked regression baselines included.
Every report carries the verify output's pass/fail counts, not a paraphrase.

## Handoff Formats (mandatory)

### Main → Fixer

```
[HANDOFF TO SIDE-CHAT FIXER]
Baseline checkpoint: <tag>
Error: <2–3 lines>
Repro: <exact failing command/test>
Allowed scope: <files/dirs>
Do-Not-Touch: <files>
Skills: <names from the §7 routing table>
Pass criteria: npm run verify 100% green + <handoff-specific criteria>
```

### Fixer → Main

```
[FIX REPORT TO MAIN CHAT]
Status: PASS (Round X/3) | ESCALATED (<reason>)
Result state: CODE_READY_UNPUBLISHED
New checkpoint: <tag>
Root cause & fix: <2–4 lines>
Changed files: <exact git diff --stat>
Verify output: <pass/fail counts>
AGENTS.md rule proposal: None | <1–2 line rule, Symptom → Root Cause → Mandatory Rule>
```

### UI Polish → Main

```
[UI UPDATE TO MAIN CHAT]
Checkpoint: <tag-name> | Live rebuild needed: Yes/No
Changes: <1–2 lines> | Files (git diff --stat): <list>
Verify: <command & pass count> | Escalations: None / <item>
Result state: CODE_READY_UNPUBLISHED
```

## Publish Gate (Checkpoint ≠ Live)

A side-chat PASS means exactly one thing: **CODE_READY_UNPUBLISHED**. Four states are always
distinct: repo checkpoint / published live build / the user's open browser tab / the loaded
Chrome Companion extension. Main closes the gap in this order:

1. Publish the checkpoint to Live.
2. Confirm repo SHA = live BUILD_ID = bridge BUILD_ID (BUILD_ID is generated from the git
   short SHA at build time — a mismatch is a defect, not a typo).
3. If the round touched Companion files, tell the user to reload the extension in
   `chrome://extensions` and F5 the source tabs (already-open tabs keep running the old
   capture code until reloaded).
4. Only then invite the user to test — LIVE_CONFIRMED is stated explicitly, never implied
   by "published".

## Rulebook Changes

A new rule enters `AGENTS.md`/`CLAUDE.md` (kept byte-identical, ≤150 lines) only when an
error repeats (2nd occurrence or later) or is a serious architectural trap, formatted
Symptom → Root Cause → Mandatory Rule. Side chats PROPOSE rules in their reports; Main writes
them. One-off errors and typos get no rule.

## Codex and AGY

- **Codex (85%)** — Primary executor: receives task, analyses, plans, writes code directly, runs tests, and self-repairs (leveraging Codex quota). Codex owns the full development loop.
- **AGY via CLI (15%)** — Narrow specialist role: do NOT use AGY for bulk code generation. Invoke AGY at most **once**, at the final step, to:
  - Review the git diff for logic depth or subtle bugs
  - Deep-dive a failure after **Codex has attempted repair twice and still not passed**
  - Prefer **Neon** model for hard bug/logic analysis, **Hydrogen** for review/optimisation (if CLI supports model selection)
- **Fallback:** If AGY quota exhausted or CLI errors, Codex escalates internal reasoning (high-reasoning mode) to finish the task.
- Use the agy-worker skill and its delegate_to_agy.ps1 wrapper. Run an audit in read-only mode while Codex holds the writer lock.

Use the [Stage 3 runbook](../qa/stage-3.md) for release readiness and the [checkpoint guide](git-checkpoint.md) before tagging a shared tree.
