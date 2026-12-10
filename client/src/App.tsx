import {
useCallback,
useEffect,
useRef,
useState,
type ChangeEvent,
type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api } from "./api";
import { AutopilotBar } from "./autopilot";
import { flushReportOutbox } from "./report-outbox";
import { acquireWork } from "./work-arbiter";
import {
MODULES,
addItem,
applyDraft,
blankForm,
defaultModules,
insoleAirSample,
isGalleryImage,
isFreshAnalysisLanding,
verificationJobSupervision,
isUnconfirmedResultError,
layoutSummaryVi,
modulesFromDetected,
normalizeHex,
normalizeUrlForCompare,
parseCaptureFailure,
pollForRecoveredAnalysis,
type CaptureFailure,
recoveryTimeoutMessage,
shouldApplyRunResult,
removeAt,
stepStatusLabel,
type CloneForm,
type Draft, type ModuleState,
  UNKNOWN_ACCENT_HEX,
  confirmMediaSrcFor,
} from "./clone-shared";
import {
  ClaimLoopController,
  CLAIM_LOOP_TICK_MS,
  CLAIM_WATCHDOG_MS,
} from "./claim-loop";
import { type ExportOptions } from "./export";
import { EditorView } from "./editor";
import {
  probeCompanionVersion,
  windowCompanionChannel,
  type AutoVerificationJobRef,
} from "./bridge-transport";
import {
  runSyncCaptureWithWatchdog,
  transferCapturedManifestToVault,
} from "./capture-ingest";
import { fetchBridgeManifest } from "./verification";
import { ImagePicker } from "./image-picker";
import { buildLocalPreviewFiles } from "./shopify-export";
import {
  buildCanvasFiles,
  canvasIdForAnalysis,
  canvasPackageVersion,
  postCanvasState,
  pushCanvasPackage,
} from "./canvas-bridge";

const FIELDS = actionFields<typeof Actions>();

// Build 79: bounds on the claim poll's waits (see poll()).
// The arbiter wait stays under the claim loop's 35s
// staleness threshold so a busy holder never looks like a
// dead leader; the claim call bound keeps a hung request
// from parking the loop (orphan adoption recovers a claim
// that lands late).
const CLAIM_ACQUIRE_WAIT_MS = 25_000;
const CLAIM_CALL_TIMEOUT_MS = 15_000;

const inputCls =
  "min-w-0 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-[15px] text-[var(--text)] placeholder:text-[#5b6672] focus:border-[var(--accent)] focus:outline-none";
const labelCls =
  "mb-1 block text-sm font-semibold text-[var(--dim)]";

function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  // No h-full here: as a direct grid item this box already stretches to
  // the row height, and a percentage height breaks when a Field shares
  // its parent with following siblings (the AliExpress field plus its
  // helper paragraph): the Field then claims the parent's full height —
  // sized including the paragraph — and shoves the paragraph out of the
  // box, so the next field's label renders on top of its last line.
  return (
    <div className="flex min-w-0 flex-col">
      <span className={labelCls}>{label}</span>
      {children}
    </div>
  );
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <Field label={label}>
      <input
        aria-label={label}
        className={inputCls}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

