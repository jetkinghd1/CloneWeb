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

## Build 55 — executable checks (sabotage-backed registry)

- [visual.section_effective_paint] ACTIVE: per-section leaf paint
  ratio (>=80% of text/media leaves at effective opacity >=0.15,
  non-clipped) — replaces the boolean any-one-leaf paint test for
  the unpainted-section class; dual-polarity sabotage in CAL-8.
- [behavior.variant_gallery_sync] case b54-b1, [behavior.accordion_rest_state] case b54-b2, [behavior.marquee_motion_fill] case b54-b3, [behavior.sticky_bar_lifecycle] case b54-b4, [behavior.countdown_visible_placement] case b54-b5 — checks landed in Build 56.
- Cases b54-b7 / b54-l4 / b54-l5 are registered with their enforcement limits stated in-file (render inventory + per-item media distinctness + render dedupe complete in Build 56); b54-l1 rides [parity_geometry] + Build 55 baking.
- [parity_geometry] case b55c-r1 — a fallback belt must be
  gated per-piece on the section's own CSS and sit at zero
  specificity; a blanket belt overrides/distorts real rules.
- [parity_geometry] case b55c-r6b — verdicts use only
  source-contract evidence: video-formed frames are
  UNVERIFIED_MISSING_FIELD, app slots exempt only on a
  source-side dynamic-widget contract (Gemini Option C).
- [parity_geometry] case b56-carousel-precalc-window — a carousel's window is formation + phase + loop clones: precalc themes form their own slides (the construct owns only the window), and the captured phase is data.
- [parity_geometry] case b56-announcement-bar-scan — a bar candidate must carry content beyond the timer's own text, or the scan preserves the timer alone.
- [parity_geometry] case b56-witness-fidelity — the witness must apply the production action's enrichments; an inner-function draft is a different draft.
- [parity_geometry] case b56-measured-media-aspect — map section keys carry the shopify-section- prefix the draft strips; compare normalized or match nothing on real data.
- [parity_geometry] case b56-multicolumn-belt — when the component stylesheet is absent from the capture, its formation is recreated from measured geometry, gated on the distilled CSS lacking the rule.
- [behavior.accordion_rest_state] case b56-disclosure-rest-state — rest state is what the capture rendered (answers absent from the map = closed); a measured field applyDraft drops is dead IR.
- [behavior.sticky_bar_lifecycle] case b56-sticky-presence-geometry — presence is a rendered fact (fixed + bottom-anchored in the map), never a markup regex; probe checkpoints outrank statics.
- [visual.section_effective_paint] case b56-paint-carousel-exemption — off-window slide leaves are a state, not a paint defect; panel-clip FPs stay open (their signature collides with real collapses).
- [parity_geometry] Carousel rest state is a frozen phase: count majority-visible REAL slides inside the clip window and express slide-carried headings/CTAs slide-local — never mix frames in one comparison (b57-phase-invariant-matching).
- [parity_geometry] A belt's values ARE the measured boxes: never gate emission on distilled-CSS text (a working rule makes the belt a duplicate, a dead one makes it the fix); strip sanitizer-removed classes from belt selectors and blockify custom-element frames (b57-structural-belts).
- [parity_geometry] Map-keyed derivations must join on the normalized section identity (shopify-section-/MainProduct- spellings) and exclude section-covering wrappers from offset math — null and {0,0} are also the legitimate unmeasured answers, so only real-map tests catch the poison (b57-buybox-derivation-keys).
- [behavior.variant_gallery_sync] Preserved interactive markup needs its wiring rebuilt from the section's own surviving data ([name=id] -> embedded product JSON -> [data-media-id]); no surviving data, no behavior (b57-preserved-behavior-bindings).
- [parity_visual_semantics] A shared name->value table must never carry one page's proper names: unmeasured names resolve neutral, measured page data still wins (b57-color-table-oracle).
## Build 58 — constructs, counting scope, mobile
- [parity_geometry] A card's formation can live in a LINKED component stylesheet the clone never loads: recreate it from measured geometry (card-frame construct + anchor-preserving leaf binding, b58-card-frame); a belt must also carry the card's INTERNAL formation (info padding + background — the probe's frame-climb is background-sensitive, b58-multicolumn-info-belt) and accordion summary formation (b58-accordion-belt, no distilled-CSS absence gate — foreign rules false-gate it).
- [parity_geometry] A heading that is its own section's only content must be SUNK by the heading mapping, never assigned — otherwise coverage claims the section for the wrong module and the strip is never preserved (b58-solo-strip).
- [parity_gallery] A verdict is only as sound as the probe's action model: the source click test must record a state signature (track transform / scroll / active dot), and a click never dispatched is UNVERIFIED probe_limit, never a judged false (b58-gallery-probe-limit).
- [parity_visual_semantics] Both sides of a comparison must count the SAME set: at-rest DOM media (no window culling — live rects and adapter page coordinates disagree by construction), form controls are never cards, loop clones never count at any stage (b58-region-counting-scope); gallery_variant_scope compares at-rest vs at-rest (b58-gallery-variant-scope).
- [parity_videos] Judge media in context: the probe scrolls through before verdicts (lazy media), and a non-advancing clone video PASSES when the source is click-to-play at rest (b58-media-checks-context).
- [visual.section_effective_paint] Rest STATES are not paint defects: <option> leaves, closed custom-theme disclosure panels (<90% of section text + a painted sibling), and off-window row items are exempt — each bounded so the real collapse class still fails (b58-effective-paint-states).
- [mobile.scroll_through_fidelity] A dedicated 380x768 scroll-through gate exists because the desktop witness is blind to mobile formation (b58-mobile-fidelity-gate): the bake must diff box properties into its mobile layer (b58-bake-mobile-box-diff), and a leaf's binding key must not depend on its own text length (b58-short-label-key).
