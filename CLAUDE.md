# Project Rules & Architecture (`AGENTS.md` / `CLAUDE.md`)

You are working on a **Shopify OS 2.0 Web-Cloning & Visual Page Builder** application. Follow all architectural, UI, and pipeline rules strictly across every session.

---

## 1. Core Architecture (Single Source of Truth)
- **Shared State:** All modules—Page Scraper, Visual Theme Editor, Monaco Edit Code, Global Replacer, and `.zip` Exporter—must read from and write to a single unified project file structure:
  - `templates/product.<handle>.json` (section order, block hierarchy, and settings)
  - `sections/*.liquid` (clean Liquid templates with valid `{% schema %}...{% endschema %}`)
  - `assets/*` (local images, videos, scoped CSS/JS)
- **Two-Way Sync:** Edits in the Visual Editor must immediately update the underlying `.json`/`.liquid` files; saving in Edit Code mode must immediately re-render the Visual Editor preview.

---

## 2. 5-Step Page Analysis & Self-Correction Pipeline

### Step 1: Fetching, Extraction & Asset Localization
- Handle JS-rendered content (reviews, variants, bundles) and lazy-loaded media (`data-src`, `data-srcset`) before parsing HTML.
- Download all images and videos to app/local storage immediately. Never hotlink external source URLs.
- Extract Design Tokens (background color, primary button color, accent color, font family, button border-radius) and pre-apply them to the theme.

### Step 2: Sanitization & Brand Scrubbing
- **Media:** Keep only the video URL and `poster`. Strip original attributes (`autoplay`, `muted`, `loop`, `controls`, inline `style`).
- **Text:** Keep clean text and basic inline highlights (e.g., orange text emphasis); strip residual source HTML/CSS clutter.
- **Brand Scrubbing:** Remove links pointing to the source domain inside descriptions/FAQs. Flag/highlight detected source brand names and support emails for replacement.

### Step 3: Schema-Based Module Assembly
- **Strict Buy Box Boundary:** The Buy Box may only contain fixed fields (title, price, color/size variants, bundle/combo selector, buy button). Never merge long description bullets or feature blocks into the Buy Box—push them to separate Page Body modules.
- Map all extracted content strictly against the editor's supported module whitelist/schema.

### Step 4: Source-Page Verification Gate
- Exclude source page noise (popups, chat widgets, cookie banners, header/footer) before inventorying modules.
- Compare rendered clone vs. source page across: module inventory/order, Buy Box completeness, real media presence, and main headings.
- Classify discrepancies into:
  - `critical`: Missing/broken Buy Box, missing primary media, dead media links, missing core modules.
  - `warning`: Minor ordering shifts or missing secondary sections.

### Step 5: Targeted Retry Loop (Max 3 Rounds)
- Trigger retry rounds only when `critical` errors exist, capped at **3 iterations**.
- Feed the exact discrepancy list from the previous round into the next pass to patch specific gaps (never run a blind identical retry).
- Stop once `critical` errors reach zero or after 3 rounds. Unlock the editor with the highest-scoring build and surface any remaining `warning` items to the user.

---

## 3. UI & Editor Specifications

### A. Visual Theme Editor Mode (Shopify OS 2.0 + Polaris)
- **4-Zone Fixed Viewport (`h-screen overflow-hidden`):** Never allow global page scrolling; each pane scrolls independently (`overflow-y-auto`).
  1. **Top Bar (~48px):** Exit/sidebar mode icons (left), template selector (center), Desktop/Mobile container toggle (Mobile = 375px container), Undo/Redo, Save, and Export `.zip` (right).
  2. **Left Sidebar (~270px):** Nested collapsible tree (`Region Group -> Section -> Block -> Sub-block`), active row in `#2563eb` with white text, type icon, truncated label, eye visibility toggle, and `+ Add section` / `+ Add block` triggers.
  3. **Center Canvas (`flex-1`):** Same-document preview — the cloned page renders inside a container in the app's own document through the same renderer as the form live preview (NO iframe; see "Canvas Preview & Asset Path Rules"). Active section/block wrapped in `2px solid #2563eb` outline with a top-left blue label tag.
  4. **Right Inspector (~290px):** Compact typography (`12px-13px`). Dynamically binds to `selectedNodeId` using Polaris controls (Segmented Control, Dropdown, Toggle Switch, Range Slider + `px` input, Color Picker, bottom Accordions).
