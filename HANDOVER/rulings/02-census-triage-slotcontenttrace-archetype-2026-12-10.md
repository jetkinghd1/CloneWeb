# Phán quyết Gemini — vòng tư vấn 2026-12-10 (hỏi tại thread "Muse", mức Carbon + Cao đã xác nhận ở Bước 0)

Bối cảnh hỏi: mẫu lỗi lặp của tầng kiểm chứng (đạt rỗng, đuổi theo lỗi ma đo lường,
lệch local-vs-served, Mirel 0/13) trên toàn bộ bằng chứng nghiệm thu stamp 75 +
diễn biến Build 76. Gemini trả lời đủ 4 câu trong 1 lượt, mỗi câu chốt 1 phương án.

## Q1 — Chống đạt rỗng: Census-First Target Injection (CHỐT)
- Cấm từng check tự tìm mẫu số từ DOM của clone. Dựng **VerificationCensus** một
  lần trước Phase 0 từ (PinnedSourceCapture ∪ DraftIR.conservationLedger) — không
  bao giờ từ DOM clone đang chạy. 8 danh sách đích theo ID ổn định (sections,
  rails, videos, galleries, disclosures, marquees, countdowns, stickyBars) +
  pageTextStats (số từ hiển thị, số khối prose của nguồn).
- Runner `runCensusCheck(domain, fn)`: K=0 → NOT_APPLICABLE (không vào
  passedChecks); K>0 → lặp từng targetId, resolve node clone, target không có /
  không sơn (diện tích sơn = 0) → FAIL "TARGET_UNPAINTED_OR_UNPAIRED"; PASS khi
  và chỉ khi passedCount === K.
- Check cấp trang (prose width, provenance): mẫu đo ≥ ceil(0.50 × số khối prose
  nguồn), thiếu → FAIL "DEGENERATE_SAMPLE_POPULATION".
- Loại trừ chéo miền ngay khi lập census: một subtree nguồn không được đăng ký 2
  khả năng hành vi xung đột (subtree bị countdown claim thì khỏi marquee trừ khi
  track thật sự trượt ngang t0→t1) — chặn cấu trúc vụ countdown-bị-nuốt-thành-marquee.
- Bác: population floor từng check (false-fail trang 0-marquee hợp lệ; 1 rail
  sống che 2 rail chết) và meta-gate hậu kiểm (không phân biệt được 0 hợp lệ với
  0 thảm hoạ nếu không dựng census). Phản biện mạnh nhất (retrofit ~35 check +
  lỗi census lan khắp nơi) → trả lời: chỉ bọc registry bằng 1 runner ~150 LOC,
  check nhận (node, targetSpec) thay vì tự querySelectorAll.

## Q2 — Thứ tự chẩn đoán: ma trận 2×2 (Mắt × Máy) + verify:triage 60 giây (CHỐT)
- Bác WS0 đo lường chặn đứng mọi việc (thí nghiệm Builds 57–61: đói việc hữu hình
  5 build). Mọi "lỗi ma" trong lịch sử đều là Máy FAIL / Mắt PASS.
- verify:triage chạy TRƯỚC khi viết manifest, gồm:
  1. **Source Physical Plausibility Bound**: clip lá theo ancestor overflow-x
     ∈ {hidden, clip, scroll, auto} ∩ [0, W_cap]; metric thô nào cho x_min < −2,
     x_max > W_cap+2, ρ_source > 1.02, hoặc μ_source ∉ [0.05, 0.95] (trang không
     cuộn ngang) → đóng dấu INSTRUMENT_INVALID_ON_SOURCE, cấm scope sửa
     Renderer/Extractor theo metric đó. (WS-B của Build 76 đã làm đúng phép clip
     này — triage biến nó thành cổng tiền-scope.)
  2. **Witness-Tuple Serialization bắt buộc**: cấm failure dạng đếm trần
     ("source 2, clone 1"); mọi payload fail phải in mảng witness 2 phía
     [{witnessId, selector, tag, textPreview40, clippedBox}]. Đọc witness là thấy
     ngay "Witness #2 = countdown bar" → route sửa về CaptureConservationManifest.
  3. **Luật route 2×2**: Mắt FAIL + Máy FAIL → lỗi sản phẩm, vào thẳng workstream.
     Mắt FAIL + Máy PASS/N-A → lỗi sản phẩm + check mù: sửa sản phẩm + cập nhật
     census/check đỏ-trước-sửa trong CÙNG workstream. Mắt PASS + Máy FAIL → lỗi
     ma đo lường (cách ly): cấm sửa Renderer/Extractor; chỉ sửa Verifier/Manifest
     sau witness dump; chỉ thăng cấp thành lỗi sản phẩm khi vẽ
     sourceClippedBox vs cloneClippedBox trên ảnh chụp served chứng minh delta
     thật vượt dung sai. Mắt PASS + Máy PASS → đóng băng VERIFIED_LOCKED.
- Phản biện (mắt bỏ sót lệch 18–22%) → cách ly không phải bác bỏ: chỉ đòi 1
  witness printout < 60s trước khi đụng Renderer.

