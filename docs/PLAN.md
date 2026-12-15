# @CloneWeb — Kế hoạch Triển khai Toàn bộ (Master Plan)

> [!IMPORTANT]
> **TÀI LIỆU NÀY ĐÃ ĐƯỢC HỢP NHẤT & HIỆU CHỈNH TẠI [`docs/CODEX_MASTER_PLAN.md`](./CODEX_MASTER_PLAN.md) VÀ THEO DÕI TIẾN ĐỘ TẠI [`docs/CODEX_PROGRESS.md`](./CODEX_PROGRESS.md).**
> Mọi agent (**VS Code Codex, Hermes, AGY**) lấy [`docs/CODEX_MASTER_PLAN.md`](./CODEX_MASTER_PLAN.md) làm nguồn chuẩn duy nhất (đã bổ sung đầy đủ phạm vi Muse Stamp 80 / Ruling 02 và hủy bỏ việc bắt class-hash `pf-*`/`gem-*`/`shogun-*` ở mục 1.6 bên dưới để tuân thủ Luật 1 của `HANDOVER/README.md`).

**Phiên bản:** 1.0  
**Ngày lập:** 2026-12-15  
**Nhánh làm việc:** `auto/overnight-improve` (nền tảng Stamp 80 · `4082f36`)  
**Tài liệu căn cứ:** [`AGENTS.md`](../AGENTS.md), [`docs/AUDIT_CLONEWEB.md`](./AUDIT_CLONEWEB.md), [`HANDOVER/README.md`](../HANDOVER/README.md), [`docs/qa/scoreboard.md`](./qa/scoreboard.md), [`scripts/overnight-test.mjs`](../scripts/overnight-test.mjs)

---

## 1. Bối cảnh & Nguyên tắc Bất biến

### 1.1 Trạng thái hiện tại
- **Kiến trúc nền tảng đã ổn định:** Clone Studio Pro vận hành theo **Architecture D** (App Shell `127.0.0.1:5173` là Control Plane thuần túy; Live Visual Canvas nằm trên Local Preview Bridge `127.0.0.1:4173` kèm Companion overlay) và mô hình **Two-Tier Hybrid Cloner** (Tier A cho lõi thương mại điện tử + Tier B bảo toàn DOM/CSS phạm vi `#csp-sec-{{ section.id }}`).
- **Khoảng trống lớn nhất (theo Audit):** Tầng **Component Library** chưa hoàn chỉnh (chỉ mới có `bundle` là `ComponentPlugin` đầy đủ trong 7 loại của `client/src/modules/registry.ts`), chưa có **Headless Capture/Verification** cho chạy đêm/CI, chưa có detector cho các page builder phổ biến (PageFly/GemPages/Shogun), chưa bảo toàn JS tương tác cho Tier B và chưa đóng gói font nội bộ CSP-safe.
- **Hai điểm nghẽn thực thi ngay:**
  1. [`scripts/overnight-test.mjs`](../scripts/overnight-test.mjs) hiện mới là khung kiểm tra chuỗi HTML giả lập và chụp lặp lại cùng một URL `http://127.0.0.1:4173` — **chưa nạp từng fixture qua analyzer và chưa đẩy gói dựng vào bridge**.
  2. **App UI Control Plane (`client/src/`) chưa tối ưu:** [`client/src/editor.tsx`](../client/src/editor.tsx) dài ~9.964 dòng và [`client/src/App.tsx`](../client/src/App.tsx) dài ~3.341 dòng dạng nguyên khối, dễ gây re-render toàn cây khi chỉnh sửa Inspector và còn sót comment/mã cũ thời kỳ in-shell `<Preview>`.
- **Baseline chất lượng:** 4 benchmark pages trong [`docs/qa/scoreboard.md`](./qa/scoreboard.md) (Stepprs, CloudSole, FeetyFirst, Steppillow) đang ở trạng thái `BLOCKED` với 0 section khóa trong `ratchet-locks.json`.