- **`+ Add Block` Popover:** Anchored floating popover with search/tabs (`Blocks | Apps`) and categorized list on the left, plus a live hover-preview card on the right.

### B. Edit Code Mode (VS Code Web / Monaco Editor)
- Use `@monaco-editor/react` (Light Theme `vs`) inside `h-screen overflow-hidden`:
  1. **Activity Bar (~48px):** Explorer, Search, switch to Visual Editor, and bottom Settings icon.
  2. **Explorer Sidebar (~348px, `#f8f8f8`):** `EXPLORER` header, project title + 4 quick actions, nested Shopify folders (`assets`, `blocks`, `config`, `layout`, `locales`, `sections`, `snippets`, `templates`) with green droplet icons for `.liquid` files, and bottom accordions (`OUTLINE`, `TIMELINE`, `REFERENCES`, `DEPENDENCIES`).
  3. **Main Editor (`flex-1`):** Tab bar with close buttons and `Save` action, breadcrumbs bar (`sections > file.liquid`), and Monaco Editor (`lineNumbers: 'on'`, `folding: true`).
  4. **Bottom Status Bar (~24px):** Project/domain name and error/warning counts (left); `Ln X, Col Y`, `Spaces: 2`, `UTF-8`, `LF`, language mode (right).

---

## 4. Shopify OS 2.0 Export & Workflow Discipline
- **`.zip` Export:** Package valid `templates/*.json`, `sections/*.liquid` (with valid `{% schema %}`), and `assets/*` (referenced via `asset_url`). Validate JSON syntax and asset links before downloading.
- **Global Replacer:** Support 1-click replacement of Brand Name, Logo, Support Email, and Checkout/Cart URLs across all project files.
- **Regression Testing:** Maintain 3 real-world fixtures in `tests/fixtures/` (simple product, complex bundles, long landing page) and verify parser/exporter changes against them.
- **Plan First, Code Second:** For complex changes or bug fixes, outline root cause, target files, and proposed edits first, and wait for user approval before modifying code.

## Canvas Preview & Asset Path Rules (BẮT BUỘC)
1. **Canvas editor render CÙNG document với app — CẤM iframe:** Canvas của trình sửa trực quan render trang clone ngay trong document của app, dùng CHUNG renderer với "Xem trước trực tiếp" ở form (component `<Preview>`), nhúng vào một container — KHÔNG dùng `<iframe>`, KHÔNG `srcDoc`, KHÔNG cầu postMessage. Lý do (đã kiểm chứng trên máy user, 2026-11-26): BỐN cơ chế media-trong-iframe đều gãy ở production shell — (a) `<base>` + URL tuyệt đối, (b) object URL do document cha cấp, (c) Data URL (ảnh hiện nhưng tài liệu ~34MB làm đơ toàn bộ tương tác), (d) blob URL mint trong iframe qua Asset Registry (CSP của shell chặn `blob:`) — trong khi bề mặt render cùng document là bề mặt DUY NHẤT luôn hiện ảnh đúng trong mọi ảnh chụp của user. Không thử lại bất kỳ cơ chế iframe-canvas nào trừ khi hosting shell thay đổi.
2. **Media giữ nguyên đường dẫn tương đối:** Trong canvas, media giữ nguyên đường dẫn đã lưu (`./blobs/...`) và resolve tự nhiên trong document của app, giống hệt preview ở form. Không absolutize, không nhúng Data URL, không mint blob URL cho canvas. (Đường xuất `.zip` OS 2.0 và tài liệu HTML standalone dùng `buildEditorPreviewHtml` KHÔNG đổi — quy tắc này chỉ áp cho bề mặt canvas editor.)
3. **Desktop/Mobile = đổi chiều rộng CONTAINER:** Toggle Desktop/Mobile chỉ đổi chiều rộng container của canvas (Mobile = 375px) và layout full/compact của renderer; đánh đổi đã được user chấp nhận: CSS `@media` theo viewport không còn phản ứng theo chiều rộng container.
4. **Tương tác bằng event delegation trong document:** Click = chọn module/block (theo `data-editor-unit` / `data-editor-block` gần nhất), double-click = chọn + focus inspector. Mọi control thật của trang (chấm gallery, swatch màu, ô size, carousel kéo/vuốt, video) là element sống trong cùng document và phải hoạt động thật; handler chọn KHÔNG được `preventDefault`/`stopPropagation` trừ link điều hướng (chặn rời app).
5. **Cổng kiểm thử đầu ra (Verification Gate):** Trong vòng lặp tự kiểm thử canvas, AI bắt buộc phải kiểm tra thuộc tính `img.complete && img.naturalWidth > 0` cho toàn bộ thẻ `<img>` nằm trong container canvas của document (chip "Ảnh canvas: X/Y" trên top bar đếm đúng số này), và phải click THẬT trong canvas (chọn module, bấm chấm chuyển slide, chọn size/màu) ở cả Desktop và container 375px. Nếu có bất kỳ ảnh nào có `naturalWidth === 0` hoặc click không có tác dụng, coi như FAIL và phải tự sửa ngay.

