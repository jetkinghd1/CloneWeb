---
name: countdown-cloning
description: Universal Countdown Cloning for Clone Studio Pro — how the analyzer detects a competitor page's countdown timer (Pass A structural scoring, Pass B embedded-JSON / inline-config mining, app footprint detection), how it recovers the timer's end behavior in a strict order, how it renders as a real ticking timer, and how it exports to Shopify as one scoped custom-liquid block. Load this skill whenever cloning, editing, or debugging countdown timers.
---

# Universal Countdown Cloning

A page's countdown timer is cloned as a **real, working timer**,
not an app-owned placeholder slot: the clone reproduces the
source's placement, layout, heading, units and design tokens,
recovers its end behavior from static evidence in a strict
order, and ticks for real — on the editor canvas, in the form
preview, and in the exported Shopify block.

What the clone does **not** do: enforce a per-visitor discount
expiry on the server, track visitors across devices / incognito,
lock cart reservations, or run multi-campaign scheduling /
analytics. Those stay app-owned — interface and honest end
behavior first, server enforcement later.

## Where the code lives

All countdown logic is isolated in `client/src/modules/countdown/`:

| File | Role |
| :--- | :--- |
| `schema.ts` | `CountdownModel` (+ units / end_behavior / tokens / diagnostics), `DEFAULT_COUNTDOWN_TOKENS` with the neutral fallback chain, pure helpers (`emptyCountdownModel`, `countdownIsUncertain`, `countdownUnitsToSeconds`, `countdownDigitsFor`) |
| `detect.ts` | The detection pipeline: fetch-state first, Pass A structural scoring, Pass B embedded-JSON / config mining, footprint detection, the independent `countdownSentinel` for the gate. Pure string functions (imported by the server too) |
| `scraper.ts` | End-behavior recovery in the STRICT order + style-token extraction (inline styles / `<style>` rules → provided stylesheet texts → ATC-button fallback → neutral) |
| `CountdownRenderer.tsx` | Tier 1 React renderer: actually ticks (`setInterval`), 3 layouts, evergreen localStorage persistence, expiry actions; Tier 3 diagnostic card |
| `exporter.ts` | The isolated `#countdown-{{ block.id }}` custom-liquid exporter (+ the standalone-HTML variant) |

Tests: `tests/unit/countdown-detect.spec.ts` +
`tests/unit/countdown-exporter.spec.ts` (run inside `npm run verify`).

## Detection pipeline (`detect.ts`)

The analyzer runs server-side over fetched HTML/CSS only — no
page JS, no hydration wait. Locked order:

0. **Fetch state first.** `fetchState: 'blocked'` gets **no
   scoring** and routes to a Tier 3 model with
   `gate_status: 'flag_requires_review'`. A blocked fetch is
   NEVER "no countdown" and never returns null.
1. **Pass A — structural scoring** (class-name independent).
   Candidates are unit-slot clusters: 2–4 structurally similar
   sibling slots (a short numeric token `^\d{1,2}$`, `"00"` or
   `"--"` paired with a time-unit label) or a colon-separated
   sequence (`04 : 18 : 52`), in strictly descending unit order
   (D>H>M>S, H>M>S, or M>S), inside a container whose total text
   is <= 220 chars. Placements scanned: `buy_box`,
   `announcement_bar`, `section_banner`, `cart_drawer` (header +
   main + top-level sections, not only the buy box). Points:
   unit cluster **+35**, urgency/deadline copy (ends in, sale
   ends, expires, limited time, flash sale, hurry, order within,
   exclusive sale…) **+25**, semantic hints (`<time datetime>`,
   `role="timer"`, `aria-live`, `data-*` naming
   end/countdown/timer/expire/deadline/duration/cutoff) **+20**,
   inline script binding the container with
   setInterval / Date.now / getTime / 86400 / 3600 / localStorage
   **+15**. Disqualifiers **−70 EACH**: plain dates/timestamps
   without descending unit labels; currency symbols inside the
   numeric slots; stat/social-proof counters (%, +, K, ★,
   reviews, sold, in stock…); single static time mentions
   ("Ships in 24 Hours", "30-Day Guarantee"). Thresholds LOCKED:
   **accept >= 70, ambiguous 45–69 (`flag_ambiguous`),
   reject < 45**.
