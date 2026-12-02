---
name: bundle-cloning
description: Universal Bundle Cloning for Clone Studio Pro — how the analyzer scrapes a competitor page's bundle / quantity-break widget (per-tier data + real CSS tokens), how it renders (Tier 1 token-driven component vs Tier 2 custom-liquid fallback), how the Right Inspector edits it, and how it exports to Shopify as one scoped custom-liquid block. Load this skill whenever cloning, editing, or debugging Bundle / Quantity Break widgets.
---

# Universal Bundle Cloning

The bundle / quantity-break selector in a product page's buy box is
cloned as a **real interface**, not a placeholder: the clone
reproduces the source widget's header, tier cards, badges and prices
with the source's own design tokens, tier switching genuinely works
(visual state), and the Shopify export ships the widget as **one
standalone custom-liquid block** whose CSS is 100% scoped.

What selecting a tier does **not** do: change any price elsewhere or
run checkout logic. On Shopify the block is later either swapped
for a real bundle app's App Block or wired to Cart API logic —
interface first, app logic after ("clone giao diện giống hệt trước,
lên Shopify thì code app sau").

## Where the code lives

All bundle logic is isolated in `client/src/modules/bundle/`:

| File | Role |
| :--- | :--- |
| `scraper.ts` | DOM/Shadow-DOM-equivalent extraction over the fetched HTML + CSS token reader (server-safe pure string functions; imported by `server/src/actions.ts`) |
| `detect.ts` | The detection pipeline (2026-11-27 upgrade): fetch-state classification, Pass A structural scoring, Pass B embedded-JSON mining, footprint detection, capped CSS token resolution, guard-railed inferred prices, Tier 1/2/3 routing, media caps, Paste Rendered HTML re-analysis. Returns the `BundleModel` envelope |
| `schema.ts` | `BundleData` / `BundleTierData` / `BundleTokens` types, the `BundleModel` detection envelope (+ `ProductRef`, per-shape item contracts), form normalization (`bundleDataFromForm`), and the Right Inspector field descriptors (`BUNDLE_WIDGET_FIELDS`, `BUNDLE_TIER_FIELDS`) |
| `BundleRenderer.tsx` | Tier 1 renderer (preset library) + Tier 2 fallback host + Tier 3 diagnostic card; interactive tier switching |
| `exporter.ts` | The isolated `#bundle-{{ block.id }}` custom-liquid exporter (+ the standalone-HTML variant) |

Tests: `tests/e2e/bundle.spec.ts` + `tests/unit/bundle-scraper.spec.ts`
(both run inside `npm run verify`).

## Scraper rules

The analyzer runs server-side and cannot execute the source page's
JavaScript, so the browser recipe (wait for hydration, traverse
`shadowRoot`, read `getComputedStyle`) is implemented as its closest
honest equivalent over the fetched HTML:

1. **Find the widget.** Recognised constructs, in order:
   - the `quantity-breaks` construct (`<quantity-breaks>` element or
     `.quantity-breaks` container; one radio input + one
     `<label class="quantity-break">` per tier) — native theme
     widgets and their app clones;
   - generic radio-card bundle groups whose container names itself
     `kaching` / `pumper` / `bundle` / `quantity-breaks` /
     `volume-discount` / `qty-break`, split into tiers at each radio
     input.
   Widgets that render only in a shadow root / only via JS and
   leave **no trace in the HTML** cannot be read: extraction
   returns nothing for them and the analysis must say so (the
   comparison gate inventories the buy-box bundle element
   independently, so a present-but-unreadable widget surfaces as a
   discrepancy, never a silent drop).
2. **Extract the dynamic tier data** — per tier: `header` (the
   widget's header line, e.g. "OFFER ENDS SOON", with its flanking
   rules), `title`, `subtitle` (the caption line — rendered text,
   never the widget's `[amount_saved]`-style template), 
   `discount_badge` (verbatim, e.g. "SAVE 60%"), `highlight_badge`
   (verbatim, e.g. "🔥 Most Popular"), `price`, `compare_at_price`,
   `unit_suffix` ("each", "per pair"), `gift_bar` (a free-gift bar
   attached to the tier), `nested_variants` (variant options of a
   picker nested inside the tier card), and the pre-selected tier
   (the checked radio). Prices are the widget's own displayed
   per-unit prices — never recomputed from another tier.
3. **Read the real CSS tokens** — never hardcode the clone's
   colours: the accent comes from the theme variables the widget
   binds to (`--color-base-accent-1`, `--color-accent-1`,
   `--gradient-base-accent-1`, `--accent-color`, `--accent`, in
   that priority), the corner radius from the widget element's own
   inline custom properties (Shopify themes size `rem` at a 10px
   base), the selected-card background is a soft tint of the
   accent, and the badge style (floating vs inline) follows the
   widget's own badge construct.
4. **Class matching is token-based** (BEM): the token
   `quantity-break` is the tier card; `quantity-break__*` are its
   parts; `quantity-breaks*` is the container. Substring matching
   here mis-reads the whole widget (see Known Edge Cases).
5. The deterministic markup read **wins** over the inference pass
   (same rule as the size chart): when the scraper reads a widget,
   its tiers/tokens replace the pass's bundle fields in the draft.

## Detection pipeline (2026-11-27 upgrade — `detect.ts`)

The construct scraper above is now one input to a full detection
pipeline that returns a **`BundleModel`** envelope (`bundle_id`,
`source_url`, `source_page_type`, `detection_source`,
`detection_confidence`, `gate_status`, `archetype`, `layout`,
`selection_mode`, `subscription_layer`, `tiers`, `tokens`,
`diagnostics`). It runs in a locked order, server-side, over the
fetched HTML/CSS only — no page JS, no hydration wait:

0. **Fetch state first.** `fetch_status: 'ok' | 'blocked'`
   (+ `http_status`, `block_signature`). A blocked fetch
   (403/429/Cloudflare/bot wall) gets **no scoring**, routes to
   Tier 3 with `gate_status: 'flag_requires_review'`. A blocked
   fetch is NEVER "no bundle".
1. **Pass A — semantic structural scoring** (class-name
   independent). Anchor on the main Buy Box
   (`form[action*="/cart/add"]`, the main ATC's ancestor chain);
   header/footer/reviews/cart-drawer/related regions are
   excluded. A candidate is 2–8 structurally similar siblings:
   Jaccard >= 0.60 over the **depth-2 child-tag signature** and
   text-length ratio <= 4.0 — computed **after stripping nested
   variant-selector subtrees** (`<select>`, `<fieldset>`,
   `[data-variant-selector]`, `select[name*="variant"]`,
   `input[name^="properties["]`), so only the tier summary shell
   is scored. Points: quantity/offer cue **+30**, price+discount
   delta **+25**, selection control **+20**, subscription cue
   **+15**, recognized-construct signature **+15**. Negative
   disqualifiers **−70 EACH**: priced size/colour pickers (even
   with differing prices), related-product carousels with Save
   badges but no quantity/BOGO/unified CTA, FAQ/shipping
   accordions. Thresholds LOCKED: **accept >= 70, ambiguous
   45–69, reject < 45**.
2. **Pass B — embedded JSON mining** (static rescue, never the
   primary source): `script[type="application/json"]`, `data-*`
   JSON on app mounts, Shopify `selling_plan_groups`
   (Kaching/Pumper/Wide Bundles/Bundler/Fast Bundle/Recharge/
   Skio signatures). Found tiers can restore Tier 1; not found +
   a footprint means JS-only, NOT no-bundle.
3. **Footprint.** An empty Buy Box app mount →
   `detection_source: 'app_mount_only'`; a lone loader script →
   `'script_footprint_only'`. `bundle: null` is emitted ONLY
   when the fetch was ok AND the footprint is zero AND no
   candidate scored >= 45. LOCKED enums — `detection_source`:
   `dom_scoring | embedded_json | app_mount_only |
   script_footprint_only | pasted_html | none`; `gate_status`:
   `pass | flag_uncertain | flag_ambiguous |
   flag_requires_review`. The gate FLAGS uncertainty; it never
   silently passes.
4. **Inferred prices (guard-railed).** Inference
   `price = basePrice × qty × (1 − discountPct)` (stored per
   unit) is allowed ONLY for a single-SKU `quantity_break` with
   an explicit base price, integer qty, explicit discount % and
   an empty price slot. FORBIDDEN for `bogo_gift`,
   `multi_product_kit`, `subscription_bundle`, `addon_upsell`.
   Inferred tiers carry `inferred_price: true`, the model gates
   `flag_uncertain`, the editor shows an **"Estimated — verify"**
   badge, and export/`npm run verify` HARD-FAILS until the user
   confirms each inferred price (`price_confirmed`).
5. **External CSS tokens (capped).** Inline `<style>` first,
   then `<link rel=stylesheet>` files: **max 3 stylesheets,
   2,500 ms/file, 5,000 ms total, <= 512 KB/file, same-origin +
   cdn.shopify.com only**; `:root` variables before class rules.
   Resolution order: `inline_css > stylesheet_css >
   atc_button_fallback > neutral #111827`. Both fallbacks set
   `token_source: 'uncertain_tokens'` + `flag_uncertain`. NEVER
   hardcode orange (or any brand colour).
6. **Multi-surface & media caps.** Only the Buy Box bundle is
   the primary; fixed/sticky bars and standalone checkbox
   upsells go to `secondary_surfaces[]`. Mirror **max 12 bundle
   images** (<= 512 KB, 3,000 ms each); skips add
   `diagnostics.warnings` (`media_cap_exceeded` /
   `media_skipped`); a bundle never fails over one bad asset.

### Tier routing (LOCKED)

- **Tier 1** — token-driven preset renderer: confidence >= 70
  AND a clean preset map AND 100% scraped data AND resolved
  token provenance AND no stateful controls (`<select>`,
  checkbox totals, subscription toggles). Presets:
  `kaching-stack`, `horizontal_grid`, `comparison_table`,
  `compact_pills`, `dropdown_select`, `checkbox_list` (+ an
  optional subscription layer / sticky bar as secondary
  surfaces). Full Inspector editing, 1-click preset switching,
  live tier switching, export = one custom-liquid block scoped
  `#bundle-{{ block.id }}`.
- **Tier 2** — sanitized scoped custom-liquid: ONLY static
  single-choice radio/card stacks and fixed display kits with
  100% scraped prices, at confidence 40–69 or with an exotic
  layout. Generic click-delegation for radio/card selection
  ONLY — it never recreates stateful controls. Tables,
  dropdowns, checkbox lists and subscription shapes are NEVER
  Tier 2.
- **Tier 3** — diagnostic stub: everything else (confidence
  < 40, empty mounts, blocked fetch, JS-only, dropdown
  `<select>`, checkbox running totals, subscription toggles,
  inferred-price violations, kits missing `bundle_price`).
  Output: the diagnostic card (detected app signature, reason,
  1-click Tier 1 starter) + the manual editor action **Paste
  Rendered HTML** — the user pastes the hydrated DOM copied from
  their own browser and Pass A re-runs locally on it (no fetch,
  no JS; `detection_source: 'pasted_html'`). Tier 3 always
  carries a gate flag.

### Stepprs fidelity points (locked, from the user's screenshot review)

The Tier 1 `kaching-stack` preset must match the source on all
four: (1) the highlight badge is a floating pill at the
**top-right**, overlapping the tier's top border — not a centred
ribbon; (2) the gift bar is a **full-width strip flush with the
tier's bottom edge** — not a detached pill; (3) prices are
**stacked** (`price_layout: 'stacked'` — main price large on
top, compare-at below), read off constructs like
`quantity-breaks--vertical-prices-vertical`; (4) the selection
indicator is a **small round tick** at the left — not a large
square checkbox. All four are asserted in
`tests/e2e/bundle.spec.ts`.

## Two-tier rendering

- **Tier 1 — token-driven component** (`BundleRenderer.tsx`): the
  default for every readable widget. Header line flanked by two
  rules; one card per tier (radio, title + discount badge,
  subtitle, gift bar, nested-variant chips, price block with
  compare-at and unit suffix); the highlight badge **floats over
  the card's top edge** with `white-space: nowrap` (it can never
  wrap onto two lines) unless the source's badge style is inline.
  Clicking a card moves the selected border / background / radio
  live — on the editor canvas, in the form preview, and in the
  exported fragment (a small scoped script).
- **Tier 2 — sanitized `custom-liquid` fallback**: only for exotic
  layouts the token model cannot express (e.g. a horizontal
  3-column grid). The scraper captures the widget's own markup and
  sanitizes it at capture time (scripts, iframes, forms, SVG/MathML
  and event handlers stripped, dangerous URL schemes neutralized,
  ids dropped, CSS re-scoped under `.csp-bundle-scope`); because
  the fragment is untrusted third-party markup, it is additionally
  passed through **DOMPurify** (`purify.ts`) immediately before
  every browser render and every export — never render or export
  `fallbackHtml` raw. Known Tier 2 limitation: media inside a
  Tier 2 fragment is not mirrored by the media pipeline — prefer
  Tier 1 whenever the tiers are readable.

Legacy derivations (clones saved before this spec, whose tiers
carry only qty / label / discount %): the selected tier derives as
explicit flag → "most popular" highlight → 2-unit tier → first; a
tier with no captured highlight badge gets "Most Popular" when
selected and "Best Value" when largest; a tier with no captured
price derives its per-unit price from the compare-at base ×
(1 − discount %). Captured data is never second-guessed.

## Right Inspector

The bundle panel renders from the module's schema
(`BUNDLE_WIDGET_FIELDS` / `BUNDLE_TIER_FIELDS` in `schema.ts`) as
Polaris 2-column controls, all live-bound to the canvas and both
exports:

- Widget level: **Accent color** (colour + hex), **Header text**,
  Highlight badge style (Floating / Inline), Corner radius.
- Per tier: **Title**, **Subtitle**, **Price**, **Compare-at
  price**, **Highlight badge**, Discount badge, Quantity,
  Discount %, Unit suffix, Gift bar, Nested variants
  (comma-separated), Pre-selected tier toggle.
- Selecting a single tier card on the canvas opens that tier's own
  panel with the same fields.
- **Typography** group (2026-11-27): ONE type-style set for the
  whole widget (source widgets style every tier uniformly — never
  per-tier), shown in BOTH the widget panel and the per-tier panel,
  bound to the same `form.bundleTypography` state. Four elements —
  Tier title, Subtitle, Price, Badge (both badges) — each with
  Font size / Bold / Italic / Letter spacing / Line height.
  `DEFAULT_BUNDLE_TYPOGRAPHY` reproduces the pre-group rendering
  exactly (title 15px/600, subtitle 13px/1.375, price 17px/700,
  badge 11px/700), so legacy drafts are pixel-identical; values
  flow through `bundleDataFromForm` to the canvas, the form
  preview and the scoped export CSS (`typoCss` in `exporter.ts`).
  The title's Bold ON weight is 600 (its semibold), not 700 —
  see `bundleBoldWeight` in `schema.ts`.

## Shopify Export

- The bundle ships as **one standalone custom-liquid block**:
  markup + `<style>` + the tier-switching `<script>`, with **100%
  of its CSS scoped under `#bundle-{{ block.id }}`** (the
  exporter's canonical scope). The OS 2.0 project exporter passes
  the concrete template block id it assigned (`#bundle-b<N>`) so
  the shipped CSS matches the shipped markup byte-for-byte; the
  standalone HTML export uses `#bundle-clone`.
- In `templates/product.<handle>.json` the bundle is a `bundle`
  block of the Product Details section carrying `accent_color` and
  `header_text` settings under those exact ids.
- The bundle has exactly **one home**: the Bundle block inside
  Product Details. The standalone "Bundle & Save" section (only
  when a page heading actually announces one) remains a plain
  banner slot — tiers never render twice.

## Shopify Real-Selling Notes (official blueprint — shopify.dev Create a bundle app)

Source: https://shopify.dev/docs/apps/build/product-merchandising/bundles/create-bundle-app
(read 2026-11-27 at the user's request — the reference for the LATER
"code app sau" step that wires real selling logic to the cloned
bundle block; this step is **not** part of cloning itself).

Shopify documents two official paths for real bundles:

- **Fixed bundles** — defined via GraphQL `productBundleCreate`
  (product-level, async + poll `productBundleOperation`,
  `consolidatedOptions` to merge component options) or
  `productVariantRelationshipBulkUpdate` (variant-level). Price
  comes from the **parent variant**, inventory = **min of
  components**, and Shopify allocates the bundle price across
  components (weighted algorithm) in cart / checkout / orders.
  **No theme change needed.** Limits: max **30 components / 3
  options**.
- **Customized bundles** (mix-and-match — matches this clone's
  `nested_variants` per-pair size/colour picks): a **Cart
  Transform Function** (`cartTransformCreate` with
  `functionHandle`; scopes `write_cart_transforms`,
  `write_products`, `write_publications`; API **2025-07+**) reads
  a `custom.component_reference` metafield
  (`list.variant_reference` on the variant, plus
  `requiresComponents=true`) and emits **expand/merge**
  operations with price adjustments. The app supplies its own
  storefront picker via a **theme app block**.

**Pricing rule (load-bearing):** pricing is **always enforced by
Shopify / the Function, never by storefront JS** — so the cloned
custom-liquid block correctly stays **visual-only** (tier
switching changes no price/checkout state) until wired.

**Limits to remember:** no nested bundles; no selling plans
(subscriptions / pre-orders); only the app that assigned
components can manage them; store eligibility is checked via
`BundlesFeature` (docs name no plan); refunds and reporting are
at **component level**.

**Where the cloned block fits:** the cloned block's per-tier data
(`quantity`, `nested_variants`, prices) maps directly onto both
paths. Later, on Shopify, it is either **swapped for a real
bundle App Block** or **kept as the picker** and wired to the
Cart Transform Function — the clone's job ends at a faithful
interface ("clone giao diện giống hệt trước, lên Shopify thì
code app sau").

## Known Edge Cases & Fixes

<!-- Log every bundle bug / new competitor pattern fix here, newest
     first, in this format:
     ### YYYY-MM-DD — <site or construct> — <symptom>
     - Root cause: …
     - Fix: … (files changed)
     - Pinned by: <test name in tests/e2e/bundle.spec.ts>
-->

### 2026-11-27 — Quantity-breaks construct (Stepprs) — first extraction read the whole widget as one tier
- Root cause: class matching by substring let the
  `quantity-breaks-container` ancestor swallow the tier cards
  during the scan, the quantity-breaks strategy found no tiers,
  and the generic radio-group fallback then mis-read each tier
  (caption money as the price, whole-card text as the badge). The
  accent was also read from an unrelated section's `--accent`
  variable (a red sale accent) instead of the theme's accent-1.
- Fix: token-based (BEM) class matching in `scraper.ts`
  (`elementsByClassToken`, scan advances past opening tags only),
  script/comment pre-cleaning before structural scans, and an
  accent variable priority list headed by
  `--color-base-accent-1` / `--gradient-base-accent-1`.
- Pinned by: `scraper — the quantity-breaks construct (real
  Stepprs page)` in `tests/e2e/bundle.spec.ts`.

### 2026-11-27 — Blocked Host Fetches (403/Cloudflare/Bot Pages)
- Root cause: the analyzer classified any unreadable page as
  "no bundle", so a 403, a 429 or a Cloudflare/bot-wall page
  silently dropped a bundle that was really there.
- Fix: fetch state is classified FIRST (`classifyFetch` in
  `detect.ts`: http status + bot-wall signatures). Blocked →
  no scoring, a Tier 3 model with `gate_status:
  'flag_requires_review'` and `diagnostics.fetchStatus:
  'blocked'` — never a null bundle.
- Pinned by: `fetch state & footprint — never a silent
  no-bundle` in `tests/unit/bundle-scraper.spec.ts`.

### 2026-11-27 — JS-Only Mounts vs True No-Bundle Pages
- Root cause: bundle apps that render only in the browser
  (Kaching/Pumper-style mounts) leave an empty
  `<shopify-app-block>` or just a loader script in the fetched
  HTML; the old read reported "no bundle" for both, and the
  gate could not tell a JS-only bundle from a page that truly
  has none.
- Fix: footprint detection (`detectBundleFootprint`): empty
  mount → `detection_source: 'app_mount_only'`, loader script
  only → `'script_footprint_only'`, both Tier 3 with a gate
  flag. `bundle: null` requires fetch ok AND zero footprint
  AND no candidate >= 45.
- Pinned by: `fetch state & footprint — never a silent
  no-bundle` in `tests/unit/bundle-scraper.spec.ts`.

### 2026-11-27 — Nested Variant Selectors Breaking Sibling Similarity
- Root cause: tiers that embed per-tier size/colour pickers
  (`<select>`, `<fieldset>`) have different DOM subtrees per
  tier, so naive sibling similarity scored a real bundle as
  dissimilar siblings and rejected it.
- Fix: Pass A computes the depth-2 child-tag signature on the
  tier's summary SHELL — variant-selector subtrees are pruned
  before Jaccard (`tierShellSignature` / `isVariantSelectorSubtree`
  in `detect.ts`). The extracted picker options still land in
  `nested_variants` as data.
- Pinned by: `Pass A — Jaccard similarity strips nested
  variant selectors` in `tests/unit/bundle-scraper.spec.ts`.

### 2026-11-27 — Inferred Price Guardrails
- Root cause: a tier whose price the widget never printed was
  either dropped or quietly recomputed with no trace, so a
  guessed price could reach the export as if it were scraped.
- Fix: inference `price = basePrice × qty × (1 − discountPct)`
  (stored per unit) is allowed ONLY for single-SKU
  `quantity_break` with an explicit base price, integer qty,
  explicit discount % and an empty price slot; FORBIDDEN for
  `bogo_gift`, `multi_product_kit`, `subscription_bundle`,
  `addon_upsell`. Inferred tiers carry `inferred_price: true`,
  gate `flag_uncertain`, an "Estimated — verify" badge in the
  renderer and the export, and `npm run verify` HARD-FAILS
  (`inferredPriceGateViolations`) until the user confirms each
  one.
- Pinned by: `inferred prices — guardrails` in
  `tests/unit/bundle-scraper.spec.ts` and `renderer + exporter
  — the four Stepprs fidelity points` in
  `tests/e2e/bundle.spec.ts`.

### 2026-11-27 — External Stylesheet Caps & Uncertain Token Fallback
- Root cause: reading a page's real accent sometimes needs its
  external stylesheets; unbounded fetching is slow and unsafe,
  and the old fallback silently substituted a brand colour.
- Fix: `resolveBundleTokens` caps external CSS at 3 files,
  2,500 ms/file, 5,000 ms total, <= 512 KB/file, same-origin +
  cdn.shopify.com only (skips warn `css_file_skipped`).
  Resolution order `inline_css > stylesheet_css >
  atc_button_fallback > neutral #111827`; both fallbacks set
  `token_source: 'uncertain_tokens'` + gate `flag_uncertain`.
  No brand colour is ever hardcoded.
- Pinned by: `external CSS tokens — caps and fallback order`
  in `tests/unit/bundle-scraper.spec.ts`.

### 2026-11-27 — Priced Variant Pickers & Related-Product Carousels (False Positives)
- Root cause: size/colour pickers whose options carry different
  prices, and related-product carousels wearing "Save" badges,
  look structurally like bundle tiers (similar siblings +
  prices + discounts) and were cloned as bundles.
- Fix: Pass A applies a −70 disqualifier EACH
  (`variant_picker`: a size/colour/fieldset/select context with
  no quantity cue; `related_carousel`: a related/recommended
  region of product links with no quantity multiplier, BOGO or
  unified bundle CTA; `accordion`: FAQ/shipping `<details>`
  groups), which drops them under the reject threshold.
- Pinned by: `Pass A — the −70 disqualifiers` in
  `tests/unit/bundle-scraper.spec.ts`.

### 2026-11-27 — Tier 2 Interactive Boundary
- Root cause: the sanitized custom-liquid fallback was treated
  as a universal escape hatch, including for widgets whose
  behaviour is stateful — a Tier 2 fragment cannot recompute a
  checkbox running total, a `<select>`-driven price or a
  subscription toggle, so those clones looked right and
  behaved wrong.
- Fix: Tier 2 is ONLY static single-choice radio/card stacks
  and fixed display kits with 100% scraped prices; its script
  does generic click-delegation for radio/card selection ONLY.
  Any stateful control routes the bundle to Tier 3
  (`routeBundleRenderTier` in `detect.ts`).
- Pinned by: `tier routing — the Tier 2 boundary` in
  `tests/unit/bundle-scraper.spec.ts`.

### 2026-11-27 — Quantity-Break Tables, Dropdowns, Multi-Product Kits & Checkbox Totals
- Root cause: four shapes share the "list of priced options"
  silhouette but behave differently: quantity tables, dropdown
  selects, multi-product kits and checkbox lists with running
  totals were all forced through the card-stack path.
- Fix: each shape has its own archetype + item contract in
  `BundleModel` (`comparison_table`, `dropdown_select`,
  `checkbox_list`, `multi_product_kit`). Tables may reach
  Tier 1 as the `comparison_table` preset but are NEVER
  Tier 2; dropdowns and checkbox totals are Tier 3 (stateful);
  a kit item requires `included_products` (len >= 2) and an
  authoritative scraped `bundle_price` — missing → Tier 3,
  inference FORBIDDEN (`price_source: 'missing'`).
- Pinned by: `multi-shape detection end-to-end` and `tier
  routing — the Tier 2 boundary` in
  `tests/unit/bundle-scraper.spec.ts`.

### 2026-11-27 — Subscribe & Save Layering
- Root cause: subscription offers appear in two different
  shapes — a one-time vs subscribe CHOICE (the tiers ARE the
  plans) and a subscribe LAYER over quantity tiers — and the
  clone conflated them, either losing the layer or rebuilding
  a quantity widget as a plan picker.
- Fix: Pass A/B set `subscription_layer: true` when a
  subscription cue (incl. Shopify `selling_plan_groups`) rides
  on a quantity_break widget, keeping the archetype; when the
  options themselves are one-time vs subscribe plans the
  archetype is `subscription_bundle`, and a subscription
  toggle is a stateful control → Tier 3.
- Pinned by: `multi-shape detection end-to-end` in
  `tests/unit/bundle-scraper.spec.ts`.

### 2026-11-27 — Sticky Bundle Bars & Media Caps
- Root cause: pages often repeat the bundle in a fixed/sticky
  bar; cloning it as the primary double-rendered the widget,
  and mirroring every bundle image unbounded could stall an
  analysis on one bad asset.
- Fix: only the Buy Box bundle is the primary; sticky/fixed
  bundle bars (and standalone checkbox upsells) are recorded
  in `secondary_surfaces[]`. Media mirroring is capped by
  `planBundleMedia`: max 12 images, <= 512 KB and <= 3,000 ms
  each; skips add `media_cap_exceeded` / `media_skipped`
  warnings and never fail the bundle.
- Pinned by: `multi-shape detection end-to-end` (sticky bar)
  and `media caps` in `tests/unit/bundle-scraper.spec.ts`.

### 2026-11-28 — Locale money + app-embed widgets in static HTML (FeetyFirst archetype)
- Shape: anti-clone-family pages where the bundle widget IS in
  the static HTML but at the END of <body> (app-embed region),
  JS-relocated into the buy box at runtime; prices in a
  dot-thousands locale format (`526.000₫`, no decimals, symbol
  suffix); tier cards carry machine attrs (`data-quantity`,
  `data-bundle-cents`, `data-compare-cents`, `data-tpl-*`) next
  to rendered text.
- Root cause of the original miss: money parsing assumed
  `$1,265.00`-style formats, so dot-thousands prices never
  tokenized and no candidate cluster scored.
- Fix: ONE shared locale-aware money tokenizer for detection
  AND tier extraction — prefix/suffix symbol or ISO code;
  separator roles decided structurally (both kinds present →
  rightmost is decimal; one kind repeated → thousands; single
  separator + exactly 3 trailing digits → thousands; 1–2
  trailing digits → decimal). Tier segmentation is structural
  (class-token title/subtitle/highlight vs in-card pill, cents
  attrs win over parsed text, gift rows composed per gift item
  with struck price + FREE, per-unit variant selects grouped by
  nearest indexed item ancestor, pre-selection read from
  checked input OR selected/checked class/aria on the card or
  ≤2 ancestors). `data-tpl-*` values containing `{{…}}` are
  unrendered templates — never read them as copy.
- Pinned by: `tests/feetyfirst.test.ts` (full-tier assertion
  against measured source values) + locale cases in
  `tests/unit/bundle-scraper.spec.ts` (dot-thousands AND
  comma-thousands formats locked side by side).
- Price DISPLAY format (2026-11-28): correct price DATA rendered
  wrong for a year — every renderer concatenated symbol + raw
  digits ("₫526000") while the source displays its own format
  ("526.000₫"). Rule: prices render through the source's extracted
  format signature (server `extractPriceFormat` → draft
  `priceFormat` → shared `formatPriceDisplay` in
  client/src/price-format.ts; bundle tiers via
  `formatBundleMoney(value, currency, priceFormat)`). The
  signature's primary evidence is the page's OWN rendered price
  strings value-matched against the known product price (the
  known value resolves the dot-thousands vs dot-decimal
  ambiguity; signatures vote, the store's dominant format wins).
  The money_format template is only a fallback — its placeholder
  NAME ("comma_separator") does not dictate the separator char
  (Shopify localizes the rendering; FeetyFirst's template says
  comma while the page renders dots). No format evidence → the
  legacy symbol-prefix convention, unchanged.
- Pinned by: `tests/feetyfirst.test.ts` item-5 test (VND
  dot-thousands signature + a comma-thousands US case locked side
  by side) + the live-page pipeline check (draft score 84,
  format exact, 2026-11-28).
- **Cross-sell rails are not tier sets (CloudSole, 2026-12-01):**
  a "frequently bought together" rail of DIFFERENT products
  (Recovery Slides, Foot Roller, Toe Separators…) was read as
  qty tiers 1–5 of the page product. Guard in
  `applyBundleModelToDraft`: when >= 2 tiers carry distinct
  product-name labels that are neither the product's own title
  nor quantity phrases (pack/pair/buy/qty/bundle/set/#x), the
  tier set is dropped, gate stays flag_ambiguous, reason
  `cross_sell_rail_not_tiers`. Pack-named tiers (FeetyFirst:
  Starter / Value Pack / Multi-Shoe Pack) are unaffected.
  Pinned by `tests/g5-guards.test.ts`.
- **Swatch → tier variant-line sync (FeetyFirst, 2026-12-01):**
  the buy-box swatch broadcast (`csp:color-change`) now also
  carries the color option's label; the bundle fragment's
  script rewrites each tier's nested-variant line segment
  "<label>: <value>" to the picked color (string-based, no
  regex — layered escaping through the TS template proved
  error-prone). The React BundleRenderer preview does not
  listen yet (declared gap); canvas/standalone/Shopify all
  render through the fragment.
- **Role-named token blocks (2026-12-01, FeetyFirst):** bundle
  apps embed their own design tokens as CSS custom properties
  named by ROLE (`--<app>-selected-tier-border`,
  `--<app>-radio-color`, `--<app>-selected-radio-color`), not
  by the theme's accent-1 vocabulary — the theme-var pass
  found nothing and the accent fell back to the neutral
  palette with `uncertain_tokens`. `accentFromCss` now runs a
  second pass over role-named declarations (selected / radio
  / accent / primary + color|border|bg) and picks the winner
  by CONSENSUS (the hex named by the most role vars), because
  a selected tier's BG is a surface (often white) while its
  BORDER and the radio colour carry the accent. Key on role
  words only — never on a vendor prefix.
- **Price propagation is MEASURED, never assumed (2026-12-02,
  Reset 2B):** whether the source's main price / sticky-bar
  price follow a bundle tier click, and whether a bundle total
  is shown, is a per-store behavior. Companion 1.10.0 measures
  it by clicking a tier on the source and re-reading the prices
  (`bundleBehavior` in the manifest); the analyzer writes
  `bundlePriceSyncTargets` + `bundleShowTotal` into the IR ONLY
  from that measurement (`applyManifestDefaults`), and the
  clone wires its prices to the bundle's
  `csp:bundle-tier-change` broadcast exactly for the measured
  targets. Unmeasured = no sync wiring + the fields stay empty;
  never wire sync because "bundles usually do that".
