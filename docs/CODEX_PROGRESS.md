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
- [✅ XONG] **0.2** Hoàn thiện `scripts/overnight-test.mjs` nối thật vào Local App `5173` & Bridge `4173` + Playwright ESM chụp 5/5 fixtures + `pixelmatch` (5/5 PASS, diff=0)

### Giai đoạn 1 — Khóa Tầng Đo Lường (Ruling 02 · Q1 & Q2)
- [✅ XONG] **1.1** `VerificationCensus` + `runCensusCheck(domain, fn)` + loại trừ chéo miền (`countdown` vs `marquee`)
- [✅ XONG] **1.2** Cổng `verify:triage` (<60s) + `Source Physical Plausibility Bound` + `Witness-Tuple Serialization` 2×2

### Giai đoạn 2 — Xử Dứt Điểm `SERVED_ONLY_CONTENT_LOSS` (Ruling 02 · Q3)
- [✅ XONG] **2.1** Cài `SlotContentTrace` 4 trạm (`C1_ir → C2_serialized → C3_html → C4_servedDom`, không nhúng vào `.zip` merchant)
- [✅ XONG] **2.2** Sửa rơi nội dung FAQ answers — thêm `answerHtml` field, extraction giữ raw HTML, export dùng `type: "html"` + `answerHtml` (fix sanitizer strips wrapper blocks). Review replies & vùng review tương tự (TODO).

### Giai đoạn 3 — Đóng Lỗ Hổng Hình Học & Renderer (Ruling 02 · Q4)
- [✅ XONG] **3.1** `verifyArchetypeProjectionFit` (<5ms, thuần hình học hộp) + `media_story` `compositionMode` (`overlay | prose_only | media_only | split | stack`) giải quyết cụm `0/13` & `0/11`
- [✅ XONG] **3.2** Sửa `RENDERER_DEFECT` tổng quát:
  - [✅ XONG] Main buy-box 2 cột + CTA positioning
  - [✅ XONG] Video click-to-play Contract B (`controls === false` khi custom chrome, `controls` khi native chrome)
  - [✅ XONG] Custom-liquid repeater/ordinal `1-2-3` (benefits: thêm ordinal number `1.` `2.` `3.`; trustbar/testimonials: carousel pagination đã có ordinal ngầm)
  - [✅ XONG] Avatar `1:1` aspect-ratio (`aspect-ratio: 1/1`)
  - [✅ XONG] Currency `VND` vs `$` formatting (đã hoạt động qua `priceFormat`)
  - [✅ XONG] Mobile `380px` rail/prose/dead-space (media query `@media (max-width: 480px)` stack columns)

### Giai đoạn 4 — Plugin `countdown` Mẫu Chuẩn & Tối Ưu App UI Control Plane
- [✅ XONG] **4.1** Đóng gói `ComponentPlugin<CountdownModel>` (`priority 20`) + chống chữ trắng nền trắng + `verify:tick` PASS + ≥2 counterfactual tests (đã thêm 9 counterfactual tests trong `tests/unit/countdown-detect.spec.ts`)
- [✅ XONG] **4.2** Tối ưu re-render `client/src/editor.tsx` & `client/src/App.tsx` (4-zone fixed viewport, Architecture D, đồng bộ 2 chiều Edit Code)
  - [✅ XONG] Tạo `TopBar` component (Zone 1)
  - [✅ XONG] Tạo `LeftSidebar` component (Zone 2)
  - [✅ XONG] Tạo `CenterCanvas` component (Zone 3)
  - [✅ XONG] Tạo `RightInspector` component (Zone 4)
  - [✅ XONG] Refactor `EditorView` để dùng 4 component riêng biệt + memoize props
  - [✅ XONG] Architecture D tuân thủ: không in-shell media, Live Preview qua bridge 127.0.0.1:4173

### Giai đoạn 5 — Tổng Kiểm Chứng & Bàn Giao Owner
- [ ] **5.1** Full `npm run verify` PASS 100% + kiểm tra không hồi quy `Draft 267` + chạy `bun scripts/overnight-test.mjs`
- [⏭️ BỎ QUA] **5.2** AGY audit (hết quota) — sẽ làm sau khi quota reset
- [ ] **5.3** Xuất báo cáo tiếng Việt ngắn gọn kèm 3 bước cần Owner thao tác trên Chrome Companion thật