### 1.2 Luật bất biến bắt buộc tuân thủ xuyên suốt kế hoạch
1. **Architecture D (cấm hồi quy):** Tuyệt đối không đưa lại in-shell `iframe`/`srcDoc`/`blob:`/Shadow-DOM media vào App Shell. Mọi preview trực quan chạy qua bridge `127.0.0.1:4173` với `Cache-Control: no-store`.
2. **Sample là Oracle, không phải Special Case:** Cấm viết nhánh riêng theo tên store, domain hay class-hash đặc thù của một trang. Mọi sửa đổi phải đi vào pipeline tổng quát (Extractor → IR → Renderer) kèm **counterfactual test** (≥2 giá trị đối chứng).
3. **Single-Path Ingress & No Destructive Caps:** Mọi đầu vào (`server_http | browser_snapshot | pasted_html`) đi qua một đường chuẩn hóa duy nhất (`AnalysisInput`); không giới hạn cắt cụt `maxLength`/`maxItems`; mọi bản lưu phải vượt qua `verify:roundtrip`.
4. **Monotonic Ratchet & 7 P0 Hard Blockers:** Không dùng điểm 0–100 làm tiêu chí phát hành. Đánh giá bằng `SHIP_STATUS` (`BLOCKED | IN_PROGRESS | CLONE_READY`), số section đã khóa (`docs/qa/ratchet-locks.json`) và 0/7 P0 blockers (`STALE_DRAFT`, `RAW_TEMPLATE_LEAK`, `CLONED_REPEATER_CARDS`, `BROKEN_MEDIA_OR_TOFU_GLYPHS`, `HORIZONTAL_OVERFLOW_BLOWOUT`, `DEAD_INTERACTIVE`, `SEMANTIC_VISUAL_INVERSION`).
5. **Conservation-of-Mass & Binary Animation Policy:** Không làm rơi section/chữ/media ngầm; chỉ clone chuyển động tự chạy (marquee, countdown, ambient video) và chuyển trạng thái do click/drag (accordion, carousel, modal, before/after, sticky ATC); luôn tước `opacity: 0` scroll-reveal ở Tier B.
6. **Verify Loop cứng:** Không báo xong nếu `npm run verify` chưa PASS 100%. Mọi script mở server/browser phải giải phóng tài nguyên và thoát rõ ràng ở mọi nhánh, dùng chung `scripts/verify-lock.mjs` khi chạm cổng `4173`.

---

## 2. Mô hình Phối hợp Codex 85% / AGY 15% (`AGENTS.md §13`)

| Vai trò | Tỷ trọng | Trách nhiệm chính | Quy tắc sử dụng & Giới hạn |
| :--- | :---: | :--- | :--- |
| **Codex** (Primary Executor) | **85%** | Nhận task, phân tích codebase, lập kế hoạch chi tiết, viết code trực tiếp, viết unit/Playwright tests, chạy `npm run verify`, tự sửa lỗi (repair loop) và tạo `checkpoint:save`. | Nắm trọn vòng phát triển. Tự sửa tối đa **2 vòng** trên cùng một lỗi trước khi cân nhắc escalate; tối đa **3 vòng sửa** mỗi handoff. |
| **AGY via CLI** (Specialist) | **15%** | 1) **Diff Review cuối đợt** tìm lỗi logic tinh vi, rò rỉ biên, hồi quy kiến trúc (ưu tiên model **Hydrogen**).<br>2) **Deep-dive bug khó** chỉ sau khi Codex đã thử sửa **2 lần** mà vẫn chưa pass (ưu tiên model **Neon**). | **Cấm dùng AGY sinh code hàng loạt.** Gọi **tối đa 1 lần ở bước cuối** của mỗi đợt công việc/PR. |
| **Fallback** | — | Nếu AGY hết quota hoặc CLI lỗi → Codex tự chuyển sang chế độ suy luận sâu (`high-reasoning`) để hoàn tất. | Không để task bị kẹt chờ AGY. |

