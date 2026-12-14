# Clone Studio Pro trên Windows

Mở **Start.bat** để chạy Bun, Local Preview và mở Chrome. Ứng dụng dùng http://127.0.0.1:5173 và cầu nối dùng cổng 4173. Cần Bun, Node.js, Git, Chrome và dữ liệu cục bộ app.db cùng thư mục blobs. Giữ nguyên hai phần dữ liệu khi cập nhật.

Trong chrome://extensions, bật Chế độ dành cho nhà phát triển, chọn Tải tiện ích đã giải nén và chọn thư mục tools/chrome-companion. Nếu đã cài từ đúng thư mục, nhấn Tải lại tiện ích rồi làm mới tab ứng dụng. Mở mục Kiểm thử nâng cao để xem trạng thái kết nối.

## Phát triển bằng Codex

Đọc AGENTS.md để biết quy tắc chất lượng. HANDOVER mô tả bản bàn giao cũ. Dùng `bun install --frozen-lockfile`, `bun run build` và `bun run start` từ thư mục gốc. Khởi động lại tiến trình Bun sau khi sửa backend. Start.bat dùng lại dịch vụ đang chạy. Các lỗi khởi động nằm trong local-5173.log và local-4173.log.

Dùng `npm.cmd run verify` trong PowerShell. Cần Chromium của Playwright và ffmpeg trong PATH. Một số kiểm thử lịch sử cần dữ liệu cũ ngoài gói bàn giao. Không chạy lại seed trên dữ liệu đang dùng.

Backend kiểm tra đầu vào và đầu ra với Zod, lưu SQLite và đọc media từ blobs. AI bổ sung hiện tắt. Phân tích URL vẫn cần Internet. Live Preview và bước ghi trang nguồn cần Companion.