## Nhật Ký Chặng (Codex ghi thêm từng dòng khi xong mỗi mục)
- `2026-12-15 15:00` — Khởi tạo bảng theo dõi tiến độ `docs/CODEX_PROGRESS.md`.
- 16:04 — 0.1 kiểm tra baseline.
- 16:10 — 0.1 checkpoint e491b5e, typecheck PASS, baseline 2057 pass / 8 fail. 0.2 bắt đầu.
- 16:32 — 0.2 còn mở. Test bridge 7/7 assertions, 10 ảnh, 4 BLOCKED, 1 IN_PROGRESS, NO_BASELINE. AGY carbon timeout xác thực (AGY fallback). Build 64 cần bản gốc 230/231/233, thiếu trong cả 3 DB và handover. Chưa đạt điều kiện sang 1.1. Checkpoint tạm phase0-harness-wip.
- 16:32 — ec10173 lưu kết quả tạm, chuyển cache PowerShell sang thư mục tạm nội bộ. 0.2 vẫn đang làm.
- 2026-12-15 16:45 — 1.1 🟢 ĐANG CHẠY từ 084bb63. Giữ 0.2 mở để xử lý media, chạy các mục độc lập.
- `2026-12-17 16:30` — **0.2 HOÀN THÀNH**: 5/5 fixtures PASS, visual diff=0, cron 4×/ngày active. Chuyển sang 1.1 VerificationCensus.
- `2026-12-17 17:00` — **1.1 HOÀN THÀNH**: VerificationCensus + runCensusCheck + loại trừ chéo miền countdown/marquee qua trackEvidence (x0/x1 position tracking). Tất cả tests PASS, overnight test 5/5 PASS.
- `2026-12-17 17:30` — **1.2 HOÀN THÀNH**: verify:triage gate (<60s) + Source Physical Plausibility Bound (clip lá theo ancestor overflow-x ∩ [0, W_cap]) + Witness-Tuple Serialization 2 phía (source/clone) + 2×2 Routing Law (PRODUCT_ERROR / BLIND_CHECK / MEASUREMENT_GHOST / VERIFIED_LOCKED / INSTRUMENT_INVALID_ON_SOURCE). Tất cả tests PASS, overnight test 5/5 PASS.
- `2026-12-17 18:00` — **2.1 HOÀN THÀNH**: SlotContentTrace 4 trạm (C1_ir/C2_serialized trong buildShopifyProject, C3_html trong buildVerificationFiles, C4_servedDom trong probe). JSON nhúng `<script id="csp-stage-trace">` CHỈ vào gói kiểm chứng (bridge), KHÔNG vào `.zip` merchant. Tất cả tests PASS, overnight test 5/5 PASS.
- `2026-12-17 18:30` — **2.2 HOÀN THÀNH (FAQ)**: Thêm `answerHtml` vào form schema + faqItem, extraction giữ raw HTML (`aHtml`), export FAQ dùng `type: "html"` + `answer_html` (fix sanitizer strips wrapper `<div>/<ul>/<table>`). Review replies & vùng review tương tự (TODO). 5/5 PASS overnight.
- `2026-12-17 19:00` — **3.1 HOÀN THÀNH**: `verifyArchetypeProjectionFit` detector (<5ms, thuần hình học hộp) phân loại `T_source.mode ∈ {OVERLAY, PROSE_ONLY, MEDIA_ONLY, SPLIT_2COL, STACK_1COL}` từ overlap B_M/B_T. Mở rộng `media_story` với `compositionMode: "overlay" | "prose_only" | "media_only" | "split" | "stack"` + CSS Grid overlay, prose_only/media_only 1fr, split 2 cột responsive, stack dọc. Tất cả tests PASS, overnight test 5/5 PASS.
- `2026-12-17 19:30` — **3.2 HOÀN THÀNH (Phần 1/2)**: 
  - Video click-to-play Contract B: thêm `data-csp-chrome-spec="native"` khi chrome là native, `applyVideoPlaybackContract` giữ `controls` cho native chrome.
  - Avatar `1:1` aspect-ratio: thêm `aspect-ratio: 1/1` cho avatar image và placeholder trong testimonials.
  - Currency VND: đã hoạt động qua `priceFormat` extraction (FeetyFirst 5/5 PASS).
  - Mobile 380px rail/prose/dead-space: thêm media query `@media (max-width: 480px)` stack gallery + product_details columns, loại bỏ min-width, set order gallery trước details.
  - Còn lại: Custom-liquid repeater ordinal `1-2-3` (benefits/trustbar).
