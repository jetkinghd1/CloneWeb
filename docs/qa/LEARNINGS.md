# LEARNINGS — Clone Studio Pro self-learning layer

Human-readable summary ONLY. This file carries **no PASS/FAIL authority**:
the defect ledger (`defect-ledger.json`), the ratchet locks
(`ratchet-locks.json`) and the scoreboard (`scoreboard.md`) keep theirs.
If this file and the ledger disagree, the ledger wins.

## What lives here

- `checks.json` — the check registry: every verification check, its
  policy, and its applicability condition. Applicability is derived from
  SOURCE evidence (the captured manifest), never from whether the clone
  happened to generate a module. A check the source evidence calls for
  that did not run is a **verification-system failure**, not a PASS —
  `computeVerificationReport` reconciles expected-vs-ran on every run
  (`checkReconciliation`) and a missing expected check makes
  CLONE_READY impossible.
- `cases/<case-id>.json` — reproducible incident records: what broke,
  what was ruled, the mechanism that carries the ruling, and the guard
  that keeps it from regressing. Seeded with Carbon's Q1–Q5 rulings
  from Build 48 (2026-12-03).

## Case index

| Case | One line |
| --- | --- |
| carbon-q1-geometry-unit | Role-Box parity compares TOP-LEVEL sections; the probe aggregates stamped sub-regions before pairing; regions are never merged at build. |
| carbon-q2-versioned-verdicts | Verdicts are versioned and re-evaluated; staleness is per-field — a missing optional sensor field unverifies only its own gate. |
| carbon-q3-manual-capture | Anti-clone pages enter the Vault through the popup's manual capture, riding the identical pipeline as Sync. |
| carbon-q4-videos-scope | Video parity counts one eligible set on both sides: visible <main> sections, app slots and loop clones excluded, deduped by normalized URL. |
| carbon-q5-opaque-dom | The opaque-DOM AND formula is ratified; main resolution and readable-word counting are hygiene-fixed; canvas density fires only at CORE thresholds. |

## Working rules this layer encodes

- **Green because nothing ran is a failure.** Every report reconciles
  the checks the source evidence required against the checks that
  actually ran.
- **CORE/BODY work profiles order fix/eye priority only.** They never
  change a threshold anywhere.
- A new incident becomes a case file when it changes a rule, a scope,
  or a verdict contract — not for ordinary defects (those live in the
  ledger).