## Q3 — Mirel FAQ local-vs-served: SlotContentTrace 4 điểm (CHỐT)
- Lớp cơ chế nghi nhất: **lệch serializer kép / ép kiểu schema** ở biên package
  (local render từ DraftIR trong bộ nhớ; Stage 3 chạy package biên dịch):
  (a) lệch tên field — extractor ghi item.answerHtml, serializer package đọc
  item.answer/settings.body, và safe-default của Build 75 ép thiếu → "" thay vì
  throw; (b) sanitizer richtext OS 2.0 lột wrapper khối không phải <p> (<div>,
  <ul>, <table>) làm rỗng đáp án bọc <div> của Mirel; (c) trần schema/blok cắt
  settings. Lớp 2: lệch artifact cũ / DB (draft row cũ, JSON bị cắt). Lớp 3:
  runtime served-only (boot/reset ép [hidden]/max-height:0 không bind lại toggle).
- Instrumentation chốt: **SlotContentTrace** — nhúng JSON ~1KB
  `<script type="application/json" id="csp-stage-trace">` vào package kiểm chứng
  (KHÔNG vào bản export .zip cho merchant) ghi vector độ dài ký tự của các slot
  nội dung (faqAnswerLengths) + {buildSha, draftId, captureId, packageSha256} ở
  C1_ir (trên đúng object DraftIR đưa vào buildServedPackage), C2_serialized
  (sau validate schema + sanitize + map Liquid), C3_html (parse ngược từ HTML
  đã lắp), C4_servedDom (đo trong iframe Stage 3: độ dài text + chiều cao khi
  bấm mở + sha thấy được). Bảng quyết định: C1 toàn 0 hoặc sha lệch → lệch
  draft/DB; C1>0, C2=0 → schema/sanitizer; C2>0, C3=0 → khóa template; C3>0,
  C4 text=0 → cache bridge/DB hoặc script xóa DOM; C4 text>0, height=0 → CSS /
  handler accordion phía served. Phase 0 tự FAIL khi min(C1)>0 && min(C4)==0.
- Bác offline dual-renderer diff (mù trước lệch DB/cache/bridge).

## Q4 — Mirel 0/13: phân biệt primitive vs archetype + cổng phát hiện lúc phân tích (CHỐT)
- Ba bất biến trên dữ liệu Vault sẵn có, theo từng section (B_M = hộp hợp nhất
  media chính, B_T = hộp hợp nhất chữ/CTA chính):
  (a) **Z-Layer Overlay**: overlap(B_M, B_T) = diện tích giao / min(diện tích)
  ≥ 0.40 (và B_M.w ≥ 0.80·W_cap) mà IR map sang split/stack phẳng → GAP
  archetype đã chứng minh (trải không gian Z thành X/Y: nửa cột rỗng + chiều
  cao cộng dồn 1.6–2×).
  (b) **Empty-track**: section 1 modality (chỉ prose hoặc chỉ media) mà construct
  cấp 2 cột lưới → 1 cột 0 khối lượng → gap archetype/routing, không phải lỗi belt CSS.
  (c) **IR vs render**: IR ghi đúng aspect nguồn (1.00) + occupancy đúng mà DOM
  render ra 0.33 → lỗi primitive đã chứng minh.
  Quy tắc: ≥ 3/13 module rơi (a) hoặc (b) → đóng gap archetype; còn lại sửa
  primitive ở nơi IR khớp topology nguồn.
- Detector tổng quát lúc phân tích: **verifyArchetypeProjectionFit** (< 5ms,
  trong buildDraft ngay sau phân loại construct, thuần hình học hộp — không tên
  class/theme): tính T_source.mode ∈ {OVERLAY, PROSE_ONLY, MEDIA_ONLY,
  SPLIT_2COL, STACK_1COL} từ overlap/xOverlap/yOverlap; dự phóng IR
  (mode_ir, allocatedCols, populatedCols, H_pred); cờ ARCHETYPE_TOPOLOGY_MISMATCH
  khi mode nguồn OVERLAY mà mode_ir ≠ OVERLAY, hoặc populatedCols <
  allocatedCols, hoặc H_pred/sourceBox.h ∉ [0.55, 1.60]; ≥ 3 section (hoặc
  ≥ 25% <main>) hoặc tổng H_pred > 1.40 × chiều cao main nguồn → verdict cấp
  phân tích PAGE_FAMILY_ARCHETYPE_GAP kèm histogram mode thiếu.
- Đóng construct tổng quát (không sinh archetype mới): mở rộng media_story với
  compositionMode: "overlay" | "prose_only" | "media_only" | "split" | "stack"
  chạy theo T_source.mode — overlay = sân khấu CSS Grid 1 vùng (media full-bleed
  + thẻ chữ phủ theo tâm B_T trong B_M), prose_only/media_only = ép 1 track 1fr
  (split2Col = null vô điều kiện).
- Phản biện (dự phóng chiều cao xấp xỉ do wrap chữ) → 2 bất biến rời rạc (a),(b)
  có sai số bằng 0; guard liên tục để rộng [0.55×, 1.60×] / 1.40× toàn trang.

## Áp dụng (Main tổng hợp)
- KHÔNG nhét vào Build 76 (phạm vi đã đóng, đang EXIT). Thành phạm vi **Build 77**
  sau nghiệm thu stamp 76: (1) VerificationCensus + runCensusCheck; (2) cổng
  verify:triage + witness serialization + luật 2×2 — áp NGAY từ khâu viết
  manifest Build 77; (3) SlotContentTrace cho package kiểm chứng (phân xử dứt
  điểm mục FAQ Mirel UNVERIFIED); (4) verifyArchetypeProjectionFit +
  media_story compositionMode — chạy thử 3 bất biến trên dữ liệu Mirel đã lưu
  TRƯỚC để biết 0/13 thuộc phía nào.
