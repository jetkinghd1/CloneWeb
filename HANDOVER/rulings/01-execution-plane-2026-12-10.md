# Phán quyết Gemini — kiến trúc dứt điểm cho mặt phẳng thực thi tab chủ (2026-12-10 17:15–17:17 +07)

Hỏi ở mức Carbon + tư duy "Cao" (đã kiểm chứng bằng mắt trước khi gửi), thread "Muse", tài khoản Tuan E.
User ra lệnh: hỏi giải quyết dứt điểm → tự duyệt → chạy sửa luôn cho bản sau.
Bối cảnh hỏi: 3 lỗi cùng ngày trên stamp 78 — (1) dán link Aervena: bản nháp 266 lưu xong mà giao diện chờ 5 phút rồi báo sai "chưa lưu"; (2) mở trình sửa kẹt "Đang đẩy bản clone lên cầu nối..." khi kiểm chứng đang chạy cùng tab; (3) job kiểm chứng 160 nhận việc rồi chết im lặng ngay trên bản có vòng nhận việc tự phục hồi, 5 job sau đứng chờ.

## Phán quyết chốt: Phương án A — Máy chủ là nguồn sự thật duy nhất, tab chỉ là tay chân

- **A thắng** (máy chủ giữ toàn bộ trạng thái việc; tab không giữ trạng thái quyền uy, chỉ đọc trạng thái máy chủ và vẽ theo). Mượn duy nhất hai thứ: cầu nối 127.0.0.1:4173 giữ vai trò máy chủ file/canvas không trạng thái (từ C), và bảng chuyển trạng thái thuần đặt phía máy chủ (từ D).
- **B bị loại** (tab nền/worker/headless riêng): tab thứ hai bị bóp/đóng/mất; service worker không có DOM/canvas; headless thêm một vòng đời trình duyệt phải trông. Chỉ dời mối nối chứ không xoá.
- **C bị loại vai trò điều phối** (cầu nối làm bộ điều phối việc): chia quyền giữa daemon local và DB hosted; cầu nối chết là việc đứng im ở chỗ mới. Cầu nối chỉ là host không trạng thái.
- **D bị loại đứng một mình** (giữ hình dạng cũ + thư viện máy trạng thái): hợp thức hoá các mối nối chứ không xoá chúng.
- Phản biện mạnh nhất đã trả lời: máy chủ không chờ một phản hồi HTTP duy nhất và không tin tab giữ việc vô hạn — mọi việc bị chặn bởi thuê ngắn + nhịp tim + mã lần thử (attemptId/leaseToken); tab treo thì thuê hết hạn, máy chủ xếp lại hoặc đóng lỗi có mã, tab khác nhặt tiếp. Tay chân vẫn hỏng được, nhưng không còn nói dối hay khoá cứng trạng thái hệ thống.

## Mô hình trạng thái + ai được ghi

Mỗi luồng một bản ghi phía máy chủ, có `version` đơn điệu + `activeAttemptId`:
- Phân tích: QUEUED → CAPTURING → BUILDING_DRAFT → READY (kèm draftId) | FAILED (kèm errorCode/errorMessage).
- Kiểm chứng: QUEUED → CLAIMED (attemptId, workerSessionId, leaseExpiresAt) → RUNNING → COMPLETED (reportId) | FAILED/EXPIRED.
- Đồng bộ cầu nối của editor: IDLE → PUSHING → READY | FAILED, theo draftId + attemptId.
- **Máy chủ là người ghi duy nhất** được chuyển pha, cấp/thu hồi leaseToken, gắn draftId, ép chuyển trạng thái hợp lệ qua bảng chuyển thuần dùng chung.
- **Tab không bao giờ tự tuyên bố** "hết giờ / lỗi vì im lặng / chưa lưu". Tab chỉ được: xin thuê (claim), gửi nhịp tim (attemptId + leaseToken), nộp complete/reportError kèm attemptId + leaseToken — máy chủ nhận hoặc bỏ qua một cách idempotent.

## Hoàn tất chịu được mất phản hồi

1. Capture vào Vault là máy chủ tự chuyển capture_job + analysis_job → BUILDING_DRAFT → READY/FAILED ngay phía máy chủ, bất kể yêu cầu gốc của trình duyệt có mất hay không.
2. Tab dán link không rẽ nhánh theo giá trị trả về một lần, không chạy bộ đoán hồi phục 48 lượt quét lịch sử; nó theo dõi MỘT điểm trạng thái duy nhất của job (poll 1,5s giãn dần tới 4s, hoặc SSE).
3. Máy chủ báo READY + draftId là tab chuyển thẳng sang wizard Logo → màu; FAILED là hiện ngay errorCode/errorMessage của máy chủ. Không còn chờ 5 phút trong khi bản nháp đã xong.