2. **Pass B — embedded JSON / data mining** (static rescue,
   never the primary source): `script[type="application/json"]`,
   `data-*` JSON, and inline config-object assignments —
   including the Vairo app block's `countdonwTimerProduct = {...}`
   (the source's own typo, preserved). A config yields an end
   behavior ONLY when it carries end / duration / daily keys of
   its own (`source: embedded_json`); a config that parses but
   carries none (the FeetyFirst product object — its dates are
   `published_at` / `created_at`, NOT an end) falls through to
   the footprint route.
3. **Footprint.** An empty app mount (`<countdown-timer>`, an
   empty `shopify-app-block` with a countdown signature, an
   empty `.vairo-countdown-timer-bar`) →
   `detection_source: 'app_mount_only'`; a lone known-app loader
   script → `'script_footprint_only'`. Known apps:
   **essential-countdown, hextom, hurry-timer, avada, hulk,
   countdown321, vairo**. Both route to Tier 3 with a gate flag.
   `countdown: null` is emitted ONLY when the fetch was ok AND
   the footprint is zero AND no candidate scored >= 45.

## Model schema (`schema.ts`)

`CountdownModel`: `placement`, `layout`
(`boxed_digits | inline_colon | minimal_pill`), `heading_text?`,
`subtext?`, `units[]` (`{unit, label, initial_static_value}` —
labels verbatim from the source), `separator`, `end_behavior`
(`{mode, fixed_end_iso?, evergreen_seconds?, daily_cutoff_hhmm?,
timezone_hint?, expiry_action, expiry_message?,
persistence_key_hint?, source, confidence, user_confirmed?}`),
`tokens` (`{container_bg, box_bg, digit_color, label_color,
heading_color, border_color, border_radius, token_source}`),
`diagnostics` (`{tier, fetch_status, detection_source,
confidence, gate_status, warnings[]}`).

Token fallback chain (LOCKED): `inline_css > stylesheet_css >
atc_button_fallback > neutral`, where neutral is **#111827** —
NEVER hardcode orange (or any brand colour); the source's colour
is read as a token. Stylesheet reads follow the shared caps
(3 files / 2500 ms per file / 5000 ms total / 512 KB per file).
Both fallbacks flag the gate (`flag_uncertain`).

## End-behavior recovery (`scraper.ts`) — STRICT order

1. **data-\* / embedded JSON (high confidence).** ISO-8601 or
   Unix timestamps (10/13 digits) in `data-end(-date)`,
   `data-deadline`, `<time datetime>` → `fixed_datetime`;
   numeric duration attrs (`data-minutes`, `data-duration`,
   `data-evergreen`) → `evergreen_duration`; a time-of-day
   string or daily flag → `daily_reset`.
2. **Inline script pattern scan (medium–high)** — ONLY scripts
   referencing the matched container (its id, or an unmistakable
   countdown/timer name): `new Date("…")` / `Date.parse` /
   13-digit epoch near end/target → `fixed_datetime`;
   `localStorage.getItem` + `Date.now` + a millisecond constant →
   `evergreen_duration` (+ `persistence_key_hint` from the
   source's storage key); `setHours(23,59,59)` / `setUTCHours` →
   `daily_reset`.
3. **Honest fallbacks (low confidence, NEVER silent).**
   Non-zero static digits seed `evergreen_seconds` from the
   digits (`source: static_digits_inferred`, gate
   `flag_uncertain`); all-zero digits or logic in an external
   bundle → a 7200-second evergreen default
   (`source: fallback_default`, gate `flag_uncertain`).
   **Stale guard:** a recovered fixed date already past at
   analysis time is kept in the model but warned
   (`fixed_date_expired`) and gate-flagged — never ship a dead
   00:00:00 timer as if it were live.

Low-confidence end behavior shows the **"End time estimated —
verify"** banner + Confirm button in the Inspector (the Bundle
inferred-price UX); strict CI hard-fails until confirmed.

## Rendering & export rules

- **Tier 1** (`CountdownRenderer.tsx`): a real ticking timer —
  local `setInterval` state only (ticks never re-render the
  canvas around it), 3 layouts (`boxed_digits`, `inline_colon`,
  `minimal_pill`), evergreen deadline persisted per visitor in
  localStorage under `csp_cd_<instanceId>`, expiry actions
  (`hide | show_zero | show_message | restart`) executed.
- **Tier 3** (`CountdownDiagnosticCard`): app mount only /
  JS-only / blocked fetch — a diagnostic card naming the app
  signature and the reason, never a fake timer.
- **Export** (`exporter.ts`): ONE self-contained custom-liquid
  block; **100% of its CSS scoped under
  `#countdown-{{ block.id }}`**; a ~40-line vanilla JS IIFE
  reading its own `data-*` (`data-mode`, `data-end-iso`,
  `data-duration-sec`, `data-daily-hhmm`, `data-expiry-action`,
  `data-storage-key="csp_cd_{{ block.id }}"`). Evergreen
  persists the per-visitor deadline under that key — a refresh
  must NOT reset it. The standalone HTML export uses the fixed
  scope `#countdown-clone`.

## Gate checks (fail-closed)

- **Countdown Sentinel** (`countdownSentinel` in `detect.ts`):
  an independent, recall-first pass over the raw source HTML —
  any descending 2–4 unit sequence, a `<countdown-timer>`, a
  known app mount/script (vairo included) — returning a boolean
  plus evidence strings. Sentinel positive + clone countdown
  `=== null` → CRITICAL `countdown_missed_silently`.
- **Tier 1 parity:** placement parity, unit/label parity (exact
  sequence), heading parity, token parity ΔE <= 8 (when
  `token_source` is inline/stylesheet).
- **Live Tick Proof (Playwright):** rendered seconds must
  actually decrease over ~1.2 s; an evergreen reload must NOT
  reset to full duration (localStorage persistence).
- **CSS isolation:** every exported rule prefixed
  `#countdown-{{ block.id }}`.
- **Uncertainty** (inferred/default end source unconfirmed,
  `fixed_date_expired`, fallback tokens, Tier 3 stub) →
  `gate_status != pass`, hard-fail in strict CI unless
  explicitly confirmed (`countdownIsUncertain` in `schema.ts`).

## Known Edge Cases & Fixes

<!-- Log every countdown bug / new competitor pattern fix here,
     newest first, in this format:
     ### YYYY-MM-DD — <site or construct> — <symptom>
     - Root cause: …
     - Fix: … (files changed)
     - Pinned by: <test name>
-->

### 2026-11-28 — Stepprs live — the timer moved into a hand-coded "SBF" daily sale bar (draft 65 regression)
- Symptom: a fresh live Stepprs analysis stamped the countdown `detection_source: "none"`, tier 0, while `hasCountdown` stayed true — the clone rendered the empty legacy app-slot stub and the gate said nothing. The fixture capture still routed Tier 3 `app_mount_only` (the old app block), so fixtures stayed green while production broke.
- Root cause: the live page's timer is now a hand-coded announcement bar (`.sbf-timer`, `role="timer"`, chips bound by bare `data-sbf-h/m/s` presence hooks, static digits `00`). Four detector gaps compounded: (1) the candidate's ±2500-char window opened inside Shopify's analytics `<script>` body, and `countdownTextOf` only stripped COMPLETE script pairs — script code flooded the candidate text and tripped the `stat_counter` disqualifier (−70 → score 0); (2) the deadline copy lives in the timer's `aria-label="Sale ends in"` — not scored as copy; (3) script binding required a container id or a countdown/timer word — the SBF script binds ONLY via `querySelector('[data-sbf-h]')` and its data hooks are bare presence attributes (no `=`), which the hook pattern missed; (4) the daily-reset script pattern only knew `setHours(...)` — the bar computes next local midnight as `new Date(y, m, getDate() + 1, 0, 0, 0)` (nested parens defeat a `[^)]*` span). The gate sentinel also missed it: `countdownSentinel` short-circuited sibling-slot evidence when any colon sequence existed elsewhere, and the gate's critical required `!hasCountdown`, exempting exactly the "detector null + legacy presence" form.
- Fix: `countdownTextOf` drops dangling partial script/style/template bodies at window edges + `<template>` pairs (`scraper.ts`); urgency scoring also reads the fragment's `aria-label` values (`detect.ts`); the sentinel collects colon AND sibling evidence; script binding accepts the container's own data-* hooks (with or without values) and the daily patterns accept `setHours(24,…)` and the next-midnight `new Date(...getDate() + 1...)` constructor (`scraper.ts`); heading falls back to the nearest heading-like strong/h* before the slots ("BLACK FRIDAY SALE"); the gate critical also fires when the pipeline stamped `detection_source === "none"` at tier 0 (`actions.ts`). Result on the real live HTML: Tier 1, `dom_scoring` 95, `daily_reset` 00:00 from `inline_script_ast`, heading "BLACK FRIDAY SALE".
- Pinned by: `Pass A — SBF hand-coded daily sale bar` + sentinel evidence test in `tests/unit/countdown-detect.spec.ts`; gate forms in `tests/countdown-sbf-gate.test.ts`.

### 2026-11-27 — Gate sentinel strictness — bare colon sequences are not timers
- Symptom: the raw `countdownSentinel` fires on Bloom ("01 : 15") and
  MUD\WTR ("10 : 00 : 00") — colon-separated numbers Pass A itself
  rejects — which would have raised false `countdown_missed_silently`
  criticals and broken two locked baselines.
- Fix: the gate uses `gateCountdownSentinel` (server/src/actions.ts),
  which requires the sentinel's stronger evidence classes (app/config
  footprint or labelled unit slots), not a bare colon sequence.
  Stepprs and FeetyFirst both carry real footprint evidence, so the
  critical keeps its teeth where a timer genuinely exists.
