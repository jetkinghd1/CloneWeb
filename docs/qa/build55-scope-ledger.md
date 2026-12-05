# Build 55 — Scope Ledger (lease build55-h1)

Authority: Gemini consult 2026-12-05 (Carbon, High; record
~/workspace/goals/clone-studio-pro-app/files/gemini-consult-hanh-vi-2026-12-05.md),
owner-approved 2026-12-05 09:18. Eye findings:
~/workspace/goals/clone-studio-pro-app/files/bai-hoc-soi-mat-build54-2026-12-05.md.
This build CHANGES the Carbon trajectory: Computed-Layout
Baking activates NOW (owner pivot-after-3: Builds 52/53/54
were three stylesheet-trimming rounds, static geometry
still flat 28-59%); carousel moves to Build 56.

## Scope (order is part of the spec)
- 1 RED-BEFORE-FIX: executable check
  visual.section_effective_paint in the learning registry
  (docs/qa/checks.json + docs/qa/cases/) with sabotageFn,
  surface rendered_visual — must FAIL on the Build 54
  FeetyFirst package (6/10 sections unpainted) BEFORE any
  renderer/extractor fix lands. Cases registered for ALL
  Build 54 eye findings (accordion open-at-rest, marquee
  static/underfilled, section-not-painted, sticky bar
  invented/always-visible, countdown invisible/misplaced);
  their behavior checks are Build 56 work. — DONE (step log)
- 2 Tier-B de-fragmentation: 1 source section = 1
  #csp-sec shell. — CODE_COMMITTED (step log: invariant
  already held at stamp level on all 4 benchmarks; locked
  by the witness's per-package uniqueness assertion)
- 3 Build-time reveal neutralization: 4-condition
  structural filter on COMPUTED styles (never class-name
  regex): (1) real layout space (display!=none, rect
  >8x8) and NOT visually-hidden (protect Dawn's "Variant
  sold out or unavailable" label); (2) effective opacity
  <0.15 OR visibility hidden OR one-shot
  transform/transition; (3) NOT inside a
  deliberately-closed semantic widget; (4) subtree
  carries real content. Matches forced to final state in
  the section output. — CODE_COMMITTED (step log)
- 4 Dual-Viewport Structural Baking: S1 replay of
  EXISTING Vault data (renderedHtml + cssBundle, NO
  recapture) at 1440 + 390, neutralization first, then
  bake computed layout into section-scoped CSS (grid/flex
  tracks -> fr ratios minmax(0, Nfr); keep display,
  flex-direction/wrap, justify/align, gap, padding,
  margin, max-width; NEVER a fixed height on text blocks,
  cards or shells; media via aspect-ratio + width:100% +
  height:auto + computed object-fit; @media
  (max-width:767px) only props whose 390px value differs
  from 1440px). Identical in preview + Liquid export.
  Invariant: Stage 3 preview shell carries ZERO
  capture-derived CSS. — CODE_COMMITTED (step log;
  geometry outcome reported honestly there — exit
  criterion (b) paint half MET, geometry half NOT MET at
  aggregate; STOP rule honored, no third direction)
- 5 Steppillow countdown trace (observation + verdict
  ONLY) on Vault capture id 1 (2026-12-03): faithful-from-
  capture vs analyzer fabrication; if fabrication, record
  as an extraction defect here, disposition Build 56. —
  DONE (see step log)
- 6 B6 -> CLOSED in the defect ledger: verified once-only
  on the bridge-2.8 per-run package in the 2026-12-05 eye
  pass; the Build 52 sighting was the old mixed-serving
  bridge (A4 defect class). — DONE (ledger B53-A3 ->
  CLOSED_INVALID with the evidence recorded)

## Out of scope (Build 56)
Carousel track/nav + auto-advance; behavior constructs
(variant-gallery sync, disclosure rendering + groupMode,
marquee motion/fill, sticky-bar lifecycle, countdown
placement); BehaviorProbe 2.1; ANY Companion change.

## Exit criteria
(a) effective_paint dual-polarity sabotage: PASS healthy /
    FAIL sabotaged, else VACUOUS_CHECK_REGRESSION.
(b) Fresh drafts from the 4 Vault captures: FeetyFirst
    unpainted 6/10 -> 0; static role-box drift collapses
    on static modules vs the Build 54 formal baseline
    (reports 179 Steppillow 0/6, 180 FeetyFirst 0/2).
(c) Full 17-gate chain green, zero regressions.
(d) This ledger zero OPEN / IN_PROGRESS /
    AWAITING_APPROVAL -> READY_FOR_STAGE_3.
If baking fails to lift static geometry: STOP, report
traces as blocked — no third direction improvised.

## Step log
- (2026-12-05 09:19) GO ack sent to Main; lease verified
  ACTIVE, HEAD f6c9451 (Build 54 live).

- Item 1 DONE (2026-12-05): client/src/effective-paint.ts
  (measureEffectivePaint + effectivePaintFailures;
  per-leaf ancestor-chain opacity >= 0.15, non-clipped
  visible area, >=8x8 leaf area; section FAILs below 80%
  painted leaves; closed-widget + visually-hidden leaves
  exempt; leaf candidacy is a DOM property so a
  wholesale-hidden section counts its leaves and fails by
  name). RED RUN on the pre-fix FeetyFirst package
  (Build 54 code): VERDICT FAIL — exactly the six
  preserved sections sec-region-27/30/32/33/34/35 at
  ratio 0.00, matching report 180 / the eye pass's 6/10;
  the other four sections pass. Registry:
  checks.json executableChecks (visual.section_effective_
  paint active + 5 behavior checks registered_build56);
  10 case files docs/qa/cases/b54-*.json, each with
  enforcedByCheckId; LEARNINGS.md tagged lines; CAL-8 in
  scripts/verify-calibrations.mjs (dual polarity; control
  polarity heals when items 2-4 land).
- ROOT CAUSE of the FeetyFirst unpainted shape, traced
  during the RED run: the source carries an anti-print
  deterrent <style media="print">body{visibility:hidden
  !important;display:none!important}</style>. Distillation
  dropped the @media print context and Build 54's A1
  base-rule path scoped the body selector onto every
  preserved section root (#csp-sec-<id>{visibility:hidden
  !important;display:none!important}), killing the six
  preserved sections wholesale. Class: a media-scoped
  rule must never be emitted without its media context.
  Disposition: items 3+4 (computed-style neutralization +
  baking from the screen replay, where @media print never
  applies) close the rendered path; the distilled-CSS
  media-context guard is recorded for the export path in
  the defect ledger (B55-PAINT).

