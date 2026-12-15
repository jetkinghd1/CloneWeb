# Clone Studio Pro — Kế Hoạch Tổng Thể Cho VS Code Codex (85% Codex / 15% AGY)

**Cập nhật:** 2026-12-15  
**Thư mục dự án:** `D:\Codex\@CloneWeb`  
**Nền tảng bàn giao gốc:** Muse Handover `stamp 80 · 4082f36` (nhánh `main` = `8976c4b`; nhánh đang mở = `auto/overnight-improve` có sẵn Local Runtime `127.0.0.1:5173` + Bridge `127.0.0.1:4173`)  
**Tài liệu gốc bắt buộc đối chiếu:** [`HANDOVER/README.md`](../HANDOVER/README.md), [`AGENTS.md`](../AGENTS.md), [`CLAUDE.md`](../CLAUDE.md), [`HANDOVER/rulings/02-census-triage-slotcontenttrace-archetype-2026-12-10.md`](../HANDOVER/rulings/02-census-triage-slotcontenttrace-archetype-2026-12-10.md), [`handover-data/pages-evidence-stamp-80.json`](../handover-data/pages-evidence-stamp-80.json), [`docs/qa/defect-ledger.json`](./qa/defect-ledger.json)

---

## 1. Chẩn Đoán Thực Trạng Ngay Lúc Này (Vì Sao Cần Bản Kế Hoạch Hợp Nhất Này)

Qua rà soát trực tiếp toàn bộ cây mã `D:\Codex\@CloneWeb`, hiện có **2 luồng tài liệu** cần được hợp nhất và hiệu chỉnh ngay để Codex không đi chệch hướng:

1. **Hạ tầng Local trên Windows đã chạy tốt:**
   - App Local (`http://127.0.0.1:5173`, `server/src/local.ts`) và Local Preview Bridge (`http://127.0.0.1:4173`, `tools/local-preview-bridge/bridge.ps1`) đều đang sống, `bun run typecheck` PASS 0 lỗi, `app.db` + 190 media `./blobs/` đã seed đủ.
   - `scripts/overnight-test.mjs` đang có bản sửa dở dang (đã viết helper `buildFixturePreviewPackage` & `pushPreviewToBridge` nhưng chưa nối vào `main()`).
2. **Bản `docs/PLAN.md` & `docs/GOAL.md` sinh tự động đêm qua bị thiếu 70% bài toán lõi của Stamp 80 và có 1 điểm vi phạm Luật 1:**
   - **Thiếu bài toán lõi của Muse Stamp 80 (`HANDOVER/README.md` + `Ruling 02`):** Stamps 77–80 mới sửa tầng điều phối job (execution plane), **chưa đụng vào lỗi chất lượng clone thực tế** trên 12 trang bằng chứng (`pages-evidence-stamp-80.json`):
     - `SERVED_ONLY_CONTENT_LOSS`: dữ liệu có trong IR/probe nhưng biến mất khi render lên trang served (`Mirel` mất đáp án FAQ; `Haglyn` 9/10 hộp `REPLY FROM HAGLYN` rỗng; `CushionSocks` mất đáp án FAQ + 0 thẻ review Loox).
     - `ARCHETYPE_TOPOLOGY_MISMATCH`: sập bố cục diện rộng `0/13` trên `Mirel` và `0/11` trên `CushionSocks` (Z-layer overlay bị trải phẳng thành cột rỗng, 1 modality bị chia 2 cột làm phình chiều cao & tạo vùng trắng 422px–744px).
     - `RENDERER_DEFECT`: `Stepprs` (`7/11` geometry: mất 2 cột main module + lệch CTA, 5 video click-to-play chưa playable dưới **Contract B `controls === false`**, tràn thẻ rail / hẹp chữ prose / khoảng trắng thừa trên Mobile `380px`) và `Haglyn` (`3/10` geometry: mất cấu trúc lặp custom-liquid ở benefits/trustbar, 3 bước how-to đều đánh số `1`, avatar tròn bị kéo méo thành bầu dục, dòng tiết kiệm tiền `VND` bị gán nhầm `$` kiểu Mỹ, nhãn `Color:` lệch với swatch đang chọn).
     - Chưa cài `VerificationCensus` (chống đạt rỗng) và `verify:triage` 2×2 (chống đuổi theo "lỗi ma" đo lường).
   - **CẢNH BÁO VI PHẠM LUẬT 1 trong `docs/PLAN.md` mục 1.6 cũ:** Bản `PLAN.md` cũ đề xuất bắt chuỗi class `pf-*`/`pagefly-*`, `gem-*`/`gempages-*`, `shogun-*`. **TUYỆT ĐỐI HỦY BỎ CÁCH LÀM ĐÓ!** `HANDOVER/README.md` (Law 1) quy định cứng: *"No per-store branches, brand/copy/domain fingerprints, or page-builder class-hash recognition in pipeline code."* Mọi detector bắt buộc phải đo bằng cấu trúc DOM/CSS/hình học hộp tổng quát + lưu vào IR + có **counterfactual test** (≥2 giá trị đối chứng).