- Pinned by: tests/fixture-validation.test.ts baselines (Bloom 100,
  MUD\WTR 100) + tests/feetyfirst.test.ts.

### 2026-11-27 — Stepprs static HTML — the live timer is JS-rendered from an app block
- Ground truth: in the raw static capture the Stepprs countdown is an
  empty app block (the ticking "EXCLUSIVE SALE" timer on the live page
  is rendered by JS), so static analysis honestly routes it Tier 3
  `app_mount_only` + `flag_requires_review` — the Tier 1 boxed-digits
  path is pinned by synthetic Stepprs-shaped markup, and a rendered
  capture (Paste Rendered HTML / browser snapshot) upgrades it to
  Tier 1. Never force Tier 1 from static HTML that does not contain
  the timer's digits.
- Pinned by: tests/unit/countdown-detect.spec.ts +
  tests/e2e/countdown.spec.ts.

### 2026-11-27 — FeetyFirst (cloud insoles) — the countdown is a Vairo app block inside a server-rendered buy box
- Ground truth (raw server capture,
  `tests/fixtures/feetyfirst-cloud-insoles.html`): the buy box is
  NOT JS-injected — `ProductInfo` carries full Dawn markup. What
  IS app-injected is the countdown alone: a `shopify-block`
  (`…__vairo_countdown_timer_product_…`) containing an inline
  script `countdonwTimerProduct = {...}` (the source's own typo
  "countdonw"), an external `storefront.js`, and an empty
  `<div class="vairo-countdown-timer-bar">`. The page's bundle is
  a separate Vitals quantity-break in its own section — do not
  conflate the two widgets.
