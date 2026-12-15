# @CloneWeb — Mục tiêu Ngắn hạn (Sprint Tuần này)

> [!IMPORTANT]
> **TÀI LIỆU NÀY ĐÃ ĐƯỢC HỢP NHẤT VÀO [`docs/CODEX_MASTER_PLAN.md`](./CODEX_MASTER_PLAN.md) & SỔ CÁI TIẾN ĐỘ [`docs/CODEX_PROGRESS.md`](./CODEX_PROGRESS.md).**
> Khi báo cáo tiến độ hoặc thực thi các Giai đoạn `0 → 5`, luôn đọc [`docs/CODEX_MASTER_PLAN.md`](./CODEX_MASTER_PLAN.md) và cập nhật [`docs/CODEX_PROGRESS.md`](./CODEX_PROGRESS.md).

**Thời gian:** 2026-12-15 → 2026-12-21 (Tuần 1)  
**Nhánh làm việc:** `auto/overnight-improve` (nền tảng Stamp 80 · `4082f36`)  
**Kế hoạch tổng thể:** [`docs/PLAN.md`](./PLAN.md)  
**Cơ chế vận hành:** Codex **85%** (triển khai chính) · AGY CLI **15%** (tối đa 1 lượt review/deep-dive cuối đợt theo [`AGENTS.md §13`](../AGENTS.md))

---

## 1. Trọng tâm Tuần này

Tuần này tập trung giải quyết **3 đòn bẩy có giá trị tức thì nhất** trước khi mở rộng toàn bộ Component Library:
1. **Sửa `scripts/overnight-test.mjs`** để chạy phân tích thật và nạp từng fixture vào Local Preview Bridge (`127.0.0.1:4173`), chụp đủ ảnh Desktop/Mobile thật + so sánh `pixelmatch`.
2. **Tối ưu App UI Control Plane (`client/src/`)** — tháo nút thắt nguyên khối ở `client/src/editor.tsx` (~9.964 dòng) và `client/src/App.tsx` (~3.341 dòng) nhằm loại bỏ giật/re-render thừa, tuân thủ đúng Architecture D.
3. **Khởi động Phase 1 Component Library với plugin đầu tiên (`countdown`)** để chốt khuôn mẫu chuẩn cho 5 plugin còn lại ở các tuần sau — song song với việc thu thập thêm 2–3 fixture page builder (PageFly, GemPages, Sticky ATC).

---

## 2. Các Mục tiêu Cụ thể & Hạng mục Thực thi

### Goal 1 (P0) — Sửa `scripts/overnight-test.mjs` nạp từng fixture thật vào Bridge `4173`
**Vấn đề hiện tại:** `scripts/overnight-test.mjs` mới chỉ kiểm tra chuỗi HTML sơ sài trong `analyzeFixture()`, chụp lặp đi lặp lại một trang tĩnh `http://127.0.0.1:4173` cho cả 5 fixtures, viết file tạm `tmp-screenshot.mjs` bằng `require()`, chưa gọi `compareImages()` (`pixelmatch`) và nhầm `bun run start` (`5173`) với bridge (`4173`).

**Hạng mục cần làm:**
- [ ] **1.1 Nối đường phân tích thật (Single-Path Ingress):** Nạp từng fixture (`tests/fixtures/*.html` + product JSON đi kèm) qua pipeline phân tích deterministic (`AnalysisInput`), thu về bản nháp (`draft` / `form`) thực tế thay vì check chuỗi giả lập.
- [ ] **1.2 Nạp & phục vụ từng fixture trên Bridge `127.0.0.1:4173`:**
  - Dùng `scripts/verify-lock.mjs` để chống xung đột cổng `4173` với các gate khác.
  - Nếu bridge chưa chạy, tự khởi tạo in-memory stub bridge đúng contract (`POST /canvas`, `GET /canvas/*`, `GET /health` theo mẫu `scripts/verify-canvasbridge.mjs`) và đóng sạch trong `finally` ở mọi nhánh thoát.
  - Với từng fixture: dựng gói Local Preview (`buildLocalPreviewFiles` / `buildCanvasFiles`) → `POST /canvas` với `canvasId` riêng → mở đúng URL của fixture đó trên bridge.