---

## 2. Cơ Chế Phối Hợp Tự Động: Codex (85%) ↔ AGY CLI (15%)

- **Codex (`gpt-6.3-astra` trên VS Code — 85% Primary Executor):**
  - Trực tiếp đọc code, thiết kế chi tiết từng bước, viết code sản phẩm + unit/Playwright counterfactual tests, chạy `bun run typecheck`, `bun test`, `npm run verify`, tự sửa lỗi (tối đa 2 vòng trên cùng 1 lỗi, tối đa 3 vòng mỗi chặng) và lưu `npm run checkpoint:save <name>`.
- **AGY CLI (`agy` qua `delegate_to_agy.ps1` — 15% Specialist & Independent Auditor):**
  - Codex **TỰ ĐỘNG GỌI AGY** bằng PowerShell theo đúng hướng dẫn tại `C:\Users\PTA\.codex\skills\agy-worker\SKILL.md` trong **đúng 2 trường hợp** (không gọi tràn lan để giữ quota 5 tiếng của AGY):
    1. **Cuối mỗi Giai đoạn lớn (Milestone Diff Audit):** Gọi `delegate_to_agy.ps1 -Model "carbon"` (hoặc `"hydrogen"`) ở chế độ `READ-ONLY` để kiểm toán độc lập `git diff` xem có lọt nhánh per-store (Law 1), thiếu counterfactual test (Law 2), rò rỉ biên serializer, hay vi phạm Architecture D không.
    2. **Khi kẹt bug khó quá 2 vòng tự sửa (Hard-Bug Deep Dive):** Gọi `delegate_to_agy.ps1 -Model "neon"` gửi kèm log lỗi + file liên quan để mổ xẻ root cause.
- **Single-Writer Lock:** Không bao giờ chạy 2 tiến trình cùng ghi file một lúc trên `D:\Codex\@CloneWeb`.

---

## 3. Lộ Trình Thực Thi Tự Động Cho Codex (Chia Theo Giai Đoạn Khép Kín)

> **Quy tắc vận hành cho Codex:**
> 1. Thực thi tuần tự từ **Giai đoạn 0 → Giai đoạn 5**. Ở mỗi giai đoạn: `checkpoint:save` trước khi sửa → viết test đỏ (red test) trước khi vá → viết code tổng quát (Extractor → IR → Renderer) → chạy test & gate xanh 100% → `checkpoint:save` sau khi xong. Không dừng nửa chừng trừ khi gặp lỗi hạ tầng không thể tự gỡ.
> 2. **Cập nhật tiến độ Live trên ổ cứng (`docs/CODEX_PROGRESS.md`):** Ngay khi bắt đầu hoặc hoàn tất bất kỳ mục con nào (`0.1`, `0.2`, `1.1`, ...), phải cập nhật trạng thái `[🔄 ĐANG LÀM]` / `[✅ XONG]` + dòng nhật ký ngắn trong [`docs/CODEX_PROGRESS.md`](./CODEX_PROGRESS.md). Việc này đảm bảo nếu cửa sổ chat đầy context thì phiên mới nối tiếp được ngay không mất dấu, đồng thời giúp Hermes (Telegram) và AGY theo dõi tiến độ thời gian thực ở chế độ Read-Only.