- Root cause of the original misread: an empty app block inside
  the buy box was taken as evidence the whole buy box hydrates
  via JS, and the countdown had no detection route at all.
- Fix: `vairo` is in the known-app footprint list
  (`detect.ts`); Pass B attempts to read the inline
  `countdonwTimerProduct = {...}` config — the captured object
  is the product JSON and carries NO end/duration keys (its
  dates are `published_at` / `created_at`), so it yields no end
  behavior and the block routes by footprint to Tier 3
  (`app_mount_only`) with the sentinel positive. A Vairo config
  that DOES carry duration/end keys restores Tier 1 with
  `source: embedded_json` (`scraper.ts`
  `mineCountdownEmbeddedConfig`).
- Pinned by: `Vairo app block (FeetyFirst shape)` in
  `tests/unit/countdown-detect.spec.ts`.

### 2026-11-27 — Non-rendered spans — script templates and <head> URLs are not slots
- Root cause: Pass A matched (a) a JS template string inside an
  upsell app's `<script>` that BUILDS a timer DOM
  (`timer-box` / `data-days` markup as a string) and (b) a
  colon-separated id inside a Shop Pay `<link>` URL in `<head>`
  — both scored as rendered slot clusters.
- Fix: candidate scans skip `<head>`, `<script>`, `<style>` and
  `<template>` spans entirely (`nonRenderedSpans` in
  `detect.ts`); slot digits must additionally be text nodes
  (`>05<`), never attribute digits (a `#FF5B00` style colour
  otherwise swallows the real slot's label). With those guards
  the FeetyFirst capture routes exactly by its Vairo footprint
  (Tier 3, `app_mount_only`), and the Stepprs capture — whose
  raw HTML carries only an empty countdown app block — routes
  to Tier 3 as well instead of inventing a Tier 1 timer.
- Pinned by: the disqualifier + footprint suites in
  `tests/unit/countdown-detect.spec.ts` and the FeetyFirst /
  Stepprs fixture sanity runs recorded with this module's
  delivery.

### 2026-11-27 — Stepprs — hand-coded Shrine-section timer ("EXCLUSIVE SALE", H/M/S boxed, fixed end)
- Shape: a hand-coded timer in a custom section on a modified
  Shrine theme (Shrine ships its own countdown feature) — NOT a
  third-party app. Heading "EXCLUSIVE SALE", boxed H/M/S digits,
  fixed end behavior recovered from the section's data/script
  evidence (or honestly flagged when the evidence is not in the
  fetched HTML — never fabricated silently).
- Detection route: Pass A sibling-slot cluster + urgency copy
  ("exclusive sale") + script binding; layout `boxed_digits`,
  placement `buy_box`, box colour read as the source's orange
  TOKEN (never hardcoded).
- Pinned by: `Pass A — Stepprs-like boxed timer` in
  `tests/unit/countdown-detect.spec.ts`.

### 2026-11-28 — Widget data-* config + Tier 3 placement facts (FeetyFirst archetype)
- Shape: TWO timers on one page — an app-block mount whose
  inline config is pure product JSON with ZERO timer settings
  (real config server-side in the app; honestly unmineable →
  stays Tier 3 `app_mount_only`) and a second timer embedded
  in another app's widget (the bundle widget's own countdown)
  whose config lives in the element's own data attributes
  (`data-mode="fixedDuration" data-duration-minutes="15"
  data-end-utc="0"`, placeholder `--:--`).
