# Build 51 — Scope Ledger (amended contract, ChatGPT consult 2026-12-04 Round 2)

Base: Build 50 live (HEAD ceaeb35 + publish checkpoint e4a36ca + start
checkpoint b904f42). The uncommitted draft below was written 2026-12-04
09:17–09:45, before the HOLD; the round AMENDS it, never restarts it.
Dispositions are filled as steps land; every item ends implemented
(commit + evidence) / deferred (reason) / invalidated (evidence).

## Draft items (original handoff)

| Item | Intended outcome | Disposition |
|---|---|---|
| A1 editor_busy requeue + 90s backoff | A busy editor returns the job to the queue instead of a terminal failure | Draft implemented. Consult: keep + amend scheduling — backoff must not permit indefinite starvation (Step 5 serialized workflow gives verification its turn). |
| A2 outbox flush beyond mount + sweep auto-link | A finished run's report is never lost to job expiry | Draft implemented. Consult: keep; Step 5 must prove the persistence boundary (pending until server ack, survives remount/reload). |
| A3 reconciliation parity id | No false systemFailure on complete reports | DONE (Step 2): PARITY_AGGREGATE parity-aggregate/v1 (exact 9 child ids); missing children listed by name; real Build 50 reports 148 + 157 replay clean; report 147 correctly flags the then-nonexistent bundle_coherence. The draft's prefix-coverage form was withdrawn per the consult. |
| A4 manifest freshness (vault upsert + Sync floor) | A report never cites a manifest older than its draft's capture | Draft implemented; not implicated by the regression suspects; keep as-is. |
| A5 canvas-open failure message (addendum 09:47, during hold) | Canvas-open never fails silently: blocked window.open is named + canvas URL offered as link/copyable address | DONE (amended round): the editor arms a 6s missed-open check after an openTab push; the panel names the block and offers the bridge-returned canvas URL as a clickable/copyable link; the notice clears on the canvas tab's check-in. (Was NOT in the draft — arrived record-only during the hold; the consult's table assumed it existed. Implemented here; the open mechanism itself untouched per the consult's bound.) |
| B1 sticky price coherence | Sticky shows the selected tier's displayed price | DONE + AMENDED (Step 3): selectedTierPrice stands for the initial render; runtime coherence now belongs to the purchase-state controller (below). |
| B2 countdown (escaping fix, dedupe, data-countdown stamp) | Bars tick; one bar; the probe can find the clock | Draft implemented + Playwright-verified. Consult: keep as-is; retain the emitted-script test. Step 4 adds required mounts + shared-identity deadlines through the existing model. |
| B3 leak stragglers (Loading... badge; ligature in generic blocks) | No placeholder/ligature text paints | Draft implemented. Consult: keep narrowly; Step 1 investigates both as possible stats-regression contributors. |
| B4 carrier-less shells → app slots | App-mount sections paint as slots | Draft implemented. Consult: keep; Step 1 investigates the preservation.ts change as a regression suspect. |
| B5 gallery cluster scope | Draft gallery = the source's displayed set, both directions | Draft implemented + locally verified (FeetyFirst 10→8, Steppillow 8→9). Consult: keep; Step 1 investigates the draftFromVaultPayload change as a regression suspect. |
| B6 Dawn media belt | FBW card images get real boxes (0×0 → 242×242 locally) | Draft implemented. Keep. |
| B7 CloudSole stats left-half | Stats block spans its source width | DEFERRED — geometry front; the stats container's source construct is not yet identified (measured: section full-width, inner container unconstrained by distilled CSS). |
| B8 role-box geometry | Trustworthy measurement; genuine defects identified | This round: calibration + honest defect identification ONLY (Step 2). Broad geometry repair DEFERRED to the next round per the consult. |

## New this round (consult Steps 2–5)