**Ràng buộc an toàn bắt buộc:**
- **Single-Writer Lock:** Tại một thời điểm chỉ **duy nhất 1 agent** được ghi file, chạy `git` hoặc chạy `npm run verify` trên cùng cây thư mục.
- **Không hạ chuẩn test:** Cấm bỏ qua, nới ngưỡng hay tắt gate để đạt PASS.
- **Phê duyệt Telegram:** Bắt buộc xin duyệt qua Telegram trước khi thực hiện thay đổi kiến trúc phức tạp, đổi schema lớn, hoặc bật cron/publish Live.
- **Git Checkpoint:** Chạy `npm run checkpoint:save <name>` trước mọi đợt refactor nhiều file và ngay khi kết thúc đợt.

---

## 3. Ánh xạ 5 Điểm yếu Cốt lõi & 2 Điểm nghẽn Thực thi

| Hạng mục | Nguồn phát hiện | Thực trạng & Tác động | Giai đoạn xử lý |
| :--- | :--- | :--- | :---: |
| **N0.1 — `overnight-test.mjs` chưa nối bridge** | [`scripts/overnight-test.mjs`](../scripts/overnight-test.mjs) | `analyzeFixture()` chỉ check string mẫu; không đẩy từng fixture vào bridge `4173`; `pixelmatch` khai báo nhưng chưa gọi; nhầm `bun run start` (`5173`) với bridge (`4173`). | **Phase 0** |
| **N0.2 — App UI Control Plane chưa tối ưu** | [`client/src/App.tsx`](../client/src/App.tsx), [`client/src/editor.tsx`](../client/src/editor.tsx) | File đơn 3.3k & 9.9k dòng; state tập trung gây re-render diện rộng khi chỉnh Inspector; còn mã/comment cũ trước Architecture D. | **Phase 0** |
| **W1 — Component Library chưa đầy đủ** | [`docs/AUDIT_CLONEWEB.md`](./AUDIT_CLONEWEB.md) §3 #1 | Chỉ `bundle` là full `ComponentPlugin`; 6 loại (`countdown`, `size_chart`, `gallery`, `product_details`, `headings`, `generic_static_block`) còn là stub hoặc phân tán trong `actions.ts`. | **Phase 1** |
| **W3 — Thiếu Builder Detectors** | [`docs/AUDIT_CLONEWEB.md`](./AUDIT_CLONEWEB.md) §3 #3 | PageFly (`pf-*`), GemPages (`gem-*`), Shogun (`shogun-*`), sticky ATC, marquee & biến thể picker rơi vào `generic_static_block` và mất tương tác. | **Phase 1** |
| **W2 — Chưa có Headless Capture & Verify** | [`docs/AUDIT_CLONEWEB.md`](./AUDIT_CLONEWEB.md) §3 #2 | Phụ thuộc Chrome Companion thủ công; chưa chạy được kiểm định tự động qua đêm/CI; thiếu pixel diff & font check. | **Phase 2** |
| **W4 — Chưa bảo toàn JS Behavior (Tier B)** | [`docs/AUDIT_CLONEWEB.md`](./AUDIT_CLONEWEB.md) §3 #4 | Accordion, carousel, tab, popup/modal ở section Tier B bị tĩnh hóa sau sanitize, dễ vi phạm `deadInteractiveCount === 0`. | **Phase 3** |
| **W5 — Rò rỉ Font/CSS phụ thuộc ngoài** | [`docs/AUDIT_CLONEWEB.md`](./AUDIT_CLONEWEB.md) §3 #5 | Không tải/subset font local; dùng `@import` ngoài dễ gãy bởi CSP hoặc khi xuất lên Shopify CDN, gây lỗi hiển thị/tofu glyph. | **Phase 3** |

---

## 4. Lộ trình Triển khai Chi tiết (Phase 0 → Phase 4)

### Phase 0 — Nền tảng Kiểm thử Đêm & Tối ưu App UI Control Plane (Tuần 1)
**Mục tiêu:** Mở khóa vòng phản hồi tự động trên 5 fixtures thật qua bridge `4173` và làm sạch/tăng tốc App UI trước khi mở rộng hàng loạt plugin.

