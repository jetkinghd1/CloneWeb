# @CloneWeb — Overnight Audit Report

**Branch:** `auto/overnight-improve`  
**Timestamp:** 2026-12-15 (overnight run)  
**Scope:** Full architecture review of Shopify clone pipeline — fetch → extract → preserve → render → verify

---

## 1. Executive Summary

@CloneWeb is a **two-tier hybrid cloner** (Architecture D) with a mature control-plane (React shell) and a Local Preview bridge (`127.0.0.1:4173`) for live visual verification. The codebase is **~2,000+ TS/TSX files** with extensive deterministic extraction, preservation, and verification pipelines.

**Core finding:** The pipeline is **architecturally sound** but **incomplete at the component library layer**. Most "clone failures" trace to **missing ComponentPlugin implementations** — the registry defines 7 component types but only **Bundle** and **Countdown** have full plugin implementations. Everything else falls through to `generic_static_block` (Tier 2 capture) or archetype fallback.

---

## 2. Pipeline Stage-by-Stage Diagnosis

### 2.1 Fetch & Mirror (`server/src/fetch-once.ts`, `actions.ts`)

| Aspect | Status | Gap |
|--------|--------|-----|
| HTML fetch (Shopify `/products/<handle>.js` + page HTML) | ✅ Works | No retry/backoff for Cloudflare challenges; `fetch-once` memoizes failure — good for repair loop, bad for transient blocks |
| JS-rendered content | ⚠️ Partial | Relies on **Chrome Companion** (user's browser) for DOM snapshot; no headless fallback (Playwright/Puppeteer) for CI/overnight runs |
| Asset mirror (images, CSS, fonts, videos) | ✅ Works | `mediaProvenance` tracks every file; sharp/WebP optimization exists; **no font subsetting / WOFF2 conversion** |
| Design token extraction (bg, button, accent, font, radius) | ✅ Works | Extracted from computed styles; but **no font-face download** — clone uses web fonts via CSS `@import` (may fail on Shopify CDN) |

**Critical gap:** **No headless renderer for overnight/CI runs.** The Companion requires a real Chrome tab — cannot run unattended on a server.

---

### 2.2 Sanitize & Scrub (`server/src/coverage.ts`, `preservation.ts`)

| Aspect | Status | Gap |
|--------|--------|-----|
| Script/style stripping | ✅ Works | Regex-based; handles inline `on*` handlers, `javascript:` URLs, deterrent CSS (`user-select: none`) |
| Source-domain link neutralization | ✅ Works | Adds `data-csp-source-link="neutralized"` marker |
| Video sanitization (URL + poster only) | ✅ Works | Strips all player attrs; playback mode recovered later via probe |
| Audio preservation rule | ✅ Works | UGC/playable videos keep audio; ambient loops muted via `muted` attr |

**Gap:** **No CSS font-face rewriting** — cloned sections referencing external fonts (Google Fonts, Shopify CDN) may render incorrectly if CSP blocks cross-origin fonts.

---

### 2.3 Component Detection & Claiming (`client/src/modules/registry.ts`, `server/src/coverage.ts`)

**Registry defines 7 component types with claim priority:**

| Priority | Type | Implementation Status |
|----------|------|----------------------|
| 10 | `bundle` | ✅ **Full plugin** — detect (scoring + JSON mining), extract, render, export, verify |
| 20 | `countdown` | ⚠️ **Stub only** — detect presence only; no typed model, no Tier 1 renderer |
| 30 | `size_chart` | ⚠️ **Buy-box element only** — detected in `actions.ts`, not a plugin |
| 40 | `headings` | ⚠️ **Cross-cutting** — extracts typography records; no plugin wrapper |
| 50 | `gallery` | ⚠️ **Library block** — media slider via schema; no plugin detect/extract |
| 60 | `product_details` | ⚠️ **Library block** — buy-box extraction in `actions.ts`; no plugin |
| 1000 | `generic_static_block` | ✅ **Tier 2 fallback** — sanitized HTML + scoped CSS |

**Root cause of "many pages don't clone":** Only **Bundle** is a true ComponentPlugin. PageFly/GemPages/custom theme sections → **no detector claims them** → fall to `generic_static_block` (Tier 2) which preserves raw HTML/CSS but **loses interactivity** (accordions, carousels, tabs, popups).

**Missing detectors for:**
- PageFly/GemPages/Shogun section signatures (custom elements, data attributes)
- Variant picker types (radio, dropdown, swatch, button group) — only `product_details` handles basics
- Popup/modal triggers (`aria-haspopup="dialog"`, size chart, video popup, age gate)
- Lazy-load patterns (`data-src`, `data-srcset`, IntersectionObserver, native `loading="lazy"`)
- App widgets (Judge.me, Loox, Okendo, Stamped, Ryviu — detected as shells but not cloned)
- Sticky add-to-cart bar variants
- Marquee/ticker strip variants (horizontal-ticker, announcement-bar, custom)

---

### 2.4 Tier B — Scoped DOM/CSS Preservation (`server/src/preservation.ts`)

**Strengths:**
- Preserves sanitized DOM + distilled scoped CSS under `#csp-sec-<id>`
- Parameterizes editable leaves into `{% schema %}` (≤25 settings)
- Handles carousel config (Splide), accordion `details` open state, video playback modes
- Rem-neutralization with `sourceRemPx`, `rootVars`, `remHits` provenance
- Bakes dual-viewport CSS via `server/src/baking.ts` (computed layout from Vault replay)

**Gaps:**
| Gap | Impact |
|-----|--------|
| **No font-face download & local embedding** | Preserved sections referencing external fonts break on Shopify |
| **No JS behavior preservation** | Accordions, carousels, tabs preserved as static HTML — no interaction |
| **Shadow DOM / Web Component handling** | PageFly/GemPages use custom elements; preservation captures markup but not shadow DOM styles |
| **CSS `@media` query handling** | Desktop/mobile toggle only changes container width; viewport `@media` non-reaction is accepted trade-off but causes layout drift |
| **No animation preservation beyond Binary Policy** | Scroll-reveal, hover-only motion stripped; only self-moving + click/drag transitions kept |

---

### 2.5 Render & Export (`client/src/shopify-export.ts`, `client/src/export.ts`)

| Aspect | Status | Gap |
|--------|--------|-----|
| OS 2.0 `.zip` (templates, sections, assets) | ✅ Works | Valid JSON + asset links pre-download |
| Global Replacer (brand, logo, email, URLs) | ✅ Works | 1-click across all files |
| Section/block schema validity | ✅ Works | Zod-validated `formDraftSchema` |
| Asset URL rewriting (`asset_url`) | ✅ Works | Local blobs → Shopify CDN paths |

**Gap:** **No validation of exported theme on real Shopify** — no `shopify theme check` or dev store deploy in pipeline.

---

### 2.6 Verification (`client/src/verification.ts`, `client/src/verification-probe.ts`)

**Strengths:**
- Probe runs in **user's real Chrome** via bridge (not sandbox)
- Measures: images, videos, countdown, gallery, accordion, console, prices, interaction sweep
- Role-Box geometry diff (6 roles, identical algo on source + clone)
- Universal Interaction Sweep (DOM discovery, max 48 controls)
- P0 blockers (STALE_DRAFT, RAW_TEMPLATE_LEAK, BROKEN_MEDIA, DEAD_INTERACTIVE, etc.)
- Mobile phase (380×768) in same job

**Gaps:**
| Gap | Impact |
|-----|--------|
| **Requires Companion + bridge** | Cannot run headless/overnight |
| **No visual diff (pixel comparison)** | Role-Box geometry is structural; no screenshot diff vs source |
| **No font rendering verification** | Font fallback/swap not detected |
| **No animation fidelity check** | Only presence of animation recorded; not timing/easing match |

---

## 3. Top 5 Core Weaknesses

| # | Weakness | Evidence | Fix Scope |
|---|----------|----------|-----------|
| **1** | **Component Library incomplete** — only Bundle is a full plugin; 6 other types are stubs or scattered in `actions.ts` | `registry.ts` shows 7 types, only 1 with full `ComponentPlugin` | Implement plugins for: `countdown`, `size_chart`, `gallery`, `product_details`, `headings`, `generic_static_block` |
| **2** | **No headless fetch/render for CI/overnight** — Companion requires real Chrome | `verification.ts` bridge transport; no Playwright/Puppeteer fallback | Add Playwright-based headless capture path (reuse existing probe logic) |
| **3** | **PageFly/GemPages/Builder sections undetected** — no detectors for builder-specific custom elements | `coverage.ts` inventory only registers `shopify-section`, `shopify-app-block`, custom elements generically | Add builder signature detectors (PageFly: `pf-*`, `pagefly-*`; GemPages: `gem-*`, `gempages-*`; Shogun: `shogun-*`) |
| **4** | **JS behavior not preserved** — accordions, carousels, tabs, popups become static | `preservation.ts` captures `details` open state + carousel config but no runtime JS | Extract & inline minimal vanilla JS for preserved interactions (Splide init, accordion toggle, modal open/close) |
| **5** | **Font/CSS external dependency leakage** — no font download, no CSP-safe font embedding | `preservation.ts` emits `rootVars` but no `@font-face` with local sources | Download fonts, subset, embed as base64 WOFF2 in scoped CSS; rewrite `font-family` to local name |

---

## 4. Recommended Upgrade Roadmap

### Phase 1 — Component Library Completion (2–3 weeks)
| Task | Owner | Effort |
|------|-------|--------|
| Wrap `countdown` as full plugin (typed model + Tier 1 renderer + verify) | Codex/AGY | M |
| Wrap `size_chart` as plugin (buy-box element contract) | Codex/AGY | S |
| Wrap `gallery` as plugin (media slider schema-driven) | Codex/AGY | M |
| Wrap `product_details` as plugin (buy-box info column) | Codex/AGY | M |
| Wrap `headings` as cross-cutting plugin | Codex/AGY | S |
| Add builder detectors (PageFly, GemPages, Shogun) | Codex/AGY | M |

### Phase 2 — Headless Capture & Verification (1–2 weeks)
| Task | Owner | Effort |
|------|-------|--------|
| Playwright capture script (reuse `verification-probe.ts` logic) | Codex | M |
| Headless verification runner (probe in Playwright context) | Codex | M |
| Screenshot diff (pixelmatch) for visual regression | Codex | S |
| Font rendering check (canvas text measurement) | Codex | S |

### Phase 3 — Behavior Preservation & Fonts (2 weeks)
| Task | Owner | Effort |
|------|-------|--------|
| Minimal JS extraction for preserved sections (accordion, carousel, modal) | Codex/AGY | M |
| Font download + subset + WOFF2 embed in scoped CSS | Codex | M |
| CSP-safe font-family rewrite | Codex | S |

### Phase 4 — CI/CD Integration (1 week)
| Task | Owner | Effort |
|------|-------|--------|
| GitHub Actions / local cron runner | Codex | S |
| Fixture store rotation (5–8 stores) | User + Codex | S |
| Telegram report bot (screenshots + summary) | Codex | S |

---

## 5. Test Fixtures — Current State

**Existing fixtures (`tests/fixtures/`):**
| File | Type | Theme/Builder | Size |
|------|------|---------------|------|
| `bloom-energy-sticks.html` + `.json` | Live capture | Custom (Dawn-based?) | 1.7 MB |
| `cloudsole-insoles.html` + draft | Live capture | Custom | 1.6 MB |
| `feetyfirst-cloud-insoles.html` + `.js.json` | Live capture | Custom | 1.6 MB |
| `mudwtr-home.html` | Live capture | Custom | 542 KB |
| `stepprs-massage.html` + `.json` | Live capture | Custom | 1.2 MB |
| `stepprs-base.css` | Stylesheet | — | 353 KB |

**Missing for overnight test matrix:**
- PageFly-built product page
- GemPages-built product page
- Shogun-built product page
- Theme with complex variant picker (swatch + dropdown + radio)
- Theme with popup size chart + video modal
- Theme with sticky ATC bar + countdown app
- Theme with lazy-loaded images (native + JS)

---

## 6. Overnight Test Plan (Single Run)

**Script:** `scripts/overnight-test.mjs` (to be created)
**Fixtures:** 5–8 stores (3 existing + 2–5 new captures via Companion)
**Steps:**
1. For each fixture: run `analyzeUrl` → build draft → export → Local Preview bridge
2. Run verification probe (requires bridge + Companion — **will need manual Companion capture for new stores**)
3. Collect: `analysisDiff`, `verificationReport`, probe telemetry, console errors, failed requests
4. Screenshot: Desktop (1280px) + Mobile (375px) via Playwright (if bridge serves)
5. Aggregate into `docs/OVERNIGHT_TEST_RESULTS.md`

**Limitation:** Without headless capture, new store fixtures require **manual Companion capture** first. Overnight run can only test **existing fixtures** unless user pre-captures new stores.

---

## 7. Cron Job Design (Proposal — NOT ENABLED)

```yaml
# .github/workflows/nightly-clone-test.yml (or local cron)
name: Nightly Clone Test
on:
  schedule:
    - cron: '0 2 * * *'   # 02:00 daily
    - cron: '0 14 * * *'  # 14:00 daily
  workflow_dispatch:

jobs:
  test:
    runs-on: windows-latest  # or self-hosted for Companion
    timeout-minutes: 120
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v1
      - run: bun install
      - name: Capture new fixtures (if any)
        run: bun scripts/capture-fixtures.mjs  # requires Companion
      - name: Run overnight test suite
        run: bun scripts/overnight-test.mjs
      - name: Upload reports + screenshots
        uses: actions/upload-artifact@v4
        with:
          name: overnight-results
          path: docs/OVERNIGHT_TEST_RESULTS.md
      - name: Send Telegram report
        run: bun scripts/telegram-report.mjs
        env:
          TELEGRAM_BOT_TOKEN: ${{ secrets.TELEGRAM_BOT_TOKEN }}
          TELEGRAM_CHAT_ID: ${{ secrets.TELEGRAM_CHAT_ID }}
```

**Required tools to add:**
| Tool | Purpose | Status |
|------|---------|--------|
| `playwright` | Headless capture + screenshot diff | ✅ Already in `devDependencies` |
| `pixelmatch` | Visual regression (pixel diff) | ❌ Need `npm i -D pixelmatch` |
| `fontkit` / `woff2` | Font subsetting + WOFF2 | ❌ Need `npm i -D fontkit woff2` |
| `sharp` | Image optimization (already in deps) | ✅ |
| Telegram bot | Report delivery | ❌ Need bot token + script |

---

## 8. Immediate Next Steps (For Morning Review)

1. **Review this audit** — confirm priorities match your pain points
2. **Pre-capture 2–3 new fixtures** via Companion (PageFly, GemPages, sticky ATC) — enables real overnight test
3. **Decide on Phase 1 start** — which component plugin first? (Recommend: `countdown` → `gallery` → builder detectors)
4. **Approve cron config** — enable after Phase 1–2 land

---

## 9. Files Modified This Session

- `docs/AUDIT_CLONEWEB.md` (this file)
- Git branch: `auto/overnight-improve` (commit `dd5de7e`)

No source code changes made — audit only per safety rules.