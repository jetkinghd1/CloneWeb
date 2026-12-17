# Starter prompt — paste this into Codex first

You are taking over **Clone Studio Pro** at **stamp 80 · 4082f36** in this local copy.
The owner works by voice, in Vietnamese, with short messages. He judges work by what
renders on his own machine, not by internal green checks. Keep reports short, concrete,
and numbered when you need an answer from him.

**Do not edit code yet.**

First, read in full:
1. `HANDOVER/README.md` — state, topology, 12-page baseline, laws, task order.
2. The project rule file your tool loads (`AGENTS.md` or `CLAUDE.md`, byte-identical).
3. `DATA-PLAN.md`.
4. The skills under `.agents/skills/` and any skill docs the README/AGENTS point to.
5. `HANDOVER/rulings/` — 01 execution plane, 02 census/triage/SlotContentTrace/archetype,
   03 conservation/capability/claim-loop.
6. `docs/qa/defect-ledger.json` (the defect ledger) and
   `handover-data/pages-evidence-stamp-80.json` (12-page evidence; `null` = unmeasured).

Then run, in order:

```text
bun install
bun run handover:seed
bun run handover:verify-pack
bun run typecheck
bun test tests/
```

Then report back, in one message:
1. **Baseline:** seed/verify-pack/typecheck/test results, exact pass/fail counts.
2. **Rule confirmation:** restate the non-negotiable laws from the README in your own
   words (oracle rule, IR + counterfactual, census-first, 2×2 triage, SlotContentTrace,
   stamp discipline, freeze + Contract B) so the owner can see you hold them.
3. **Proposed sequence:** your plan for phases 2–4 (stamp-80 four-step acceptance,
   fresh FeetyFirst/Steppillow captures, large geometry round), with what you need
   from the owner's machine at each step.

**Wait for the owner's go-ahead before editing any code.**
