# Build 54 — Scope Ledger

Governing handoff: Main, 2026-12-05 06:53 (user approved "chạy").
Trajectory: Carbon Build 54 = referenced :root vars (done early in
Build 53) + section-root selector rewriting + the shared
utility/base-rule layer. Kill switch: after A1+A2, if the local
static pass rate is <70% AND traces point to non-local causes →
STOP and report, do not improvise another direction.

## Class A
- A1 shared utility/base rules — CODE_COMMITTED (see step log: the traced loss was the theme box model, a base-rule class; emission mechanism + baseHits witness counter)
- A2 section-root selector rewriting — CLOSED_INVALID as scoped (see step log: measurement proved the anchored selectors alive; no failing class traces to root anchoring)
- A3 W1 CI red (2 unit tests) — CODE_COMMITTED (see step log)
- A4 verify page serves each run its own package — CODE_COMMITTED (bridge 2.8, per-run directories; see step log)

## Class B
- B1 buy-box disclosure extraction loss — CODE_COMMITTED (see step log)
- B2 role-box unpaired sections — CODE_COMMITTED (shape-anchored pairing; see step log)
- B3 dead × delete button — CLOSED_INVALID as a source defect (not reproduced on the built client; permanent built-client gate added; see step log)
- B4 Steppillow marquee 5→4 — CODE_COMMITTED (see step log)
- B5 A5b re-measurement — CODE_COMMITTED, mechanism found and fixed in the probe (see step log)
- B6 footer observation only, at the official batch after A4 — OWNER_DEFERRED to the official batch by design (no code in this build; A4 now makes the correctly-served observation possible)

## Out of scope (Build 55)
Carousel track/nav construction (navControls missing_clone family),
Tier-B de-fragmentation.

## Step log
- A3 DONE (2026-12-05): (1) build50-verification-plane A1 test pinned
  the live manifest's viewport (1662×975); the manifest was recaptured
  at 1467 wide on 2026-12-04. The test now derives its expectation from
  the stored row itself (survival = equality + >0), so recaptures no
  longer break it. (2) bridge-transport relay-retry flake, SECOND
  occurrence — reproduced standalone (11/12 fail) and traced to two
  product mechanisms in client/src/bridge-transport.ts: the READY
  tracker bound once to the first window (a replaced window's signals
  never arrived → rebind on window change), and the retry condition
  compared Date.now() timestamps (coarse clock granularity made a
  same-tick READY compare equal to the start → monotonic sequence
  relayReadySeq instead). Test choreography made deterministic
  (condition polling). Evidence: repro 11/12 → 0/12; both files 8/8
  consecutive green runs (34/34).

- A1 DONE (2026-12-05): the trace overturned the assumed
  mechanism — the failing sections' own rules were present
  and correctly scoped; the loss was the theme BOX MODEL.
  Distillation dropped base rules (html{box-sizing:
  border-box} + *,::before,::after{box-sizing:inherit})
  as GLOBAL_ONLY, so padded percentage columns computed
  content-box and wrapped (CloudSole video/text row:
  640+680 > 1200). distillSectionCss now emits base rules
  (selector lists whose every member is universal or a
  document-root form) rewritten onto the section wrapper;
  root-self bodies keep custom properties with the Build
  53 vars path and root font-size numeric. baseHits
  plumbed end-to-end (DistilledCss -> PreservedSectionData
  -> form + zod). Witness: baseHits 252/168/252/180 on the
  four captures; flips FAIL->PASS CloudSole 9f51d82d +
  76198fe1, Stepprs 37ebfc99; zero regressions; static
  pass 6/24 -> 9/24 after A1 alone.
- A2 survey (2026-12-05): every preserved fragment's root
  carries its shopify-section id, so own-id anchored
  selectors in the scoped sheet DO match (the anchor is a
  descendant of the wrapper); cross-section anchored rules
  in a sheet are dead weight only. No failing class has
  been traced to root anchoring yet; final disposition
  follows the end-of-build witness.