| # | Công việc | Phạm vi file mục tiêu | Owner (85/15) | Effort | Tiêu chí nghiệm thu |
| :-: | :--- | :--- | :--- | :-: | :--- |
| 0.1 | **Sửa `scripts/overnight-test.mjs` chạy pipeline thật & load fixture vào bridge** | `scripts/overnight-test.mjs`, tham chiếu contract `scripts/verify-canvasbridge.mjs`, `scripts/verify-lock.mjs`, `client/src/canvas-bridge.ts` | Codex (AGY review diff) | M | Mỗi fixture đi qua `AnalysisInput` deterministic → build Local Preview package → `POST /canvas` vào stub/live bridge `4173` (có `acquireVerifyLock`, đóng sạch mọi exit path) → Playwright ESM chụp Desktop (`1280×900`) & Mobile (`375×800`) → chạy `pixelmatch` + kiểm tra ảnh vỡ/raw leak/console → xuất `docs/overnight-results/OVERNIGHT_TEST_RESULTS.md`. |
| 0.2 | **Tối ưu cấu trúc & hiệu năng App UI (`client/src/`)** | `client/src/editor.tsx`, `client/src/App.tsx`, các panel tách mới trong `client/src/editor/` (Tree, TopBar, DraftOverview, RightInspector) | Codex (AGY review diff) | M–L | Áp dụng `react-best-practices` + `web-design-guidelines`: tách component độc lập, memoize prop/callback cô lập re-render khi gõ trong Inspector; giữ nguyên shared state & 4-zone fixed viewport (`docs/agents/editor-ui-spec.md`); dọn comment/dead code in-shell `<Preview>`; `verify:ui`, `verify:canvasbridge`, `verify:layout`, `verify:wizard` PASS 100%. |
| 0.3 | **Chuẩn bị bộ fixture bổ sung (PageFly, GemPages, Sticky ATC/Modal)** | `tests/fixtures/` | User (Companion) + Codex (chuẩn hóa metadata) | S | Có thêm 2–3 fixture thực tế (PageFly, GemPages, trang có Sticky ATC + Size Chart modal) sẵn sàng cho Phase 1. |

---

### Phase 1 — Hoàn thiện Component Library & Builder Detectors (Tuần 2–4 | Giải quyết W1 & W3)
**Mục tiêu:** Đưa toàn bộ 7 loại trong `client/src/modules/registry.ts` lên chuẩn `ComponentPlugin<TModel>` đồng nhất và mở rộng nhận diện cấu trúc cho các page builder phổ biến.