- [ ] **1.3 Playwright ESM & Probe tự động:**
  - Bỏ cơ chế sinh `tmp-screenshot.mjs`; import trực tiếp `chromium` từ `playwright` và tái sử dụng 1 browser instance cho cả phiên.
  - Chụp Desktop (`1280×900`) và Mobile (`375×800`) cho từng fixture sau khi đợi ảnh/font ổn định.
  - Chạy kiểm tra cơ bản ngay trên trang bridge: đếm ảnh vỡ (`img.complete && img.naturalWidth > 0`), quét `RAW_TEMPLATE_LEAK` (`[[csp-`, `{{`, `{%`, `undefined`, `NaN`, `[object Object]`), ghi nhận `console.error` / `pageerror`.
- [ ] **1.4 Tích hợp `pixelmatch` & Báo cáo chuẩn:**
  - Lưu baseline lần đầu tại `docs/overnight-results/baselines/` (nếu chưa có) và chạy `compareImages()` tạo ảnh diff + `% pixel changed` ở các lần chạy tiếp theo.
  - Ghi báo cáo tổng hợp rõ ràng vào `docs/overnight-results/OVERNIGHT_TEST_RESULTS.md` theo định dạng `SHIP_STATUS` + danh sách P0 blockers (không dùng điểm 0–100 giả lập).

---

### Goal 2 (P0) — Tối ưu Hiệu năng & Cấu trúc App UI Control Plane (`client/src/`)
**Vấn đề hiện tại:** `client/src/editor.tsx` (~9.964 dòng) và `client/src/App.tsx` (~3.341 dòng) tập trung quá nhiều UI + state trong cùng component gốc, dẫn tới re-render diện rộng khi người dùng thao tác trong Right Inspector; một số đoạn comment/code vẫn tham chiếu `<Preview>` in-shell trước Architecture D.

**Hạng mục cần làm:**
- [ ] **2.1 Kiểm toán nhanh điểm nghẽn render (Read-only profile):** Xác định các nhánh state nóng trong `editor.tsx` và `App.tsx` gây re-render toàn cây khi thay đổi input, slider, color picker hoặc chọn node.
- [ ] **2.2 Tách module UI có kiểm soát (không đổi schema/business logic):**
  - Tách các vùng độc lập theo đúng 4-zone spec (`docs/agents/editor-ui-spec.md`): Top Bar, Left Section Tree, Center Draft Overview + Bridge Controls, Right Inspector Controls.
  - Áp dụng `react-best-practices`: `React.memo`, ổn định handler (`useCallback`) và tách state cục bộ cho ô nhập liệu/popover để thao tác chỉnh sửa mượt mà.
- [ ] **2.3 Đồng bộ chuẩn Architecture D & UI Polish:**
  - Giữ vững fixed viewport (`h-screen overflow-hidden`, từng pane cuộn độc lập `overflow-y-auto`).
  - Dọn dẹp comment/dead code liên quan in-shell `<Preview>` cũ, tuyệt đối không đưa lại `srcDoc`/`blob:` canvas vào app shell.
  - Rà soát nhanh bố cục, khoảng cách và khả năng đọc theo `web-design-guidelines`.

---

### Goal 3 (P1) — Đóng gói Plugin đầu tiên: `countdown` (`ComponentPlugin<CountdownModel>`)
**Vấn đề hiện tại:** Trong `client/src/modules/registry.ts`, `countdown` (priority 20) mới chỉ ghi nhận sự hiện diện ở `extractUrgency`, chưa có plugin đầy đủ như `bundle`.

**Hạng mục cần làm:**
- [ ] **3.1 Cài đặt đầy đủ hợp đồng `ComponentPlugin<CountdownModel>`** theo [`.agents/skills/countdown-cloning/SKILL.md`](../.agents/skills/countdown-cloning/SKILL.md):
  - `detect`: Pass A chấm điểm cấu trúc độc lập class name + Pass B khai thác config JSON/inline script + nhận diện footprint app.
  - `extract`: khôi phục hành vi kết thúc theo đúng thứ tự ưu tiên (data/JSON → inline script → fallback minh bạch có gắn cờ).
  - `renderPreview` & `exportShopify`: 1 block scoped custom-liquid tự chứa có JS đếm ngược thật + `localStorage` evergreen (không dùng `setAttribute`).
  - `inspectorSchema` & `verifyParity`: gắn field chỉnh sửa vào Inspector và nối với Countdown Sentinel (`countdown_missed_silently`).