| Item | Intended outcome | Disposition |
|---|---|---|
| CAL-1 price correctness calibration | Main+sticky showing the SAME wrong amount (model untouched) FAILS against the independent expected quote; healthy control passes | DONE (Step 2): the pre-existing price checks verified format only — checker repaired (expected-quote axis in bundle_coherence: probe exposes visible amounts, expectation carries the draft's selected-tier total, quoteMismatch compares numerically). Calibration PASS both directions. |
| CAL-2 countdown presence calibration | Model exists, rendered instance removed → presence FAILS (zero found ≠ pass); healthy control passes | DONE (Step 2): calibration PASS both directions through the real artifact (the check already failed this shape; now proven). |
| CAL-3 geometry calibration | Controlled preserved-section fixture: one required role displaced beyond tolerance → real adapters report the displacement and fail; unchanged control passes. 85% threshold / aggregation / exemptions / tolerances UNTOUCHED | DONE (Step 2): identical fixture pair passes; CTA displaced 240px in a 600px module fails primaryCta with positions reported. Thresholds untouched. |
| Step 3 purchase-state controller (bounded) | One owner of the existing selection; one projection; one update path; late mounts init from the owner; competing price writers removed. Covers initial / tier change / nested variant+size / sticky mount+remount / async overwrite (selection revision, stale rejected). Check reads VISIBLE selected card + VISIBLE price text with currency + role; expected from source/fixture evidence | DONE (Step 3): the bundle fragment ships window.__cspPurchase (state {tier,size,revision}, one projection, subscribe-with-immediate-current-projection, initial emit for earlier-mounted surfaces). The bundle script paints its own surfaces through the owner; main price, sticky and size picker are pure projections with revision guards (the size picker now also FOLLOWS tier changes — it never did before — and reports its own picks to the owner). CAL-4 proves it on the real package: tier click moves every surface, a late-mounted sticky initializes from the current selection, a forged stale-revision event is rejected. pricingAuthority semantics untouched. |
| Step 4 countdown via existing model | Required mounts reach a visible instance in-zone (Stepprs); shared-identity instances use the model's deadline; mounts never manufacture deadlines; differing-deadlines item closes BY EVIDENCE (same → repair derivation; distinct → invalidate with evidence; unknown → stays open) | DONE (Step 4): module publishes window.__cspCountdownEnd; bar hydration adopts it within a 120s same-clock tolerance, distinct clocks untouched (CAL-5 both directions, full values asserted). CAL-5 also exposed B51-B2b — the hydration walkers scanned the script's own text (phantom timer groups from its comment inflated the total; a 09:58 bar rendered 34:01) — fixed by skipping SCRIPT/STYLE/TEMPLATE text nodes. C2c closes on this evidence (drift = dead script + phantom totals, not two clocks). |
| Step 5 serialized verification workflow (app-enforced) | Pipeline finishes → build/draft/capture/check-contract pinned → verification runs → new pipeline requests wait → report durable-pending until server ack → queue resumes. Acceptance: busy→waits not terminal; idle→verification gets its turn; request during verification→waits, cannot mutate the tested draft; tab disappears→interrupted/retryable; delivery retry→idempotent same report; reconciliation→exact identities. If unmeetable on the existing path → STOP, unpublished BLOCKED handoff naming the exact unmet condition | DONE (Step 5): work-arbiter.ts serializes pipeline vs verification in the tab (verification acquires before claiming; the pipeline waits behind a run, the wait named on its button; verification-first grant order). editor_not_open → requeue (retryable); settle_timeout stays terminal by design (a started-but-hung run is surfaced, not retried silently). saveVerificationReport is idempotent on (analysisId, runId). Pin = analysisId + BUILD_ID + captureInfo + parityContractVersion in every report. All bounded conditions met on the existing path — no BLOCKED handoff needed. |

## Deferred re-measures from Build 50 (dispositions)

| Item | Disposition |
|---|---|
| S9 marquee counting scope | DEFERRED — a check-scope ruling (probe counts source strip elements vs clone elements; distinct content complete). Next round. |
| C5 disclosure zoning | DEFERRED — mechanism recorded (bound by the form's product-info container, not the whole shopify-section); not built this round. |
| C6 FBW 12→18 inflation | CLOSED_INVALID — report 148 (Build 50 code) measures 12 = source 12; does not reproduce. |
| C7 parity zone placement + region content identity | DEFERRED — probe-side zoning/identity measurement; Step 2 fixes report-identity reconciliation only, not the zoning semantics. |
| C2c countdown duplication + drift | Closed by B2 evidence: duplication fixed (one bar); drift moot on the bar path (module suppressed when the bar carries the clock; the bar ticks from its own captured digits). Step 4 re-checks the module path's shared identity. |
| C3b testimonials | Quotes half FIXED under Build 50 (report 148 eye); layout half DEFERRED to the geometry front. |
| C4b / C5b / C6b / C7b (CloudSole eye items) | DEFERRED — preserved-section layout family, next round with the geometry front. |
| C9b disclosure truncation | DEFERRED — render-side clamp on a complete stored answer; not in this round's scope. |
| C10b CloudSole video not advancing | OPEN/DEFERRED — report 148 falsified the bridge-Range hypothesis (2.7 live, still 1 video static). Needs per-video telemetry before a mechanism is chosen. |
| D1 draft-174 diff accounting (missing-intro score) | DEFERRED — the inventory diff should credit a preserved section that subsumes a module; no local draft 174 to verify against this round. |

## Deferred by the consult (explicit)

Bridge-runner migration (next round's first infrastructure item); compiled
countdown module; broad geometry repair; the other three calibration cases
(price-coherence mutation — covered by existing checks; countdown
runtime-no-op — covered by the emitted-script Playwright test; missing
parity child — covered by exact-identity reconciliation + replay).

## Step 1 outcome (2026-12-04, amended round)

- Oracle hit: resolved by narrow rewording of the B3 doc comment
  (client/src/export.ts) — the scanner is untouched; oracle gate green.
- Steppillow stats "regression": NOT a candidate regression. The
  failure reproduces identically on pristine Build 50 code (worktree
  b904f42) against the same fixture. First divergence = the INPUT:
  the local DB's Steppillow manifest is an older capture (Companion
  2.0.1, 2026-12-03T04:10Z) whose coverage enumeration numbers the
  stats section region-46; the amendment test pinned region-47 from
  a later capture. The S2 behavior is intact under both codebases
  (all four labels bind, in order, in region-46). The assertion was
  corrected narrowly: the section is located by content identity;
  every expected string is unchanged; the evidence is recorded in
  the test file. Suspects B3/B4/B5 are CLEARED for this failure —
  the candidate-vs-Build-50 rebuild diff is exactly one line: the
  intended B4 stamp (region-37 app=Judge.me).

## Step 0 evidence

- Start checkpoint (Build 50 base + pre-round tree): b904f42
  `checkpoint: truoc-build51-fidelity-round`.
- Draft-preservation checkpoint: taken at Step 0 of the amended round
  (tag recorded in the round's first sync message).
- The two failing outputs at draft state: full-suite log `suite-b51.log`
  (1413 pass / 2 fail): (1) verify:oracle — sample brand in the B3 doc
  comment, client/src/export.ts:1142; (2) Build 50 amendment S2 —
  Steppillow rebuild region-47 binds 0 items (expected 4).