- **Verify Loop (HARD RULE, 2026-11-27):** NEVER report a task as done until `npm run verify` passes 100% — it runs the typecheck + full unit suite + the Playwright UI checks (scripts/verify-ui.mjs: editor opens on the saved Stepprs project, inspector groups present, no label/control overlap, Alignment click centres the canvas title live, no raw `t:` keys). If it fails, read the log, fix the code, and re-run — max 5 loops.

## 5. Mandatory Skill Routing (Auto-Invoke)
Before starting any task or delegating to build sub-agents, check this table and actively load the matching installed skills:

| Task / Trigger | Mandatory Skill(s) to Load | Purpose |
| :--- | :--- | :--- |
| Editing React UI, Left/Right Inspector, or Center Canvas | `react-best-practices` | Prevent unnecessary full-canvas re-renders/freezes when adjusting sliders or alignment controls. |
| Finishing any UI/CSS changes on the Editor panels | `web-design-guidelines` | Run a quick UI/layout audit across both sidebars and preview. |
| Running `npm run verify` or Playwright E2E checks | `webapp-testing` | Follow proper browser launch -> screenshot -> DOM read -> interaction flow. |
| Verifying cloned page fidelity vs. source page (Step 4 & 5) | `replica-test`, `replica-diff` | Run flow-based tests and visual layout diffs against the source page as proof. |
| Cloning, editing, or debugging Bundle / Quantity Break widgets | `bundle-cloning` (`.agents/skills/bundle-cloning/SKILL.md`) | The Universal Bundle Cloning spec: scraper rules, two-tier rendering, inspector schema, scoped custom-liquid export. |
| Cloning, editing, or debugging Countdown timers | `countdown-cloning` (`.agents/skills/countdown-cloning/SKILL.md`) | The Universal Countdown Cloning spec: class-name-independent scored detection, end-behavior recovery order, Tier 1 scoped custom-liquid ticking renderer, Tier 3 diagnostic stub, sentinel gate. |
| Analysis coverage, JS-hydration classification, or anti-fabrication gate work | §7 of this file + `replica-test`, `replica-diff` | The Component Library / Page Coverage standard: region inventory + anchors, Stage 0.5 HydrationDetector, coverage reconciler, Source-Text Grounding Gate, fixture-leak denylist. |

- **Skip irrelevant skills:** Do NOT invoke full-site scaffolding/deployment skills (`replica-recon`, `architect`, `deploy`, `launch`) for routine editor or parser tasks.
- **Sub-agent Handoff Rule:** Whenever delegating work to a build/test sub-agent, explicitly pass the relevant skill names from this table into the sub-agent's instructions.
- **Bundle Maintenance Rule:** Whenever a bundle bug or new competitor pattern is fixed, update `## Known Edge Cases & Fixes` in `.agents/skills/bundle-cloning/SKILL.md`.
- **Countdown Maintenance Rule:** Whenever a countdown bug or new competitor pattern is fixed, update `## Known Edge Cases & Fixes` in `.agents/skills/countdown-cloning/SKILL.md`.
- **Auto-Discovery for New Skills:** Before starting any major task, also scan all currently installed GitHub skills and automatically load any newly added skill relevant to the task—even if it is not yet listed in the table above.

## 6. Git Checkpoint & Rollback

- When the user types `checkpoint:save <optional-name>`, immediately run `npm run checkpoint:save -- <name>` (default to `manual` if no name is given).
- When the user types `checkpoint:list`, immediately run `npm run checkpoint:list`.
- When the user types `checkpoint:restore <tag>`, immediately run `npm run checkpoint:restore -- <tag>`.

