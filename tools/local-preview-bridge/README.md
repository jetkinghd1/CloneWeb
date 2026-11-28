# Cầu nối Local Preview (Local Preview Bridge) — v2

Cầu nối này giúp Muse xem trực quan bản clone của bạn ngay trong Chrome, dù app Clone Studio Pro (trên muse.ai) bị tiện ích mở rộng chặn trong Chrome của bạn. **Bản v2** thêm hai việc: **kiểm chứng tự động** (app gửi bản clone kèm một "đầu dò" đo lường; Chrome của bạn mở trang, đầu dò tự đo ảnh/video/đồng hồ/gallery/accordion rồi gửi kết quả về cho app) và **tiếp nhận Source Behavior Manifest** từ tiện ích Chrome Companion.

## Cách chạy

1. Nhấp đúp file **`Mo-Cau-Noi-Local-Preview.bat`** trong thư mục này.
2. Một cửa sổ đen hiện ra với dòng: *"Cau noi Local Preview v2 dang chay o http://127.0.0.1:4173"* — **để nguyên cửa sổ đó** trong lúc dùng.
3. Trong trình sửa trực quan của Clone Studio Pro, mở menu **"…"** ở thanh trên cùng và bấm **"Mở Local Preview (1 click)"** để xem bản clone, hoặc **"Kiểm chứng qua cầu nối"** để app tự đo bản clone ngay trong Chrome của bạn.
4. Với kiểm chứng: một tab mới tự mở tại `http://127.0.0.1:4173/verify/…`, trang hiện dòng *"Kiểm chứng tự động: đã đo xong…"* ở góc dưới — kết quả đã về app, xem trong ngăn **Kiểm chứng** của trình sửa. Đừng đóng tab kiểm chứng trước khi dòng đó hiện.

## Nó làm gì

- Chạy một máy chủ HTTP nhỏ **chỉ trên máy của bạn**, tại địa chỉ `http://127.0.0.1:4173` (không máy nào khác truy cập được — địa chỉ 127.0.0.1 là nội bộ máy).
- Khi bạn bấm "Mở Local Preview (1 click)", app gửi các file của bản xem (index.html + thư mục blobs/ chứa ảnh và video thật) xuống cầu nối; cầu nối lưu vào `%LOCALAPPDATA%\CloneStudioPreview\current\`, phục vụ qua HTTP và tự mở tab.
- Khi chạy **kiểm chứng**, app gửi một gói riêng vào `%LOCALAPPDATA%\CloneStudioPreview\verify\` — bản clone đã được chèn đầu dò đo lường. Đầu dò chạy trong chính trang đó: kiểm tra từng ảnh có nạp được không, video có đang chạy không (đo thời gian phát ở 2 thời điểm), đồng hồ đếm ngược có nhảy số không, bấm chấm gallery / mục accordion có tác dụng không, có lỗi ẩn nào không, giá hiển thị có đúng định dạng không — rồi gửi kết quả đo (telemetry) về cầu nối cho app lấy về. Nếu cầu nối không chạy, app ghi rõ **"chưa kiểm chứng được"** chứ không đoán.
- Khi tiện ích **Chrome Companion** ghi lại hành vi của một trang nguồn, nó cũng gửi kết quả (Source Behavior Manifest) qua cầu nối này; cầu nối lưu vào `%LOCALAPPDATA%\CloneStudioPreview\manifests.json` để app lấy về đối chiếu hành vi bản clone với trang nguồn.
- Mỗi lần bấm nút, bản xem cũ trong thư mục tương ứng bị thay bằng bản mới nhất.

## Cách tắt

Đóng cửa sổ đen của cầu nối là xong. Không có gì được cài vào máy, không chạy ngầm sau khi đóng.

## Ghi chú Windows

- **SmartScreen**: lần đầu chạy file .bat tải từ internet, Windows có thể hiện cảnh báo *"Windows protected your PC"* → bấm **More info** → **Run anyway**. Đây là cảnh báo mặc định cho mọi file script chưa có chữ ký số.
- **Execution Policy**: file .bat đã tự chạy PowerShell với `-ExecutionPolicy Bypass` cho riêng lần chạy này — không thay đổi cài đặt hệ thống, không cần quyền Admin.
- **Cổng 4173 bị chiếm / lỗi mở cổng**: nếu cửa sổ báo không mở được cổng, thường là cầu nối đang chạy sẵn ở một cửa sổ khác (đóng bớt một cái). Trường hợp hiếm khi Windows đòi quyền nghe ở địa chỉ này, thông báo trong cửa sổ có sẵn dòng lệnh `netsh http add urlacl ...` để chạy một lần trong CMD (Admin).
- Nếu cầu nối chưa chạy mà bạn bấm nút trong app, app sẽ tự tải bản **Local Preview (.zip)** thay thế và hiện thông báo nhắc chạy file .bat này.
- **Nâng cấp từ v1**: chỉ cần thay cả thư mục cầu nối bằng bản mới này rồi chạy lại file .bat. Cầu nối v1 vẫn mở được Local Preview, nhưng app sẽ báo các mục kiểm chứng là "chưa kiểm chứng được" cho tới khi bạn dùng v2.

## An toàn

- Chỉ nghe ở `127.0.0.1` — mạng ngoài không chạm tới được.
- Từ chối file có đường dẫn chứa `..` (không ghi ra ngoài thư mục lưu bản xem) và từ chối gói gửi lớn hơn ~200MB.
- Không gửi dữ liệu đi đâu cả: toàn bộ trao đổi diễn ra giữa trình duyệt và cầu nối trên cùng một máy.