## Thuê / nhịp tim / thu hồi việc treo

1. Nhận việc = thuê 30 giây + attemptId duy nhất; đang chạy gửi nhịp tim mỗi 8 giây để gia hạn; máy chủ quét: CLAIMED/RUNNING quá hạn thuê → EXPIRED hoặc xếp lại tối đa 2 lần rồi FAILED mã LEASE_EXPIRED_WEDGED.
2. Mỗi bước kiểm chứng có trần thời gian cứng trong tab (AbortController, vd 25s/bước, 90s/việc): bước treo bị huỷ sạch, báo lỗi kèm attemptId, nhả chỗ trong finally.
3. Hàng rào lần thử: tab treo tỉnh dậy sau khi thuê hết hạn bị máy chủ từ chối 409 LEASE_STALE — không chạy trùng, không khoá cổng nhận việc vĩnh viễn.
4. Vòng nhận việc độc lập với điều hướng giao diện, mỗi nhịp try/catch/finally tự phục hồi; việc treo không chặn hàng đợi quá cửa sổ thuê 30s.

## Tách làn tương tác khỏi làn nền

- Làn tương tác (ưu tiên cao): mở bản nháp, chuyển bước wizard, đẩy gói lên cầu nối vẽ canvas — đường riêng, không bao giờ xếp sau kiểm chứng.
- Làn nền (ưu tiên thấp, chạy 1 việc): kiểm chứng.
- User bấm "Mở trình sửa" là làn nền nhường ngay (tạm dừng/huỷ các lượt đọc cầu nối không thiết yếu), đẩy canvas trước; canvas xong thì làn nền tự chạy tiếp.

## Lộ trình di trú 5 bước (mỗi bước publish độc lập được)

1. Trạng thái việc phía máy chủ + hàng rào attemptId: thêm attemptId/leaseExpiresAt/version, điểm đọc trạng thái + nhịp tim/complete ép chuyển hợp lệ, từ chối ghi của lần thử cũ.
2. Hoàn tất phía máy chủ cho luồng dán link + tab theo dõi một điểm trạng thái (thay bộ đoán hồi phục 48 lượt).
3. Thuê 30s + nhịp tim 8s + trần bước AbortController cho kiểm chứng: việc treo nhả hàng đợi trong ≤30s.
4. Tách làn tương tác/nền: đẩy cầu nối của editor ưu tiên cao, chiếm quyền trước kiểm chứng.
5. Xoá máy trạng thái cũ + mẹo hồi phục thừa.

## Xoá bỏ

- Bộ đoán hồi phục dán-link 48 lượt × 5s và mọi logic coi bản ghi running/capturing chưa có draft là lý do giấu bản nháp đã xong hoặc báo "chưa lưu".
- Đồng hồ phía tab tự bịa kết cục lỗi ("hết giờ") độc lập với trạng thái máy chủ.
- Mọi cổng chặn "Mở trình sửa"/đẩy canvas sau một lượt kiểm chứng đang chạy.
- Cờ trạng thái vá víu từng mối nối (banner lỗi CAPTURE_REQUIRED khi đang chụp, bản sao trạng thái việc ở tab).

## Bài kiểm chứng nghiệm thu (chứng minh lớp lỗi đã chết)

Kịch bản luồng chủ đầu-cuối trên app live + Companion + cầu nối:
1. Dán link, làm rơi/trì hoãn phản hồi đầu: việc phải đóng READY + draftId phía máy chủ, tab tự sang wizard Logo → màu, không báo "chưa lưu", không chờ 5 phút.
2. Xong wizard, mở editor (bản A vẽ canvas), xếp 2 việc kiểm chứng.
3. Kiểm chứng 1 đang chạy thì mở bản B: B phải đẩy cầu nối và vẽ ngay, không treo sau kiểm chứng 1.
4. Giả lập treo kiểm chứng 1 (ngừng nhịp tim) + F5/đóng-mở tab giữa chừng: trong ≤35s thuê hết hạn sạch, không chạy trùng, kiểm chứng 2 tự được nhận và hoàn tất có báo cáo, mở lại tab thấy đúng trạng thái máy chủ ngay.