### Giai đoạn 0 — Khóa Baseline & Hoàn Thiện Harness Kiểm Thử Tự Động (`overnight-test.mjs`)
1. **0.1 Kiểm tra Baseline & Tạo mốc an toàn:**
   - Đọc đầy đủ `HANDOVER/README.md`, `AGENTS.md`, `CLAUDE.md` (giữ cặp file này byte-identical và ≤150 dòng), `HANDOVER/rulings/01*`, `02*`, `03*`, `docs/qa/defect-ledger.json`, `handover-data/pages-evidence-stamp-80.json`.
   - Chạy `npm run checkpoint:save pre-master-execution`.
   - Chạy `bun run typecheck` và `bun test tests/` để ghi nhận chính xác số lượng test pass/fail ban đầu. *(Ghi chú: trên nhánh local `auto/overnight-improve`, `BUILD_ID` hiện là `80 · 8976c4b` do `bun run build` đóng dấu theo commit local; không sửa tay `client/src/build-info.ts`).*
2. **0.2 Hoàn thiện `scripts/overnight-test.mjs` nối thật vào Local App `5173` & Bridge `4173`:**
   - Hoàn tất phần code đang viết dở trong `scripts/overnight-test.mjs`: nối `buildFixturePreviewPackage()` và `pushPreviewToBridge()` vào luồng `main()` cho đủ 5 fixtures (`bloom-energy-sticks`, `cloudsole-insoles`, `feetyfirst-cloud-insoles`, `mudwtr-home`, `stepprs-massage`).
   - Sử dụng `scripts/verify-lock.mjs` khi chạm cổng `4173`; nếu `5173` hoặc `4173` chưa bật thì tự dùng in-memory/local runner sạch và đóng toàn bộ browser/process trong `finally`.
   - Bỏ hẳn kiểu sinh file tạm `tmp-screenshot.mjs`; dùng Playwright ESM mở từng gói fixture thật trên bridge, chụp Desktop (`1280×900`) & Mobile (`375×800`), quét ảnh vỡ (`naturalWidth === 0`), `RAW_TEMPLATE_LEAK`, `console.error`, chạy `pixelmatch` so sánh baseline, và xuất báo cáo chuẩn `SHIP_STATUS` vào `docs/overnight-results/OVERNIGHT_TEST_RESULTS.md`.

---

### Giai đoạn 1 — Khóa Tầng Đo Lường: Chống "Đạt Rỗng" & Chống "Lỗi Ma" (Ruling 02 · Q1 & Q2)
1. **1.1 `VerificationCensus` + `runCensusCheck(domain, fn)` (Ruling 02 Q1):**
   - Dựng `VerificationCensus` một lần trước Phase 0 từ `(PinnedSourceCapture ∪ DraftIR.conservationLedger)` — **cấm** lấy mẫu số từ DOM của trang clone đang chạy.
   - Gồm 8 danh sách đích ổn định (`sections`, `rails`, `videos`, `galleries`, `disclosures`, `marquees`, `countdowns`, `stickyBars`) + `pageTextStats`.
   - Bọc runner (~150 LOC): `K = 0 → NOT_APPLICABLE` (không cộng vào `passedChecks`); `K > 0 →` mọi target phải resolve và có diện tích sơn > 0, nếu thiếu → FAIL `TARGET_UNPAINTED_OR_UNPAIRED`. Check cấp trang (`prose width`, `provenance`) phải đạt mẫu đo `≥ ceil(0.50 × khối prose nguồn)`, thiếu → FAIL `DEGENERATE_SAMPLE_POPULATION`.
   - Cài **loại trừ chéo miền** ngay lúc lập census: một subtree nguồn đã bị `countdown` claim thì không được đăng ký làm `marquee` trừ khi track thật sự dịch chuyển ngang `t0 → t1`.
