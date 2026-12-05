# Build 56 — Behavior Layer (build56-h1) — Scope Ledger

Direction: Main handoff 2026-12-05 (after Build 55 + 55C published LIVE as
stamp 56 · 2137405). Manifest settled from the Gemini ROUND-1 verdict
(hard-split hybrid + BehaviorProbe 2.1 + carousel in the behavior build;
record `files/gemini-consult-hanh-vi-2026-12-05.md`) + the corrected 24/24
inventory of round 55C. The Gemini manifest consult for this build failed
twice (record `files/gemini-consult-build56-manifest-that-bai-2026-12-05.md`)
— no new direction is invented here. Kill-switch for static Tier-B is
treated as discharged by evidence (the remaining 15 FAILs are not
static-Tier-B classes); Computed-Layout Baking is NOT opened in this round.
Preserved R3/R4/R5 code: `files/build56-inventory-from-55c-2026-12-05.md` +
`hidden_files/build56-inventory-from-55c/` — reuse, do not rewrite.

READY_FOR_STAGE_3 requires zero OPEN / IN_PROGRESS / AWAITING_APPROVAL.
Internal target ≥18/24 witness PASS with zero regressions on the current
9 PASS and FeetyFirst paint 0; a miss is reported with the real count +
classification, never by loosening thresholds. STOP RULE: a group stuck
at mechanism level after 2 different approaches is dispositioned and the
round continues with the other groups.

