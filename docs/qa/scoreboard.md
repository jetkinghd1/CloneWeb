# Clone Studio Pro — Benchmark Scoreboard

The ONLY quality summary for the 4 benchmark pages. The 0–100 headline score is retired (Carbon Ratchet, 2026-12-02): a page is reported by SHIP_STATUS, locked sections, P0 hard blockers and open ledger defects — never by a single number. Defect detail: `docs/qa/defect-ledger.json`. Lock contracts: `docs/qa/ratchet-locks.json` (locks snapshot at Stage 3 sign-off; empty until the first VERIFIED_LOCKED section).

Last updated: 2026-12-02 (Amended Handoff 4B round). Live build: **40 · 86b9a73**. Companion floor: 1.14.0 (1.15.0 ships with Build 41 — probe contract 2.0).

| Page | Draft on file | Draft freshness | SHIP_STATUS | Locked sections | P0 hard blockers | Open ledger defects |
|---|---|---|---|---|---|---|
| Stepprs | 141 (Companion 1.14.0 payload, score 96, partial=false) | FRESH on build 40 | **BLOCKED** | 0 (ratchet locks start at Build 41 Stage 3) | SEMANTIC_VISUAL_INVERSION (D1 gallery merged 14 vs 5 · D2 FAQ rendered twice) · geometry collapse class (D3, report 136: 6 modules PASS, worst drift 2366%) · D4 UGC slider renders empty · D5 home thumbnails name-only | STEP-V1…V6 CODE_COMMITTED (4B fixes landed, awaiting Build 41 Stage 3) · STEP-3B-GEOM OPEN · STEP-4B-DISTILL + STEP-4B-THUMB CODE_COMMITTED |
| CloudSole | 138 (build-37 pipeline) | STALE | **BLOCKED** | 0 | RAW_TEMPLATE_LEAK · CLONED_REPEATER_CARDS · BROKEN_MEDIA_OR_TOFU_GLYPHS · HORIZONTAL_OVERFLOW_BLOWOUT · DEAD_INTERACTIVE | CS-1, CS-2, CS-3, CS-4, CS-5 (5, CODE_COMMITTED) |
| FeetyFirst | 136 (build-37 pipeline) | STALE | **BLOCKED** | 0 | STALE_DRAFT (eye pass pending) | pending first eye pass |
| Steppillow | 140 (build-37 pipeline) | STALE | **BLOCKED** | 0 | STALE_DRAFT (eye pass pending) | pending first eye pass |

Ledger totals: 14 defects — 13 CODE_COMMITTED, 1 OPEN (STEP-3B-GEOM), 0 VERIFIED_LOCKED. No defect closes without all 4 Ratchet proofs; `liveFreshDraftProof` stays null until a fresh draft on the live build passes Stage 3 + visual sign-off.

## How a page reaches CLONE_READY

1. Fresh draft created on the live build (draft.createdBuildId === LIVE_BUILD_ID, Companion ≥ floor).
2. All 7 P0 hard blockers = 0 on the Stage 3 report.
3. Stage 3A behaviour 9/9 VERIFIED_PASS; Stage 3B visual semantics 7/7 PASS; geometry ≥ 85% of eligible modules (Stepprs closure bar).
4. Muse eye pass (Visual Audit Pack, top to bottom vs source) finds 0 open defects; owner side-by-side sign-off (Stepprs at phase closure).
5. Every defect closed in the ledger carries all 4 VERIFIED_LOCKED proofs; clean sections are snapshotted into `ratchet-locks.json` and can only stay locked or block CI — the locked count never decreases.