2. **1.2 Cổng `verify:triage` (<60s) + Ma trận 2×2 + Witness Serialization (Ruling 02 Q2):**
   - Cài kiểm tra **Source Physical Plausibility Bound** (clip lá theo ancestor `overflow-x ∈ {hidden, clip, scroll, auto} ∩ [0, W_cap]`; đóng dấu `INSTRUMENT_INVALID_ON_SOURCE` nếu metric thô trên nguồn phi vật lý).
   - Bắt buộc mọi check fail phải xuất mảng **Witness-Tuple 2 phía** `[{witnessId, selector, tag, textPreview40, clippedBox}]` thay vì chỉ in con số đếm trần (`"source 2, clone 1"`).

---

### Giai đoạn 2 — Dứt Điểm Lỗi Mất Nội Dung Khi Serve (`SERVED_ONLY_CONTENT_LOSS` — Ruling 02 · Q3)
1. **2.1 Cài `SlotContentTrace` 4 trạm kiểm soát (`C1_ir → C2_serialized → C3_html → C4_servedDom`):**
   - Nhúng `<script type="application/json" id="csp-stage-trace">` (~1KB) **chỉ vào gói phục vụ kiểm chứng/bridge** (TUYỆT ĐỐI KHÔNG nhúng vào gói `.zip` xuất cho merchant).
   - Đo vector độ dài nội dung của các slot văn bản lặp (FAQ answers, review replies, review cards, accordion bodies) kèm `{buildSha, draftId, captureId, packageSha256}` qua đủ 4 mốc:
     - `C1_ir`: ngay trên `DraftIR` đầu vào `buildServedPackage`.
     - `C2_serialized`: sau validate schema + sanitize richtext OS 2.0 + map Liquid.
     - `C3_html`: parse ngược từ HTML đã lắp ráp.
     - `C4_servedDom`: đo trực tiếp trên DOM served (độ dài text + chiều cao sau khi click mở).
   - Tự động FAIL Phase 0 nếu `min(C1) > 0 && min(C4) === 0`.
2. **2.2 Sửa triệt để lỗi rơi nội dung tại đúng biên mà `SlotContentTrace` chỉ ra + viết Counterfactual Tests:**
   - Giải quyết lớp lỗi đáp án FAQ có trong data nhưng rỗng/ẩn trên served DOM (trường hợp oracle: `Mirel` draft 258, `CushionSocks` draft 262 — kiểm tra lệch tên field `answerHtml` vs `answer`/`body`, sanitizer richtext OS 2.0 lột `<div>`/`<ul>`/`<table>`, hoặc CSS/handler accordion giữ `max-height: 0` / `[hidden]`).
   - Giải quyết lớp lỗi hộp phản hồi review rỗng 9/10 (`Haglyn` draft 263 `REPLY FROM HAGLYN`) và vùng review nhúng sẵn dữ liệu trong trang nguồn nhưng render 0 card (`CushionSocks` draft 262 — nếu nguồn có thẻ review tĩnh/hydrated hợp lệ trong DOM thì bảo toàn đúng, nếu là mount rỗng của app ngoài thì phát `app_slot` placeholder sạch theo đúng luật Tier A, tuyệt đối không để khung tiêu đề rỗng vô nghĩa và không bịa review).

---

