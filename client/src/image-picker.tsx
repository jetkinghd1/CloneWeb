// Shared per-frame image assignment control (the Blocky-style media
// picker): current-image tile or a plain placeholder tile, a URL
// input, an upload-from-device button (the file is read on the user's
// own machine into a data URL stored in the very same field), and ONE
// compact dropdown of the clone's extracted media labelled by group
// (gallery vs page). Used by the form (logo, intro media) and by the
// visual editor's settings panel alike.

import { useRef, useState, type ChangeEvent } from "react";
import type { MediaImage } from "./clone-shared";

const inputCls =
  "min-w-0 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-[15px] text-[var(--text)] placeholder:text-[#5b6672] focus:border-[var(--accent)] focus:outline-none";

// Read an image file the user picked on their own device into a data
// URL stored in the form field itself. Files up to ~2 MB are stored
// as-is; larger files are redrawn through a canvas down to at most
// 512px on the long edge and re-encoded as WebP (PNG fallback) so a
// big phone photo cannot bloat the clone or its exports. SVG stays
// vector under the direct limit; an oversized SVG is rejected.
async function imageFileToDataUrl(file: File): Promise<string> {
  const MAX_DIRECT = 2 * 1024 * 1024;
  const readAsDataUrl = (f: Blob) =>
    new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error("read failed"));
      r.readAsDataURL(f);
    });
  if (file.size <= MAX_DIRECT) return readAsDataUrl(file);
  if (file.type === "image/svg+xml") throw new Error("svg too large");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const cx = canvas.getContext("2d");
    if (!cx) throw new Error("no 2d context");
    cx.drawImage(bitmap, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.9),
    );
    if (blob) return readAsDataUrl(blob);
    return canvas.toDataURL("image/png");
  } finally {
    bitmap.close();
  }
}