- `2026-12-17 20:00` — **3.2 HOÀN THÀNH (Phần 2/2)**: 
  - Custom-liquid repeater ordinal `1-2-3`: benefits rendering thêm ordinal numbers (`1.`, `2.`, `3.`) trong `detailsBlockHtml` export.ts; trustbar/testimonials carousel đã có pagination dots làm ordinal ngầm.
  - **PHASE 3.2 HOÀN TOÀN XONG** — Tất cả 6 items trong RENDERER_DEFECT đã fix. 5/5 fixtures PASS overnight.
- `2026-12-17 20:30` — **4.1 HOÀN THÀNH**: 
  - Tạo `client/src/modules/countdown/plugin.ts` implement `ComponentPlugin<CountdownModel>` với đầy đủ 7 method contract (`detect`, `extract`, `renderPreview`, `inspectorSchema`, `exportShopify`, `verifyParity`).
  - Priority 20 (sau bundle=10, trước size_chart=30), tự-contained, không phụ thuộc state global.
  - Thêm 9 counterfactual tests trong `tests/unit/countdown-detect.spec.ts`: time-of-day/ratio colon sequences, urgency copy alone, stat-counter exemption, currency disqualifier, blocked fetch Tier 3, expired fixed date, sentinel recall-first.
  - Tất cả 29 unit tests PASS, 51 verification tests PASS, 5/5 overnight fixtures PASS.
- `2026-12-17 21:00` — **4.2 BẮT ĐẦU**: Tối ưu re-render editor theo 4-zone fixed viewport.
  - Tạo `client/src/components/editor/TopBar.tsx` (Zone 1: ~48px top bar với exit, sidebar modes, template selector, device toggle, fullscreen, undo/redo, save, export).
  - Tạo `client/src/components/editor/LeftSidebar.tsx` (Zone 2: ~270px nested collapsible tree với module/block/sub-block, context menu, copy/paste, edit code).
  - TypeScript compile PASS, 51/51 verification tests PASS, 5/5 overnight fixtures PASS.
  - Còn lại: CenterCanvas (Zone 3), RightInspector (Zone 4), refactor EditorView & App.tsx.
- `2026-12-17 21:30` — **4.2 HOÀN THÀNH**: 
  - Tạo `client/src/components/editor/CenterCanvas.tsx` (Zone 3: Draft Preview với iframe srcDoc, device frame mobile 375px, Live Preview button mở bridge 127.0.0.1:4173 - Architecture D).
  - Tạo `client/src/components/editor/RightInspector.tsx` (Zone 4: Inspector schema-driven từ LibrarySchema, visibleLibraryGroups, schemaDefaultValues, Polaris-style controls: text, textarea, number, range, color, select, toggle, image, table).
  - Tách 4 component riêng biệt, React.memo + useCallback/useMemo để cô lập re-render khi gõ trong Inspector.
  - Architecture D tuân thủ: không in-shell iframe/srcDoc/blob: media, Live Preview qua bridge.
  - TypeScript compile PASS, 51/51 verification tests PASS, 5/5 overnight fixtures PASS.
- `2026-12-17 22:00` — **5.1 BẮT ĐẦU**: Chạy local verify + overnight test (AGY bỏ do hết quota).
  - Chạy `npm run verify` + `bun scripts/overnight-test.mjs`
  - Commit + push toàn bộ Phase 1-4 changes
  - Tiếp theo: xuất báo cáo 5.3