### Giai đoạn 3 — Đóng Lỗ Hổng Hình Học & Renderer (`ARCHETYPE_TOPOLOGY_MISMATCH` & `RENDERER_DEFECT` — Ruling 02 · Q4)
1. **3.1 `verifyArchetypeProjectionFit` + Mở rộng `media_story` `compositionMode` (Ruling 02 Q4):**
   - Trước khi sửa, chạy đo 3 bất biến hình học hộp (`B_M` media chính vs `B_T` chữ/CTA chính) trên dữ liệu đã seed trong `app.db` (`Mirel` draft 258, `CushionSocks` draft 262) để xác nhận tỷ lệ Z-Layer Overlay (`overlap(B_M, B_T) ≥ 0.40`, `B_M.w ≥ 0.80·W_cap`) và Empty-Track (1 modality bị chia 2 cột).
   - Cài detector tổng quát `verifyArchetypeProjectionFit` (<5ms, thuần hình học hộp trong `buildDraft`, **0 tên class/theme**) phân loại `T_source.mode ∈ {OVERLAY, PROSE_ONLY, MEDIA_ONLY, SPLIT_2COL, STACK_1COL}`.
   - Mở rộng `media_story` với `compositionMode: "overlay" | "prose_only" | "media_only" | "split" | "stack"`:
     - `overlay`: CSS Grid 1 vùng (media full-bleed + khối chữ đặt phủ theo tọa độ tâm tương đối của `B_T` trong `B_M`), chấm dứt hiện tượng tách Z-layer thành 2 cột hoặc cộng dồn chiều cao tạo mảng trắng 422px–744px.
     - `prose_only` / `media_only`: ép `1fr` đơn cột (`split2Col = null` vô điều kiện), triệt tiêu cột rỗng (`emptyColumnSplits`).
   - Kiểm tra chống phân mảnh quá mức (`over-segmentation`: nguồn 11 sections bị cắt vụn thành 21 sections như trên `CushionSocks`).
2. **3.2 Sửa dứt điểm các lỗi `RENDERER_DEFECT` tổng quát (IR + Counterfactual):**
   - **Main Buy-Box & Layout 2 cột (`Stepprs` draft 259, `Haglyn` draft 263):** Bảo toàn cấu trúc 2 cột desktop của main module và các section `specs`/`testimonials`, chống trôi vị trí nút CTA chính (`ADD TO CART` giữ nguyên hằng số trên mọi bề mặt).
   - **Video Click-to-Play theo Contract B (`Stepprs` draft 259, `Mirel` draft 258, `CushionSocks` draft 262):** Đảm bảo video click-to-play chuyển sang trạng thái phát thực sự khi click mà vẫn giữ **`controls === false` ở mọi trạng thái** (dùng chrome đo từ nguồn, không bật thanh điều khiển mặc định của trình duyệt); sửa lỗi autoplay ambient video bị đóng băng (frozen) trên trang served.
   - **Custom-Liquid Repeater, Tiền tệ & Đồng bộ Variant (`Haglyn` draft 263, `CushionSocks` draft 262):**
     - Bảo toàn các danh sách lặp (`repeatingItems` cho benefits/trustbar), sửa lỗi đánh số thứ tự bước lặp bị kẹt ở `1, 1, 1` thay vì `1, 2, 3` (repeater ordinal loss).
     - Giữ tỷ lệ khung hình `1:1` (`aspect-ratio` / `flex-shrink: 0`) cho avatar chữ cái tròn để không bị kéo dẹt thành hình bầu dục.
     - Định dạng tiền tệ và dòng `"You save ..."` phải đọc đúng currency/locale đo đạc từ nguồn (ví dụ `526.680₫` / `VND`), tuyệt đối không fallback sang `$` + dấu phẩy kiểu Mỹ hay đảo vị trí ký hiệu `₫`.
     - Đồng bộ tức thì nhãn `Color: <Tên>` với đúng biến thể/bundle tier đang active (Default Variant Fidelity + Visible Option Label Readout).
   - **Chuẩn hóa Mobile `380px` (`Stepprs`, `Mirel`, `CushionSocks`, `Haglyn`):**
     - Ngăn thẻ rail card tràn ngang khỏi khung `[0, 380]` (`HORIZONTAL_OVERFLOW_BLOWOUT`).
     - Đảm bảo độ rộng khối chữ `prose ≥ 316px` ở viewport `380px` (loại bỏ padding kép làm chữ bị bóp còn `263px–295px`).
     - Thu gọn chiều cao dự phóng thừa (`dead-space projection`) do `min-height` hoặc `aspect-ratio` desktop cứng không co lại ở mobile.

---