// Per-card UGC video assignment, modelled on ImagePicker below:
// a status tile (the card's poster), a paste-a-link input and an
// upload-from-device button. Uploads are read on the user's own
// machine into a data URL stored in the very same field — but a
// video data URL inflates the saved draft payload, so files over
// 4 MB are rejected with a clear message pointing at the link
// route instead. A stored data URL is never poured back into the
// link input (it would flood the field); the status line reads
// "Video tải từ máy" instead.
export function VideoAssignField({
  label,
  poster,
  value,
  onChange,
}: {
  label: string;
  poster?: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState("");
  const [uploading, setUploading] = useState(false);
  const MAX_VIDEO_BYTES = 4 * 1024 * 1024;
  async function handleUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadError("");
    if (file.size > MAX_VIDEO_BYTES) {
      setUploadError(
        "File video quá lớn để nhúng trực tiếp (tối đa 4MB) — hãy dán link video thay thế.",
      );
      return;
    }
    setUploading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error("read failed"));
        r.readAsDataURL(file);
      });
      onChange(dataUrl);
    } catch {
      setUploadError(
        "Không đọc được file video này — hãy thử MP4, WebM hoặc MOV khác, hoặc dán link video thay thế.",
      );
    } finally {
      setUploading(false);
    }
  }
  const hasValue = value.trim() !== "";
  const isDataUrl = value.startsWith("data:");
  return (
    <div
      data-video-assign
      className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-3"
    >
      <div className="flex items-center gap-3">
        {poster ? (
          <span
            aria-hidden
            data-shell-media-placeholder
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-[#232d3d] text-lg"
          >
            🎬
          </span>
        ) : (
          <span
            aria-hidden
            className="block h-14 w-14 shrink-0 rounded-lg bg-[#232d3d]"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold leading-tight">
            KHUNG VIDEO — {label}
          </p>
          <p className="mt-0.5 truncate text-[13px] text-[var(--dim)]">
            {hasValue
              ? isDataUrl
                ? "Video tải từ máy"
                : value.replace(/^https?:\/\//, "")
              : "Chưa có video — dán link hoặc tải lên"}
          </p>
          <button
            type="button"
            aria-label={`Tải video từ máy cho ${label}`}
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="mt-1 text-[13px] font-bold text-[var(--accent-strong)] underline-offset-2 transition hover:underline disabled:opacity-60"
          >
            {uploading ? "Đang đọc file…" : "⬆ Tải lên của riêng bạn"}
          </button>
        </div>
        {hasValue && (
          <button
            type="button"
            aria-label={`Xoá video ${label}`}
            onClick={() => onChange("")}
            className="flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-lg leading-none text-[var(--dim)] transition hover:border-[var(--danger)] hover:text-[var(--danger)]"
          >
            ×
          </button>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime"
        aria-label={`Chọn file video từ máy cho ${label}`}
        className="hidden"
        onChange={handleUpload}
      />
      {uploadError && (
        <p className="mt-1.5 text-sm font-semibold text-[var(--danger)]">
          {uploadError}
        </p>
      )}
      <input
        aria-label={`Link video ${label}`}
        className={`${inputCls} mt-2.5`}
        value={isDataUrl ? "" : value}
        placeholder="Dán link video vào đây…"
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

// Per-frame image assignment — ONE picker design used by every
// remaining media field, modelled on GetBlocky's media control: a
// dashed container holding the current-image tile (a PLAIN
// soft-coloured tile with no text inside while the field is empty),
// the field caption as a form label, a status line, and three ways to
// fill the field: paste a URL, upload a file from the device (stored
// as a data URL in the very same field, so preview + exports treat it
// identically), or pick from the clone's extracted media via ONE
// compact dropdown (labels only, no thumbnail wall). A clear button
// empties the field again.
export function ImagePicker({
  label,
  value,
  images,
  onChange,
  framePrefix = "KHUNG ẢNH",
  emptyStatus,
  minimal = false,
}: {
  label: string;
  value: string;
  images: MediaImage[];
  onChange: (v: string) => void;
  framePrefix?: string;
  // Status line shown while the field is empty (the Logo control
  // passes "Chưa có logo").
  emptyStatus?: string;
  // Minimal mode: tile + status + upload only — no URL-paste input
  // and no extracted-media dropdown. Form section 01's Logo control
  // uses it (the user trimmed that panel to just the tile + upload;
  // the full picker, URL field included, still lives in wizard
  // step 3 and the visual editor's panels).
  minimal?: boolean;
}) {
  const pool = images.filter((im) => im.url.trim());
  // Dropdown labels: group (gallery vs page) + position within the
  // group + file name, so the user can tell the clone's media apart
  // without thumbnails.
  const counters = { gallery: 0, page: 0 };
  const poolOptions = pool.map((im) => {
    const group = im.origin === "page" ? "page" : "gallery";
    counters[group] += 1;
    const file =
      (im.url.split("?")[0] ?? im.url).split("/").pop() || im.url;
    return {
      url: im.url,
      label: `${group === "page" ? "Ảnh trang" : "Ảnh gallery"} ${counters[group]} · ${file.length > 42 ? `${file.slice(0, 42)}…` : file}`,
    };
  });
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState("");
  const [uploading, setUploading] = useState(false);
  async function handleUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    setUploadError("");
    try {
      onChange(await imageFileToDataUrl(file));
    } catch {
      setUploadError(
        "Không xử lý được file ảnh này — hãy thử PNG, JPG, WebP, SVG hoặc GIF khác, hoặc dán link ảnh thay thế.",
      );
    } finally {
      setUploading(false);
    }
  }
  const hasValue = value.trim() !== "";
  return (
    <div
      data-image-picker
      className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-3"
    >
      <div className="flex items-center gap-3">
        {hasValue ? (
          <span
            aria-hidden
            data-shell-media-placeholder
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-[#232d3d] text-lg"
          >
            🖼
          </span>
        ) : (
          <span
            aria-hidden
            className="block h-14 w-14 shrink-0 rounded-lg bg-[#232d3d]"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold leading-tight">
            {framePrefix} — {label}
          </p>
          <p className="mt-0.5 truncate text-[13px] text-[var(--dim)]">
            {hasValue
              ? value.startsWith("data:image/")
                ? "Ảnh tải từ máy"
                : value.replace(/^https?:\/\//, "")
              : (emptyStatus ?? "Chưa có ảnh")}
          </p>
          <button
            type="button"
            aria-label={`Tải ảnh từ máy cho ${label}`}
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="mt-1 text-[13px] font-bold text-[var(--accent-strong)] underline-offset-2 transition hover:underline disabled:opacity-60"
          >
            {uploading ? "Đang xử lý…" : "⬆ Tải lên của riêng bạn"}
          </button>
        </div>
        {hasValue && (
          <button
            type="button"
            aria-label={`Xoá ảnh ${label}`}
            onClick={() => onChange("")}
            className="flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-lg leading-none text-[var(--dim)] transition hover:border-[var(--danger)] hover:text-[var(--danger)]"
          >
            ×
          </button>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
        aria-label={`Chọn file ảnh từ máy cho ${label}`}
        className="hidden"
        onChange={handleUpload}
      />
      {uploadError && (
        <p className="mt-1.5 text-sm font-semibold text-[var(--danger)]">
          {uploadError}
        </p>
      )}
      {!minimal && (
        <input
          aria-label={`Link ảnh ${label}`}
          className={`${inputCls} mt-2.5`}
          value={value}
          placeholder="Dán link ảnh vào đây…"
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {!minimal && poolOptions.length > 0 && (
        <select
          aria-label={`Chọn ảnh đã trích cho ${label}`}
          className={`${inputCls} mt-2`}
          value=""
          onChange={(e) => {
            if (e.target.value) onChange(e.target.value);
          }}
        >
          <option value="">Chọn từ ảnh đã trích…</option>
          {poolOptions.map((o, i) => (
            <option key={i} value={o.url}>
              {o.label}
            </option>
          ))}
        </select>
      )}
      {!minimal && framePrefix === "LOGO" && value.startsWith("data:image/") && (
        <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
          Logo tải từ máy sẽ nhúng thẳng vào bản HTML/offline; khi gắn
          lên Shopify hãy tải logo lên Files của store rồi dán link vào
          đây.
        </p>
      )}
    </div>
  );
}
