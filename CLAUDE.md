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

- **Skip irrelevant skills:** Do NOT invoke full-site scaffolding/deployment skills (`replica-recon`, `architect`, `deploy`, `launch`) for routine editor or parser tasks.
- **Sub-agent Handoff Rule:** Whenever delegating work to a build/test sub-agent, explicitly pass the relevant skill names from this table into the sub-agent's instructions.
- **Bundle Maintenance Rule:** Whenever a bundle bug or new competitor pattern is fixed, update `## Known Edge Cases & Fixes` in `.agents/skills/bundle-cloning/SKILL.md`.
- **Auto-Discovery for New Skills:** Before starting any major task, also scan all currently installed GitHub skills and automatically load any newly added skill relevant to the task—even if it is not yet listed in the table above.

## 6. Git Checkpoint & Rollback

- When the user types `checkpoint:save <optional-name>`, immediately run `npm run checkpoint:save -- <name>` (default to `manual` if no name is given).
- When the user types `checkpoint:list`, immediately run `npm run checkpoint:list`.
- When the user types `checkpoint:restore <tag>`, immediately run `npm run checkpoint:restore -- <tag>`.

- **Workflow rule:** Before starting any multi-file refactor or major feature change, run `npm run checkpoint:save -- <short-name>` so the user can always roll back to the last verified state.

Mechanics (`scripts/checkpoint.mjs`, zero dependencies): `save` stages everything, commits as `checkpoint: <name>` when there are changes, and always lands an annotated tag `checkpoint-YYYYMMDD-HHMM-<slug>` on HEAD (a same-minute repeat gets a numeric suffix). `restore` is safe by default — it creates/switches to a `restore/<tag>` branch from the tag and never destroys current work; only an explicit `--hard` resets the current branch to the tag. The live database (`app.db`) and stored media (`blobs/`) are runtime state and are gitignored — checkpoints version the code and the data definitions (schema + migrations), not the data itself.