function AreaField({
  label,
  value,
  onChange,
  rows = 3,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
}) {
  return (
    <Field label={label}>
      <textarea
        aria-label={label}
        className={inputCls}
        value={value}
        rows={rows}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

function SectionCard({
  num,
  title,
  children,
}: {
  num: string;
  title: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section
      id={`sec-${num}`}
      aria-label={`${num} ${title}`}
      className="scroll-mt-24 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 text-left"
      >
        <span className="font-display text-lg font-black text-[var(--accent-strong)]">
          {num}
        </span>
        <span className="min-w-0 flex-1 font-display text-lg font-extrabold">
          {title}
        </span>
        <span aria-hidden className="shrink-0 text-[var(--dim)]">
          {open ? "▴" : "▾"}
        </span>
      </button>
      {open && <div className="mt-4">{children}</div>}
    </section>
  );
}

// Confirmation step shown right after a successful analysis, modelled
// on GetBlocky's clone flow ("Step 2 of 3 · Add a product"): instead of
// dropping the user straight into the full editor, the app first shows
// exactly what was pulled from the link — main image + thumbnail strip
// with an "+ Thêm" tile, and the key fields (name, prices, currency,
// brand, short description) — for a quick check. Every control here
// writes into the SAME form state the full editor uses (single source
// of truth): images added/removed here are the clone's gallery media,
// and "Đúng rồi, tiếp tục" advances to wizard step 3
// (brand, logo, colors) over that same state.
function ConfirmStep({
  form,
  partial,
  partialNote,
  onPatch,
  onBack,
  onContinue,
  onClose,
  onAnalyzeAnother,
  onUseSample,
  onBlank,
}: {
  form: CloneForm;
  partial: boolean;
  partialNote: string;
  onPatch: (p: Partial<CloneForm>) => void;
  onBack: () => void;
  onContinue: () => void;
  onClose: () => void;
  onAnalyzeAnother: () => void;
  onUseSample: () => void;
  onBlank: () => void;
}) {
  const [mainIdx, setMainIdx] = useState(0);
  const [addOpen, setAddOpen] = useState(false);
  const [addUrl, setAddUrl] = useState("");
  // ONLY the product's own gallery images appear here — page graphics
  // the analyzer found elsewhere on the sample page (promo banners,
  // section illustrations, reviewer avatars…) never enter this strip;
  // they stay in the clone's media data, out of the product gallery.
  // Entries keep their index into form.images so removing one here
  // removes exactly that image from the shared media list.
  const entries = form.images
    .map((im, i) => ({ im, i }))
    .filter(({ im }) => isGalleryImage(im));
  const pageCount = form.images.length - entries.length;
  const activeIdx =
    entries.length === 0 ? 0 : Math.min(mainIdx, entries.length - 1);
  const main = entries[activeIdx]?.im;

  // Build 63 (WS-G — Gemini ruling 2026-12-08): the step-2
  // check screen exists so the owner can SEE the fetched
  // product is the right one; numbered placeholder boxes
  // defeated that purpose (owner report on an unseen-store clone).
  // Architecture D bans storefront iframes/blob rendering
  // in the shell — it does NOT ban plain img elements in a
  // confirmation UI. The display source is the entry's own
  // HTTPS origin: sourceUrl for mirrored entries (the
  // vault's origin), else the url itself when it is already
  // HTTPS/data. Shopify CDN URLs take a width variant so
  // the grid stays light. Entries with no HTTPS source keep
  // the placeholder tile (local blob tokens cannot render
  // in the shell document).
  const confirmMediaSrc = confirmMediaSrcFor;
  const linkBtnCls =
    "font-semibold text-[var(--accent-strong)] underline-offset-2 hover:underline";

  function addImage() {
    const u = addUrl.trim();
    if (!u) return;
    onPatch({
      images: addItem(form.images, {
        url: u,
        alt: form.productName,
        included: true,
        origin: "gallery" as const,
      }),
    });
    setAddUrl("");
    setAddOpen(false);
  }

  // Upload-from-device (user request, 2026-11-27): the "+ Thêm" panel
  // also takes image files straight from the user's machine. Files go
  // one by one through the uploadGalleryImage action into the app's
  // own blob storage (the same store mirrored analysis media uses)
  // and are appended to the gallery in selection order. Guards mirror
  // the pipeline's per-image cap (8MB) and the supported formats; a
  // rejected file is named in a visible error line — never a silent
  // skip or a broken thumbnail.
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

  function readFileBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => {
        const s = String(r.result ?? "");
        const comma = s.indexOf(",");
        resolve(comma >= 0 ? s.slice(comma + 1) : s);
      };
      r.onerror = () => reject(new Error("read failed"));
      r.readAsDataURL(file);
    });
  }

  async function handleUploadFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    setUploading(true);
    setUploadErrors([]);
    const errors: string[] = [];
    let images = form.images;
    for (const file of files) {
      if (!UPLOAD_TYPES.includes(file.type)) {
        errors.push(
          `File “${file.name}”: không phải file ảnh được hỗ trợ — chỉ nhận JPG, PNG, WebP hoặc GIF.`,
        );
        continue;
      }
      if (file.size > 8_000_000) {
        errors.push(
          `File “${file.name}”: nặng ${(file.size / 1_000_000).toFixed(1)}MB — vượt giới hạn 8MB cho mỗi ảnh, hãy nén hoặc chọn ảnh nhỏ hơn.`,
        );
        continue;
      }
      try {
        const dataBase64 = await readFileBase64(file);
        const res = await api.uploadGalleryImage({
          fileName: file.name,
          contentType: file.type,
          dataBase64,
        });
        images = addItem(images, {
          url: res.url,
          alt:
            file.name.replace(/\.[a-z0-9]+$/i, "").trim() ||
            form.productName,
          included: true,
          origin: "gallery" as const,
        });
      } catch (err) {
        errors.push(
          err instanceof Error && err.message
            ? err.message
            : `File “${file.name}”: tải lên thất bại, hãy thử lại.`,
        );
      }
    }
    if (images !== form.images) onPatch({ images });
    setUploadErrors(errors);
    setUploading(false);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/75 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Bước 2 trên 3: Kiểm tra sản phẩm vừa lấy"
      data-confirm-step
    >
      <div className="my-auto w-full max-w-3xl rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-2xl sm:p-6">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm text-[var(--dim)]">
              Bước 2/3 ·{" "}
              <span className="font-bold text-[var(--text)]">
                Kiểm tra sản phẩm
              </span>
            </p>
            <div
              aria-hidden
              className="mt-2 flex max-w-[180px] gap-1.5"
            >
              <span className="h-1.5 flex-1 rounded-full bg-[var(--accent)]" />
              <span className="h-1.5 flex-1 rounded-full bg-[var(--accent)]" />
              <span className="h-1.5 flex-1 rounded-full bg-[var(--border)]" />
            </div>
          </div>
          <button
            type="button"
            aria-label="Đóng bước kiểm tra sản phẩm"
            onClick={onClose}
            className="flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-xl leading-none text-[var(--dim)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
          >
            ×
          </button>
        </div>
        <h2 className="mt-3 font-display text-2xl font-black leading-tight">
          Kiểm tra sản phẩm vừa lấy
        </h2>
        <p className="mt-1 text-[var(--dim)]">
          Vừa lấy từ link bạn dán. Nếu đúng rồi, cứ tiếp tục — mọi thứ vẫn
          sửa tiếp được trong form ở bước sau.
        </p>

        {partial && (
          <div
            className="mt-3 rounded-lg border border-[#f59e0b] bg-[#241a05] p-3 text-sm"
            role="alert"
          >
            <p className="font-bold text-[#fbbf24]">
              ⚠ Phân tích chưa đầy đủ
            </p>
            {partialNote && (
              <p className="mt-1 text-[var(--dim)]">{partialNote}</p>
            )}
            {(form.stepStatuses ?? []).some((s) => !s.ok) && (
              <ul className="mt-1 space-y-0.5 text-[var(--dim)]">
                {(form.stepStatuses ?? [])
                  .filter((s) => !s.ok)
                  .map((s) => (
                    <li key={s.step}>
                      ✗ {stepStatusLabel(s.step)} — {s.message}
                    </li>
                  ))}
              </ul>
            )}
            <p className="mt-1 text-[var(--dim)]">
              Sản phẩm bên dưới có thể còn thiếu nội dung — kiểm tra kỹ
              trước khi tiếp tục, hoặc quay lại và bấm “Phân tích lại”.
            </p>
          </div>
        )}

        <div className="mt-4 grid gap-5 sm:grid-cols-[250px_minmax(0,1fr)]">
          {/* Media: main image + thumbnail strip with "+ Thêm" tile */}
          <div className="min-w-0">
            <div className="relative overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-alt)]">
              {main && confirmMediaSrc(main, 800) ? (
                <img
                  data-confirm-main
                  data-confirm-media
                  data-main-src={main.url}
                  src={confirmMediaSrc(main, 800)}
                  alt={main.alt || form.productName}
                  className="aspect-square w-full bg-[#232d3d] object-cover"
                />
              ) : main ? (
                <div
                  data-confirm-main
                  data-main-src={main.url}
                  data-shell-media-placeholder
                  role="img"
                  aria-label={main.alt || form.productName}
                  className="flex aspect-square w-full flex-col items-center justify-center gap-1 bg-[#232d3d] text-[#aeb6c2]"
                >
                  <span aria-hidden className="text-3xl">🖼</span>
                  <span className="px-3 text-center text-[11px] leading-tight">
                    Ảnh hiển thị trên canvas cầu nối — shell không
                    render media (Architecture D)
                  </span>
                </div>
              ) : (
                <div
                  data-plain-frame
                  className="aspect-square w-full bg-[#232d3d]"
                />
              )}
              {main && (
                <span className="absolute bottom-2 left-2 rounded-md bg-black/70 px-2 py-0.5 text-[11px] font-bold text-white">
                  Ảnh chính
                </span>
              )}
            </div>
            <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
              {entries.map(({ i }, pos) => (
                <span key={i} className="relative shrink-0">
                  <button
                    type="button"
                    aria-label={`Xem ảnh ${pos + 1} ở bước kiểm tra`}
                    aria-pressed={pos === activeIdx}
                    onClick={() => setMainIdx(pos)}
                    className={`block rounded-md p-0 leading-none ring-2 transition ${
                      pos === activeIdx
                        ? "ring-[var(--accent)]"
                        : "ring-transparent hover:ring-[#5b6672]"
                    }`}
                  >
                    {confirmMediaSrc(entries[pos]?.im, 240) ? (
                      <span className="relative block h-14 w-14 overflow-hidden rounded-md">
                        <img
                          data-confirm-media
                          src={confirmMediaSrc(entries[pos]?.im, 240)}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                        <span
                          aria-hidden
                          className="absolute bottom-0.5 left-0.5 rounded bg-black/70 px-1 text-[10px] font-bold leading-tight text-white"
                        >
                          {pos + 1}
                        </span>
                      </span>
                    ) : (
                      <span
                        aria-hidden
                        data-shell-media-placeholder
                        className="flex h-14 w-14 items-center justify-center rounded-md bg-[#232d3d] text-[13px] font-bold text-[#aeb6c2]"
                      >
                        {pos + 1}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={`Xoá ảnh ${pos + 1} khỏi bản clone`}
                    onClick={() =>
                      onPatch({ images: removeAt(form.images, i) })
                    }
                    className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-sm font-bold leading-none text-[var(--dim)] shadow transition hover:border-[var(--danger)] hover:text-[var(--danger)]"
                  >
                    ×
                  </button>
                </span>
              ))}
              <button
                type="button"
                aria-label="Thêm ảnh bằng link"
                aria-expanded={addOpen}
                onClick={() => setAddOpen((o) => !o)}
                className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-md border border-dashed border-[var(--border)] text-[var(--dim)] transition hover:border-[var(--accent)] hover:text-[var(--accent-strong)]"
              >
                <span aria-hidden className="text-xl leading-none">
                  +
                </span>
                <span className="text-[11px] font-bold">Thêm</span>
              </button>
            </div>
            {addOpen && (
              <div className="mt-2">
                <div className="flex gap-2">
                  <input
                    aria-label="Link ảnh thêm vào bản clone"
                    className={inputCls}
                    value={addUrl}
                    placeholder="Dán link ảnh (https://…) rồi bấm Thêm ảnh"
                    onChange={(e) => setAddUrl(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") addImage();
                    }}
                  />
                  <button
                    type="button"
                    onClick={addImage}
                    className="shrink-0 rounded-lg border border-[var(--border)] px-3 font-semibold hover:border-[var(--accent)]"
                  >
                    Thêm ảnh
                  </button>
                </div>
                <div className="mt-2">
                  <button
                    type="button"
                    aria-label="Tải ảnh từ máy vào gallery sản phẩm"
                    disabled={uploading}
                    onClick={() => fileRef.current?.click()}
                    className="shrink-0 rounded-lg border border-[var(--border)] px-3 font-semibold transition hover:border-[var(--accent)] hover:text-[var(--accent-strong)] disabled:opacity-60"
                  >
                    {uploading ? "Đang tải lên…" : "⬆ Tải ảnh từ máy"}
                  </button>
                  <p className="mt-1 text-xs leading-snug text-[var(--dim)]">
                    Chọn được nhiều ảnh cùng lúc · JPG, PNG, WebP, GIF ·
                    tối đa 8MB mỗi ảnh
                  </p>
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  multiple
                  aria-label="Chọn ảnh từ máy để thêm vào gallery sản phẩm"
                  className="hidden"
                  onChange={handleUploadFiles}
                />
                {uploadErrors.length > 0 && (
                  <ul
                    className="mt-2 space-y-1 text-sm font-semibold text-[var(--danger)]"
                    role="alert"
                  >
                    {uploadErrors.map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
              Đã lấy {entries.length} ảnh gallery sản phẩm ·{" "}
              {form.videos.length} video từ trang mẫu. Dải ảnh này CHỈ
              gồm ảnh trong slider sản phẩm của trang mẫu, đúng thứ tự
              của slider đó.
              {pageCount > 0 &&
                ` Ngoài ra còn ${pageCount} ảnh khác trên trang mẫu (banner khuyến mãi, ảnh minh hoạ các mục, ảnh người review…) — không đưa vào gallery sản phẩm; chúng vẫn được giữ trong dữ liệu bản clone để dùng cho các khung ảnh ở những phần làm lại sau.`}
            </p>
          </div>

          {/* Key fields, editing the same form state */}
          <div className="grid min-w-0 content-start gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <TextField
                label="Tên sản phẩm"
                value={form.productName}
                onChange={(v) => onPatch({ productName: v })}
              />
            </div>
            <TextField
              label="Giá bán"
              value={form.price}
              onChange={(v) => onPatch({ price: v })}
            />
            <TextField
              label="Giá gốc (Compare at)"
              value={form.compareAtPrice}
              onChange={(v) => onPatch({ compareAtPrice: v })}
            />
            <Field label="Tiền tệ">
              <select
                aria-label="Tiền tệ ở bước kiểm tra"
                className={inputCls}
                value={form.currency}
                onChange={(e) => onPatch({ currency: e.target.value })}
              >
                {["USD", "VND", "EUR", "GBP", "AUD", "CAD", "JPY"].map(
                  (c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ),
                )}
              </select>
            </Field>
            <TextField
              label="Thương hiệu"
              value={form.brand}
              onChange={(v) => onPatch({ brand: v })}
            />
            <div className="sm:col-span-2">
              <AreaField
                label="Mô tả ngắn (hiện dưới tên sản phẩm)"
                value={form.tagline}
                onChange={(v) => onPatch({ tagline: v })}
                rows={3}
              />
            </div>
          </div>
        </div>

        <p className="mt-4 text-sm text-[var(--dim)]">
          Không phải sản phẩm này?{" "}
          <button
            type="button"
            className={linkBtnCls}
            onClick={onAnalyzeAnother}
          >
            Phân tích link khác
          </button>
          {" · "}
          <button type="button" className={linkBtnCls} onClick={onUseSample}>
            Dùng mẫu InsoleAir
          </button>
          {" · "}
          <button type="button" className={linkBtnCls} onClick={onBlank}>
            Nhập tay từ đầu
          </button>
        </p>

        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-[var(--border)] pt-4">
          <p className="w-full min-w-0 text-sm text-[var(--dim)] sm:w-auto sm:flex-1">
            Bạn vẫn sửa được mọi thứ ở bước chỉnh sửa sau này.
          </p>
          <button
            type="button"
            onClick={onBack}
            className="rounded-lg border border-[var(--border)] px-4 py-2.5 font-display font-extrabold transition hover:border-[var(--accent)]"
          >
            ← Quay lại
          </button>
          <button
            type="button"
            aria-label="Đúng rồi, tiếp tục chỉnh sửa"
            onClick={onContinue}
            className="btn-primary px-5 py-2.5 font-display font-extrabold text-white"
          >
            Đúng rồi, tiếp tục
          </button>
        </div>
      </div>
    </div>
  );
}

// Curated classic palettes for wizard step 3, in the spirit of
// Blocky's palette cards: a 4-swatch strip, a name, a one-line
// description. Picking one maps onto the form's EXISTING accent
// field only — buttons, price highlights, badges, the slider handle
// and the marquee in both previews and the export all key off
// accentHex already, so a palette re-skins everything with no new
// theming system.
const PALETTES: {
  id: string;
  name: string;
  desc: string;
  swatches: string[];
  accent: string;
}[] = [
  {
    id: "tu-tin",
    name: "Tự tin",
    desc: "Xanh dương chuyên nghiệp — tạo cảm giác tin cậy cho trang bán hàng.",
    swatches: ["#2563EB", "#1D4ED8", "#DBEAFE", "#F8FAFC"],
    accent: "#2563EB",
  },
  {
    id: "tuoi-mat",
    name: "Tươi mát",
    desc: "Tông xanh lá thiên nhiên — hợp sản phẩm sức khoẻ, chăm sóc cơ thể.",
    swatches: ["#16A34A", "#14532D", "#BBF7D0", "#F0FDF4"],
    accent: "#16A34A",
  },
  {
    id: "in-dam",
    name: "In đậm",
    desc: "Đỏ đen tương phản mạnh — nổi bật khuyến mãi và nút mua.",
    swatches: ["#DC2626", "#111111", "#FDE8E8", "#FFFFFF"],
    accent: "#DC2626",
  },
  {
    id: "sang-trong",
    name: "Sang trọng",
    desc: "Ngọc lục bảo và vàng đồng — tông cao cấp, điềm tĩnh.",
    swatches: ["#0F766E", "#D97706", "#CCFBF1", "#FFFBEB"],
    accent: "#0F766E",
  },
  {
    id: "nang-dong",
    name: "Năng động",
    desc: "Hồng đậm và cam — trẻ trung, hợp làm đẹp và thời trang.",
    swatches: ["#BE185D", "#F59E0B", "#FCE7F3", "#FFF7ED"],
    accent: "#BE185D",
  },
  {
    id: "trung-tinh",
    name: "Trung tính",
    desc: "Xám than tối giản — để ảnh sản phẩm tự lên tiếng.",
    swatches: ["#111827", "#4B5563", "#E5E7EB", "#FFFFFF"],
    accent: "#111827",
  },
];

// The 4-swatch strip of the palette pulled from the analyzed page:
// the accent in force when the analysis landed plus the page's own
// product colours, filled out with neutrals. Used when no snapshot
// was captured at analysis time (e.g. the wizard opened by hand).
function deriveSourceSwatches(form: CloneForm): string[] {
  const pool = [
    form.accentHex,
    ...form.colors.map((c) => c.hex),
    "#1C1C1E",
    "#F5F2EE",
    "#FFFFFF",
  ]
    .map((h) => normalizeHex(h, ""))
    .filter((h) => h !== "");
  const out = [...new Set(pool)].slice(0, 4);
  while (out.length < 4) out.push("#FFFFFF");
  return out;
}

// Wizard step 3, modelled on GetBlocky's "Thương hiệu, logo, màu
// sắc": store name, optional logo (header falls back to the name as
// text when there is none), and a palette-card grid whose first card
// is the palette pulled from the source page. Everything writes
// into the same form state the editor uses.
function BrandStep({
  form,
  sourceSwatches,
  onPatch,
  onBack,
  onFinish,
}: {
  form: CloneForm;
  sourceSwatches: string[];
  onPatch: (p: Partial<CloneForm>) => void;
  onBack: () => void;
  onFinish: () => void;
}) {
  const domain = (() => {
    try {
      return new URL(
        /^https?:\/\//i.test(form.sourceUrl)
          ? form.sourceUrl
          : `https://${form.sourceUrl}`,
      ).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();
  const srcSwatches =
    sourceSwatches.length >= 2
      ? sourceSwatches
      : deriveSourceSwatches(form);
  const srcAccent = normalizeHex(srcSwatches[0] ?? "", UNKNOWN_ACCENT_HEX);
  const cards = [
    {
      id: "source",
      name: domain || "Trang mẫu",
      desc: "Lấy cảm hứng từ trang mẫu bạn vừa clone.",
      swatches: srcSwatches,
      accent: srcAccent,
    },
    ...PALETTES,
  ];
  const [selected, setSelected] = useState<string>(() => {
    const cur = normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX);
    if (cur === srcAccent) return "source";
    return PALETTES.find((p) => p.accent === cur)?.id ?? "custom";
  });
  const cardCls = (active: boolean) =>
    `min-w-0 rounded-xl border bg-[var(--surface-alt)] p-2.5 text-left transition ${
      active
        ? "border-[var(--accent)] ring-2 ring-[var(--accent)]"
        : "border-[var(--border)] hover:border-[var(--accent)]"
    }`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/75 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Bước 3 trên 3: Thương hiệu, logo, màu sắc"
      data-brand-step
    >
      <div className="my-auto w-full max-w-3xl rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-2xl sm:p-6">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm text-[var(--dim)]">
              Bước 3/3 ·{" "}
              <span className="font-bold text-[var(--text)]">Thương hiệu</span>
            </p>
            <div aria-hidden className="mt-2 flex max-w-[180px] gap-1.5">
              <span className="h-1.5 flex-1 rounded-full bg-[var(--accent)]" />
              <span className="h-1.5 flex-1 rounded-full bg-[var(--accent)]" />
              <span className="h-1.5 flex-1 rounded-full bg-[var(--accent)]" />
            </div>
          </div>
          <button
            type="button"
            aria-label="Đóng bước thương hiệu"
            onClick={onFinish}
            className="flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-xl leading-none text-[var(--dim)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
          >
            ×
          </button>
        </div>
        <h2 className="mt-3 font-display text-2xl font-black leading-tight">
          Thương hiệu, logo, màu sắc
        </h2>
        <p className="mt-1 text-[var(--dim)]">
          {domain
            ? `Màu sắc được lấy từ ${domain}. `
            : ""}
          Hãy tạo nên phong cách riêng của bạn.
        </p>

        <div className="mt-5">
          <p className="font-display text-base font-extrabold">
            <span className="mr-2 text-[var(--accent-strong)]">1</span>
            Tên cửa hàng
            <span className="ml-2 text-sm font-normal text-[var(--dim)]">
              Tuỳ chọn · được sử dụng trong tiêu đề và văn bản trang của
              bạn
            </span>
          </p>
          <div className="mt-2">
            <TextField
              label="Tên thương hiệu / cửa hàng"
              value={form.brand}
              onChange={(v) => onPatch({ brand: v })}
              placeholder="Để trống nếu không có tên thương hiệu"
            />
          </div>
        </div>

        <div className="mt-5 border-t border-[var(--border)] pt-4">
          <p className="font-display text-base font-extrabold">
            <span className="mr-2 text-[var(--accent-strong)]">2</span>
            Logo
            <span className="ml-2 text-sm font-normal text-[var(--dim)]">
              Tuỳ chọn · nếu không có logo, đầu trang sẽ hiển thị tên cửa
              hàng của bạn dạng chữ
            </span>
          </p>
          <div className="mt-2">
            <ImagePicker
              framePrefix="LOGO"
              label="Logo cửa hàng"
              value={form.logoUrl}
              images={form.images}
              onChange={(v) => onPatch({ logoUrl: v })}
              emptyStatus="Chưa có logo"
            />
          </div>
          <p className="mt-1.5 text-sm text-[var(--dim)]">
            {form.logoUrl.trim()
              ? "Đầu trang của bản clone sẽ hiện logo này."
              : `Chưa có logo — đầu trang sẽ hiện tên “${form.brand.trim() || "cửa hàng"}” dạng chữ.`}
          </p>
        </div>

        <div className="mt-5 border-t border-[var(--border)] pt-4">
          <p className="font-display text-base font-extrabold">
            <span className="mr-2 text-[var(--accent-strong)]">3</span>
            Màu sắc
            <span className="ml-2 text-sm font-normal text-[var(--dim)]">
              Nút bấm, vùng tô sáng, điểm nhấn trên toàn trang
            </span>
          </p>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {domain
              ? `Sử dụng màu sắc từ ${domain} hoặc chọn màu khác.`
              : "Chọn một bảng màu có sẵn hoặc tự chỉnh màu của bạn."}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {cards.map((p) => (
              <button
                key={p.id}
                type="button"
                data-palette-id={p.id}
                data-palette-accent={p.accent}
                aria-pressed={selected === p.id}
                aria-label={`Chọn bảng màu ${p.name}`}
                onClick={() => {
                  setSelected(p.id);
                  onPatch({ accentHex: p.accent });
                }}
                className={cardCls(selected === p.id)}
              >
                <span className="flex overflow-hidden rounded-md border border-[var(--border)]">
                  {p.swatches.map((s, i) => (
                    <span
                      key={i}
                      aria-hidden
                      className="h-8 flex-1"
                      style={{ background: s }}
                    />
                  ))}
                </span>
                <span className="mt-2 block truncate text-sm font-bold">
                  {p.name}
                  {selected === p.id && (
                    <span className="text-[var(--accent-strong)]"> ✓</span>
                  )}
                </span>
                <span className="mt-0.5 block text-xs leading-snug text-[var(--dim)]">
                  {p.desc}
                </span>
              </button>
            ))}
            <button
              type="button"
              data-palette-id="custom"
              aria-pressed={selected === "custom"}
              aria-label="Chọn bảng màu tuỳ chỉnh"
              onClick={() => setSelected("custom")}
              className={cardCls(selected === "custom")}
            >
              <span
                aria-hidden
                className="block h-8 rounded-md border border-[var(--border)]"
                style={{
                  background:
                    "linear-gradient(90deg,#f87171,#facc15,#4ade80,#38bdf8,#a78bfa)",
                }}
              />
              <span className="mt-2 block text-sm font-bold">
                Tùy chỉnh
                {selected === "custom" && (
                  <span className="text-[var(--accent-strong)]"> ✓</span>
                )}
              </span>
              <span className="mt-0.5 block text-xs leading-snug text-[var(--dim)]">
                Chọn bất kỳ màu nào làm màu nhấn.
              </span>
            </button>
          </div>
          {selected === "custom" && (
            <div className="mt-3 flex items-center gap-2">
              <input
                type="color"
                aria-label="Chọn màu nhấn tuỳ chỉnh"
                className="h-10 w-14 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)]"
                value={normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX)}
                onChange={(e) => onPatch({ accentHex: e.target.value })}
              />
              <input
                aria-label="Mã hex màu nhấn tuỳ chỉnh"
                className={`${inputCls} flex-1`}
                value={form.accentHex}
                onChange={(e) => onPatch({ accentHex: e.target.value })}
              />
            </div>
          )}
          <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
            Màu đã chọn áp dụng ngay cho xem trước và file xuất: nút
            mua, giá tô sáng, huy hiệu giảm giá, tay cầm slider
            Before/After và dải chữ chạy đều dùng màu nhấn này.
          </p>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-[var(--border)] pt-4">
          <p className="w-full min-w-0 text-sm text-[var(--dim)] sm:w-auto sm:flex-1">
            Thương hiệu và màu sắc vẫn sửa tiếp được ở mục 01 trong
            trình chỉnh sửa.
          </p>
          <button
            type="button"
            onClick={onBack}
            className="rounded-lg border border-[var(--border)] px-4 py-2.5 font-display font-extrabold transition hover:border-[var(--accent)]"
          >
            ← Quay lại
          </button>
          <button
            type="button"
            aria-label="Vào trình chỉnh sửa"
            onClick={onFinish}
            className="btn-primary px-5 py-2.5 font-display font-extrabold text-white"
          >
            Vào trình chỉnh sửa
          </button>
        </div>
      </div>
    </div>
  );
}


// Typing-effect placeholder for the link frame (Blocky UI
// round, 2026-11-30): sample product links type themselves out
// character by character with a caret, pause, delete, and move
// to the next — the motion Blocky runs in its hero frame. Only
// animates while the field is empty (active); reduced-motion
// users get the first sample as a static placeholder.
const SAMPLE_LINKS = [
  "https://stepprs.com/products/massage",
  "https://gruns.com/products/gruns-daily-gummies",
  "https://spacegoods.com/products/rainbow-dust",
];
function useTypedPlaceholder(active: boolean): string {
  const [text, setText] = useState(SAMPLE_LINKS[0] ?? "");
  useEffect(() => {
    if (!active) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setText(SAMPLE_LINKS[0] ?? "");
      return;
    }
    let link = 0;
    let char = 0;
    let deleting = false;
    let timer = 0;
    const tick = () => {
      const full = SAMPLE_LINKS[link] ?? "";
      if (!deleting) {
        char += 1;
        setText(full.slice(0, char) + "|");
        if (char >= full.length) {
          deleting = true;
          timer = window.setTimeout(tick, 1700);
          return;
        }
        timer = window.setTimeout(tick, 55);
      } else {
        char -= 1;
        setText(full.slice(0, Math.max(0, char)) + "|");
        if (char <= 0) {
          deleting = false;
          link = (link + 1) % SAMPLE_LINKS.length;
          timer = window.setTimeout(tick, 350);
          return;
        }
        timer = window.setTimeout(tick, 25);
      }
    };
    timer = window.setTimeout(tick, 400);
    return () => window.clearTimeout(timer);
  }, [active]);
  return text;
}

// Blocky-style live build checklist (2026-11-30): while an
// analysis runs, the analyzer shows the run's REAL server
// stages as a grouped checklist with a progress percentage —
// the shape Blocky shows while building (groups ticking in
// real time), fed by the analysis job record
// (init → extract → repair_round_n → mirror → save → done)
// instead of a static "please wait" line. Percentages are the
// stage boundaries, never a fabricated creep.
const ANALYSIS_GROUPS = [
  { key: "open", label: "Mở trang" },
  { key: "read", label: "Đọc trang · liệt kê module tìm thấy" },
  { key: "build", label: "Dựng bản clone · đối chiếu với trang gốc" },
  { key: "media", label: "Nạp media về app" },
  { key: "save", label: "Lưu bản clone" },
] as const;

function analysisProgress(stage: string | null | undefined): {
  activeIdx: number;
  pct: number;
  detail: string;
} {
  if (!stage || stage === "init")
    return { activeIdx: 0, pct: 5, detail: "" };
  if (stage === "extract") return { activeIdx: 1, pct: 30, detail: "" };
  const repair = /^repair_round_(\d+)$/.exec(stage);
  if (repair)
    return {
      activeIdx: 2,
      pct: 55,
      detail: `đang tự đối chiếu — vòng ${repair[1]}`,
    };
  if (stage === "mirror") return { activeIdx: 3, pct: 85, detail: "" };
  if (stage === "save") return { activeIdx: 4, pct: 96, detail: "" };
  if (stage === "done") return { activeIdx: 5, pct: 100, detail: "" };
  return { activeIdx: 0, pct: 5, detail: "" };
}

function AnalysisProgressChecklist({
  stage,
}: {
  stage?: string | null;
}) {
  const { activeIdx, pct, detail } = analysisProgress(stage);
  return (
    <div
      className="card-panel mt-3 border border-[var(--border)] bg-[var(--surface-alt)] p-4"
      role="status"
      aria-label={`Đang phân tích — ${pct}%`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-display font-extrabold tracking-tight">
          Đang dựng bản clone…
        </p>
        <p className="font-display text-lg font-black text-[var(--accent-strong)]">
          {pct}%
        </p>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--border)]">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{ width: `${pct}%`, background: "var(--accent-gradient)" }}
        />
      </div>
      <ul className="mt-3 space-y-1.5 text-sm">
        {ANALYSIS_GROUPS.map((g, i) => {
          const done = i < activeIdx;
          const current = i === activeIdx;
          return (
            <li
              key={g.key}
              className={`flex items-center gap-2 ${
                done
                  ? "text-[var(--success)]"
                  : current
                    ? "font-semibold text-[var(--text)]"
                    : "text-[var(--dim)]"
              }`}
            >
              <span
                aria-hidden
                className={
                  done
                    ? "font-bold"
                    : current
                      ? "inline-block h-2 w-2 shrink-0 animate-pulse rounded-full"
                      : ""
                }
                style={
                  current && !done
                    ? { background: "var(--accent-gradient)" }
                    : undefined
                }
              >
                {done ? "✓" : current ? "" : "○"}
              </span>
              {g.label}
              {current && detail && (
                <span className="font-normal text-[var(--dim)]">
                  — {detail}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// One id per analyze run: the server records the run's lifecycle
// under it (analysis_jobs) and late results are applied only while
// their run is still the active one (shouldApplyRunResult).
let analyzeRunCounter = 0;
function createAnalyzeRunId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  analyzeRunCounter += 1;
  return `run-${Date.now()}-${analyzeRunCounter}`;
}


// UI Round P4 (3B): the dashboard groups saved analyses by
// product URL — one card per product, older versions under
// its history toggle. Relative time in plain Vietnamese.
type DashAnalysis = {
  id: number;
  url: string;
  pageTitle: string;
  source: "shopify-json" | "html";
  partial: boolean;
  createdAt: string;
  previewImage: string;
  gateScore: number | null;
};
function groupAnalysesByUrl(list: DashAnalysis[]): { key: string; items: DashAnalysis[] }[] {
  const groups = new Map<string, DashAnalysis[]>();
  for (const a of list) {
    const arr = groups.get(a.url);
    if (arr) arr.push(a);
    else groups.set(a.url, [a]);
  }
  return [...groups.entries()].map(([key, items]) => ({ key, items }));
}
function hostOfUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
function relativeTimeVi(iso: string, now: number): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const mins = Math.max(0, Math.round((now - t) / 60000));
  if (mins < 1) return "vừa xong";
  if (mins < 60) return `${mins} phút trước`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} giờ trước`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} ngày trước`;
  return new Date(iso).toLocaleDateString("vi-VN");
}

export function App() {
  const queryClient = useQueryClient();
  // UI Round P1 originally gated telemetry behind Dev Mode;
  // the AutopilotBar mount is no longer gated (stamp 63 fix —
  // the gate killed the presence heartbeat). See the mount
  // site below.
  const [showTechDetails, setShowTechDetails] = useState(false);
  const [form, setForm] = useState<CloneForm>(() => insoleAirSample());
  const [modules, setModules] = useState<ModuleState[]>(() => defaultModules());
  // The saved project the current form belongs to (an analyses
  // row): set by a fresh analysis, by the recovery poll and by
  // reopening a clone; cleared by the sample/blank presets. The
  // editor's Save snapshots + Version History attach to it.
  const [currentAnalysisId, setCurrentAnalysisId] = useState<number | null>(
    null,
  );
  // Dashboard search over the saved clone projects.
  const [dashQuery, setDashQuery] = useState("");
  // UI Round P4/P3B + B3: grid/list view, per-group menu +
  // history expansion, two-step delete confirm and a per-card
  // delete error (a failed delete must be visible ON the card,
  // not only in a line above the grid).
  const [dashView, setDashView] = useState<"grid" | "list">("grid");
  const [dashMenuFor, setDashMenuFor] = useState<number | null>(null);
  const [dashHistoryFor, setDashHistoryFor] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deleteErrorFor, setDeleteErrorFor] = useState<{ id: number; msg: string } | null>(null);
  const [imgFailedFor, setImgFailedFor] = useState<ReadonlySet<number>>(new Set());
  // Placeholder frames in the previews stay ON — their toggles lived
  // in the removed module panel, so the values are frozen here and
  // preview rendering is unchanged.
  const showImageFrames = true;
  const showVideoFrame = true;
  const [urlInput, setUrlInput] = useState(
    "https://stepprs.com/products/massage",
  );
  const [urlError, setUrlError] = useState("");
  const [analyzeError, setAnalyzeError] = useState("");
  // Build 64 (WS4): the auto-ingestion wait — analyzeUrl
  // refused a URL with no Vault capture and queued a capture
  // job; this card watches the job until the runner settles
  // it READY (then the fresh draft opens by itself) or FAILED.
  const [captureWait, setCaptureWait] = useState<{
    jobId: number;
    url: string;
  } | null>(null);
  // Build 77 (WS-2): the FAILED_WITH_REASON phase — a
  // capture job that settled failed/expired renders as a
  // recovery card with the specific parsed reason and
  // actions (Retry Build / Inspect Capture / Paste
  // Another URL), never a generic dead-end error.
  const [captureFailure, setCaptureFailure] = useState<
    (CaptureFailure & {
      jobId: number;
      url: string;
      captureId: number | null;
    }) | null
  >(null);
  const [captureFailureInspect, setCaptureFailureInspect] =
    useState(false);
  const [captureRetrying, setCaptureRetrying] = useState(false);

  async function retryCaptureBuild() {
    if (!captureFailure || captureRetrying) return;
    setCaptureRetrying(true);
    try {
      const built = await api.buildDraftFromVault({
        url: captureFailure.url,
      });
      const full = await api.getAnalysis({ id: built.id });
      setCaptureFailure(null);
      applyFreshAnalysis(full);
    } catch (e) {
      setCaptureFailure({
        ...captureFailure,
        ...parseCaptureFailure(
          `build_failed: ${e instanceof Error ? e.message : String(e)}`,
        ),
      });
    } finally {
      setCaptureRetrying(false);
    }
  }
  // Recovery state: a full analysis (fetch + extraction) regularly
  // takes longer than the action transport waits for a response, so
  // the call can come back "could not confirm the result" while the
  // server keeps working and DOES save the finished analysis. While
  // recovering, the client polls the history for that saved row and
  // applies it exactly like a normal success instead of failing.
  const [analyzeRecovering, setAnalyzeRecovering] = useState(false);
  // Run token for the recovery poll loop: bumping it cancels any
  // in-flight loop (a new analysis, or the page going away).
  const recoveryRunRef = useRef(0);
  // The runId of the analyze run the UI is currently waiting on:
  // a late success/error from a superseded run is dropped, never
  // applied over the newer run's state.
  const activeRunIdRef = useRef<string | null>(null);
  // Snapshot taken when an analysis starts: the newest saved row id
  // for the same URL, so recovery only accepts a row saved by THIS
  // run (never an older clone of the same page).
  const analyzeBaselineRef = useRef<{ maxId: number; startedAt: number } | null>(
    null,
  );
  const [lastAnalysis, setLastAnalysis] = useState<{
    pageTitle: string;
    source: string;
    filled: number;
    detected: number;
    images: number;
    galleryImages: number;
    pageImages: number;
    videos: number;
    layoutSummary: string;
    partial: boolean;
    partialNote: string;
    diff: {
      rounds: number;
      score: number;
      items: { level: "critical" | "warning"; code: string; module: string; message: string }[];
    };
    flags: { field: string; term: string; kind: "brand" | "email" }[];
    unmapped: string[];
    tokens: {
      background: string;
      buttonColor: string;
      accentColor: string;
      fontFamily: string;
      buttonRadius: number;
    };
    mirroredCount: number;
    mirrorFailedCount: number;
    steps: { step: string; ok: boolean; message: string }[];
  } | null>(null);
  const [historyError, setHistoryError] = useState("");
  // Lối A: the form's live preview lives on the bridge canvas
  // tab now (the in-app host retired — the shell refuses ./blobs
  // loads in this document). This state reports the last
  // open-canvas push from the form.
  const [formCanvas, setFormCanvas] = useState<{
    status: "idle" | "pushing" | "ok" | "error";
    msg?: string;
  }>({ status: "idle" });
  // Visual editor ("✎ Sửa trực quan"): the full-page preview as a
  // clickable canvas with a per-module settings panel — an additional
  // view over the same form + modules state, not a separate draft.
  const [showEditor, setShowEditor] = useState(false);
  // UI Round P5: the Store Settings form (section 01) lives in a
  // right-side drawer, opened from the top nav (Home) and the
  // editor top bar — Home's main flow stays dashboard-only.
  const [showStoreSettings, setShowStoreSettings] = useState(false);
  // The 3-step clone wizard (Blocky-style): after a fresh analysis
  // succeeds, step 2 (product confirmation) opens over the already
  // filled form, then step 3 (brand, logo, colors); the primary
  // button on step 3 lands in the full editor. 0 = wizard closed.
  // Reopening a saved analysis or auto-loading on open does NOT open
  // the wizard — only the explicit "Phân tích trang" action does.
  const [wizardStep, setWizardStep] = useState<0 | 2 | 3>(0);
  // Swatch strip of the palette pulled from the analyzed page,
  // captured at analysis time (accent + the page's own product
  // colours + neutrals) so later palette picks never rewrite what
  // "the source palette" was. Empty until the first analysis; the
  // brand step then derives it from the current form instead.
  const [sourceSwatches, setSourceSwatches] = useState<string[]>([]);
  const accentRef = useRef(UNKNOWN_ACCENT_HEX);
  accentRef.current = form.accentHex;
  // Set once the form has been populated from anywhere (auto-load of
  // the newest saved analysis, a fresh analysis, a history reopen, or
  // an explicit preset/blank choice) so the on-open auto-load fires
  // exactly once and never overrides a choice the user already made.
  const formSeededRef = useRef(false);

  const opts: ExportOptions = { showImageFrames, showVideoFrame };

  const history = useQuery({
    queryKey: ["analyses"],
    queryFn: () => api.listAnalyses({ limit: 50 }),
  });

  // Shared summary for the analysis-result area, used both right after a
  // fresh analysis and when reopening a saved one — so a saved partial
  // analysis shows the same warning instead of looking complete.
  function summarizeAnalysis(res: {
    pageTitle: string;
    source: string;
    draft: Draft;
  }) {
    const d = res.draft;
    const filled =
      [d.brand, d.productName, d.tagline, d.price].filter((s) =>
        s.trim(),
      ).length +
      (d.sizes.length > 0 ? 1 : 0) +
      d.colors.length +
      d.benefits.length +
      d.features.length +
      d.reviews.length +
      d.faqs.length;
    return {
      pageTitle: res.pageTitle,
      source: res.source,
      filled,
      detected: d.detectedSections.length,
      images: d.images.length,
      galleryImages: d.images.filter((im) => im.origin !== "page").length,
      pageImages: d.images.filter((im) => im.origin === "page").length,
      videos: d.videos.length,
      layoutSummary: layoutSummaryVi(
        d.layoutHints ?? [],
        (section) => MODULES.find((m) => m.id === section)?.label ?? section,
      ),
      partial: d.partial === true,
      partialNote: d.partialNote ?? "",
      // Pipeline results (Steps 1–5) for the result panel: the
      // gate verdict, source-trace flags, unmapped notes, design
      // tokens and how much media now lives in the app's storage.
      diff: d.analysisDiff ?? { rounds: 0, score: 0, items: [] },
      flags: d.sourceFlags ?? [],
      unmapped: d.unmappedNotes ?? [],
      tokens: d.designTokens ?? {
        background: "",
        buttonColor: "",
        accentColor: "",
        fontFamily: "",
        buttonRadius: 0,
      },
      mirroredCount: (d.mediaProvenance ?? []).filter((p) => p.ok).length,
      mirrorFailedCount: (d.mediaProvenance ?? []).filter((p) => !p.ok)
        .length,
      // Per-step health of the run (pipeline hardening): which
      // steps degraded, with their verbatim error messages.
      steps: d.stepStatuses ?? [],
    };
  }

  // Snapshot the source page's palette for wizard step 3: the
  // accent currently in force plus the page's own product colour
  // hexes, filled out with neutrals to a 4-swatch strip.
  function snapshotSourceSwatches(colors: { hex: string }[]) {
    const srcPool = [
      accentRef.current,
      ...colors.map((c) => c.hex),
      "#1C1C1E",
      "#F5F2EE",
      "#FFFFFF",
    ]
      .map((h) => normalizeHex(h, ""))
      .filter((h) => h !== "");
    setSourceSwatches([...new Set(srcPool)].slice(0, 4));
  }

  // The full "a fresh analysis just landed" application, shared by
  // the analyze mutation's success and by the recovery poll below
  // (which loads the server-saved row when the mutation's response
  // was lost in transport).
  function applyFreshAnalysis(res: {
    id?: number;
    url: string;
    pageTitle: string;
    source: string;
    draft: Draft;
  }) {
    if (typeof res.id === "number") setCurrentAnalysisId(res.id);
    formSeededRef.current = true;
    setForm((f) => applyDraft(f, res.draft, res.url));
    setModules(modulesFromDetected(res.draft.detectedSections));
    setLastAnalysis(summarizeAnalysis(res));
    setAnalyzeError("");
    snapshotSourceSwatches(res.draft.colors);
    setWizardStep(2);
    queryClient.invalidateQueries({ queryKey: ["analyses"] });
  }

  function stopAnalyzeRecovery() {
    recoveryRunRef.current += 1;
  }

  // Poll the analysis history for the row the still-running server
  // analysis saves for this URL (pollForRecoveredAnalysis in
  // clone-shared carries the loop; only a row newer than the
  // baseline captured at click time counts). When the ~4-minute
  // window passes with no row, the error finally shown states how
  // long the user waited — and the recovered row, when it lands,
  // is applied exactly like a normal success, per-step statuses
  // included.
  function startAnalyzeRecovery(url: string, runId?: string | null) {
    stopAnalyzeRecovery();
    const run = recoveryRunRef.current;
    const startedAt = Date.now();
    setAnalyzeRecovering(true);
    void (async () => {
      const { found, jobFailed } = await pollForRecoveredAnalysis({
        url,
        baseline: analyzeBaselineRef.current,
        list: async () => (await api.listAnalyses({ limit: 10 })).analyses,
        isCancelled: () => recoveryRunRef.current !== run,
        ...(runId
          ? {
              job: async () =>
                (await api.getAnalysisJob({ runId })).job,
            }
          : {}),
      });
      if (recoveryRunRef.current !== run) return;
      setAnalyzeRecovering(false);
      if (jobFailed) {
        // The server recorded this run as failed, with the stage
        // it died in: show exactly that, and never resurrect the
        // previous run's draft (lastAnalysis was cleared at
        // submit, so nothing stale can render under this error).
        setAnalyzeError(
          jobFailed.errorMessage
            ? `Phân tích thất bại ở khâu ${jobFailed.stage}: ${jobFailed.errorMessage}`
            : `Phân tích thất bại ở khâu ${jobFailed.stage}. Máy chủ không ghi rõ nguyên nhân lỗi — hãy bấm Phân tích lại.`,
        );
        return;
      }
      if (found) {
        try {
          const full = await api.getAnalysis({ id: found.id });
          applyFreshAnalysis(full);
        } catch {
          setAnalyzeError(
            "Đã phân tích xong và kết quả đã lưu trong mục “Các trang đã clone” bên dưới — bấm vào bản phân tích mới nhất để mở lại.",
          );
        }
        return;
      }
      setAnalyzeError(recoveryTimeoutMessage(Date.now() - startedAt));
    })();
  }

  const analyze = useMutation({
    mutationFn: (v: { url: string; runId: string }) =>
      api.analyzeUrl({ url: v.url, runId: v.runId }),
    onSuccess: (res, v) => {
      if (!shouldApplyRunResult(activeRunIdRef.current, v.runId)) return;
      applyFreshAnalysis(res);
    },
    onError: (e, v) => {
      if (!shouldApplyRunResult(activeRunIdRef.current, v.runId)) return;
      const message = e instanceof Error ? e.message : "";
      // Build 64 (WS4): no Vault capture for this URL — the
      // server queued an auto-ingestion capture job instead
      // of building a geometry-less draft. Switch to the
      // capture-wait card; the claim loop below drives the
      // Companion capture and this card opens the draft when
      // the job settles READY.
      const capMatch = /CAPTURE_REQUIRED:(\d+):/.exec(message);
      if (capMatch) {
        setAnalyzeError("");
        setCaptureWait({ jobId: Number(capMatch[1]), url: v.url });
        return;
      }
      // The transport gives up on long analyses before the server
      // does ("could not confirm the result" / confirmation
      // timeout): the run is still going and will save its row, so
      // recover by watching for it instead of reporting a failure
      // that isn't one. Such an error is NEVER shown as an
      // analysis error.
      if (isUnconfirmedResultError(message)) {
        setAnalyzeError("");
        startAnalyzeRecovery(v.url, v.runId);
        return;
      }
      setAnalyzeError(
        message || "Phân tích thất bại. Thử lại sau ít phút.",
      );
      setLastAnalysis(null);
    },
  });

  const typedPlaceholder = useTypedPlaceholder(urlInput.trim().length === 0);

  // Live stage feed for the build checklist: poll the run's
  // job record while an analysis is in flight (direct or
  // recovering). Stops by itself when neither is active.
  const jobPoll = useQuery({
    queryKey: ["analysisJob", activeRunIdRef.current],
    queryFn: () =>
      api.getAnalysisJob({ runId: activeRunIdRef.current ?? "" }),
    enabled: analyze.isPending || analyzeRecovering,
    refetchInterval: 2500,
  });

  // Build 64 (WS4): the auto-ingestion claim loop. While the
  // app is open, this page claims queued capture jobs, checks
  // the Companion is actually there (probe, never memory),
  // fires bridge:sync_capture through the relay, builds the
  // draft from the fresh Vault entry and settles the job.
  // Companion absent -> NEEDS_COMPANION_CAPTURE: the job
  // parks and a later claim resumes it by itself when the
  // Companion returns — the owner never captures by hand.
  const captureRunningRef = useRef(false);
  useEffect(() => {
    let stopped = false;
    const runJob = async (job: { id: number; url: string }) => {
      const settle = (
        to: "capturing" | "building_draft" | "needs_companion_capture" | "ready" | "failed",
        extra?: { reason?: string; analysisId?: number },
      ) =>
        api
          .setCaptureJobState({ jobId: job.id, to, ...extra })
          .catch(() => null);
      const version = await probeCompanionVersion(
        windowCompanionChannel,
      ).catch(() => "");
      if (stopped) return;
      if (!version) {
        await settle("needs_companion_capture", {
          reason: "companion_absent",
        });
        return;
      }
      await settle("capturing");
      let reply: { ok: boolean; error?: unknown; outcomes?: { url: string; status: string; reason: string }[] };
      try {
        // Build 65 (WS4): the sync runs under the heartbeat
        // watchdog — 20s of capture silence (or the 135s
        // attempt ceiling) aborts the sync window and ONE
        // retry runs; a second wedge settles FAILED here
        // instead of expiring silently at the job TTL.
        const watched = await runSyncCaptureWithWatchdog(job.url, {
          requestSync: () =>
            windowCompanionChannel.request(
              "bridge:sync_capture",
              { urls: [job.url] },
              300_000,
            ) as Promise<typeof reply>,
          fetchHeartbeat: async () => {
            const r = (await windowCompanionChannel
              .request("bridge:capture_status", {}, 5_000)
              .catch(() => null)) as {
              body?: { heartbeat?: { phase: string; url: string; at: number } | null };
              heartbeat?: { phase: string; url: string; at: number } | null;
            } | null;
            return r?.body?.heartbeat ?? r?.heartbeat ?? null;
          },
          abort: () =>
            windowCompanionChannel
              .request("bridge:abort_capture", {}, 5_000)
              .catch(() => null),
        });
        reply = watched.reply;
      } catch (e) {
        await settle("failed", {
          reason: `sync_channel_error: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`,
        });
        return;
      }
      if (stopped) return;
      if (!reply.ok) {
        await settle("failed", {
          reason: `sync_channel_error: ${String(reply.error ?? "companion_no_reply").slice(0, 200)}`,
        });
        return;
      }
      const outcome =
        reply.outcomes?.find((o) => o.url === job.url) ?? reply.outcomes?.[0];
      if (!outcome || outcome.status !== "captured") {
        await settle("failed", {
          reason: outcome?.reason ?? "capture_failed",
        });
        return;
      }
      await settle("building_draft");
      // sync_capture posts the manifest to the BRIDGE store
      // only; buildDraftFromVault reads the Vault. Move the
      // manifest across first — the step the benchmark Sync
      // performs per URL (Mirel cold-paste failed here,
      // 2026-12-09: captured, but no Vault row existed).
      const ingested = await transferCapturedManifestToVault(job.url, {
        fetchManifest: async (u) =>
          (await fetchBridgeManifest(u).catch(() => null)) as Record<
            string,
            unknown
          > | null,
        saveVaultCapture: (args) =>
          api.saveVaultCapture(args as never),
      });
      if (!ingested.ok) {
        await settle("failed", { reason: ingested.reason });
        return;
      }
      try {
        const built = await api.buildDraftFromVault({ url: job.url });
        await settle("ready", { analysisId: built.id });
      } catch (e) {
        await settle("failed", {
          reason: `build_failed: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`,
        });
      }
    };
    const poll = async () => {
      if (stopped || captureRunningRef.current) return;
      try {
        const r = await api.claimCaptureJobFromPage({});
        if (stopped || !r.job) return;
        captureRunningRef.current = true;
        try {
          await runJob(r.job);
        } finally {
          captureRunningRef.current = false;
        }
      } catch {
        // Not paired yet or a session hiccup — next tick retries.
      }
    };
    void poll();
    const t = setInterval(() => void poll(), 15_000);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, []);

  // Build 64 (WS4): watch the capture job this analyze run is
  // waiting on; READY opens the fresh draft, FAILED/EXPIRED
  // surfaces the reason on the card.
  const captureWaitPoll = useQuery({
    queryKey: ["captureJob", captureWait?.jobId],
    queryFn: () => api.getCaptureJob({ jobId: captureWait!.jobId }),
    enabled: captureWait !== null,
    refetchInterval: 3000,
  });
  useEffect(() => {
    const job = captureWaitPoll.data?.job;
    if (!captureWait || !job) return;
    if (job.state === "ready" && job.analysisId) {
      const id = job.analysisId;
      setCaptureWait(null);
      void (async () => {
        try {
          const full = await api.getAnalysis({ id });
          applyFreshAnalysis(full);
        } catch {
          setAnalyzeError(
            "Đã chụp và dựng xong bản clone — mở lại từ mục “Các trang đã clone” bên dưới.",
          );
        }
      })();
    } else if (job.state === "failed" || job.state === "expired") {
      // Build 77 (WS-2): FAILED_WITH_REASON — the recovery
      // card carries the parsed {stage, code, message,
      // unitIds} plus the capture identity, with actions.
      const parsed = parseCaptureFailure(job.failReason, job.state);
      setCaptureWait(null);
      setCaptureFailure({
        ...parsed,
        jobId: job.id,
        url: job.url,
        captureId: job.vaultCaptureId ?? null,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [captureWaitPoll.data, captureWait]);

  const reopenSeqRef = useRef(0);
  function reopenAnalysis(
    id: number,
    opts?: { seedWizard?: boolean; openEditor?: boolean },
  ) {
    const seq = ++reopenSeqRef.current;
    reopen.mutate({ id, seq, ...opts });
  }

  const reopen = useMutation({
    mutationFn: (v: {
      id: number;
      seq: number;
      seedWizard?: boolean;
      openEditor?: boolean;
    }) => api.getAnalysis({ id: v.id }),
    onSuccess: (res, v) => {
      // A newer reopen (seed, card click, auto-verify) superseded
      // this one while it was in flight: drop the stale load
      // instead of applying it over the newer one.
      if (v.seq !== reopenSeqRef.current) return;
      setCurrentAnalysisId(res.id);
      formSeededRef.current = true;
      setForm((f) => applyDraft(f, res.draft, res.url));
      setModules(modulesFromDetected(res.draft.detectedSections));
      setUrlInput(res.url);
      setLastAnalysis(summarizeAnalysis(res));
      setHistoryError("");
      // Interrupted-landing completion (2026-11-30): only the
      // history-seed load passes seedWizard, and only when the
      // seeded row is FRESH (isFreshAnalysisLanding) — its live
      // landing was lost to an app remount mid-run, so finish it
      // here exactly like applyFreshAnalysis does. Dashboard
      // card clicks and the auto-verify refresh pass no flag and
      // never pop the wizard.
      if (v.seedWizard) {
        snapshotSourceSwatches(res.draft.colors);
        setWizardStep(2);
      }
      // Dashboard cards promise "Mở editor" in their label and
      // hover pill: a card click lands IN the editor (user
      // report, 2026-11-30 — the click used to load silently
      // into the form, indistinguishable from nothing happening).
      // The seed load and the auto-verify refresh share this
      // mutation and pass no flag: they must NOT open the editor
      // (the auto-verify path opens it itself once its job is
      // claimed and applied).
      if (v.openEditor) setShowEditor(true);
    },
    onError: (e) =>
      setHistoryError(
        e instanceof Error ? e.message : "Không mở lại được bản phân tích.",
      ),
  });

  // Auto-verification jobs (2026-11-28): THIS PAGE is the claim
  // channel. The Companion service worker's calls to /actions
  // are rejected 403 by the platform (measured on the user's
  // machine) — the page is the only surface whose session the
  // actions endpoint accepts natively. While the app is open,
  // the page polls claimVerificationJobFromPage every 30s
  // (session-authenticated, gated server-side on an active
  // pairing); a claimed job opens its analysis in the editor
  // and the verification panel runs the exact manual core, then
  // settles the job. No app tab open → the job waits and
  // expires honestly; there is no other channel, by design.
  const [autoVerifyJob, setAutoVerifyJob] =
    useState<AutoVerificationJobRef | null>(null);
  const autoJobHandledRef = useRef<number | null>(null);
  const nextClaimAfterRef = useRef(0);
  // Supervisor watch for the currently claimed job (Mục 8):
  // claimedAtMs is the SERVER claim time when known (orphan
  // adoption), else the local claim time; `started` flips when
  // the editor signals the run actually began. The supervisor
  // effect below fails the job honestly at the supervision
  // deadlines instead of letting it expire silently.
  const autoJobWatchRef = useRef<{
    jobId: number;
    claimedAtMs: number;
    started: boolean;
  } | null>(null);
  // Build 51 (Step 5): the serialized-work gate. A claim is
  // only attempted after acquireWork("verification") grants
  // this tab's single work slot — while the pipeline holds
  // it, verification WAITS (the job stays queued server-side,
  // never claimed into a doomed editor deadline); while a
  // verification run holds it, the pipeline waits. The gate
  // is released by the supervisor when the handled job
  // reaches a terminal state.
  const claimGateRef = useRef(false);
  const claimGateJobIdRef = useRef<number | null>(null);
  const claimReleaseRef = useRef<(() => void) | null>(null);
  const releaseClaimGate = () => {
    claimReleaseRef.current?.();
    claimReleaseRef.current = null;
    claimGateRef.current = false;
    claimGateJobIdRef.current = null;
  };
  useEffect(() => {
    let stopped = false;
    const handleJob = (job: AutoVerificationJobRef) => {
      if (!job || !Number.isInteger(job.id) || !Number.isInteger(job.analysisId)) {
        return;
      }
      if (autoJobHandledRef.current === job.id) return;
      autoJobHandledRef.current = job.id;
      claimGateJobIdRef.current = job.id;
      autoJobWatchRef.current = {
        jobId: job.id,
        claimedAtMs: Date.now(),
        started: false,
      };
      // One job at a time per page session: a run takes ~1 min;
      // the next claim waits 3 min so the editor is never yanked
      // mid-run. The server-side claim stays atomic regardless.
      nextClaimAfterRef.current = Date.now() + 180_000;
      setAutoVerifyJob(job);
      // Build 50 (A3): a throw while opening the draft must
      // not wedge the claim loop — unmark the job so orphan
      // adoption can retry it on a later tick instead of the
      // queue starving behind a job no surface is running.
      try {
        reopenAnalysis(job.analysisId);
      } catch {
        autoJobHandledRef.current = null;
        autoJobWatchRef.current = null;
        nextClaimAfterRef.current = 0;
        releaseClaimGate();
        setAutoVerifyJob((cur) => (cur?.id === job.id ? null : cur));
      }
    };
    const poll = async () => {
      if (stopped || Date.now() < nextClaimAfterRef.current) return;
      // Build 51 (Step 5): while an acquisition or a run holds
      // the work gate, polls stand down — the gate's
      // continuation and the supervisor drive the lifecycle.
      if (claimGateRef.current) return;
      // The serialized workflow: acquire the gate FIRST (a
      // purely local wait), then claim. While the pipeline
      // holds the gate, the claim waits — the job stays
      // queued server-side, so its editor deadlines measure
      // the run, not the wait, and a claim never lands in a
      // tab the pipeline is driving. A grant with no job
      // available releases immediately; the claim itself
      // stays the authoritative pick (with its editor-busy
      // backoff), exactly as before.
      claimGateRef.current = true;
      try {
        // Build 79: the arbiter wait is BOUNDED. Parking
        // inside the claim callback behind a busy (or dead)
        // holder froze the claim-loop heartbeat, leaked
        // claimGateRef, and left queued jobs unclaimed for
        // 40+ minutes (stamp 78, jobs 162–166) even after
        // the WS-3 watchdog recovered the loop. Standing
        // down keeps the job queued server-side — exactly
        // the arbiter's design — and the next tick retries.
        const acquirePromise = acquireWork("verification");
        const release = await Promise.race([
          acquirePromise,
          new Promise<null>((resolve) =>
            setTimeout(() => resolve(null), CLAIM_ACQUIRE_WAIT_MS),
          ),
        ]);
        if (!release) {
          // Granted later into the void: release immediately
          // so the slot never leaks to a ghost waiter.
          void acquirePromise.then((rel) => rel());
          claimGateRef.current = false;
          return;
        }
        if (stopped) {
          release();
          claimGateRef.current = false;
          return;
        }
        claimReleaseRef.current = release;
        const r = await Promise.race([
          api.claimVerificationJobFromPage({}),
          new Promise<null>((resolve) =>
            setTimeout(() => resolve(null), CLAIM_CALL_TIMEOUT_MS),
          ),
        ]);
        if (!r) {
          // The claim may still land server-side; orphan
          // adoption picks it up on a later tick.
          releaseClaimGate();
          return;
        }
        if (stopped) return;
        if (r.job) {
          handleJob(r.job);
          return;
        }
        // Orphan adoption (Build 50 A3, unchanged semantics):
        // a job claimed by a previous page instance is
        // invisible to the claim call — adopt a fresh one so
        // its run can start; an old one is only watched.
        if (!autoJobHandledRef.current) {
          const l = await api
            .listVerificationJobs({ limit: 5 })
            .catch(() => null);
          const orphan = l?.jobs.find((j) => j.state === "claimed");
          if (orphan && orphan.claimedAt) {
            const claimedAtMs = Date.parse(orphan.claimedAt);
            const age = Date.now() - claimedAtMs;
            if (Number.isFinite(claimedAtMs) && age < 7 * 60_000) {
              handleJob({ id: orphan.id, analysisId: orphan.analysisId });
              const w = autoJobWatchRef.current;
              if (w && w.jobId === orphan.id) w.claimedAtMs = claimedAtMs;
              return;
            }
            if (Number.isFinite(claimedAtMs)) {
              autoJobWatchRef.current = {
                jobId: orphan.id,
                claimedAtMs,
                started: false,
              };
            }
          }
        }
        // Nothing was handed to a run — free the gate.
        releaseClaimGate();
      } catch {
        // Not paired yet, or the session hiccuped — the next
        // tick retries; nothing is claimed speculatively.
        releaseClaimGate();
      }
    };
    // Build 77 (WS-3): the poll now runs INSIDE the
    // claim-loop controller — app-root owned, leader-elected
    // across tabs, every cycle try/catch/finally-wrapped,
    // with a watchdog that force-recovers a silent loop
    // (wedged run, dead interval) within one 30s cycle
    // instead of letting queued jobs expire unclaimed.
    let machineId = "unknown-machine";
    try {
      machineId =
        window.localStorage.getItem("csp-machine-id") ?? "";
      if (!machineId) {
        machineId = `machine-${Math.random().toString(36).slice(2, 10)}`;
        window.localStorage.setItem("csp-machine-id", machineId);
      }
    } catch {
      // Storage unavailable — tabs degrade to per-tab ids.
    }
    const controller = new ClaimLoopController<{ id: number }>({
      tabId: `tab-${Math.random().toString(36).slice(2, 10)}`,
      machineId,
      storage: window.localStorage,
      channel:
        typeof BroadcastChannel !== "undefined"
          ? new BroadcastChannel("csp-claim-loop")
          : null,
      now: () => Date.now(),
      claim: async () => {
        const before = autoJobHandledRef.current;
        await poll();
        const id = autoJobHandledRef.current;
        return id != null && id !== before ? { id } : null;
      },
      run: (job) =>
        new Promise<void>((resolve) => {
          const startedAt = Date.now();
          const iv = setInterval(() => {
            const w = autoJobWatchRef.current;
            if (
              !w ||
              w.jobId !== job.id ||
              Date.now() - startedAt > 600_000
            ) {
              clearInterval(iv);
              resolve();
            }
          }, 2_000);
        }),
    });
    void controller.tick();
    const tickT = setInterval(() => {
      void controller.tick();
    }, CLAIM_LOOP_TICK_MS);
    const watchT = setInterval(() => {
      void controller.watchdog();
      // Build 51 (A2): the report outbox flush rides the
      // claim-loop tick — recovery no longer waits for an
      // editor mount (jobs 51/52/62 expired unsaved).
      void flushReportOutbox();
    }, CLAIM_WATCHDOG_MS);
    return () => {
      stopped = true;
      clearInterval(tickT);
      clearInterval(watchT);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Build 51 (A2): flush the report outbox whenever the tab
  // becomes visible again, and once on mount — a finished
  // run's report should reach the server within one poll tick
  // of any tab activity, not only when an editor opens.
  useEffect(() => {
    void flushReportOutbox();
    const onVis = () => {
      if (document.visibilityState === "visible") {
        void flushReportOutbox();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  // Supervisor: every 30s, reconcile the watched claimed job.
  // Terminal state → stop watching. Past a deadline → fail the
  // job with a clear reason (never a silent expiry).
  useEffect(() => {
    const tick = async () => {
      const watch = autoJobWatchRef.current;
      if (!watch) return;
      try {
        const r = await api.getVerificationJob({ jobId: watch.jobId });
        const state = r.job?.state ?? "claimed";
        const decision = verificationJobSupervision(
          { state, claimedAtMs: watch.claimedAtMs, started: watch.started },
          Date.now(),
        );
        if (decision === "done") {
          autoJobWatchRef.current = null;
          if (claimGateJobIdRef.current === watch.jobId) releaseClaimGate();
          // Build 50 (A3): the run is over — the next queued
          // job may be claimed on the next tick instead of
          // waiting out the 3-minute anti-yank cooldown,
          // which only exists to protect a run in flight.
          nextClaimAfterRef.current = 0;
          setAutoVerifyJob((cur) => (cur?.id === watch.jobId ? null : cur));
          return;
        }
        if (decision === "fail_editor_not_open" || decision === "fail_settle_timeout") {
          // Build 79: the watch and gate are released only
          // when the settle actually lands. Swallowing a
          // failed settle and clearing anyway turned job 160
          // into a silent claim-TTL expiry with an empty
          // reason; keeping the watch retries the settle on
          // the next tick, and a job that reaches a terminal
          // state meanwhile exits through the done path.
          let settled = false;
          try {
            if (decision === "fail_editor_not_open") {
              // Build 51 (Step 5): the editor never opened —
              // the controlling tab vanished or never took the
              // job. That is an interrupted attempt, not a
              // product failure: the job returns to the queue
              // (retryable by any tab) with the reason
              // recorded, instead of a terminal fail.
              await api.requeueVerificationJob({
                jobId: watch.jobId,
                reason: "editor_not_open",
              });
            } else {
              await api.failVerificationJob({
                jobId: watch.jobId,
                reason: "settle_timeout",
              });
            }
            settled = true;
          } catch {
            settled = false;
          }
          if (!settled) return;
          autoJobWatchRef.current = null;
          if (claimGateJobIdRef.current === watch.jobId) releaseClaimGate();
          nextClaimAfterRef.current = 0;
          setAutoVerifyJob((cur) => (cur?.id === watch.jobId ? null : cur));
        }
      } catch {
        // A failed read defers to the next tick; the server's
        // own sweep remains the backstop, never the plan.
      }
    };
    const t = setInterval(() => void tick(), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (autoVerifyJob && currentAnalysisId === autoVerifyJob.analysisId) {
      setShowEditor(true);
    }
  }, [autoVerifyJob, currentAnalysisId]);

  const remove = useMutation({
    mutationFn: (id: number) => api.deleteAnalysis({ id }),
    onSuccess: () => {
      setConfirmDeleteId(null);
      setDeleteErrorFor(null);
      queryClient.invalidateQueries({ queryKey: ["analyses"] });
    },
    onError: (e, id) => {
      const msg = e instanceof Error ? e.message : "Không xoá được bản phân tích.";
      setHistoryError(msg);
      setDeleteErrorFor({ id, msg });
      // Close the menu so the card's own error line is visible
      // (the open menu would overlap it — the failure must be
      // seen where the user clicked).
      setDashMenuFor(null);
    },
  });

  const duplicate = useMutation({
    mutationFn: (id: number) => api.duplicateAnalysis({ id }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["analyses"] }),
    onError: (e) =>
      setHistoryError(
        e instanceof Error ? e.message : "Không nhân bản được dự án.",
      ),
  });

  // Never leave a recovery poll running after the page goes away.
  useEffect(() => stopAnalyzeRecovery, []);

  // On open: if the user already has saved clones, load the NEWEST one
  // into the form + preview straight away, so the first thing they see
  // is the cloned page with its real images as gallery slides — not
  // the blank built-in sample's empty placeholder frame. The InsoleAir
  // sample stays available as the explicit "Nạp mẫu InsoleAir" preset
  // button; it is only the initial form before this load lands, and
  // only when there are no saved analyses at all does the form stay on
  // it. Fires exactly once (formSeededRef) and never overrides a form
  // the user has already populated or chosen themselves.
  useEffect(() => {
    if (formSeededRef.current) return;
    const newest = history.data?.analyses[0];
    if (!newest) return;
    formSeededRef.current = true;
    reopenAnalysis(newest.id, {
      seedWizard: isFreshAnalysisLanding(newest.createdAt, Date.now()),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history.data]);

  function startAnalyze() {
    if (!urlInput.trim()) {
      setUrlError("Hãy dán link trang sản phẩm muốn clone trước.");
      return;
    }
    setUrlError("");
    setAnalyzeError("");
    setCaptureFailure(null);
    const runId = createAnalyzeRunId();
    activeRunIdRef.current = runId;
    stopAnalyzeRecovery();
    setAnalyzeRecovering(false);
    // Reset the result panel at submit: the previous run's draft
    // (partial warning box, gate score) must never render under a
    // new link while this run is still in flight or after it fails.
    setLastAnalysis(null);
    // Baseline for the recovery poll: the newest row already saved
    // for this URL, so only a row saved by this run counts.
    const target = normalizeUrlForCompare(urlInput.trim());
    const existing = history.data?.analyses ?? [];
    analyzeBaselineRef.current = {
      maxId: existing
        .filter((a) => normalizeUrlForCompare(a.url) === target)
        .reduce((m, a) => Math.max(m, a.id), 0),
      startedAt: Date.now(),
    };
    analyze.mutate({ url: urlInput.trim(), runId });
  }



  // Clone-flow progress: 1 Dán link → 2 Kiểm tra sản phẩm → 3
  // Thương hiệu & màu sắc → full editor. Steps 2/3 are current while
  // the wizard shows them; once a product has been pulled (or a
  // saved clone loaded) and the wizard is done, all three read as
  // complete (flowStep 4) and the user is in the editor.
  const flowStep =
    wizardStep === 2 ? 2 : wizardStep === 3 ? 3 : lastAnalysis ? 4 : 1;

  // Soft warning only: a supplier link whose host doesn't look like
  // AliExpress is probably a paste mistake, but it never blocks saving.
  const supplierWarning = (() => {
    const v = form.supplierUrl.trim();
    if (!v) return "";
    try {
      const host = new URL(
        /^https?:\/\//i.test(v) ? v : `https://${v}`,
      ).hostname.toLowerCase();
      return host.includes("aliexpress")
        ? ""
        : "Link này không giống link AliExpress (tên miền không chứa “aliexpress”) — kiểm tra lại trước khi import bằng DSers.";
    } catch {
      return "Link nguồn hàng chưa đúng định dạng URL — kiểm tra lại trước khi import bằng DSers.";
    }
  })();

  const patch = (p: Partial<CloneForm>) => setForm((f) => ({ ...f, ...p }));


  // Wizard exits: finishing (step 3's "Vào trình chỉnh sửa", or
  // closing step 2) lands the user in section 01 of the filled form;
  // "Quay lại" on step 2 / "Phân tích link khác" return focus to the
  // link input. The form state is shared across all steps, so
  // nothing is lost either way.
  function finishWizard() {
    setWizardStep(0);
    requestAnimationFrame(() => {
      document
        .getElementById("sec-01")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function backToLinkInput() {
    setWizardStep(0);
    requestAnimationFrame(() => {
      const el = document.getElementById("analyze-url");
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.focus();
    });
  }

  // Lối A (2026-11-30): the form preview IS the bridge canvas.
  // Build the current form's Local Preview package, inject the
  // selection overlay, push it to the bridge and let the bridge
  // open the canvas tab. The editor keeps the same canvas fresh
  // while it is open; this entry covers the form view.
  const openFormCanvas = useCallback(async () => {
    setFormCanvas({ status: "pushing" });
    try {
      const built = await buildLocalPreviewFiles(form, modules, opts, {
        sourceUrl: form.sourceUrl ?? "",
      });
      if (!built.ok) {
        setFormCanvas({
          status: "error",
          msg: built.errors[0] ?? "Không đóng gói được bản clone.",
        });
        return;
      }
      const cid = canvasIdForAnalysis(currentAnalysisId ?? null);
      const version = canvasPackageVersion(built.files, Date.now() % 100000);
      const files = buildCanvasFiles(built.files, {
        canvasId: cid,
        version,
      });
      const pushed = await pushCanvasPackage(files, {
        canvasId: cid,
        openTab: true,
      });
      if (!pushed.ok) {
        setFormCanvas({ status: "error", msg: pushed.error });
        return;
      }
      await postCanvasState(cid, {
        version,
        device: "desktop",
        selectedStamp: null,
        focusNonce: 0,
      });
      setFormCanvas({
        status: "ok",
        msg: `Đã mở tab canvas (bản ${version}) — bấm vào module trên canvas để chọn, sửa tiếp trong trình Sửa trực quan.`,
      });
    } catch (err) {
      setFormCanvas({
        status: "error",
        msg: err instanceof Error ? err.message : "Lỗi mở canvas.",
      });
    }
  }, [form, modules, opts, currentAnalysisId]);

  // Esc steps the wizard backwards: from step 3 back to step 2,
  // from step 2 out into the form (the pulled product stays loaded).
  useEffect(() => {
    if (wizardStep === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (wizardStep === 3) setWizardStep(2);
      else finishWizard();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wizardStep]);

  // B3 (Class A): the delete control is a real button with a
  // two-step confirm and its own pending/error state ON the
  // card. A failed delete used to surface only as a line above
  // the grid — from the card it looked exactly like a dead
  // button. The confirm also guards the 54-lookalike-cards
  // hazard: deleting the WRONG draft is worse than one click
  // extra.
  const renderDeleteButton = (a: DashAnalysis) => {
    const pending = remove.isPending && remove.variables === a.id;
    if (confirmDeleteId === a.id) {
      return (
        <button
          type="button"
          disabled={pending}
          onClick={() => remove.mutate(a.id)}
          aria-label={`Chắc chắn xoá bản phân tích ${a.pageTitle}`}
          className="min-h-10 w-full rounded-md bg-[#b42318] px-2.5 py-1.5 text-left text-xs font-bold text-white transition hover:bg-[#912018] disabled:opacity-60"
        >
          {pending ? "Đang xoá…" : `Chắc chắn xoá bản ${a.id}?`}
        </button>
      );
    }
    return (
      <button
        type="button"
        disabled={pending}
        onClick={() => setConfirmDeleteId(a.id)}
        aria-label={`Xoá bản phân tích ${a.pageTitle}`}
        className="min-h-10 w-full rounded-md px-2.5 py-1.5 text-left text-xs font-semibold text-[var(--danger)] transition hover:bg-[var(--surface-alt)] disabled:opacity-60"
      >
        {pending ? "Đang xoá…" : "Xoá"}
      </button>
    );
  };
  const renderDeleteError = (a: DashAnalysis) =>
    deleteErrorFor && deleteErrorFor.id === a.id ? (
      <p role="alert" className="mt-1.5 text-xs font-semibold text-[var(--danger)]">
        Không xoá được bản {a.id}: {deleteErrorFor.msg}
      </p>
    ) : null;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto max-w-[1440px] px-4 pb-16 pt-6 sm:px-6">
        {/* The AutopilotBar carries the presence heartbeat +
            the functional Sync/Verify controls, so it must
            ALWAYS mount — gating it behind Dev Mode (UI round
            P1) silently killed the heartbeat in normal mode
            and blocked every verification queue (found
            2026-12-07, stamp 63 fix). Telemetry TEXT inside
            the bar is the only part Dev Mode should gate. */}
        <AutopilotBar analysisId={currentAnalysisId} />
        {/* Headline + analyzer */}
        <div className="max-w-3xl">
          <h1 className="font-display text-3xl font-black leading-tight tracking-tight sm:text-4xl">
            Dán link — app tự{" "}
            <span className="text-[var(--accent-strong)]">đọc trang</span> và
            điền form clone bên dưới
          </h1>
          <p className="mt-3 text-[var(--dim)]">
            Dán link trang mẫu — app tự đọc trang và điền sẵn bản clone cho bạn.
          </p>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2 text-sm">
          <ol
            aria-label="Tiến trình clone: 1 Dán link, 2 Kiểm tra sản phẩm, 3 Thương hiệu và màu sắc"
            className="flex flex-wrap items-center gap-2"
          >
            {["Dán link", "Kiểm tra sản phẩm", "Thương hiệu & màu sắc"].map(
              (label, i) => {
                const n = i + 1;
                const done = n < flowStep;
                const current = n === flowStep;
                return (
                  <li key={label} className="flex items-center gap-2">
                    {i > 0 && (
                      <span
                        aria-hidden
                        className="h-px w-4 bg-[var(--border)]"
                      />
                    )}
                    <span
                      aria-current={current ? "step" : undefined}
                      className={`flex items-center gap-2 rounded-full border px-3 py-1.5 font-semibold ${
                        current
                          ? "border-[var(--accent)] bg-[#2a1608] text-[var(--accent-strong)]"
                          : done
                            ? "border-[var(--success)] text-[var(--success)]"
                            : "border-[var(--border)] text-[var(--dim)]"
                      }`}
                    >
                      <span aria-hidden>{done ? "✓" : n}</span>
                      {label}
                    </span>
                  </li>
                );
              },
            )}
          </ol>
          <span className="ml-auto flex gap-2">
            <button
              type="button"
              onClick={() => {
                formSeededRef.current = true;
                setCurrentAnalysisId(null);
                setForm(insoleAirSample());
                setModules(defaultModules());
              }}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-semibold hover:border-[var(--accent)]"
            >
              Nạp mẫu InsoleAir
            </button>
            <button
              type="button"
              onClick={() => {
                formSeededRef.current = true;
                setCurrentAnalysisId(null);
                setForm(blankForm());
                setModules(defaultModules());
              }}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-semibold hover:border-[var(--danger)]"
            >
              Xoá trắng form
            </button>
          </span>
        </div>

        {/* Analyzer bar — Blocky-style link frame (2026-11-30):
            one 16px-radius frame, the label above it, the input
            borderless inside, the gradient primary button INSIDE
            the frame at the right edge, and the border turning
            orange while the field is focused. */}
        <section
          aria-label="Phân tích trang từ link"
          className="card-panel mt-5 border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
        >
          <label
            htmlFor="analyze-url"
            className="mb-2 block font-display text-lg font-extrabold tracking-tight"
          >
            Link trang mẫu muốn clone
          </label>
          <div className="flex flex-col gap-2 rounded-2xl border-2 border-[var(--border)] bg-[var(--surface-alt)] p-2 transition-colors focus-within:border-[var(--accent)] sm:flex-row sm:items-center">
            <input
              id="analyze-url"
              {...FIELDS.analyzeUrl.url}
              className="min-w-0 flex-1 bg-transparent px-3 py-2 text-base text-[var(--text)] placeholder:text-[#5b6672] focus:outline-none"
              value={urlInput}
              placeholder={typedPlaceholder}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") startAnalyze();
              }}
            />
            <button
              type="button"
              onClick={startAnalyze}
              disabled={analyze.isPending || analyzeRecovering}
              className="btn-primary shrink-0 px-6 py-2.5 font-display text-base"
            >
              {analyze.isPending
                ? "Đang đọc trang…"
                : analyzeRecovering
                  ? "Đang chờ kết quả…"
                  : "Phân tích trang"}
            </button>
          </div>
          {urlError && (
            <p className="mt-2 text-sm font-semibold text-[var(--danger)]">
              {urlError}
            </p>
          )}
          {(analyze.isPending || analyzeRecovering) && (
            <AnalysisProgressChecklist stage={jobPoll.data?.job?.stage} />
          )}
          {analyzeRecovering && (
            <p className="mt-2 text-sm text-[var(--dim)]" role="status">
              Trang này nặng nên máy chủ vẫn đang trích xuất — kết quả sẽ
              tự điền vào form ngay khi xử lý xong, bạn không cần bấm lại.
            </p>
          )}
          {analyzeError && (
            <p className="mt-2 text-sm font-semibold text-[var(--danger)]">
              {analyzeError}
            </p>
          )}
          {captureWait && (
            <div
              className="mt-3 rounded-lg border border-[#3b82f6] bg-[#0b1e3a] p-3 text-sm"
              role="status"
            >
              <p className="font-bold text-[#93c5fd]">
                📸 Đang chụp trang tự động qua Companion — không cần chụp tay
              </p>
              <p className="mt-1 text-[var(--dim)]">
                {captureWaitPoll.data?.job?.state === "needs_companion_capture"
                  ? "Chưa thấy Companion: hãy mở Chrome có Companion (bật tiện ích Clone Studio Companion), hệ thống sẽ tự chụp tiếp — không cần dán lại link."
                  : captureWaitPoll.data?.job?.state === "building_draft"
                    ? "Đã chụp xong, đang dựng bản clone từ bản chụp…"
                    : captureWaitPoll.data?.job?.state === "capturing" ||
                        captureWaitPoll.data?.job?.state === "claimed"
                      ? "Companion đang mở trang và chụp toàn bộ (kèm hình học)…"
                      : "Đã xếp hàng chụp — máy này sẽ tự nhận việc trong vài giây…"}
              </p>
              <button
                type="button"
                onClick={() => setCaptureWait(null)}
                className="mt-2 rounded-lg bg-[#1e3a5f] px-3 py-1.5 font-display font-bold text-[#bfdbfe] hover:bg-[#274b7a]"
              >
                Huỷ chờ
              </button>
            </div>
          )}
          {captureFailure && (
            <div
              className="mt-3 rounded-lg border border-[var(--danger)] bg-[#2a0e0e] p-3 text-sm"
              role="alert"
            >
              <p className="font-bold text-[#fca5a5]">
                {captureFailure.stage === "building_draft"
                  ? "⚠ Đã chụp xong nhưng dựng bản clone thất bại"
                  : "⚠ Chụp trang tự động thất bại"}
              </p>
              <p className="mt-1 text-[var(--dim)]">
                Khâu:{" "}
                {captureFailure.stage === "building_draft"
                  ? "Dựng bản clone từ bản chụp"
                  : "Chụp trang"}{" "}
                · Mã lỗi: {captureFailure.code}
              </p>
              <p className="mt-1 text-[var(--dim)]">{captureFailure.message}</p>
              {captureFailure.unitIds.length > 0 && (
                <p className="mt-1 text-[var(--dim)]">
                  Phần bị ảnh hưởng: {captureFailure.unitIds.join(", ")}
                </p>
              )}
              {captureFailureInspect && (
                <p className="mt-1 text-[var(--dim)]">
                  Việc chụp #{captureFailure.jobId} ·{" "}
                  {captureFailure.captureId != null
                    ? `Bản chụp trong Vault #${captureFailure.captureId}`
                    : "Chưa có bản chụp nào trong Vault cho link này"}{" "}
                  · {captureFailure.url}
                </p>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void retryCaptureBuild()}
                  disabled={captureRetrying}
                  className="rounded-lg bg-[#7f1d1d] px-3 py-1.5 font-display font-bold text-[#fecaca] hover:bg-[#991b1b] disabled:opacity-60"
                >
                  {captureRetrying ? "Đang dựng lại…" : "Thử dựng lại"}
                </button>
                <button
                  type="button"
                  onClick={() => setCaptureFailureInspect((v) => !v)}
                  className="rounded-lg bg-[#1e3a5f] px-3 py-1.5 font-display font-bold text-[#bfdbfe] hover:bg-[#274b7a]"
                >
                  Xem bản chụp
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCaptureFailure(null);
                    setUrlInput("");
                    document.getElementById("analyze-url")?.focus();
                  }}
                  className="rounded-lg bg-[#1e3a5f] px-3 py-1.5 font-display font-bold text-[#bfdbfe] hover:bg-[#274b7a]"
                >
                  Dán link khác
                </button>
              </div>
            </div>
          )}
          {lastAnalysis && !analyze.isPending && !analyzeRecovering && lastAnalysis.partial && (
            <div
              className="mt-3 rounded-lg border border-[#f59e0b] bg-[#241a05] p-3 text-sm"
              role="alert"
            >
              <p className="font-bold text-[#fbbf24]">
                ⚠ Phân tích chưa đầy đủ — hãy bấm Phân tích lại
              </p>
              {lastAnalysis.partialNote && (
                <p className="mt-1 text-[var(--dim)]">
                  {lastAnalysis.partialNote} (nhận diện {lastAnalysis.detected} khối · tự điền ~{lastAnalysis.filled} trường — nội dung đã trích vẫn nằm trong form bên dưới.)
                </p>
              )}
              <button
                type="button"
                onClick={startAnalyze}
                disabled={analyze.isPending}
                className="mt-2 rounded-lg bg-[#f59e0b] px-4 py-2 font-display font-extrabold text-black hover:bg-[#fbbf24] disabled:opacity-60"
              >
                Phân tích lại
              </button>{" "}
              <button
                type="button"
                onClick={() => {
                  snapshotSourceSwatches(form.colors);
                  setWizardStep(2);
                }}
                className="mt-2 rounded-lg border border-[#f59e0b] px-4 py-2 font-display font-extrabold text-[#fbbf24] hover:bg-[#f59e0b] hover:text-black"
              >
                Kiểm tra sản phẩm →
              </button>
            </div>
          )}
          {lastAnalysis && !analyze.isPending && !analyzeRecovering && !lastAnalysis.partial && (
            <div className="mt-3 rounded-lg border border-[var(--success)] bg-[#0e2019] p-3 text-sm">
              <p className="font-bold text-[var(--success)]">
                ✓ Đã đọc xong: {lastAnalysis.pageTitle}
              </p>
              <p className="mt-1 text-[var(--dim)]">
                Nguồn dữ liệu:{" "}
                {lastAnalysis.source === "shopify-json"
                  ? "Shopify product JSON (giá, màu, size lấy trực tiếp từ store)"
                  : "Nội dung HTML của trang"}{" "}
                · Tự điền ~{lastAnalysis.filled} trường vào form · Nhận diện{" "}
                {lastAnalysis.detected} khối trên trang và đã bật + sắp xếp
                module theo đúng thứ tự đó · Lấy được{" "}
                {lastAnalysis.galleryImages} ảnh gallery sản phẩm
                {lastAnalysis.pageImages > 0 &&
                  ` và ${lastAnalysis.pageImages} ảnh khác trên trang (banner, ảnh minh hoạ…)`}{" "}
                cùng {lastAnalysis.videos} video từ trang mẫu — chỉ ảnh
                gallery mới vào slider sản phẩm ở bước kiểm tra và trong
                xem trước. Kiểm tra lại các ô bên dưới — nội dung trích từ
                trang mẫu, hãy thay bằng thông tin thật của sản phẩm bạn.
              </p>
              {lastAnalysis.layoutSummary && (
                <p className="mt-1 text-[var(--dim)]">
                  <strong className="text-[var(--text)]">
                    Bố cục nhận diện được:
                  </strong>{" "}
                  {lastAnalysis.layoutSummary}. Xem trước và file xuất bám
                  theo đúng hàng/cột + cỡ chữ này.
                </p>
              )}
              <p className="mt-1 text-[var(--dim)]">
                Về code của trang mẫu: app{" "}
                <strong className="text-[var(--text)]">
                  không sao chép nguyên văn code theme / CSS / JS của trang
                  mẫu
                </strong>{" "}
                (code đó thuộc bản quyền của cửa hàng và tác giả theme gốc).
                Thay vào đó, app tự sinh code mới tương đương từ cấu trúc đã
                trích xuất — slider Before/After và carousel ảnh trong xem
                trước + file xuất là code tự chứa (HTML/CSS/JS viết riêng
                cho app này), dán vào section custom-liquid của theme
                Dawn/Horizon là chạy.
              </p>
              <p className="mt-2">
                <button
                  type="button"
                  className="btn-primary px-4 py-2 text-sm"
                  onClick={() => {
                    snapshotSourceSwatches(form.colors);
                    setWizardStep(2);
                  }}
                >
                  Kiểm tra sản phẩm →
                </button>
              </p>
            </div>
          )}

          {/* Pipeline verdict (Steps 1–5): gate score + remaining
              divergences, source-trace flags, unmapped blocks,
              design tokens and the media-mirror tally. Shown for
              fresh analyses and reopened saved ones alike. */}
          {lastAnalysis && !analyze.isPending && !analyzeRecovering && (
            <div className="card-panel mt-3 border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm">
              <p className="font-bold">
                Đối chiếu với trang gốc
                {lastAnalysis.diff.rounds > 0
                  ? `: khớp ${lastAnalysis.diff.score}/100 · vòng lặp tự sửa đã chạy ${lastAnalysis.diff.rounds} vòng`
                  : " — chưa có dữ liệu đối chiếu cho bản này"}
                {lastAnalysis.mirroredCount > 0 &&
                  ` · ${lastAnalysis.mirroredCount} file media đã tải về storage của app`}
                {lastAnalysis.mirrorFailedCount > 0 &&
                  ` · ${lastAnalysis.mirrorFailedCount} file tải về lỗi (giữ link gốc)`}
              </p>
              <button
                type="button"
                onClick={() => setShowTechDetails((v) => !v)}
                aria-expanded={showTechDetails}
                className="mt-1 text-sm font-semibold text-[var(--accent-strong)] hover:underline"
              >
                {showTechDetails ? "Ẩn chi tiết kỹ thuật ▴" : "Xem chi tiết kỹ thuật ▾"}
              </button>
              {showTechDetails && lastAnalysis.steps.length > 0 && (
                <div className="mt-2 border-t border-[var(--border)] pt-2">
                  <p className="font-semibold">
                    Trạng thái từng bước phân tích
                  </p>
                  <ul className="mt-1 space-y-1">
                    {lastAnalysis.steps.map((s) => (
                      <li key={s.step} className="flex gap-2">
                        <span
                          aria-hidden
                          className={
                            s.ok
                              ? "font-bold text-[var(--success)]"
                              : "font-bold text-[var(--danger)]"
                          }
                        >
                          {s.ok ? "✓" : "✗"}
                        </span>
                        <span>
                          <span className="font-medium">
                            {stepStatusLabel(s.step)}
                          </span>
                          {s.ok ? (
                            <span className="text-[var(--dim)]"> — OK</span>
                          ) : (
                            <span className="text-[var(--danger)]">
                              {" "}
                              — Lỗi: {s.message}
                            </span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {lastAnalysis.steps.some((s) => !s.ok) && (
                    <p className="mt-1 text-[var(--dim)]">
                      Bước bị lỗi đã được hạ cấp mềm: bản clone vẫn mở
                      được và phần còn thiếu/lỗi được ghi rõ ở trên để
                      bạn chụp gửi lại khi cần sửa.
                    </p>
                  )}
                </div>
              )}
              {lastAnalysis.diff.items.length === 0 &&
                lastAnalysis.flags.length === 0 && (
                  <p className="mt-1 text-[var(--dim)]">
                    Không còn lệch nào sau cổng kiểm tra — bản clone
                    khớp kiểm kê trang nguồn.
                  </p>
                )}
              {showTechDetails && lastAnalysis.diff.items.map((it, i) => (
                <p key={i} className="mt-1">
                  <span
                    className={`mr-1 rounded px-1 py-px text-[11px] font-bold ${
                      it.level === "critical"
                        ? "bg-[#fdeceb] text-[#b42318]"
                        : "bg-[#fef6e0] text-[#8a6d00]"
                    }`}
                  >
                    {it.level === "critical" ? "CRITICAL" : "WARNING"}
                  </span>
                  <span className="text-[var(--dim)]">{it.message}</span>
                </p>
              ))}
              {lastAnalysis.flags.map((f, i) => (
                <p key={`flag-${i}`} className="mt-1">
                  <span className="mr-1 rounded bg-[#eef4ff] px-1 py-px text-[11px] font-bold text-[#175cd3]">
                    {f.kind === "email" ? "EMAIL NGUỒN" : "THƯƠNG HIỆU NGUỒN"}
                  </span>
                  <span className="text-[var(--dim)]">
                    “{f.term}” còn nằm trong {f.field} — hãy sửa thành
                    thông tin của bạn.
                  </span>
                </p>
              ))}
              {showTechDetails && lastAnalysis.unmapped.map((n, i) => (
                <p key={`note-${i}`} className="mt-1 text-[var(--dim)]">
                  {n}
                </p>
              ))}
              {showTechDetails && (lastAnalysis.tokens.fontFamily ||
                lastAnalysis.tokens.accentColor ||
                lastAnalysis.tokens.buttonColor) && (
                <p className="mt-1 text-[var(--dim)]">
                  Design tokens từ trang mẫu:{" "}
                  {[
                    lastAnalysis.tokens.fontFamily &&
                      `font ${lastAnalysis.tokens.fontFamily}`,
                    lastAnalysis.tokens.accentColor &&
                      `màu nhấn ${lastAnalysis.tokens.accentColor}`,
                    lastAnalysis.tokens.buttonColor &&
                      `màu nút ${lastAnalysis.tokens.buttonColor}`,
                    lastAnalysis.tokens.background &&
                      `nền ${lastAnalysis.tokens.background}`,
                    lastAnalysis.tokens.buttonRadius > 0 &&
                      `bo góc nút ${lastAnalysis.tokens.buttonRadius}px`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  . Màu nhấn đã áp sẵn vào palette của bản clone.
                </p>
              )}
            </div>
          )}

          {/* Project Dashboard: every saved clone project, with
              search, reopen, duplicate and delete. */}
          <div className="mt-4">
            <h3 className="text-sm font-extrabold uppercase tracking-wide text-[var(--dim)]">
              Dashboard — các dự án clone đã lưu
            </h3>
            <input
              type="search"
              value={dashQuery}
              onChange={(e) => setDashQuery(e.target.value)}
              aria-label="Tìm kiếm dự án clone theo tên hoặc link"
              placeholder="Tìm dự án theo tên trang hoặc link…"
              className="mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-sm text-[var(--text)] placeholder:text-[#5b6672] focus:border-[var(--accent)] focus:outline-none"
            />
            {historyError && (
              <p className="mt-1 text-sm font-semibold text-[var(--danger)]">
                {historyError}
              </p>
            )}
            {history.isPending ? (
              <p className="mt-2 text-sm text-[var(--dim)]">Đang tải…</p>
            ) : history.data && history.data.analyses.length > 0 ? (
              <>
                <div className="mt-3 flex items-center gap-1.5" role="group" aria-label="Chế độ xem dashboard: lưới hoặc danh sách">
                  <button
                    type="button"
                    aria-pressed={dashView === "grid"}
                    onClick={() => setDashView("grid")}
                    className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${dashView === "grid" ? "border-[var(--accent)] text-[var(--accent-strong)]" : "border-[var(--border)] text-[var(--dim)]"}`}
                  >
                    ▦ Lưới
                  </button>
                  <button
                    type="button"
                    aria-pressed={dashView === "list"}
                    onClick={() => setDashView("list")}
                    className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${dashView === "list" ? "border-[var(--accent)] text-[var(--accent-strong)]" : "border-[var(--border)] text-[var(--dim)]"}`}
                  >
                    ☰ Danh sách
                  </button>
                </div>
                {(() => {
                  const q = dashQuery.trim().toLowerCase();
                  const groups = groupAnalysesByUrl(
                    (history.data.analyses as DashAnalysis[]).filter((a) => {
                      if (!q) return true;
                      return (
                        a.pageTitle.toLowerCase().includes(q) ||
                        a.url.toLowerCase().includes(q)
                      );
                    }),
                  );
                  const renderMenu = (a: DashAnalysis) => (
                    <div className="relative shrink-0">
                      <button
                        type="button"
                        aria-haspopup="menu"
                        aria-expanded={dashMenuFor === a.id}
                        aria-label={`Thao tác khác cho ${a.pageTitle}`}
                        onClick={() => setDashMenuFor(dashMenuFor === a.id ? null : a.id)}
                        className="flex min-h-10 min-w-10 items-center justify-center rounded-lg border border-[var(--border)] text-base font-bold text-[var(--dim)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
                      >
                        ⋯
                      </button>
                      {dashMenuFor === a.id && (
                        <>
                          <button
                            type="button"
                            aria-label="Đóng menu thao tác"
                            onClick={() => setDashMenuFor(null)}
                            className="fixed inset-0 z-40 cursor-default bg-transparent"
                          />
                          <div
                            role="menu"
                            aria-label={`Thao tác cho ${a.pageTitle}`}
                            className="absolute right-0 top-11 z-50 w-[210px] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-2xl"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setDashMenuFor(null);
                                duplicate.mutate(a.id);
                              }}
                              disabled={duplicate.isPending}
                              aria-label={`Nhân bản dự án ${a.pageTitle}`}
                              className="min-h-10 w-full rounded-md px-2.5 py-1.5 text-left text-xs font-semibold transition hover:bg-[var(--surface-alt)] disabled:opacity-60"
                            >
                              Nhân bản
                            </button>
                            {renderDeleteButton(a)}
                          </div>
                        </>
                      )}
                    </div>
                  );
                  const renderHistory = (g: { key: string; items: DashAnalysis[] }) =>
                    dashHistoryFor === g.key && g.items.length > 1 ? (
                      <ul className="mt-2 space-y-1 border-t border-[var(--border)] pt-2">
                        {g.items.slice(1).map((a) => (
                          <li key={a.id} className="flex items-center gap-2 text-xs text-[var(--dim)]">
                            <span className="min-w-0 flex-1 truncate">
                              Bản {a.id} · {relativeTimeVi(a.createdAt, Date.now())}
                              {typeof a.gateScore === "number" ? ` · Điểm cổng ${a.gateScore}/100` : a.partial ? " · Chưa đầy đủ" : ""}
                            </span>
                            <button
                              type="button"
                              onClick={() => reopenAnalysis(a.id, { openEditor: true })}
                              aria-label={`Mở bản ${a.id} (${a.pageTitle}) trong editor`}
                              className="shrink-0 rounded-md border border-[var(--border)] px-2 py-1 font-semibold text-[var(--text)] transition hover:border-[var(--accent)]"
                            >
                              Mở
                            </button>
                            <span className="w-[92px] shrink-0">{renderDeleteButton(a)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null;
                  const historyToggle = (g: { key: string; items: DashAnalysis[] }) =>
                    g.items.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => setDashHistoryFor(dashHistoryFor === g.key ? null : g.key)}
                        aria-expanded={dashHistoryFor === g.key}
                        className="mt-1.5 text-xs font-semibold text-[var(--accent-strong)] hover:underline"
                      >
                        Lịch sử ({g.items.length} bản) {dashHistoryFor === g.key ? "▴" : "▾"}
                      </button>
                    ) : null;
                  if (dashView === "list") {
                    return (
                      <ul className="mt-3 space-y-2" data-dash-view="list">
                        {groups.map((g) => {
                          const a = g.items[0]!;
                          const host = hostOfUrl(a.url);
                          return (
                            <li key={g.key} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                              <div className="flex min-h-12 items-center gap-3">
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-sm font-semibold">{a.pageTitle}</span>
                                  <span className="block truncate text-xs text-[var(--dim)]">
                                    {host} · Bản {a.id} · {relativeTimeVi(a.createdAt, Date.now())}
                                    {typeof a.gateScore === "number" ? ` · Điểm cổng ${a.gateScore}/100` : a.partial ? " · Chưa đầy đủ" : ""}
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => reopenAnalysis(a.id, { openEditor: true })}
                                  disabled={reopen.isPending && reopen.variables?.id === a.id}
                                  aria-label={`Mở bản clone ${a.pageTitle} trong editor`}
                                  className="btn-primary shrink-0 px-3 py-1.5 text-sm"
                                >
                                  Mở trình sửa
                                </button>
                                {renderMenu(a)}
                              </div>
                              {renderDeleteError(a)}
                              {historyToggle(g)}
                              {renderHistory(g)}
                            </li>
                          );
                        })}
                      </ul>
                    );
                  }
                  return (
                    <ul className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-dash-view="grid">
                      {groups.map((g) => {
                        const a = g.items[0]!;
                        const host = hostOfUrl(a.url);
                        const imgOk = !!a.previewImage && !imgFailedFor.has(a.id);
                        return (
                          <li key={g.key} className="flex flex-col rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2">
                            <button
                              type="button"
                              onClick={() => reopenAnalysis(a.id, { openEditor: true })}
                              disabled={reopen.isPending && reopen.variables?.id === a.id}
                              aria-label={`Mở bản clone ${a.pageTitle} trong editor`}
                              className="block w-full text-left"
                            >
                              <span className="relative block aspect-[16/10] w-full overflow-hidden rounded-lg bg-[var(--surface-alt)]">
                                {imgOk ? (
                                  <img
                                    src={a.previewImage}
                                    alt=""
                                    onError={() =>
                                      setImgFailedFor((prev) => new Set(prev).add(a.id))
                                    }
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <span className="flex h-full flex-col items-center justify-center gap-1 px-2 text-center">
                                    <span aria-hidden className="font-display text-2xl font-black text-[var(--dim)]">
                                      {host.charAt(0).toUpperCase()}
                                    </span>
                                    <span className="max-w-full truncate text-[11px] text-[var(--dim)]">{host}</span>
                                  </span>
                                )}
                                {reopen.isPending && reopen.variables?.id === a.id && (
                                  <span className="absolute inset-0 flex items-center justify-center bg-black/70 text-xs font-bold text-white">
                                    Đang mở…
                                  </span>
                                )}
                              </span>
                              <span className="mt-2 block truncate text-sm font-semibold leading-snug">
                                {a.pageTitle}
                              </span>
                              <span className="mt-0.5 block truncate text-xs text-[var(--dim)]">
                                {host} · Bản {a.id} · {relativeTimeVi(a.createdAt, Date.now())}
                              </span>
                              <span className="mt-1 inline-block rounded-full border border-[var(--border)] px-2 py-0.5 text-[11px] font-semibold text-[var(--dim)]">
                                {typeof a.gateScore === "number"
                                  ? `Điểm cổng ${a.gateScore}/100`
                                  : a.partial
                                    ? "Phân tích chưa đầy đủ"
                                    : "Chưa có điểm cổng"}
                                {a.partial && typeof a.gateScore === "number" ? " · Chưa đầy đủ" : ""}
                              </span>
                            </button>
                            <div className="mt-auto flex items-center gap-1.5 pt-2">
                              <button
                                type="button"
                                onClick={() => reopenAnalysis(a.id, { openEditor: true })}
                                disabled={reopen.isPending && reopen.variables?.id === a.id}
                                aria-label={`Mở trình sửa cho ${a.pageTitle}`}
                                className="btn-primary flex-1 px-3 py-1.5 text-sm"
                              >
                                Mở trình sửa
                              </button>
                              {renderMenu(a)}
                            </div>
                            {renderDeleteError(a)}
                            {historyToggle(g)}
                            {renderHistory(g)}
                          </li>
                        );
                      })}
                    </ul>
                  );
                })()}
              </>
            ) : (
              <p className="mt-2 text-sm text-[var(--dim)]">
                Chưa có trang nào được phân tích. Dán link đầu tiên ở trên —
                mỗi trang phân tích xong sẽ lưu ở đây để mở lại khi cần
                clone tiếp.
              </p>
            )}
          </div>
        </section>

        {/* Sticky section index: jump to any part of the long form;
            the dot shows whether that part already has content. */}
        <nav
          aria-label="Mục lục các phần của form"
          className="sticky top-2 z-30 mt-6 flex flex-wrap gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)]/95 p-2 shadow-lg backdrop-blur"
        >
          {(
            [
              ["01", "Cài đặt sản phẩm", !!(form.brand.trim() || form.productName.trim())],
            ] as [string, string, boolean | null][]
          ).map(([num, name, filled]) => (
            <button
              key={num}
              type="button"
              onClick={() => setShowStoreSettings(true)}
              className="flex min-h-10 items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-sm font-semibold transition hover:border-[var(--accent)]"
            >
              <span
                aria-hidden
                className={
                  filled === null
                    ? "text-[var(--dim)]"
                    : filled
                      ? "h-2 w-2 rounded-full bg-[var(--success)]"
                      : "h-2 w-2 rounded-full border border-[#5b6672]"
                }
              />
              <span className="text-[var(--accent-strong)]">{num}</span>
              {name}
              <span className="sr-only">
                {filled === null
                  ? ""
                  : filled
                    ? "(đã có nội dung)"
                    : "(chưa có nội dung)"}
              </span>
            </button>
          ))}
          {/* Visual-editor shortcut: the primary way modules get
              edited now (the old per-module form sections were torn
              down at the user's direction). Always visible, in flow
              inside the sticky nav so it can never overlay content. */}
          {!showEditor && (
            <button
              type="button"
              onClick={() => setShowEditor(true)}
              aria-label="Mở trình sửa trực quan"
              className="btn-primary flex min-h-10 items-center gap-1.5 px-3 py-1.5 text-sm"
            >
              ✎ Sửa trực quan
            </button>
          )}
          {/* Full-page preview shortcut on narrow screens. It lives
              INSIDE the sticky nav (normal flow) instead of as a fixed
              floating button: a fixed bottom-right pill overlays page
              content at some scroll positions — it covered this nav's
              own "02" chip in the mobile capture. In flow it can never
              sit on top of anything. */}
          <button
            type="button"
            onClick={() => void openFormCanvas()}
            title={formCanvas.status === "error" ? `Mở canvas lỗi: ${formCanvas.msg ?? ""} — kiểm tra cầu nối đang chạy.` : "Mở canvas cầu nối"}
            aria-label="Mở canvas cầu nối"
            className="btn-primary ml-auto flex min-h-10 items-center gap-1.5 px-3 py-1.5 text-sm font-bold text-white lg:hidden"
          >
            👁 Canvas
          </button>
        </nav>

      </main>

      {/* UI Round P5 — Store Settings drawer: section 01 (AliExpress
          supplier link + store logo) used to sit in Home's main flow
          under the dashboard; it now opens as a right-side drawer
          from the "Cài đặt sản phẩm" button (Home nav + editor top
          bar), so Home below the dashboard grid holds no inputs. */}
      {showStoreSettings && (
        <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label="Cài đặt sản phẩm">
          <button
            type="button"
            aria-label="Đóng cài đặt sản phẩm"
            onClick={() => setShowStoreSettings(false)}
            className="absolute inset-0 h-full w-full cursor-default bg-black/60"
          />
          <div className="absolute right-0 top-0 flex h-full w-full max-w-[430px] flex-col border-l border-[var(--border)] bg-[var(--bg)] shadow-2xl">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
              <h2 className="text-sm font-bold text-[var(--text)]">Cài đặt sản phẩm</h2>
              <button
                type="button"
                onClick={() => setShowStoreSettings(false)}
                aria-label="Đóng cài đặt sản phẩm"
                className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] text-[var(--text)] transition hover:bg-[var(--hover)]"
              >
                ✕
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <SectionCard num="01" title="Trang mẫu & sản phẩm">
              <div className="space-y-4">
                <div>
                  <TextField
                    label="Link AliExpress của sản phẩm (nguồn hàng DSers)"
                    value={form.supplierUrl}
                    onChange={(v) => patch({ supplierUrl: v })}
                    placeholder="https://www.aliexpress.com/item/…"
                  />
                  <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
                    Sản phẩm được import vào Shopify qua DSers từ link này trước, rồi mới gán template clone.
                  </p>
                  {supplierWarning && (
                    <p className="mt-1 text-sm font-semibold text-[#fbbf24]">
                      ⚠ {supplierWarning}
                    </p>
                  )}
                </div>
                <div>
                  <span className={labelCls}>
                    Logo cửa hàng (đặt ở bước 3 của wizard, sửa lại tại
                    đây bất cứ lúc nào)
                  </span>
                  <ImagePicker
                    minimal
                    framePrefix="LOGO"
                    label="Logo cửa hàng"
                    value={form.logoUrl}
                    images={form.images}
                    onChange={(v) => patch({ logoUrl: v })}
                    emptyStatus="Chưa có logo"
                  />
                </div>
              </div>
            </SectionCard>
            </div>
          </div>
        </div>
      )}

      {/* The 3-step clone wizard: step 2 confirms exactly what the
          analysis pulled; step 3 sets brand, logo and palette. All
          steps edit the same form state; finishing just closes the
          wizard and lands in section 01 of the filled form. */}
      {wizardStep === 2 && (
        <ConfirmStep
          form={form}
          partial={lastAnalysis?.partial ?? false}
          partialNote={lastAnalysis?.partialNote ?? ""}
          onPatch={patch}
          onBack={backToLinkInput}
          onContinue={() => setWizardStep(3)}
          onClose={finishWizard}
          onAnalyzeAnother={backToLinkInput}
          onUseSample={() => {
            formSeededRef.current = true;
            setCurrentAnalysisId(null);
                setForm(insoleAirSample());
            setModules(defaultModules());
            finishWizard();
          }}
          onBlank={() => {
            formSeededRef.current = true;
            setCurrentAnalysisId(null);
                setForm(blankForm());
            setModules(defaultModules());
            finishWizard();
          }}
        />
      )}
      {wizardStep === 3 && (
        <BrandStep
          form={form}
          sourceSwatches={sourceSwatches}
          onPatch={patch}
          onBack={() => setWizardStep(2)}
          onFinish={finishWizard}
        />
      )}

      {/* Visual editor: full-page preview as a clickable canvas with
          a settings panel per module/block, over the same draft. */}
      {showEditor && (
        <EditorView
          form={form}
          modules={modules}
          opts={opts}
          analysisId={currentAnalysisId}
          autoVerifyJob={
            autoVerifyJob && currentAnalysisId === autoVerifyJob.analysisId
              ? autoVerifyJob
              : null
          }
          onAutoJobStarted={(jobId) => {
            const w = autoJobWatchRef.current;
            if (w && w.jobId === jobId) w.started = true;
          }}
          onPatch={patch}
          onModulesChange={setModules}
          onRestore={(f, m) => {
            setForm(f);
            setModules(m);
          }}
          onClose={() => setShowEditor(false)}
          onOpenStoreSettings={() => setShowStoreSettings(true)}
        />
      )}

      {/* (Lối A: the in-app full-page preview overlay retired —
          the bridge canvas tab is the full-page preview now.) */}
    </div>
  );
}