- **Workflow rule:** Before starting any multi-file refactor or major feature change, run `npm run checkpoint:save -- <short-name>` so the user can always roll back to the last verified state.

Mechanics (`scripts/checkpoint.mjs`, zero dependencies): `save` stages everything, commits as `checkpoint: <name>` when there are changes, and always lands an annotated tag `checkpoint-YYYYMMDD-HHMM-<slug>` on HEAD (a same-minute repeat gets a numeric suffix). `restore` is safe by default — it creates/switches to a `restore/<tag>` branch from the tag and never destroys current work; only an explicit `--hard` resets the current branch to the tag. The live database (`app.db`) and stored media (`blobs/`) are runtime state and are gitignored — checkpoints version the code and the data definitions (schema + migrations), not the data itself.

## 7. Component Library, Page Coverage & Anti-Fabrication (Wave 0 + Countdown, adopted 2026-11-27, verify-green at 595 tests)

The analyzer is a **hybrid**: a universal core (fetch, token engine, sanitisation, coverage reconciliation, gate) plus an incremental **Component Library** — each component type is cloned ONCE as a reusable plugin (detector + typed model + renderer + exporter + parity checks + project skill + locked fixtures), never as a per-site patch. The contract lives in `client/src/modules/registry.ts` (`ComponentPlugin<TModel>`, deterministic claim priority: specific widgets claim before broad containers; `generic_static_block` claims last). Existing subsystems (bundle, countdown, size chart, headings, gallery) register as adapters; wrapping must never change their behaviour or baselines.

- **Page Coverage Reconciler (`server/src/coverage.ts`) — zero silent drops:** BEFORE plugins run, inventory the source page's regions. Mandatory Structural Anchors (the main buy-box container + direct `<main>` section children) are ALWAYS registered, even when empty or <20 chars. Significant regions (>=20 chars text, non-decorative media, interactive control, app-block/custom element) are claimed single-owner by plugins; header/footer/sticky chrome is intentionally ignored. Unclaimed static regions become Tier 2 `generic_block` captures (sanitized, scoped, `flag_unrecognized_component`); empty/JS-only mounts become Tier 3 diagnostic stubs. The gate hard-fails with CRITICAL `silent_drop_detected` (selector + text preview) unless unaccounted regions = 0. Every analysis records a Library Coverage Score on the draft (`coverageJson`) and surfaces it in the editor; unclaimed regions also emit `UnknownComponentCandidate` records (draft diagnostics + `diagnostics/unknown-candidates.jsonl`) — the library's growth loop: a fingerprint seen on 2–3 pages gets promoted to a native plugin using the REAL saved fixtures.
- **Stage 0.5 HydrationDetector (pre-plugin):** a buy-box anchor that is present but skeletal (<60 visible chars, missing >=2 of title/price/variant-picker/cart-form) while the product `.js`/JSON-LD is rich classifies the page `buy_box_hydration_required`: the anchor is claimed_by_hydration, the buy box keeps ONLY verified product-JSON skeleton facts, the page gate carries `flag_partial_hydration`, and the editor shows the capture banner (Chrome Companion / Paste Rendered HTML). Never assemble content into a hydration-claimed region.
- **Anti-Fabrication (3 layers, `server/src/grounding.ts`):** (1) Zero-Default Assembly — no hardcoded sample/demo copy anywhere in assembly or defaults; extraction failure yields empty fields or a stub, NEVER sample text (starter content exists only via an explicit editor action stamped `user_seeded`). (2) Source-Text Grounding Gate — every rendered non-stub text block is checked against a Source Lexicon built from ALL real inputs for that page (headings >=80% non-allowlist tokens in-lexicon + >=1 source n-gram match; body copy >=60%); violations are CRITICAL `fabricated_content_detected` with the offending text. (3) Cross-Fixture Leak Denylist — locked-fixture brand/product tokens (e.g. "stepprs") must never appear in another URL's output unless present in that page's own lexicon: CRITICAL `fixture_leak_detected`.
- **AnalysisInput envelope:** one pipeline accepts `input_source: server_http | browser_snapshot | pasted_html` carrying `{ html, url, product_json?, stylesheets?, computed_styles? }` (`analyzeUrl`, `analyzeSnapshot`, `analyzePastedHtml` actions; pasted/snapshot runs are deterministic-only and say so in their step statuses). The Chrome Companion Extension that produces browser snapshots is a separate, later build.
- **Countdown is a real cloned component** (`.agents/skills/countdown-cloning/SKILL.md`, `client/src/modules/countdown/`): class-name-independent scored detection (unit cluster +35 / urgency copy +25 / semantic attrs +20 / script binding +15; -70 disqualifiers; 70 accept / 45-69 ambiguous / <45 Pass B + footprint -> Tier 3); end behavior recovered in strict order (data-*/JSON -> bound inline-script scan -> honest flagged fallbacks: static-digit seed or 7200s default, both `flag_uncertain`; stale fixed dates guarded); Tier 1 exports ONE self-contained custom-liquid block (CSS 100% scoped `#countdown-{{ block.id }}`, real ticking JS, evergreen deadline persisted in localStorage under `csp_cd_{{ block.id }}`); low-confidence end behavior shows "End time estimated — verify" + Confirm in the inspector. The gate's independent Countdown Sentinel fires CRITICAL `countdown_missed_silently` when a source timer is unaccounted. `npm run verify` includes the Playwright Live Tick Proof (`verify:tick`: seconds actually decrease; evergreen reload does not reset).
- **Regression locks:** FeetyFirst (tests/fixtures/feetyfirst-*, tests/feetyfirst.test.ts) is the locked JS-app-construct case — on the raw capture its buy box IS server-rendered (hydration must classify FALSE), its countdown resolves to a Tier 1 model via the widget's data-* config (Pass B2, evergreen MM:SS) while the Vairo mount itself stays Tier 3 `app_mount_only`, its Vitals bundle is accounted, coverage unaccounted = 0, and the draft contains zero fabricated text. Locked baselines unchanged: Stepprs 96/[order_diff], Bloom 100, MUD\WTR 100.