| # | Công việc | Phạm vi file / Skill bắt buộc | Owner (85/15) | Effort | Tiêu chí nghiệm thu |
| :-: | :--- | :--- | :--- | :-: | :--- |
| 1.1 | **Plugin `countdown` (priority 20)** | `client/src/modules/countdown/`, `registry.ts`, `server/src/coverage.ts` · Skill: `countdown-cloning` | Codex (AGY review) | M | Đủ 6 method `ComponentPlugin<CountdownModel>`; Pass A/B detect + recovery thứ tự chuẩn; Tier 1 scoped custom-liquid ticking thật + localStorage evergreen; `verify:tick` PASS; 0 `countdown_missed_silently`; ≥2 counterfactual tests. |
| 1.2 | **Plugin `size_chart` (priority 30)** | `client/src/modules/size-chart/`, `server/src/actions.ts`, `registry.ts` | Codex (AGY review) | S | Đóng gói buy-box element contract; mọi trigger `[aria-haspopup="dialog"]` / size-guide gắn với `<dialog>` thật (Zero Dead Triggers); editable table trong Inspector; export OS 2.0 chuẩn. |
| 1.3 | **Plugin `gallery` (priority 50)** | `client/src/modules/gallery/`, `registry.ts` | Codex (AGY review) | M | Schema-driven media slider; xử lý đầy đủ `data-src`/`data-srcset`/lazy-load; tuân thủ quy tắc audio (UGC giữ âm thanh, ambient dùng `muted`); Role-Box Diff PASS desktop + mobile. |
| 1.4 | **Plugin `product_details` (priority 60)** | `client/src/modules/product-details/`, `server/src/actions.ts`, `registry.ts` | Codex (AGY review/Neon nếu kẹt) | M | Đảm bảo Default Variant Fidelity (không lấy bừa `variants[0]`), Visible Option Label Readout, hỗ trợ đủ 4 kiểu picker (swatch, radio, dropdown, button group), nút mua cố định `"ADD TO CART"`. |
| 1.5 | **Plugin `headings` (priority 40) & chuẩn hóa `generic_static_block` (1000)** | `client/src/modules/headings/`, `server/src/heading-css.ts`, `registry.ts` | Codex | S | Cross-cutting typography plugin + adapter chính thức cho Tier 2 `generic_static_block` (luôn claim sau cùng, không tranh vùng với plugin cụ thể). |
| 1.6 | **Builder Structural Detectors & Commerce Widgets** | `server/src/coverage.ts`, `server/src/actions.ts`, `tests/fixtures/` | Codex (AGY review) | M | Nhận diện cấu trúc PageFly (`pf-*`/`pagefly-*`), GemPages (`gem-*`/`gempages-*`), Shogun (`shogun-*`), Sticky ATC, Marquee/Ticker và app slots (Judge.me, Loox, Okendo, Stamped, Ryviu) theo đặc trưng cấu trúc/IR chung (**không nhánh per-store**); giảm tỷ lệ rơi sang `generic_static_block`. |

---

### Phase 2 — Headless Capture, Verification Runner & Visual Regression (Tuần 5–6 | Giải quyết W2)
**Mục tiêu:** Cho phép chạy capture + xác minh tự động hoàn toàn không cần thao tác tay qua Chrome Companion trong CI và overnight runs.

| # | Công việc | Phạm vi file / Công cụ | Owner (85/15) | Effort | Tiêu chí nghiệm thu |
| :-: | :--- | :--- | :--- | :-: | :--- |
| 2.1 | **Playwright Headless Capture Path** | `scripts/headless-capture.mjs`, `server/src/capture-*`, tái sử dụng `client/src/rolebox.ts` | Codex (AGY review) | M | Mở trang bằng Playwright headless, chạy full top-to-bottom scroll pass + `document.fonts.ready`, xuất `AnalysisInput` (`browser_snapshot`) kèm `roleBoxes` & computed styles đúng `schemaVersion` hiện hành. |
| 2.2 | **Headless Verification Runner** | `scripts/headless-verify.mjs`, tái sử dụng logic `client/src/verification-probe.ts` | Codex (AGY review) | M | Chạy probe đầy đủ ở Desktop (`1280px`) & Mobile (`380×768`): ảnh vỡ, video playback, countdown tick, Universal Interaction Sweep (`deadInteractiveCount === 0`), Role-Box Diff 6 vai trò và 7 P0 Hard Blockers. |
| 2.3 | **Visual Regression (`pixelmatch`)** | `scripts/overnight-test.mjs`, `docs/overnight-results/` (`pixelmatch` đã có trong `devDependencies`) | Codex | S | So sánh screenshot clone vs baseline (và nguồn khi có); tính `% pixel drift`, xuất ảnh diff và gắn cờ cảnh báo khi vượt ngưỡng; không dùng số liệu chưa đối chiếu làm bằng chứng Stage 3. |
| 2.4 | **Font Rendering & Tofu Glyph Check** | `client/src/verification-probe.ts`, `scripts/headless-verify.mjs` | Codex | S | Đo `document.fonts` + canvas text width fallback + quét glyph PUA (`U+E000–U+F8FF`) lỗi font (P0 blocker `BROKEN_MEDIA_OR_TOFU_GLYPHS`). |

