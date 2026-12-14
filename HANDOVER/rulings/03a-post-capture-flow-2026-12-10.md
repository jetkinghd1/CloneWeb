# Phán quyết Gemini — lỗi flow sau capture (Voralu DROPPED capability_marquee) — 2026-12-10 ~14:46

Hỏi tại thread "Muse", Bước 0 xác nhận Carbon + Cao (cao nhất). User lệnh:
hỏi xong SỬA LUÔN — thành vòng sửa nóng, publish là stamp 77.

## Q1 — Hợp đồng conservation cho capability: Two-Stage Emission-or-Unresolved (CHỐT c)
- Bất biến đủ-bằng-chứng: unit U đủ bằng chứng khi witness trong manifest có CẢ
  (1) grounding không gian/DOM: bbox ≠ 0 hoặc anchor section/container đã bound
  + tag capability hoặc tín hiệu track nhiều item / timer / media; VÀ
  (2) payload render được: marquee ≥ 2 strip item lặp/cuộn hoặc track liên tục
  hợp lệ; countdown có deadline/duration hợp lệ hoặc tick trực tiếp; video có
  media source/poster hợp lệ.
- Đủ bằng chứng mà assembler không phát → HARD FAIL với diagnostic cụ thể theo
  capability (không bao giờ drop lặng lẽ — giữ răng của gate).
- Không đủ (wrapper rỗng 0 item, 1 text node không lặp, fragment không neo) →
  UNRESOLVED + reason có cấu trúc (INSUFFICIENT_ITEMS /
  MISSING_MEDIA_OR_TIMING / UNANCHORED_FRAGMENT), loại khỏi phát xạ, hiện đúng
  lý do cho owner — không crash chung chung.
- Bác (a) emission guarantee thuần (tổng hợp construct rác từ mảnh DOM nhiễu;
  lỗi vẫn chung chung khi synthesis throw) và (b) split ledger hạ warning
  (mất răng, che regression thật). Phản biện "UNRESOLVED thành lỗ hổng lười"
  → đáp: sufficiency gắn vào RAW manifest witness (capture thô có items/text/
  timing hợp lệ thì bất biến buộc emission hoặc hard-fail — extractor không
  trốn được sau nhãn UNRESOLVED).

## Q2 — Tầng sửa: Extractor Capability Pass + Assembler Manifest-Evidence Synthesis
- Không chỉ coverage inventory (vụ announcement là placement; vụ này là
  discovery/emission bỏ lỡ dạng trang).
- (i) Extractor: chuẩn hoá phát hiện marquee theo tín hiệu hành vi/cấu trúc
  (track children lặp/clone, animation ticker ngang, cấu trúc scroll-track,
  token text/item) — không tên theme/URL.
- (ii) Assembler: manifest đủ bằng chứng marquee mà section matching trả 0
  marquee block → tổng hợp standard marquee construct từ normalized manifest
  items, neo vào section/zone gần nhất.
- (iii) Coverage hook chỉ khi capability nằm trong wrapper ngoài vùng quét.
- Test: oracle Voralu thật (marquee EMITTED, draft thành công, flow tới
  Logo → màu); phản thực: capture tổng hợp trang lạ marquee trong custom
  wrapper 3 item riêng → EMITTED; capture 2: single-span rỗng → UNRESOLVED
  INSUFFICIENT_ITEMS, không crash.

## Q3 — Flow sau capture: state machine theo pha + tự nối tiếp
- Pha: CAPTURING → BUILDING_DRAFT → READY_FOR_WIZARD | FAILED_WITH_REASON.
- CAPTURING hiện tiến trình trung tính; CAPTURE_REQUIRED chỉ là precondition
  trước khi capture bắt đầu, KHÔNG BAO GIỜ là lỗi đỏ khi capture đang chạy.
- Capture hạ cánh → tự kích hoạt build draft → BUILDING_DRAFT; thành công →
  READY_FOR_WIZARD, mở luôn bước wizard (Logo → màu) với draftId preload.
- Thất bại bất kỳ pha nào → thẻ khôi phục với {stage, code, message, unitIds,
  captureId, draftId} cụ thể + hành động (Retry Build / Inspect Capture /
  Paste Another URL) — không dead-end "Something went wrong".
- Test: state-transition (không lỗi CAPTURE_REQUIRED khi đang capture; build
  tự chạy khi capture xong; UI tự sang wizard) + failure-recovery (ép drop
  marquee → hiện lý do cụ thể + Retry chạy lại sạch).