### 7b. Simulation Drift — verification discipline (adopted 2026-11-27, extraction-fidelity round, verify-green at 616 tests)

The recurring failure class behind "harness green, production wrong": the harness verified a MODEL of the work while production rendered something else. Five binding rules (regression home: `tests/extraction-fidelity.test.ts`):

1. **Rendered-output gate placement:** grounding/fidelity checks run on the FINAL RENDERED OUTPUT (canvas/preview HTML, exported template), not only on the analyzer model. Any text a renderer can synthesize (module default headings, fallback labels) is gate-checked text: the analyzer records heading ABSENCE explicitly (`headingAbsent`), renderers never emit a default heading for an analyzed module, and the gate inventories the would-be invention for legacy drafts. Section headings are NEVER in the UI-chrome allowlist (only atomic control labels: Add to cart, Buy now, Quantity, Sold out, Close…).
2. **Strict currency parity:** the source currency is deterministic data read from the page (`Shopify.currency` / money_format — `extractSourceCurrency`), never an inference guess or a schema default; a rendered price carrying the wrong currency symbol for the source is a hard failure.
3. **Media-binding assertion:** if a source slide/avatar/gallery container carries a real image but the rendered frame is empty, that is CRITICAL (`usecase_image_missing`, `testimonial_avatar_missing`, `gallery_image_missing` family) — a data record naming an image is not proof of a bound frame. Conversely, source data is never DELETED on a probe verdict: the product gallery is never shrunk by liveness checks; fetch failures surface as flags (`mirrorFailed`, mediaGaps, partial), not deletions.
4. **Zero silent icon substitution:** icons derive from the source's own glyph/markup; an unmapped glyph is preserved as the original Unicode character (`glyph:<char>` sentinel) or explicitly flagged — never silently replaced by a different icon.
5. **Full-surface assertions:** a fix that touches rendered output is asserted on EVERY surface the user sees — wizard Step 2, editor canvas, HTML preview, offline HTML, .zip export — not on the canvas alone. A draft applied from a DIFFERENT page never inherits the current form's state (cross-page isolation in `applyDraft`); preservation semantics apply only to re-analysis of the same page.
6. **Ambient playback — prove it where the user looks, and make players self-heal:** a standalone/offline autoplay proof does NOT establish that the intro plays in the app. Playback must be proven on the user's actual surfaces (form live preview + editor canvas) with a production-shaped draft (extensionless `./blobs` tokens, real stored bytes, recorded content types), and every ambient player must self-heal — ready-state retries with backoff plus one source reload on error before arming the interaction unlock. A single mount-time `play()` silently dies when the first multi-MB blob load aborts in the production shell, leaving the poster up forever (standalone proof green while production sat on the poster, 2026-11-27; recurred on draft 65, 2026-11-28; regression home: `scripts/verify-ambient-surface.mjs`, wired as `verify:ambient`).
7. **Legacy-draft tolerance:** mirror/gate code must tolerate saved drafts that predate newer fields (genericBlocks, bundleFallbackHtml, feature images) — iterate with `?? []` / `?? ""`. Saved drafts are cast, not schema-parsed, in several paths; a missing field degrades, it never throws (bit twice in Job 5).
8. **Heading-consumption discipline:** a module that renders no heading on any surface must never consume one in heading mapping, and positional heading bounds are valid only when the placed headings are monotonic in document order — on a canonical-vs-document order inversion, fall back to document-order consumption (Job 5, item H).
9. **Gate-map freshness:** when a module gains a new media field, update the gate's `draftMedia` map in the same commit — a stale map reports that module's media as missing forever even when the draft carries it (Job 5 supplement: `features.image` extracted and mirrored correctly while the gate kept warning `missing_main_media`).
10. **Checkpoint ≠ Live (Publish & Confirm Gate):** four states are separate and NONE implies another — (a) code in the repo, (b) the build the live system actually serves, (c) the tab the user is running, (d) when an extension is involved, the extension build loaded in the user's Chrome. A Fixer / UI Polish PASS reaches only state (a): its status is **CODE_READY_UNPUBLISHED**, and the main chat is FORBIDDEN from inviting the user to test until the full sequence completes, in this fixed order: build → `npm run verify` 100% → `checkpoint:save` → **PUBLISH** to the live build → **LIVE_CONFIRMED** → only then report to the user. LIVE_CONFIRMED is a mechanical cross-check, not an assumption: before publishing, refresh the Build Stamp (`npm run stamp:bump` — `client/src/build-info.ts`, format `<build-number> · <git-short-sha>` of the HEAD being published); after publishing, the BUILD_ID shown in the Editor (next to the save-state chip, also `console.info` at startup) must equal the stamp of the published HEAD. **Step 0 of any re-diagnosis** when the user reports "still broken": cross-check BUILD_ID across repo HEAD ↔ live build ↔ the user's tab (and the loaded extension build, when the round touched the Companion) — on ANY mismatch, stop diagnosing, publish + reload first; a defect report against an unpublished or stale build is not evidence about the new code. When a round touches Companion files, the instructions handed to the user must list all three steps: reload the extension in `chrome://extensions`, reload the app tab, and confirm the new BUILD_ID. (Root cause: repeated rounds reported "done" on checkpoint + green verify while the live build still served an old version — the user tested a stale build for a whole morning, 2026-11-28.)
11. **Serialized-code environment discipline:** code serialized OUT of the app bundle (the verification probe, scripts embedded into preview/verify packages) executes in a document that does NOT have the app shell's globals — the Muse Spaces compiler rewrites every `setAttribute` call in the bundle to `__tunnel.setAttr`, a global that exists only in the app document, so the same call throws `ReferenceError` in a bridge-served page (the probe's video/countdown steps died at t0, 2026-11-28; the same throw, swallowed by the old lumped probe chain, had manufactured the previous round's four false "not present" verdicts). Mandatory: serialized code uses plain page APIs only, never `setAttribute` — hold element references in closures instead of marking the DOM, style via `style.cssText` — and an out-of-app execution gate must run it under a simulated compiler rewrite (`scripts/verify-probe-surface.mjs`, wired as `verify:probe` in the verify chain); unit tests over the TypeScript source can never see this defect class.