- [ ] **3.2 Kiểm định & Counterfactual Tests:** Viết ít nhất 2 test đối chứng (ví dụ: cố định thời điểm kết thúc vs evergreen duration) và xác minh `bun run verify:tick` PASS (chứng minh số giây thực sự giảm).

---

### Goal 4 (P1 — Phối hợp Owner) — Bổ sung 2–3 Fixture Builder cho Tuần 2
- [ ] **4.1 Owner pre-capture qua Chrome Companion** 2–3 trang sản phẩm thực tế:
  1. 1 trang dựng bằng **PageFly**
  2. 1 trang dựng bằng **GemPages**
  3. 1 trang có **Sticky ATC + Size Chart modal** (hoặc variant picker hỗn hợp)
- [ ] **4.2 Codex chuẩn hóa lưu vào `tests/fixtures/`** (đã scrub token nhạy cảm theo quy tắc handover) và thêm vào danh sách chạy của `scripts/overnight-test.mjs`.

---

## 3. Lịch Thực thi Dự kiến & Phân bổ Codex 85% / AGY 15%

| Ngày | Công việc chính | Agent phụ trách | Cổng kiểm soát |
| :--- | :--- | :--- | :--- |
| **Ngày 1** | Chạy baseline (`handover:verify-pack`, `typecheck`, `verify:unit`) + `checkpoint:save` + hoàn thiện Goal 1 (`scripts/overnight-test.mjs`) | **Codex (85%)** | Chạy thử `bun scripts/overnight-test.mjs` trên 5/5 fixtures |
| **Ngày 2** | Hoàn tất `pixelmatch` diff + probe báo cáo cho Goal 1; bắt đầu kiểm toán render & tách khung Goal 2 (`client/src/`) | **Codex (85%)** | `verify:ui` + `verify:canvasbridge` |
| **Ngày 3–4** | Thực hiện tách component & tối ưu re-render cho `editor.tsx` và `App.tsx` (từng lát cắt nhỏ, mỗi lát cắt đều verify) | **Codex (85%)** | `verify:ui`, `verify:layout`, `verify:wizard`, `verify:canvasbridge` |
| **Ngày 5** | Triển khai Goal 3 (`countdown` ComponentPlugin + counterfactual tests + `verify:tick`) | **Codex (85%)** | `bun test tests/` + `bun run verify:tick` |
| **Ngày 6** | Chạy trọn bộ `npm run verify` + chạy lại `overnight-test.mjs` xác nhận không hồi quy; **gọi AGY CLI (15%) tối đa 1 lượt** để review toàn bộ git diff (model **Hydrogen**; chỉ dùng **Neon** nếu có lỗi Codex sửa 2 lần chưa qua) | **Codex (85%) → AGY CLI (15%)** | `npm run verify` PASS 100% + xử lý hết review critical |
| **Ngày 7** | Tích hợp 2–3 fixture mới từ Owner (Goal 4), chạy `checkpoint:save`, chốt báo cáo tuần `CODE_READY_UNPUBLISHED` và chuẩn bị kế hoạch Tuần 2 (`size_chart`, `gallery`, Builder Detectors) | **Codex + Owner** | Báo cáo gọn cho Owner duyệt trước khi publish |

---

## 4. Tiêu chí Done (Definition of Done — Bắt buộc)

Một mục tiêu chỉ được đánh dấu **DONE** khi đạt **100% các tiêu chí kiểm chứng được** dưới đây:

