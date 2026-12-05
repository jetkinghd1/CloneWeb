# Build 55 Completion (build55c-h1) — Scope Ledger

Direction: Main, from the Fixer's trace of the 15 remaining geometry FAILs
(`files/truy-vet-hinh-hoc-con-lai-2026-12-05.md`). SCOPE CORRECTED by Main
2026-12-05 14:27 per the Gemini round-2 verdict — **Option C**
(`files/gemini-phan-quyet-vong2-build55-2026-12-05.md`): close Build 55
with exactly the ratio-box distillation fix + the measurement-plane item,
tighten R6b to Gemini's verdict semantics, and move R2–R5 to the Build 56
manifest (inventoried, not cancelled). Every item ends CODE_COMMITTED,
CLOSED_INVALID-with-evidence, or MOVED→Build 56 with its state recorded.
READY_FOR_STAGE_3 requires zero OPEN / IN_PROGRESS / AWAITING_APPROVAL.

| # | Item | Class | Disposition |
|---|------|-------|-------------|
| R1 | Dawn ratio-box distillation loss (`--ratio-percent` / padding-bottom): belt fires over surviving section ratio rules and double-forms boxes that already have a forming rule — 3 modules (Stepprs d29cde86, FeetyFirst 073f59a8, CloudSole b42e9294) | A | **CODE_COMMITTED** — belt split into two independently-gated fallbacks (ratio box, img fill); ratio gate accepts any media-family forming rule (modifier classes, ::before/::after spacers, aspect-ratio) and its padding sits at `:where()` zero specificity so a section rule always wins. Tests: `tests/build55c-r1-ratio-belt.test.ts` (7, incl. Gemini's mutation counterfactual: the same section shape at --ratio-percent 56.25% vs 125% — each value flows through verbatim, belt OFF at both). |
| R6a | Measurement plane: source module-box map (CloudSole 02d88229 recorded ≈1993px vs real render 1456px) | A | **CLOSED_INVALID as scoped** — direct derivation in this round: `deriveRoleBoxesFromGeometry` on the stored capture returns AR 0.288 == the map's own truth (section 1441×415); the map contains ZERO entries wider than 1600px; the trace's ≈1993px figure is irreproducible from the stored capture (it was an arithmetic slip in the trace: width derived from AR assuming height 574; the source height is 415). No adapter bug exists to fix. Gemini's rider holds: the coordinate-calibration test set must stay at zero error — discharged by the full verify chain (calibrations gate + unit suite) in this round. The module's residual FAIL is clone-side (missing multicolumn component CSS), inventoried as B55C-MULTICOLUMN-CSS → Build 56. |
| R6b | Verdict semantics tightened to Gemini Option C (no self-made exemptions) | A | **CODE_COMMITTED** — (1) CloudSole 9f51d82d records **UNVERIFIED_MISSING_FIELD("videoIntrinsicDimensions")**: a mediaFrame failure on a video-formed source frame (new pure detector `videoFormedSourceFrame`: a VIDEO filling ≥55% of the frame at a matching aspect) reclassifies the module's verdict record to UNVERIFIED with `missingField` recorded — thresholds unchanged; neither PASS nor EXEMPT; BehaviorProbe 2.1 (Build 56) closes it. (2) The empty app-slot pair earns EXEMPT_DYNAMIC_SLOT only with **source-contract evidence** (`sourceSectionAppSlotEvidence`: a `<product-recommendations>` mount / related-products section id / review-app mount class in the capture geometry) — Stepprs idx:8's section IS such a mount (empty `<product-recommendations>` element, 1662×128, populated at runtime), so its exemption now stands on evidence; without it a pair stays FAIL → Build 56 content group. The earlier self-made EXEMPT_UNRECONSTRUCTABLE_SOURCE and the clone-label app-slot exemption were removed, and the bake aspect guard built earlier in this round was reverted and inventoried to Build 56. Tests: `tests/build55c-r6b-gemini-semantics.test.ts` (6, incl. counterfactuals both ways). B55-BAKE-MEDIA ledger entry corrected per the trace + Option C. |
| R2 | Hover-layer in-flow inflation (CloudSole c046b9b9) | A | **MOVED → Build 56** (geometry/formation group). State at handover: INVESTIGATED, premise disproven by measurement (no hover layer exists — one `.media`, one img, childCount 1); corrected mechanism recorded (ledger B55C-HOVER-STRETCH: card__media flex-stretch on a wider clone card column). No code was written for R2. Inventory: `files/build56-inventory-from-55c-2026-12-05.md`. |
| R3 | Buy-box gallery measured box (Steppillow 8ba92a95) | A | **MOVED → Build 56** (Tier-A group). State at handover: CODE WRITTEN + UNIT-TESTED in this round (5 tests green: `buyBoxSlide` evidence-tagged IR from the geometry map + renderer consumption + counterfactuals), then REVERTED on the scope correction; preserved in `hidden_files/build56-inventory-from-55c/`. |
| R4 | Footer stacking (Stepprs 0db03f3b) | A | **MOVED → Build 56** (content group). State at handover: CODE WRITTEN + UNIT-TESTED in this round (5 tests green: split-sections rendering + subheading extraction + measured pads), then REVERTED on the scope correction; preserved in `hidden_files/build56-inventory-from-55c/`. |
| R5 | Stray media binding (CloudSole edeaad5e) + registry case | A | **MOVED → Build 56** (content group). State at handover: CODE WRITTEN + UNIT-TESTED in this round (2 tests green: G5b adoption removal), then REVERTED on the scope correction; preserved (incl. its registry case) in `hidden_files/build56-inventory-from-55c/`. |
| R7 | Learning layer: registry case per class THIS round fixes; LEARNINGS.md ≤80 lines | B | **CODE_COMMITTED** — 2 case files (`b55c-r1-ratio-belt`, `b55c-r6b-verdict-evidence`), enforcedByCheckId `parity_geometry`; LEARNINGS.md 66 lines, new lines tagged [parity_geometry]. The R3/R4/R5 cases were removed with their items and are preserved in the Build 56 inventory. |
| R7b | B55-PAINT-FP fold-in (effective-paint clipped-widget false positives) | B | **OWNER_DEFERRED → Build 56** — the two FP shapes (closed FAQ panels clipped by a collapsed wrapper; off-track carousel slides clipped by their track) share their exact signature with a real collapse defect (height-0 overflow-hidden wrapper from a broken rule — the B55-PAINT family), so a structural clip-exemption would mask the class the gate exists to catch. Needs a disclosure/carousel-aware exemption designed with the Build 56 behavior constructs. Recorded on the B55-PAINT-FP ledger entry. |

Out of scope (behavior-layer build, unchanged): carousel construction +
Splide anchor artifacts, disclosure resting state, countdown placement,
B55-CD. Companion unchanged.

## Closing duty (Gemini criterion 5)
The final FIX REPORT carries the COMPLETE unsliced 24-line inventory
(9 PASS + all 15 FAIL, each named with its disposition). Reconciliation
of Gemini's arithmetic check: the trace's summary tables sum to 14 of 15
because CloudSole **02d88229** is carried only in the separate
"measurement-data error" clause and in class (iv)'s sub-bucket count,
never as a named line in the final real-error breakdown; with it named,
the classification sums to 15/15. (Stepprs 2eb344ca is likewise named
explicitly in the inventory — in the trace it appears only inside the
"carousel ×3" sub-bucket.)

## Step log
- 2026-12-05: lease verified, start checkpoint checkpoint-20261205-0658-manual,
  GO ack to Main.
- 2026-12-05 (pre-correction): R1–R7 executed under the original manifest;
  R2/R6a premises disproven by measurement; R3/R4/R5 + a bake aspect guard
  written and unit-tested.
- 2026-12-05 14:27: scope correction (Gemini Option C) received. Witness
  run stopped; R3/R4/R5 code + tests + registry cases reverted and
  preserved in the Build 56 inventory; bake guard likewise; R6b reworked
  to Gemini's semantics; R1 gained Gemini's mutation counterfactual;
  Stepprs idx:8 app-slot evidence verified in the capture
  (`<product-recommendations>` mount). Witness + full chain follow.

## Witness outcome (2026-12-05, post-correction run)
WITNESS: ALL CHECKS PASS, zero regressions on all four pages; static pass
9/24 — IDENTICAL counts to Build 55. The Option C exit expectation (3 ratio
flips + measure-plane flip on the witness) did NOT occur, for measured
reasons that correct the trace premises Gemini ruled on:
- The Dawn belt lives ONLY in the canvas/preview renderer (export.ts);
  the witness surface (Liquid/local-preview, shopify-export.ts) never
  carried it. R1 is proven on its own surface (unit + mutation tests).
- d29cde86 (Stepprs): witness-surface formation is already single
  (element padding-bottom 0; ::before spacer at the source's own
  --ratio-percent 100.0%, source slides 401x401) — the residual failure
  is the un-built Splide carousel window → Build 56.
- b42e9294 (CloudSole): the preserved section forms the portrait box
  correctly (245x306 = 125% verified in the package), but the module
  pairs with the Tier-A features ARCHETYPE box (frameAR 0.54) — new
  ledger entry B55C-ARCHETYPE-MEDIA-ASPECT → Build 56 Tier-A group.
- 073f59a8 (FeetyFirst): the source adapt media is square by its own
  inline style (padding-bottom: 100.0%); the failure rides on the
  missing multicolumn component CSS (B55C-MULTICOLUMN-CSS) → Build 56.
- idx:8 EXEMPT (source-contract evidence) and 9f51d82d
  UNVERIFIED_MISSING_FIELD are computeParityChecks-layer verdicts: they
  land in Main's post-publish Stage-3 batch, not in the witness (which
  diffs raw role boxes). The >=13/24 post-publish expectation should be
  re-based: PASS count stays 9 on the witness; the batch's eligible-FAIL
  count drops by 2 (one EXEMPT, one UNVERIFIED) if Main counts them so.

## Chain outcome (2026-12-05)
Full 17-gate `npm run verify`: VERIFY_EXIT=0 (run 3). Runs 1–2 failed
verify:unit on ONE known pre-existing load flake — the Build 49
gallery-derivation test ("the four production maps derive their true
slide sets") exceeding its 5000ms timeout under full-suite contention
(6.0s/6.7s); the same test passes standalone and passed in run 3 (unit
1511/1511, 108 files). Disclosed, not hidden: the flake is pre-existing
(also disclosed in Build 55's report) and untouched by this round.
End checkpoint: checkpoint-20261205-0813-manual. State:
CODE_READY_UNPUBLISHED.