### Giai đoạn 4 — Hoàn Thiện Plugin `countdown` Mẫu Chuẩn & Tối Ưu App UI Control Plane
1. **4.1 Nâng cấp `countdown` thành `ComponentPlugin<CountdownModel>` đầy đủ (`priority 20`):**
   - Thực hiện đúng hợp đồng trong `client/src/modules/registry.ts` và `.agents/skills/countdown-cloning/SKILL.md` (Pass A chấm điểm cấu trúc độc lập class name + Pass B khai thác config/script → Tier 1 scoped custom-liquid tự đếm ngược thật + `localStorage` evergreen, không dùng `setAttribute`).
   - Đảm bảo tương phản màu chữ/nền đo từ computed styles (chặn lỗi đồng hồ đếm ngược chữ trắng trên nền trắng vô hình như ở `CushionSocks`).
   - Viết ≥2 counterfactual tests và đảm bảo `bun run verify:tick` PASS.
2. **4.2 Tinh gọn & chống giật lag cho App UI Control Plane (`client/src/editor.tsx` & `client/src/App.tsx`):**
   - Áp dụng `react-best-practices`: cô lập state nhập liệu của Right Inspector và memoize các vùng độc lập theo đúng 4-zone fixed viewport (`docs/agents/editor-ui-spec.md`) để gõ chữ/kéo slider mượt tức thì, giữ nguyên đồng bộ 2 chiều với Edit Code và tuân thủ tuyệt đối Architecture D (0 in-shell media).

---

### Giai đoạn 5 — Cổng Kiểm Chứng Cuối, AGY 15% Specialist Audit & Gói Bàn Giao Owner
1. **5.1 Chạy Full Gate Chain & Kiểm tra Không Hồi Quy:**
   - Chạy trọn bộ `npm run verify` (bắt buộc toàn bộ unit tests + Playwright gates PASS 100%, không hạ chuẩn bất kỳ gate nào).
   - Kiểm tra `Draft 267` (`Menstrual Heating Pillow` — frozen known-good flow oracle) và `docs/qa/ratchet-locks.json` không có bất kỳ hồi quy nào.
   - Chạy `bun scripts/overnight-test.mjs` để cập nhật bộ ảnh chụp Desktop/Mobile + báo cáo `docs/overnight-results/OVERNIGHT_TEST_RESULTS.md`.
2. **5.2 Gọi AGY CLI (15%) Kiểm Toán Độc Lập Lần Cuối:**
   - Dùng `C:\Users\PTA\.codex\skills\agy-worker\scripts\delegate_to_agy.ps1` (`-Model "carbon"` hoặc `"hydrogen"`) yêu cầu AGY đọc `git diff` đối chiếu với 8 luật bất biến trong `HANDOVER/README.md` và `AGENTS.md`.
   - Nếu AGY phát hiện lỗi logic hoặc vi phạm luật, sửa dứt điểm và chạy lại `npm run verify` cho tới khi xanh 100%.
   - Chạy `npm run checkpoint:save post-master-execution`.
3. **5.3 Báo cáo Ngắn Gọn bằng Tiếng Việt cho Owner (kèm Checklist 3 việc cần Chrome thật của Owner):**
   - Trình bày ngắn gọn kết quả từng Giai đoạn 0–5, danh sách file đã sửa, kết quả `npm run verify`, và hướng dẫn Owner thực hiện 3 bước nghiệm thu cuối trên Chrome thật (`http://127.0.0.1:5173` + Companion + `http://127.0.0.1:4173`):
     1. Dùng Chrome Companion chụp mới 2 trang `FeetyFirst` và `Steppillow` (do bản chụp cũ thiếu trường `viewport` nên bị cổng WS-4 chặn đúng thiết kế).
     2. Chạy lại rebuild & Stage 3 verification trên bộ trang benchmark để xem mắt thường (eye-pass) đối chứng với báo cáo máy.
     3. Chạy 4 bước nghiệm thu Execution Plane của Stamp 80 (Ruling 01) và xuất gói `bun run handover:return` khi Owner chốt duyệt.