### DoD — Goal 1 (`scripts/overnight-test.mjs`)
- [ ] Chạy lệnh `bun scripts/overnight-test.mjs` tự động xử lý đầy đủ **5/5 fixtures hiện có** (`bloom-energy-sticks`, `cloudsole-insoles`, `feetyfirst-cloud-insoles`, `mudwtr-home`, `stepprs-massage`) mà không cần mở trình duyệt hay nạp bridge thủ công.
- [ ] Ảnh chụp `*-desktop.png` (`1280×900`) và `*-mobile.png` (`375×800`) của 5 fixtures phản ánh **5 trang clone riêng biệt thực tế** (không trùng lặp một trang tĩnh trên cổng `4173`), không để lại file rác `tmp-screenshot.mjs`.
- [ ] `pixelmatch` hoạt động thực tế, xuất diff khi có baseline và ghi rõ số/tỷ lệ pixel khác biệt.
- [ ] `docs/overnight-results/OVERNIGHT_TEST_RESULTS.md` hiển thị đầy đủ cho từng fixture: `SHIP_STATUS`, số ảnh vỡ (`naturalWidth === 0`), số lỗi `RAW_TEMPLATE_LEAK`, số `console.error`/`pageerror` và liên kết ảnh chụp.
- [ ] Mọi server/browser khởi tạo trong script đều đóng sạch, trả exit code rõ ràng trên cả nhánh thành công lẫn nhánh lỗi, không tranh chấp cổng `4173` (`verify-lock.mjs`).

### DoD — Goal 2 (App UI `client/src/`)
- [ ] Các khối giao diện chính của `editor.tsx` / `App.tsx` được tách gọn thành module có ranh giới trách nhiệm rõ ràng; shared state (`templates/product.<handle>.json`, `sections/*.liquid`, `assets/*`) vẫn đồng bộ 2 chiều với Edit Code.
- [ ] Không còn re-render toàn cây editor gây lag khi chỉnh sửa từng trường trong Right Inspector; tuân thủ 4-zone fixed viewport (`h-screen overflow-hidden`) và Architecture D (0 in-shell `srcDoc`/`blob:` media).
- [ ] Các gate UI & bridge (`verify:ui`, `verify:canvasbridge`, `verify:layout`, `verify:wizard`, `verify:roundtrip`) PASS 100%.

### DoD — Goal 3 (`countdown` Plugin)
- [ ] `countdown` đăng ký hoàn chỉnh với đủ 6 method của `ComponentPlugin<CountdownModel>` trong `client/src/modules/registry.ts` (priority 20).
- [ ] `bun run verify:tick` PASS (chứng minh số giây giảm theo thời gian thực trên DOM render); không có `countdown_missed_silently`.
- [ ] Có tối thiểu 2 counterfactual unit tests chứng minh renderer đọc đúng IR thay vì giá trị mặc định cứng; cập nhật mục *Known Edge Cases* trong `.agents/skills/countdown-cloning/SKILL.md` nếu phát hiện case mới.

### DoD — Cổng Đóng Tuần (Sprint Gate)
- [ ] Đã thực hiện `npm run checkpoint:save` trước và sau các thay đổi lớn.
- [ ] `npm run verify` (typecheck + full unit suite + toàn bộ Playwright gates) **PASS 100%**, không nới chuẩn test, không phát sinh P0 blocker mới và không phá `ratchet-locks.json`.
- [ ] Đã hoàn tất **1 lượt AGY CLI review (15%)** ở bước cuối và giải quyết toàn bộ góp ý mức critical.
- [ ] Báo cáo trạng thái `CODE_READY_UNPUBLISHED` kèm danh sách file thay đổi + checkpoint SHA cho Owner; **chỉ publish Live khi Owner xác nhận**.

---

## 5. Ngoài Phạm vi Tuần này (Chuyển sang Tuần 2+)

Để tránh dàn trải và giữ nhịp hoàn thành chắc chắn, các hạng mục sau **chưa làm trong Tuần 1**:
- Các plugin còn lại của Phase 1 (`size_chart`, `gallery`, `product_details`, `headings`, chuẩn hóa `generic_static_block`) và Builder Detectors (PageFly/GemPages/Shogun) → **Tuần 2–4**.
- Headless Playwright Capture thay thế hoàn toàn Chrome Companion & Font Rendering Check → **Tuần 5–6 (Phase 2)**.
- Minimal Vanilla JS runtime cho Tier B & Font download/subsetting/WOFF2 → **Tuần 7–8 (Phase 3)**.
- Bật GitHub Actions / Local Cron định kỳ và Telegram Report Bot tự động → **Tuần 9 (Phase 4, sau khi Owner duyệt)**.