| # | Group | Class | Disposition |
|---|-------|-------|-------------|
| G-CAROUSEL | General Splide carousel construct: track/nav, loop-clone slides never counted as real content, window geometry from the track; auto-advance ONLY when measured present at source. Cases: Stepprs 7da52486, Steppillow ba0cbde4, Stepprs 2eb344ca (loop-clone heading artifact), Stepprs d29cde86 (window geometry). | A | CODE_COMMITTED — construct shipped (measured config extraction; track excluded from block-group parameterization; precalc-aware CSS; runtime loop clones + phase-preserving window + runtime-owned aria state). Witness: 7da52486 + d29cde86 FAIL->PASS; d62fc14a items PASS, heading anchor + ba0cbde4 dispositioned as capture-state divergences (ledger B56-CAROUSEL-ANCHORS). Case b56-carousel-precalc-window. |
| G-TIERA | (a) Countdown-bar archetype metrics — Stepprs idx:0 (clone 39px vs source ~58px). (b) Buy-box archetype — Steppillow 8ba92a95, restore preserved R3 (buyBoxSlide IR). (c) B55C-ARCHETYPE-MEDIA-ASPECT — CloudSole b42e9294: fix IN the features archetype's media frame; role-box pairing is verification only, never patched. | A | CODE_COMMITTED — (a) bar scan fix: idx:0 FAIL->PASS on the witness. (b) R3 buyBoxSlide restored + witness applies the production enrichments (B56-WITNESS-FIDELITY); 8ba92a95 moduleBox flipped, columns/CTA/gallery-peek residuals recorded (B56-BUYBOX-RESIDUALS, Build 57). (c) features measured aspect: b42e9294 FAIL->PASS (case b56-measured-media-aspect). |
| G-COMPONENT-CSS | B55C-MULTICOLUMN-CSS: the multicolumn component CSS missing at distillation/belt — FeetyFirst 073f59a8 + CloudSole 02d88229. | A | CODE_COMMITTED — multicolumn wrapper belt from geometry, both surfaces, absence-gated (case b56-multicolumn-belt). ModuleBox drift improved on both targets (41->29%, 41->25%); neither flipped — inner .media ratio formation + a missing source CTA are the recorded remainder (B56-MULTICOLUMN-FRAME, Build 57). |
| G-CONTENT | (a) Footer stacking — Stepprs 0db03f3b, restore preserved R4. (b) Stray image in a text-only section — CloudSole edeaad5e, restore preserved R5 (G5b adoption removal). | A | CODE_COMMITTED — R4 footer split + R5 adoption removal restored (cases b55c-r4/b55c-r5 committed). edeaad5e: adopted-image mediaFrame FIXED; remaining moduleBox/heading delta is the Tier-A intro archetype layout vs the source rich-text strip (Build 57). 0db03f3b still drifts 26% on moduleBox (B56-FOOTER-HEIGHT, Build 57). |
| G-FORMATION | CloudSole c046b9b9: card__media flex-stretch to card__inner's square ratio box on a wider clone card column (corrected premise, ledger B55C-HOVER-STRETCH). | A | DISPOSITIONED (STOP RULE) — measured on the served clone: cards at 453px columns vs source 340 (grid escapes its page-width constraint), card__media at 0 width, img 0x0 -> mediaFrame/CTA missing_clone. A formation round of its own (B56-FORMATION-CARDS, Build 57). |
| G-BEHAVIOR | Behavior constructs, each built ONLY when its measured `present` flag is true (present=false → not rendered): (a) variant–gallery sync in the measured mode (in-place swap Stepprs-style / ?variant= reload Steppillow+FeetyFirst-style); (b) disclosure rest-CLOSED + groupMode independent/exclusive (incl. FeetyFirst c6f375e7); (c) countdown presence/placement discipline — B55-CD: an element inside a CLOSED cart drawer is NOT page presence and is never promoted to a page countdown; placement per source measurement (FeetyFirst: above tiers); (d) sticky-bar scroll-condition discipline (kills the CloudSole ghost bar + the Steppillow always-visible bar); (e) marquee motion + repeat count per source; FeetyFirst's auto-rotating announcement bar is its OWN top-of-page construct, not a marquee; (f) hover ATC (Steppillow). | A | CODE_COMMITTED (b, d) + CLOSED-WITH-EVIDENCE (c) + REMAINDERS RECORDED (a-preserved, e, f) — (b) rest state measured + applyDraft dead-IR break fixed; exclusive = native details name; groupMode classified from probe facts. (d) sticky presence is a geometry fact (ghosts killed); scroll lifecycle already IO-conditioned. (c) drawer-promotion CLOSED; presence half UNVERIFIED on conflicting evidence, waits for probed captures. (a) archetype sync pre-exists (build 10); preserved-buy-box half -> Build 57. (e) -> Build 57 (case b56-marquee-remainder). (f) -> Build 57. |
| G-PROBE | BehaviorProbe 2.1 in the Companion: videoWidth/videoHeight (closes CloudSole 9f51d82d's UNVERIFIED_MISSING_FIELD), scroll checkpoints for sticky, 2-click disclosure groupMode, 1-click color fallback when variant JSON lacks featured_media. Old captures without the probe → UNVERIFIED_MISSING_FIELD, never a fake PASS. Companion version bumped in sync at all lockstep places + zip packaged into goal files/. Live probe acceptance waits for the user's return (they install the new Companion) — renderer/checks must be complete and verifiable on existing captures in this round. | A | CODE_COMMITTED — BehaviorProbe 2.1 in Companion 2.1.0 (videoDims, sticky checkpoint, disclosure 2-click, color fallback; raw facts only), payload plumbing, server classification, version lockstep x4, chrome-companion-2.1.0.zip in goal files. Bake aspect guard restored + threaded (production contract + witness). Live acceptance waits for the owner's return (install + re-Sync). Parity-side videoDims consumption lands with the first probed capture. |
| G-LEARN | Learning layer: one registry case per class fixed in this round (enforcedByCheckId) + tagged LEARNINGS lines (≤80). B55-PAINT-FP disposition executed here per its 55C ledger disposition (CloudSole sec-region-38 @0.57, Stepprs sec-region-67 @0.77 — clipped-widget false positives, classified/neutralized with the behavior constructs). | B | CODE_COMMITTED — 10 new b56 cases + 3 restored b55c cases; executableChecks: accordion_rest_state + sticky_bar_lifecycle ACTIVE, the other three retargeted registered_build57 with scope notes; ledger 143 -> 155 (B55-PAINT-FP carousel half neutralized in measureEffectivePaint, panel half -> Build 57; B55-BAKE-MEDIA + B55-CD updated); LEARNINGS.md 73 lines, new lines tagged. |

Out of scope: Computed-Layout Baking as a new direction; the Stage-3
batch on drafts 191–194 (Main's, waits for a live app tab); any Companion
change beyond G-PROBE.

## Step log
- 2026-12-05: lease verified ACTIVE (build56-h1) at canonical HEAD
  1515f4b; start checkpoint checkpoint-20261205-0828-manual; GO ack to
  Main (submission 5b8d8ae3).