---

### Phase 3 — Bảo toàn JS Behavior (Tier B) & Font Pipeline CSP-Safe (Tuần 7–8 | Giải quyết W4 & W5)
**Mục tiêu:** Khôi phục đầy đủ tương tác hợp lệ trên các section Tier B và loại bỏ phụ thuộc font ngoài.

| # | Công việc | Phạm vi file / Thư viện | Owner (85/15) | Effort | Tiêu chí nghiệm thu |
| :-: | :--- | :--- | :--- | :-: | :--- |
| 3.1 | **Minimal Vanilla JS Runtime cho Tier B** | `server/src/preservation.ts`, `client/src/shopify-export.ts` | Codex (AGY Neon/Hydrogen review) | M | Tự động sinh/nhúng runtime vanilla JS gọn nhẹ, scoped theo `#csp-sec-{{ section.id }}` cho: accordion toggle, carousel/Splide init, tab switch, modal/popup `<dialog>`, before/after slider, sticky ATC. Tuân thủ **Binary Animation Policy** (bỏ scroll-reveal/hover-only, gỡ `opacity: 0`), dùng plain DOM APIs (**cấm `setAttribute`** trên code serialize theo `known-traps.md`). |
| 3.2 | **Xử lý Shadow DOM / Web Component khi bảo toàn** | `server/src/preservation.ts`, `scripts/headless-capture.mjs` | Codex | M | Flatten/extract style từ shadow root của custom elements (PageFly/GemPages) sang scoped CSS an toàn khi capture. |
| 3.3 | **Font Download, Subsetting & WOFF2 Packaging** | `server/src/fonts.ts` (mới), `server/src/preservation.ts`, `client/src/shopify-export.ts` · Cài `fontkit`, `woff2` (sau duyệt) | Codex (AGY review) | M | Tải `@font-face` thực từ nguồn, subset theo tập ký tự sử dụng trên trang, chuyển sang WOFF2; lưu dưới dạng asset local (`./blobs/...` và `assets/*.woff2` qua `asset_url` khi export Shopify) — **tránh bulk base64 >10MB** theo Canvas Rule 2. |
| 3.4 | **CSP-Safe `font-family` Rewrite** | `server/src/preservation.ts`, `server/src/heading-css.ts` | Codex | S | Loại bỏ `@import` ngoài dễ bị CSP chặn; trỏ `font-family` về local `@font-face` đã đóng gói; kiểm định bằng Font Rendering Check từ Phase 2. |

---

### Phase 4 — Tích hợp CI/CD, Overnight Rotation & Báo cáo Telegram (Tuần 9)
**Mục tiêu:** Tự động hóa kiểm thử hồi quy hàng ngày, khóa chất lượng theo Monotonic Ratchet và báo cáo chủ động cho Owner.

| # | Công việc | Phạm vi file | Owner (85/15) | Effort | Tiêu chí nghiệm thu |
| :-: | :--- | :--- | :--- | :-: | :--- |
| 4.1 | **Fixture Rotation Matrix (5–8 stores)** | `tests/fixtures/`, `scripts/overnight-test.mjs` | User + Codex | S | Phủ đủ: 4 benchmark stores (Stepprs, CloudSole, FeetyFirst, Steppillow) + Bloom + PageFly + GemPages + Shogun/Complex Variant. |
| 4.2 | **Telegram Report Bot** | `scripts/telegram-report.mjs` | Codex | S | Gửi báo cáo gọn: `BUILD_ID`, `SHIP_STATUS` từng store, số section khóa `X/N`, danh sách P0 blockers, link/ảnh screenshot Desktop + Mobile + pixel diff. Không lưu token/secret trong repo. |
| 4.3 | **Nightly Runner (GitHub Actions / Local Cron)** | `.github/workflows/nightly-clone-test.yml` hoặc task local Windows | Codex (**chỉ bật sau khi Owner duyệt Telegram**) | S | Chạy định kỳ `02:00` & `14:00` (hoặc `workflow_dispatch`), timeout 120 phút, xuất artifact báo cáo + ảnh chụp. |
| 4.4 | **Export OS 2.0 Validation nâng cao** | `client/src/shopify-export.ts`, `scripts/verify-package.mjs` | Codex | S | Tự động kiểm tra tính hợp lệ JSON, liên kết `asset_url`, schema ≤25 settings và sẵn sàng tích hợp `shopify theme check`. |