## 8. Side-Chat Fixer — Bounded Repair Loop (adopted 2026-11-27, user-approved after Gemini consultation)

One designated side chat is the project's **Side-Chat Fixer**: it takes bug-fix work handed off from the main chat (the Feature Builder) and runs a bounded repair loop on this shared codebase. There is exactly ONE fixer chat — do not run three permanent support chats. An additional **read-only Auditor** chat may be pulled in only at release/milestone checkpoints: it never edits files, never runs git commit / `checkpoint:save`, and only returns a pass/fail defect list.

Terminology (binding): the **Agentic loop** (plan → edit → run checks → read errors → iterate) is the mechanism, not the process contract. The **Verification loop** is the exit standard — `npm run verify` green at 100%, locked regressions included. The contract is the **Bounded Repair Loop** below. An unbounded "Ralph loop" (retry forever until green) is PROHIBITED: it invites gaming the gate (loosening assertions, unrelated hacks) instead of fixing the root cause.

### The 5 Hard Rules

1. **Single-Writer Lock:** only ONE chat (main or fixer) writes code, runs git operations, or runs `npm run verify` at a time, on this one shared working tree. While the fixer holds the lock, the main chat is frozen; zone/file splitting does NOT make parallel writing safe (shared `.git/index`, dev server and verify runs collide). True parallelism requires separate git worktrees, never one tree.
2. **Bookend Checkpoints:** the main chat runs `checkpoint:save` immediately before a handoff; the fixer runs `checkpoint:save` as soon as `npm run verify` passes 100%. Every report names its checkpoint tags exactly.
3. **Bounded Repair Loop — hard ceiling of 3 rounds:** if a scoped bug is not fixed in 3 rounds, STOP and escalate. Also stop and escalate immediately when: the identical error repeats across 2 consecutive rounds (wrong root-cause diagnosis); the fix would need a Do-Not-Touch file or a shared schema/architecture change; or verify shows a regression in another module.
4. **100% Green Gate:** never report PASS unless `npm run verify` passes in full, including locked regression baselines. A partial green is an ESCALATED report, not a PASS.
5. **Selective AGENTS.md Recording:** write a new rule into this file only when an error repeats (2nd occurrence or later) or is a serious architectural trap; format it as Symptom → Root Cause → Mandatory Rule. One-off errors and typos get no rule — rule bloat dilutes agent attention.

