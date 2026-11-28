# Clone Studio Companion — tiện ích ghi hành vi trang nguồn

Tiện ích Chrome nhỏ đi kèm Clone Studio Pro. Nó ghi lại **hành vi thật** của trang sản phẩm nguồn ngay trong Chrome của bạn — những thứ bản đọc HTML tĩnh không thấy được vì trang nạp bằng JavaScript:

- mỗi video: có đang chạy không, có tắt tiếng không, có thanh tiến trình / nút âm lượng không, có bắt đầu có tiếng không;
- countdown: có không, chữ số lúc đầu và sau ~1,2 giây (có đếm thật không), định dạng (MM:SS hay HH:MM:SS);
- gallery: số slide, bấm chuyển slide có đổi ảnh không;
- accordion: số mục, số mục đang mở sẵn;
- chuỗi giá trang **đã render** + ký hiệu tiền tệ + định dạng (dấu nghìn, số lẻ, ký hiệu trước/sau);
- có dải chữ chạy (marquee) không.

Kết quả gọi là **Source Behavior Manifest**. App dùng nó để đối chiếu hành vi bản clone với trang nguồn (các mục "Parity" trong ngăn Kiểm chứng). Chưa có manifest thì các mục đó ghi rõ **"chưa kiểm chứng được"** — app không đoán thay.

## Vai trò mới từ bản 1.1.0 — kênh vận chuyển cho app

App Clone Studio Pro chạy trong vỏ muse.ai, và chính sách bảo mật (CSP) của vỏ **chặn đứng mọi lời gọi từ trang app xuống cầu nối** trên máy bạn — lời gọi không hề ra khỏi trang, nên bản kiểm chứng không tới được cầu nối dù cầu nối đang chạy. Từ bản 1.1.0, Companion kiêm luôn **kênh vận chuyển**: trang app nhờ tiện ích (qua một script chuyển tin chỉ chạy trên trang muse.ai), phần chạy nền của tiện ích gọi cầu nối thay — nó nằm ngoài CSP của trang và chỉ được phép gọi đúng địa chỉ cầu nối `127.0.0.1:4173`, với một **bộ lệnh cố định** (kiểm tra cầu nối, lấy/gửi manifest, lấy kết quả đo, nạp gói kiểm chứng theo từng phần nhỏ). Không có lệnh "gọi địa chỉ bất kỳ" — tiện ích không thể bị lạm dụng để gọi đi nơi khác.

Nhờ kênh này, các nút **Kiểm chứng qua cầu nối** và **Mở Local Preview (1 click)** trong app mới hoạt động được. Chưa cài Companion (hoặc còn bản cũ) thì app sẽ báo rõ lý do "không thấy Companion" thay vì đoán cầu nối chưa chạy.

## Cập nhật lên bản 1.1.0 (nếu bạn đã cài bản cũ)

1. Giải nén `chrome-companion.zip` mới, **thay toàn bộ nội dung** thư mục `chrome-companion` bạn đã nạp trước đó bằng các file mới (thêm 2 file mới: `sw.js` và `relay.js`).
2. Mở `chrome://extensions`, tìm thẻ **Clone Studio Companion**, bấm nút **tải lại** (biểu tượng ↻) trên thẻ đó.
3. Xong — số phiên bản trên thẻ phải hiện **1.1.0**.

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

- Phần ghi hành vi chỉ đo khi bạn bấm nút; không theo dõi duyệt web.
- Phần vận chuyển chỉ thức dậy khi trang app Clone Studio Pro (trên muse.ai) hoặc popup gọi, và chỉ gọi được cầu nối `127.0.0.1:4173` bằng bộ lệnh cố định — không gọi đi nơi nào khác, không có lệnh gọi địa chỉ tùy ý.
- Dữ liệu chỉ gửi tới `127.0.0.1:4173` — cầu nối trên chính máy của bạn. Không gửi đi nơi nào khác.
- Không đọc cookie, mật khẩu hay nội dung cá nhân: chỉ đo các phần tử công khai của trang (video, đồng hồ, gallery, accordion, giá).