- A4 DONE (2026-12-05): the bridge kept ONE verify
  directory — every POST /verify overwrote it and GET
  /verify/* ignored ?run=, so all run tabs showed the last
  package (the 04/12 Steppillow-for-all-four symptom).
  Bridge 2.8: packages write to verify\<runId>\ (direct
  POST and session finish), GET /verify/<runId>/<path>
  serves that run only, unknown runs get a loud 404
  (unknown_verify_run, never another run's files), legacy
  ?run= links 302 to the path form, /draft serves the last
  posted run's package (runner semantics preserved).
  Run ids validated ^[A-Za-z0-9_-]+$. Source-contract
  regression tests pin the routing + the 2.8 lockstep
  (banner, /health, .bat); the three existing release pins
  moved 2.7 -> 2.8.
- B1 DONE (2026-12-05): two stacked extractor mechanisms.
  (1) A theme family renders <details> carrying ONLY the
  summary; the answer panel is the element right after
  </details>. collectDetailsPairs now falls back to that
  sibling element's text when the details body is empty
  (structural rule: whitespace gap only, never another
  details). (2) buyBoxRangeOf anchored on the FIRST
  /cart/add form — a sticky ATC bar's small section
  precedes the main product section, so the range missed
  the buy box; it now picks the LARGEST form-containing
  section. Fresh-draft results match the Build 53 zoning
  cross-check exactly: Stepprs disclosures 0 -> 7 (faq 4 +
  disclosure 3), Steppillow 0 -> 5 (4 + 1); FeetyFirst and
  CloudSole unchanged (1 and 1).
- B2 DONE (2026-12-05): diffRoleBoxes gains a third,
  SHAPE-anchored pairing pass: a leftover source section
  pairs with the first leftover clone section inside its
  monotone window (between its nearest paired neighbours)
  whose moduleAR is within 60% and width class matches;
  pairs are labelled "shape" in every entry they feed.
  Sections that still cannot pair now record the SPECIFIC
  reason (no candidate in window / none within tolerance)
  instead of the generic line. Unit tests cover the
  report-173 shape plus both counterfactuals.
- B3 (2026-12-05): NOT REPRODUCED on the built client.
  Against client/dist served with a stub actions endpoint
  (two draft cards), the x click fires deleteAnalysis with
  the card id, the list refetches, the card disappears;
  elementFromPoint at the button's centre is the button
  itself (no overlay); a fresh-createdAt scenario behaves
  the same. The component's source is unchanged since
  Build 51, so the 04/12 live failure was not in this
  code path as shipped from HEAD — remaining candidates
  are a stale published bundle at diagnosis time or a
  live-session overlay state, both outside the repo. The
  diagnosis is now pinned by a permanent built-client
  gate (scripts/verify-delete-button.mjs, wired into
  verify:ui): any future break of the built artifact
  turns the chain red. If the failure recurs on the
  Build 54 publish, one live observation (elementFromPoint
  in the user's tab) will name the covering element.
- B4 DONE (2026-12-05): anchorMarqueeStrips keyed on the
  most recent heading (section membership: a mapped
  heading -> after that module; an unmapped heading ->
  before the next mapped module) — but an END-OF-PAGE
  strip (unmapped heading before it, no mapped module
  after it) got NO anchor, and the renderers splice
  repeats only at anchors, so it silently never rendered.
  The missing third case now falls back to after the
  nearest preceding mapped module. (Two broader rules
  were tried and rejected on fixture evidence during the
  chain run: nearest-preceding-mapped mis-anchored a
  lead-in strip, and nearest-boundary-by-distance
  mis-anchored a strip inside a long section.) Steppillow
  fresh draft: marqueeAfter includes "use_cases" — the
  fifth strip renders; the Stepprs fixture's positions
  are unchanged.
- B5 DONE (2026-12-05): A5b's mechanism found by local
  reproduction with the real probe on the fresh CloudSole
  package (dead 1/37, effect "error"). The control — a
  preserved-fragment navigation anchor, href intact — is
  healthy: clicked directly or after every preceding
  sweep control it registers a valid intent edge. The
  defect is in the probe: testOne's poll() returns a
  PLAIN object when the effect is already visible on its
  first call, and the code called .then on it. The
  navigation intent is the one SYNCHRONOUS effect (the
  capture handler raises intentSeq during el.click()),
  while mutations arrive via MutationObserver (async) —
  so pure navigation anchors were the crash class, and
  the catch recorded them dead. Fix: Promise.resolve
  wrap (client/src/verification-probe.ts). After the fix
  the same package sweeps 0/37 dead and the control
  reports VALID_NAV_INTENT. A5b closes on this mechanism;
  the earlier detachment hypothesis is superseded.

- A2 CLOSED_INVALID (2026-12-05, final witness): the
  rewrite was scoped against an assumed loss that
  measurement disproved. Every preserved fragment's root
  carries its shopify-section id, so own-id anchored
  selectors match in their scoped form (the root is a
  descendant of the wrapper); cross-section anchored
  rules are dead weight, not losses; and no remaining
  failing verdict traces to root anchoring — the
  heading/cta position family improved through A1 (the
  box model decides those positions). Building the
  rewrite anyway would be code without a traced defect.
- Final witness (2026-12-05, all Build 54 items in):
  WITNESS ALL CHECKS PASS; geometry PASS 9/24 = 38%
  (Stepprs 3/9, CloudSole 3/7, FeetyFirst 0/2,
  Steppillow 3/6), zero regressions on every page. B2's
  shape pairing converted Stepprs' 3 UNVERIFIED sections
  into anchored, judged verdicts (they fail on real
  predicates now instead of silence).
- Kill-switch evaluation (Carbon): static pass 38% is
  below the 70% line, but the switch requires BOTH
  conditions — the remaining failures trace to LOCAL
  causes, not a non-local failure of the static path:
  the mediaFrame/navControls family is carousel track
  construction (Build 55's declared scope), CloudSole's
  primaryCta missing_clone entries are probe
  control-detection, and edeaad5e is a single strip's
  height. A1's flips prove the static path still yields
  when the mechanism is right. Switch NOT fired; the
  trace split is reported to Main for the Build 55 call.
