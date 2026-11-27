# Cầu nối Local Preview (Local Preview Bridge)

Cầu nối này giúp Muse xem trực quan bản clone của bạn ngay trong Chrome, dù app Clone Studio Pro (trên muse.ai) bị tiện ích mở rộng chặn trong Chrome của bạn.

## Cách chạy

1. Nhấp đúp file **`Mo-Cau-Noi-Local-Preview.bat`** trong thư mục này.
2. Một cửa sổ đen hiện ra với dòng: *"Cau noi Local Preview dang chay o http://127.0.0.1:4173"* — **để nguyên cửa sổ đó** trong lúc dùng.
3. Trong trình sửa trực quan của Clone Studio Pro, mở menu **"…"** ở thanh trên cùng và bấm **"Mở Local Preview (1 click)"**.
4. Một tab mới tự mở trong trình duyệt tại `http://127.0.0.1:4173/` hiển thị đúng bản clone bạn đang sửa (kể cả thay đổi chưa lưu). Muse sẽ xem và đối chiếu trong tab đó.

## Nó làm gì

- Chạy một máy chủ HTTP nhỏ **chỉ trên máy của bạn**, tại địa chỉ `http://127.0.0.1:4173` (không máy nào khác truy cập được — địa chỉ 127.0.0.1 là nội bộ máy).
- Khi bạn bấm "Mở Local Preview (1 click)" trong app, app gửi các file của bản xem (index.html + thư mục blobs/ chứa ảnh và video thật) xuống cầu nối.
- Cầu nối lưu các file vào `%LOCALAPPDATA%\CloneStudioPreview\current\`, phục vụ lại qua HTTP (nên đường dẫn tương đối `./blobs/…` và video tự chạy đều hoạt động như trang thật) và tự mở tab trong trình duyệt mặc định.
- Mỗi lần bấm nút, bản xem cũ trong thư mục trên bị thay bằng bản mới nhất.

## Cách tắt

Đóng cửa sổ đen của cầu nối là xong. Không có gì được cài vào máy, không chạy ngầm sau khi đóng.

## Ghi chú Windows

- **SmartScreen**: lần đầu chạy file .bat tải từ internet, Windows có thể hiện cảnh báo *"Windows protected your PC"* → bấm **More info** → **Run anyway**. Đây là cảnh báo mặc định cho mọi file script chưa có chữ ký số.
- **Execution Policy**: file .bat đã tự chạy PowerShell với `-ExecutionPolicy Bypass` cho riêng lần chạy này — không thay đổi cài đặt hệ thống, không cần quyền Admin.
- **Cổng 4173 bị chiếm / lỗi mở cổng**: nếu cửa sổ báo không mở được cổng, thường là cầu nối đang chạy sẵn ở một cửa sổ khác (đóng bớt một cái). Trường hợp hiếm khi Windows đòi quyền nghe ở địa chỉ này, thông báo trong cửa sổ có sẵn dòng lệnh `netsh http add urlacl ...` để chạy một lần trong CMD (Admin).
- Nếu cầu nối chưa chạy mà bạn bấm nút trong app, app sẽ tự tải bản **Local Preview (.zip)** thay thế và hiện thông báo nhắc chạy file .bat này.

## An toàn

- Chỉ nghe ở `127.0.0.1` — mạng ngoài không chạm tới được.
- Từ chối file có đường dẫn chứa `..` (không ghi ra ngoài thư mục lưu bản xem) và từ chối gói gửi lớn hơn ~200MB.
- Không gửi dữ liệu đi đâu cả: toàn bộ trao đổi diễn ra giữa trình duyệt và cầu nối trên cùng một máy.
