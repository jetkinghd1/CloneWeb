# Clone Studio Companion — tiện ích ghi hành vi trang nguồn

Tiện ích Chrome nhỏ đi kèm Clone Studio Pro. Nó ghi lại **hành vi thật** của trang sản phẩm nguồn ngay trong Chrome của bạn — những thứ bản đọc HTML tĩnh không thấy được vì trang nạp bằng JavaScript:

- mỗi video: có đang chạy không, có tắt tiếng không, có thanh tiến trình / nút âm lượng không, có bắt đầu có tiếng không;
- countdown: có không, chữ số lúc đầu và sau ~1,2 giây (có đếm thật không), định dạng (MM:SS hay HH:MM:SS);
- gallery: số slide, bấm chuyển slide có đổi ảnh không;
- accordion: số mục, số mục đang mở sẵn;
- chuỗi giá trang **đã render** + ký hiệu tiền tệ + định dạng (dấu nghìn, số lẻ, ký hiệu trước/sau);
- có dải chữ chạy (marquee) không.

Kết quả gọi là **Source Behavior Manifest**. App dùng nó để đối chiếu hành vi bản clone với trang nguồn (các mục "Parity" trong ngăn Kiểm chứng). Chưa có manifest thì các mục đó ghi rõ **"chưa kiểm chứng được"** — app không đoán thay.

## Cách cài (làm 1 lần)

1. Mở Chrome, gõ vào thanh địa chỉ: `chrome://extensions`
2. Bật **Developer mode** (công tắc ở góc trên bên phải).
3. Bấm **Load unpacked** và chọn thư mục `chrome-companion` (thư mục chứa file `manifest.json` này, đã giải nén từ `chrome-companion.zip`).
4. Tiện ích **Clone Studio Companion** hiện trong danh sách. Ghim nó lên thanh công cụ cho tiện (bấm biểu tượng mảnh ghép → ghim).

Cài xong là xong — các lần sau không phải cài lại, trừ khi bạn xoá thư mục đã nạp (đừng xoá thư mục này sau khi nạp).

## Cách dùng

1. Bật sẵn **cầu nối Local Preview v2** (chạy file `Mo-Cau-Noi-Local-Preview.bat` như mọi khi).
2. Mở trang sản phẩm nguồn cần clone trong Chrome, chờ trang nạp xong (video/countdown đã chạy).
3. Bấm biểu tượng **Clone Studio Companion** → **"Ghi lại hành vi trang này"**. Việc đo mất khoảng 2 giây (phải chờ để biết countdown có đếm thật không).
4. Popup báo "✓ Đã gửi về cầu nối" là đạt. Sau đó, khi bạn phân tích (hoặc mở lại bản clone của) đúng trang đó trong Clone Studio Pro và chạy **Kiểm chứng qua cầu nối**, app sẽ tự nhận manifest này và đối chiếu hành vi.

## Nếu cầu nối chưa chạy

Popup vẫn ghi lại được hành vi nhưng không gửi đi được — nó sẽ báo rõ và cho bạn **tải file manifest (.json)** để giữ. Cách chuẩn vẫn là: bật cầu nối rồi bấm ghi lại lần nữa.

## An toàn

- Tiện ích chỉ đo khi bạn bấm nút; không tự chạy nền, không theo dõi duyệt web.
- Dữ liệu chỉ gửi tới `127.0.0.1:4173` — cầu nối trên chính máy của bạn. Không gửi đi nơi nào khác.
- Không đọc cookie, mật khẩu hay nội dung cá nhân: chỉ đo các phần tử công khai của trang (video, đồng hồ, gallery, accordion, giá).