- Item 5 DONE (2026-12-05): verdict FAITHFUL-FROM-CAPTURE
  on content, extraction defect on presence semantics.
  Capture id 1's renderedHtml contains the construct
  verbatim: <div class="cart-timer"><strong>Congratulations!
  You're one of the 9 lucky customers! <countdown-timer
  data-duration="599"><span>10</span>:<span>00</span> —
  inside the CLOSED cart drawer (.cart-drawer__body).
  The payload's own sensor recorded countdown.present=
  false (no visible ticking timer; drawer closed). The
  analyzer promoted drawer markup into a visible page
  countdown (countdown_ambiguous 55/100). Not fabrication;
  presence/placement misclassification. Defect ledger
  B55-CD, disposition Build 56 (countdown construct:
  present follows the sensor; drawer-scoped stays
  drawer-scoped). No construct built in this build.

- Item 2 disposition (2026-12-05): investigation found the
  stamp-level invariant ALREADY holds — draft level 1:1
  (Stepprs 12/12, FeetyFirst 7/7, CloudSole 12/12,
  Steppillow 10/10 preserved sections, 0 fragmented
  groups) and render level exactly one clone root per
  stamped source-section id on every benchmark package.
  The build locks it with a permanent witness assertion
  (B55 block: "one shell per source section" — all unique
  on all four packages). The de-fragmentation baking
  needed is at the CSS level: bakedCss is the section's
  single structural layer, emitted after the distilled
  sheet in both renderers. CODE_COMMITTED.
- Items 3+4 DONE as mechanisms (2026-12-05):
  server/src/baking.ts (replayMeasureSection implements
  the 4-condition neutralization on computed styles +
  structural measurement; buildBakedCss emits fr-ratio
  grid tracks, never fixed heights, aspect-ratio media,
  <=767px diff-only layer; bakePreservedSections drives
  the dual-viewport replay of existing Vault data).
  Wired into buildDraftFromVault (awaited, try/catch —
  baking failure leaves the draft unbaked, never breaks
  draft creation). Fields bakedCss/bakeHits/
  neutralizedCount plumbed PreservedSectionData ->
  PreservedSectionForm + zod; both renderers emit the
  baked sheet after the distilled CSS (identical preview
  + Liquid). Root-hiding guard in preservation.ts
  (B55-PAINT) removes the print-rule killer at
  distillation. Witness numbers: baked 11/12 Stepprs
  (352 hits), 7/7 FeetyFirst (28), 10/12 CloudSole (109,
  neutralized 46), 9/10 Steppillow (124, neutralized 43);
  unbaked = the announcement-bar section (no
  sourceSectionId, by design) + sections with no
  structural content. Cascade probes verify baked grid
  rules resolve to the exact fr-derived px in the clone's
  computed style.
- Item 4 OUTCOME (2026-12-05, witness): exit criterion
  (b) paint half MET — FeetyFirst unpainted 6/10 -> 0.
  Geometry half NOT MET at aggregate: static pass 9/24,
  flat vs the Build 54 witness run. Composition: vs the
  stored formal baselines the total moves 3/24 -> 9/24
  (Steppillow 0/6 -> 4/6, four flips; CloudSole 1 -> 2;
  Stepprs 3 -> 3; FeetyFirst 0 -> 0); witness-local,
  CloudSole gives back one module (9f51d82d, trace in
  defect ledger B55-BAKE-MEDIA). Remaining Stepprs/
  CloudSole failures concentrate in roles baking does not
  govern (mediaFrame frame aspect, section height from
  content, repeating-item visibility, carousel nav =
  Build 56). Per the handoff STOP rule, no third
  direction was improvised; the traces go to Main with
  this build's FIX REPORT for the kill-switch / next-
  round decision. Paint residuals on CloudSole
  region-38 (0.57) and Stepprs region-67 (0.77) are the
  measure's clipped-widget false-positive class (defect
  ledger B55-PAINT-FP), not render defects.