### Handoff format (mandatory)

- Main → Fixer: `[HANDOFF TO SIDE-CHAT FIXER]` — Baseline checkpoint: `<tag>` — Error: `<2–3 lines>` — Repro: `<exact failing command/test>` — Allowed scope: `<files/dirs>` — Do-Not-Touch: `<files>` — Pass criteria: `npm run verify` 100% green.
- Fixer → Main: `[FIX REPORT TO MAIN CHAT]` — Status: `PASS (Round X/3)` | `ESCALATED (<reason>)` — New checkpoint: `<tag>` — Root cause & fix: `<2–4 lines>` — Changed files: `<exact git diff --stat>` — Verify output: `<pass/fail counts>` — AGENTS.md rule proposal: `None` | `<1–2 line rule>`.
- After receiving a fix report, the main chat MUST re-read `git diff --stat` and the changed files before continuing — it must never act on stale context about what the fixer changed.

## 9. Side-Chat UI Polish (Small UI Updates)
- **Role:** Fast, low-risk visual/copy tweaks to the app's client UI shell only (font sizes/weights, spacing, panel widths, colors, icon sizes, static labels).
- **Hard Scope:** Max 2 client UI files (3 only if a shared CSS token file is paired); ZERO changes to backend, analyzer, exporter, schemas, state/logic, `package.json`, or `AGENTS.md`.
- **Single-Writer Lock:** Never edit, run `git`, or run `verify` while Main Chat or Side-Chat Fixer is active—even on disjoint files.
- **Escalation Triggers:** Immediately stop and escalate to **Fixer** if a bug/logic error is uncovered, or to **Main** if the request adds a new control, changes layout architecture, or exceeds 2 files.
- **Batching & Checkpoints:** Batch tweaks made in one sitting into a single `checkpoint:save -- ui-<slug>` at the end (ensure a clean baseline before starting).
- **Tiered Verify:** Run `typecheck` + `build` (+ targeted spec) per tweak; run full `npm run verify` (100% green) once before handoff, or immediately if touching preview canvas, global tokens, or logic.
- **Handoff Format (to Main Chat):**
  `[UI UPDATE TO MAIN CHAT]`
  `- Checkpoint: <tag-name> | Live rebuild needed: Yes/No`
  `- Changes: <1-2 lines> | Files (git diff --stat): <list>`
  `- Verify: <command & pass count> | Escalations: None / <item>`
- **Founding batch exception (2026-11-28):** the batch that introduced this section (Content id fix + Title/Text split + UGC video controls) was user-approved as one batch exceeding the 2-file scope.
