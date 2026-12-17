# Stage 3 and Release Acceptance

Use this runbook for Stage 3, publish checks, and defect closure. The editor Mobile Preview uses a 375px container. The bridge interaction sweep includes 375px, while Role-Box Geometry Diff compares paired source and clone captures at desktop and approximately 390px. Check the viewport expected by each probe.

## 4. Version Locks & Stage 3 (Directive 4)
- **BUILD_ID is generated from the git short SHA at build time** (`v<N> · <sha>`) and stamped identically in UI, server health, and the bridge package — a stale hand-carried stamp is a defect class, not a typo. Companion manifests carry `schemaVersion`.
- **STALE_MANIFEST_BLOCK:** Stage 3 returns `BLOCKED_STALE_MANIFEST` / `BLOCKED_BUILD_MISMATCH` (never a silent PASS) when repo SHA ≠ live BUILD_ID ≠ bridge BUILD_ID, or the stored manifest's `schemaVersion` is below the current probe version or lacks required probe data (e.g. `roleBoxes`).
- **Universal Interaction Sweep:** Stage 3 sweeps EVERY visible interactive element on the bridge page top-to-bottom (DOM discovery, not a whitelist), with navigation/`/cart/add` intercepted; every control must produce an observable DOM/modal/scroll/media effect — `deadInteractiveCount === 0` is the invariant. Already-active controls are round-trip toggled via an inactive sibling first; dialog triggers are never exempt.
- **Verify Loop (HARD RULE):** NEVER report done until `npm run verify` passes 100% (typecheck + full unit suite + Playwright checks). On failure: read the log, fix, re-run — at most 3 repair rounds. Any gate that starts a server/child process stops it and exits explicitly on EVERY path; the port-4173 gates share the verify lockfile.

5. **Stage-3 probe discipline:** the verification probe counts `img.complete && img.naturalWidth > 0` for every `<img>` and click-tests real controls (dots, swatches, sizes, carousel) at desktop + 375px on the bridge page; any dead image or dead click = FAIL.

## Geometry and Visual Evidence
- **Role-Box Geometry Diff:** ONE six-role probe (`client/src/rolebox.ts` `measureRoleBoxes`, mirrored in Companion capture) runs the IDENTICAL algorithm on source and rendered clone at desktop + ~390px, geometry normalized by the module's own box: moduleBox H/W; mediaFrame vs mediaContent (fill ratios, aspects, Y offset); primaryColumns (incl. row-relative media height ratio + media center-Y); navControls (centres + span); repeatingItems; heading/primaryCta. Thresholds: fill 0.10, controls 0.12, aspect/columns 0.10, module H/W drift 20%. Role in source missing in clone = HARD FAIL; absent both sides = VACUOUS_SKIP. Production surface: `parity_geometry` per module with per-role deltas.
- **Gate Entry:** a dimension enters a gate ONLY as a structural role present in ≥2 archetypes (the six roles). Per-module/per-defect assertions are FORBIDDEN — a defect escaping the roles generalizes the missing role into the probe.
- **IR Promotion:** a red diff is classified by one binary test — geometry identical across stores → renderer bug, fix the shared primitive, NO new IR field; geometry varies by store → promote an evidence-tagged IR field the renderer consumes + counterfactual test at ≥2 values (first case: `splitMedia.frameMode: adapt|stretch|fixed` + `frameAspect`).
- **EXTRACTION_VERIFIED ≠ FROZEN_RENDERED:** a module freezes only after passing the Role-Box Diff at desktop + mobile AND a side-by-side cropped-screenshot comparison — never on extraction evidence alone.
- **Consumed-IR Invariant:** every observed layout field must be consumed by a renderer + carry a counterfactual test; a measured-but-unread field turns verify red (`tests/dead-ir-lint.test.ts`).
- **No unasserted numbers as Stage-3 evidence:** a diagnostic closes Stage 3 only if compared in the Role-Box Diff, or the report carries cropped side-by-side screenshots for every touched module. A PASS printed beside un-compared raw numbers is a gate-design defect.

