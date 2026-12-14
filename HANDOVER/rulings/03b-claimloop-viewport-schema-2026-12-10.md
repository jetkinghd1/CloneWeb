# Phán quyết Gemini — lượt hỏi nốt 2026-12-10 ~14:51 (claim loop, viewport escape, schema gói Codex)

Hỏi tại thread "Muse". Bước 0: bộ chọn đã TỤT về "Tự động" khi mở lại tab
(mức đặt không giữ qua các lượt) — đã đặt lại Carbon + Cao và xác nhận hiển thị
"Carbon Cao" TRƯỚC khi gửi. Sau khi nhận trả lời, thanh soạn lại hiện "Tự động"
— không khẳng định được mức giữ sau lượt; trạng thái trước-gửi là đúng mức cao nhất.

## Q1 — Claim loop: Self-Healing In-Tab Loop + Leader Election & Watchdog (CHỐT a)
- Giữ polling trong tab nhưng: controller gắn ở APP ROOT (không nằm trong
  route/view bị unmount khi đổi màn hình); mọi vòng claim + run bọc
  try/catch/finally — exception ở run #2 không bao giờ thoát khỏi loop. Đây là
  gốc bất đối xứng capture-vs-verification: capture nhanh/tách rời, verification
  chạy việc dài trong tab nên 1 rejection không guard là kẹt loop mà presence
  vẫn sống.
- Leader election liên tab: BroadcastChannel + localStorage lease
  {holderTabId, machineId, leaseUntilMs, lastLoopTickMs}, renew 10s, TTL 45s.
  Watchdog timer riêng mỗi 30s: now − lastLoopTickMs > 35s (hoặc tab visible +
  idle trong khi còn job queued) → ép takeover / re-arm claim ngay — stall
  phát hiện + phục hồi trong ≤ 1 chu kỳ 30s.
- Bác server push (server không biết tab nào chạm được bridge 127.0.0.1) và
  server lease (race hết hạn với run dài + vẫn cần self-heal phía client).
- Test: mô phỏng uncaught error/hang ở run #2 trên 2 tab (A leader, B standby,
  2 machine label) → B hoặc watchdog phục hồi ≤ 35s, claim job #3,
  claim_loop_silent không kích hoạt.

## Q2 — Viewport escape: iframe cố định + cổng admission cứng (CHỐT c+a)
- Mọi đường vào của run Stage-3 (mọi tab/máy, Phase 1 + Phase 2) mount clone
  trong same-origin <iframe> size explicit theo capturedViewport (single entry
  Stage3ViewportFrame; min/max-width khoá = targetWidth; host ngoài
  overflow:auto) — host 2560px về cấu trúc không đổi được viewport trong.
- Admission gate TRƯỚC check #1: đọc iframe.contentWindow.innerWidth; lệch
  target > 2px → abort RUN với status INFRA_ABORTED, code
  VIEWPORT_LOCK_MISMATCH {expected, actual, hostInnerWidth} — sự kiện hạ tầng,
  không bao giờ thành dữ liệu/verdict hình học.
- Bác scaling theo tỉ lệ (bóp méo responsive, che bug thật). Lock cũ bypass vì
  có entry path render full-bleed ngoài iframe nên kế thừa bề rộng host.

## Q3 — Schema gói evidence cho Codex: PageEvidenceRecord + CrossPageTriageSummary
- Mỗi trang ~25 field: pageId, url, isBenchmark; capture{captureId, capturedAt,
  viewport{w,h,dsf}, machineId, status}; draft{draftId, buildStamp, archetype,
  sectionCount, conservation{status, droppedUnits, unresolvedUnits},
  packageBuild{status, errorCode}}; topologyInvariants{zLayerOverlapSections,
  emptyColumnSplits, heightProjectionRatio}; verification{runStatus,
  failureClass ∈ NONE|CONSERVATION_DROP|ARCHETYPE_TOPOLOGY_MISMATCH|
  VIEWPORT_ESCAPE|CLAIM_LOOP_STALL|SERVED_ONLY_CONTENT_LOSS|RENDERER_DEFECT,
  geometryScore, mobile380Status, eyeVerdict, arbitration ∈ CONFIRMED_DEFECT|
  MEASUREMENT_ARTIFACT|SERVED_ONLY_DIVERGENCE|FROZEN_PASS|UNRESOLVED_PLANE,
  keyEvidence 1 dòng}.
- Bảng tổng hợp theo failureClass × arbitration, thứ tự vòng sửa:
  P1 UNRESOLVED_PLANE (claim stall / viewport escape — dọn trước để các run
  sau không mù) → P2 SERVED_ONLY_CONTENT_LOSS → P3 CONSERVATION_DROP /
  ARCHETYPE_TOPOLOGY_MISMATCH → P4 RENDERER_DEFECT → P5 MEASUREMENT_ARTIFACT
  (cách ly khỏi sửa renderer, chỉ sửa tầng đo).
- Record là INDEX gọn; captureId/draftId trỏ tới file Vault/report khi cần đào sâu.
- Gemini ngỏ ý soạn sẵn index + starter prompt cho gói 15 trang — user chưa nhận.