- Fix: a data-attribute pass (Pass B2) between config mining
  and footprint detection — any element whose class/id names a
  countdown/timer OR that carries timer data-* config yields a
  real model when its own attributes resolve an end behavior
  (epoch/ISO end with "0" = unset; fixedDuration-family mode +
  duration attrs → evergreen). Display format derives from
  the placeholder shape (`--:--` → MM:SS, no unit labels);
  the heading comes from the nearest preceding header/heading
  element, the subtext from an in-widget title span. Placement
  honours runtime relocation: an element inside a bundle-class
  container is buy_box even when the static markup sits after
  </main>, because app widgets are body-end injected and
  JS-relocated. When only a footprint exists, the Tier 3 route
  now records placement + format + config-name as draft facts
  (`fact:placement:*`, `fact:format:MM:SS`, `fact:config:*`)
  instead of a bare stub.
- Consequence for locked expectations: the FeetyFirst case in
  `tests/feetyfirst.test.ts` no longer expects a bare Tier 3
  for the page's countdown — it asserts the B2 real model
  (Tier 1, evergreen 900s, buy_box, MM:SS) while the app-block
  mount itself remains Tier 3. AGENTS.md §7's sentence
  describing "its Vairo countdown is Tier 3" refers to that
  mount only.
- Pinned by: `tests/feetyfirst.test.ts` +
  `tests/unit/countdown-detect.spec.ts` (Tier 3 facts,
  unknown-app empty mount, synthetic data-* MM:SS model).
- **Promo copy inside the timer bar (CloudSole, 2026-12-01):** a
  theme-native countdown section whose bar also carries promo
  copy ("Cyber Monday Ends:" + "Up to 60% OFF" + labelled
  Days/Hrs/Mins/Secs cells) scored 0: the stat_counter
  disqualifier fired on the "%" and URGENCY_RE required
  "ends in". Rules now: (1) stat_counter never fires when the
  candidate is a descending labelled cluster AND carries a
  semantic countdown marker — a self-labelled timer is not a
  stat counter masquerading as one; (2) "Ends:" (colon-
  terminated) is urgency copy — the trailing boundary is
  (?![a-z]), not \b, which can never match after a colon;
  (3) placement checks the candidate's OWN section wrapper
  first: `shopify-section-group-header-group` in the 3000
  chars before the candidate = announcement_bar, outranking
  cart-drawer markup earlier in the header DOM. Result on the
  capture: conf 95, Tier 1, D/H/M/S, announcement_bar.
  Pinned by `tests/g-round-2026-12-01.test.ts` (fixture
  `tests/fixtures/cloudsole-insoles.html`).
- **Uncertainty reasons must name the component (2026-12-01,
  FeetyFirst/Vairo):** `flag_uncertain` fires on EITHER an
  inferred end OR fallback tokens; the gate message used to
  always blame the end time. On FeetyFirst the end was
  measured at high confidence (data_attr, evergreen 900s)
  while the colours live in the app's external JS/CSS —
  absent from static HTML — so tokens stay `neutral` as an
  honest limit. The gate item now enumerates the actual
  uncertain components (tokens and/or end) from the draft's
  recorded sources; keep the flag, fix the reason.
