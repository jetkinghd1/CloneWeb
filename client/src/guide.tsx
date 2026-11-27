// Static guidance panels carried over from Clone Studio at the user's
// request: how to attach an exported template in Shopify Admin, and the
// 7-part roadmap for turning this tool into a real paid Shopify app.

import { useState } from "react";

const APP_GUIDE: { title: string; lines: string[] }[] = [
  {
    title: "1. Custom app vs Public app — khác nhau ở đâu",
    lines: [
      "Custom app: làm cho đúng 1 store của bạn, tạo ngay trong Shopify Admin (Settings → Apps and sales channels → Develop apps), không cần xét duyệt, không bán được cho người khác.",
      "Public app: cài được cho nhiều store, phân phối qua Shopify App Store hoặc link riêng, bắt buộc qua vòng review của Shopify và phải có Partner account.",
      "Muốn thu phí người dùng như Blocky thì phải là Public app. Muốn chỉ tự động hoá cho store InsoleAir của bạn thì Custom app là đủ và nhanh hơn nhiều.",
    ],
  },
  {
    title: "2. Chuẩn bị: tài khoản, công cụ, hosting",
    lines: [
      "Shopify Partner account (miễn phí) + Dev Dashboard tại dev.shopify.com để tạo và quản lý app.",
      "Shopify CLI (shopify app init) để scaffold app, chạy dev và deploy extension — đây là cách tạo app hiện hành thay cho Partner Dashboard cũ.",
      "Một dev store miễn phí trong Partner account để cài app thử nghiệm.",
      "Hosting cho backend của app (ví dụ Render, Fly.io, Vercel) vì app phải chạy 24/7 trên server của bạn, kèm database lưu dữ liệu từng store đã cài.",
    ],
  },
  {
    title: "3. Tạo app bằng Shopify CLI — các bước chính",
    lines: [
      "Chạy `shopify app init` để tạo khung app (mặc định React Router + Polaris), điền tên app và chọn template.",
      "Chạy `shopify app dev` để mở tunnel, cài app lên dev store và xem bản nhúng (embedded) ngay trong Admin.",
      "Khai báo quyền truy cập (scopes) trong shopify.app.toml — với app clone trang cần write_themes / read_themes và write_products.",
      "Mỗi lần đổi cấu hình hoặc extension: `shopify app deploy` để phát hành version mới cho app.",
    ],
  },
  {
    title: "4. Kiến trúc của một app trả phí kiểu Blocky",
    lines: [
      "Embedded app: giao diện chạy trong iframe của Shopify Admin (App Bridge + Polaris), người bán thao tác mà không rời Admin.",
      "Theme app extension: app blocks / app embed blocks để chèn module lên theme mà không sửa code theme trực tiếp — đây là cách các app page-builder bám vào trang sản phẩm.",
      "Shopify Functions: viết logic chạy trên hạ tầng Shopify (discount, shipping, checkout) — ví dụ giảm giá bundle chạy thật như các app bundle trả phí.",
      "Webhooks + OAuth: app nhận sự kiện (gỡ cài đặt, đơn hàng mới) và xin quyền truy cập từng store một cách an toàn.",
    ],
  },
  {
    title: "5. Thu phí bằng App Pricing",
    lines: [
      "App Pricing trong Dev Dashboard cho phép đặt gói thuê bao tháng/năm và tính phí theo mức dùng (usage) mà không tự xử lý thanh toán.",
      "Cấu hình gói miễn phí dùng thử (free trial) và gói trả phí theo tier — ví dụ Free / Pro $40/tháng như các app clone.",
      "Shopify tự thu tiền qua hoá đơn của store và chuyển phần của bạn sau khi trừ phí chia sẻ doanh thu của App Store.",
      "App phải kiểm tra gói đang hoạt động (active subscription) trước khi mở tính năng trả phí.",
    ],
  },
  {
    title: "6. Đưa app lên App Store",
    lines: [
      "App phải qua review: đúng chính sách App Store, có trang listing (mô tả, ảnh, video demo), chính sách bảo mật và trang hỗ trợ.",
      "Bắt buộc dùng Billing API / App Pricing chính thức, không thu phí ngoài luồng Shopify.",
      "Sau khi duyệt, app xuất hiện công khai trên App Store và bất kỳ store nào cũng cài được.",
      "Thời gian review thường vài tuần và có thể bị yêu cầu sửa — nên chuẩn bị tài liệu hướng dẫn dùng app từ sớm.",
    ],
  },
  {
    title: "7. Áp dụng: biến Clone Studio Pro thành app $40/tháng",
    lines: [
      "Bước 1: giữ nguyên lõi hiện tại (đọc link → trích xuất → form → xuất template) làm tính năng chính của app.",
      "Bước 2: bọc lõi vào embedded app bằng Shopify CLI, xin scope write_themes để app tự tạo template lên theme của store thay vì xuất file thủ công.",
      "Bước 3: thêm theme app extension cho các phần cần chạy thật trên storefront (cart drawer, bundle discount bằng Shopify Functions).",
      "Bước 4: đặt App Pricing 2 gói — Free (clone 1 trang) và Pro $40/tháng (clone không giới hạn) — rồi nộp review lên App Store.",
    ],
  },
];

export function ShopifyAppGuide() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <div className="space-y-2">
      {APP_GUIDE.map((item, i) => {
        const isOpen = open === i;
        return (
          <div
            key={item.title}
            className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface-alt)]"
          >
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : i)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left font-bold text-[var(--text)]"
            >
              <span>{item.title}</span>
              <span aria-hidden className="text-[var(--accent-strong)]">
                {isOpen ? "−" : "+"}
              </span>
            </button>
            {isOpen && (
              <ul className="list-disc space-y-1.5 px-5 pb-4 pl-9 text-sm leading-relaxed text-[var(--dim)]">
                {item.lines.map((line) => (
                  <li key={line.slice(0, 32)}>{line}</li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function AttachSteps({ fileName }: { fileName: string }) {
  const steps = [
    "Nếu sản phẩm bán qua DSers: import sản phẩm từ link AliExpress (ô nguồn hàng ở mục 01 của app) vào Shopify bằng DSers trước — template chỉ là bố cục, sản phẩm phải có sẵn trong store.",
    "Trong Shopify Admin: Online Store → Themes → nút ⋯ ở theme muốn gắn → Edit code.",
    `Vào thư mục Templates → Add a new template → tạo file tên ${fileName} (loại product, định dạng JSON) rồi dán toàn bộ nội dung file đã tải vào, Save.`,
    "Vào Products → mở sản phẩm → mục Theme template ở cột phải → chọn đúng template vừa tạo → Save.",
    "Mở trang sản phẩm trên storefront để kiểm tra; ảnh/video thay vào các vị trí khung chờ ảnh / khung chờ video (ô màu trơn trong template) bằng cách sửa section tương ứng trong Theme Editor.",
    "Nhanh hơn: gửi file JSON cho Muse, Muse gắn qua connector lên bản sao theme và gửi link preview để bạn duyệt trước khi publish.",
  ];
  return (
    <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-[var(--dim)]">
      {steps.map((s) => (
        <li key={s.slice(0, 28)}>{s}</li>
      ))}
    </ol>
  );
}
