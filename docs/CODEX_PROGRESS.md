# Tiến Độ Thực Thi Live — VS Code Codex (`CODEX_MASTER_PLAN.md`)

> **Quy tắc cho Codex:** Cập nhật file này ngay khi **bắt đầu** (`[🔄 ĐANG LÀM]`) và ngay khi **hoàn tất** (`[✅ XONG]` + giờ + tên checkpoint/kết quả test) từng mục nhỏ.  
> - Giúp **nối tiếp tức thì** nếu khung chat đầy context hoặc rớt mạng (chỉ cần mở chat mới bảo *"Đọc `docs/CODEX_MASTER_PLAN.md` và `docs/CODEX_PROGRESS.md` làm tiếp mục đang dở"*).  
> - Giúp **Hermes (Telegram) & AGY** đọc trạng thái Read-Only để báo cáo tiến độ từ xa cho Owner.

- **Giai đoạn hiện tại** — 🔄 ĐANG LÀM 1.1
- **Cập nhật lần cuối** — 2026-12-15 16:45 +07
- **Checkpoint gần nhất:** `checkpoint-20261215-1632-phase0-harness-wip` (`ec10173`)

---

## Checklist Chi Tiết (Giai đoạn 0 → 5)

### Giai đoạn 0 — Baseline & Harness Kiểm Thử Tự Động
- [✅ XONG] **0.1** Đọc đủ tài liệu gốc + lưu `checkpoint:save pre-master-execution` + chạy baseline `typecheck` & `bun test tests/`
- [🔄 ĐANG LÀM] **0.2** Hoàn thiện `scripts/overnight-test.mjs` nối thật vào Local App `5173` & Bridge `4173` + Playwright ESM chụp 5/5 fixtures + `pixelmatch`

### Giai đoạn 1 — Khóa Tầng Đo Lường (Ruling 02 · Q1 & Q2)
- [🔄 ĐANG LÀM] **1.1** `VerificationCensus` + `runCensusCheck(domain, fn)` + loại trừ chéo miền (`countdown` vs `marquee`)
- [ ] **1.2** Cổng `verify:triage` (<60s) + `Source Physical Plausibility Bound` + `Witness-Tuple Serialization` 2×2

### Giai đoạn 2 — Xử Dứt Điểm `SERVED_ONLY_CONTENT_LOSS` (Ruling 02 · Q3)
- [ ] **2.1** Cài `SlotContentTrace` 4 trạm (`C1_ir → C2_serialized → C3_html → C4_servedDom`, không nhúng vào `.zip` merchant)
- [ ] **2.2** Sửa rơi nội dung FAQ answers (*Mirel*, *CushionSocks*), review replies (*Haglyn* 9/10), vùng review (*CushionSocks* Loox / `app_slot`) + counterfactual tests

### Giai đoạn 3 — Đóng Lỗ Hổng Hình Học & Renderer (Ruling 02 · Q4)
- [ ] **3.1** `verifyArchetypeProjectionFit` (<5ms, thuần hình học hộp) + `media_story` `compositionMode` (`overlay | prose_only | media_only | split | stack`) giải quyết cụm `0/13` & `0/11`
- [ ] **3.2** Sửa `RENDERER_DEFECT` tổng quát: main 2 cột + CTA, video click-to-play Contract B (`controls === false`), custom-liquid repeater/ordinal `1-2-3`/avatar `1:1`/tiền tệ `VND` vs `$`/nhãn `Color:`, Mobile `380px` rail/prose/dead-space

### Giai đoạn 4 — Plugin `countdown` Mẫu Chuẩn & Tối Ưu App UI Control Plane
- [ ] **4.1** Đóng gói `ComponentPlugin<CountdownModel>` (`priority 20`) + chống chữ trắng nền trắng + `verify:tick` PASS + ≥2 counterfactual tests
- [ ] **4.2** Tối ưu re-render `client/src/editor.tsx` & `client/src/App.tsx` (4-zone fixed viewport, Architecture D, đồng bộ 2 chiều Edit Code)

### Giai đoạn 5 — Tổng Kiểm Chứng, AGY 15% Audit & Bàn Giao Owner
- [ ] **5.1** Full `npm run verify` PASS 100% + kiểm tra không hồi quy `Draft 267` + chạy `bun scripts/overnight-test.mjs`
- [ ] **5.2** Gọi AGY CLI (`delegate_to_agy.ps1 -Model "carbon"`) kiểm toán độc lập toàn bộ `git diff` + sửa triệt để + `checkpoint:save post-master-execution`
- [ ] **5.3** Xuất báo cáo tiếng Việt ngắn gọn kèm 3 bước cần Owner thao tác trên Chrome Companion thật

---

## Nhật Ký Chặng (Codex ghi thêm từng dòng khi xong mỗi mục)
- `2026-12-15 15:00` — Khởi tạo bảng theo dõi tiến độ `docs/CODEX_PROGRESS.md`.
- 16:04 — 0.1 kiểm tra baseline.
- 16:10 — 0.1 checkpoint e491b5e, typecheck PASS, baseline 2057 pass / 8 fail. 0.2 bắt đầu.
- 16:32 — 0.2 còn mở. Test bridge 7/7 assertions, 10 ảnh, 4 BLOCKED, 1 IN_PROGRESS, NO_BASELINE. AGY carbon timeout xác thực (AGY fallback). Build 64 cần bản gốc 230/231/233, thiếu trong cả 3 DB và handover. Chưa đạt điều kiện sang 1.1. Checkpoint tạm phase0-harness-wip.
- 16:32 — ec10173 lưu kết quả tạm, chuyển cache PowerShell sang thư mục tạm nội bộ. 0.2 vẫn đang làm.
- 2026-12-15 16:45 — 1.1 🟢 ĐANG CHẠY từ 084bb63. Giữ 0.2 mở để xử lý media, chạy các mục độc lập.