## 12. Monotonic Ratchet — Defect Ledger, P0 Blockers, Section Locks (Carbon, 2026-12-02)
- **Defect ledger (`docs/qa/defect-ledger.json`) is the only cross-build defect memory.** A defect closes ONLY as `VERIFIED_LOCKED` with all 4 proofs: before-fixture metric, a named invariant probe (fails before / passes after), cross-store CI check 4/4 vs `docs/qa/ratchet-locks.json`, and a fresh-draft Stage-3 report + visual sign-off on that region. `CODE_COMMITTED` is never "fixed".
- **Stale-draft ban:** QA (human or agent) runs ONLY on drafts whose `createdBuildId === LIVE_BUILD_ID` and Companion ≥ the current floor; anything else is `STALE_DRAFT`, a P0 blocker.
- **The 0–100 headline score is RETIRED.** Pages report `SHIP_STATUS` (BLOCKED | IN_PROGRESS | CLONE_READY) + locked sections X/N + P0 blockers + open ledger defects (`docs/qa/scoreboard.md`). A page with any P0 blocker is BLOCKED and is never presented as ready or scored.
- **7 P0 HARD BLOCKERS:** STALE_DRAFT · RAW_TEMPLATE_LEAK (rendered output contains `[[csp-`, `{{`, `{%`, `undefined`, `NaN`, `[object Object]`) · CLONED_REPEATER_CARDS (≥3 repeated cards sharing title+body the source has distinct) · BROKEN_MEDIA_OR_TOFU_GLYPHS (naturalWidth=0 images, or PUA glyphs U+E000–U+F8FF whose font failed to load) · HORIZONTAL_OVERFLOW_BLOWOUT · DEAD_INTERACTIVE (deadInteractiveCount > 0) · SEMANTIC_VISUAL_INVERSION (any Stage-3B assertion fails).
- **Section ratchet:** when a section reaches VERIFIED_LOCKED, its output contract (order index, text fingerprint, item/media counts, 0 raw tokens) is snapshotted into `docs/qa/ratchet-locks.json`; `npm run verify` re-runs Extract → Render on all 4 stored benchmark fixtures and FAILS if any locked section drifts on any store. Locked counts only ever increase.
- **Eye-pass findings become permanent assertions:** every defect class found by a visual comparison is encoded as a deterministic probe in the same fix round that fixes it — an un-encoded finding is not closed.
- **Anti-clone family:** deterrent scripts never justify a second scraping mechanism (Companion rendered-DOM capture only; sanitizer strips deterrent attrs/CSS). The 5-trigger CLONEABILITY pre-flight verdict (SKIP_UNSUPPORTED) and the 2-build cap per non-core widget (then clean app_slot) are binding — see the Carbon ruling in `docs/qa/defect-ledger.json` history and the 4A/4B briefs.

## Build Scope Closure Gate (Pre-Stage-3)
- **No Stage 3 on Partial Builds:** Main may NOT schedule or request Stage 3 for Build N until Build N reaches `READY_FOR_STAGE_3` (zero `OPEN`, `IN_PROGRESS`, or `AWAITING_APPROVAL` items in Build N's Scope Manifest).
- **Two-Class Triage:**
  - **Class A (Hard Blockers — cannot defer):** Build N's approved fixes, red CI/ratchet-locks, and any verification-plane bug (build stamp, Companion capture/DB persistence, bridge serving, save/reopen schema). All Class A items must be `CODE_COMMITTED` and live before Stage 3.
  - **Class B (Build-Spawned Audit Findings — deferrable):** Non-telemetry defects surfaced during Build N's audit. Before Stage 3, Owner must either approve them into one pre-verify fix batch or mark them `OWNER_DEFERRED -> Build N+1` (with 1-line reason). Main may never defer silently.
  - **Class C (Independent Backlog):** Items already assigned to future builds or unrelated stores never enter Build N's manifest and never block Stage 3.
- **Immutable Builds After Stage 3:** Stage 3 never reopens Build N. Passing items close as `FIXED` (and lock into Frozen-Parts); failed or newly spotted defects route directly to Build N+1's batch queue. If Stage 3 evidence is corrupted, mark Build N `VERIFY_ABORTED` and ship a fresh build stamp (Build N+1).

Analyzer scores remain internal diagnostics, including the conservation gate in [Clone Fidelity](../agents/clone-fidelity.md). QA readiness reports use `SHIP_STATUS` and the [scoreboard](scoreboard.md).

Records: [Defect Ledger](defect-ledger.json), [Ratchet Locks](ratchet-locks.json), and [Handoff Protocol](../agents/handoff-protocol.md).