---

## 5. Quản trị Rủi ro & Cổng Chất lượng (Quality Gates)

| Rủi ro | Dấu hiệu nhận biết | Biện pháp phòng ngừa bắt buộc |
| :--- | :--- | :--- |
| **Simulation Drift** (harness xanh, trình duyệt thật hỏng) | Unit test pass nhưng ảnh đen, font vỡ hoặc nút chết trên Chrome thật | Luôn kiểm tra trên **FINAL RENDERED OUTPUT** qua bridge `4173` (Playwright + eye-pass), không chỉ kiểm tra model nội bộ. |
| **Đụng cổng `4173` hoặc treo tiến trình** | Gate/overnight script hang hoặc `EADDRINUSE` | Bắt buộc dùng `scripts/verify-lock.mjs`, đặt timeout tường minh và đóng server/browser trong `finally` trên mọi nhánh thoát. |
| **Phá vỡ UI khi tách `editor.tsx`/`App.tsx`** | Mất đồng bộ Visual Editor ↔ Edit Code hoặc mất trạng thái draft | Giữ nguyên một nguồn sự thật (single source of truth), tách theo từng lát cắt nhỏ có `checkpoint:save` + chạy `verify:ui` và `verify:canvasbridge` sau mỗi lát cắt. |
| **Over-fitting theo fixture mẫu** | Sửa xong 1 store nhưng 3 store benchmark khác tụt hoặc drift | Áp dụng bắt buộc **IR + Counterfactual test** và chạy chéo trên `ratchet-locks.json` (4/4 store không hồi quy). |
| **Phình dung lượng khi nhúng font/media** | Gói export/preview vượt 10MB base64 hoặc encode đồng bộ gây đơ | Subset glyph trước khi chuyển WOFF2; ưu tiên phân phối qua file asset (`./blobs/...` & Shopify `asset_url`), tuyệt đối không bulk inline base64 >10MB. |
| **Vượt quota AGY hoặc mất Single-Writer Lock** | Gọi AGY lặp lại để viết code, hoặc 2 chat cùng sửa 1 cây thư mục | Tuân thủ cứng tỷ lệ **Codex 85% / AGY 15%**: AGY chỉ chạy tối đa 1 lần ở cuối đợt; luôn khóa Single-Writer. |

### Quy trình Đóng mỗi Giai đoạn (Stage Closure Checklist)
1. **Checkpoint trước khi làm:** `npm run checkpoint:save pre-<phase-task>`
2. **Thực thi (Codex 85%):** Code + Unit test (gồm counterfactual) + Playwright test.
3. **Verify Loop:** Chạy `npm run verify` — bắt buộc PASS 100% (tối đa 2 vòng tự sửa trước khi cân nhắc gọi AGY Neon; tối đa 3 vòng mỗi handoff).
4. **Specialist Review (AGY 15% — tối đa 1 lần/đợt):** Review `git diff` bằng model **Hydrogen** (hoặc **Neon** nếu cần mổ xẻ bug sâu) → chốt các lỗi logic nếu có và re-verify.
5. **Checkpoint sau khi làm:** `npm run checkpoint:save post-<phase-task>` → báo trạng thái `CODE_READY_UNPUBLISHED`.
6. **Ratchet & Stage 3:** Khi Owner xác nhận build & publish (`LIVE_CONFIRMED`), chạy Stage 3 trên draft mới (`createdBuildId === LIVE_BUILD_ID`), cập nhật `docs/qa/defect-ledger.json`, `docs/qa/ratchet-locks.json` và `docs/qa/scoreboard.md`.
