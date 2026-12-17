// Visual editor ("✎ Sửa trực quan"), modelled on the GetBlocky editor
// the user works in: the full cloned page IS the canvas — clicking a
// module on the page, or a sub-block inside the buy box (gallery,
// title, price, colours, sizes, bundle example, benefits) or a single
// FAQ row, selects it with a strong outline + label chip and opens
// that unit's own real fields in the settings panel on the right.
// Every keystroke writes into the SAME form + modules state the form
// sections and the wizard use (single source of truth), so the canvas
// re-renders in the same frame — there is no Apply button.
//
// Editing is local state + rendering: no server action, no AI
// call. The canvas follows the media rule in AGENTS.md ("Canvas
// Preview & Asset Path Rules"): it renders in THIS document via
// the same <Preview> renderer as the form's live preview — no
// iframe, no srcDoc — so media keep their relative "./blobs/…"
// paths and resolve exactly like the form preview, and the
// canvas counts its own images' naturalWidth as a verification
// gate (see the canvas section inside the component). Only
// analyzing a NEW link (the "Phân tích trang" step back in the
// form) talks to the server, exactly as before.

import {
useCallback,
useEffect,
useMemo,
useRef,
useState,
type ReactNode,
} from "react";
import {
DETAILS_BLOCK_LABEL_EN,
MODULES,
addItem,
applyBrandReplacement,
benefitItem,
blockHidden,
buildEditorTree,
colorSwatchType,
countdownEndUncertain,
countdownModelFromForm,
coverageFromForm,
detailsBlockOrder,
detailsBlockPresent,
faqItem,
featureItem,
formFieldsFromCountdownModel,
galleryImages,
headingTextFor,
hexForColorName,
isVideoMediaUrl,
moduleLabelEnTree,
moduleStyleFor,
libraryValuesFor,
moveItem,
normalizeHex,
pageLabels,
parseEvidence,
removeAt,
stepStatusLabel,
swatchTypeForColorName,
TITLE_TEXT_MODULES,
treePathToNode,
withUgcVideo,
type BundleTierForm,
type CloneForm,
type EditorTreeNode,
type MediaImage,
type ModuleState,
type ModuleStyle,
  UNKNOWN_ACCENT_HEX,
  REPORT_SAVE_RETRY_DELAYS_MS,
} from "./clone-shared";
import {
  ICON_TOTAL,
  iconByCode,
  iconDef,
  iconName,
  iconSvgString,
  searchIcons,
  type IconSlot,
} from "./icons";
import { SlotIcon } from "./icon-glyph";
import {
  universalGroups,
  type SchemaGroup,
  type SchemaSetting,
} from "./settings-schema";
import {
  controlForSettingType,
  librarySchemaForNode,
  visibleLibraryGroups,
  type LibrarySetting,
  type SchemaValues,
} from "./schema-library";
import { ImagePicker, VideoAssignField } from "./image-picker";

import {
  CodeEditorPage,
  codeFileForNode,
  type CodePageFile,
} from "./code-editor";
import { buildTemplate, downloadFile, formatLiquidCode, generatedCodeForNode, selectedTierPrice, selectedTierTotal, type ExportOptions } from "./export";
import {
  buildCanvasFiles,
  canvasIdForAnalysis,
  canvasPackageVersion,
  pollCanvasEvents,
  postCanvasState,
  pushCanvasPackage,
} from "./canvas-bridge";
import {
  BUNDLE_TIER_FIELDS,
  BUNDLE_WIDGET_FIELDS,
  bundleDataFromForm,
  bundleDiagnosticModel,
  bundleFormPatchFromModel,
  normalizeBundleTypography,
  type BundleTextStyle,
  type BundleTypography,
} from "./modules/bundle/schema";
import { BundleDiagnosticCard } from "./modules/bundle/BundleRenderer";
import { analyzePastedBundleHtml } from "./modules/bundle/detect";
import { CountdownDiagnosticCard } from "./modules/countdown/CountdownRenderer";
import { detectCountdown } from "./modules/countdown/detect";
import {
  applyShopifyTemplateToState,
  buildLocalPreviewFiles,
  buildShopifyProject,
  checkLocalPreviewBridge,
  LOCAL_PREVIEW_BRIDGE_BASE,
  downloadLocalPreviewZip,
  downloadSingleFilePreviewHtml,
  downloadMediaZip,
  exportShopifyZip,
  productHandle,
  pushLocalPreviewToBridge,
  type LocalPreviewMeta,
  type LocalPreviewOmitted,
  type LocalPreviewSkipped,
} from "./shopify-export";
import {
  captureAppCanvasDiagnostics,
  checkBridgeCapabilities,
  deriveManifestFields,
  computeVerificationReport,
  viewportAdmissionGate,
  viewportLockMismatchReason,
  fetchBridgeManifest,
  fetchBridgeTelemetry,
  pushVerificationToBridge,
  unverifiedReasonForBridgeFailure,
  type CloneProbeTelemetry,
  type SourceBehaviorManifest,
  type VerificationExpectation,
  type VerificationReport,
} from "./verification";
import {
  RATCHET_LOCKED_DEFECTS,
  RATCHET_LOCKED_SECTIONS,
  RATCHET_OPEN_DEFECTS,
} from "./ratchet-info";
import { buildVerificationCensus } from "./verification-census";
import { buildVerificationFiles } from "./verification-probe";
import { type AutoVerificationJobRef } from "./bridge-transport";

// Build 80 (ruling step 3): hard cap for one auto-
// verification run (90s/job; steps inside are bounded
// individually — push abort, telemetry poll windows).
const VERIFICATION_RUN_CAP_MS = 90_000;
import { api } from "./api";


import { BUILD_ID } from "./build-info";
import { useDevMode } from "./dev-mode";



// Build Stamp (§7b rule 10 — Checkpoint ≠ Live): the build this
// tab is actually running, logged once so any console screenshot
// settles repo ↔ live ↔ tab disagreements mechanically.
console.info(`[Clone Studio Pro] build ${BUILD_ID}`);

// Inspector typography follows the shopify-theme-editor-ui skill
// verbatim (user decision, 2026-11-26): compact 12–13px controls.
const pInputCls =
  "min-w-0 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-[13px] text-[var(--text)] placeholder:text-[#5b6672] focus:border-[var(--accent)] focus:outline-none";
const pRowInputCls =
  "min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-[13px] text-[var(--text)] placeholder:text-[#5b6672] focus:border-[var(--accent)] focus:outline-none";
const pLabelCls = "mb-1 block text-[13px] font-medium text-[var(--dim)]";
const btnCls =
  "rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-semibold transition hover:border-[var(--accent)] disabled:opacity-40";
// Top Bar buttons (shopify-theme-editor-ui skill frame): 32px tall,
// 13px, light hover fill; the pressed state keeps a light-grey fill.
const tbBtnCls =
  "flex h-8 shrink-0 items-center justify-center gap-1 rounded-md px-2 text-[13px] font-medium text-[var(--text)] transition hover:bg-[var(--hover)] disabled:opacity-40";
const tbBtnOnCls = "bg-[#e8e9eb] hover:bg-[#e8e9eb]";

function PField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className={pLabelCls}>{label}</span>
      {children}
    </div>
  );
}

function PText({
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
    <PField label={label}>
      <input
        aria-label={label}
        className={pInputCls}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </PField>
  );
}

function PArea({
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
    <PField label={label}>
      <textarea
        aria-label={label}
        className={pInputCls}
        value={value}
        rows={rows}
        onChange={(e) => onChange(e.target.value)}
      />
    </PField>
  );
}

// Collapsible panel group, Shopify mould: groups are separated by
// a hairline and headed by a bold title — no rounded box around
// each group (the {% schema %} "header" entries become these
// titles; see settings-schema.ts). Default open.
function PanelGroup({
  title,
  children,
  defaultOpen = true,
}: {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-t border-[var(--border)] pt-3 first:border-t-0 first:pt-0">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Nhóm ${title}`}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between py-1 text-left text-[13px] font-semibold"
      >
        {title}
        <span aria-hidden className="text-[var(--dim)]">
          {open ? "▾" : "▸"}
        </span>
      </button>
      {open && <div className="space-y-3 pb-1 pt-2">{children}</div>}
    </div>
  );
}

// --- Shopify-mould control primitives -------------------------------
// EVERY setting row uses the strict 2-column grid (Việc 2 spec):
// label column 110px + control column 1fr, vertically centred —
// nothing can overlap at any panel width. Labels are 15px gray-700
// (user 2026-11-27 15:22: panel text raised from 12–13px to 15px),
// truncated with an ellipsis when long; helper text never sits
// inside the row — it goes UNDER its control at 11px muted. The
// control's shape follows the setting's schema type (segmented for
// radio, toggle for checkbox, dropdown for select, slider + px box
// for range, colour picker with Clear, dashed media picker).
function PRow({
  label,
  info,
  children,
}: {
  label: string;
  info?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="grid grid-cols-[110px_minmax(0,1fr)] items-center gap-3">
        <span
          title={label}
          className="min-w-0 truncate text-[13px] text-[var(--dim)]"
        >
          {label}
        </span>
        <div className="flex min-w-0 items-center gap-2">{children}</div>
      </div>
      {info ? (
        <p
          title={info}
          className="mt-1 truncate pl-[122px] text-[12px] leading-snug text-[var(--dim)]"
        >
          {info}
        </p>
      ) : null}
    </div>
  );
}

// Pill toggle for a schema "checkbox" setting (Việc 2 spec):
// ~32px wide, dark/black when on, white knob.
function PToggle({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <PRow label={label}>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!value)}
        className={`relative h-[18px] min-h-0 w-8 shrink-0 rounded-full transition ${
          value ? "bg-[var(--hover)]" : "bg-[var(--hover)]"
        } disabled:opacity-40`}
      >
        <span
          aria-hidden
          className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-all ${
            value ? "left-[16px]" : "left-[2px]"
          }`}
        />
      </button>
    </PRow>
  );
}

function PSegmented({
  label,
  value,
  options,
  onChange,
  disabled,
  dense,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  disabled?: boolean;
  /** Tight padding + 11px labels so three-word option sets
   *  (Left / Center / Right) fit the control column untruncated. */
  dense?: boolean;
}) {
  return (
    <PRow label={label}>
      <div
        role="group"
        aria-label={label}
        className="flex h-8 min-w-0 flex-1 gap-[3px] rounded-[10px] bg-[#edeef0] p-[3px]"
      >
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={value === o.value}
            aria-label={`${label}: ${o.label}`}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            style={dense ? { fontSize: 11 } : undefined}
            className={`min-h-0 min-w-0 flex-1 truncate rounded-[7px] ${dense ? "px-0.5" : "px-2 text-xs"} font-medium transition ${
              value === o.value
                ? "bg-[var(--surface)] font-semibold text-[var(--text)] shadow-sm"
                : "text-[#5c5f62] hover:text-[var(--text)]"
            } disabled:opacity-40`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </PRow>
  );
}

function PSelect({
  label,
  value,
  options,
  onChange,
  info,
  disabled,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  info?: string | null;
  disabled?: boolean;
}) {
  return (
    <PRow label={label} info={info}>
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-2 text-xs text-[var(--text)] disabled:opacity-40"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </PRow>
  );
}

function PColor({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <PRow label={label}>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <input
          type="color"
          aria-label={label}
          value={normalizeHex(value, "#1c1c1e")}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="h-5 w-5 shrink-0 rounded-[4px] border border-[var(--border)] bg-[var(--surface-alt)] disabled:opacity-40"
        />
        <input
          aria-label={`${label} (mã hex)`}
          value={value}
          placeholder="transparent"
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-2 text-xs text-[var(--text)] disabled:opacity-40"
        />
      </div>
      {value.trim() && !disabled && (
        <button
          type="button"
          aria-label={`Xoá ${label}`}
          onClick={() => onChange("")}
          className="shrink-0 rounded-md border border-[var(--border)] px-2 py-1 text-xs font-semibold"
        >
          Clear
        </button>
      )}
    </PRow>
  );
}

// Desktop + mobile px sliders for one text size, in the shape of
// Blocky's "Text size / Mobile text size" rows: a range slider plus
// an editable px box, both writing the same value.
// One px slider row (range + number input), same shape as SizePair's
// rows — used for spacing and focal-point style controls.
function PxSlider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "px",
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (n: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid grid-cols-[110px_minmax(0,1fr)] items-center gap-3">
      <span
        title={label}
        className="min-w-0 truncate text-[13px] text-[var(--dim)]"
      >
        {label}
      </span>
      <div className="flex min-w-0 items-center gap-2">
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          className="csp-range min-w-0 flex-1 disabled:opacity-40"
          style={{
            background: `linear-gradient(to right, #202223 ${((value - min) / Math.max(1, max - min)) * 100}%, #d2d5d9 ${((value - min) / Math.max(1, max - min)) * 100}%)`,
          }}
        />
        <span className="flex shrink-0 items-center gap-1">
          <input
            type="number"
            aria-label={`${label} (${unit})`}
            min={min}
            max={max}
            step={step}
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(Number(e.target.value))}
            className="h-7 min-h-0 w-14 rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-1.5 text-xs text-[var(--text)] disabled:opacity-40"
          />
          <span className="text-[11px] text-[var(--dim)]">{unit}</span>
        </span>
      </div>
    </div>
  );
}

function SizePair({
  label,
  desktop,
  mobile,
  onChange,
}: {
  label: string;
  desktop: number;
  mobile: number;
  onChange: (p: { desktop: number; mobile: number }) => void;
}) {  const row = (
    name: string,
    value: number,
    min: number,
    max: number,
    set: (n: number) => void,
  ) => (
    <div className="grid grid-cols-[110px_minmax(0,1fr)] items-center gap-3">
      <span className="min-w-0 truncate text-[13px] text-[var(--dim)]">{name}</span>
      <div className="flex min-w-0 items-center gap-2">
        <input
          type="range"
          aria-label={`${label} — ${name}`}
          min={min}
          max={max}
          step={1}
          value={value}
          onChange={(e) => set(Number(e.target.value))}
          className="csp-range min-w-0 flex-1"
          style={{
            background: `linear-gradient(to right, #202223 ${((value - min) / Math.max(1, max - min)) * 100}%, #d2d5d9 ${((value - min) / Math.max(1, max - min)) * 100}%)`,
          }}
        />
        <span className="flex shrink-0 items-center gap-1">
          <input
            type="number"
            aria-label={`${label} — ${name} (px)`}
            min={min}
            max={max}
            value={value}
            onChange={(e) => set(Number(e.target.value))}
            className="h-7 min-h-0 w-14 rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-1.5 text-xs text-[var(--text)]"
          />
          <span className="text-[11px] text-[var(--dim)]">px</span>
        </span>
      </div>
    </div>
  );
  return (
    <div>
      <span className={pLabelCls}>{label}</span>
      <div className="space-y-2">
        {row("Desktop", desktop, 12, 64, (n) =>
          onChange({ desktop: n, mobile }),
        )}
        {row("Mobile", mobile, 10, 56, (n) =>
          onChange({ desktop, mobile: n }),
        )}
      </div>
    </div>
  );
}

// One list item's editing shell: a titled box with move-up / move-down
// / remove buttons in its header and the item's fields below.
function ItemShell({
  title,
  onUp,
  onDown,
  onRemove,
  children,
}: {
  title: string;
  onUp: () => void;
  onDown: () => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  const small =
    "flex min-h-8 min-w-8 items-center justify-center rounded-md border border-[var(--border)] px-1.5 text-sm font-bold text-[var(--dim)] transition hover:border-[var(--accent)] hover:text-[var(--text)]";
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
      <div className="mb-2 flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[13px] font-bold text-[var(--dim)]">
          {title}
        </span>
        <button
          type="button"
          aria-label={`Đưa lên trên: ${title}`}
          onClick={onUp}
          className={small}
        >
          ↑
        </button>
        <button
          type="button"
          aria-label={`Đưa xuống dưới: ${title}`}
          onClick={onDown}
          className={small}
        >
          ↓
        </button>
        <button
          type="button"
          aria-label={`Xoá: ${title}`}
          onClick={onRemove}
          className={`${small} hover:border-[var(--danger)] hover:text-[var(--danger)]`}
        >
          ×
        </button>
      </div>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

function AddRowBtn({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-10 w-full rounded-lg border border-dashed border-[var(--border)] py-2 text-sm font-semibold text-[var(--dim)] transition hover:border-[var(--accent)] hover:text-[var(--accent-strong)]"
    >
      + {label}
    </button>
  );
}

// Icon slot editor, modelled on GetBlocky's icon picker: a
// "Material icon name" field at the top (the selected glyph beside
// its official Material Symbols code — typing a known code there
// selects it), a "Search icons or type a code..." filter under it,
// and a scrollable grid of the embedded Material Symbols library
// (thousands of glyphs, fully offline). Under the grid: the icon
// width and an optional image icon via the shared media picker (an
// image icon replaces the glyph, like Shopify's Icon block).
function IconField({
  label,
  slot,
  images,
  onChange,
}: {
  label: string;
  slot: IconSlot;
  images: MediaImage[];
  onChange: (s: IconSlot) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  // Draft of the "Material icon name" field; null = mirror the
  // current selection's resolved code.
  const [codeDraft, setCodeDraft] = useState<string | null>(null);
  // The library holds the full Material Symbols set (thousands of
  // glyphs): search matches official names AND Vietnamese/keyword
  // aliases, and the grid renders at most the first 120 matches so
  // it stays responsive — typing narrows it further.
  const matches = searchIcons(q);
  const shownIcons = matches.slice(0, 120);
  const resolved = iconDef(slot.icon);
  const selectedCode = slot.iconImage.trim()
    ? ""
    : (resolved?.id ?? slot.icon);
  const codeValue = codeDraft ?? selectedCode;
  const codeKnown = codeValue.trim() !== "" && !!iconByCode(codeValue);

  function pickIcon(id: string) {
    setCodeDraft(null);
    onChange({ ...slot, icon: id, iconImage: "" });
  }
  function onCodeChange(v: string) {
    setCodeDraft(v);
    const def = iconByCode(v);
    if (def) pickIcon(def.id);
  }
  function onSearchEnter() {
    const def = iconByCode(q);
    if (def) pickIcon(def.id);
  }
  return (
    <div>
      <span className={pLabelCls}>{label}</span>
      <div className="flex items-center gap-2">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-alt)]">
          {/* Glyph colour is currentColor, never a hardcoded hex:
              this field lives in the LIGHT-themed editor subtrees
              (inspector / theme sidebar override --text to #202223
              on white surfaces), so the old dark-shell foreground
              #f4f6f8 painted near-white glyphs on near-white tiles
              and the whole picker grid looked empty. currentColor
              follows the panel text colour in both themes. */}
          <SlotIcon slot={slot} color="currentColor" filled fallback="" />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm">
          {slot.iconImage.trim()
            ? "Icon dạng ảnh"
            : slot.icon
              ? iconName(slot.icon)
              : "Chưa chọn icon"}
        </span>
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${open ? "Đóng" : "Mở"} bộ chọn icon cho ${label}`}
          onClick={() => setOpen((o) => !o)}
          className={`${btnCls} shrink-0 px-2.5 py-1.5`}
        >
          {open ? "Đóng" : "Đổi icon"}
        </button>
      </div>
      {open && (
        <div className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] p-2.5">
          <span className={pLabelCls}>Tên biểu tượng Material</span>
          <div className="flex items-center gap-2">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)]">
              {resolved && !slot.iconImage.trim() ? (
                <span
                  className="inline-flex"
                  dangerouslySetInnerHTML={{
                    __html: iconSvgString(resolved.id, {
                      width: 22,
                      color: "currentColor",
                      filled: true,
                    }),
                  }}
                />
              ) : (
                <span className="text-base text-[var(--dim)]">—</span>
              )}
            </span>
            <input
              aria-label="Tên biểu tượng Material"
              className={`${pInputCls} min-w-0 flex-1 font-mono text-[13px]`}
              value={codeValue}
              placeholder="vd: local_shipping"
              spellCheck={false}
              onChange={(e) => onCodeChange(e.target.value)}
              onBlur={() => setCodeDraft(null)}
            />
          </div>
          <p className="mt-1 text-xs text-[var(--dim)]">
            {slot.iconImage.trim()
              ? "Đang dùng icon dạng ảnh — chọn 1 icon trong lưới để quay lại icon vẽ."
              : codeValue.trim() === ""
                ? "Gõ đúng mã Material (vd: local_shipping, verified) để chọn ngay."
                : codeKnown
                  ? `Mã hợp lệ: ${iconByCode(codeValue)?.id}`
                  : "Mã này chưa có trong thư viện — gõ tiếp hoặc chọn trong lưới bên dưới."}
          </p>
          <input
            aria-label="Tìm biểu tượng hoặc nhập mã"
            className={`${pInputCls} mt-2.5`}
            value={q}
            placeholder="Tìm biểu tượng hoặc nhập mã..."
            spellCheck={false}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onSearchEnter();
            }}
          />
          <div className="mt-2 grid max-h-64 grid-cols-6 gap-1 overflow-y-auto pr-0.5">
            <button
              type="button"
              aria-label="Không dùng icon"
              title="Không dùng icon"
              onClick={() => {
                setCodeDraft(null);
                onChange({ ...slot, icon: "" });
              }}
              className="flex h-10 items-center justify-center rounded-md border border-[var(--border)] text-base text-[var(--dim)] transition hover:border-[var(--danger)] hover:text-[var(--danger)]"
            >
              ✕
            </button>
            {shownIcons.map((ic) => (
              <button
                key={ic.id}
                type="button"
                aria-label={`Chọn icon ${ic.id}`}
                aria-pressed={resolved?.id === ic.id && !slot.iconImage.trim()}
                title={`${ic.name} · ${ic.id}`}
                onClick={() => pickIcon(ic.id)}
                className={`flex h-10 items-center justify-center rounded-md border transition ${
                  resolved?.id === ic.id && !slot.iconImage.trim()
                    ? "border-[var(--accent)] bg-[#2a1608] text-[#f4f6f8]"
                    : "border-[var(--border)] hover:border-[var(--accent)]"
                }`}
                dangerouslySetInnerHTML={{
                  __html: iconSvgString(ic.id, {
                    width: 22,
                    color: "currentColor",
                    filled: true,
                  }),
                }}
              />
            ))}
            {matches.length === 0 && (
              <p className="col-span-6 py-2 text-center text-xs text-[var(--dim)]">
                Không có icon nào khớp “{q}”.
              </p>
            )}
          </div>
          <p className="mt-1.5 text-xs text-[var(--dim)]">
            {matches.length > shownIcons.length ? (
              <>
                Đang hiển {shownIcons.length} / {matches.length} icon — gõ
                thêm để lọc hẹp lại (thử cả tên kiểu Blocky: local_shipping,
                verified…).
              </>
            ) : (
              <>Đang hiển {matches.length} / {ICON_TOTAL} icon.</>
            )}
          </p>
          <p className="mt-1.5 text-[13px] text-[var(--dim)]">
            Đã chọn:{" "}
            <span className="font-semibold text-[var(--text)]">
              {slot.iconImage.trim()
                ? "Icon dạng ảnh"
                : resolved
                  ? `${resolved.name} (${resolved.id})`
                  : slot.icon
                    ? slot.icon
                    : "chưa chọn"}
            </span>
          </p>
          <div className="mt-2.5 flex items-center gap-2">
            <span className="text-[13px] text-[var(--dim)]">
              Cỡ icon (px)
            </span>
            <input
              type="number"
              aria-label="Cỡ icon theo px"
              min={12}
              max={96}
              value={slot.iconWidth}
              onChange={(e) =>
                onChange({ ...slot, iconWidth: Number(e.target.value) })
              }
              className={`${pRowInputCls} w-[72px] px-2 py-1 text-sm`}
            />
          </div>
          <div className="mt-2.5">
            <ImagePicker
              framePrefix="ICON"
              label="Icon dạng ảnh (dùng thay icon vẽ)"
              value={slot.iconImage}
              images={images}
              onChange={(v) => onChange({ ...slot, iconImage: v })}
            />
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// The editor itself.
// ---------------------------------------------------------------------

// The Product Details column's selectable blocks, in render order —
// used for the "Product Details · block n of total" panel context.
function detailsBlocksPresent(
  form: CloneForm,
): { id: string; label: string }[] {
  return detailsBlockOrder(form)
    .filter((k) => detailsBlockPresent(form, k))
    .map((k) => ({ id: k, label: DETAILS_BLOCK_LABEL_EN[k] ?? k }));
}

function moduleLabel(id: string): string {
  return MODULES.find((m) => m.id === id)?.label ?? id;
}

// Left-rail regions, Shopify-style: the tree is grouped into
// Header / Template / Footer bands. The marquee + promo banner
// live in the header band; the footer band holds the page footer
// and the sticky buy bar; everything else is the template.
const HEADER_REGION = new Set(["trust_marquee", "promo_banner"]);

// Starter content for a file the user creates on the code page.
const USER_FILE_STARTER =
  "{% comment %}\n  File mới — viết code Liquid của bạn tại đây.\n{% endcomment %}\n";

// --- code page helpers ------------------------------------------------
// The code-file mapping, problem counter and fallback highlighter
// live in ./code-editor (the Sửa code page component); re-exported
// here because the test suite imports them from this module.
export {
  CODE_FOLDERS,
  codeFileForNode,
  codeProblems,
  highlightLiquid,
} from "./code-editor";

const FOOTER_REGION = new Set(["footer", "sticky_bar"]);

// English section names for the editor's module rail + tree: the
// user wants THIS list in English, mirroring the source page's own
// section names, while the rest of the tool UI stays Vietnamese.
// The canonical map lives in clone-shared (moduleLabelEnTree) so
// the tree builder and the rail can never disagree.
function moduleLabelEn(id: string): string {
  return moduleLabelEnTree(id);
}

// Tree row icons (Shopify editor mould): the eye toggles visibility
// from the row's right edge, the trash deletes a block. Drawn in
// currentColor so the selected (white-on-blue) and hidden (grey)
// row states colour them automatically.
// A tree row's label text: the part after the " – " separator is
// the block's content preview — Shopify renders it italic grey
// (#6D7175) behind the block name, and a long label truncates with
// an ellipsis at the row's right edge (the row's button already
// truncates). On the selected pill the preview stays italic in
// soft white.
function railLabelText(label: string, selected: boolean): ReactNode {
  const at = label.indexOf(" – ");
  if (at < 0) return label;
  return (
    <>
      {label.slice(0, at)}
      <span
        className={
          selected ? "italic text-white/75" : "italic text-[var(--dim)]"
        }
      >
        {" – "}
        {label.slice(at + 3)}
      </span>
    </>
  );
}

function EyeIcon({ off }: { off?: boolean }) {  return (
    <svg
      viewBox="0 0 20 20"
      className="h-5 w-5"
      fill="currentColor"
      aria-hidden
    >
      <path d="M10 5.6c3.1 0 6 1.7 7.9 4.4-1.9 2.7-4.8 4.4-7.9 4.4S4.1 12.7 2.1 10C4.1 7.3 6.9 5.6 10 5.6Zm0 6.9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" />
      {off && (
        <path
          d="M3.2 3.4 16.8 17"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      className="h-5 w-5"
      fill="currentColor"
      aria-hidden
    >
      <path d="M8.2 2.6a.8.8 0 0 1 .8-.6h2a.8.8 0 0 1 .8.6l.2.7h3.4a.9.9 0 1 1 0 1.8H4.6a.9.9 0 1 1 0-1.8H8l.2-.7ZM5.9 6.4h8.2l-.7 9.4a2 2 0 0 1-2 1.9H8.6a2 2 0 0 1-2-1.9l-.7-9.4Zm2.3 2a.9.9 0 0 0-.9.9v4.9a.9.9 0 1 0 1.8 0V9.3a.9.9 0 0 0-.9-.9Zm3.6 0a.9.9 0 0 0-.9.9v4.9a.9.9 0 1 0 1.8 0V9.3a.9.9 0 0 0-.9-.9Z" />
    </svg>
  );
}

// Editor-shell icons (outer chrome round, 2026-11-27): one monochrome
// stroke set for the Top Bar / sidebar header / tree, replacing the
// emoji glyphs (🖥 📱 ⛶ 🕘) and coloured text buttons the old shell
// used. All inherit currentColor so hover/pressed states stay neutral
// Polaris greys; the only filled marks are the "…" dots.
function ShellSvg({
  children,
  className = "h-5 w-5",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 20 20"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

function SectionsIcon({ className }: { className?: string }) {
  return (
    <ShellSvg className={className}>
      <rect x="3" y="3" width="14" height="14" rx="2" />
      <path d="M7.5 3v14" />
      <path d="M10.5 7h3.5M10.5 10h3.5M10.5 13h3.5" />
    </ShellSvg>
  );
}

function GearIcon({ className }: { className?: string }) {
  return (
    <ShellSvg className={className}>
      <circle cx="10" cy="10" r="2.6" />
      <path d="M10 3v2.2M10 14.8V17M3 10h2.2M14.8 10H17M5 5l1.6 1.6M13.4 13.4 15 15M15 5l-1.6 1.6M6.6 13.4 5 15" />
    </ShellSvg>
  );
}

function AppsIcon({ className }: { className?: string }) {
  return (
    <ShellSvg className={className}>
      <rect x="3.5" y="3.5" width="5.5" height="5.5" rx="1.2" />
      <rect x="11" y="3.5" width="5.5" height="5.5" rx="1.2" />
      <rect x="3.5" y="11" width="5.5" height="5.5" rx="1.2" />
      <rect x="11" y="11" width="5.5" height="5.5" rx="1.2" />
    </ShellSvg>
  );
}

function BlockIcon({ className }: { className?: string }) {
  return (
    <ShellSvg className={className}>
      <rect x="3.5" y="3.5" width="13" height="13" rx="2" />
      <path d="M3.5 8h13" />
    </ShellSvg>
  );
}

function MonitorIcon() {
  return (
    <ShellSvg>
      <rect x="2.5" y="3.5" width="15" height="11" rx="1.5" />
      <path d="M8 17.5h4M10 14.5v3" />
    </ShellSvg>
  );
}

function PhoneIcon() {
  return (
    <ShellSvg>
      <rect x="6" y="2.5" width="8" height="15" rx="1.8" />
      <path d="M9 15.8h2" />
    </ShellSvg>
  );
}

function FullscreenIcon() {
  return (
    <ShellSvg>
      <path d="M8.5 3.5H5A1.5 1.5 0 0 0 3.5 5v3.5M11.5 3.5H15A1.5 1.5 0 0 1 16.5 5v3.5M8.5 16.5H5A1.5 1.5 0 0 1 3.5 15v-3.5M11.5 16.5H15a1.5 1.5 0 0 0 1.5-1.5v-3.5" />
    </ShellSvg>
  );
}

function UndoIcon() {
  return (
    <ShellSvg>
      <path d="M8.2 5 4.8 8.4 8.2 11.8" />
      <path d="M4.8 8.4H12a4.6 4.6 0 0 1 0 9.2H8" />
    </ShellSvg>
  );
}

function RedoIcon() {
  return (
    <ShellSvg>
      <path d="m11.8 5 3.4 3.4-3.4 3.4" />
      <path d="M15.2 8.4H8a4.6 4.6 0 0 0 0 9.2h4" />
    </ShellSvg>
  );
}

function DotsIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-5 w-5" fill="currentColor" aria-hidden>
      <circle cx="4.5" cy="10" r="1.7" />
      <circle cx="10" cy="10" r="1.7" />
      <circle cx="15.5" cy="10" r="1.7" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <ShellSvg className="h-[18px] w-[18px]">
      <path d="M13.9 3.9a2 2 0 0 1 2.8 0l.4.4a2 2 0 0 1 0 2.8l-8.3 8.3-3.9 1 1-3.9 8-8.6Z" />
      <path d="m12.5 5.3 2.3 2.3" />
    </ShellSvg>
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      className={`h-4 w-4 transition-transform ${open ? "rotate-90" : ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="m7.5 4.5 5.5 5.5-5.5 5.5" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <ShellSvg className="h-[18px] w-[18px]">
      <path d="M10 3v9M6.4 8.8 10 12.4l3.6-3.6M3.8 16.5h12.4" />
    </ShellSvg>
  );
}

function OpenInBrowserIcon() {
  return (
    <ShellSvg className="h-[18px] w-[18px]">
      <path d="M8.5 4.5H5.8A1.8 1.8 0 0 0 4 6.3v7.4a1.8 1.8 0 0 0 1.8 1.8h7.4a1.8 1.8 0 0 0 1.8-1.8v-2.7M10.5 4h5v5M15.2 4.3 9.5 10" />
    </ShellSvg>
  );
}

// Miniature visual preview for one "+ Add block" catalog entry —
// the popover's right pane (skill step 5) redraws this card as the
// user hovers the list, so each block type reads at a glance before
// it is inserted. Pure skeleton art (bars, swatches, tier rows)
// keyed by the entry's art id; no clone data is rendered here.
function BlockArt({ art }: { art: string }) {
  const bar = "rounded bg-[#e3e6ea]";
  switch (art) {
    case "rating":
      return (
        <div>
          <p className="text-[13px] leading-none text-[#f5a623]">★★★★★</p>
          <div className={`${bar} mt-2 h-2 w-2/3`} />
        </div>
      );
    case "title":
      return (
        <div>
          <div className="h-3 w-11/12 rounded bg-[#c9ced6]" />
          <div className="mt-1.5 h-3 w-2/3 rounded bg-[#c9ced6]" />
        </div>
      );
    case "price":
      return (
        <div className="flex items-baseline gap-2">
          <span className="text-lg font-bold text-[var(--text)]">$29.00</span>
          <span className="text-[13px] text-[var(--dim)] line-through">$58.00</span>
          <span className="rounded bg-[#fdeceb] px-1 text-[11px] font-bold text-[#b42318]">
            -50%
          </span>
        </div>
      );
    case "benefits":
      return (
        <div className="space-y-1.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="text-[12px] font-bold text-[#1d7a4f]">✓</span>
              <div className={`${bar} h-2`} style={{ width: `${82 - i * 14}%` }} />
            </div>
          ))}
        </div>
      );
    case "colors":
      return (
        <div className="flex gap-2">
          <span className="h-6 w-6 rounded-full bg-[#e4571d] ring-2 ring-[var(--accent-strong)] ring-offset-1" />
          <span className="h-6 w-6 rounded-full bg-[#1c1c1e]" />
          <span className="h-6 w-6 rounded-full bg-[#9aa7b4]" />
        </div>
      );
    case "sizes":
      return (
        <div className="flex flex-wrap gap-1.5">
          {["M 5", "M 6", "M 7", "M 8"].map((s) => (
            <span
              key={s}
              className="rounded-md border border-[var(--border)] px-2 py-1 text-[11px] font-medium text-[var(--text)]"
            >
              {s}
            </span>
          ))}
        </div>
      );
    case "sizechart":
      return (
        <div>
          <p className="text-[13px] font-extrabold text-[var(--text)] underline underline-offset-4">
            SIZE CHART
          </p>
          <div className="mt-2 space-y-1">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex gap-1">
                {[0, 1, 2, 3].map((j) => (
                  <div
                    key={j}
                    className={`${bar} h-2 flex-1 ${i === 0 ? "bg-[#c9ced6]" : ""}`}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      );
    case "bundle":
      return (
        <div className="space-y-1.5">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className={`flex items-center gap-2 rounded-md border px-2 py-1.5 ${i === 1 ? "border-[var(--accent-strong)] bg-[var(--surface-alt)]" : "border-[var(--border)]"}`}
            >
              <span
                className={`h-3 w-3 rounded-full border-2 ${i === 1 ? "border-[var(--accent-strong)] bg-[var(--accent)]" : "border-[var(--border)]"}`}
              />
              <div className={`${bar} h-2 flex-1`} />
              <span className="text-[11px] font-semibold text-[var(--text)]">
                ${29 * (i + 1)}.00
              </span>
            </div>
          ))}
        </div>
      );
    case "cta":
      return (
        <div className="space-y-1.5">
          <div className="flex h-8 items-center justify-center rounded-md bg-[#e4571d] text-[12px] font-bold text-white">
            ADD TO CART
          </div>
          <div className="flex h-8 items-center justify-center rounded-md bg-[var(--hover)] text-[12px] font-bold text-white">
            BUY IT NOW
          </div>
        </div>
      );
    case "trust":
      return (
        <div className="flex justify-between">
          {["🚚", "↩", "🛡"].map((g, i) => (
            <div key={i} className="flex flex-col items-center gap-1">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[14px]">
                {g}
              </span>
              <div className={`${bar} h-1.5 w-10`} />
            </div>
          ))}
        </div>
      );
    case "code":
      return (
        <div className="rounded-md bg-[var(--surface-alt)] p-2 font-mono text-[11px] leading-relaxed text-[var(--dim)]">
          {"<div class=\"custom\">"}
          <br />
          &nbsp;&nbsp;{"{{ product.title }}"}
          <br />
          {"</div>"}
        </div>
      );
    case "sale_banner":
      return (
        <div className="flex h-10 items-center justify-center rounded-md bg-[#e4571d] text-[12px] font-bold text-white">
          SALE — BUY 2 GET 1
        </div>
      );
    case "countdown":
      return (
        <div className="flex items-center gap-1.5">
          {["04", ":", "59", ":", "32"].map((t, i) =>
            t === ":" ? (
              <span key={i} className="font-bold text-[var(--text)]">:</span>
            ) : (
              <span
                key={i}
                className="rounded bg-[var(--hover)] px-1.5 py-1 font-mono text-[12px] font-bold text-white"
              >
                {t}
              </span>
            ),
          )}
          <div className={`${bar} ml-1 h-2 flex-1`} />
        </div>
      );
    case "sticky_bar":
      return (
        <div className="flex items-center gap-2 rounded-md border border-[var(--border)] px-2 py-1.5">
          <div className={`${bar} h-2 flex-1`} />
          <span className="text-[12px] font-bold text-[var(--text)]">$29.00</span>
          <span className="rounded-md bg-[#e4571d] px-2 py-1 text-[11px] font-bold text-white">
            BUY
          </span>
        </div>
      );
    default:
      return (
        <div className="space-y-1.5">
          <div className={`${bar} h-2 w-full`} />
          <div className={`${bar} h-2 w-2/3`} />
        </div>
      );
  }
}

// Auto-Verification panel helpers (2026-11-28): reason codes are
// stored machine-readable on the report; the panel speaks
// Vietnamese. A check is never hidden for being UNVERIFIED — the
// grey rows with their reasons ARE the honesty contract.
const UNVERIFIED_REASON_VI: Record<string, string> = {
  bridge_offline:
    "Không gọi được cầu nối từ app — hoặc cầu nối chưa chạy, hoặc trình duyệt đã chặn lời gọi từ trang web xuống máy bạn. Phân biệt: mở http://127.0.0.1:4173/health ở tab mới — hiện {\"ok\":true} nghĩa là cầu nối đang chạy (lỗi do trình duyệt chặn, báo lại cho Muse); không mở được thì bật Mo-Cau-Noi-Local-Preview.bat rồi chạy lại",
  csp_blocked_no_companion:
    "Trình duyệt chặn lời gọi trực tiếp xuống cầu nối (CSP của vỏ app) và không thấy Clone Studio Companion để đi đường vòng — vào chrome://extensions, nạp hoặc cập nhật tiện ích Clone Studio Companion từ file chrome-companion.zip mới nhất, rồi chạy lại",
  bridge_not_running:
    "Companion đã nối được nhưng cầu nối chưa chạy trên máy bạn — bật Mo-Cau-Noi-Local-Preview.bat (bản mới nhất trong file cau-noi-local-preview.zip) rồi chạy lại",
  bridge_upload_failed:
    "Cầu nối từ chối gói kiểm chứng khi nạp lên — bấm Chạy lại; nếu vẫn lỗi, báo lại cho Muse kèm dòng này",
  bridge_transport_interrupted:
    "Đường truyền qua Companion bị đứt giữa chừng khi đang nạp gói kiểm chứng — kiểm tra cầu nối còn đang chạy, rồi bấm Chạy lại",
  telemetry_timeout:
    "Cầu nối có chạy nhưng đầu dò không gửi kết quả về kịp (tab kiểm chứng có thể đã bị đóng)",
  no_source_runtime_snapshot:
    "Chưa có Source Behavior Manifest — mở trang nguồn trong Chrome, bấm Clone Studio Companion để ghi lại",
  js_hydration_required:
    "Mục này do JavaScript của app nguồn dựng nên — bản clone tĩnh không khẳng định được",
  probe_target_not_present: "Bản clone không có phần tử này để đo",
  probe_error:
    "Đầu dò gặp lỗi khi đo mục này nên chưa kết luận được — bấm Chạy lại; nếu vẫn lỗi, báo lại cho Muse kèm dòng lỗi trong bảng",
  currency_mismatch:
    "Manifest nguồn ghi ở tiền tệ khác với bản nháp — ghi lại manifest khi trang nguồn hiển thị đúng tiền tệ của bản nháp rồi chạy lại",
  source_sample_unreadable:
    "Bản ghi nguồn không đọc được nội dung mục này (mẫu rỗng) nên chưa đối chiếu được — ghi lại manifest nguồn rồi chạy lại",
  count_scope_mismatch:
    "Hai phía đếm khác phạm vi (nguồn đếm toàn trang, clone đếm trong các module đã clone) nên số lượng không đối chiếu trực tiếp được",
  missing_field:
    "Bản chụp thiếu trường dữ liệu mà mục này cần đọc (UNVERIFIED_MISSING_FIELD) — chỉ mục này chưa kết luận được, các mục khác không bị ảnh hưởng; chụp lại bằng Companion hiện tại để có trường đó",
  vacuous_both_absent:
    "Cả nguồn lẫn clone đều không có mục này — không có gì để đối chiếu, mục được bỏ qua chứ không tính là đạt (chống PASS oan khi cả hai phía cùng mù)",
};

function VerifyCheckRow({
  check,
}: {
  check: VerificationReport["checks"][number];
}) {
  const icon =
    check.state === "VERIFIED_PASS"
      ? "✓"
      : check.state === "VERIFIED_FAIL"
        ? "✗"
        : "?";
  const color =
    check.state === "VERIFIED_PASS"
      ? "text-[#1d7a4f]"
      : check.state === "VERIFIED_FAIL"
        ? "text-[#b42318]"
        : "text-[var(--dim)]";
  return (
    <li className="flex items-start gap-2 py-1">
      <span aria-hidden className={`w-4 shrink-0 font-bold ${color}`}>
        {icon}
      </span>
      <span className="min-w-0">
        <span className="font-medium">{check.label}</span>
        {check.needsCodeFix && (
          <span className="ml-1.5 rounded bg-[#fdf0f0] px-1.5 py-0.5 text-[11px] font-bold text-[#b42318]">
            cần sửa code
          </span>
        )}
        {check.state === "UNVERIFIED" && check.reason && (
          <span className="block text-[12px] text-[var(--dim)]">
            Chưa kiểm chứng được —{" "}
            {UNVERIFIED_REASON_VI[check.reason] ?? check.reason}
          </span>
        )}
        {check.evidence && (
          <span className="block text-[12px] text-[#5c5f62]">
            {check.evidence}
          </span>
        )}
        {check.selector && (
          <span className="block font-mono text-[11px] text-[var(--dim)]">
            {check.selector}
          </span>
        )}
      </span>
    </li>
  );
}

export function EditorView({
  form,
  modules,
  opts,
  onPatch,
  onModulesChange,
  onRestore,
  onClose,
  onOpenStoreSettings,
  analysisId,
  autoVerifyJob,
  onAutoJobStarted,
}: {
  form: CloneForm;
  modules: ModuleState[];
  opts: ExportOptions;
  onPatch: (p: Partial<CloneForm>) => void;
  onModulesChange: (m: ModuleState[]) => void;
  // The saved project (analyses row) this editor session belongs
  // to — Save snapshots and Version History attach to it. Null for
  // a form that never came from / was never saved as an analysis.
  analysisId?: number | null;
  // A server-queued auto-verification job claimed by this page
  // (2026-11-28): when it matches analysisId, the verification
  // panel runs the exact manual core fresh and settles the job
  // (complete with the stored report, or failed with the honest
  // reason). Null for ordinary editor opens.
  autoVerifyJob?: AutoVerificationJobRef | null;
  // Signals the App supervisor that this job's run actually
  // started (Mục 8): without it, a claimed job whose editor
  // never runs is indistinguishable from one mid-run, and the
  // supervisor could not fail it as editor_not_open.
  onAutoJobStarted?: (jobId: number) => void;
  // Full-state restore for Undo/Redo: replaces the whole form +
  // module list with a history snapshot (a merge patch could not
  // bring back cleared optional fields or a deleted module's exact
  // position). Optional: without it, undo falls back to patching.
  onRestore?: (form: CloneForm, modules: ModuleState[]) => void;
  onClose: () => void;
  // UI Round P5: opens the App-level Store Settings drawer
  // (section 01 form) without leaving the editor.
  onOpenStoreSettings?: () => void;
}) {
  // Selection id: a module id ("features"), a Heading sub-section
  // ("features:heading"), a details block ("details:sizes"), the
  // gallery's media block ("gallery:media") or one FAQ row
  // ("faq:row-2"). null = nothing.
  const [sel, setSel] = useState<string | null>(null);
  const selRef = useRef<string | null>(null);
  selRef.current = sel;
  // Tier 3 bundle recovery ("Paste Rendered HTML"): the paste
  // field's open state, its content, and the outcome note. The
  // re-analysis itself is the bundle module's pure local pass —
  // no fetch, no page JS (see tiersEditor's diagnostic block).
  const [bundlePasteOpen, setBundlePasteOpen] = useState(false);
  const [bundlePasteText, setBundlePasteText] = useState("");
  const [bundlePasteNote, setBundlePasteNote] = useState("");
  const [countdownPasteOpen, setCountdownPasteOpen] = useState(false);
  const [countdownPasteText, setCountdownPasteText] = useState("");
  const [countdownPasteNote, setCountdownPasteNote] = useState("");
  // Left-tree expansion (module id → its sub-sections are shown).
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(["gallery", "product_details"]),
  );
  // Sub-groups (Content sections, the Details group…) default to
  // OPEN once their module is expanded; this set holds the ones the
  // user collapsed.
  const [collapsedNodes, setCollapsedNodes] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const toggleCollapseNode = (id: string) =>
    setCollapsedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // Right-click context menu on a tree row (Shopify-style: Edit
  // code / Hide / Delete / Move).
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    nodeId: string;
    blockId?: string;
    moduleId: string;
    label: string;
  } | null>(null);
  // UI Round P1: telemetry (build stamp, job internals) renders
  // only in Dev Mode (?dev=1 or Ctrl+Shift+D).
  const devMode = useDevMode();
  // Internal clipboard for the tree's Copy/Paste (Shopify mould):
  // Copy remembers WHICH node was copied; Paste inserts that node's
  // content where the model allows it (a tier joins the bundle, a
  // FAQ row joins the accordion, a deleted block is restored).
  const [clipboard, setClipboard] = useState<{
    nodeId: string;
    label: string;
  } | null>(null);
  // "Thêm block phía trước/after" on a details block: the restore picker
  // opens with a target position in the details order.
  const [blockInsert, setBlockInsert] = useState<{
    targetKey: string;
    where: "before" | "after";
  } | null>(null);
  // Edit-code page state: which node, and the text being edited
  // (seeded from the node's override, else its generated code).
  // Unsaved per-file drafts survive switching files in the tree.
  const [codeEdit, setCodeEdit] = useState<{ nodeId: string; label: string } | null>(null);
  const [codeText, setCodeText] = useState("");
  const [codeDrafts, setCodeDrafts] = useState<Record<string, string>>({});
  // Caret position + scroll offsets for the code page's status bar
  // and its synchronised line-number gutter / highlight layer.
  const [codeCaret, setCodeCaret] = useState({ ln: 1, col: 1 });
  const [codeSaved, setCodeSaved] = useState(false);
  // Files the user creates on the code page (New File): session
  // registrations; once saved with content they also persist as
  // "file:<folder>/<name>" keys in form.codeOverrides and are
  // re-derived from there on the next load.
  const [userFiles, setUserFiles] = useState<
    { folder: string; name: string }[]
  >([]);
  // Settings-panel header "…" menu + inline rename state.
  const [panelMenu, setPanelMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState("");
  const [panelMsg, setPanelMsg] = useState("");
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  // Đợt 2 (2026-11-30): the canvas needs no measured-width
  // state (the đợt 1 measured width is gone) — layout mode comes from
  // the renderer's own @container csp-page rules answering to
  // the box the page is mounted in, on every surface
  // identically. The Desktop/Mobile toggle only resizes the
  // canvas container (Mobile = 375px), as before.
  // Top-bar frame state (shopify-theme-editor-ui skill, step 1):
  // which left-sidebar mode is active (Sections tree / Theme
  // settings / App embeds) and whether the canvas runs fullscreen
  // (both sidebars hidden).
  const [sidebarMode, setSidebarMode] = useState<
    "sections" | "theme" | "apps"
  >("sections");
  const [fullscreen, setFullscreen] = useState(false);
  const [exportMsg, setExportMsg] = useState("");
  const canvasRef = useRef<HTMLDivElement>(null);
  // The insert picker anchor (set from the tree's right-click
  // menu / Add section button — the canvas carries no "+"
  // insert chips anymore).
  const [insertAfter, setInsertAfter] = useState<{
    id: string;
    where: "before" | "after";
  } | null>(null);
  // Save-state chip (Blocky's Saving…/Saved cycle): edits land in the
  // in-app draft immediately; the chip cycles while edits stream in.
  const [saveState, setSaveState] = useState<"saving" | "saved">("saved");
  // --- Canvas: Lối A — the bridge page is the canvas -----------
  // (User decision 2026-11-30, AGENTS.md Canvas Rule 1 rewritten:
  // the in-shell canvas is retired — the production shell refuses
  // ./blobs <img> loads in the app document under BOTH hosts tried
  // (shadow 3/43, light DOM 3/43, build 17+18 Stage 3) while the
  // bridge-served page passes 43/43 in the same minutes. The
  // editor is now the control plane: it builds the ONE Local
  // Preview package, injects the selection overlay
  // (canvas-bridge.ts), pushes it to the bridge, publishes the
  // control state (version / device / selection) and consumes
  // the overlay's events (click → the same stamp string the old
  // in-shell delegation produced → setSel). No clone media is
  // rendered in this document anymore.
  const canvasId = useMemo(
    () => canvasIdForAnalysis(analysisId ?? null),
    [analysisId],
  );
  const [canvasPush, setCanvasPush] = useState<{
    status: "idle" | "pushing" | "ok" | "error";
    version: string | null;
    at: number | null;
    error?: string;
  }>({ status: "idle", version: null, at: null });
  const [canvasSeen, setCanvasSeen] = useState<{
    version: string;
    at: number;
  } | null>(null);
  // Build 51 (A5): a push that ASKED for a tab but no canvas
  // tab ever checked in must not fail silently — after a
  // grace period the panel names the block and offers the
  // canvas URL as a clickable/copyable address (production
  // 2026-12-04 09:47: push OK, no tab, panel only said
  // "Chưa thấy tab canvas").
  const [canvasOpenNotice, setCanvasOpenNotice] = useState<{
    url: string;
    at: number;
  } | null>(null);
  const canvasSeenRef = useRef(false);
  const canvasCounterRef = useRef(0);
  const canvasVersionRef = useRef<string | null>(null);
  const canvasSeqRef = useRef(0);
  const canvasInFlightRef = useRef(false);
  const canvasQueuedRef = useRef(false);
  const canvasSelFromRemoteRef = useRef<string | null>(null);
  const canvasFocusNonceRef = useRef(0);
  const deviceRef = useRef(device);
  useEffect(() => {
    deviceRef.current = device;
  }, [device]);

  const pushCanvas = useCallback(
    async (openTab: boolean): Promise<void> => {
      if (canvasInFlightRef.current) {
        canvasQueuedRef.current = true;
        return;
      }
      canvasInFlightRef.current = true;
      setCanvasPush((p) => ({ ...p, status: "pushing" }));
      try {
        const built = await buildLocalPreviewFiles(
          form,
          modules,
          opts,
          localPreviewMeta(),
        );
        if (!built.ok) {
          setCanvasPush({
            status: "error",
            version: canvasVersionRef.current,
            at: Date.now(),
            error: built.errors[0] ?? "Không đóng gói được bản clone.",
          });
          return;
        }
        canvasCounterRef.current += 1;
        const version = canvasPackageVersion(
          built.files,
          canvasCounterRef.current,
        );
        const files = buildCanvasFiles(built.files, { canvasId, version });
        const pushed = await pushCanvasPackage(files, { canvasId, openTab });
        if (!pushed.ok) {
          setCanvasPush({
            status: "error",
            version: canvasVersionRef.current,
            at: Date.now(),
            error: pushed.error,
          });
          return;
        }
        canvasVersionRef.current = version;
        setCanvasPush({ status: "ok", version, at: Date.now() });
        if (openTab) {
          const url = pushed.url;
          setTimeout(() => {
            if (!canvasSeenRef.current) {
              setCanvasOpenNotice({ url, at: Date.now() });
            }
          }, 6000);
        }
        await postCanvasState(canvasId, {
          version,
          device: deviceRef.current,
          selectedStamp: selRef.current,
          focusNonce: canvasFocusNonceRef.current,
        });
      } catch (err) {
        setCanvasPush({
          status: "error",
          version: canvasVersionRef.current,
          at: Date.now(),
          error: err instanceof Error ? err.message : "Lỗi đẩy canvas.",
        });
      } finally {
        canvasInFlightRef.current = false;
        if (canvasQueuedRef.current) {
          canvasQueuedRef.current = false;
          void pushCanvas(false);
        }
      }
    },
    [form, modules, opts, canvasId],
  );

  // Auto-push: once on open, then debounced after edits settle.
  // The in-flight guard + one trailing re-push keep a typing
  // burst from uploading half a dozen packages.
  useEffect(() => {
    const t = setTimeout(() => {
      void pushCanvas(false);
    }, 1200);
    return () => clearTimeout(t);
  }, [pushCanvas]);

  // Control state out: selection + device changes ride to the
  // overlay. A selection that came FROM the canvas does not bump
  // the focus nonce (the user is already looking at it); a local
  // selection (tree, inspector, keyboard) does, so the canvas
  // scrolls it into view.
  useEffect(() => {
    const version = canvasVersionRef.current;
    if (!version) return;
    const fromRemote =
      sel !== null && canvasSelFromRemoteRef.current === sel;
    if (!fromRemote) canvasFocusNonceRef.current += 1;
    canvasSelFromRemoteRef.current = null;
    void postCanvasState(canvasId, {
      version,
      device,
      selectedStamp: sel,
      focusNonce: canvasFocusNonceRef.current,
    });
  }, [sel, device, canvasId]);

  // Overlay events in: ready/heartbeat mark the canvas as
  // seen; select/focus drive the same selection state the old
  // in-shell delegation drove. ONE handler serves both
  // transports: the bridge poll (canvas tab) and — UI Round
  // P0 — the postMessage fast path from the embedded iframe.
  const handleCanvasEvent = useCallback(
    (ev: {
      type?: string;
      stamp?: string | null;
      version?: string;
    }) => {
      if (!ev) return;
      if (ev.type === "ready" || ev.type === "heartbeat") {
        if (typeof ev.version === "string") {
          canvasSeenRef.current = true;
          setCanvasOpenNotice(null);
          setCanvasSeen({ version: ev.version, at: Date.now() });
        }
      } else if (ev.type === "select") {
        const stamp = typeof ev.stamp === "string" ? ev.stamp : null;
        if (stamp !== selRef.current) {
          canvasSelFromRemoteRef.current = stamp;
          setSel(stamp);
        }
      } else if (ev.type === "focus") {
        const stamp = typeof ev.stamp === "string" ? ev.stamp : null;
        if (stamp) {
          canvasSelFromRemoteRef.current = stamp;
          setSel(stamp);
          setTimeout(() => {
            document
              .querySelector<HTMLElement>(
                ".csp-panel input, .csp-panel textarea",
              )
              ?.focus();
          }, 60);
        }
      }
    },
    [],
  );
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      const r = await pollCanvasEvents(canvasId, canvasSeqRef.current);
      if (stopped || !r) return;
      canvasSeqRef.current = r.lastSeq;
      for (const rec of r.events) {
        if (rec.event) handleCanvasEvent(rec.event);
      }
    };
    void tick();
    const t = setInterval(() => void tick(), 2000);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [canvasId, handleCanvasEvent]);

  // UI Round P0 (2B): selection events from the EMBEDDED
  // canvas iframe. Strict validation — the message must come
  // from the bridge origin AND from this editor's own iframe
  // element; anything else is ignored. The bridge poll above
  // remains the fallback transport.
  const canvasIframeRef = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== LOCAL_PREVIEW_BRIDGE_BASE) return;
      if (!canvasIframeRef.current) return;
      if (e.source !== canvasIframeRef.current.contentWindow) return;
      const d = e.data as {
        source?: string;
        canvasId?: string;
        event?: { type?: string; stamp?: string | null; version?: string };
      } | null;
      if (!d || d.source !== "csp-canvas-overlay") return;
      if (d.canvasId !== canvasId) return;
      if (d.event) handleCanvasEvent(d.event);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [canvasId, handleCanvasEvent]);
  const [showCanvasStatus, setShowCanvasStatus] = useState(false);
  const [showOverview, setShowOverview] = useState(false);
  // The embedded iframe only gets its src AFTER the first
  // successful push: before that the bridge may hold no canvas
  // package (fresh bridge) and a 404 frame has no overlay to
  // recover itself with. Explicit push actions bump the nonce
  // to remount the frame (the overlay restores scroll +
  // selection across reloads by design).
  const [canvasFrameNonce, setCanvasFrameNonce] = useState(0);
  const canvasFrameSrc =
    canvasPush.status === "ok" || canvasSeen
      ? `${LOCAL_PREVIEW_BRIDGE_BASE}/canvas/`
      : "";
  // --- Shopify .zip export ------------------------------------------
  const [zipBusy, setZipBusy] = useState(false);
  // Build 43 amendment (Carbon Q7): export-staleness prompt —
  // non-blocking by design (the exporter never hard-blocks).
  // hard=true when the snapshot is past its 14-day life: the
  // primary action flips to Sync, export stays as the
  // secondary "archived draft" link.
  const [zipStalePrompt, setZipStalePrompt] = useState<{
    ageDays: number;
    hard: boolean;
  } | null>(null);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [localBusy, setLocalBusy] = useState(false);
  const [singleBusy, setSingleBusy] = useState(false);
  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [zipReport, setZipReport] = useState<{
    ok: boolean;
    lines: string[];
  } | null>(null);
  // --- Auto-Verification qua cầu nối (2026-11-28) -------------------
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyReport, setVerifyReport] = useState<VerificationReport | null>(
    null,
  );
  const [showVerifyPanel, setShowVerifyPanel] = useState(false);
  // Pairing for server-queued auto-verification jobs (2026-11-28):
  // the user picks a code and types it here ONCE; the server
  // stores only its hash. The pairing is the arming switch for
  // the page's job claiming — it can be rotated (Ghép cặp lại)
  // or revoked (Huỷ ghép cặp) from this panel at any time.
  const [pairingDone, setPairingDone] = useState<boolean | null>(null);
  const [pairingEditing, setPairingEditing] = useState(false);
  const [pairingInput, setPairingInput] = useState("");
  const [pairingNote, setPairingNote] = useState("");
  useEffect(() => {
    api
      .getPairingStatus({})
      .then((r) => setPairingDone(r.paired))
      .catch(() => setPairingDone(null));
  }, []);
  // --- Version History (server snapshots per Save) -------------------
  const [snapshots, setSnapshots] = useState<
    { id: number; label: string; createdAt: string }[]
  >([]);
  const [showVersions, setShowVersions] = useState(false);
  // Outer-shell chrome state (2026-11-27): the Top Bar "…" menu
  // (exports / JSON / Version History live there now) and the
  // source-comparison modal that replaced the sidebar's debug box.
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showGate, setShowGate] = useState(false);
  const refreshSnapshots = useCallback(async () => {
    if (!analysisId) {
      setSnapshots([]);
      return;
    }
    try {
      const r = await api.listSnapshots({ analysisId });
      setSnapshots(r.snapshots);
    } catch {
      // Listing is best-effort; saving still works without it.
    }
  }, [analysisId]);
  useEffect(() => {
    void refreshSnapshots();
  }, [refreshSnapshots]);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    setSaveState("saving");
    const t = setTimeout(() => setSaveState("saved"), 700);
    return () => clearTimeout(t);
  }, [form, modules]);

  // --- Undo / Redo ---------------------------------------------------
  // History is snapshots of the central {form, modules} state ONLY —
  // plain JSON-shaped data (media stay URL strings inside it), never
  // DOM copies. The app's state updates are immutable, so a snapshot
  // is just the previous state object: O(1) to take, a few KB to
  // keep, capped at 50 steps. Rapid-fire changes coalesce into one
  // step: a burst of edits to the SAME single form field within
  // COALESCE_MS (typing, a slider drag) pushes only the state from
  // before the burst, and a rail drag's stream of module orders
  // coalesces via dragBurstRef. Discrete module operations (toolbar
  // move, eye toggle, delete, insert) always push their own step.
  type Snapshot = { form: CloneForm; modules: ModuleState[] };
  const HISTORY_CAP = 50;
  const COALESCE_MS = 1200;
  const pastRef = useRef<Snapshot[]>([]);
  const futureRef = useRef<Snapshot[]>([]);
  const prevSnapRef = useRef<Snapshot>({ form, modules });
  const lastPushRef = useRef<{ time: number; sig: string }>({
    time: 0,
    sig: "",
  });
  const applyingRef = useRef(false);
  // Set by the module rail while a drag is streaming module orders.
  const dragBurstRef = useRef(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const syncHist = useCallback(() => {
    setCanUndo(pastRef.current.length > 0);
    setCanRedo(futureRef.current.length > 0);
  }, []);

  useEffect(() => {
    const prev = prevSnapRef.current;
    if (applyingRef.current) {
      // This change IS an undo/redo restore — not a new edit. The flag
      // must be consumed HERE, before the identity check below:
      // restoreSnapshot already pointed prevSnapRef at the restored
      // snapshot, so the identity check would return first and leave
      // the flag stuck on, swallowing the next real edit.
      applyingRef.current = false;
      prevSnapRef.current = { form, modules };
      return;
    }
    if (prev.form === form && prev.modules === modules) return;
    // Signature of what changed: "modules", or the single top-level
    // form key that moved (typing and sliders touch exactly one).
    let sig: string;
    if (prev.form !== form && prev.modules === modules) {
      const pf = prev.form as unknown as Record<string, unknown>;
      const cf = form as unknown as Record<string, unknown>;
      const keys = new Set([...Object.keys(pf), ...Object.keys(cf)]);
      const changed: string[] = [];
      for (const k of keys) if (pf[k] !== cf[k]) changed.push(k);
      sig = changed.length === 1 ? `form:${changed[0]}` : "form:multi";
    } else if (prev.modules !== modules && prev.form === form) {
      sig = "modules";
    } else {
      sig = "both";
    }
    const now = Date.now();
    const last = lastPushRef.current;
    const coalesce =
      now - last.time < COALESCE_MS &&
      ((sig.startsWith("form:") && sig !== "form:multi" && last.sig === sig) ||
        (sig === "modules" && last.sig === "modules" && dragBurstRef.current));
    if (!coalesce) {
      pastRef.current.push(prev);
      if (pastRef.current.length > HISTORY_CAP)
        pastRef.current.splice(0, pastRef.current.length - HISTORY_CAP);
      futureRef.current = [];
    }
    lastPushRef.current = { time: now, sig };
    prevSnapRef.current = { form, modules };
    syncHist();
  }, [form, modules, syncHist]);

  function restoreSnapshot(s: Snapshot) {
    applyingRef.current = true;
    lastPushRef.current = { time: 0, sig: "" };
    prevSnapRef.current = s;
    if (onRestore) onRestore(s.form, s.modules);
    else {
      onPatch(s.form);
      onModulesChange(s.modules);
    }
    syncHist();
  }

  function undo() {
    const target = pastRef.current[pastRef.current.length - 1];
    if (!target) return;
    pastRef.current.pop();
    futureRef.current.push(prevSnapRef.current);
    restoreSnapshot(target);
  }

  function redo() {
    const target = futureRef.current[futureRef.current.length - 1];
    if (!target) return;
    futureRef.current.pop();
    pastRef.current.push(prevSnapRef.current);
    restoreSnapshot(target);
  }

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y — everywhere in the editor EXCEPT
  // inside text fields, where the field's own native undo keeps
  // working per keystroke (the editor-wide history still covers the
  // field's burst as one step once focus leaves it).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const k = e.key.toLowerCase();
      const isUndo = k === "z" && !e.shiftKey;
      const isRedo = (k === "z" && e.shiftKey) || k === "y";
      if (!isUndo && !isRedo) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable)
      )
        return;
      e.preventDefault();
      if (isUndo) undo();
      else redo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const selModule = sel ? (sel.split(":")[0] ?? "") : "";
  const selBlock = sel && sel.includes(":") ? sel.slice(sel.indexOf(":") + 1) : null;
  // Blocks bound to a FIXED form field (Content / Title / Text):
  // they are organisational rows, not list items — no Remove/Restore
  // block cluster and no float-delete. The buy box is excluded:
  // details:title / details:text (selModule "details") and the
  // product_details Content container are real blocks and keep
  // every existing behaviour.
  const isFixedFieldBlock =
    !!selBlock &&
    (selBlock === "content" || selBlock === "title" || selBlock === "text") &&
    selModule !== "details" &&
    selModule !== "product_details";
  // Title/Text rows of the split modules (TITLE_TEXT_MODULES):
  // preview/export do not key visibility on "<id>:title"/"<id>:text"
  // yet, so an eye toggle for them would be a dead control — hide
  // shortcuts and toolbar treat them like the Heading row instead.
  const isSplitTitleText =
    !!selBlock &&
    (selBlock === "title" || selBlock === "text") &&
    TITLE_TEXT_MODULES.includes(selModule);

  // (Lối A: the floating canvas toolbar + in-canvas scroll-into-
  // view retired with the in-shell canvas — the selection action
  // bar now renders statically above the canvas panel, and the
  // bridge-page overlay scrolls the selection into view there.)

  // Esc: unselects first, then leaves.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (sel) setSel(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sel, onClose]);

  // Shopify's tree shortcuts for the current selection:
  // Ctrl+Shift+H hides/shows the selected section or block;
  // Shift+Backspace removes the selected block. Both stay out of
  // the way while the user is typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!sel) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable='true']"))
        return;
      if (e.ctrlKey && e.shiftKey && (e.key === "H" || e.key === "h")) {
        e.preventDefault();
        if (isSplitTitleText) toggleModule(selModule);
        else if (sel.includes(":") && selBlock !== "heading")
          toggleBlockHidden(sel);
        else toggleModule(selModule);
      } else if (e.shiftKey && e.key === "Backspace" && sel.includes(":")) {
        e.preventDefault();
        floatDelete?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // --- module state operations -------------------------------------
  const modIdx = (id: string) => modules.findIndex((m) => m.id === id);
  function toggleModule(id: string) {
    const i = modIdx(id);
    if (i < 0) {
      onModulesChange([...modules, { id, enabled: true }]);
    } else {
      onModulesChange(
        modules.map((m) => (m.id === id ? { ...m, enabled: !m.enabled } : m)),
      );
    }
  }
  function moveModule(id: string, dir: -1 | 1) {
    const i = modIdx(id);
    if (i < 0) return;
    onModulesChange(moveItem(modules, i, dir));
  }
  function deleteModule(id: string) {
    onModulesChange(modules.filter((m) => m.id !== id));
    if (selModule === id) setSel(null);
  }

  // --- per-block visibility (eye / delete in the tree) -------------
  // Both lists live on the form, so every operation is one patch —
  // and Undo restores a deleted block exactly (the acceptance flow:
  // delete SIZE → gone from canvas + export → Undo brings it back).
  function toggleBlockHidden(blockId: string) {
    const cur = form.hiddenBlocks ?? [];
    onPatch({
      hiddenBlocks: cur.includes(blockId)
        ? cur.filter((x) => x !== blockId)
        : [...cur, blockId],
    });
  }
  function deleteBlock(blockId: string) {
    const cur = form.deletedBlocks ?? [];
    if (!cur.includes(blockId)) {
      onPatch({ deletedBlocks: [...cur, blockId] });
    }
  }
  function restoreBlock(blockId: string) {
    onPatch({
      deletedBlocks: (form.deletedBlocks ?? []).filter((x) => x !== blockId),
      hiddenBlocks: (form.hiddenBlocks ?? []).filter((x) => x !== blockId),
    });
  }
  // Delete whatever a tree row points at: a bundle tier and a FAQ
  // row are list items (removed from their arrays), every other
  // block goes through the deleted-blocks list. Undo restores all
  // three shapes.
  function deleteTreeNode(node: EditorTreeNode) {
    const bid = node.blockId;
    if (!bid) return;
    if (bid.startsWith("details:tier-")) {
      const orig = Number(bid.slice("details:tier-".length));
      onPatch({ bundleTiers: removeAt(form.bundleTiers, orig) });
      if (sel === bid) setSel("details:bundle");
    } else if (bid.startsWith("faq:row-")) {
      const orig = Number(bid.slice("faq:row-".length));
      onPatch({ faqs: removeAt(form.faqs, orig) });
      if (sel === bid) setSel("faq");
    } else {
      deleteBlock(bid);
      if (sel === bid) setSel(node.moduleId);
    }
  }
  // Reorder two details blocks (the tree's ↑/↓ on a block row).
  function moveDetailsBlock(key: string, dir: -1 | 1) {
    const order = detailsBlockOrder(form);
    const i = order.indexOf(key);
    if (i < 0) return;
    onPatch({ detailsOrder: moveItem(order, i, dir) });
  }
  // --- tree context-menu actions (Shopify mould) -------------------
  // SECTION menu: Paste · Rename · Hide · Thêm mục phía trước ·
  // Thêm mục phía sau · Sửa code (no Copy/Duplicate/Remove).
  // BLOCK menu: Copy · Paste · Duplicate · Rename · Hide ·
  // Thêm block phía trước · Thêm block phía sau · Sửa code · Remove.
  function copyTreeNode(nodeId: string, label: string) {
    setClipboard({ nodeId, label });
    try {
      void navigator.clipboard.writeText(
        generatedCodeForNode(form, opts, nodeId),
      );
    } catch {
      /* clipboard is best-effort; the internal copy still works */
    }
  }
  function pasteTreeNode() {
    if (!clipboard) return;
    const src = clipboard.nodeId;
    if (src.startsWith("details:tier-")) {
      const t = form.bundleTiers[Number(src.slice("details:tier-".length))];
      if (t) onPatch({ bundleTiers: [...form.bundleTiers, { ...t }] });
    } else if (src.startsWith("faq:row-")) {
      const f = form.faqs[Number(src.slice("faq:row-".length))];
      if (f) onPatch({ faqs: [...form.faqs, { ...f }] });
    } else if ((form.deletedBlocks ?? []).includes(src)) {
      restoreBlock(src);
    } else {
      const st = modules.find((m) => m.id === src);
      if (!st) onModulesChange([...modules, { id: src, enabled: true }]);
      else if (!st.enabled) toggleModule(src);
    }
  }
  function duplicateTreeNode(nodeId: string) {
    if (nodeId.startsWith("details:tier-")) {
      const i = Number(nodeId.slice("details:tier-".length));
      const t = form.bundleTiers[i];
      if (t) {
        const next = [...form.bundleTiers];
        next.splice(i + 1, 0, { ...t });
        onPatch({ bundleTiers: next });
      }
    } else if (nodeId.startsWith("faq:row-")) {
      const i = Number(nodeId.slice("faq:row-".length));
      const f = form.faqs[i];
      if (f) {
        const next = [...form.faqs];
        next.splice(i + 1, 0, { ...f });
        onPatch({ faqs: next });
      }
    }
  }
  function insertListCopyAt(
    nodeId: string,
    where: "before" | "after",
  ) {
    if (nodeId.startsWith("details:tier-")) {
      const i = Number(nodeId.slice("details:tier-".length));
      const t = form.bundleTiers[i];
      if (t) {
        const next = [...form.bundleTiers];
        next.splice(where === "before" ? i : i + 1, 0, { ...t });
        onPatch({ bundleTiers: next });
      }
    } else if (nodeId.startsWith("faq:row-")) {
      const i = Number(nodeId.slice("faq:row-".length));
      const f = form.faqs[i];
      if (f) {
        const next = [...form.faqs];
        next.splice(where === "before" ? i : i + 1, 0, { ...f });
        onPatch({ faqs: next });
      }
    }
  }
  function pickBlockInsert(key: string) {
    if (!blockInsert) return;
    const order = detailsBlockOrder(form).filter((k) => k !== key);
    const t = order.indexOf(blockInsert.targetKey);
    order.splice(blockInsert.where === "before" ? t : t + 1, 0, key);
    onPatch({
      detailsOrder: order,
      deletedBlocks: (form.deletedBlocks ?? []).filter(
        (x) => x !== `details:${key}`,
      ),
    });
    setBlockInsert(null);
    setSel(`details:${key}`);
  }
  // --- edit code (dedicated code page) -------------------------------
  // The code page always shows FORMATTED code (Shopify mould), even
  // though the generated code is stored compact: drafts, saved
  // overrides and generated code all pass through formatLiquidCode
  // on the way in, and Save treats "equal to the formatted
  // generated code" as "no override".
  // The GENERATED text of a code file (no override applied): the
  // seed the code page compares against, shows in Split view and
  // restores on Reset. User-created files generate a starter
  // comment; the two "__" system files generate their JSON.
  // A tree node that is a whole SECTION (a module id, not a block /
  // heading / system / user file): its code file is the OS 2.0
  // section file — body + a {% schema %} block whose settings
  // (heading, background) Save writes back into the form.
  function isModuleNode(nodeId: string): boolean {
    return (
      !nodeId.includes(":") &&
      !nodeId.startsWith("__") &&
      !nodeId.startsWith("file:") &&
      MODULES.some((m) => m.id === nodeId)
    );
  }
  function schemaBlockForModule(nodeId: string): string {
    const name = moduleLabelEnTree(nodeId);
    const settings: Record<string, unknown>[] = [];
    const heading = headingTextFor(form, nodeId);
    if (heading.trim()) {
      settings.push({
        type: "text",
        id: "heading",
        label: "Heading",
        default: heading,
      });
    }
    const bg = moduleStyleFor(form, nodeId).bg;
    settings.push({
      type: "color",
      id: "background_color",
      label: "Background",
      ...(bg ? { default: bg } : {}),
    });
    return `{% schema %}\n${JSON.stringify({ name, settings, presets: [{ name }] }, null, 2)}\n{% endschema %}`;
  }
  function generatedTextFor(nodeId: string): string {
    if (nodeId === "__template__") {
      // The template file IS the OS 2.0 project template (the same
      // content the .zip export ships): editing its order / blocks
      // and pressing Save applies them back to the visual editor.
      return (
        buildShopifyProject(form, modules, opts).files[0]?.content ?? "{}"
      );
    }
    if (nodeId === "__settings__") {
      return JSON.stringify(
        {
          current: {
            brand: form.brand,
            product_name: form.productName,
            accent_color: form.accentHex,
            logo: form.logoUrl ?? "",
          },
          presets: [],
        },
        null,
        2,
      );
    }
    if (nodeId.startsWith("file:")) {
      return USER_FILE_STARTER;
    }
    const body = formatLiquidCode(generatedCodeForNode(form, opts, nodeId));
    return isModuleNode(nodeId)
      ? `${body}\n${schemaBlockForModule(nodeId)}`
      : body;
  }
  function codeSeedFor(nodeId: string): string {
    if (nodeId.startsWith("__")) return generatedTextFor(nodeId);
    const override = form.codeOverrides?.[nodeId];
    if (override !== undefined) {
      const body = formatLiquidCode(override);
      return isModuleNode(nodeId)
        ? `${body}\n${schemaBlockForModule(nodeId)}`
        : body;
    }
    return generatedTextFor(nodeId);
  }
  function openCodeEditor(nodeId: string, label: string) {
    setCodeText(codeDrafts[nodeId] ?? codeSeedFor(nodeId));
    setCodeSaved(false);
    setCodeEdit({ nodeId, label });
  }
  // Switching files inside the code page keeps the current file's
  // unsaved text as a draft, so nothing typed is lost.
  function switchCodeFile(nodeId: string, label: string) {
    if (codeEdit && codeEdit.nodeId !== nodeId) {
      setCodeDrafts((d) => ({ ...d, [codeEdit.nodeId]: codeText }));
    }
    setCodeText(codeDrafts[nodeId] ?? codeSeedFor(nodeId));
    setCodeSaved(false);
    setCodeEdit({ nodeId, label });
  }
  function saveCodeEdit() {
    if (!codeEdit || codeEdit.nodeId === "__settings__") return;
    const nodeId = codeEdit.nodeId;
    const clearDraft = () =>
      setCodeDrafts((d) => {
        const n = { ...d };
        delete n[nodeId];
        return n;
      });
    // Template JSON (Code -> Visual): the section order, the
    // enabled set and the FAQ / Features blocks in the edited file
    // are applied back onto the editor state; the canvas re-renders
    // from them immediately.
    if (nodeId === "__template__") {
      const res = applyShopifyTemplateToState(form, modules, codeText);
      if (!res.ok) {
        setCodeSaved(false);
        setExportMsg(`⚠ ${res.error}`);
        return;
      }
      if (onRestore) onRestore(res.form, res.modules);
      else {
        onPatch(res.form);
        onModulesChange(res.modules);
      }
      clearDraft();
      setCodeSaved(true);
      setExportMsg(
        res.applied.length > 0
          ? `Đã áp dụng template vào trình sửa trực quan: ${res.applied.join(", ")}.`
          : "Template không có thay đổi nào để áp dụng.",
      );
      return;
    }
    // Section files: a {% schema %} block's settings write back
    // into the form (heading -> module heading, background_color ->
    // section background); the remaining body is stored as the
    // code override, exactly as before.
    let bodyText = codeText;
    if (isModuleNode(nodeId)) {
      const m = codeText.match(
        /\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/,
      );
      if (m) {
        bodyText = codeText.replace(m[0], "").trim();
        try {
          const schema = JSON.parse(m[1] ?? "{}") as {
            settings?: { id?: string; default?: unknown }[];
          };
          const patch: Partial<CloneForm> = {};
          for (const s of schema.settings ?? []) {
            if (s.id === "heading" && typeof s.default === "string") {
              patch.moduleHeadings = {
                ...(form.moduleHeadings ?? {}),
                [nodeId]: s.default,
              };
            }
            if (
              s.id === "background_color" &&
              typeof s.default === "string"
            ) {
              patch.moduleStyles = {
                ...(form.moduleStyles ?? {}),
                [nodeId]: {
                  ...moduleStyleFor(form, nodeId),
                  bg: s.default,
                },
              };
            }
          }
          if (Object.keys(patch).length > 0) onPatch(patch);
        } catch {
          setExportMsg(
            "⚠ Khối {% schema %} không phải JSON hợp lệ — phần code vẫn được lưu, settings chưa áp dụng vào bản xem trước.",
          );
        }
      }
    }
    const generated = generatedTextFor(nodeId);
    const generatedBody = isModuleNode(nodeId)
      ? generated
          .replace(
            /\{%-?\s*schema\s*-?%\}[\s\S]*?\{%-?\s*endschema\s*-?%\}/,
            "",
          )
          .trim()
      : generated;
    const next = { ...(form.codeOverrides ?? {}) };
    if (bodyText.trim() === generatedBody.trim()) {
      delete next[nodeId];
    } else {
      next[nodeId] = bodyText;
    }
    onPatch({ codeOverrides: next });
    clearDraft();
    setCodeSaved(true);
  }
  function resetCodeEdit() {
    if (!codeEdit || codeEdit.nodeId === "__settings__") return;
    if (codeEdit.nodeId !== "__template__") {
      const next = { ...(form.codeOverrides ?? {}) };
      delete next[codeEdit.nodeId];
      onPatch({ codeOverrides: next });
    }
    setCodeDrafts((d) => {
      const n = { ...d };
      delete n[codeEdit.nodeId];
      return n;
    });
    setCodeSaved(false);
    setCodeText(generatedTextFor(codeEdit.nodeId));
  }
  // New File on the code page: register the file and open it. Its
  // content persists through codeOverrides once saved (the seed is
  // the starter comment until then).
  function createUserFile(folder: string, name: string) {
    setUserFiles((list) =>
      list.some((f) => f.folder === folder && f.name === name)
        ? list
        : [...list, { folder, name }],
    );
    switchCodeFile(`file:${folder}/${name}`, name);
  }

  // --- export (the existing exporter, one toolbar button) ----------
  function exportDownload() {
    const t = buildTemplate(form, modules, opts);
    downloadFile(t.fileName, t.json, "application/json");
    setExportMsg(
      `Đã tải ${t.fileName} — ${t.sectionIds.length} section, đúng nội dung vừa sửa trên trang.`,
    );
  }
  async function exportCopy() {
    const t = buildTemplate(form, modules, opts);
    try {
      await navigator.clipboard.writeText(t.json);
      setExportMsg(
        "Đã sao chép JSON template — dán vào file template sản phẩm trong Shopify.",
      );
    } catch {
      setExportMsg(
        "Trình duyệt chặn sao chép tự động — hãy dùng nút “Xuất template” để tải file JSON.",
      );
    }
  }
  // Shopify OS 2.0 .zip export: build the project, run the
  // validator, fetch every asset's bytes, and only then download.
  // Any failure lists the exact problems and downloads nothing.
  async function exportZip() {
    if (zipBusy) return;
    // Q7 staleness gate: a vault-built draft older than 24h
    // whose source copy/prices are unedited (Replace All not
    // run this session) gets the warning prompt first. Age
    // past the 14-day vault life flips the prompt's primary
    // action to Sync. No vault provenance → no gate at all.
    const capturedAt = form.vaultCapturedAt
      ? Date.parse(form.vaultCapturedAt)
      : NaN;
    if (!Number.isNaN(capturedAt) && (form.vaultCaptureId ?? 0) > 0) {
      const ageMs = Date.now() - capturedAt;
      const DAY = 24 * 3600 * 1000;
      let replacerRun = false;
      try {
        replacerRun =
          window.sessionStorage.getItem("csp-replacer-run") === "1";
      } catch {
        replacerRun = false;
      }
      if (ageMs > DAY && !replacerRun) {
        setZipStalePrompt({
          ageDays: Math.floor(ageMs / DAY),
          hard: ageMs > 14 * DAY,
        });
        return;
      }
    }
    await doExportZip();
  }
  async function doExportZip() {
    if (zipBusy) return;
    setZipBusy(true);
    setZipReport(null);
    try {
      const res = await exportShopifyZip(form, modules, opts);
      if (res.ok) {
        setZipReport({
          ok: true,
          lines: [
            `Đã tải ${res.fileName} — gói theme OS 2.0 gồm template + sections + ${res.assetCount} asset. Tải lên Shopify: Online Store → Themes → Add theme → Upload zip file.`,
            ...res.warnings,
          ],
        });
      } else {
        setZipReport({ ok: false, lines: res.errors });
      }
    } catch (err) {
      setZipReport({
        ok: false,
        lines: [
          `Xuất .zip thất bại: ${err instanceof Error ? err.message : String(err)}`,
        ],
      });
    } finally {
      setZipBusy(false);
    }
  }
  // Download Media (.zip): the clone's mirrored media only,
  // organised gallery/ + sections/ (subfolders live ONLY in this
  // package — the Shopify theme zip keeps assets/ flat).
  async function exportMediaZip() {
    if (mediaBusy) return;
    setMediaBusy(true);
    setZipReport(null);
    try {
      const res = await downloadMediaZip(form);
      if (res.ok) {
        setZipReport({
          ok: true,
          lines: [
            `Đã tải ${res.fileName} — ${res.count} file media trong gallery/ + sections/.`,
          ],
        });
      } else {
        setZipReport({ ok: false, lines: res.errors });
      }
    } catch (err) {
      setZipReport({
        ok: false,
        lines: [
          `Tải media thất bại: ${err instanceof Error ? err.message : String(err)}`,
        ],
      });
    } finally {
      setMediaBusy(false);
    }
  }
  // Local Preview (.zip): the CURRENT editor state (unsaved edits
  // included — the same live form/modules this canvas renders)
  // bundled as index.html + blobs/ so the user can unzip it and
  // open it in Chrome outside the app. The gate report snapshot
  // is assembled from the live form's own verdict fields, exactly
  // what the sidebar badge/modal show.
  // Snapshot meta shared by both Local Preview surfaces (.zip and
  // the 1-click bridge): the gate report is assembled from the live
  // form's own verdict fields, exactly what the sidebar badge/modal
  // show.
  function localPreviewMeta(): LocalPreviewMeta {
    const coverageNow = coverageFromForm(form);
    return {
      sourceUrl: form.sourceUrl ?? "",
      slug: analysisId ? String(analysisId) : undefined,
      gateReport: {
        issueCount:
          (form.analysisDiff?.items.length ?? 0) +
          (form.sourceFlags?.length ?? 0) +
          (form.unmappedNotes?.length ?? 0) +
          (form.stepStatuses ?? []).filter((s) => !s.ok).length,
        diff: form.analysisDiff ?? null,
        sourceFlags: form.sourceFlags ?? [],
        unmappedNotes: form.unmappedNotes ?? [],
        stepStatuses: form.stepStatuses ?? [],
        coverage: coverageNow
          ? {
              score: coverageNow.score,
              unknownCandidates: coverageNow.unknownCandidates.length,
            }
          : null,
        hydrationRequired: form.hydrationRequired === true,
      },
    };
  }
  function localPreviewOmittedLine(omitted: LocalPreviewOmitted[]): string {
    return `⚠ Đã bỏ ${omitted.length} file media lớn nhất vì tổng media vượt 150MB: ${omitted
      .map((o) => o.path)
      .join(", ")}. Các file này vẫn được ghi trong mediaManifest ở index.html.`;
  }
  function localPreviewSkippedLine(skipped: LocalPreviewSkipped[]): string {
    return `⚠ ${skipped.length} file media tải hỏng nên đã bỏ qua (gói vẫn xuất bình thường, link gốc được giữ nguyên trong bản xem): ${skipped
      .map((s) => s.path)
      .join(", ")}. Chi tiết từng file nằm ở mục skipped trong mediaManifest ở index.html.`;
  }
  function localPreviewUnaccountedLine(unaccounted: string[]): string {
    return `⚠ Rescan sau khi dựng phát hiện ${unaccounted.length} URL media ngoài chưa từng nằm trong kế hoạch mirror (vẫn trỏ về nguồn trong bản xem): ${unaccounted.join(", ")}. Chi tiết nằm ở mục unaccounted trong mediaManifest ở index.html.`;
  }
  async function exportLocalPreview(notice?: string) {
    if (localBusy) return;
    setLocalBusy(true);
    setZipReport(null);
    try {
      const res = await downloadLocalPreviewZip(
        form,
        modules,
        opts,
        localPreviewMeta(),
      );
      if (res.ok) {
        const lines = [
          ...(notice ? [notice] : []),
          `Đã tải ${res.fileName} — gói xem local gồm index.html + ${res.fileCount} file media trong thư mục blobs/. Giải nén cả thư mục rồi mở index.html bằng Chrome.`,
        ];
        if (res.omitted.length > 0) {
          lines.push(localPreviewOmittedLine(res.omitted));
        }
        if (res.skipped.length > 0) {
          lines.push(localPreviewSkippedLine(res.skipped));
        }
        if (res.unaccounted.length > 0) {
          lines.push(localPreviewUnaccountedLine(res.unaccounted));
        }
        setZipReport({ ok: true, lines });
      } else {
        setZipReport({
          ok: false,
          lines: [...(notice ? [notice] : []), ...res.errors],
        });
      }
    } catch (err) {
      setZipReport({
        ok: false,
        lines: [
          ...(notice ? [notice] : []),
          `Tải bản xem local thất bại: ${err instanceof Error ? err.message : String(err)}`,
        ],
      });
    } finally {
      setLocalBusy(false);
    }
  }
  // Single-file preview (.html) — user order 2026-11-28: ONE
  // self-contained file of the current editor state for the user's
  // own quick check (images inlined, videos stay on their original
  // link). Skipped images are named in the report, never silent.
  async function exportSingleFile() {
    if (singleBusy || localBusy) return;
    setSingleBusy(true);
    setZipReport(null);
    try {
      const res = await downloadSingleFilePreviewHtml(
        form,
        modules,
        opts,
        localPreviewMeta(),
      );
      if (res.ok) {
        const lines = [
          `Đã tải ${res.fileName} — bản xem 1 file (${res.inlinedCount} ảnh nhúng sẵn, ${(res.totalBytes / (1024 * 1024)).toFixed(1)}MB). Mở thẳng bằng Chrome, không cần giải nén. Video phát qua link gốc nên cần mạng; muốn xem video offline hãy dùng Local Preview (.zip).`,
        ];
        if (res.skipped.length > 0) {
          lines.push(localPreviewSkippedLine(res.skipped));
        }
        setZipReport({ ok: true, lines });
      } else {
        setZipReport({ ok: false, lines: res.errors });
      }
    } catch (err) {
      setZipReport({
        ok: false,
        lines: [
          `Tải bản xem 1 file thất bại: ${err instanceof Error ? err.message : String(err)}`,
        ],
      });
    } finally {
      setSingleBusy(false);
    }
  }
  // Local Preview 1 click (user order 2026-11-27 20:29): push the
  // SAME bundle file list to the bridge on the user's PC
  // (tools/local-preview-bridge) — it serves the files at
  // http://127.0.0.1:4173/ and opens the tab itself. Bridge down
  // or push failed → fall back to the .zip download and say so.
  async function openLocalPreviewBridge() {
    if (bridgeBusy || localBusy) return;
    setBridgeBusy(true);
    setZipReport(null);
    try {
      const healthy = await checkLocalPreviewBridge();
      if (!healthy) {
        await exportLocalPreview(
          "⚠ Không gọi được Cầu nối Local Preview từ app (cầu nối chưa chạy, hoặc trình duyệt chặn lời gọi xuống http://127.0.0.1:4173) — đã tải bản .zip thay thế. Muốn mở 1 click: chạy file Mo-Cau-Noi-Local-Preview.bat trong thư mục tools/local-preview-bridge của app, rồi bấm lại nút này.",
        );
        return;
      }
      const built = await buildLocalPreviewFiles(
        form,
        modules,
        opts,
        localPreviewMeta(),
      );
      if (!built.ok) {
        setZipReport({ ok: false, lines: built.errors });
        return;
      }
      const pushed = await pushLocalPreviewToBridge(built.files);
      if (pushed.ok) {
        const lines = [
          `Đã mở tab Local Preview trong Chrome — cầu nối đã nhận ${built.files.length} file (index.html + ${built.fileCount} media) và đang phục vụ tại ${pushed.url}.`,
        ];
        if (built.omitted.length > 0) {
          lines.push(localPreviewOmittedLine(built.omitted));
        }
        if (built.skipped.length > 0) {
          lines.push(localPreviewSkippedLine(built.skipped));
        }
        if (built.unaccounted.length > 0) {
          lines.push(localPreviewUnaccountedLine(built.unaccounted));
        }
        setZipReport({ ok: true, lines });
      } else {
        await exportLocalPreview(
          `⚠ Cầu nối Local Preview có chạy nhưng gửi bản xem thất bại (${pushed.error}) — đã tải bản .zip thay thế.`,
        );
      }
    } catch (err) {
      setZipReport({
        ok: false,
        lines: [
          `Mở Local Preview 1 click thất bại: ${err instanceof Error ? err.message : String(err)}`,
        ],
      });
    } finally {
      setBridgeBusy(false);
    }
  }
  // Auto-Verification qua cầu nối (user-approved plan, 2026-11-28):
  // build the verification package from the SAME Local Preview
  // builder, inject the probe, push it to the bridge on the user's
  // PC; Chrome there opens it, the probe measures the rendered
  // clone and posts telemetry back; the app polls the bridge,
  // computes the per-check states and stores the report with the
  // draft. Bridge offline → every check is UNVERIFIED
  // (bridge_offline), never guessed. Auto-patch: ONE round,
  // allowlist only, each patch guard-checked against shrinking
  // accounted regions / media. Code faults are labelled
  // needs_code_fix in the report and never retried here.
  async function loadSourceManifest(
    url: string,
  ): Promise<SourceBehaviorManifest | null> {
    const fromBridge = await fetchBridgeManifest(url).catch(() => null);
    if (fromBridge) {
      // Build 43 (WS3): the presence heartbeat reports the
      // last Companion version this tab has actually seen.
      try {
        if (fromBridge.companionVersion) {
          window.sessionStorage.setItem(
            "csp-companion-version",
            fromBridge.companionVersion,
          );
        }
      } catch {
        // Session storage unavailable — the heartbeat reports
        // "" and the preflight names companion_outdated.
      }
      // Persist the relayed manifest server-side so later analyses
      // of this URL attach it even when the bridge is offline.
      // AWAITED (audit N4): the old fire-and-forget call swallowed
      // every failure in .catch(() => {}) — when the 1.14.0
      // payload manifests outgrew the save action's size cap, the
      // upsert failed silently on every run and source_manifests
      // stayed frozen at 1.13.0. A failed persist is now awaited
      // and logged, never silent.
      try {
        const savedManifest = await api.saveSourceBehaviorManifest({
          url,
          manifestJson: JSON.stringify(fromBridge),
        });
        if (!savedManifest.ok) {
          console.warn(
            `loadSourceManifest: the server refused to persist the relayed manifest for ${url} (${savedManifest.error?.message ?? "unknown"}) — parity will use the in-memory copy for this run only.`,
          );
        }
      } catch (err) {
        console.warn(
          `loadSourceManifest: could not persist the relayed manifest for ${url} — parity will use the in-memory copy for this run only.`,
          err,
        );
      }
      return fromBridge;
    }
    try {
      const r = await api.getSourceBehaviorManifest({ url });
      if (r.manifest) {
        return JSON.parse(
          r.manifest.manifestJson,
        ) as SourceBehaviorManifest;
      }
    } catch {
      // No stored manifest — parity stays UNVERIFIED.
    }
    return null;
  }
  // Build 50 (A2): the report outbox. The finished report is
  // stashed in localStorage BEFORE the first save attempt and
  // cleared only when the server returns a saved id; the save
  // retries on the shared ladder. A refused save leaves the
  // entry for the recovery sweep (mount effect below), so a
  // completed run's report is never lost with the panel.
  const outboxKey = (aid: number) => `csp-report-outbox:${aid}`;
  const stashPendingReport = (aid: number, runId: string, reportJson: string) => {
    try {
      window.localStorage.setItem(
        outboxKey(aid),
        JSON.stringify({ runId, reportJson, stashedAt: Date.now() }),
      );
    } catch {
      // Storage full/blocked — the in-memory retry still runs.
    }
  };
  const clearPendingReport = (aid: number, runId: string) => {
    try {
      const raw = window.localStorage.getItem(outboxKey(aid));
      if (raw && (JSON.parse(raw) as { runId?: string }).runId === runId) {
        window.localStorage.removeItem(outboxKey(aid));
      }
    } catch {
      // Best effort.
    }
  };
  const saveReportDurable = async (
    aid: number,
    runId: string,
    reportJson: string,
  ): Promise<number | null> => {
    stashPendingReport(aid, runId, reportJson);
    for (const delay of REPORT_SAVE_RETRY_DELAYS_MS) {
      if (delay > 0) await new Promise((r) => setTimeout(r, delay));
      try {
        const saved = await api.saveVerificationReport({
          analysisId: aid,
          runId,
          reportJson,
        });
        clearPendingReport(aid, runId);
        return saved.id;
      } catch {
        // Next rung of the ladder; the outbox entry stays.
      }
    }
    return null;
  };
  async function finishVerificationReport(
    report: VerificationReport,
  ): Promise<number | null> {
    setVerifyReport(report);
    if (!analysisId) return null;
    // Awaited (Stage-3 fix, 2026-11-29): the auto-job settle
    // used to race this fire-and-forget save — job 5 read the
    // report back before the save landed and settled
    // "failed report_missing" although report 95 was stored
    // 237ms before the settle write. The saved id now travels
    // to the settle directly. Build 50 (A2): the save itself is
    // durable now (outbox + retry ladder above).
    return saveReportDurable(
      analysisId,
      report.runId,
      JSON.stringify(report),
    );
  }
  // Build 50 (A2): recovery sweep — a report whose save never
  // landed is re-saved when the editor next opens its draft,
  // and its job (claimed, or expired while the report was
  // unsaved) is completed with the recovered id.
  useEffect(() => {
    if (!analysisId) return;
    let cancelled = false;
    void (async () => {
      let entry: { runId?: string; reportJson?: string } | null = null;
      try {
        const raw = window.localStorage.getItem(outboxKey(analysisId));
        entry = raw ? (JSON.parse(raw) as { runId?: string; reportJson?: string }) : null;
      } catch {
        entry = null;
      }
      if (!entry?.runId || !entry.reportJson || cancelled) return;
      const savedId = await saveReportDurable(analysisId, entry.runId, entry.reportJson);
      if (cancelled) return;
      if (savedId == null) {
        setAutoJobNote(
          `report_unsaved_local_only: báo cáo lượt ${entry.runId} vẫn chưa lưu được về server — bản sao còn giữ ở máy này (outbox), mở lại bản nháp này để thử lưu lại.`,
        );
        return;
      }
      try {
        const l = await api.listVerificationJobs({ limit: 10 });
        const job = l.jobs.find(
          (j) =>
            j.analysisId === analysisId &&
            j.reportId == null &&
            (j.state === "claimed" || j.state === "expired"),
        );
        if (job) {
          await api.completeVerificationJob({ jobId: job.id, reportId: savedId });
        }
      } catch {
        // The report is saved; job linking is best-effort here.
      }
      setAutoJobNote(
        `Đã khôi phục báo cáo lượt ${entry.runId} từ outbox ở máy này và lưu về server (report #${savedId}).`,
      );
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysisId]);
  async function runVerification(
    auto = false,
    onSettled?: (outcome: {
      measured: boolean;
      reason?: string;
      reportId?: number | null;
    }) => void,
  ) {
    if (verifyBusy) return;
    setVerifyBusy(true);
    if (!auto) setShowVerifyPanel(true);
    const runId = `verify-${Date.now().toString(36)}-${Math.floor(
      Math.random() * 1e6,
    ).toString(36)}`;
    const sourceUrl = form.sourceUrl ?? "";
    const expected: VerificationExpectation = {
      currency: form.currency ?? "USD",
      priceFormat: form.priceFormat ?? null,
      // Build 65 (WS1): the Phase-0 rest-state gate reads
      // the draft's recorded t0 indices from here.
      restState: form.restState ?? null,
      hasCountdown:
        (form.countdownUnits?.length ?? 0) > 0 ||
        (form.countdownRenderTier ?? 0) >= 1,
      countdownSlotOnly: false,
      hydrationRequired: form.hydrationRequired === true,
      // Handoff 3A two-source countdown rule + bundle total:
      // the static side's provenance rides the draft evidence
      // envelope; bundleShowTotal is the measured IR flag.
      countdownStaticProvenance:
        parseEvidence(form)?.countdown?.provenance ?? null,
      bundleShowTotal: form.bundleShowTotal === true,
      // Build 51 (CAL-1): the independent expected quote —
      // the draft's selected-tier total (the same derivation
      // the bundle surface prints as its total), read from
      // the DRAFT, never from the rendered page.
      expectedSelectedTierTotal:
        selectedTierTotal(form)?.price ??
        selectedTierPrice(form)?.price ??
        null,
      // Build 52 (A7): the main surface's resting expectation
      // (B49-10 value — tier total when total-priced, else
      // the product price).
      expectedMainPrice:
        // Build 74 (WS5, ruling F7d): the main surface's
        // expectation is the t0-SELECTED tier's payable leaf
        // — the tier total when the bundle is total-priced,
        // the tier's per-unit price when it is unit-priced
        // (Stepprs: $35.70/pair, NOT the $42 product price —
        // the stamp-73 bundle_coherence false FAIL).
        selectedTierTotal(form)?.price ??
        selectedTierPrice(form)?.price ??
        (form.price || null),
      expectedSelectedTierCompareAt:
        selectedTierTotal(form)?.compareAtPrice ??
        selectedTierPrice(form)?.compareAtPrice ??
        null,
      // Build 52 (A1): per-tier expected quotes for the
      // post-click assertion — the draft's own tier prices,
      // index-aligned with the rendered cards.
      expectedTierPrices: (form.bundleTiers ?? []).map((t) => t.price ?? null),
      expectedTierCompares: (form.bundleTiers ?? []).map(
        (t) => t.compareAtPrice ?? null,
      ),
    };
    try {
      // App-document diagnostics (đợt 2 vòng 3): measured HERE,
      // in the app tab running the job, and carried into the
      // report on every path — the production canvas failure
      // mode must identify itself from server-readable evidence,
      // never from the user pasting console probes.
      const appCanvas = await captureAppCanvasDiagnostics({
        buildId: BUILD_ID,
        // Lối A: the app document hosts no canvas anymore — the
        // diagnostics keep the tab's build/baseURI/resource
        // evidence; canvas census fields stay null by design.
        canvasRoot: null,
        chip: null,
      });
      const caps = await checkBridgeCapabilities();
      const manifest = sourceUrl
        ? await loadSourceManifest(sourceUrl)
        : null;
      if (!caps.online || !caps.verify) {
        const report = computeVerificationReport({
          runId,
          analysisId: analysisId ?? null,
          sourceUrl,
          bridgeOnline: false,
          bridgeUnreachableReason:
            unverifiedReasonForBridgeFailure(caps.unreachableReason),
          telemetry: null,
          manifest,
          appBuildId: BUILD_ID,
          expected,
          appCanvas,
        });
        void finishVerificationReport(report);
        onSettled?.({
          measured: false,
          reason:
            unverifiedReasonForBridgeFailure(caps.unreachableReason) ??
            "bridge_offline",
        });
        if (
          auto &&
          report.checks.some((c) => c.state === "VERIFIED_FAIL")
        ) {
          setShowVerifyPanel(true);
        }
        return;
      }
      const built = await buildLocalPreviewFiles(
        form,
        modules,
        opts,
        localPreviewMeta(),
      );
      if (!built.ok) {
        setExportMsg(
          `Kiểm chứng: không đóng gói được bản clone — ${built.errors[0] ?? "lỗi không rõ"}`,
        );
        // Build 75 (WS2, ruling I): the settled reason
        // carries the build's own first error — a bare
        // "package_build_failed" (Mirel job 142) left the
        // failure undiagnosable from the job record.
        onSettled?.({
          measured: false,
          reason: `package_build_failed: ${(built.errors[0] ?? "lỗi không rõ").slice(0, 200)}`,
        });
        return;
      }
      // Build 77 (Ruling 02 Q3): Build Shopify project to get SlotContentTrace
      // for the verification package (C1_ir, C2_serialized, C3_html).
      const shopifyProject = buildShopifyProject(form, modules, opts);
      const slotContentTrace = shopifyProject.slotContentTrace;
      // Build 62 (WS-A): the formal Stage-3 route measures
      // through the capturedViewport emulator — the manifest's
      // own captured viewport sizes the verify frame, so the
      // clone is judged on the capture's basis, not the tab's.
      const manifestVp = (
        manifest as unknown as {
          viewport?: { w?: number; h?: number };
        } | null
      )?.viewport;
      // Build 77 (WS-4): no captured viewport = no lockable
      // measurement basis. The old fallback rendered the
      // package full-bleed at the host's width and measured
      // it as if it were the capture's basis (the CloudSole
      // 2560-vs-1454 escape) — the run now aborts as an
      // infrastructure event instead of producing geometry.
      if (!manifestVp?.w || !manifestVp?.h) {
        const reason = viewportLockMismatchReason({
          ok: false,
          status: "INFRA_ABORTED",
          code: "VIEWPORT_LOCK_MISMATCH",
          expected: null,
          actual: null,
          hostInnerWidth:
            typeof window !== "undefined" ? window.innerWidth : null,
        });
        onSettled?.({ measured: false, reason });
        setExportMsg(
          `Kiểm chứng: bản chụp không ghi viewport — không khoá được khung đo, lượt chạy bị huỷ hạ tầng (${reason}).`,
        );
        return;
      }
      const pinned = deriveManifestFields(manifest);
      const census = pinned ? buildVerificationCensus(pinned, form.conservationLedger) : undefined;
      const files = buildVerificationFiles(
        built.files,
        runId,
        LOCAL_PREVIEW_BRIDGE_BASE,
        manifestVp && manifestVp.w && manifestVp.h
          ? { innerWidth: manifestVp.w, innerHeight: manifestVp.h }
          : null,
        census,
        slotContentTrace,
      );
      const pushed = await pushVerificationToBridge(files, runId);
      if (!pushed.ok) {
        const report = computeVerificationReport({
          runId,
          analysisId: analysisId ?? null,
          sourceUrl,
          bridgeOnline: false,
          bridgeUnreachableReason: unverifiedReasonForBridgeFailure(
            pushed.code,
          ),
          telemetry: null,
          manifest,
          appBuildId: BUILD_ID,
          expected,
          appCanvas,
        });
        void finishVerificationReport(report);
        onSettled?.({
          measured: false,
          reason:
            unverifiedReasonForBridgeFailure(pushed.code) ??
            "bridge_upload_failed",
        });
        setExportMsg(
          `Kiểm chứng: cầu nối không nhận gói kiểm chứng (${pushed.error}) — các mục ghi chưa kiểm chứng được.`,
        );
        return;
      }
      let telemetry: CloneProbeTelemetry | null = null;
      for (let i = 0; i < 25 && !telemetry; i += 1) {
        await new Promise((r) => setTimeout(r, 1000));
        telemetry = await fetchBridgeTelemetry(runId);
      }
      // Build 64 (WS1c): Phase 1 telemetry carries phase2
      // "pending" — the emulator host is resizing the frame
      // to 380x768 and the probe will re-post with the
      // mobile facts. Wait (bounded) for the completed
      // record so the report judges BOTH phases of the same
      // job; a record that never completes judges mobile as
      // UNVERIFIED, never as passed.
      if (telemetry && telemetry.phase2 === "pending") {
        // Build 75 (WS1): the probe's completion barrier
        // guarantees a terminal post within its 60s
        // deadline — wait long enough to receive it.
        for (let i = 0; i < 80 && telemetry.phase2 === "pending"; i += 1) {
          await new Promise((r) => setTimeout(r, 1000));
          const later = await fetchBridgeTelemetry(runId);
          if (later) telemetry = later;
        }
      }
      // Build 77 (WS-4): the admission gate — BEFORE check
      // #1. Telemetry measured at a frame width that is not
      // the capture's (±2px) is an infrastructure event: the
      // run aborts INFRA_ABORTED and NO report is computed,
      // so wrong-basis geometry can never enter a verdict.
      if (telemetry) {
        const admission = viewportAdmissionGate({
          targetW: manifestVp.w,
          telemetry,
        });
        if (!admission.ok) {
          const reason = viewportLockMismatchReason(admission);
          onSettled?.({ measured: false, reason });
          setExportMsg(
            `Kiểm chứng: khung đo lệch viewport của bản chụp — lượt chạy bị huỷ hạ tầng (${reason}).`,
          );
          return;
        }
      }
      const report = computeVerificationReport({
        runId,
        analysisId: analysisId ?? null,
        sourceUrl,
        bridgeOnline: true,
        census,
        telemetry,
        telemetryMissingReason: "telemetry_timeout",
        manifest,
        appBuildId: BUILD_ID,
        expected,
        appCanvas,
      });
      // Build 64 (WS1a, Main's extension): there is NO patch
      // round anymore — the verifier reports verdicts and never
      // edits the form under test. A FAIL is a finding for the
      // draft-building path, not a mutation opportunity here.
      if (
        telemetry &&
        auto &&
        report.checks.some((c) => c.state === "VERIFIED_FAIL")
      ) {
        setShowVerifyPanel(true);
      }
      const savedReportId = await finishVerificationReport(report);
      onSettled?.(
        telemetry
          ? { measured: true, reportId: savedReportId }
          : { measured: false, reason: "telemetry_timeout" },
      );
    } catch (err) {
      onSettled?.({ measured: false, reason: "run_exception" });
      setExportMsg(
        `Kiểm chứng qua cầu nối thất bại: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setVerifyBusy(false);
    }
  }
  // Auto-verification job (2026-11-28): a job this page claimed
  // from the server queue (App polls claimVerificationJobFromPage)
  // runs the SAME core fresh (never the stored report), then
  // settles server-side — complete with the stored report's id
  // when the run really measured, failed with the honest reason
  // when it could not.
  const autoJobRef = useRef<number | null>(null);
  const verifyBusyRef = useRef(false);
  useEffect(() => {
    verifyBusyRef.current = verifyBusy;
  }, [verifyBusy]);
  const [autoJobNote, setAutoJobNote] = useState("");
  useEffect(() => {
    if (!autoVerifyJob || !analysisId) return;
    if (autoJobRef.current === autoVerifyJob.id) return;
    autoJobRef.current = autoVerifyJob.id;
    const jobId = autoVerifyJob.id;
    const attemptId = autoVerifyJob.attemptId ?? null;
    const attemptArg = attemptId ? { attemptId } : {};
    // Build 80 (ruling step 3): heartbeat the claim lease
    // every 8s for the life of this run. The heartbeat
    // lives HERE, in the run — editor unmount or a wedged
    // run stops it, the 30s lease lapses, and the server
    // sweep requeues the job instead of it dying silently.
    const heartbeat = attemptId
      ? setInterval(() => {
          void api
            .heartbeatVerificationJob({ jobId, attemptId })
            .catch(() => {});
        }, 8_000)
      : null;
    const stopHeartbeat = () => {
      if (heartbeat) clearInterval(heartbeat);
    };
    setShowVerifyPanel(true);
    setAutoJobNote("Đang chạy việc kiểm chứng tự động…");
    // If a manual run is in flight, wait for it instead of
    // letting runVerification's busy guard swallow the job:
    // retry for up to ~60s. Build 51 (A1): editor_busy is NOT
    // a terminal failure — the job returns to the queue with
    // a backoff and runs when the editor frees up (jobs 48 +
    // 61 died terminally on this on 2026-12-04).
    let tries = 0;
    const tryRun = () => {
      if (verifyBusyRef.current) {
        tries += 1;
        if (tries <= 20) {
          setTimeout(tryRun, 3000);
          return;
        }
        stopHeartbeat();
        void api
          .requeueVerificationJob({
            jobId,
            reason: "editor_busy",
            ...attemptArg,
          })
          .catch(() => {});
        setAutoJobNote(
          "Editor đang bận đo lượt khác — việc kiểm chứng đã quay lại hàng chờ (editor_busy), sẽ tự chạy khi editor rảnh.",
        );
        return;
      }
      onAutoJobStarted?.(jobId);
      // Build 77 (WS-3): a rejection escaping runVerification
      // (its own catch calls the settle callback — a throw
      // inside that path must not strand the job) fails the
      // job honestly instead of leaving it claimed forever.
      let outcomeSeen = false;
      // Build 80 (ruling step 3): hard per-job cap. A run
      // that outlives it is settled run_timeout (attempt-
      // fenced) and the heartbeat stops, so the queue moves
      // within the lease window instead of parking behind a
      // wedged run; a late outcome from the capped run is
      // ignored (outcomeSeen already true).
      const capTimer = setTimeout(() => {
        if (outcomeSeen) return;
        outcomeSeen = true;
        stopHeartbeat();
        void api
          .failVerificationJob({
            jobId,
            reason: "run_timeout",
            ...attemptArg,
          })
          .catch(() => {});
        setAutoJobNote(
          "Việc kiểm chứng tự động vượt trần thời gian chạy — đã báo run_timeout và nhả hàng chờ.",
        );
      }, VERIFICATION_RUN_CAP_MS);
      void runVerification(true, (outcome) => {
      if (outcomeSeen) return;
      outcomeSeen = true;
      clearTimeout(capTimer);
      stopHeartbeat();
      void (async () => {
        // Settle with proof (Mục 8): a settle counts only when
        // the server answers { ok: true }. A refusal ({ok:false}
        // — wrong state, mismatched report) or a throw is
        // retried ONCE after 2s; if it still fails, the note
        // says so plainly and the App supervisor fails the job
        // honestly at its deadline. The old block swallowed
        // refusals and printed success regardless — that is
        // how job 8 expired silently while its panel showed a
        // full PASS.
        const attemptSettle = async (): Promise<boolean> => {
          try {
            if (outcome.measured) {
              // Prefer the id the run itself just saved
              // (awaited); the read-back is only the fallback
              // for a run whose save failed — then
              // report_missing stays honest.
              let reportId = outcome.reportId ?? null;
              if (reportId == null) {
                const r = await api.getVerificationReport({ analysisId });
                reportId = r.report?.id ?? null;
              }
              if (reportId != null) {
                const r = await api.completeVerificationJob({
                  jobId,
                  reportId,
                  ...attemptArg,
                });
                return r.ok === true;
              }
              // Build 50 (A2): distinguish "the run produced
              // no report" from "the report exists but its
              // save never landed" — the latter keeps its
              // outbox copy on this machine and the job state
              // must say so by name.
              let unsaved = false;
              try {
                unsaved = !!window.localStorage.getItem(outboxKey(analysisId));
              } catch {
                unsaved = false;
              }
              const r = await api.failVerificationJob({
                jobId,
                reason: unsaved ? "report_unsaved_local_only" : "report_missing",
                ...attemptArg,
              });
              return r.ok === true;
            }
            const r = await api.failVerificationJob({
              jobId,
              reason: outcome.reason ?? "unknown",
              ...attemptArg,
            });
            return r.ok === true;
          } catch {
            return false;
          }
        };
        let settled = await attemptSettle();
        if (!settled) {
          await new Promise((r) => setTimeout(r, 2000));
          settled = await attemptSettle();
        }
        if (settled) {
          setAutoJobNote(
            outcome.measured
              ? "Việc kiểm chứng tự động đã xong — báo cáo đã lưu về app."
              : `Việc kiểm chứng tự động không đo được (${outcome.reason ?? "unknown"}) — đã báo thất bại trung thực về app, không có báo cáo giả.`,
          );
        } else {
          setAutoJobNote(
            "Việc kiểm chứng tự động đã chạy xong nhưng KHÔNG chốt được kết quả về app (server từ chối hoặc lỗi mạng sau các lần thử lại). Nếu báo cáo đã đo xong, bản sao của nó còn giữ trong outbox ở máy này và sẽ tự lưu lại khi mở lại bản nháp — việc sẽ được chốt thất bại trung thực bởi cơ chế giám sát.",
          );
        }
      })();
      }).catch(() => {
        if (outcomeSeen) return;
        outcomeSeen = true;
        clearTimeout(capTimer);
        stopHeartbeat();
        void api
          .failVerificationJob({
            jobId,
            reason: "run_exception",
            ...attemptArg,
          })
          .catch(() => {});
        setAutoJobNote(
          "Việc kiểm chứng tự động lỗi ngoại lệ — đã báo thất bại trung thực (run_exception), hàng chờ không bị kẹt.",
        );
      });
    };
    tryRun();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoVerifyJob, analysisId]);
  // On open: restore the stored report when one exists; a draft
  // that was never verified gets ONE automatic run (cheap when the
  // bridge is offline — a 1.5s health probe and a grey report).
  const verifyAutoRef = useRef(false);
  useEffect(() => {
    if (!analysisId || verifyAutoRef.current) return;
    // An auto-verification job owns this open — it runs fresh
    // above and must not be short-circuited by a stored report.
    if (autoVerifyJob) return;
    verifyAutoRef.current = true;
    (async () => {
      try {
        const r = await api.getVerificationReport({ analysisId });
        if (r.report) {
          setVerifyReport(
            JSON.parse(r.report.reportJson) as VerificationReport,
          );
          return;
        }
      } catch {
        // fall through to the automatic run
      }
      void runVerification(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysisId]);
  // Top Bar Save: persist a version snapshot of the whole editor
  // state against the project, so Version History can roll back.
  async function saveSnapshotNow() {
    if (!analysisId) {
      setExportMsg(
        "Bản nháp này chưa gắn với dự án đã lưu — hãy phân tích một link (hoặc mở lại một bản clone đã lưu) để Save tạo snapshot phiên bản.",
      );
      return;
    }
    try {
      const label = `Save ${new Date().toLocaleString("vi-VN")}`;
      await api.saveSnapshot({
        analysisId,
        label,
        payloadJson: JSON.stringify({ form, modules }),
      });
      await refreshSnapshots();
      setExportMsg(`Đã lưu snapshot phiên bản — ${label}.`);
    } catch (err) {
      setExportMsg(
        `Không lưu được snapshot: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  async function restoreVersionSnapshot(id: number) {
    try {
      const snap = await api.getSnapshot({ id });
      const payload = JSON.parse(snap.payloadJson) as {
        form?: CloneForm;
        modules?: ModuleState[];
      };
      if (!payload.form || !Array.isArray(payload.modules)) {
        setExportMsg("Snapshot này bị hỏng — không khôi phục được.");
        return;
      }
      if (onRestore) onRestore(payload.form, payload.modules);
      else {
        onPatch(payload.form);
        onModulesChange(payload.modules);
      }
      setShowVersions(false);
      setExportMsg(`Đã khôi phục phiên bản: ${snap.label}.`);
    } catch (err) {
      setExportMsg(
        `Không khôi phục được snapshot: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  // Brand & Store Settings: 1-click Replace All over the flagged
  // source brand names / emails (see applyBrandReplacement).
  const [brandMsg, setBrandMsg] = useState("");
  function runReplaceAll() {
    const res = applyBrandReplacement(form);
    // Q7: the export-staleness gate treats a completed
    // Replace All as "the owner already re-branded this
    // draft" — a stale vault snapshot then exports clean.
    try {
      window.sessionStorage.setItem("csp-replacer-run", "1");
    } catch {
      // Storage unavailable — the gate just warns as usual.
    }
    if (res.replaced === 0 && res.unresolved.length === 0) {
      setBrandMsg("Không còn brand/email nguồn nào bị gắn cờ trong nội dung.");
      return;
    }
    if (res.replaced > 0) onPatch(res.form);
    setBrandMsg(
      res.replaced > 0
        ? `Đã thay ${res.replaced} chỗ trong toàn bộ nội dung.` +
            (res.unresolved.length > 0
              ? ` Còn ${res.unresolved.length} cờ chưa thay được (thiếu ${res.unresolved.some((u) => u.kind === "email") ? "email hỗ trợ" : "tên brand"} mới).`
              : " Hết cờ brand/email nguồn.")
        : "Chưa thay được chỗ nào — hãy điền tên brand / email hỗ trợ mới trước.",
    );
  }

  // --- panel header --------------------------------------------------
  function panelHeader(): { title: string; sub: string } {
    if (!sel) return { title: "", sub: "" };
    if (selBlock === "heading") {
      return {
        title: `${moduleLabelEn(selModule)} · Heading`,
        sub: "Section tiêu đề — chữ, cỡ chữ, màu, căn lề, khoảng cách trên/dưới",
      };
    }
    if (selBlock && selModule === "details") {
      if (selBlock === "group-header" || selBlock === "group") {
        return {
          title: selBlock === "group-header" ? "Header" : "Details",
          sub: "Product Details · block",
        };
      }
      if (selBlock.startsWith("tier-")) {
        const tierIdx = Number(selBlock.slice("tier-".length));
        const tier = form.bundleTiers[tierIdx];
        return {
          title: tier ? `Tier: ${tier.label}` : "Bundle tier",
          sub: "Product Details · block",
        };
      }
      const blocks = detailsBlocksPresent(form);
      const n = blocks.findIndex((b) => b.id === selBlock);
      const label =
        blocks[n]?.label ?? DETAILS_BLOCK_LABEL_EN[selBlock] ?? selBlock;
      return {
        title: label,
        sub:
          n >= 0
            ? `Product Details · block ${n + 1} of ${blocks.length}`
            : "Product Details · block",
      };
    }
    if (selBlock === "media" && selModule === "gallery") {
      return { title: "Media Slider", sub: "Gallery · block" };
    }
    if (selBlock && selModule === "product_details") {
      return {
        title: DETAILS_BLOCK_LABEL_EN[selBlock] ?? selBlock,
        sub: "Product Details · block",
      };
    }
    if (selBlock && selModule === "faq" && selBlock.startsWith("row-")) {
      const rowIdx = Number(selBlock.slice(4));
      const visible = form.faqs
        .map((f, i) => ({ f, i }))
        .filter(({ f }) => f.q.trim());
      const pos = visible.findIndex(({ i }) => i === rowIdx);
      return {
        title: `Câu hỏi ${pos >= 0 ? pos + 1 : rowIdx + 1}`,
        sub: `Câu hỏi thường gặp · hàng ${pos >= 0 ? pos + 1 : "—"} / ${visible.length}`,
      };
    }
    if (selBlock === "title" && TITLE_TEXT_MODULES.includes(selModule)) {
      return {
        title: `${moduleLabelEn(selModule)} · Title`,
        sub: "Section · block Title — chỉ trường tiêu đề của module",
      };
    }
    if (selBlock === "text" && TITLE_TEXT_MODULES.includes(selModule)) {
      return {
        title: `${moduleLabelEn(selModule)} · Text`,
        sub: "Section · block Text — chỉ trường nội dung của module",
      };
    }
    const i = modIdx(selModule);
    return {
      title: moduleLabel(selModule),
      sub:
        i >= 0
          ? `Module · vị trí ${i + 1} / ${modules.length} trên trang`
          : "Module · đã xoá khỏi trang",
    };
  }

  // --- shared field groups ------------------------------------------
  // The Title group (Blocky's pattern): heading size pair + Title
  // colour + Highlight colour (the product/brand name in the heading
  // renders in the highlight colour), in one collapsible group. The
  // buy box's own H1 colour lives on the Title block (form.titleColor)
  // and stats have no heading, so those two show sizes only.
  function headingSizes(id: string) {
    const st: ModuleStyle = moduleStyleFor(form, id);
    const patchStyle = (p: Partial<ModuleStyle>) =>
      onPatch({
        moduleStyles: { ...form.moduleStyles, [id]: { ...st, ...p } },
      });
    const withColors = id !== "product_details" && id !== "stats";
    const colorField = (
      key: "titleColor" | "highlightColor",
      label: string,
    ) => (
      <PColor
        key={key}
        label={label}
        value={st[key] ?? ""}
        onChange={(v) => patchStyle({ [key]: v })}
      />
    );
    return (
      <PanelGroup title={id === "stats" ? "Số liệu" : "Tiêu đề"}>
        <SizePair
          label={id === "stats" ? "Cỡ chữ số liệu" : "Cỡ chữ tiêu đề"}
          desktop={st.titlePxDesktop}
          mobile={st.titlePxMobile}
          onChange={({ desktop, mobile }) =>
            patchStyle({ titlePxDesktop: desktop, titlePxMobile: mobile })
          }
        />
        {withColors && colorField("titleColor", "Màu tiêu đề")}
        {withColors && colorField("highlightColor", "Màu nhấn (tên sản phẩm / thương hiệu trong tiêu đề)")}
      </PanelGroup>
    );
  }

  // The universal panel groups (Layout / Padding / Code), rendered
  // FROM the node's settings schema (settings-schema.ts) through
  // the generic controls — the Shopify model: the schema's "header"
  // entries are the group titles, each setting's type picks its
  // control, and "visibleIf" hides a row until its condition holds.
  // Every module panel closes with these groups, so Padding and
  // the code entry exist on EVERY section, generated — never
  // hand-written per module.
  function schemaStyleGroups(id: string) {
    const st: ModuleStyle = moduleStyleFor(form, id);
    const patch = (p: Partial<ModuleStyle>) =>
      onPatch({
        moduleStyles: { ...form.moduleStyles, [id]: { ...st, ...p } },
      });
    const renderSetting = (s: SchemaSetting): ReactNode => {
      if (s.visibleIf) {
        const cur = (st as unknown as Record<string, unknown>)[s.visibleIf.id];
        if (String(cur ?? "") !== String(s.visibleIf.equals)) return null;
      }
      const key = s.bind.replace("style:", "") as keyof ModuleStyle;
      switch (s.type) {
        case "range":
          return (
            <PxSlider
              key={s.id}
              label={s.label}
              value={Number(st[key] ?? 0)}
              min={s.min ?? 0}
              max={s.max ?? 100}
              unit={s.unit ?? "px"}
              onChange={(n) => patch({ [key]: n } as Partial<ModuleStyle>)}
            />
          );
        case "segmented":
          return (
            <PSegmented
              key={s.id}
              label={s.label}
              value={String(st[key] ?? s.options?.[0]?.value ?? "")}
              options={s.options ?? []}
              onChange={(v) => patch({ [key]: v } as Partial<ModuleStyle>)}
            />
          );
        case "color":
          return (
            <PColor
              key={s.id}
              label={s.label}
              value={String(st[key] ?? "")}
              onChange={(v) => patch({ [key]: v } as Partial<ModuleStyle>)}
            />
          );
        // No "custom" case: the only custom setting lived in the
        // universal Code group, which the panel no longer renders
        // (see below) — an Sửa code button must not be reachable
        // from the panel at all.
        default:
          return null;
      }
    };
    // The universal "Code" group is deliberately NOT rendered in
    // the panel (user's direct order, 2026-11-26): the panel used
    // to end with a Code group (Custom CSS / Sửa code row + the
    // show-module toggle) AND a second full-width Sửa code button
    // — two Sửa code buttons in one panel. Sửa code now lives
    // ONLY where Shopify keeps it: the tree's right-click menu and
    // the panel header's "…" menu.
    return universalGroups()
      .filter((g) => g.header === "Layout" || g.header === "Padding")
      .map((g: SchemaGroup) => (
        <PanelGroup key={g.header} title={g.header}>
          <div className="space-y-4">
            {g.settings.map((s) => renderSetting(s))}
          </div>
        </PanelGroup>
      ));
  }

  // --- Base Section Library groups (Việc 2) ------------------------
  // The schema-driven inspector: for nodes bound to the fixed
  // library (schema-library.ts — the user's own theme schemas,
  // transcribed with locale-resolved labels), the panel renders the
  // node's {% schema %} directly: header entries become group
  // titles over a 1px divider, each setting's type picks its
  // control through controlForSettingType, and visible_if rows
  // show/hide LIVE as the controlling setting changes. Values are
  // template data only: schema defaults overlaid with the node's
  // stored overrides (form.schemaValues) — the clone never invents
  // a form layout, exactly the Shopify model.
  function libraryValues(nodeId: string): SchemaValues {
    // ONE shared resolver (clone-shared libraryValuesFor): schema
    // defaults → clone defaults → legacy bridges → user overrides,
    // with cross-scope visible_if resolved against the section —
    // the panel, the canvas and the exports can never disagree
    // about a value (global inspector cleanup, 2026-11-27).
    return libraryValuesFor(form, nodeId);
  }

  function libraryGroups(nodeId: string): ReactNode {
    const schema = librarySchemaForNode(nodeId);
    if (!schema) return null;
    const values = libraryValues(nodeId);
    const setValue = (id: string, v: string | number | boolean) =>
      onPatch({
        schemaValues: {
          ...(form.schemaValues ?? {}),
          [nodeId]: { ...(form.schemaValues?.[nodeId] ?? {}), [id]: v },
        },
      });
    const renderSetting = (s: LibrarySetting): ReactNode => {
      // A {% schema %} "paragraph" is a note line, not a control —
      // rendered as ONE short muted line (Shopify shows these as
      // small print under the panel header, never as a form row).
      if (s.type === "paragraph") {
        return s.content ? (
          <p
            key={`note-${s.content}`}
            className="truncate text-[11px] leading-snug text-[var(--dim)]"
            title={s.content}
          >
            {s.content}
          </p>
        ) : null;
      }
      if (!s.id) return null;
      const id = s.id;
      const label = s.label ?? id;
      const cur = values[id];
      // The Text block's Content row edits the clone's short
      // description itself (form.tagline) — the text lives in the
      // form's content fields, the schema only frames it.
      if (nodeId === "details:text" && id === "text") {
        return (
          <PRow key={id} label={label} info={s.info}>
            <textarea
              aria-label={label}
              rows={3}
              value={form.tagline}
              onChange={(e) => onPatch({ tagline: e.target.value })}
              className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-2 py-1.5 text-xs text-[var(--text)]"
            />
          </PRow>
        );
      }
      switch (controlForSettingType(s.type)) {
        case "dropdown":
          return (
            <PSelect
              key={id}
              label={label}
              info={s.info}
              disabled={s.disabled}
              value={String(cur ?? s.options[0]?.value ?? "")}
              options={s.options}
              onChange={(v) => setValue(id, v)}
            />
          );
        case "segmented":
          return (
            <PSegmented
              key={id}
              label={label}
              disabled={s.disabled}
              dense={s.type === "text_alignment"}
              value={String(cur ?? s.options[0]?.value ?? "")}
              options={s.options}
              onChange={(v) => setValue(id, v)}
            />
          );
        case "toggle":
          return (
            <PToggle
              key={id}
              label={label}
              disabled={s.disabled}
              value={cur === true}
              onChange={(v) => setValue(id, v)}
            />
          );
        case "slider":
          return (
            <PxSlider
              key={id}
              label={label}
              disabled={s.disabled}
              value={typeof cur === "number" ? cur : Number(cur ?? s.min ?? 0)}
              min={s.min ?? 0}
              max={s.max ?? 100}
              step={s.step ?? 1}
              unit={s.unit ?? ""}
              onChange={(n) => setValue(id, n)}
            />
          );
        case "color":
        case "gradient":
          return (
            <PColor
              key={id}
              label={label}
              disabled={s.disabled}
              value={typeof cur === "string" ? cur : ""}
              onChange={(v) => setValue(id, v)}
            />
          );
        case "media":
          return (
            <PRow key={id} label={label} info={s.info}>
              {s.type === "image_picker" &&
              typeof cur === "string" &&
              cur.trim() ? (
                <span
                  aria-hidden
                  data-shell-media-placeholder
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[#232d3d] text-xs"
                >
                  🖼
                </span>
              ) : null}
              <input
                aria-label={label}
                value={typeof cur === "string" ? cur : ""}
                disabled={s.disabled}
                placeholder={
                  s.type === "image_picker" ? "Link ảnh…" : "Link video…"
                }
                onChange={(e) => setValue(id, e.target.value)}
                className="h-8 min-w-0 flex-1 rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface-alt)] px-2 text-xs text-[var(--text)] disabled:opacity-40"
              />
            </PRow>
          );
        case "multiline":
          return (
            <PRow key={id} label={label} info={s.info}>
              <textarea
                aria-label={label}
                rows={3}
                value={typeof cur === "string" ? cur : ""}
                disabled={s.disabled}
                onChange={(e) => setValue(id, e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-2 py-1.5 text-xs text-[var(--text)] disabled:opacity-40"
              />
            </PRow>
          );
        case "number-input":
          return (
            <PRow key={id} label={label} info={s.info}>
              <input
                type="number"
                aria-label={label}
                value={typeof cur === "number" ? cur : ""}
                disabled={s.disabled}
                onChange={(e) => setValue(id, Number(e.target.value))}
                className="h-7 min-h-0 w-14 rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-1.5 text-xs text-[var(--text)] disabled:opacity-40"
              />
            </PRow>
          );
        case "text-input":
        case "object-field":
        default:
          return (
            <PRow key={id} label={label} info={s.info}>
              <input
                aria-label={label}
                value={typeof cur === "string" ? cur : ""}
                disabled={s.disabled}
                onChange={(e) => setValue(id, e.target.value)}
                className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-2 text-xs text-[var(--text)] disabled:opacity-40"
              />
            </PRow>
          );
      }
    };
    return visibleLibraryGroups(schema, values).map((g, gi) => {
      const rows = g.settings
        .map(renderSetting)
        .filter((x): x is ReactNode => x !== null);
      if (!g.header) {
        return rows.length > 0 ? (
          <div key={gi} className="space-y-3">
            {rows}
          </div>
        ) : null;
      }
      return (
        <PanelGroup
          key={g.header.content ?? `group-${gi}`}
          title={g.header.content ?? ""}
        >
          <div className="space-y-3">{rows}</div>
        </PanelGroup>
      );
    });
  }

  // Focal-point sliders for an image-bearing card/slide item
  // (Blocky's Slide panel: Focal point X / Y driving object-position).
  function focalSliders(
    item: { image: string; focusX?: number; focusY?: number },
    patchItem: (p: { focusX?: number; focusY?: number }) => void,
  ) {
    if (!item.image.trim()) return null;
    return (
      <div>
        <span className={pLabelCls}>Điểm lấy nét của ảnh (focal point)</span>
        <div className="space-y-2">
          <PxSlider
            label="Ngang — X"
            value={item.focusX ?? 50}
            min={0}
            max={100}
            unit="%"
            onChange={(n) => patchItem({ focusX: n })}
          />
          <PxSlider
            label="Dọc — Y"
            value={item.focusY ?? 50}
            min={0}
            max={100}
            unit="%"
            onChange={(n) => patchItem({ focusY: n })}
          />
        </div>
      </div>
    );
  }

  function priceFields() {
    return (
      <>
        <div className="grid grid-cols-2 gap-3">
          <PText
            label="Giá bán"
            value={form.price}
            onChange={(v) => onPatch({ price: v })}
          />
          <PText
            label="Giá gốc (gạch ngang)"
            value={form.compareAtPrice}
            onChange={(v) => onPatch({ compareAtPrice: v })}
          />
        </div>
        <PSelect
          label="Tiền tệ"
          value={form.currency}
          options={["USD", "VND", "EUR", "GBP", "AUD", "CAD", "JPY"].map(
            (c) => ({ value: c, label: c }),
          )}
          onChange={(v) => onPatch({ currency: v })}
        />
        <PText
          label="Huy hiệu cạnh giá (nguyên văn trang mẫu)"
          value={form.priceBadge ?? ""}
          placeholder="BLACK FRIDAY"
          onChange={(v) => onPatch({ priceBadge: v })}
        />
        <PField label="Màu nhấn của thương hiệu">
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Chọn màu nhấn"
              className="h-9 w-14 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)]"
              value={normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX)}
              onChange={(e) => onPatch({ accentHex: e.target.value })}
            />
            <input
              aria-label="Mã hex màu nhấn"
              className={`${pInputCls} flex-1`}
              value={form.accentHex}
              onChange={(e) => onPatch({ accentHex: e.target.value })}
            />
          </div>
        </PField>
      </>
    );
  }

  // Bundle Typography group (2026-11-27): ONE type-style set for
  // the whole widget — source widgets style every tier uniformly,
  // so this is stored once on form.bundleTypography, never per
  // tier. Four text elements (tier title, subtitle, price, badge),
  // each with font size / bold / italic / letter spacing / line
  // height. Consumed through bundleDataFromForm by the canvas, the
  // form live preview, the standalone HTML export and the Shopify
  // custom-liquid fragment — one source, every surface. The SAME
  // group renders in both bundle panels (the widget panel below
  // and the per-tier panel), bound to the same state.
  function bundleTypographyGroup() {
    const typo = normalizeBundleTypography(form.bundleTypography);
    const setEl = (
      el: keyof BundleTypography,
      p: Partial<BundleTextStyle>,
    ) =>
      onPatch({
        bundleTypography: { ...typo, [el]: { ...typo[el], ...p } },
      });
    const elements: { key: keyof BundleTypography; label: string }[] = [
      { key: "title", label: "Tier title" },
      { key: "subtitle", label: "Subtitle" },
      { key: "price", label: "Price" },
      { key: "badge", label: "Badge" },
    ];
    return (
      <PanelGroup title="Kiểu chữ">
        <p className="text-[11px] leading-snug text-[var(--dim)]">
          Kiểu chữ dùng chung cho mọi gói trong widget, như trang
          gốc.
        </p>
        {elements.map(({ key, label }) => {
          const s = typo[key];
          return (
            <div key={key} data-bundle-typo={key} className="space-y-2">
              <p className="text-xs font-semibold text-[var(--text)]">
                {label}
              </p>
              <PxSlider
                label="Cỡ chữ"
                value={s.fontSizePx}
                min={8}
                max={40}
                onChange={(n) => setEl(key, { fontSizePx: n })}
              />
              <PxSlider
                label="Giãn chữ"
                value={s.letterSpacingPx}
                min={-2}
                max={10}
                step={0.5}
                onChange={(n) => setEl(key, { letterSpacingPx: n })}
              />
              <PxSlider
                label="Chiều cao dòng"
                value={s.lineHeight}
                min={0.8}
                max={2.5}
                step={0.05}
                unit="x"
                onChange={(n) => setEl(key, { lineHeight: n })}
              />
              <PToggle
                label="Đậm"
                value={s.bold}
                onChange={(v) => setEl(key, { bold: v })}
              />
              <PToggle
                label="Nghiêng"
                value={s.italic}
                onChange={(v) => setEl(key, { italic: v })}
              />
            </div>
          );
        })}
      </PanelGroup>
    );
  }

  // Universal Countdown Cloning inspector (client/src/modules/
  // countdown): when a countdown model exists (Tier 1 or 3) this
  // panel replaces the legacy app-slot note. EVERY control writes
  // a flat countdown* form field that countdownModelFromForm feeds
  // to the renderer and both exporters — no dead controls.
  function countdownEditor() {
    const tier = form.countdownRenderTier ?? 0;
    const units = form.countdownUnits ?? [];
    const unitKinds: { unit: string; label: string }[] = [
      { unit: "days", label: "Days" },
      { unit: "hours", label: "Hours" },
      { unit: "minutes", label: "Minutes" },
      { unit: "seconds", label: "Seconds" },
    ];
    const patchUnit = (unit: string, label: string) =>
      onPatch({
        countdownUnits: units.map((u) =>
          u.unit === unit ? { ...u, label } : u,
        ),
      });
    const toggleUnit = (unit: string, on: boolean) =>
      onPatch({
        countdownUnits: on
          ? [
              ...units,
              {
                unit,
                label: unitKinds.find((k) => k.unit === unit)?.label ?? unit,
                initialValue: "00",
              },
            ]
          : units.filter((u) => u.unit !== unit),
      });
    // Tier 3 recovery, mirroring the bundle's: paste the timer's
    // RENDERED HTML from the user's own browser; detection re-runs
    // locally on the paste (no fetch, no JS) and the resulting
    // model patches ONLY the countdown fields.
    const submitCountdownPaste = () => {
      const html = countdownPasteText.trim();
      if (!html) {
        setCountdownPasteNote("Hãy dán HTML đã render của đồng hồ đếm ngược trước.");
        return;
      }
      const model = detectCountdown(html);
      if (!model) {
        setCountdownPasteNote(
          "Không tìm thấy đồng hồ đếm ngược trong HTML đã dán — kiểm tra lại đoạn HTML (cần phần HTML của timer).",
        );
        return;
      }
      onPatch(formFieldsFromCountdownModel(model));
      setCountdownPasteOpen(false);
      setCountdownPasteNote(
        `Đã cập nhật countdown từ HTML đã dán: Tier ${model.diagnostics.tier === "tier3_hydration_stub" ? 3 : 1}, độ tin cậy ${model.diagnostics.confidence}/100.`,
      );
    };
    const endMode = form.countdownEndMode ?? "unknown";
    return (
      <div className="space-y-3">
        {tier === 3 && (
          <div className="space-y-2">
            <CountdownDiagnosticCard model={countdownModelFromForm(form)} />
            <button
              type="button"
              aria-expanded={countdownPasteOpen}
              onClick={() => setCountdownPasteOpen((v) => !v)}
              className="w-full rounded-lg bg-[#b45309] px-3 py-2 text-xs font-semibold text-white"
            >
              Paste Rendered HTML
            </button>
            {countdownPasteOpen && (
              <div className="space-y-2">
                <textarea
                  aria-label="HTML đã render của đồng hồ đếm ngược"
                  value={countdownPasteText}
                  onChange={(e) => setCountdownPasteText(e.target.value)}
                  rows={7}
                  placeholder="Dán HTML đã render của timer — mở trang gốc trong trình duyệt của bạn, chuột phải vào đồng hồ đếm ngược → Inspect → copy phần tử (outerHTML) rồi dán vào đây."
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-2.5 py-2 font-mono text-[11px] leading-relaxed text-[var(--text)]"
                />
                <button
                  type="button"
                  onClick={submitCountdownPaste}
                  className="w-full rounded-lg bg-[var(--hover)] px-3 py-2 text-xs font-semibold text-white"
                >
                  Phân tích HTML đã dán
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => onPatch({ countdownRenderTier: 1 })}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold"
            >
              Tạo Tier 1 thủ công từ các ô dưới đây
            </button>
          </div>
        )}
        {countdownPasteNote && (
          <p className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">
            {countdownPasteNote}
          </p>
        )}
        {tier === 1 && countdownEndUncertain(form) && (
          <div className="space-y-2 rounded-lg border border-[#d97706] bg-[#fffbeb] px-3 py-2">
            <p className="text-xs font-bold uppercase tracking-wide text-[#92400e]">
              End time estimated — verify
            </p>
            <p className="text-xs leading-relaxed text-[#78350f]">
              Giờ kết thúc được suy ra ({form.countdownEndSource ?? "—"}),
              chưa chắc đúng. Kiểm tra các ô thời gian bên dưới rồi xác
              nhận.
            </p>
            <button
              type="button"
              onClick={() => onPatch({ countdownEndConfirmed: true })}
              className="w-full rounded-lg bg-[#b45309] px-3 py-2 text-xs font-semibold text-white"
            >
              Xác nhận giờ kết thúc
            </button>
          </div>
        )}
        <p className="text-xs leading-relaxed text-[var(--dim)]">
          Phát hiện: {form.countdownDetectionSource ?? "—"} · độ tin
          cậy {form.countdownDetectionConfidence ?? 0}/100 · cổng:{" "}
          {form.countdownGateStatus ?? "—"}
          {(form.countdownWarnings ?? []).length > 0
            ? ` · cảnh báo: ${(form.countdownWarnings ?? []).join(", ")}`
            : ""}
        </p>
        <PText
          label="Tiêu đề"
          value={form.countdownHeading ?? ""}
          onChange={(v) => onPatch({ countdownHeading: v })}
        />
        <PText
          label="Dòng phụ"
          value={form.countdownSubtext ?? ""}
          onChange={(v) => onPatch({ countdownSubtext: v })}
        />
        <PSegmented
          label="Bố cục"
          value={form.countdownLayout ?? "boxed_digits"}
          options={[
            { value: "boxed_digits", label: "Boxed" },
            { value: "inline_colon", label: "Inline :" },
            { value: "minimal_pill", label: "Pill" },
          ]}
          onChange={(v) => onPatch({ countdownLayout: v })}
        />
        <PText
          label="Dấu phân cách"
          value={form.countdownSeparator ?? ":"}
          onChange={(v) => onPatch({ countdownSeparator: v })}
        />
        <div className="space-y-2">
          <p className="text-xs font-semibold text-[var(--text)]">Units</p>
          {unitKinds.map(({ unit }) => {
            const cur = units.find((u) => u.unit === unit);
            return (
              <div key={unit} className="space-y-1.5">
                <PToggle
                  label={unit}
                  value={!!cur}
                  onChange={(v) => toggleUnit(unit, v)}
                />
                {cur && (
                  <PText
                    label={`Nhãn ${unit}`}
                    value={cur.label}
                    onChange={(v) => patchUnit(unit, v)}
                  />
                )}
              </div>
            );
          })}
        </div>
        <PSelect
          label="Chế độ kết thúc"
          value={endMode}
          options={[
            { value: "fixed_datetime", label: "Fixed datetime" },
            { value: "evergreen_duration", label: "Evergreen duration" },
            { value: "daily_reset", label: "Daily reset" },
          ]}
          onChange={(v) => onPatch({ countdownEndMode: v })}
        />
        {endMode === "fixed_datetime" && (
          <PField label="Thời điểm kết thúc">
            <input
              type="datetime-local"
              aria-label="Thời điểm kết thúc"
              className={pInputCls}
              value={(form.countdownEndIso ?? "").slice(0, 16)}
              onChange={(e) => onPatch({ countdownEndIso: e.target.value })}
            />
          </PField>
        )}
        {endMode === "evergreen_duration" && (
          <PText
            label="Thời lượng (phút)"
            value={String(
              Math.round((form.countdownDurationSec ?? 0) / 60),
            )}
            onChange={(v) =>
              onPatch({
                countdownDurationSec: Math.max(
                  0,
                  Math.round((Number(v) || 0) * 60),
                ),
              })
            }
          />
        )}
        {endMode === "daily_reset" && (
          <PText
            label="Giờ chốt mỗi ngày (HH:MM)"
            value={form.countdownDailyCutoff ?? ""}
            onChange={(v) => onPatch({ countdownDailyCutoff: v })}
            placeholder="23:59"
          />
        )}
        <PSelect
          label="Khi hết giờ"
          value={form.countdownExpiryAction ?? "show_zero"}
          options={[
            { value: "hide", label: "Ẩn đồng hồ" },
            { value: "show_zero", label: "Hiện 00" },
            { value: "show_message", label: "Hiện thông điệp" },
            { value: "restart", label: "Chạy lại từ đầu" },
          ]}
          onChange={(v) => onPatch({ countdownExpiryAction: v })}
        />
        {(form.countdownExpiryAction ?? "show_zero") === "show_message" && (
          <PText
            label="Thông điệp khi hết giờ"
            value={form.countdownExpiryMessage ?? ""}
            onChange={(v) => onPatch({ countdownExpiryMessage: v })}
          />
        )}
        <PColor
          label="Nền hộp"
          value={form.countdownBoxBg ?? ""}
          onChange={(v) => onPatch({ countdownBoxBg: v })}
        />
        <PColor
          label="Màu số"
          value={form.countdownDigitColor ?? ""}
          onChange={(v) => onPatch({ countdownDigitColor: v })}
        />
        <PColor
          label="Màu nhãn"
          value={form.countdownLabelColor ?? ""}
          onChange={(v) => onPatch({ countdownLabelColor: v })}
        />
        <PColor
          label="Màu tiêu đề"
          value={form.countdownHeadingColor ?? ""}
          onChange={(v) => onPatch({ countdownHeadingColor: v })}
        />
        <PColor
          label="Màu viền"
          value={form.countdownBorderColor ?? ""}
          onChange={(v) => onPatch({ countdownBorderColor: v })}
        />
        <PxSlider
          label="Bo góc"
          value={form.countdownRadius ?? 8}
          min={0}
          max={32}
          onChange={(n) => onPatch({ countdownRadius: n })}
        />
        <PText
          label="Dòng cam kết (nguyên văn trang mẫu)"
          value={form.urgencyText ?? ""}
          onChange={(v) => onPatch({ urgencyText: v })}
        />
        <PText
          label="Ghi chú HSA/FSA (để trống nếu trang không có)"
          value={form.hsaNote ?? ""}
          onChange={(v) => onPatch({ hsaNote: v })}
        />
      </div>
    );
  }

  function tiersEditor() {
    // Universal Bundle Cloning (client/src/modules/bundle): the
    // panel renders from the module's inspector schema — widget
    // controls (Accent color, Header text, badge style, radius)
    // then one 2-column field grid per tier. Every control writes
    // the form, so the canvas, the standalone export and the
    // Shopify custom-liquid block all stay in sync.
    const bundleData = bundleDataFromForm(form);
    const patchTierAt = (i: number, p: Partial<BundleTierForm>) =>
      onPatch({
        bundleTiers: form.bundleTiers.map((x, j) =>
          j === i ? { ...x, ...p } : x,
        ),
      });
    const tierFieldValue = (t: BundleTierForm, key: string): string =>
      key === "title" ? t.label : String(t[key as keyof BundleTierForm] ?? "");
    const tierFieldPatch = (key: string, v: string): Partial<BundleTierForm> =>
      key === "title" ? { label: v } : { [key]: v };
    const radiusField = BUNDLE_WIDGET_FIELDS.find((f) => f.key === "radiusPx");
    // Tier 3 recovery: the analysis flagged this bundle instead of
    // cloning it (blocked fetch, JS-only app widget, stateful
    // controls). The user pastes the widget's RENDERED HTML from
    // their own browser; the module re-runs detection locally on
    // the paste (detection_source "pasted_html" — no fetch, no JS)
    // and the resulting model patches ONLY the bundle fields.
    const submitBundlePaste = () => {
      const html = bundlePasteText.trim();
      if (!html) {
        setBundlePasteNote("Hãy dán HTML đã render của widget bundle trước.");
        return;
      }
      const model = analyzePastedBundleHtml(html, form.sourceUrl ?? "");
      if (!model) {
        setBundlePasteNote(
          "Không tìm thấy widget bundle trong HTML đã dán — kiểm tra lại đoạn HTML (cần phần HTML của khung chọn gói).",
        );
        return;
      }
      onPatch(bundleFormPatchFromModel(model));
      setBundlePasteOpen(false);
      setBundlePasteNote(
        model.tiers.length > 0
          ? `Đã nâng cấp bundle từ HTML đã dán: ${model.tiers.length} gói, Tier ${model.renderTier}, độ tin cậy ${model.detection_confidence}/100.`
          : "HTML đã dán vẫn chưa đọc được gói nào — chẩn đoán bundle đã được cập nhật theo lần phân tích này.",
      );
    };
    return (
      <div className="space-y-3">
        {(form.bundleRenderTier ?? 0) === 3 && (
          <div className="space-y-2">
            <BundleDiagnosticCard model={bundleDiagnosticModel(form)} />
            <button
              type="button"
              aria-expanded={bundlePasteOpen}
              onClick={() => setBundlePasteOpen((v) => !v)}
              className="w-full rounded-lg bg-[#b45309] px-3 py-2 text-xs font-semibold text-white"
            >
              Paste Rendered HTML
            </button>
            {bundlePasteOpen && (
              <div className="space-y-2">
                <textarea
                  aria-label="HTML đã render của widget bundle"
                  value={bundlePasteText}
                  onChange={(e) => setBundlePasteText(e.target.value)}
                  rows={7}
                  placeholder="Dán HTML đã render của widget bundle — mở trang gốc trong trình duyệt của bạn, chuột phải vào khung chọn gói → Inspect → copy phần tử (outerHTML) rồi dán vào đây."
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-2.5 py-2 font-mono text-[11px] leading-relaxed text-[var(--text)]"
                />
                <button
                  type="button"
                  onClick={submitBundlePaste}
                  className="w-full rounded-lg bg-[var(--hover)] px-3 py-2 text-xs font-semibold text-white"
                >
                  Phân tích HTML đã dán
                </button>
              </div>
            )}
          </div>
        )}
        {bundlePasteNote && (
          <p className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">
            {bundlePasteNote}
          </p>
        )}
        <p className="rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">
          Bundle được clone theo widget gốc (header, badge, giá từng
          gói, token CSS thật). Sửa ở đây đồng bộ trực tiếp lên canvas
          và bản xuất Shopify — 1 block custom-liquid độc lập. Chọn
          gói chỉ đổi trạng thái hiển thị; logic giá &amp; checkout
          được nối sau trên Shopify.
        </p>
        <PField label="Màu nhấn">
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Màu nhấn"
              className="h-9 w-14 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)]"
              value={normalizeHex(
                form.bundleAccent || bundleData.tokens.accent,
                UNKNOWN_ACCENT_HEX,
              )}
              onChange={(e) => onPatch({ bundleAccent: e.target.value })}
            />
            <input
              aria-label="Màu nhấn (hex)"
              className={`${pInputCls} flex-1`}
              value={form.bundleAccent ?? ""}
              placeholder={bundleData.tokens.accent}
              onChange={(e) => onPatch({ bundleAccent: e.target.value })}
            />
          </div>
        </PField>
        <PText
          label="Chữ đầu hộp"
          value={form.bundleHeader ?? ""}
          onChange={(v) => onPatch({ bundleHeader: v })}
        />
        <PSegmented
          label="Kiểu huy hiệu nổi bật"
          value={form.bundleBadgeStyle ?? bundleData.tokens.badgeStyle}
          options={
            BUNDLE_WIDGET_FIELDS.find((f) => f.key === "badgeStyle")
              ?.options ?? []
          }
          onChange={(v) =>
            onPatch({
              bundleBadgeStyle: v === "inline" ? "inline" : "floating",
            })
          }
        />
        <PField label="Bo góc">
          <div className="flex min-w-0 items-center gap-2">
            <input
              type="range"
              aria-label="Bo góc"
              min={radiusField?.min ?? 0}
              max={radiusField?.max ?? 24}
              step={1}
              value={form.bundleRadius ?? bundleData.tokens.radiusPx}
              onChange={(e) =>
                onPatch({ bundleRadius: Number(e.target.value) })
              }
              className="csp-range min-w-0 flex-1"
              style={{
                background: `linear-gradient(to right, #202223 ${(((form.bundleRadius ?? bundleData.tokens.radiusPx) - (radiusField?.min ?? 0)) / Math.max(1, (radiusField?.max ?? 24) - (radiusField?.min ?? 0))) * 100}%, #d2d5d9 ${(((form.bundleRadius ?? bundleData.tokens.radiusPx) - (radiusField?.min ?? 0)) / Math.max(1, (radiusField?.max ?? 24) - (radiusField?.min ?? 0))) * 100}%)`,
              }}
            />
            <span className="flex shrink-0 items-center gap-1">
              <input
                type="number"
                aria-label="Bo góc (px)"
                min={radiusField?.min ?? 0}
                max={radiusField?.max ?? 24}
                value={form.bundleRadius ?? bundleData.tokens.radiusPx}
                onChange={(e) =>
                  onPatch({ bundleRadius: Number(e.target.value) })
                }
                className="h-7 min-h-0 w-14 rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-1.5 text-xs text-[var(--text)]"
              />
              <span className="text-[11px] text-[var(--dim)]">px</span>
            </span>
          </div>
        </PField>
        {bundleTypographyGroup()}
        {form.bundleTiers.map((t, i) => (
          <ItemShell
            key={i}
            title={`Tier ${i + 1}${t.label ? ` — ${t.label}` : ""}`}
            onUp={() =>
              onPatch({ bundleTiers: moveItem(form.bundleTiers, i, -1) })
            }
            onDown={() =>
              onPatch({ bundleTiers: moveItem(form.bundleTiers, i, 1) })
            }
            onRemove={() =>
              onPatch({ bundleTiers: removeAt(form.bundleTiers, i) })
            }
          >
            <div className="grid grid-cols-2 gap-3">
              {BUNDLE_TIER_FIELDS.map((f) => (
                <PText
                  key={f.key}
                  label={f.label}
                  value={tierFieldValue(t, f.key)}
                  onChange={(v) => patchTierAt(i, tierFieldPatch(f.key, v))}
                />
              ))}
            </div>
            <PText
              label="Biến thể lồng nhau (cách nhau bằng dấu phẩy)"
              value={(t.nestedVariants ?? []).join(", ")}
              onChange={(v) =>
                patchTierAt(i, {
                  nestedVariants: v
                    .split(",")
                    .map((x) => x.trim())
                    .filter(Boolean),
                })
              }
            />
            <PToggle
              label="Gói chọn sẵn"
              value={t.selected === true}
              onChange={(v) =>
                onPatch({
                  bundleTiers: form.bundleTiers.map((x, j) => ({
                    ...x,
                    selected: v ? j === i : j === i ? false : x.selected,
                  })),
                })
              }
            />
          </ItemShell>
        ))}
        <AddRowBtn
          label="Thêm gói combo"
          onClick={() =>
            onPatch({
              bundleTiers: addItem(form.bundleTiers, {
                qty: "1",
                label: "",
                discountPct: "0",
                subtitle: "",
                discountBadge: "",
                highlightBadge: "",
                price: "",
                compareAtPrice: "",
                unitSuffix: "",
                giftBar: "",
                nestedVariants: [],
                selected: false,
              }),
            })
          }
        />
      </div>
    );
  }

  function benefitsEditor(withSize: boolean) {
    return (
      <div className="space-y-3">
        {form.benefits.map((b, i) => (
          <ItemShell
            key={i}
            title={`Lợi ích ${i + 1}`}
            onUp={() => onPatch({ benefits: moveItem(form.benefits, i, -1) })}
            onDown={() => onPatch({ benefits: moveItem(form.benefits, i, 1) })}
            onRemove={() => onPatch({ benefits: removeAt(form.benefits, i) })}
          >
            <PArea
              label="Nội dung lợi ích"
              value={b.text}
              rows={2}
              onChange={(v) =>
                onPatch({
                  benefits: form.benefits.map((x, j) =>
                    j === i ? { ...x, text: v } : x,
                  ),
                })
              }
            />
            <IconField
              label="Icon của lợi ích"
              slot={b}
              images={form.images}
              onChange={(s) =>
                onPatch({
                  benefits: form.benefits.map((x, j) =>
                    j === i ? { ...x, ...s } : x,
                  ),
                })
              }
            />
          </ItemShell>
        ))}
        <AddRowBtn
          label="Thêm lợi ích"
          onClick={() =>
            onPatch({ benefits: addItem(form.benefits, benefitItem()) })
          }
        />
        {withSize && (
          <SizePair
            label="Cỡ chữ lợi ích"
            desktop={form.benefitsTextPxDesktop ?? 15}
            mobile={form.benefitsTextPxMobile ?? 15}
            onChange={({ desktop, mobile }) =>
              onPatch({
                benefitsTextPxDesktop: desktop,
                benefitsTextPxMobile: mobile,
              })
            }
          />
        )}
      </div>
    );
  }

  function colorsEditor() {
    return (
      <div className="space-y-3">
        <PText
          label="Nhãn phía trên dãy màu (nguyên văn trang mẫu)"
          value={form.colorLabel ?? ""}
          placeholder="COLOR"
          onChange={(v) => onPatch({ colorLabel: v })}
        />
        {form.colors.map((c, i) => (
          <div
            key={i}
            className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5"
          >
            <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label={`Chọn màu cho ${c.name || `màu ${i + 1}`}`}
              className="h-10 w-11 shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface-alt)]"
              value={normalizeHex(c.hex, hexForColorName(c.name))}
              onChange={(e) =>
                onPatch({
                  colors: form.colors.map((x, j) =>
                    j === i ? { ...x, hex: e.target.value } : x,
                  ),
                })
              }
            />
            <input
              aria-label={`Tên màu ${i + 1}`}
              className={pInputCls}
              value={c.name}
              placeholder="Orange"
              onChange={(e) =>
                onPatch({
                  colors: form.colors.map((x, j) =>
                    j === i
                      ? {
                          ...x,
                          name: e.target.value,
                          // Renaming re-derives the swatch kind from
                          // the new name (plain colour → solid disc,
                          // pattern/theme name → photo disc); the
                          // select below can override it afterwards.
                          swatch: swatchTypeForColorName(e.target.value),
                        }
                      : x,
                  ),
                })
              }
            />
            <input
              aria-label={`Mã hex màu ${i + 1}`}
              className={`${pRowInputCls} w-[96px] shrink-0 px-2`}
              value={c.hex}
              onChange={(e) =>
                onPatch({
                  colors: form.colors.map((x, j) =>
                    j === i ? { ...x, hex: e.target.value } : x,
                  ),
                })
              }
              onBlur={(e) =>
                onPatch({
                  colors: form.colors.map((x, j) =>
                    j === i
                      ? {
                          ...x,
                          hex: normalizeHex(
                            e.target.value,
                            hexForColorName(x.name),
                          ),
                        }
                      : x,
                  ),
                })
              }
            />
            <button
              type="button"
              aria-label={`Xoá màu ${i + 1}`}
              onClick={() => onPatch({ colors: removeAt(form.colors, i) })}
              className="flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-lg leading-none text-[var(--dim)] transition hover:border-[var(--danger)] hover:text-[var(--danger)]"
            >
              ×
            </button>
            </div>
            <div className="flex items-center gap-2 pl-[52px]">
              <label
                className="text-xs text-[var(--dim)]"
                htmlFor={`swatch-kind-${i}`}
              >
                Ô tròn trên trang:
              </label>
              <select
                id={`swatch-kind-${i}`}
                aria-label={`Kiểu ô tròn màu ${i + 1}`}
                className={`${pRowInputCls} w-auto shrink-0 px-2`}
                value={colorSwatchType(c)}
                onChange={(e) =>
                  onPatch({
                    colors: form.colors.map((x, j) =>
                      j === i
                        ? {
                            ...x,
                            swatch:
                              e.target.value === "image"
                                ? "image"
                                : "color",
                          }
                        : x,
                    ),
                  })
                }
              >
                <option value="color">Màu trơn (hex)</option>
                <option value="image">Ảnh của màu đó</option>
              </select>
            </div>
          </div>
        ))}
        <AddRowBtn
          label="Thêm màu"
          onClick={() =>
            onPatch({
              colors: addItem(form.colors, { name: "", hex: "#CCCCCC" }),
            })
          }
        />
        <p className="text-xs leading-relaxed text-[var(--dim)]">
          Giống trang mẫu: màu trơn (Orange, Black, Grey…) hiện ô tròn
          màu hex đặc; màu họa tiết/chủ đề (họa tiết in, màu theo dịp lễ…)
          hiện ảnh sản phẩm của chính màu đó trong ô tròn. Bấm ô màu
          trên trang thì gallery nhảy tới ảnh của màu đó.
        </p>
      </div>
    );
  }


  function faqFields(idx: number) {
    const f = form.faqs[idx];
    if (!f) return null;
    return (
      <>
        <PText
          label="Câu hỏi"
          value={f.q}
          onChange={(v) =>
            onPatch({
              faqs: form.faqs.map((x, j) => (j === idx ? { ...x, q: v } : x)),
            })
          }
        />
        <PArea
          label="Câu trả lời"
          value={f.a}
          rows={4}
          onChange={(v) =>
            onPatch({
              faqs: form.faqs.map((x, j) => (j === idx ? { ...x, a: v } : x)),
            })
          }
        />
        <IconField
          label="Icon của câu hỏi"
          slot={f}
          images={form.images}
          onChange={(s) =>
            onPatch({
              faqs: form.faqs.map((x, j) =>
                j === idx ? { ...x, ...s } : x,
              ),
            })
          }
        />
      </>
    );
  }

  // --- the panel body for the current selection ----------------------
  function panelBody(): ReactNode {
    if (!sel) {
      // UI Round P5: no defensive guidance paragraphs here — the
      // panel's empty state is the icon + one sentence rendered
      // by the inspector shell; this body stays empty.
      return null;
    }

    // Heading sub-section (every module): the heading's own text,
    // sizes, colours, alignment and its top/bottom spacing.
    if (selBlock === "heading") {
      const hid = selModule;
      const st = moduleStyleFor(form, hid);
      const patchStyle = (p: Partial<ModuleStyle>) =>
        onPatch({
          moduleStyles: { ...form.moduleStyles, [hid]: { ...st, ...p } },
        });
      return (
        <div className="space-y-4">
          <PText
            label="Chữ tiêu đề"
            value={form.moduleHeadings?.[hid] ?? ""}
            placeholder={headingTextFor(form, hid) || "(module này không có tiêu đề riêng)"}
            onChange={(v) =>
              onPatch({
                moduleHeadings: { ...form.moduleHeadings, [hid]: v },
              })
            }
          />
          {headingSizes(hid)}
          <PanelGroup title="Căn lề tiêu đề">
            <div className="flex gap-1.5" role="group" aria-label="Căn lề tiêu đề">
              {(
                [
                  ["left", "Trái"],
                  ["center", "Giữa"],
                  ["right", "Phải"],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={st.align === v}
                  onClick={() => patchStyle({ align: v })}
                  className={`flex-1 rounded-lg border px-2 py-1.5 text-sm font-semibold transition ${
                    st.align === v
                      ? "border-[#202223] bg-[var(--hover)] text-white"
                      : "border-[var(--border)] hover:border-[var(--accent)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </PanelGroup>
          <PanelGroup title="Khoảng cách của tiêu đề">
            <div className="space-y-2">
              <PxSlider
                label="Cách phía trên"
                value={st.headPadTop ?? 0}
                min={0}
                max={96}
                onChange={(n) => patchStyle({ headPadTop: n })}
              />
              <PxSlider
                label="Cách phía dưới"
                value={st.headPadBottom ?? 14}
                min={0}
                max={96}
                onChange={(n) => patchStyle({ headPadBottom: n })}
              />
            </div>
          </PanelGroup>
        </div>
      );
    }

    // The Gallery section's media block (Media Slider): the panel
    // is ONLY the block's {% schema %} from the fixed library
    // (blocks/_product-media-gallery.liquid), rendered by the
    // schema-driven inspector. The legacy hardcoded form that used
    // to stack above it (Image fit / thumbnails toggle / a second
    // corner-radius slider / the dots-only note) is GONE — those
    // were duplicates of the schema's media_fit / pagination /
    // media_radius settings, and the duplicates were the dead
    // controls the user caught (global cleanup, 2026-11-27).
    if (selModule === "gallery" && selBlock === "media") {
      return <div className="space-y-4">{libraryGroups("gallery")}</div>;
    }

    // Product Details sub-blocks
    if (selModule === "details" && selBlock) {
      // The "Details" group node is the buy-box SECTION container:
      // its panel is the section's own {% schema %}
      // (sections/product-information.liquid) from the fixed
      // library — Layout + Padding groups with the section's one
      // visible_if (Limit product details width follows Equal
      // columns), rendered by the schema-driven inspector.
      if (selBlock === "group") {
        return (
          <div className="space-y-4">
            {libraryGroups("product_information")}
          </div>
        );
      }
      // One bundle tier card — only that tier's own fields.
      if (selBlock.startsWith("tier-")) {
        const idx = Number(selBlock.slice(5));
        const tier = form.bundleTiers[idx];
        if (!tier) {
          return (
            <p className="text-sm text-[var(--dim)]">
              Gói combo này không còn tồn tại.
            </p>
          );
        }
        const patchTier = (p: Partial<(typeof tier)>) =>
          onPatch({
            bundleTiers: form.bundleTiers.map((x, j) =>
              j === idx ? { ...x, ...p } : x,
            ),
          });
        return (
          <div className="space-y-4">
            <p className="rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">
              Gói này là một phần của widget bundle clone theo trang
              gốc — sửa ở đây đồng bộ trực tiếp lên canvas và bản
              xuất Shopify.
            </p>
            <div className="grid grid-cols-2 gap-3">
              {BUNDLE_TIER_FIELDS.map((f) => (
                <PText
                  key={f.key}
                  label={f.label}
                  value={
                    f.key === "title"
                      ? tier.label
                      : String(tier[f.key as keyof typeof tier] ?? "")
                  }
                  onChange={(v) =>
                    patchTier(
                      f.key === "title"
                        ? { label: v }
                        : { [f.key]: v },
                    )
                  }
                />
              ))}
            </div>
            <PText
              label="Biến thể lồng nhau (cách nhau bằng dấu phẩy)"
              value={(tier.nestedVariants ?? []).join(", ")}
              onChange={(v) =>
                patchTier({
                  nestedVariants: v
                    .split(",")
                    .map((x) => x.trim())
                    .filter(Boolean),
                })
              }
            />
            <PToggle
              label="Gói chọn sẵn"
              value={tier.selected === true}
              onChange={(v) =>
                onPatch({
                  bundleTiers: form.bundleTiers.map((x, j) => ({
                    ...x,
                    selected: v ? j === idx : j === idx ? false : x.selected,
                  })),
                })
              }
            />
            {bundleTypographyGroup()}
            <div className="flex flex-wrap gap-2 border-t border-[var(--border)] pt-4">
              <button
                type="button"
                disabled={idx === 0}
                onClick={() =>
                  onPatch({
                    bundleTiers: moveItem(form.bundleTiers, idx, -1),
                  })
                }
                className={btnCls}
              >
                ↑ Lên
              </button>
              <button
                type="button"
                disabled={idx === form.bundleTiers.length - 1}
                onClick={() =>
                  onPatch({
                    bundleTiers: moveItem(form.bundleTiers, idx, 1),
                  })
                }
                className={btnCls}
              >
                ↓ Xuống
              </button>
              <button
                type="button"
                onClick={() => {
                  onPatch({ bundleTiers: removeAt(form.bundleTiers, idx) });
                  setSel("details:bundle");
                }}
                className="rounded-lg border border-[var(--danger)] px-3 py-2 text-sm font-semibold text-[var(--danger)] transition hover:bg-[#2a0d0d]"
              >
                Xoá gói này
              </button>
            </div>
          </div>
        );
      }
      switch (selBlock) {
        case "title":
          // The Product title block (Workstream A): the ad-hoc form
          // (name + tagline + font sizes + colour) is GONE. Content
          // is the product name itself; everything else is the
          // standard frame from blocks/product-title.liquid —
          // Layout (Width / Max width / Alignment) · Typography
          // (Preset) · Appearance (Text color / Background) ·
          // Padding — rendered by the schema-driven inspector and
          // consumed live by the canvas.
          return (
            <div className="space-y-4">
              <PanelGroup title="Nội dung">
                <PText
                  label="Product name"
                  value={form.productName}
                  onChange={(v) => onPatch({ productName: v })}
                />
              </PanelGroup>
              {libraryGroups("details:title")}
            </div>
          );
        case "text":
          // The short description as its own standard Text block
          // (blocks/text.liquid): Content (the text itself, bound
          // to form.tagline by the inspector) + the same shared
          // Layout / Typography / Appearance / Padding frame.
          return (
            <div className="space-y-4">{libraryGroups("details:text")}</div>
          );
        case "price":
          return (
            <div className="space-y-4">
              <PanelGroup title="Nội dung">{priceFields()}</PanelGroup>
              {libraryGroups("details:price")}
            </div>
          );
        case "colors":
          return colorsEditor();
        case "sizes":
          // Variant picker data: a LIST of options — one row per
          // size, each row addable / removable / reorderable. (The
          // old comma-joined textarea is gone; the canvas renders
          // this list as the even pill grid.)
          return (
            <div className="space-y-4">
              <PText
                label="Nhãn phía trên dãy size (nguyên văn trang mẫu)"
                value={form.sizeLabel ?? ""}
                placeholder="SHOE SIZE"
                onChange={(v) => onPatch({ sizeLabel: v })}
              />
              <div>
                <span className={pLabelCls}>
                  Size — mỗi size một dòng
                </span>
                <div className="space-y-2">
                  {form.sizes.map((s, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <input
                        aria-label={`Ô size ${i + 1}`}
                        className={`${pInputCls} min-w-0 flex-1`}
                        value={s}
                        onChange={(e) =>
                          onPatch({
                            sizes: form.sizes.map((x, j) =>
                              j === i ? e.target.value : x,
                            ),
                          })
                        }
                      />
                      <button
                        type="button"
                        aria-label={`Đưa size ${s || i + 1} lên`}
                        onClick={() =>
                          onPatch({ sizes: moveItem(form.sizes, i, -1) })
                        }
                        className="flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border)] text-sm"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label={`Đưa size ${s || i + 1} xuống`}
                        onClick={() =>
                          onPatch({ sizes: moveItem(form.sizes, i, 1) })
                        }
                        className="flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border)] text-sm"
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        aria-label={`Xoá size ${s || i + 1}`}
                        onClick={() =>
                          onPatch({ sizes: removeAt(form.sizes, i) })
                        }
                        className="flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border)] text-sm text-[var(--danger)]"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  aria-label="Thêm size"
                  onClick={() => onPatch({ sizes: addItem(form.sizes, "") })}
                  className="mt-2 text-[13px] font-semibold text-[var(--accent-strong)]"
                >
                  ⊕ Thêm size
                </button>
              </div>
              <p className="truncate text-xs text-[var(--dim)]">
                Bấm thử các ô size trên trang để kiểm tra trạng thái chọn.
              </p>
            </div>
          );
        case "sizechart": {
          // The size-chart popup block: trigger wording + the
          // dialog's heading and conversion table, all editable —
          // the analyzer fills them from the source page; here the
          // user can correct any cell, add/remove rows and columns,
          // or swap the table for a chart image.
          const scColumns = form.sizeChartColumns ?? [];
          const scRows = form.sizeChartRows ?? [];
          const setCell = (r: number, c: number, v: string) =>
            onPatch({
              sizeChartRows: scRows.map((row, ri) =>
                ri === r ? row.map((cell, ci) => (ci === c ? v : cell)) : row,
              ),
            });
          return (
            <div className="space-y-4">
              <PText
                label="Chữ trên nút mở bảng size (nguyên văn trang mẫu)"
                value={form.sizeChartLabel ?? ""}
                placeholder="SIZE CHART"
                onChange={(v) => onPatch({ sizeChartLabel: v })}
              />
              <PText
                label="Icon trên nút (tên Material icon)"
                value={form.sizeChartIcon ?? ""}
                placeholder="straighten"
                onChange={(v) => onPatch({ sizeChartIcon: v })}
              />
              <PText
                label="Tiêu đề trong hộp thoại bảng size"
                value={form.sizeChartTitle ?? ""}
                placeholder="Shoe Sizing Chart"
                onChange={(v) => onPatch({ sizeChartTitle: v })}
              />
              <PText
                label="Ảnh bảng size (chỉ khi không dùng bảng chữ)"
                value={form.sizeChartImage ?? ""}
                placeholder="https://…"
                onChange={(v) => onPatch({ sizeChartImage: v })}
              />
              <div>
                <span className={pLabelCls}>Hàng tiêu đề của bảng</span>
                <div className="flex flex-wrap gap-1.5">
                  {scColumns.map((c, ci) => (
                    <input
                      key={ci}
                      aria-label={`Cột ${ci + 1}`}
                      className={`${pInputCls} min-w-0 flex-1`}
                      value={c}
                      onChange={(e) =>
                        onPatch({
                          sizeChartColumns: scColumns.map((x, j) =>
                            j === ci ? e.target.value : x,
                          ),
                        })
                      }
                    />
                  ))}
                </div>
                <div className="mt-2 flex gap-3">
                  <button
                    type="button"
                    aria-label="Thêm cột"
                    onClick={() =>
                      onPatch({
                        sizeChartColumns: [...scColumns, ""],
                        sizeChartRows: scRows.map((r) => [...r, ""]),
                      })
                    }
                    className="text-[13px] font-semibold text-[var(--accent-strong)]"
                  >
                    ⊕ Thêm cột
                  </button>
                  {scColumns.length > 0 && (
                    <button
                      type="button"
                      aria-label="Xoá cột cuối"
                      onClick={() =>
                        onPatch({
                          sizeChartColumns: scColumns.slice(0, -1),
                          sizeChartRows: scRows.map((r) => r.slice(0, -1)),
                        })
                      }
                      className="text-[13px] font-semibold text-[var(--danger)]"
                    >
                      Xoá cột cuối
                    </button>
                  )}
                </div>
              </div>
              <div>
                <span className={pLabelCls}>Các dòng quy đổi size</span>
                <div className="space-y-1.5">
                  {scRows.map((row, ri) => (
                    <div key={ri} className="flex items-center gap-1.5">
                      {row.map((cell, ci) => (
                        <input
                          key={ci}
                          aria-label={`Dòng ${ri + 1} cột ${ci + 1}`}
                          className={`${pInputCls} min-w-0 flex-1 px-1.5 text-center`}
                          value={cell}
                          onChange={(e) => setCell(ri, ci, e.target.value)}
                        />
                      ))}
                      <button
                        type="button"
                        aria-label={`Xoá dòng ${ri + 1}`}
                        onClick={() =>
                          onPatch({ sizeChartRows: removeAt(scRows, ri) })
                        }
                        className="flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border)] text-sm text-[var(--danger)]"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  aria-label="Thêm dòng"
                  onClick={() =>
                    onPatch({
                      sizeChartRows: [
                        ...scRows,
                        Array.from({ length: Math.max(scColumns.length, 1) }, () => ""),
                      ],
                    })
                  }
                  className="mt-2 text-[13px] font-semibold text-[var(--accent-strong)]"
                >
                  ⊕ Thêm dòng
                </button>
              </div>
              <div>
                <span className={pLabelCls}>
                  Footnote notes under the table (one per line)
                </span>
                <div className="space-y-2">
                  {(form.sizeChartNotes ?? []).map((n, ni) => (
                    <div key={ni} className="flex items-start gap-2">
                      <textarea
                        aria-label={`Ghi chú bảng size ${ni + 1}`}
                        rows={2}
                        className={`${pInputCls} min-w-0 flex-1`}
                        value={n}
                        onChange={(e) =>
                          onPatch({
                            sizeChartNotes: (form.sizeChartNotes ?? []).map(
                              (x, j) => (j === ni ? e.target.value : x),
                            ),
                          })
                        }
                      />
                      <button
                        type="button"
                        aria-label={`Xoá ghi chú ${ni + 1}`}
                        onClick={() =>
                          onPatch({
                            sizeChartNotes: removeAt(
                              form.sizeChartNotes ?? [],
                              ni,
                            ),
                          })
                        }
                        className="flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border)] text-sm text-[var(--danger)]"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  aria-label="Thêm ghi chú bảng size"
                  onClick={() =>
                    onPatch({
                      sizeChartNotes: [
                        ...(form.sizeChartNotes ?? []),
                        "",
                      ],
                    })
                  }
                  className="mt-2 text-[13px] font-semibold text-[var(--accent-strong)]"
                >
                  ⊕ Add note
                </button>
              </div>
              <p className="text-xs leading-relaxed text-[var(--dim)]">
                Bấm thử nút bảng size trên trang: hộp thoại mở ra với
                đúng bảng này, bấm × hoặc nền mờ để đóng.
              </p>
            </div>
          );
        }
        case "bundle":
          return tiersEditor();
        case "benefits":
          return benefitsEditor(true);
        case "cta":
          return (
            <div className="space-y-4">
              <PText
                label="Chữ trên nút (nguyên văn trang mẫu)"
                value={form.addToCartText ?? ""}
                placeholder="Add to Cart"
                onChange={(v) => onPatch({ addToCartText: v })}
              />
              <p className="text-sm leading-relaxed text-[var(--dim)]">
                Nút luôn hiện đúng chữ ở trên (“
                {pageLabels(form).addToCart}”) ở mọi trạng thái —
                không đổi theo size, không kèm giá bán (giá nằm ở
                block Giá). Khách chọn size ở block Size phía trên.
                Màu nút là màu nhấn của thương hiệu:
              </p>
              <PField label="Màu nút (màu nhấn)">
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label="Chọn màu nút thêm vào giỏ"
                    className="h-9 w-14 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)]"
                    value={normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX)}
                    onChange={(e) => onPatch({ accentHex: e.target.value })}
                  />
                  <input
                    aria-label="Mã hex màu nút"
                    className={`${pInputCls} flex-1`}
                    value={form.accentHex}
                    onChange={(e) => onPatch({ accentHex: e.target.value })}
                  />
                </div>
              </PField>
            </div>
          );
        case "rating":
          return (
            <div className="space-y-4">
              <PText
                label="Dòng đánh giá sao (nguyên văn trang mẫu)"
                value={form.ratingText ?? ""}
                placeholder="Excellent 4.8 | 88,552 Reviews"
                onChange={(v) => onPatch({ ratingText: v })}
              />
              <p className="text-xs leading-relaxed text-[var(--dim)]">
                Dòng này đứng trên tiêu đề sản phẩm trong cột chi tiết —
                số sao tự suy từ số đầu tiên trong dòng chữ.
              </p>
            </div>
          );
        case "trust":
          return (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed text-[var(--dim)]">
                Hàng icon tin cậy ở cuối cột mua (icon trên, nhãn dưới).
                Để trống thì clone không hiện hàng này — không mượn mặc
                định của trang khác.
              </p>
              {(form.trustItems ?? []).map((t, i) => (
                <ItemShell
                  key={i}
                  title={`Mục ${i + 1}${t.label ? ` — ${t.label}` : ""}`}
                  onUp={() =>
                    onPatch({
                      trustItems: moveItem((form.trustItems ?? []), i, -1),
                    })
                  }
                  onDown={() =>
                    onPatch({
                      trustItems: moveItem((form.trustItems ?? []), i, 1),
                    })
                  }
                  onRemove={() =>
                    onPatch({
                      trustItems: removeAt((form.trustItems ?? []), i),
                    })
                  }
                >
                  <IconField
                    label="Icon của mục"
                    slot={{ icon: t.icon, iconImage: "", iconWidth: 34 }}
                    images={form.images}
                    onChange={(slot) =>
                      onPatch({
                        trustItems: (form.trustItems ?? []).map((x, j) =>
                          j === i ? { ...x, icon: slot.icon } : x,
                        ),
                      })
                    }
                  />
                  <PText
                    label="Nhãn dưới icon"
                    value={t.label}
                    onChange={(v) =>
                      onPatch({
                        trustItems: (form.trustItems ?? []).map((x, j) =>
                          j === i ? { ...x, label: v } : x,
                        ),
                      })
                    }
                  />
                </ItemShell>
              ))}
              <AddRowBtn
                label="Thêm mục tin cậy"
                onClick={() =>
                  onPatch({
                    trustItems: addItem((form.trustItems ?? []), {
                      icon: "check_circle",
                      label: "",
                    }),
                  })
                }
              />
            </div>
          );
        // NO "description" case: the description-bullet block was
        // removed from the block model entirely (user ruling
        // 2026-11-26) — it has no tree node, no panel, and renders
        // nowhere; the raw bullets stay in the form's data only.
        default:
          break;
      }
    }

    // One FAQ row
    if (selModule === "faq" && selBlock?.startsWith("row-")) {
      const idx = Number(selBlock.slice(4));
      if (!form.faqs[idx]) {
        return (
          <p className="text-sm text-[var(--dim)]">
            Hàng FAQ này không còn tồn tại.
          </p>
        );
      }
      return (
        <div className="space-y-4">
          {faqFields(idx)}
          <div className="flex flex-wrap gap-2 border-t border-[var(--border)] pt-4">
            <button
              type="button"
              onClick={() => setSel("faq")}
              className={btnCls}
            >
              Sửa toàn bộ danh sách FAQ
            </button>
            <button
              type="button"
              onClick={() => {
                onPatch({ faqs: removeAt(form.faqs, idx) });
                setSel("faq");
              }}
              className="rounded-lg border border-[var(--danger)] px-3 py-2 text-sm font-semibold text-[var(--danger)] transition hover:bg-[#2a0d0d]"
            >
              Xoá câu hỏi này
            </button>
          </div>
        </div>
      );
    }

    // Title / Text blocks of the split modules: the panel
    // shows ONLY that block's own field (same component, label and
    // patch as in the module's full panel — no headingSizes, no
    // other fields).
    if (TITLE_TEXT_MODULES.includes(selModule) && selBlock === "title") {
      switch (selModule) {
        case "ebook":
          return (
            <div className="space-y-4">
              <PText
                label="Tên eBook"
                value={form.ebookTitle}
                onChange={(v) => onPatch({ ebookTitle: v })}
              />
            </div>
          );
        case "upsell":
          return (
            <div className="space-y-4">
              <PText
                label="Tiêu đề thẻ bán chéo (nguyên văn trang mẫu)"
                value={form.upsellTitle ?? ""}
                onChange={(v) => onPatch({ upsellTitle: v })}
              />
            </div>
          );
        case "cta":
          return (
            <div className="space-y-4">
              <PText
                label="Headline chốt trang"
                value={form.ctaHeadline}
                onChange={(v) => onPatch({ ctaHeadline: v })}
              />
            </div>
          );
        case "expert":
          return (
            <div className="space-y-4">
              <PText
                label="Tiêu đề phụ (giữa ảnh và trích dẫn)"
                value={form.expertSubheading ?? ""}
                onChange={(v) => onPatch({ expertSubheading: v })}
              />
            </div>
          );
        case "intro":
          return (
            <div className="space-y-4">
              <PText
                label="Tiêu đề mở đầu (nguyên văn trang mẫu)"
                value={form.introHeading ?? ""}
                onChange={(v) => onPatch({ introHeading: v })}
              />
              <p className="text-xs leading-relaxed text-[var(--dim)]">
                Để trống thì trang dùng dòng tiêu đề dự phòng (tagline)
                như cũ.
              </p>
            </div>
          );
        default:
          break;
      }
    }
    if (TITLE_TEXT_MODULES.includes(selModule) && selBlock === "text") {
      switch (selModule) {
        case "ebook":
          return (
            <div className="space-y-4">
              <PArea
                label="Mô tả eBook"
                value={form.ebookText}
                rows={3}
                onChange={(v) => onPatch({ ebookText: v })}
              />
            </div>
          );
        case "upsell":
          return (
            <div className="space-y-4">
              <PArea
                label="Mô tả thẻ"
                value={form.upsellText ?? ""}
                rows={2}
                onChange={(v) => onPatch({ upsellText: v })}
              />
            </div>
          );
        case "cta":
          return (
            <div className="space-y-4">
              <PArea
                label="Dòng phụ dưới headline"
                value={form.ctaSubtext}
                rows={3}
                onChange={(v) => onPatch({ ctaSubtext: v })}
              />
            </div>
          );
        case "expert":
          return (
            <div className="space-y-4">
              <PArea
                label="Trích dẫn"
                value={form.expertQuote}
                rows={4}
                onChange={(v) => onPatch({ expertQuote: v })}
              />
            </div>
          );
        case "intro":
          return (
            <div className="space-y-4">
              <PArea
                label="Đoạn mô tả dưới tiêu đề"
                value={form.introText ?? ""}
                rows={3}
                onChange={(v) => onPatch({ introText: v })}
              />
            </div>
          );
        default:
          break;
      }
    }

    // Whole modules
    switch (selModule) {
      case "gallery":
        // Same single source as the Media Slider block panel: the
        // gallery {% schema %} only — no legacy form above it.
        return <div className="space-y-4">{libraryGroups("gallery")}</div>;
      case "product_details":
        // The Product Details panel IS the block's {% schema %},
        // rendered by the schema-driven inspector (Việc 2): the
        // fixed library definition from the user's own theme
        // (blocks/_product-details.liquid) with locale-resolved
        // labels and live visible_if rows. The block's CONTENT
        // (title, price, variants, tiers…) stays in its child
        // blocks' own panels, exactly like Shopify splits section
        // settings from block content.
        return <div className="space-y-4">{libraryGroups("product_details")}</div>;
      case "trust_marquee":
        return (
          <div className="space-y-4">
            <PText
              label="Số ngày bảo hành hoàn tiền"
              value={form.guaranteeDays}
              onChange={(v) => onPatch({ guaranteeDays: v })}
            />
            <PArea
              label="Ghi chú giao hàng (cũng hiện trong dải chữ chạy)"
              value={form.shippingNote}
              rows={2}
              onChange={(v) => onPatch({ shippingNote: v })}
            />
            <p className="text-xs leading-relaxed text-[var(--dim)]">
              Dải chữ chạy gồm: bảo hành hoàn tiền, ghi chú giao hàng,
              “Secure Checkout” và số liệu đầu tiên của module Số liệu.
            </p>
          </div>
        );
      case "intro":
        return (
          <div className="space-y-4">
            <PArea
              label="Tiêu đề giới thiệu (dòng mô tả ngắn)"
              value={form.tagline}
              rows={3}
              onChange={(v) => onPatch({ tagline: v })}
            />
            <div>
              <span className={pLabelCls}>
                Media mở đầu (ảnh hoặc video dưới tiêu đề)
              </span>
              <ImagePicker
                label="Giới thiệu: Ảnh/Video mở đầu"
                value={form.introImage}
                images={form.images}
                onChange={(v) => onPatch({ introImage: v })}
              />
              <p className="mt-1 text-xs text-[var(--dim)]">
                Để trống thì module dùng video đã trích từ trang mẫu.
              </p>
            </div>
            <div>
              <span className={pLabelCls}>
                GIF cho khung media (dán link hoặc tải file .gif)
              </span>
              <ImagePicker
                label="Giới thiệu: GIF mở đầu"
                value={form.introGif ?? ""}
                images={form.images}
                onChange={(v) => onPatch({ introGif: v })}
              />
              <p className="mt-1 text-xs text-[var(--dim)]">
                Có GIF thì khung media hiện ảnh GIF động này thay cho
                video/ảnh trên mọi bề mặt (canvas, xem trước, file
                xuất). Xoá GIF để quay lại dùng video.
              </p>
            </div>
            <PText
              label="Link video MP4 (dán vào đây nếu media là video)"
              value={
                isVideoMediaUrl(form.introImage.trim())
                  ? form.introImage
                  : ""
              }
              onChange={(v) => onPatch({ introImage: v })}
            />
            {isVideoMediaUrl(form.introImage.trim()) && (
              <div>
                <span className={pLabelCls}>Poster cho video</span>
                <ImagePicker
                  label="Giới thiệu: Poster video"
                  value={form.introPoster ?? ""}
                  images={form.images}
                  onChange={(v) => onPatch({ introPoster: v })}
                />
              </div>
            )}
            {headingSizes("intro")}
          </div>
        );
      case "difference":
        return (
          <div className="space-y-4">
            <div>
              <span className={pLabelCls}>Ảnh Before</span>
              <ImagePicker
                label="Khác biệt: Ảnh Before"
                value={form.beforeImage}
                images={form.images}
                onChange={(v) => onPatch({ beforeImage: v })}
              />
            </div>
            <div>
              <span className={pLabelCls}>Ảnh After</span>
              <ImagePicker
                label="Khác biệt: Ảnh After"
                value={form.afterImage}
                images={form.images}
                onChange={(v) => onPatch({ afterImage: v })}
              />
            </div>
            <p className="text-xs leading-relaxed text-[var(--dim)]">
              Để trống cả hai thì slider tự lấy cặp ảnh Before/After của
              chính trang mẫu (cặp Left/Right trong ảnh trang, nếu có);
              kéo thử tay cầm ◀ ▶ trên trang để kiểm tra.
            </p>
            {headingSizes("difference")}
          </div>
        );
      case "features":
        return (
          <div className="space-y-3">
            {form.features.map((f, i) => (
              <ItemShell
                key={i}
                title={`Tính năng ${i + 1}${f.title ? ` — ${f.title}` : ""}`}
                onUp={() =>
                  onPatch({ features: moveItem(form.features, i, -1) })
                }
                onDown={() =>
                  onPatch({ features: moveItem(form.features, i, 1) })
                }
                onRemove={() =>
                  onPatch({ features: removeAt(form.features, i) })
                }
              >
                <PText
                  label="Tiêu đề tính năng"
                  value={f.title}
                  onChange={(v) =>
                    onPatch({
                      features: form.features.map((x, j) =>
                        j === i ? { ...x, title: v } : x,
                      ),
                    })
                  }
                />
                <PArea
                  label="Mô tả"
                  value={f.text}
                  rows={3}
                  onChange={(v) =>
                    onPatch({
                      features: form.features.map((x, j) =>
                        j === i ? { ...x, text: v } : x,
                      ),
                    })
                  }
                />
                <div>
                  <span className={pLabelCls}>Ảnh thẻ tính năng</span>
                  <ImagePicker
                    label={`Tính năng: ${f.title || `Tính năng ${i + 1}`}`}
                    value={f.image}
                    images={form.images}
                    onChange={(v) =>
                      onPatch({
                        features: form.features.map((x, j) =>
                          j === i ? { ...x, image: v } : x,
                        ),
                      })
                    }
                  />
                </div>
                <IconField
                  label="Icon tính năng"
                  slot={{
                    icon: f.icon,
                    iconImage: "",
                    iconWidth: f.iconWidth,
                  }}
                  images={form.images}
                  onChange={(s) =>
                    onPatch({
                      features: form.features.map((x, j) =>
                        j === i
                          ? { ...x, icon: s.icon, iconWidth: s.iconWidth }
                          : x,
                      ),
                    })
                  }
                />
              </ItemShell>
            ))}
            <AddRowBtn
              label="Thêm tính năng"
              onClick={() =>
                onPatch({ features: addItem(form.features, featureItem()) })
              }
            />
            {headingSizes("features")}
          </div>
        );
      case "use_cases":
        return (
          <div className="space-y-3">
            {form.useCases.map((u, i) => (
              <ItemShell
                key={i}
                title={`Trường hợp ${i + 1}${u.label ? ` — ${u.label}` : ""}`}
                onUp={() =>
                  onPatch({ useCases: moveItem(form.useCases, i, -1) })
                }
                onDown={() =>
                  onPatch({ useCases: moveItem(form.useCases, i, 1) })
                }
                onRemove={() =>
                  onPatch({ useCases: removeAt(form.useCases, i) })
                }
              >
                <PText
                  label="Nhãn trường hợp"
                  value={u.label}
                  onChange={(v) =>
                    onPatch({
                      useCases: form.useCases.map((x, j) =>
                        j === i ? { ...x, label: v } : x,
                      ),
                    })
                  }
                />
                <div>
                  <span className={pLabelCls}>Ảnh thẻ (dọc 4:5)</span>
                  <ImagePicker
                    label={`Dùng cho ai: ${u.label || `Trường hợp ${i + 1}`}`}
                    value={u.image}
                    images={form.images}
                    onChange={(v) =>
                      onPatch({
                        useCases: form.useCases.map((x, j) =>
                          j === i ? { ...x, image: v } : x,
                        ),
                      })
                    }
                  />
                </div>
                {focalSliders(u, (p) =>
                  onPatch({
                    useCases: form.useCases.map((x, j) =>
                      j === i ? { ...x, ...p } : x,
                    ),
                  }),
                )}
              </ItemShell>
            ))}
            <AddRowBtn
              label="Thêm trường hợp"
              onClick={() =>
                onPatch({
                  useCases: addItem(form.useCases, { label: "", image: "" }),
                })
              }
            />
            {headingSizes("use_cases")}
          </div>
        );
      case "reviews":
        return (
          <div className="space-y-3">
            <PanelGroup title="Tổng quan đánh giá">
              <PText
                label="Điểm trung bình (Average text)"
                value={form.reviewsAverageText ?? ""}
                onChange={(v) => onPatch({ reviewsAverageText: v })}
              />
              <PText
                label="Dòng tóm tắt (Summary text)"
                value={form.reviewsSummaryText ?? ""}
                onChange={(v) => onPatch({ reviewsSummaryText: v })}
              />
              <p className="text-xs text-[var(--dim)]">
                Hiện phía trên các thẻ review khi có nội dung — số liệu
                thật của cửa hàng bạn, app không tự bịa.
              </p>
            </PanelGroup>
            {form.reviews.map((r, i) => (
              <ItemShell
                key={i}
                title={`Review ${i + 1}${r.name ? ` — ${r.name}` : ""}`}
                onUp={() => onPatch({ reviews: moveItem(form.reviews, i, -1) })}
                onDown={() => onPatch({ reviews: moveItem(form.reviews, i, 1) })}
                onRemove={() =>
                  onPatch({ reviews: removeAt(form.reviews, i) })
                }
              >
                <div className="grid grid-cols-2 gap-3">
                  <PText
                    label="Tên khách"
                    value={r.name}
                    onChange={(v) =>
                      onPatch({
                        reviews: form.reviews.map((x, j) =>
                          j === i ? { ...x, name: v } : x,
                        ),
                      })
                    }
                  />
                  <PText
                    label="Nghề / vai trò"
                    value={r.role}
                    onChange={(v) =>
                      onPatch({
                        reviews: form.reviews.map((x, j) =>
                          j === i ? { ...x, role: v } : x,
                        ),
                      })
                    }
                  />
                </div>
                <PArea
                  label="Nội dung review"
                  value={r.text}
                  rows={3}
                  onChange={(v) =>
                    onPatch({
                      reviews: form.reviews.map((x, j) =>
                        j === i ? { ...x, text: v } : x,
                      ),
                    })
                  }
                />
                <PField label={`Đánh giá sao — ${r.stars} / 5`}>
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={1}
                    aria-label={`Số sao của review ${i + 1}`}
                    value={r.stars}
                    onChange={(e) =>
                      onPatch({
                        reviews: form.reviews.map((x, j) =>
                          j === i
                            ? { ...x, stars: Number(e.target.value) }
                            : x,
                        ),
                      })
                    }
                    className="w-full accent-[#202223]"
                  />
                </PField>
                <div>
                  <span className={pLabelCls}>Avatar khách</span>
                  <ImagePicker
                    label={`Review: Avatar ${r.name || `khách ${i + 1}`}`}
                    value={r.avatar}
                    images={form.images}
                    onChange={(v) =>
                      onPatch({
                        reviews: form.reviews.map((x, j) =>
                          j === i ? { ...x, avatar: v } : x,
                        ),
                      })
                    }
                  />
                </div>
              </ItemShell>
            ))}
            <AddRowBtn
              label="Thêm review"
              onClick={() =>
                onPatch({
                  reviews: addItem(form.reviews, {
                    name: "",
                    role: "",
                    text: "",
                    stars: 5,
                    avatar: "",
                  }),
                })
              }
            />
            {headingSizes("reviews")}
          </div>
        );
      case "stats":
        return (
          <div className="space-y-3">
            {form.stats.map((s, i) => (
              <ItemShell
                key={i}
                title={`Số liệu ${i + 1}`}
                onUp={() => onPatch({ stats: moveItem(form.stats, i, -1) })}
                onDown={() => onPatch({ stats: moveItem(form.stats, i, 1) })}
                onRemove={() => onPatch({ stats: removeAt(form.stats, i) })}
              >
                <div className="grid grid-cols-2 gap-3">
                  <PText
                    label="Con số"
                    value={s.value}
                    onChange={(v) =>
                      onPatch({
                        stats: form.stats.map((x, j) =>
                          j === i ? { ...x, value: v } : x,
                        ),
                      })
                    }
                  />
                  <PText
                    label="Nhãn"
                    value={s.label}
                    onChange={(v) =>
                      onPatch({
                        stats: form.stats.map((x, j) =>
                          j === i ? { ...x, label: v } : x,
                        ),
                      })
                    }
                  />
                </div>
              </ItemShell>
            ))}
            <AddRowBtn
              label="Thêm số liệu"
              onClick={() =>
                onPatch({ stats: addItem(form.stats, { value: "", label: "" }) })
              }
            />
            {headingSizes("stats")}
          </div>
        );
      case "sale_banner":
        return (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              Trên trang, banner này liệt kê các gói combo ví dụ. Dữ liệu
              gói dùng chung với block Combo trong khung mua.
            </p>
            {tiersEditor()}
          </div>
        );
      case "comparison": {
        const cmpRows = form.comparisonRows ?? [];
        const setCmpRows = (
          next: { label: string; ours: boolean; theirs: boolean }[],
        ) => onPatch({ comparisonRows: next });
        const rivalName = form.comparisonRival?.trim() || "Others";
        const yesNoBtn = (
          label: string,
          value: boolean,
          flip: () => void,
        ) => (
          <button
            type="button"
            aria-pressed={value}
            aria-label={label}
            onClick={flip}
            className={`flex-1 rounded-lg border px-2 py-1.5 text-[13px] font-semibold transition ${
              value
                ? "border-[#53af01] bg-[#53af01]/10 text-[#53af01]"
                : "border-[var(--border)] text-[var(--dim)]"
            }`}
          >
            {label}: {value ? "✓ Yes" : "✗ No"}
          </button>
        );
        return (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              Các hàng lấy từ bảng so sánh thật trên trang mẫu (tiêu chí
              và Yes/No nguyên văn hai cột) khi phân tích đọc được bảng
              đó; sửa trực tiếp tại đây. Chưa có hàng nào thì bảng dùng
              tạm các tính năng đầu tiên (cột của bạn ✓, cột đối thủ ✗).
            </p>
            <PText
              label="Tên thương hiệu (cột của bạn)"
              value={form.brand}
              onChange={(v) => onPatch({ brand: v })}
            />
            <PText
              label="Tên cột đối thủ (nguyên văn trên trang mẫu)"
              value={form.comparisonRival ?? ""}
              placeholder="Others"
              onChange={(v) => onPatch({ comparisonRival: v })}
            />
            <div className="space-y-2">
              <span className={pLabelCls}>Các hàng so sánh</span>
              {cmpRows.map((r, i) => (
                <div
                  key={i}
                  className="space-y-2 rounded-lg border border-[var(--border)] p-2"
                >
                  <div className="flex items-center gap-2">
                    <input
                      aria-label={`Tiêu chí so sánh ${i + 1}`}
                      className={pInputCls}
                      value={r.label}
                      onChange={(e) =>
                        setCmpRows(
                          cmpRows.map((x, j) =>
                            j === i ? { ...x, label: e.target.value } : x,
                          ),
                        )
                      }
                    />
                    <button
                      type="button"
                      aria-label={`Xoá hàng so sánh ${i + 1}`}
                      onClick={() => setCmpRows(removeAt(cmpRows, i))}
                      className="flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-lg leading-none text-[var(--dim)] transition hover:border-[var(--danger)] hover:text-[var(--danger)]"
                    >
                      ×
                    </button>
                  </div>
                  <div className="flex gap-2">
                    {yesNoBtn(form.brand.trim() || "Của bạn", r.ours, () =>
                      setCmpRows(
                        cmpRows.map((x, j) =>
                          j === i ? { ...x, ours: !x.ours } : x,
                        ),
                      ),
                    )}
                    {yesNoBtn(rivalName, r.theirs, () =>
                      setCmpRows(
                        cmpRows.map((x, j) =>
                          j === i ? { ...x, theirs: !x.theirs } : x,
                        ),
                      ),
                    )}
                  </div>
                </div>
              ))}
              <AddRowBtn
                label="Thêm hàng so sánh"
                onClick={() =>
                  setCmpRows(
                    addItem(cmpRows, { label: "", ours: true, theirs: false }),
                  )
                }
              />
            </div>
            {headingSizes("comparison")}
          </div>
        );
      }
      case "expert":
        return (
          <div className="space-y-4">
            <div>
              <span className={pLabelCls}>Ảnh chuyên gia (vuông 1:1)</span>
              <ImagePicker
                label="Chuyên gia: Ảnh chuyên gia"
                value={form.expertImage}
                images={form.images}
                onChange={(v) => onPatch({ expertImage: v })}
              />
            </div>
            <PText
              label="Tiêu đề phụ (giữa ảnh và trích dẫn)"
              value={form.expertSubheading ?? ""}
              onChange={(v) => onPatch({ expertSubheading: v })}
            />
            <PArea
              label="Trích dẫn"
              value={form.expertQuote}
              rows={4}
              onChange={(v) => onPatch({ expertQuote: v })}
            />
            <div className="grid grid-cols-2 gap-3">
              <PText
                label="Tên chuyên gia"
                value={form.expertName}
                onChange={(v) => onPatch({ expertName: v })}
              />
              <PText
                label="Chức danh"
                value={form.expertRole}
                onChange={(v) => onPatch({ expertRole: v })}
              />
            </div>
            {headingSizes("expert")}
          </div>
        );
      case "ebook":
        return (
          <div className="space-y-4">
            <div>
              <span className={pLabelCls}>Bìa eBook</span>
              <ImagePicker
                label="eBook: Bìa eBook"
                value={form.ebookImage}
                images={form.images}
                onChange={(v) => onPatch({ ebookImage: v })}
              />
            </div>
            <PText
              label="Tên eBook"
              value={form.ebookTitle}
              onChange={(v) => onPatch({ ebookTitle: v })}
            />
            <PArea
              label="Mô tả eBook"
              value={form.ebookText}
              rows={3}
              onChange={(v) => onPatch({ ebookText: v })}
            />
            {parseEvidence(form)?.splitMedia?.provenance === "unknown" && (
              <p className="rounded-md border border-dashed border-[#b7791f] bg-[#fdf6e0] px-2.5 py-1.5 text-[12px] leading-snug text-[#7a5410]">
                <span className="font-bold">Chưa đo:</span> tỉ lệ
                ảnh/chữ của khối split này chưa đo được từ trang
                nguồn — bản clone đang dùng tỉ lệ mặc định an toàn
                50/50, không phải số đo của trang mẫu.
              </p>
            )}
            {headingSizes("ebook")}
          </div>
        );
      case "guarantee":
        return (
          <div className="space-y-4">
            <PText
              label="Số ngày hoàn tiền"
              value={form.guaranteeDays}
              onChange={(v) => onPatch({ guaranteeDays: v })}
            />
            <PArea
              label="Ghi chú giao hàng"
              value={form.shippingNote}
              rows={3}
              onChange={(v) => onPatch({ shippingNote: v })}
            />
          </div>
        );
      case "faq":
        return (
          <div className="space-y-3">
            <p className="text-xs leading-relaxed text-[var(--dim)]">
              Mẹo: bấm thẳng vào từng hàng câu hỏi trên trang để sửa đúng
              hàng đó.
            </p>
            {form.faqs.map((f, i) => (
              <ItemShell
                key={i}
                title={`Câu hỏi ${i + 1}${f.q ? ` — ${f.q}` : ""}`}
                onUp={() => onPatch({ faqs: moveItem(form.faqs, i, -1) })}
                onDown={() => onPatch({ faqs: moveItem(form.faqs, i, 1) })}
                onRemove={() => onPatch({ faqs: removeAt(form.faqs, i) })}
              >
                {faqFields(i)}
              </ItemShell>
            ))}
            <AddRowBtn
              label="Thêm câu hỏi"
              onClick={() => onPatch({ faqs: addItem(form.faqs, faqItem()) })}
            />
            <PanelGroup title="Mục mở/đóng">
              <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold">
                <input
                  type="checkbox"
                  aria-label="Mở sẵn câu hỏi đầu tiên"
                  checked={form.faqOpenFirst === true}
                  onChange={(e) =>
                    onPatch({ faqOpenFirst: e.target.checked })
                  }
                  className="h-5 w-5 accent-[#e4571d]"
                />
                Mở sẵn câu hỏi đầu tiên (Open by default)
              </label>
              <PField label="Icon đóng/mở">
                <div
                  className="flex gap-1.5"
                  role="group"
                  aria-label="Kiểu icon đóng mở FAQ"
                >
                  {(
                    [
                      ["caret", "Caret ▾"],
                      ["plus", "Plus +"],
                    ] as const
                  ).map(([v, label]) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={(form.faqIconStyle ?? "caret") === v}
                      onClick={() => onPatch({ faqIconStyle: v })}
                      className={`flex-1 rounded-lg border px-2 py-1.5 text-sm font-semibold transition ${
                        (form.faqIconStyle ?? "caret") === v
                          ? "border-[#202223] bg-[var(--hover)] text-white"
                          : "border-[var(--border)] hover:border-[var(--accent)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </PField>
            </PanelGroup>
            {headingSizes("faq")}
          </div>
        );
      case "cta":
        return (
          <div className="space-y-4">
            <PText
              label="Headline chốt trang"
              value={form.ctaHeadline}
              onChange={(v) => onPatch({ ctaHeadline: v })}
            />
            <PArea
              label="Dòng phụ dưới headline"
              value={form.ctaSubtext}
              rows={3}
              onChange={(v) => onPatch({ ctaSubtext: v })}
            />
            <PText
              label="Chữ trên nút mua (nguyên văn trang mẫu)"
              value={form.buyNowText ?? ""}
              placeholder="Buy Now"
              onChange={(v) => onPatch({ buyNowText: v })}
            />
            {headingSizes("cta")}
          </div>
        );
      case "promo_banner":
        return (
          <div className="space-y-4">
            <div>
              <span className={pLabelCls}>Ảnh banner (nguyên văn trang mẫu)</span>
              <ImagePicker
                label="Promo Banner: Banner image"
                value={form.promoImage ?? ""}
                images={form.images}
                onChange={(v) => onPatch({ promoImage: v })}
              />
            </div>
            <PText
              label="Chữ thay thế (alt) của banner"
              value={form.promoAlt ?? ""}
              onChange={(v) => onPatch({ promoAlt: v })}
            />
          </div>
        );
      case "testimonials": {
        const items = form.testimonials ?? [];
        const setItems = (
          next: { name: string; text: string; avatar: string }[],
        ) => onPatch({ testimonials: next });
        return (
          <div className="space-y-4">
            <PText
              label="Tiêu đề carousel (nguyên văn trang mẫu)"
              value={form.testimonialsHeading ?? ""}
              onChange={(v) => onPatch({ testimonialsHeading: v })}
            />
            {items.map((t, i) => (
              <ItemShell
                key={i}
                title={`Trích dẫn ${i + 1}${t.name ? ` — ${t.name}` : ""}`}
                onUp={() => setItems(moveItem(items, i, -1))}
                onDown={() => setItems(moveItem(items, i, 1))}
                onRemove={() => setItems(removeAt(items, i))}
              >
                <PText
                  label="Tên khách"
                  value={t.name}
                  onChange={(v) =>
                    setItems(items.map((x, j) => (j === i ? { ...x, name: v } : x)))
                  }
                />
                <PArea
                  label="Nội dung trích dẫn"
                  value={t.text}
                  rows={3}
                  onChange={(v) =>
                    setItems(items.map((x, j) => (j === i ? { ...x, text: v } : x)))
                  }
                />
                <div>
                  <span className={pLabelCls}>Avatar khách</span>
                  <ImagePicker
                    label={`Testimonial ${i + 1}: Avatar`}
                    value={t.avatar}
                    images={form.images}
                    onChange={(v) =>
                      setItems(items.map((x, j) => (j === i ? { ...x, avatar: v } : x)))
                    }
                  />
                </div>
              </ItemShell>
            ))}
            <AddRowBtn
              label="Thêm trích dẫn"
              onClick={() =>
                setItems(addItem(items, { name: "", text: "", avatar: "" }))
              }
            />
            {headingSizes("testimonials")}
          </div>
        );
      }
      case "upsell":
        return (
          <div className="space-y-4">
            <PText
              label="Badge trên thẻ (nguyên văn trang mẫu)"
              value={form.upsellBadge ?? ""}
              onChange={(v) => onPatch({ upsellBadge: v })}
            />
            <PText
              label="Tiêu đề thẻ bán chéo (nguyên văn trang mẫu)"
              value={form.upsellTitle ?? ""}
              onChange={(v) => onPatch({ upsellTitle: v })}
            />
            <PArea
              label="Mô tả thẻ"
              value={form.upsellText ?? ""}
              rows={2}
              onChange={(v) => onPatch({ upsellText: v })}
            />
            <PText
              label="Chữ nút / link (ví dụ Shop Kids →)"
              value={form.upsellCta ?? ""}
              onChange={(v) => onPatch({ upsellCta: v })}
            />
            <div>
              <span className={pLabelCls}>Ảnh sản phẩm bán chéo</span>
              <ImagePicker
                label="Upsell: Product image"
                value={form.upsellImage ?? ""}
                images={form.images}
                onChange={(v) => onPatch({ upsellImage: v })}
              />
            </div>
          </div>
        );
      case "countdown":
        // A cloned countdown model (Tier 1 / Tier 3) gets the real
        // Universal Countdown Cloning inspector; legacy drafts
        // (tier 0) keep the app-slot panel below, unchanged.
        if (
          (form.countdownRenderTier ?? 0) === 1 ||
          (form.countdownRenderTier ?? 0) === 3
        ) {
          return countdownEditor();
        }
        return (
          <div className="space-y-4">
            <PText
              label="Dòng cam kết (nguyên văn trang mẫu)"
              value={form.urgencyText ?? ""}
              onChange={(v) => onPatch({ urgencyText: v })}
            />
            <p className="text-xs leading-relaxed text-[var(--dim)]">
              {form.hasCountdown
                ? "Trang mẫu có block đồng hồ đếm ngược của app timer tại vị trí này — bản clone giữ vị trí bằng ô “Countdown timer — app block”; khi lên Shopify hãy gắn app timer vào đúng chỗ này."
                : "Trang mẫu không có đồng hồ đếm ngược ở vị trí này."}
            </p>
            <PText
              label="Ghi chú HSA/FSA (để trống nếu trang không có)"
              value={form.hsaNote ?? ""}
              onChange={(v) => onPatch({ hsaNote: v })}
            />
          </div>
        );
      case "generic_block":
        return (
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-[var(--dim)]">
              Nội dung là bản chụp generic đã sanitize của vùng trang
              gốc mà chưa plugin nào trong thư viện nhận diện được —
              được giữ nguyên khối để không mất nội dung. Đổi nhãn
              hiển thị tại đây; ẩn/hiện bằng nút mắt ở cây bên trái.
            </p>
            {(form.genericBlocks ?? []).map((g, i) => (
              <div key={g.id || i} className="space-y-2">
                <PText
                  label={`Nhãn khối ${i + 1}`}
                  value={g.label}
                  onChange={(v) =>
                    onPatch({
                      genericBlocks: (form.genericBlocks ?? []).map(
                        (x, j) => (j === i ? { ...x, label: v } : x),
                      ),
                    })
                  }
                />
                {g.provenance && (
                  <p className="text-xs leading-relaxed text-[var(--dim)]">
                    Nguồn gốc: {g.provenance}
                    {g.placement ? ` · vị trí: ${g.placement}` : ""}
                  </p>
                )}
              </div>
            ))}
            {(form.genericBlocks ?? []).length === 0 && (
              <p className="text-sm text-[var(--dim)]">
                Chưa có khối generic nào được giữ lại.
              </p>
            )}
          </div>
        );
      case "ugc":
        return (
          <div className="space-y-4">
            <PText
              label="Tiêu đề thư viện UGC (nguyên văn trang mẫu)"
              value={form.ugcHeading ?? ""}
              onChange={(v) => onPatch({ ugcHeading: v })}
            />
            <p className="text-xs leading-relaxed text-[var(--dim)]">
              {(form.ugcImages ?? []).length} ảnh lấy từ đúng section này
              trên trang mẫu. Video của từng thẻ sửa ngay dưới đây: dán
              link video hoặc tải file lên cho từng thẻ.
            </p>
            {(form.ugcImages ?? []).map((im, i) => (
              <div
                key={i}
                className="space-y-2 rounded-xl border border-[var(--border)] p-3"
              >
                <div className="flex items-center gap-3">
                  {im.url ? (
                    <span
                      aria-hidden
                      data-shell-media-placeholder
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#232d3d] text-base"
                    >
                      🖼
                    </span>
                  ) : (
                    <span
                      aria-hidden
                      className="block h-12 w-12 shrink-0 rounded-lg bg-[#232d3d]"
                    />
                  )}
                  <p className="text-[13px] font-bold leading-tight">
                    Thẻ {i + 1}
                  </p>
                </div>
                <VideoAssignField
                  label={`Video thẻ ${i + 1}`}
                  poster={im.url}
                  value={im.video ?? ""}
                  onChange={(v) =>
                    onPatch({
                      ugcImages: withUgcVideo(form.ugcImages, i, v),
                    })
                  }
                />
              </div>
            ))}
            {headingSizes("ugc")}
          </div>
        );
      case "reviews_full": {
        const sum = form.reviewSummary ?? null;
        return (
          <div className="space-y-4">
            {sum ? (
              <>
                <PText
                  label="Điểm trung bình (ví dụ 4.80)"
                  value={sum.average}
                  onChange={(v) =>
                    onPatch({ reviewSummary: { ...sum, average: v } })
                  }
                />
                <PText
                  label="Dòng tổng số review (nguyên văn)"
                  value={sum.basedOn}
                  onChange={(v) =>
                    onPatch({ reviewSummary: { ...sum, basedOn: v } })
                  }
                />
                <p className="text-xs leading-relaxed text-[var(--dim)]">
                  Phân bổ sao:{" "}
                  {sum.rows
                    .map((r) => `${r.stars}★ ${r.pct}% (${r.count.toLocaleString("en-US")})`)
                    .join(" · ")}
                  . {(form.fullReviews ?? []).length} thẻ review đầu tiên
                  được dựng lại từ dữ liệu app reviews đã render trên
                  trang; form viết review và các trang sau thuộc app
                  reviews trên store thật.
                </p>
              </>
            ) : (
              <p className="text-sm text-[var(--dim)]">
                Chưa có dữ liệu tổng quan review từ trang mẫu.
              </p>
            )}
            {headingSizes("reviews_full")}
          </div>
        );
      }
      case "footer":
        return (
          <div className="space-y-4">
            <PText
              label="Tiêu đề newsletter (nguyên văn trang mẫu)"
              value={form.footerNewsletter ?? ""}
              onChange={(v) => onPatch({ footerNewsletter: v })}
            />
            <p className="text-xs leading-relaxed text-[var(--dim)]">
              {(form.footerColumns ?? []).length} cột link ở chân trang:{" "}
              {(form.footerColumns ?? [])
                .map((c) => `${c.heading} (${c.links.length})`)
                .join(" · ")}
              . Gửi email thật do theme/Shopify xử lý khi gắn template
              lên store.
            </p>
          </div>
        );
      case "sticky_bar":
        return (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              Thanh mua cố định ở đáy khi khách cuộn qua khung mua: ảnh
              sản phẩm đầu tiên + tên + giá + nút mua (dùng chung nhãn
              nút của khung mua). Bật/tắt bằng nút ẩn/hiện module ở
              dưới.
            </p>
          </div>
        );
      default:
        return (
          <p className="text-[13px] leading-relaxed text-[var(--text)]">
            No customizable settings available.
          </p>
        );
    }
  }

  // Module-level controls shown under a module selection (and under a
  // block selection, acting on the block's parent module).
  function moduleControls(): ReactNode {
    if (!sel) return null;
    const i = modIdx(selModule);
    if (i < 0) return null;
    const st = modules[i];
    if (!st) return null;
    return (
      <div className="mt-5 space-y-2.5 border-t border-[var(--border)] pt-4">
        <p className="text-[13px] font-bold uppercase tracking-wide text-[var(--dim)]">
          Module · {moduleLabel(selModule)}
        </p>
        {!selBlock && schemaStyleGroups(selModule)}
        {/* No show/hide toggle and no ↑/↓ move buttons in the panel
            (user's direct order, 2026-11-26): hiding runs through
            the tree's eye, reordering through drag / the tree menu —
            the panel footer keeps only Delete + the core note. */}
        {selModule !== "gallery" && selModule !== "product_details" ? (
          <button
            type="button"
            aria-label={`Xoá module ${moduleLabel(selModule)} khỏi trang`}
            onClick={() => deleteModule(selModule)}
            className="rounded-lg border border-[var(--danger)] px-3 py-2 text-sm font-semibold text-[var(--danger)] transition hover:bg-[#2a0d0d]"
          >
            Xoá module khỏi trang
          </button>
        ) : (
          <p className="text-xs leading-relaxed text-[var(--dim)]">
            Gallery và Product Details là hai section lõi của trang
            sản phẩm — ẩn được nhưng không xoá được.
          </p>
        )}
        {!st.enabled && (
          <p className="text-xs font-semibold text-[#fbbf24]">
            Module đang ẩn nên không hiện trên trang — bấm “Đang ẩn” ở
            trên để hiện lại.
          </p>
        )}
      </div>
    );
  }

  const header = panelHeader();

  // Delete action for the floating canvas toolbar: modules (never
  // the two buy-box sections), one bundle tier, one FAQ row, or any
  // other single block (deleted via the form's deleted-blocks list,
  // so Undo restores it).
  const floatDelete: (() => void) | null = !sel
    ? null
    : sel === "gallery" || sel === "product_details"
      ? null
      : !sel.includes(":")
        ? // Header-group sections carry no Remove, like Shopify's
          // Header section.
          HEADER_REGION.has(sel)
          ? null
          : () => deleteModule(sel)
        : sel.startsWith("details:tier-")
          ? () => {
              const orig = Number(sel.slice("details:tier-".length));
              onPatch({ bundleTiers: removeAt(form.bundleTiers, orig) });
              setSel("details:bundle");
            }
          : sel.startsWith("faq:row-")
            ? () => {
                const orig = Number(sel.slice("faq:row-".length));
                onPatch({ faqs: removeAt(form.faqs, orig) });
                setSel("faq");
              }
            : selBlock === "heading" ||
                selBlock === "group" ||
                selBlock === "group-header" ||
                isFixedFieldBlock
              ? null
              : () => deleteBlock(sel);

  // Insert-picker candidates: modules not on the page (deleted) or
  // present but hidden — picking one places it right after the
  // anchor module and selects it.
  // Details blocks currently deleted — the rail's "Add block"
  // popover (inside Product Details) restores them, Shopify-style.
  const deletedDetailsBlocks = detailsBlockOrder(form).filter((k) =>
    (form.deletedBlocks ?? []).includes(`details:${k}`),
  );
  const insertCandidates = MODULES.filter((m) => {
    const st = modules.find((x) => x.id === m.id);
    return !st || !st.enabled;
  });
  function pickInsert(id: string) {
    if (!insertAfter) return;
    const without = modules.filter((m) => m.id !== id);
    const anchor = without.findIndex((m) => m.id === insertAfter.id);
    const next = [...without];
    next.splice(
      insertAfter.where === "before" ? anchor : anchor + 1,
      0,
      { id, enabled: true },
    );
    onModulesChange(next);
    setSel(id);
    setInsertAfter(null);
  }
  // "+ Add block" popover catalog (shopify-theme-editor-ui skill,
  // step 5): the Blocks tab lists the Product Details blocks
  // currently off the page (deleted), grouped the Shopify way —
  // Basic / Layout / Product — plus a Custom Liquid entry that
  // opens the section's code page; the Apps tab lists the app-slot
  // sections, inserted right after Product Details. Every entry
  // inserts for real when clicked.
  type BlockCatalogEntry = {
    id: string;
    label: string;
    category: string;
    blurb: string;
    art: string;
    insert: () => void;
  };
  const DETAILS_BLOCK_CATEGORY: Record<string, string> = {
    benefits: "Basic",
    trust: "Basic",
    bundle: "Layout",
    rating: "Product",
    title: "Product",
    price: "Product",
    colors: "Product",
    sizes: "Product",
    cta: "Product",
  };
  const blockCatalog: BlockCatalogEntry[] = [
    ...deletedDetailsBlocks.map((k) => ({
      id: `details:${k}`,
      label: DETAILS_BLOCK_LABEL_EN[k] ?? k,
      category: DETAILS_BLOCK_CATEGORY[k] ?? "Product",
      blurb:
        "Block của Product Details đang bị xoá khỏi trang — bấm để đưa lại vào cột mua.",
      art: k,
      insert: () => {
        restoreBlock(`details:${k}`);
        setSel(`details:${k}`);
        setAddBlockPop(false);
      },
    })),
    {
      id: "custom-liquid",
      label: "Custom Liquid",
      category: "Custom Liquid",
      blurb:
        "Mở trang Sửa code cho Product Details để tự viết Liquid/HTML cho section này.",
      art: "code",
      insert: () => {
        setAddBlockPop(false);
        openCodeEditor("product_details", "Product Details");
      },
    },
  ];
  const appCatalog: BlockCatalogEntry[] = insertCandidates
    .filter((m) => ["sale_banner", "countdown", "sticky_bar"].includes(m.id))
    .map((m) => ({
      id: `app:${m.id}`,
      label: m.label,
      category: "Apps",
      blurb: m.hint,
      art: m.id,
      insert: () => {
        const without = modules.filter((x) => x.id !== m.id);
        const anchor = without.findIndex((x) => x.id === "product_details");
        const next = [...without];
        next.splice(anchor + 1, 0, { id: m.id, enabled: true });
        onModulesChange(next);
        setSel(m.id);
        setAddBlockPop(false);
      },
    }));
  // The left tree (Shopify Theme Editor shape): every module
  // expands into its Heading + Content sub-sections, and the
  // Content expands down to every child block — each block row
  // carries its own select / eye / delete / reorder controls. The
  // structure comes from buildEditorTree (clone-shared), the same
  // pure model the test suite pins.
  // The canvas renders the LIVE form + modules state directly
  // (same-document <Preview>, see the canvas section above) — no
  // intermediate document, no debounce: every keystroke re-renders
  // the canvas in the same commit, exactly like the form preview.
  const editorTree = buildEditorTree(form, modules);
  // The code page's file inventory: every tree node (sections in
  // sections/, blocks in blocks/), the two system files (settings
  // view-only, the product template editable — two-way sync),
  // and the user's own files — session registrations plus every
  // "file:" key already persisted in codeOverrides.
  const codeFiles: CodePageFile[] = (() => {
    const list: CodePageFile[] = [];
    const walk = (ns: EditorTreeNode[]) => {
      for (const n of ns) {
        list.push({ nodeId: n.id, label: n.label });
        if (n.children) walk(n.children);
      }
    };
    walk(editorTree);
    list.push({ nodeId: "__settings__", label: "Store settings" });
    list.push({ nodeId: "__template__", label: "Product template" });
    const seen = new Set(list.map((f) => f.nodeId));
    const addUser = (folder: string, name: string) => {
      const nodeId = `file:${folder}/${name}`;
      if (!seen.has(nodeId)) {
        seen.add(nodeId);
        list.push({ nodeId, label: name });
      }
    };
    for (const f of userFiles) addUser(f.folder, f.name);
    for (const key of Object.keys(form.codeOverrides ?? {})) {
      if (!key.startsWith("file:")) continue;
      const cf = codeFileForNode(key);
      addUser(cf.folder, cf.file);
    }
    return list;
  })();
  const headerNodes = editorTree.filter((n) => HEADER_REGION.has(n.moduleId));
  const templateNodes = editorTree.filter(
    (n) => !HEADER_REGION.has(n.moduleId) && !FOOTER_REGION.has(n.moduleId),
  );
  const footerNodes = editorTree.filter((n) => FOOTER_REGION.has(n.moduleId));
  // Sidebar header card data (shell round, 2026-11-27): the preview
  // product is the clone's own product — its first gallery image is
  // the card thumbnail, exactly like Shopify's "Preview" card.
  const previewThumb = galleryImages(form)[0];
  const templateName = `product.${productHandle(form)}`;
  // Source-comparison verdict, summarised for the sidebar badge;
  // the full item list lives in the badge's modal (see below).
  const gateIssueCount =
    (form.analysisDiff?.items.length ?? 0) +
    (form.sourceFlags?.length ?? 0) +
    (form.unmappedNotes?.length ?? 0) +
    (form.stepStatuses ?? []).filter((s) => !s.ok).length;
  // Wave 0 Library Coverage: parsed from the form's coverageJson;
  // its presence alone earns the badge a line + the modal a
  // breakdown, even when the comparison gate itself is clean.
  const coverage = coverageFromForm(form);
  const hasGate =
    !!form.analysisDiff ||
    gateIssueCount > 0 ||
    !!coverage ||
    form.hydrationRequired === true;
  // "+ Add block" popover state (shopify-theme-editor-ui skill,
  // step 5): open flag, search text, Blocks|Apps tab, and the
  // hovered catalog entry driving the preview pane.
  const [addBlockPop, setAddBlockPop] = useState(false);
  const [addBlockQuery, setAddBlockQuery] = useState("");
  const [addBlockTab, setAddBlockTab] = useState<"blocks" | "apps">("blocks");
  const [addBlockHover, setAddBlockHover] = useState<string | null>(null);
  const toggleExpand = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  function renderTreeNode(node: EditorTreeNode, depth: number): ReactNode {
    // Row geometry per the shopify-theme-editor-ui skill (step 2)
    // as corrected by the user's measured editor study (2026-11-26
    // 15:47 re-survey, which outranks the skill text): the selected
    // row is an INSET pill (rounded, ~8px side margins, #f97316 per
    // the user's standing selection colour), nesting reads from
    // padding (10px base + 24px per level) plus 1px indentation
    // guide lines at each ancestor chevron.
    const pad = { paddingLeft: `${10 + depth * 24}px` };
    if (node.kind === "module" || node.kind === "missing") {
      const present = node.kind === "module";
      const st = modules.find((m) => m.id === node.moduleId);
      const enabled = !!st?.enabled;
      const active = !!sel && selModule === node.moduleId && !selBlock;
      const isOpen = expanded.has(node.moduleId);
      // A renamed section (panel "…" → Rename) shows its own name.
      const label = form.moduleLabels?.[node.moduleId] ?? node.label;
      return (
        <div key={node.id + node.kind}>
          <div
            data-rail-row={present ? node.moduleId : undefined}
            data-rail-node={node.id}
            onPointerDown={(e) => railPointerDown(e, node.moduleId, present)}
            onPointerMove={railPointerMove}
            onPointerUp={railPointerUp}
            onPointerCancel={railPointerUp}
            onContextMenu={(e) => {
              e.preventDefault();
              setCtxMenu({
                x: e.clientX,
                y: e.clientY,
                nodeId: node.id,
                moduleId: node.moduleId,
                label: node.label,
              });
            }}
            className={`group relative mx-2 flex h-[38px] items-center gap-1 rounded-lg pr-2 ${
              active
                ? "bg-[var(--accent)] text-white"
                : !enabled && present
                  ? "italic text-[var(--dim)] hover:bg-[var(--hover)]"
                  : "text-[var(--text)] hover:bg-[var(--hover)]"
            } ${railDragId === node.moduleId ? "opacity-70 ring-2 ring-[var(--accent-strong)]" : ""} ${
              present ? "cursor-grab active:cursor-grabbing" : ""
            }`}
            style={pad}
          >
            {Array.from({ length: depth }, (_, i) => (
              <span
                key={i}
                aria-hidden
                className={`pointer-events-none absolute inset-y-0 w-px ${
                  active ? "bg-[var(--surface)]/25" : "bg-[#e9ebee]"
                }`}
                style={{ left: `${19 + i * 24}px` }}
              />
            ))}
            {present && node.children ? (
              <button
                type="button"
                data-rail-action
                aria-label={`${isOpen ? "Thu gọn" : "Mở rộng"} ${label}`}
                aria-expanded={isOpen}
                onClick={() => toggleExpand(node.moduleId)}
                className={`flex h-6 w-[18px] shrink-0 items-center justify-center rounded transition ${
                  active ? "text-white" : "text-[var(--dim)] hover:text-[var(--text)]"
                }`}
              >
                <ChevronIcon open={isOpen} />
              </button>
            ) : (
              <span aria-hidden className="w-[18px] shrink-0" />
            )}
            <span
              aria-hidden
              className={`flex h-5 w-5 shrink-0 items-center justify-center ${active ? "text-white" : "text-[var(--dim)]"}`}
            >
              <SectionsIcon className="h-[18px] w-[18px]" />
            </span>
            <button
              type="button"
              aria-label={`Chọn module ${label}`}
              aria-current={active || undefined}
              onClick={() => setSel(node.moduleId)}
              className={`min-w-0 flex-1 truncate text-left text-[13px] leading-snug ${active ? "font-semibold" : "font-normal"}`}
            >
              {railLabelText(label, active)}
              {!present && <span className="text-[#d72c0d]"> · deleted</span>}
            </button>
            {present ? (
              <button
                type="button"
                data-rail-action
                aria-label={`${enabled ? "Ẩn" : "Hiện"} ${label}`}
                aria-pressed={!enabled}
                onClick={() => toggleModule(node.moduleId)}
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition ${
                  !enabled
                    ? "text-[var(--dim)] opacity-100"
                    : active
                      ? "text-white opacity-100 hover:bg-[var(--surface)]/20"
                      : "text-[#5c5f62] opacity-0 hover:bg-[var(--hover)] group-hover:opacity-100 focus-visible:opacity-100 [(hover:none)]:opacity-100"
                }`}
              >
                <EyeIcon off={!enabled} />
              </button>
            ) : (
              <button
                type="button"
                data-rail-action
                aria-label={`Thêm lại module ${label}`}
                onClick={() => toggleModule(node.moduleId)}
                className="shrink-0 px-1 py-1 text-[13px] font-medium text-[var(--accent-strong)] transition hover:underline"
              >
                + Thêm
              </button>
            )}
          </div>
          {present &&
            isOpen &&
            node.children?.map((c) => renderTreeNode(c, depth + 1))}
          {present &&
            isOpen &&
            node.moduleId === "product_details" &&
            deletedDetailsBlocks.length > 0 && (
              <div style={{ paddingLeft: `${18 + (depth + 1) * 24}px` }}>
                <button
                  type="button"
                  aria-label="Thêm block"
                  aria-expanded={addBlockPop}
                  onClick={() => setAddBlockPop((o) => !o)}
                  className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] font-medium text-[var(--accent-strong)] transition hover:bg-[var(--hover)]"
                >
                  <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-current text-[13px] font-semibold leading-none">+</span>
                  Add block
                </button>
              </div>
            )}
        </div>
      );
    }
    // Sub-section / group / block rows.
    const isSel = sel === node.id;
    const bid = node.blockId;
    // Title/Text rows of the split modules: preview/export do not
    // key hide/delete on "<id>:title"/"<id>:text", so the eye and
    // trash buttons would be dead controls — they are not rendered.
    const isTitleTextNode =
      node.kind === "block" &&
      TITLE_TEXT_MODULES.includes(node.moduleId) &&
      (bid?.endsWith(":title") === true || bid?.endsWith(":text") === true);
    const deleted = bid ? (form.deletedBlocks ?? []).includes(bid) : false;
    const hidden = bid ? blockHidden(form, bid) : false;
    const subOpen = !collapsedNodes.has(node.id);
    return (
      <div key={node.id + node.kind}>
      <div
        data-rail-node={node.id}
        onContextMenu={(e) => {
          e.preventDefault();
          setCtxMenu({
            x: e.clientX,
            y: e.clientY,
            nodeId: node.id,
            blockId: bid,
            moduleId: node.moduleId,
            label: node.label,
          });
        }}
        className={`group relative mx-2 flex h-[38px] items-center gap-1 rounded-lg pr-2 ${
          isSel
            ? "bg-[var(--accent)] text-white"
            : hidden || deleted
              ? "italic text-[var(--dim)] hover:bg-[var(--hover)]"
              : "text-[var(--text)] hover:bg-[var(--hover)]"
        }`}
        style={pad}
      >
        {Array.from({ length: depth }, (_, i) => (
          <span
            key={i}
            aria-hidden
            className={`pointer-events-none absolute inset-y-0 w-px ${
              isSel ? "bg-[var(--surface)]/25" : "bg-[#e9ebee]"
            }`}
            style={{ left: `${19 + i * 24}px` }}
          />
        ))}
        {node.children ? (
          <button
            type="button"
            data-rail-action
            aria-label={`${subOpen ? "Thu gọn" : "Mở rộng"} ${node.label}`}
            aria-expanded={subOpen}
            onClick={() => toggleCollapseNode(node.id)}
            className={`flex h-6 w-[18px] shrink-0 items-center justify-center rounded transition ${
              isSel ? "text-white" : "text-[var(--dim)] hover:text-[var(--text)]"
            }`}
          >
            <ChevronIcon open={subOpen} />
          </button>
        ) : (
          <span aria-hidden className="w-[18px] shrink-0" />
        )}
        <span
          aria-hidden
          className={`flex h-5 w-5 shrink-0 items-center justify-center ${isSel ? "text-white" : "text-[var(--dim)]"}`}
        >
          {node.kind === "block" ? (
            <BlockIcon className="h-[18px] w-[18px]" />
          ) : (
            <SectionsIcon className="h-[18px] w-[18px]" />
          )}
        </span>
        <button
          type="button"
          aria-label={`Chọn ${node.label}`}
          aria-current={isSel || undefined}
          onClick={() => setSel(node.id)}
          className={`min-w-0 flex-1 truncate text-left text-[13px] leading-snug ${
            node.kind === "heading" || node.kind === "content" || node.kind === "group"
              ? "font-semibold"
              : "font-normal"
          }`}
        >
          {railLabelText(node.label, isSel)}
          {deleted && <span className="text-[#d72c0d]"> · deleted</span>}
        </button>
        {bid && !deleted && !isTitleTextNode && (
          <>
            <button
              type="button"
              data-rail-action
              aria-label={`${hidden ? "Hiện" : "Ẩn"} ${node.label}`}
              aria-pressed={hidden}
              onClick={() => toggleBlockHidden(bid)}
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition ${
                hidden
                  ? "text-[var(--dim)] opacity-100"
                  : isSel
                    ? "text-white opacity-100 hover:bg-[var(--surface)]/20"
                    : "text-[#5c5f62] opacity-0 hover:bg-[var(--hover)] group-hover:opacity-100 focus-visible:opacity-100 [(hover:none)]:opacity-100"
              }`}
            >
              <EyeIcon off={hidden} />
            </button>
            {node.kind === "block" && (
              <button
                type="button"
                data-rail-action
                aria-label={`Delete ${node.label}`}
                onClick={() => deleteTreeNode(node)}
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition ${
                  isSel
                    ? "text-white opacity-100 hover:bg-[var(--surface)]/20"
                    : "text-[#5c5f62] opacity-0 hover:bg-[var(--hover)] group-hover:opacity-100 focus-visible:opacity-100 [(hover:none)]:opacity-100"
                }`}
              >
                <TrashIcon />
              </button>
            )}
          </>
        )}
        {bid && deleted && (
          <button
            type="button"
            data-rail-action
            aria-label={`Restore ${node.label}`}
            onClick={() => restoreBlock(bid)}
            className="shrink-0 px-1 py-1 text-[12.5px] font-medium text-[var(--accent-strong)] transition hover:underline"
          >
            Restore
          </button>
        )}
      </div>
      {node.children &&
        subOpen &&
        node.children.map((c) => renderTreeNode(c, depth + 1))}
      </div>
    );
  }

  // Rail drag-reorder: dragging a row reorders the SAME modules
  // array the floating toolbar's move up/down buttons edit (single
  // source of truth — the canvas and the export follow it in the
  // same render). The order updates live as the pointer crosses row
  // midpoints; the whole drag streams into history as ONE undo step
  // via dragBurstRef.
  const railRef = useRef<HTMLDivElement | null>(null);
  const railDragRef = useRef<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    dragged: boolean;
  } | null>(null);
  const [railDragId, setRailDragId] = useState<string | null>(null);

  function railPointerDown(
    e: React.PointerEvent,
    id: string,
    present: boolean,
  ) {
    if (!present || e.button !== 0) return;
    // The eye / add-back buttons keep their own click behaviour.
    if ((e.target as HTMLElement).closest("[data-rail-action]")) return;
    railDragRef.current = {
      id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      dragged: false,
    };
    dragBurstRef.current = true;
    setRailDragId(id);
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture is a nicety; the move math works without it.
    }
  }

  function railPointerMove(e: React.PointerEvent) {
    const drag = railDragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (
      Math.abs(e.clientX - drag.startX) > 6 ||
      Math.abs(e.clientY - drag.startY) > 6
    ) {
      drag.dragged = true;
    }
    const nav = railRef.current;
    if (!nav) return;
    const rows = Array.from(
      nav.querySelectorAll<HTMLElement>("[data-rail-row]"),
    );
    if (rows.length === 0) return;
    const vertical = getComputedStyle(nav).flexDirection.startsWith(
      "column",
    );
    const pos = vertical ? e.clientY : e.clientX;
    let target = rows.length - 1;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]?.getBoundingClientRect();
      if (!r) continue;
      const mid = vertical ? r.top + r.height / 2 : r.left + r.width / 2;
      if (pos < mid) {
        target = i;
        break;
      }
    }
    const cur = modules.findIndex((m) => m.id === drag.id);
    if (cur < 0 || target === cur) return;
    const next = [...modules];
    const [item] = next.splice(cur, 1);
    if (!item) return;
    next.splice(target, 0, item);
    onModulesChange(next);
  }

  function railPointerUp(e: React.PointerEvent) {
    const drag = railDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    railDragRef.current = null;
    dragBurstRef.current = false;
    setRailDragId(null);
    // A press that never turned into a drag is a CLICK on the row —
    // and it must select the module. The row's pointer capture (set
    // for dragging) retargets the browser's click event to the row
    // itself, so the label button's own onClick never fires for
    // mouse users; without this, rail clicks silently did nothing
    // and only keyboard activation selected a module.
    if (!drag.dragged) setSel(drag.id);
  }

  // Canvas → tree sync (Shopify: picking on the canvas makes the
  // tree jump to the pick). When the selection's row is rendered,
  // scroll the rail just enough to reveal it. When it is NOT
  // rendered — the pick sits inside a collapsed module or group —
  // expand exactly its ancestor path (treePathToNode) and let the
  // next run scroll it in. A ref remembers which selection was
  // already revealed, so a group the user collapses by hand while
  // its child stays selected is not fought open again.
  const selJumpRef = useRef<string | null>(null);
  useEffect(() => {
    if (!sel) {
      selJumpRef.current = null;
      return;
    }
    const nav = railRef.current;
    if (!nav) return;
    const row = nav.querySelector<HTMLElement>(
      `[data-rail-node="${sel}"]`,
    );
    if (row) {
      selJumpRef.current = sel;
      const nr = nav.getBoundingClientRect();
      const rr = row.getBoundingClientRect();
      if (rr.bottom < nr.top + 4 || rr.top > nr.bottom - 4) {
        row.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    if (selJumpRef.current === sel) return;
    selJumpRef.current = sel;
    const path = treePathToNode(editorTree, sel);
    if (!path) return;
    const modId = path[0]?.moduleId;
    if (modId && !expanded.has(modId)) {
      setExpanded((prev) => new Set(prev).add(modId));
    }
    const collapsedAncestors = path
      .slice(0, -1)
      .map((n) => n.id)
      .filter((id) => collapsedNodes.has(id));
    if (collapsedAncestors.length > 0) {
      setCollapsedNodes((prev) => {
        const next = new Set(prev);
        for (const id of collapsedAncestors) next.delete(id);
        return next;
      });
    }
  }, [sel, expanded, collapsedNodes, editorTree]);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)]"
      role="dialog"
      aria-modal="true"
      aria-label="Sửa trực quan — bấm vào module trên trang để sửa"
    >
      {/* Top Bar — outer shell round (user spec 2026-11-27, Shopify
          OS 2.0 Theme Editor chrome): h-12 white bar, grey-200
          bottom border. Left = icon-only controls (Exit, Sections,
          Theme settings, App embeds). Centre = theme name + green
          Active pill + the template dropdown. Right = icon-only
          Desktop / Mobile / Fullscreen toggles, Undo / Redo, the
          save-state + canvas-media badges, ONE compact Save button,
          a labelled Local Preview quick button beside it (added
          2026-11-27 after the user could not find the menu items),
          and a "…" menu holding Version History / JSON / exports —
          the old oversized orange + green text buttons are gone.
          All handlers are the pre-existing ones; only the chrome
          changed. */}
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 text-[var(--text)]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Thoát editor — quay về form"
          title="Thoát editor"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-base transition hover:bg-[var(--hover)]"
        >
          ←
        </button>
        <div
          className="hidden shrink-0 items-center gap-0.5 border-r border-[var(--border)] pr-2 sm:flex"
          role="group"
          aria-label="Chế độ sidebar trái"
        >
          <button
            type="button"
            aria-pressed={sidebarMode === "sections"}
            aria-label="Các mục"
            title="Các mục"
            onClick={() => setSidebarMode("sections")}
            className={`${tbBtnCls} w-8 px-0 ${sidebarMode === "sections" ? tbBtnOnCls : ""}`}
          >
            <SectionsIcon />
          </button>
          <button
            type="button"
            aria-pressed={sidebarMode === "theme"}
            aria-label="Cài đặt giao diện"
            title="Cài đặt giao diện"
            onClick={() => setSidebarMode("theme")}
            className={`${tbBtnCls} w-8 px-0 ${sidebarMode === "theme" ? tbBtnOnCls : ""}`}
          >
            <GearIcon />
          </button>
          <button
            type="button"
            aria-pressed={sidebarMode === "apps"}
            aria-label="Ứng dụng nhúng"
            title="Ứng dụng nhúng"
            onClick={() => setSidebarMode("apps")}
            className={`${tbBtnCls} w-8 px-0 ${sidebarMode === "apps" ? tbBtnOnCls : ""}`}
          >
            <AppsIcon />
          </button>
        </div>
        <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
          <span className="hidden min-w-0 truncate text-[13px] font-semibold text-[var(--text)] md:block">
            {form.brand || "Theme"}
          </span>
          <span className="hidden shrink-0 items-center rounded-full bg-[#d3f8e3] px-2 py-0.5 text-[11px] font-semibold text-[#0c5132] md:flex">
            Active
          </span>
          <select
            aria-label="Template đang sửa"
            value="product"
            onChange={() => {}}
            className="h-8 max-w-[150px] truncate rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-[13px] font-medium text-[var(--text)] sm:max-w-[240px]"
          >
            <option value="product">{templateName}</option>
          </select>
        </div>
        <div
          className="hidden shrink-0 items-center gap-0.5 md:flex"
          role="group"
          aria-label="Chế độ xem trước: Desktop, Mobile hoặc Fullscreen"
        >
          <button
            type="button"
            aria-pressed={device === "desktop" && !fullscreen}
            aria-label="Xem ở bề rộng Desktop"
            title="Máy tính"
            onClick={() => {
              setDevice("desktop");
              setFullscreen(false);
            }}
            className={`${tbBtnCls} w-8 px-0 ${device === "desktop" && !fullscreen ? tbBtnOnCls : ""}`}
          >
            <MonitorIcon />
          </button>
          <button
            type="button"
            aria-pressed={device === "mobile" && !fullscreen}
            aria-label="Xem ở bề rộng Mobile"
            title="Điện thoại"
            onClick={() => {
              setDevice("mobile");
              setFullscreen(false);
            }}
            className={`${tbBtnCls} w-8 px-0 ${device === "mobile" && !fullscreen ? tbBtnOnCls : ""}`}
          >
            <PhoneIcon />
          </button>
          <button
            type="button"
            aria-pressed={fullscreen}
            aria-label="Chế độ tập trung — ẩn hai sidebar để canvas rộng nhất"
            title="Chế độ tập trung (Focus)"
            onClick={() => setFullscreen((f) => !f)}
            className={`${tbBtnCls} w-8 px-0 ${fullscreen ? tbBtnOnCls : ""}`}
          >
            <FullscreenIcon />
          </button>
        </div>
        <div
          className="hidden shrink-0 items-center gap-0.5 border-l border-[var(--border)] pl-2 md:flex"
          role="group"
          aria-label="Hoàn tác / Làm lại"
        >
          <button
            type="button"
            onClick={undo}
            disabled={!canUndo}
            aria-label="Hoàn tác (Ctrl+Z)"
            title="Hoàn tác (Ctrl+Z)"
            className={`${tbBtnCls} w-8 px-0`}
          >
            <UndoIcon />
          </button>
          <button
            type="button"
            onClick={redo}
            disabled={!canRedo}
            aria-label="Làm lại (Ctrl+Shift+Z)"
            title="Làm lại (Ctrl+Shift+Z)"
            className={`${tbBtnCls} w-8 px-0`}
          >
            <RedoIcon />
          </button>
        </div>
        <span
          role="status"
          title="Mọi sửa chữa áp dụng ngay vào bản nháp trong app — không cần mạng, không dùng AI. Bấm Xuất template để lưu thành file."
          className={`hidden shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold lg:block ${
            saveState === "saving"
              ? "border-[var(--border)] text-[var(--dim)]"
              : "border-[#95d5b2] text-[#1d7a4f]"
          }`}
        >
          {saveState === "saving" ? "Đang lưu…" : "Đã lưu ✓"}
        </span>
        <span
          title="Mã bản dựng (Build Stamp): số bản · mã git của bản đang chạy trong tab này. Đối chiếu với bản live khi báo lỗi (§7b rule 10)."
          className="hidden shrink-0 text-[11px] font-medium text-[var(--dim)] md:block"
        >
          build {BUILD_ID}
        </span>
        {/* (Lối A: the "Ảnh canvas" chip retired with the
            in-shell canvas — image truth now lives on the
            bridge canvas page and in the verification report.) */}
        {/* Side-by-Side Compare (Handoff 4B WS5 — Visual Audit
            Pack): 1 click opens the SOURCE page in a new tab
            and pushes the clone to the bridge (which opens its
            own tab) — the eye pass compares the two tabs. The
            CLONEABILITY_VERDICT rides along as a warning chip
            when the pre-flight flagged this page. */}
        <button
          type="button"
          onClick={() => {
            const src = form.sourceUrl ?? "";
            if (src) window.open(src, "_blank", "noopener");
          }}
          disabled={bridgeBusy || localBusy}
          aria-label="Đối chiếu cạnh nhau — mở trang nguồn và bản clone ở hai tab"
          title="Đối chiếu cạnh nhau (Visual Audit Pack): mở trang nguồn ở tab mới + đẩy bản clone sang cầu nối để mở tab clone — so bằng mắt hai tab cạnh nhau"
          className="hidden h-8 shrink-0 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[13px] font-semibold text-[var(--text)] transition hover:bg-[var(--hover)] disabled:opacity-50 lg:flex"
        >
          <OpenInBrowserIcon />
          Đối chiếu
          {form.cloneabilityVerdict === "SKIP_UNSUPPORTED" ? (
            <span className="rounded bg-[#fdf0f0] px-1.5 py-0.5 text-[11px] font-bold text-[#b42318]">
              SKIP_UNSUPPORTED
            </span>
          ) : form.cloneabilityVerdict === "PARTIAL" ? (
            <span className="rounded bg-[#fff7e0] px-1.5 py-0.5 text-[11px] font-bold text-[#8a6d00]">
              PARTIAL
            </span>
          ) : null}
        </button>
        {/* Auto-Verification chip (2026-11-28): the last bridge
            verification verdict for this draft; click opens the
            panel with every check's state + evidence. */}
        <button
          type="button"
          onClick={() => setShowVerifyPanel((v) => !v)}
          aria-label="Kiểm chứng tự động qua cầu nối — xem kết quả kiểm chứng"
          aria-expanded={showVerifyPanel}
          title="Kiểm chứng tự động: bản clone được mở thật trong Chrome của bạn qua cầu nối và đo ảnh/video/countdown/gallery/accordion/giá. Cầu nối tắt thì các mục ghi chưa kiểm chứng được."
          className="hidden h-8 shrink-0 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[13px] font-semibold text-[var(--text)] transition hover:bg-[var(--hover)] disabled:opacity-50 lg:flex"
        >
          {verifyBusy
            ? "Đang kiểm chứng…"
            : verifyReport?.blocked
              ? devMode
                ? "Kiểm chứng: ⛔ BLOCKED"
                : "Kiểm chứng: ⛔ Chưa đạt — đang bị chặn"
              : verifyReport?.shipStatus === "CLONE_READY"
                ? devMode
                  ? "Kiểm chứng: 🚀 CLONE_READY"
                  : "Kiểm chứng: ✓ Đạt"
                : verifyReport?.shipStatus === "BLOCKED"
                  ? devMode
                    ? `Kiểm chứng: ⛔ BLOCKED · ${(verifyReport.p0Blockers ?? [])[0]?.id ?? "P0"}`
                    : "Kiểm chứng: ⛔ Chưa đạt — còn mục lỗi nặng"
                  : verifyReport
                    ? devMode
                      ? `Kiểm chứng: ⏳ IN_PROGRESS · ✓ ${[...verifyReport.checks, ...verifyReport.parityChecks].filter((c) => c.state === "VERIFIED_PASS").length} · ✗ ${[...verifyReport.checks, ...verifyReport.parityChecks].filter((c) => c.state === "VERIFIED_FAIL").length} · ? ${[...verifyReport.checks, ...verifyReport.parityChecks].filter((c) => c.state === "UNVERIFIED").length}`
                      : `Kiểm chứng: ✓ ${[...verifyReport.checks, ...verifyReport.parityChecks].filter((c) => c.state === "VERIFIED_PASS").length} đạt · ✗ ${[...verifyReport.checks, ...verifyReport.parityChecks].filter((c) => c.state === "VERIFIED_FAIL").length} chưa đạt · ? ${[...verifyReport.checks, ...verifyReport.parityChecks].filter((c) => c.state === "UNVERIFIED").length} chưa kiểm chứng được`
                    : "Kiểm chứng: chưa chạy"}
        </button>
        {onOpenStoreSettings && (
          <button
            type="button"
            onClick={onOpenStoreSettings}
            aria-label="Mở cài đặt sản phẩm"
            title="Cài đặt sản phẩm — link AliExpress và logo cửa hàng"
            className="hidden h-8 shrink-0 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[13px] font-semibold text-[var(--text)] transition hover:bg-[var(--hover)] md:flex"
          >
            ⚙ Cài đặt sản phẩm
          </button>
        )}
        <button
          type="button"
          onClick={() => void doExportZip()}
          disabled={zipBusy}
          aria-label="Xuất bản Shopify (.zip)"
          title="Xuất bản Shopify (.zip) — đóng gói template OS 2.0 để tải về"
          className="flex h-8 shrink-0 items-center rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-3 text-[13px] font-semibold text-[var(--text)] transition hover:bg-[var(--border)] disabled:opacity-50"
        >
          {zipBusy ? "Đang xuất…" : "Xuất (.zip)"}
        </button>
        <button
          type="button"
          onClick={() => void saveSnapshotNow()}
          aria-label="Lưu — lưu snapshot phiên bản"
          title="Lưu — lưu một snapshot phiên bản của dự án (xem lại ở nút Phiên bản)"
          className="btn-primary flex h-8 shrink-0 items-center px-3 text-[13px]"
        >
          Lưu
        </button>
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => {
              setShowMoreMenu((v) => !v);
              setShowVersions(false);
            }}
            aria-label="Thao tác khác"
            aria-expanded={showMoreMenu}
            aria-haspopup="menu"
            title="Thao tác khác — Phiên bản, JSON và các bản xuất"
            className={`${tbBtnCls} w-8 px-0 ${showMoreMenu ? tbBtnOnCls : ""}`}
          >
            <DotsIcon />
          </button>
          {showMoreMenu && (
            <>
              <button
                type="button"
                aria-label="Đóng menu thao tác"
                onClick={() => setShowMoreMenu(false)}
                className="fixed inset-x-0 bottom-0 top-12 z-[95] cursor-default bg-transparent"
              />
              <div
              role="menu"
              aria-label="Thao tác khác — phiên bản, JSON và xuất bản"
              className="absolute right-0 top-10 z-[96] w-[280px] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 text-[var(--text)] shadow-2xl"
            >
              <button
                type="button"
                role="menuitem"
                aria-label="Lịch sử phiên bản"
                aria-expanded={showVersions}
                onClick={() => {
                  setShowVersions(true);
                  setShowMoreMenu(false);
                }}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition hover:bg-[var(--hover)]"
              >
                Version History
                <span aria-hidden className="text-[var(--dim)]">›</span>
              </button>
              <div className="mx-2 my-1 border-t border-[var(--border)]" />
              <button
                type="button"
                role="menuitem"
                aria-label="Sao chép JSON template"
                onClick={() => {
                  exportCopy();
                  setShowMoreMenu(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition hover:bg-[var(--hover)]"
              >
                <DownloadIcon />
                Sao chép JSON template
              </button>
              <button
                type="button"
                role="menuitem"
                aria-label="Xuất template JSON để tải về"
                onClick={() => {
                  exportDownload();
                  setShowMoreMenu(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition hover:bg-[var(--hover)]"
              >
                <DownloadIcon />
                Xuất template JSON
              </button>
              <button
                type="button"
                role="menuitem"
                aria-label="Tải media (.zip)"
                disabled={mediaBusy}
                onClick={() => {
                  setShowMoreMenu(false);
                  void exportMediaZip();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition hover:bg-[var(--hover)] disabled:opacity-50"
              >
                <DownloadIcon />
                {mediaBusy ? "Đang gom media…" : "Tải media (.zip)"}
              </button>
              <button
                type="button"
                role="menuitem"
                aria-label="Mở Local Preview (1 click)"
                disabled={bridgeBusy || localBusy}
                onClick={() => {
                  setShowMoreMenu(false);
                  void openLocalPreviewBridge();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition hover:bg-[var(--hover)] disabled:opacity-50"
              >
                <OpenInBrowserIcon />
                {bridgeBusy
                  ? "Đang mở Local Preview…"
                  : "Mở Local Preview (1 click)"}
              </button>
              <button
                type="button"
                role="menuitem"
                aria-label="Kiểm chứng qua cầu nối"
                disabled={verifyBusy}
                onClick={() => {
                  setShowMoreMenu(false);
                  void runVerification();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition hover:bg-[var(--hover)] disabled:opacity-50"
              >
                <OpenInBrowserIcon />
                {verifyBusy
                  ? "Đang kiểm chứng qua cầu nối…"
                  : "Kiểm chứng qua cầu nối"}
              </button>
              <button
                type="button"
                role="menuitem"
                aria-label="Local Preview (.zip)"
                disabled={localBusy}
                onClick={() => {
                  setShowMoreMenu(false);
                  void exportLocalPreview();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition hover:bg-[var(--hover)] disabled:opacity-50"
              >
                <DownloadIcon />
                {localBusy
                  ? "Đang đóng gói bản xem local…"
                  : "Local Preview (.zip)"}
              </button>
              <button
                type="button"
                role="menuitem"
                aria-label="Tải bản xem (.html)"
                disabled={singleBusy || localBusy}
                onClick={() => {
                  setShowMoreMenu(false);
                  void exportSingleFile();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition hover:bg-[var(--hover)] disabled:opacity-50"
              >
                <DownloadIcon />
                {singleBusy
                  ? "Đang tạo bản xem 1 file…"
                  : "Tải bản xem (.html)"}
              </button>
              <button
                type="button"
                role="menuitem"
                aria-label="Xuất sang Shopify (.zip)"
                disabled={zipBusy}
                onClick={() => {
                  setShowMoreMenu(false);
                  void exportZip();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-semibold transition hover:bg-[var(--hover)] disabled:opacity-50"
              >
                <DownloadIcon />
                {zipBusy ? "Đang đóng gói…" : "Xuất sang Shopify (.zip)"}
              </button>
              </div>
            </>
          )}
          {showVersions && (
            <div
              role="menu"
              aria-label="Danh sách snapshot phiên bản"
              className="absolute right-0 top-10 z-[96] w-[300px] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2 text-[var(--text)] shadow-2xl"
            >
              <p className="px-2 py-1 text-[12px] font-bold uppercase tracking-wide text-[var(--dim)]">
                Version History
              </p>
              {!analysisId ? (
                <p className="px-2 py-1 text-[13px] leading-relaxed text-[var(--dim)]">
                  Bản nháp này chưa gắn với dự án đã lưu nên chưa có
                  snapshot. Phân tích một link hoặc mở lại bản clone
                  đã lưu, rồi bấm Save để tạo phiên bản.
                </p>
              ) : snapshots.length === 0 ? (
                <p className="px-2 py-1 text-[13px] leading-relaxed text-[var(--dim)]">
                  Chưa có snapshot nào — bấm Save để lưu phiên bản đầu
                  tiên của dự án này.
                </p>
              ) : (
                <ul className="max-h-[300px] overflow-y-auto">
                  {snapshots.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        role="menuitem"
                        aria-label={`Khôi phục phiên bản ${s.label}`}
                        onClick={() => void restoreVersionSnapshot(s.id)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-[13px] transition hover:bg-[var(--hover)]"
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-semibold">
                            {s.label}
                          </span>
                          <span className="block text-[12px] text-[var(--dim)]">
                            {new Date(s.createdAt).toLocaleString("vi-VN")}
                          </span>
                        </span>
                        <span className="shrink-0 font-semibold text-[var(--accent-strong)]">
                          Khôi phục
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                onClick={() => setShowVersions(false)}
                aria-label="Đóng danh sách phiên bản"
                className="mt-1 w-full rounded-lg px-2 py-1.5 text-[13px] font-semibold text-[var(--dim)] transition hover:bg-[var(--hover)]"
              >
                Đóng
              </button>
            </div>
          )}
        </div>
      </header>
      {zipStalePrompt && (
        <div
          role="alertdialog"
          aria-label="Cảnh báo bản chụp cũ"
          className="relative z-[94] shrink-0 border-b border-[#f0d48a] bg-[#fdf6e0] px-4 py-3 text-[13px] leading-relaxed text-[#6b5410]"
        >
          <p className="font-semibold">
            Bản chụp nguồn đã {zipStalePrompt.ageDays} ngày tuổi
            {zipStalePrompt.hard
              ? " — đã quá hạn Vault 14 ngày."
              : "."}
          </p>
          <p className="mt-0.5">
            Nội dung/giá trong bản nháp vẫn là của bản chụp cũ
            (chưa chạy Replace All). Xuất bản bây giờ vẫn được —
            file .zip sẽ kèm capture-provenance.json ghi rõ thời
            điểm chụp.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {zipStalePrompt.hard ? (
              <>
                <button
                  type="button"
                  className="rounded-md bg-[var(--hover)] px-3 py-1.5 font-semibold text-white"
                  onClick={() => {
                    try {
                      window.sessionStorage.setItem(
                        "csp-sync-requested",
                        "1",
                      );
                    } catch {
                      // The note below still tells the owner
                      // where Sync lives.
                    }
                    setZipStalePrompt(null);
                    setZipReport({
                      ok: true,
                      lines: [
                        "Hãy quay lại trang chính (Dashboard) — Autopilot sẽ tự chạy [Sync 4 Benchmarks] khi mở lại, rồi xuất .zip từ bản chụp mới.",
                      ],
                    });
                  }}
                >
                  Sync bản mới trước
                </button>
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    setZipStalePrompt(null);
                    void doExportZip();
                  }}
                >
                  Vẫn xuất bản lưu trữ này
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="rounded-md bg-[var(--hover)] px-3 py-1.5 font-semibold text-white"
                  onClick={() => {
                    setZipStalePrompt(null);
                    void doExportZip();
                  }}
                >
                  Xuất .zip như hiện tại
                </button>
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    try {
                      window.sessionStorage.setItem(
                        "csp-sync-requested",
                        "1",
                      );
                    } catch {
                      // See the hard branch note.
                    }
                    setZipStalePrompt(null);
                    setZipReport({
                      ok: true,
                      lines: [
                        "Hãy quay lại trang chính (Dashboard) — Autopilot sẽ tự chạy [Sync 4 Benchmarks] khi mở lại, rồi xuất .zip từ bản chụp mới.",
                      ],
                    });
                  }}
                >
                  Sync bản mới trước
                </button>
              </>
            )}
            <button
              type="button"
              className="underline"
              onClick={() => setZipStalePrompt(null)}
            >
              Để sau
            </button>
          </div>
        </div>
      )}
      {zipReport && (
        <div
          role="status"
          className={`relative z-[94] shrink-0 border-b px-4 py-2 text-[13px] leading-relaxed ${
            zipReport.ok
              ? "border-[#95d5b2] bg-[#eafaf1] text-[#14532d]"
              : "border-[#f5c6c6] bg-[#fdf0f0] text-[#7f1d1d]"
          }`}
        >
          <button
            type="button"
            aria-label="Đóng thông báo xuất .zip"
            onClick={() => setZipReport(null)}
            className="absolute right-2 top-1.5 rounded px-1.5 py-0.5 font-bold opacity-70 hover:opacity-100"
          >
            ✕
          </button>
          <p className="font-bold">
            {zipReport.ok
              ? "✓ Gói Shopify OS 2.0 đã sẵn sàng"
              : "⚠ Chưa xuất được gói .zip — validator chặn:"}
          </p>
          <ul className="list-inside list-disc pr-6">
            {zipReport.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </div>
      )}
      {showVerifyPanel && (
        <div
          role="region"
          aria-label="Kết quả kiểm chứng tự động qua cầu nối"
          className="relative z-[94] max-h-[46vh] shrink-0 overflow-y-auto border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-[13px] leading-relaxed text-[var(--text)] shadow-sm"
        >
          <button
            type="button"
            aria-label="Đóng ngăn kiểm chứng"
            onClick={() => setShowVerifyPanel(false)}
            className="absolute right-2 top-1.5 rounded px-1.5 py-0.5 font-bold opacity-70 hover:opacity-100"
          >
            ✕
          </button>
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <p className="font-bold">Kiểm chứng tự động qua cầu nối</p>
            {verifyReport && (
              <span className="text-[12px] text-[var(--dim)]">
                {new Date(verifyReport.generatedAt).toLocaleString("vi-VN")}
                {verifyReport.bridgeOnline
                  ? " · đo thật trong Chrome của bạn"
                  : " · chưa gọi được cầu nối — chưa đo được"}
              </span>
            )}
            <button
              type="button"
              onClick={() => void runVerification()}
              disabled={verifyBusy}
              aria-label="Chạy lại kiểm chứng qua cầu nối"
              className="rounded-md border border-[var(--border)] px-2 py-0.5 text-[12px] font-semibold transition hover:bg-[var(--hover)] disabled:opacity-50"
            >
              {verifyBusy ? "Đang kiểm chứng…" : "Chạy lại"}
            </button>
          </div>
          {verifyReport?.blocked && (
            <p
              role="alert"
              className="mt-1.5 rounded-md border border-[#7a271a] bg-[#2b110d] px-2.5 py-1.5 text-[12.5px] font-semibold text-[#ffb4a8]"
            >
              {verifyReport.blocked.state === "BLOCKED_STALE_MANIFEST"
                ? `⛔ BỊ CHẶN — BẢN GHI NGUỒN ĐÃ CŨ${devMode ? " (BLOCKED_STALE_MANIFEST)" : ""}: `
                : verifyReport.blocked.state === "BLOCKED_STALE_COMPANION_CAPTURE"
                  ? `⛔ BỊ CHẶN — BẢN GHI COMPANION ĐÃ CŨ${devMode ? " (BLOCKED_STALE_COMPANION_CAPTURE)" : ""}: `
                  : `⛔ BỊ CHẶN — LỆCH BẢN DỰNG${devMode ? " (BLOCKED_BUILD_MISMATCH)" : ""}: `}
              {verifyReport.blocked.detail} Kết quả lần này KHÔNG
              được tính là đạt, dù các mục bên dưới hiện gì đi nữa.
            </p>
          )}
          {devMode && verifyReport?.captureInfo && (
            <p className="mt-1 text-[11.5px] text-[var(--dim)]">
              Bản ghi nguồn: Companion{" "}
              {verifyReport.captureInfo.companionVersion ?? "?"} · hợp
              đồng đầu dò {verifyReport.captureInfo.probeContractVersion ?? "?"} ·
              ghi lúc {verifyReport.captureInfo.capturedAt ?? "?"} · bản
              dựng kiểm chứng {verifyReport.captureInfo.buildId ?? BUILD_ID}
            </p>
          )}
          {verifyBusy && !verifyReport && (
            <p className="mt-1 text-[12px] text-[var(--dim)]">
              Đang đóng gói bản clone, đẩy qua cầu nối và chờ đầu dò
              trong Chrome của bạn đo xong…
            </p>
          )}
          {autoJobNote && (
            <p className="mt-1 rounded-md bg-[var(--surface-alt)] px-2 py-1 text-[12px] font-semibold text-[var(--text)]">
              {autoJobNote}
            </p>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-[var(--dim)]">
            <span className="font-semibold">Ghép cặp kiểm chứng tự động:</span>
            {pairingDone && !pairingEditing ? (
              <>
                <span>đã ghép cặp ✓ — tab app đang mở sẽ tự nhận việc kiểm chứng được xếp từ server</span>
                <button
                  type="button"
                  onClick={() => {
                    setPairingEditing(true);
                    setPairingNote("");
                  }}
                  className="rounded-md border border-[var(--border)] px-2 py-0.5 font-semibold text-[var(--text)] transition hover:bg-[var(--hover)]"
                >
                  Ghép cặp lại
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void api
                      .clearPairingSecret({})
                      .then(() => {
                        setPairingDone(false);
                        setPairingEditing(false);
                        setPairingNote(
                          "Đã huỷ ghép cặp — việc kiểm chứng sẽ không được tự nhận nữa cho tới khi ghép cặp lại.",
                        );
                      })
                      .catch(() =>
                        setPairingNote("Không huỷ được ghép cặp — thử lại."),
                      );
                  }}
                  className="rounded-md border border-[var(--border)] px-2 py-0.5 font-semibold text-[#b42318] transition hover:bg-[#fef3f2]"
                >
                  Huỷ ghép cặp
                </button>
              </>
            ) : (
              <>
                <input
                  name="secret"
                  type="password"
                  value={pairingInput}
                  onChange={(e) => setPairingInput(e.target.value)}
                  placeholder="Mã ghép cặp (tự đặt, ≥16 ký tự)"
                  aria-label="Mã ghép cặp kiểm chứng tự động"
                  className="w-52 rounded-md border border-[var(--border)] px-2 py-0.5 text-[12px] text-[var(--text)]"
                />
                <button
                  type="button"
                  disabled={pairingInput.trim().length < 16}
                  onClick={() => {
                    void api
                      .setPairingSecret({ secret: pairingInput.trim() })
                      .then(() => {
                        setPairingDone(true);
                        setPairingEditing(false);
                        setPairingInput("");
                        setPairingNote("Đã lưu mã ghép cặp ✓");
                      })
                      .catch(() =>
                        setPairingNote("Không lưu được mã — thử lại."),
                      );
                  }}
                  className="rounded-md border border-[var(--border)] px-2 py-0.5 font-semibold text-[var(--text)] transition hover:bg-[var(--hover)] disabled:opacity-50"
                >
                  Lưu mã
                </button>
                {pairingDone && (
                  <button
                    type="button"
                    onClick={() => setPairingEditing(false)}
                    className="rounded-md border border-[var(--border)] px-2 py-0.5 font-semibold text-[var(--text)] transition hover:bg-[var(--hover)]"
                  >
                    Giữ mã cũ
                  </button>
                )}
                <span>
                  Tự đặt một mã bất kỳ rồi gõ vào đây một lần — mã là
                  công tắc bật cơ chế tự nhận việc (server chỉ giữ bản
                  băm của mã).
                </span>
              </>
            )}
            {pairingNote && <span>{pairingNote}</span>}
          </div>
          {verifyReport && (
            <>
              {/* Ratchet strip (Handoff 4B WS4): SHIP_STATUS +
                  P0 hard blockers + lock/ledger counts replace
                  the retired 0-100 headline in the control
                  plane. Counts come from docs/qa via the build
                  stamp (ratchet-info.ts). */}
              <div className="mt-1 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-[12px] text-[var(--text)]">
                <span className="font-bold">
                  {verifyReport.shipStatus === "CLONE_READY"
                    ? "🚀 CLONE_READY"
                    : verifyReport.shipStatus === "BLOCKED"
                      ? "⛔ BLOCKED"
                      : "⏳ IN_PROGRESS"}
                </span>
                {(verifyReport.p0Blockers ?? []).length > 0 && (
                  <span className="ml-2 font-semibold text-[#b42318]">
                    P0:{" "}
                    {(verifyReport.p0Blockers ?? [])
                      .map((b) => b.id)
                      .join(" · ")}
                  </span>
                )}
                <span className="ml-2 text-[var(--dim)]">
                  Khoá ratchet: {RATCHET_LOCKED_SECTIONS} section ·{" "}
                  {RATCHET_LOCKED_DEFECTS} lỗi đã khoá · {RATCHET_OPEN_DEFECTS}{" "}
                  lỗi đang mở (sổ docs/qa)
                </span>
                {(verifyReport.p0Blockers ?? []).map((b) => (
                  <p key={b.id} className="mt-1 text-[#b42318]">
                    <span className="font-bold">{b.id}:</span> {b.detail}
                  </p>
                ))}
              </div>
              <ul className="mt-1 divide-y divide-[#f1f2f3]">
                {verifyReport.checks.map((c) => (
                  <VerifyCheckRow key={c.id} check={c} />
                ))}
              </ul>
              <p className="mt-2 font-bold">
                Đối chiếu hành vi với trang nguồn
              </p>
              <ul className="divide-y divide-[#f1f2f3]">
                {verifyReport.parityChecks.map((c) => (
                  <VerifyCheckRow key={c.id} check={c} />
                ))}
              </ul>
              {verifyReport.patchesApplied.length > 0 && (
                <div className="mt-2 rounded-lg bg-[#eafaf1] px-3 py-2 text-[12px] text-[#14532d]">
                  <p className="font-bold">
                    Đã vá tự động (1 vòng, chỉ lỗi dữ liệu trong danh
                    sách cho phép) — bấm "Chạy lại" để đo lại sau vá:
                  </p>
                  <ul className="list-inside list-disc">
                    {verifyReport.patchesApplied.map((p, i) => (
                      <li key={i}>{p.description}</li>
                    ))}
                  </ul>
                </div>
              )}
              {verifyReport.patchesRejected.length > 0 && (
                <div className="mt-2 rounded-lg bg-[#fdf0f0] px-3 py-2 text-[12px] text-[#7f1d1d]">
                  <p className="font-bold">
                    Vá bị loại vì sẽ làm giảm nội dung đã đối chiếu:
                  </p>
                  <ul className="list-inside list-disc">
                    {verifyReport.patchesRejected.map((p, i) => (
                      <li key={i}>
                        {p.description} — {p.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {exportMsg && (
        <p
          role="status"
          className="fixed bottom-4 left-1/2 z-[95] max-w-[92vw] -translate-x-1/2 truncate rounded-full bg-[var(--hover)] px-4 py-2 text-[13px] font-medium text-white shadow-xl"
        >
          {exportMsg}
        </p>
      )}

      {/* Source-comparison modal (shell round, 2026-11-27): the
          full pipeline gate detail that used to sit as an
          always-open box at the bottom of the sidebar. The sidebar
          now shows only the subtle badge; this modal carries the
          verdict, divergences by level, source-trace flags and
          skipped unmapped blocks — same data, on demand. */}
      {showGate && (
        <div
          className="fixed inset-0 z-[97] flex items-center justify-center bg-black/40 p-4"
          onClick={() => setShowGate(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Chi tiết đối chiếu trang gốc"
            className="max-h-[80vh] w-full max-w-[520px] overflow-y-auto rounded-2xl bg-[var(--surface)] p-5 text-[var(--text)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <p className="text-[13px] font-semibold">
                Đối chiếu trang gốc
                {form.analysisDiff
                  ? ` — khớp ${form.analysisDiff.score}/100 · ${form.analysisDiff.rounds} vòng`
                  : ""}
              </p>
              <button
                type="button"
                onClick={() => setShowGate(false)}
                aria-label="Đóng chi tiết đối chiếu"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#5c5f62] transition hover:bg-[var(--hover)]"
              >
                ✕
              </button>
            </div>
            <div className="mt-2 text-[13px] leading-relaxed">
              {coverage && (
                <div className="mt-1.5 rounded-lg border border-[var(--border)] px-3 py-2">
                  <p className="font-semibold">
                    Độ phủ thư viện: {coverage.score.nativePct}% native
                  </p>
                  <p className="mt-1 text-[var(--dim)]">
                    Tổng {coverage.score.total} vùng · Tier 1 (native):{" "}
                    {coverage.score.tier1} · Tier 2 (generic):{" "}
                    {coverage.score.tier2} · Tier 3 (chẩn đoán):{" "}
                    {coverage.score.tier3} · cần hydrate:{" "}
                    {coverage.score.hydration} · bỏ qua:{" "}
                    {coverage.score.ignored} ·{" "}
                    {coverage.assignments.length} vùng đã gán ·{" "}
                    {coverage.unknownCandidates.length} ứng viên chưa
                    nhận diện
                  </p>
                </div>
              )}
              {form.hydrationRequired === true && (
                <div className="mt-1.5 rounded-lg border border-[#d97706] bg-[#fffbeb] px-3 py-2 text-[#78350f]">
                  <p className="font-semibold">Trang nguồn cần hydrate (JS)</p>
                  {form.hydrationReason && <p className="mt-1">{form.hydrationReason}</p>}
                  <p className="mt-1">
                    Trang này render bằng JS — hãy chụp bằng Chrome
                    Companion hoặc Paste Rendered HTML
                  </p>
                  {(form.suspectedScripts ?? []).length > 0 && (
                    <p className="mt-1 text-[var(--dim)]">
                      Script nghi vấn: {(form.suspectedScripts ?? []).join(", ")}
                    </p>
                  )}
                </div>
              )}
              {(form.stepStatuses ?? [])
                .filter((s) => !s.ok)
                .map((s) => (
                  <p key={s.step} className="mt-1.5">
                    <span className="mr-1 rounded bg-[#fdeceb] px-1 py-px text-[11px] font-bold text-[#b42318]">
                      BƯỚC LỖI
                    </span>
                    {stepStatusLabel(s.step)} — {s.message}
                  </p>
                ))}
              {(form.analysisDiff?.items ?? []).map((it, i) => (
                <p key={i} className="mt-1.5">
                  <span
                    className={`mr-1 rounded px-1 py-px text-[11px] font-bold ${
                      it.level === "critical"
                        ? "bg-[#fdeceb] text-[#b42318]"
                        : "bg-[#fef6e0] text-[#8a6d00]"
                    }`}
                  >
                    {it.level === "critical" ? "CRITICAL" : "WARNING"}
                  </span>
                  {it.message}
                </p>
              ))}
              {(form.sourceFlags ?? []).map((f, i) => (
                <p key={`flag-${i}`} className="mt-1.5">
                  <span className="mr-1 rounded bg-[var(--surface-alt)] px-1 py-px text-[11px] font-bold text-[#175cd3]">
                    {f.kind === "email" ? "EMAIL NGUỒN" : "THƯƠNG HIỆU NGUỒN"}
                  </span>
                  “{f.term}” trong {f.field} — hãy sửa thành thương
                  hiệu của bạn.
                </p>
              ))}
              {(form.unmappedNotes ?? []).map((n, i) => (
                <p key={`note-${i}`} className="mt-1.5 text-[var(--dim)]">
                  {n}
                </p>
              ))}
              {gateIssueCount === 0 && (
                <p className="mt-1.5 text-[#0c5132]">
                  Không còn điểm lệch nào — bản clone khớp trang gốc ở
                  mọi mục cổng kiểm tra được.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Left Sidebar — outer shell round (user spec 2026-11-27):
            300px white rail, grey-200 right border (user
            2026-11-27 15:23: BOTH side panels are 300px — equal
            width — superseding the earlier 272px/320px pair). A
            fixed header
            shows the template name + a Preview product card (the
            clone's own product, first gallery image as thumbnail,
            pencil jumps back to the form where the product is
            edited); below it the mode content scrolls on its own
            (thin scrollbar); at the bottom, in Sections mode, the
            source-comparison verdict is ONE subtle badge that opens
            a modal — the old always-open debug box is gone. Content
            follows the top bar's sidebar mode: Sections tree
            (default), Theme settings, or App embeds. Hidden in
            Fullscreen mode. */}
        {!fullscreen && (
        <nav
          aria-label={
            sidebarMode === "sections"
              ? "Module của trang — kéo để sắp xếp lại"
              : sidebarMode === "theme"
                ? "Cài đặt giao diện"
                : "Ứng dụng nhúng"
          }
          className="flex max-h-[38vh] shrink-0 flex-col border-b border-[var(--border)] bg-[var(--surface)] text-[var(--text)] md:max-h-none md:w-[240px] md:border-b-0 md:border-r"
        >
          <div className="shrink-0 border-b border-[var(--border)] px-3 pb-3 pt-2.5">
            <p className="truncate text-[13px] font-semibold text-[var(--text)]">
              {templateName}
            </p>
            <div className="mt-2 flex items-center gap-2.5 rounded-lg border border-[var(--border)] p-2">
              {previewThumb ? (
                <span
                  aria-hidden
                  data-shell-media-placeholder
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[#232d3d] text-sm"
                >
                  🖼
                </span>
              ) : (
                <span
                  aria-hidden
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[var(--surface-alt)] text-[var(--dim)]"
                >
                  <SectionsIcon className="h-5 w-5" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--dim)]">
                  Preview
                </p>
                <p className="truncate text-[13px] font-medium leading-snug text-[var(--text)]">
                  {form.productName || "Sản phẩm"}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Về form để sửa sản phẩm đang xem trước"
                title="Sửa sản phẩm (tên, giá, ảnh) ở form"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#5c5f62] transition hover:bg-[var(--hover)] hover:text-[var(--text)]"
              >
                <PencilIcon />
              </button>
            </div>
          </div>
          <div
            ref={railRef}
            className="csp-thin-scroll flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden py-2"
          >
          {sidebarMode === "theme" ? (
            <div
              className="px-4 py-2"
              style={
                {
                  "--surface": "#ffffff",
                  "--surface-alt": "#f6f6f7",
                  "--text": "#202223",
                  "--dim": "#6d7175",
                  "--border": "#d2d5d9",
                } as React.CSSProperties
              }
            >
              <p className="text-[13px] font-semibold text-[var(--text)]">
                Brand &amp; Store Settings
              </p>
              <div className="mt-3 space-y-4">
                <PText
                  label="New Brand Name — tên thương hiệu mới"
                  value={form.brand}
                  onChange={(v) => onPatch({ brand: v })}
                />
                <PColor
                  label="Màu nhấn (accent)"
                  value={form.accentHex}
                  onChange={(v) => onPatch({ accentHex: v })}
                />
                <PText
                  label="New Logo — Logo URL"
                  value={form.logoUrl}
                  onChange={(v) => onPatch({ logoUrl: v })}
                  placeholder="https://… (trống = hiện tên thương hiệu)"
                />
                <PText
                  label="Support Email — email hỗ trợ"
                  value={form.supportEmail ?? ""}
                  onChange={(v) => onPatch({ supportEmail: v })}
                  placeholder="support@cuahang.com"
                />
                <PText
                  label="Currency — tiền tệ"
                  value={form.currency}
                  onChange={(v) => onPatch({ currency: v })}
                  placeholder="USD"
                />
                <PText
                  label="URL checkout đích (tuỳ chọn)"
                  value={form.checkoutUrl ?? ""}
                  onChange={(v) => onPatch({ checkoutUrl: v })}
                  placeholder="https://… (trống = dùng form sản phẩm native của Shopify)"
                />
              </div>
              <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">
                Áp cho toàn bộ trang clone: logo/tên thương hiệu ở đầu
                trang và màu nhấn của nút, giá và các điểm highlight —
                cùng các trường ở bước Branding của wizard. Nút mua
                trong bản xuất: có URL checkout thì trỏ tới đó, để
                trống thì gói .zip dùng form native{" "}
                {"{% form 'product', product %}"} của Shopify.
              </p>
              <div className="mt-4 border-t border-[var(--border)] pt-3">
                <p className="text-[13px] font-semibold text-[var(--text)]">
                  Thay brand/email nguồn hàng loạt
                </p>
                {(form.sourceFlags ?? []).length > 0 ? (
                  <ul className="mt-1.5 space-y-1">
                    {(form.sourceFlags ?? []).map((f, i) => (
                      <li
                        key={i}
                        className="rounded-md bg-[#fff7ed] px-2 py-1 text-xs leading-relaxed text-[#7c2d12]"
                      >
                        {f.kind === "email" ? "✉" : "®"}{" "}
                        <strong>{f.term}</strong> — trong {f.field}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
                    Không còn brand/email của trang mẫu bị gắn cờ
                    trong nội dung.
                  </p>
                )}
                <button
                  type="button"
                  onClick={runReplaceAll}
                  disabled={(form.sourceFlags ?? []).length === 0}
                  aria-label="Replace All — thay toàn bộ brand và email nguồn đã gắn cờ"
                  className="mt-2 flex h-8 w-full items-center justify-center rounded-md bg-[var(--hover)] px-3 text-[13px] font-semibold text-white transition hover:bg-[#2e2e33] disabled:opacity-50"
                >
                  Replace All — thay toàn bộ
                </button>
                {brandMsg && (
                  <p role="status" className="mt-2 text-xs leading-relaxed text-[#14532d]">
                    {brandMsg}
                  </p>
                )}
              </div>
            </div>
          ) : sidebarMode === "apps" ? (
            <div className="px-4 py-2">
              <p className="text-[13px] font-semibold text-[var(--text)]">
                App embeds
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
                Các khe chờ app trên trang clone — bật/tắt tại đây
                giống hệt bật/tắt module trong cây Sections. App thật
                (bundle, countdown, review) được cài trong Shopify và
                chèn vào đúng khe này khi gắn template.
              </p>
              <div className="mt-2">
                {(
                  [
                    ["sale_banner", "Sale Banner — khe chờ bundle app"],
                    ["countdown", "Countdown — khe chờ app đếm ngược"],
                    ["sticky_bar", "Sticky Bar — thanh mua dính"],
                  ] as const
                ).map(([id, label]) => {
                  const st = modules.find((m) => m.id === id);
                  return (
                    <div
                      key={id}
                      className="flex h-[35px] items-center gap-2 text-[13px] text-[var(--text)]"
                    >
                      <span aria-hidden className="shrink-0 text-[13px] text-[var(--dim)]">
                        ▤
                      </span>
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      {st ? (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={st.enabled}
                          aria-label={`${st.enabled ? "Tắt" : "Bật"} ${label}`}
                          onClick={() => toggleModule(id)}
                          className={`relative h-5 w-9 shrink-0 rounded-full transition ${st.enabled ? "bg-[var(--accent)]" : "bg-[var(--hover)]"}`}
                        >
                          <span
                            aria-hidden
                            className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${st.enabled ? "left-[18px]" : "left-0.5"}`}
                          />
                        </button>
                      ) : (
                        <span className="shrink-0 text-xs text-[var(--dim)]">
                          chưa có trên trang
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <>
          {headerNodes.length > 0 && (
            <>
              <p className="flex h-[28px] items-center px-[18px] text-[13px] font-semibold text-[var(--text)]">
                Header
              </p>
              {headerNodes.map((node) => renderTreeNode(node, 0))}
            </>
          )}
          <p className="flex h-[28px] items-center px-[18px] mt-1 text-[13px] font-semibold text-[var(--text)]">
            Template
          </p>
          {templateNodes.map((node) => renderTreeNode(node, 0))}
          <button
            type="button"
            aria-label="Thêm mục"
            onClick={() => {
              const lastTemplate = [...modules]
                .reverse()
                .find(
                  (m) => !HEADER_REGION.has(m.id) && !FOOTER_REGION.has(m.id),
                );
              const anchorId =
                lastTemplate?.id ?? modules[modules.length - 1]?.id;
              if (anchorId) setInsertAfter({ id: anchorId, where: "after" });
            }}
            className="mt-0.5 flex items-center gap-1.5 rounded-lg py-1.5 pl-[18px] pr-2 text-left text-[13px] font-medium text-[var(--accent-strong)] transition hover:bg-[var(--hover)]"
          >
            <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-current text-[13px] font-semibold leading-none">+</span>
            Add section
          </button>
          {footerNodes.length > 0 && (
            <>
              <p className="flex h-[28px] items-center px-[18px] mt-1 text-[13px] font-semibold text-[var(--text)]">
                Footer
              </p>
              {footerNodes.map((node) => renderTreeNode(node, 0))}
            </>
          )}
            </>
          )}
          </div>
          {sidebarMode === "sections" && hasGate && (
            <div className="shrink-0 border-t border-[var(--border)] px-2 py-1.5">
              <button
                type="button"
                onClick={() => setShowGate(true)}
                aria-label="Xem chi tiết đối chiếu trang gốc"
                title="Đối chiếu trang gốc — bấm để xem chi tiết"
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-[var(--hover)]"
              >
                <span
                  aria-hidden
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    gateIssueCount > 0 ? "bg-[#d72c0d]" : "bg-[#008060]"
                  }`}
                />
                <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-[var(--text)]">
                  Đối chiếu trang gốc
                  {form.analysisDiff
                    ? ` — khớp ${form.analysisDiff.score}/100`
                    : ""}
                  {coverage
                    ? ` · Độ phủ thư viện: ${coverage.score.nativePct}% native`
                    : ""}
                </span>
                {gateIssueCount > 0 && (
                  <span className="shrink-0 rounded-full bg-[#fdeceb] px-1.5 py-px text-[11px] font-bold text-[#b42318]">
                    {gateIssueCount}
                  </span>
                )}
              </button>
            </div>
          )}
        </nav>
        )}

        {/* UI Round P0 (2B, user decision 2026-12-07): the
            bridge canvas page is EMBEDDED in the center column
            in an iframe. The framed page is served by the bridge
            from its own origin, so its ./blobs media resolves
            there — this is NOT the retired in-shell canvas
            (nothing renders in this document; Architecture D's
            control-plane split stands). Selection arrives via
            the overlay's postMessage fast path, bridge poll as
            fallback. The two old status cards are gone: push
            state lives in the strip's status popover, the Draft
            Overview behind its toggle. Desktop/Mobile resizes
            the iframe (100% / 390px). */}
        <div
          ref={canvasRef}
          className="csp-editor-canvas relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg)]"
        >
{form.hydrationRequired === true && (
            <div
              role="alert"
              className="mx-auto mb-3 max-w-[720px] rounded-xl border border-[#d97706] bg-[#fffbeb] px-4 py-3 text-[13px] leading-relaxed text-[#78350f] shadow"
            >
              <p className="font-bold">Trang nguồn render bằng JS (cần hydrate)</p>
              {form.hydrationReason && <p className="mt-0.5">{form.hydrationReason}</p>}
              <p className="mt-0.5">
                Trang này render bằng JS — hãy chụp bằng Chrome Companion
                hoặc Paste Rendered HTML
              </p>
            </div>
          )}
                    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-1.5">
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowCanvasStatus((v) => !v)}
                aria-expanded={showCanvasStatus}
                aria-label="Trạng thái canvas — bấm để xem chi tiết"
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                  canvasPush.status === "error"
                    ? "border-[#f3b8ae] text-[#f87171]"
                    : canvasPush.status === "ok"
                      ? "border-[#95d5b2] text-[#34d399]"
                      : "border-[var(--border)] text-[var(--dim)]"
                }`}
              >
                {canvasPush.status === "pushing"
                  ? "Canvas: đang đẩy…"
                  : canvasPush.status === "ok"
                    ? `Canvas: đã đẩy ${canvasPush.version ?? ""}`
                    : canvasPush.status === "error"
                      ? "Canvas: đẩy lỗi"
                      : "Canvas: chưa đẩy"}
              </button>
              {showCanvasStatus && (
                <div className="absolute left-0 top-8 z-30 w-[340px] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-2xl">
<dl className="mt-3 space-y-1 text-[12.5px] leading-relaxed text-[var(--text)]">
              <div className="flex gap-2">
                <dt className="w-[110px] shrink-0 font-semibold text-[var(--dim)]">Tab canvas</dt>
                <dd>
                  {canvasSeen
                    ? canvasSeen.version === canvasPush.version
                      ? "Đang mở · đúng bản mới nhất"
                      : `Đang mở · bản ${canvasSeen.version}`
                    : "Chưa thấy tab canvas — bấm “Mở canvas”"}
                </dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-[110px] shrink-0 font-semibold text-[var(--dim)]">Đang chọn</dt>
                <dd>{sel ?? "— (bấm trên tab canvas hoặc chọn ở cây)"}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-[110px] shrink-0 font-semibold text-[var(--dim)]">Chế độ xem</dt>
                <dd>{device === "desktop" ? "Máy tính" : "Điện thoại (trang bóp còn 375px)"}</dd>
              </div>
            </dl>
{canvasPush.status === "error" && canvasPush.error && (
              <p role="alert" className="mt-2 text-[12.5px] font-medium text-[#b42318]">
                {canvasPush.error} Kiểm tra cầu nối đang chạy và
                Companion đã nối.
              </p>
            )}
{canvasOpenNotice && !canvasSeen && (
              <div
                role="alert"
                className="mt-2 rounded-lg border border-[#f5c36b] bg-[#fffaf0] px-3 py-2 text-[12.5px] leading-relaxed text-[#7a4a00]"
              >
                Đã đẩy bản mới nhất lên cầu nối nhưng{" "}
                <strong>tab canvas chưa mở</strong> — trình duyệt
                có thể đã chặn tab do cầu nối mở tự động. Mở
                thủ công tại:{" "}
                <a
                  href={canvasOpenNotice.url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold underline break-all"
                >
                  {canvasOpenNotice.url}
                </a>{" "}
                (bấm để mở, hoặc copy địa chỉ này dán vào tab
                mới).
              </div>
            )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCanvasFrameNonce((n) => n + 1);
                        void pushCanvas(false);
                      }}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-1.5 text-[13px] font-semibold text-[var(--text)] transition hover:bg-[var(--border)]"
                    >
                      Đẩy bản mới nhất
                    </button>
                  </div>
                </div>
              )}
            </div>
            <span className="min-w-0 flex-1 truncate text-xs text-[var(--dim)]">
              {sel ? `Đang chọn: ${sel}` : "Bấm vào một phần trên canvas để chọn"}
            </span>
            <button
              type="button"
              onClick={() => setShowOverview((v) => !v)}
              aria-expanded={showOverview}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-1.5 text-[13px] font-semibold text-[var(--text)] transition hover:bg-[var(--border)]"
            >
              Tổng quan
            </button>
            <button
              type="button"
              onClick={() => {
                setCanvasFrameNonce((n) => n + 1);
                void pushCanvas(true);
              }}
              className="btn-primary px-3 py-1.5 text-[13px]"
            >
              Mở tab canvas
            </button>
          </div>
          <div className="relative flex min-h-0 flex-1 justify-center overflow-hidden">
            {canvasFrameSrc ? (
              <iframe
                key={canvasFrameNonce}
                ref={canvasIframeRef}
                title="Canvas — trang cầu nối"
                src={canvasFrameSrc}
                className="h-full border-0 bg-white"
                style={{ width: device === "mobile" ? 390 : "100%" }}
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-sm text-[var(--dim)]">
                Đang đẩy bản clone lên cầu nối…
              </div>
            )}
{sel && header && (
            <div
              role="toolbar"
              aria-label={`Thanh công cụ nhanh cho ${header.title}`}
              className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-lg bg-[#1f2733] px-1.5 py-1 text-white shadow-xl"
            >
              <span className="max-w-[200px] flex-1 truncate px-1 text-[11px] font-bold">
                {header.title}
              </span>
              <button
                type="button"
                aria-label={`Di chuyển ${header.title} lên`}
                onClick={() =>
                  selModule === "details" && selBlock
                    ? moveDetailsBlock(selBlock, -1)
                    : moveModule(selModule, -1)
                }
                className="flex h-7 w-7 items-center justify-center rounded-md text-sm hover:bg-[var(--surface)]/15"
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={`Di chuyển ${header.title} xuống`}
                onClick={() =>
                  selModule === "details" && selBlock
                    ? moveDetailsBlock(selBlock, 1)
                    : moveModule(selModule, 1)
                }
                className="flex h-7 w-7 items-center justify-center rounded-md text-sm hover:bg-[var(--surface)]/15"
              >
                ↓
              </button>
              {!sel.includes(":") ? (
                <button
                  type="button"
                  aria-label={`Ẩn hoặc hiện ${header.title}`}
                  onClick={() => toggleModule(sel)}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-sm hover:bg-[var(--surface)]/15"
                >
                  👁
                </button>
              ) : selBlock !== "heading" && !isSplitTitleText ? (
                <button
                  type="button"
                  aria-label={`Ẩn hoặc hiện block ${header.title}`}
                  aria-pressed={blockHidden(form, sel)}
                  onClick={() => toggleBlockHidden(sel)}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-sm hover:bg-[var(--surface)]/15"
                >
                  👁
                </button>
              ) : null}
              {floatDelete && (
                <button
                  type="button"
                  aria-label={`Xoá ${header.title}`}
                  onClick={floatDelete}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-sm hover:bg-[var(--surface)]/15"
                >
                  🗑
                </button>
              )}
            </div>
          )}
                      {showOverview && (
              <div className="csp-thin-scroll absolute bottom-2 right-2 top-2 z-20 w-[380px] max-w-[92%] overflow-y-auto rounded-xl shadow-2xl">
{/* Draft Overview (Architecture D, Reset 1B): the
              center column is the control plane's summary —
              module inventory, coverage audit, media manifest
              counts, the Conservation-of-Mass verdict and the
              export actions. The clone itself is NEVER rendered
              here; it lives on the bridge canvas. */}
          <div
            data-draft-overview
            className="mx-auto mt-3 max-w-[720px] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow"
          >
            <h2 className="text-[13px] font-bold text-[var(--text)]">
              Tổng quan bản nháp
            </h2>
            <div className="mt-2">
              <p className="text-[12px] font-bold uppercase tracking-wide text-[var(--dim)]">
                Module ({modules.filter((m) => m.enabled).length}/
                {modules.length} đang bật)
              </p>
              <div className="mt-1 flex flex-wrap gap-1">
                {modules.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSel(m.id)}
                    aria-pressed={sel === m.id}
                    className={`rounded-full border px-2 py-0.5 text-[11.5px] font-medium transition ${
                      sel === m.id
                        ? "border-[#202223] bg-[var(--hover)] text-white"
                        : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--hover)]"
                    } ${m.enabled ? "" : "opacity-45"}`}
                  >
                    {moduleLabel(m.id)}
                  </button>
                ))}
              </div>
            </div>
            <dl className="mt-3 space-y-1 text-[12.5px] leading-relaxed text-[var(--text)]">
              <div className="flex gap-2">
                <dt className="w-[110px] shrink-0 font-semibold text-[var(--dim)]">Độ phủ</dt>
                <dd>
                  {coverage
                    ? `${coverage.score.nativePct}% native · ${coverage.assignments.length} vùng đã gán · ${coverage.unknownCandidates.length} vùng chưa rõ`
                    : "Chưa có dữ liệu độ phủ"}
                  {form.analysisDiff
                    ? ` · Đối chiếu: ${form.analysisDiff.score}/100`
                    : ""}
                </dd>
              </div>
              {(form.preservedSections ?? []).length > 0 ||
              (coverage?.assignments ?? []).some(
                (a) => (a as { engine?: string }).engine === "generic_fallback",
              ) ? (
                <div className="flex gap-2">
                  <dt className="w-[110px] shrink-0 font-semibold text-[var(--dim)]">Tier B</dt>
                  <dd>
                    {(form.preservedSections ?? []).length} vùng preserved
                    (DOM + CSS scoped, engine: preservation)
                    {(() => {
                      const fb = (coverage?.assignments ?? []).filter(
                        (a) =>
                          (a as { engine?: string }).engine ===
                          "generic_fallback",
                      ).length;
                      return fb > 0 ? ` · ${fb} vùng generic fallback` : "";
                    })()}
                    {(form.animations ?? []).length > 0
                      ? ` · ${(form.animations ?? []).length} animation đã ghi (bỏ qua theo Binary Animation Policy)`
                      : ""}
                  </dd>
                </div>
              ) : null}
              <div className="flex gap-2">
                <dt className="w-[110px] shrink-0 font-semibold text-[var(--dim)]">Media</dt>
                <dd>
                  {form.images.length} ảnh · {form.videos.length} video ·{" "}
                  {(form.ugcImages ?? []).length} thẻ UGC ·{" "}
                  {(form.colorGallery ?? []).reduce(
                    (n, g) => n + g.images.length,
                    0,
                  )}{" "}
                  ảnh thư viện màu
                </dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-[110px] shrink-0 font-semibold text-[var(--dim)]">Bảo toàn khối</dt>
                <dd>
                  {(() => {
                    let rec: {
                      capped?: boolean;
                      wordRatio?: number;
                      mediaRatio?: number;
                      spanYRatio?: number | null;
                      missingRegions?: string[];
                    } | null = null;
                    try {
                      rec = form.sourceMassJson
                        ? JSON.parse(form.sourceMassJson)
                        : null;
                    } catch {
                      rec = null;
                    }
                    if (!rec) return "Chưa có bản ghi Conservation-of-Mass";
                    const pct = (r?: number | null) =>
                      typeof r === "number"
                        ? `${Math.round(r * 100)}%`
                        : "—";
                    return (
                      <>
                        <span
                          className={
                            rec.capped
                              ? "font-bold text-[#b42318]"
                              : "font-bold text-[#1d7a4f]"
                          }
                        >
                          {rec.capped
                            ? "BỊ CHẶN Ở 55 ĐIỂM"
                            : "ĐẠT — khối lượng bảo toàn"}
                        </span>
                        {` · chữ ${pct(rec.wordRatio)} · media ${pct(rec.mediaRatio)} · chiều cao ${pct(rec.spanYRatio)}`}
                        {rec.missingRegions &&
                        rec.missingRegions.length > 0
                          ? ` · Vùng thiếu: ${rec.missingRegions.join(", ")}`
                          : ""}
                      </>
                    );
                  })()}
                </dd>
              </div>
            </dl>
          </div>
              </div>
            )}
          </div>
        </div>


        {/* Mobile backdrop for the slide-over panel */}
        {sel && (
          <button
            type="button"
            aria-label="Đóng panel cài đặt"
            onClick={() => setSel(null)}
            className="fixed inset-0 z-[65] bg-black/50 lg:hidden"
          />
        )}

        {/* Right Inspector — shopify-theme-editor-ui skill, step 4:
            300px fixed width (user 2026-11-27 15:23: both side
            panels equal at 300px, superseding the shell round's
            320px inspector and the sidebar's 272px), white, 1px
            left border, 16px padding, own vertical scroll (thin
            scrollbar). Every setting row is the strict 110px + 1fr
            grid with 15px labels (user 2026-11-27 15:22);
            library-bound nodes render their {% schema %} through
            the schema-driven inspector (libraryGroups). The app's
            dark tokens are overridden for this subtree only.
            Hidden in Fullscreen mode. */}
        <aside
          aria-label="Panel cài đặt của phần đang chọn"
          className={`csp-panel fixed inset-y-0 right-0 z-[70] flex w-[88vw] max-w-[280px] flex-col border-l border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-2xl transition-transform duration-200 lg:static lg:z-auto lg:w-[280px] lg:max-w-none lg:translate-x-0 lg:shadow-none ${
            sel ? "translate-x-0" : "translate-x-full"
          } ${fullscreen ? "hidden" : ""}`}
        >
          <div className="relative flex items-start gap-2 border-b border-[var(--border)] px-4 py-2.5">
            <span
              aria-hidden
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-alt)] text-base"
            >
              {selBlock ? "▤" : "▦"}
            </span>
            <div className="min-w-0 flex-1">
              {renaming && sel ? (
                <input
                  aria-label="Tên mới của phần đang chọn"
                  value={renameText}
                  autoFocus
                  onChange={(e) => setRenameText(e.target.value)}
                  onBlur={() => {
                    const name = renameText.trim();
                    if (name) {
                      onPatch({
                        moduleLabels: {
                          ...(form.moduleLabels ?? {}),
                          [sel]: name,
                        },
                      });
                    }
                    setRenaming(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                    if (e.key === "Escape") setRenaming(false);
                  }}
                  className={`${pInputCls} py-1 text-[13px] font-semibold`}
                />
              ) : (
                <p className="truncate text-[13px] font-semibold leading-snug text-[var(--text)]">
                  {sel
                    ? (form.moduleLabels?.[sel] ?? header.title)
                    : "Chưa chọn phần nào"}
                </p>
              )}
              {sel && (
                <p className="truncate text-xs text-[var(--dim)]">
                  {header.sub}
                </p>
              )}
              {panelMsg && (
                <p role="status" className="text-xs font-semibold text-[var(--success)]">
                  {panelMsg}
                </p>
              )}
            </div>
            {sel && (
              <button
                type="button"
                aria-label={`Menu của ${header.title}`}
                aria-expanded={panelMenu}
                onClick={() => setPanelMenu((o) => !o)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-lg font-bold leading-none text-[var(--dim)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
              >
                …
              </button>
            )}
            <button
              type="button"
              aria-label="Đóng panel cài đặt"
              onClick={() => setSel(null)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-lg leading-none text-[var(--dim)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
            >
              ×
            </button>
            {panelMenu && sel && (
              <div
                role="menu"
                aria-label={`Menu của ${header.title}`}
                className="absolute right-3 top-[52px] z-[80] w-52 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-2xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  aria-label={`Copy ${header.title}`}
                  onClick={async () => {
                    setPanelMenu(false);
                    try {
                      await navigator.clipboard.writeText(
                        generatedCodeForNode(form, opts, sel),
                      );
                      setPanelMsg("Đã chép code của phần này");
                    } catch {
                      setPanelMsg("Không chép được — trình duyệt chặn clipboard");
                    }
                  }}
                  className="block w-full rounded-lg px-2 py-1.5 text-left text-sm font-semibold transition hover:bg-[var(--surface-alt)]"
                >
                  Copy
                </button>
                <button
                  type="button"
                  role="menuitem"
                  aria-label={`Đổi tên ${header.title}`}
                  onClick={() => {
                    setPanelMenu(false);
                    setRenameText(form.moduleLabels?.[sel] ?? header.title);
                    setRenaming(true);
                  }}
                  className="block w-full rounded-lg px-2 py-1.5 text-left text-sm font-semibold transition hover:bg-[var(--surface-alt)]"
                >
                  Đổi tên
                </button>
                {!sel.includes(":") ? (
                  <button
                    type="button"
                    role="menuitem"
                    aria-label={`${modules.find((m) => m.id === sel)?.enabled ? "Ẩn" : "Hiện"} ${header.title}`}
                    onClick={() => {
                      setPanelMenu(false);
                      toggleModule(sel);
                    }}
                    className="block w-full rounded-lg px-2 py-1.5 text-left text-sm font-semibold transition hover:bg-[var(--surface-alt)]"
                  >
                    {modules.find((m) => m.id === sel)?.enabled ? "Ẩn" : "Hiện"}
                  </button>
                ) : selBlock !== "heading" && !isSplitTitleText ? (
                  <button
                    type="button"
                    role="menuitem"
                    aria-label={`${blockHidden(form, sel) ? "Hiện" : "Ẩn"} ${header.title}`}
                    onClick={() => {
                      setPanelMenu(false);
                      toggleBlockHidden(sel);
                    }}
                    className="block w-full rounded-lg px-2 py-1.5 text-left text-sm font-semibold transition hover:bg-[var(--surface-alt)]"
                  >
                    {blockHidden(form, sel) ? "Hiện" : "Ẩn"}
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  aria-label={`Sửa code ${header.title}`}
                  onClick={() => {
                    setPanelMenu(false);
                    openCodeEditor(sel, header.title);
                  }}
                  className="block w-full rounded-lg px-2 py-1.5 text-left text-sm font-semibold transition hover:bg-[var(--surface-alt)]"
                >
                  {"</>"} Sửa code
                </button>
                {floatDelete && (
                  <button
                    type="button"
                    role="menuitem"
                    aria-label={`Xoá ${header.title}`}
                    onClick={() => {
                      setPanelMenu(false);
                      floatDelete();
                    }}
                    className="block w-full rounded-lg px-2 py-1.5 text-left text-sm font-semibold text-[var(--danger)] transition hover:bg-[var(--surface-alt)]"
                  >
                    Xoá
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="csp-thin-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {!sel && (
              <div className="flex flex-col items-center gap-2 px-2 py-8 text-center">
                <span aria-hidden className="text-2xl text-[var(--dim)]">☝</span>
                <p className="text-[13px] leading-relaxed text-[var(--dim)]">
                  Bấm vào một phần trên canvas hoặc trong cây bên trái để sửa phần đó.
                </p>
              </div>
            )}
            {panelBody()}
            {moduleControls()}
            {sel && selBlock && (
              <div className="mt-5 space-y-2 border-t border-[var(--border)] pt-4">
                {/* NO full-width Sửa code button here anymore
                    (user's direct order, 2026-11-26): it duplicated
                    the Code group's button in the same panel. Edit
                    code stays in the tree's right-click menu and
                    the header "…" menu only. */}
                {selBlock !== "heading" &&
                  selBlock !== "group" &&
                  selBlock !== "group-header" &&
                  !isFixedFieldBlock &&
                  !sel.startsWith("faq:row-") &&
                  !sel.startsWith("details:tier-") &&
                  ((form.deletedBlocks ?? []).includes(sel) ? (
                    <button
                      type="button"
                      aria-label={`Khôi phục block ${header.title}`}
                      onClick={() => restoreBlock(sel)}
                      className={`${btnCls} w-full`}
                    >
                      Khôi phục block đã xoá
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Xoá block ${header.title}`}
                      onClick={() => deleteBlock(sel)}
                      className="w-full rounded-lg border border-[var(--danger)] px-3 py-2 text-sm font-semibold text-[var(--danger)] transition hover:bg-[#2b110d]"
                    >
                      Xoá block
                    </button>
                  ))}
              </div>
            )}
            {/* Bottom accordions (shopify-theme-editor-ui skill,
                step 4): Theme Settings and Custom CSS close every
                inspector, whatever node is selected. Theme Settings
                edits the same global fields as the top bar's Theme
                settings sidebar mode; Custom CSS is stored on the
                form, applies live on the canvas and ships in the
                exports. */}
            <div className="mt-5">
              <PanelGroup title="Cài đặt giao diện" defaultOpen={false}>
                <PText
                  label="Tên thương hiệu"
                  value={form.brand}
                  onChange={(v) => onPatch({ brand: v })}
                />
                <PColor
                  label="Màu nhấn (accent)"
                  value={form.accentHex}
                  onChange={(v) => onPatch({ accentHex: v })}
                />
                <PText
                  label="Logo URL"
                  value={form.logoUrl}
                  onChange={(v) => onPatch({ logoUrl: v })}
                  placeholder="https://… (trống = hiện tên thương hiệu)"
                />
              </PanelGroup>
              <PanelGroup title="CSS tùy chỉnh" defaultOpen={false}>
                <PArea
                  label="CSS áp cho toàn trang clone"
                  value={form.customCss ?? ""}
                  onChange={(v) => onPatch({ customCss: v })}
                  rows={5}
                />
                <p className="text-xs leading-relaxed text-[var(--dim)]">
                  CSS chạy ngay trên canvas xem trước và được gắn vào
                  template (thẻ &lt;style&gt; ở section đầu trang) khi
                  xuất file.
                </p>
              </PanelGroup>
            </div>
          </div>
        </aside>
      </div>

      {/* Right-click context menu on a tree row — Shopify's exact
          per-level menus. SECTION (6): Paste · Rename · Hide
          (CtrlShiftH) · Thêm mục phía trước · Thêm mục phía sau ·
          Sửa code. BLOCK (9): Copy · Paste · Duplicate · Rename ·
          Hide (CtrlShiftH) · Thêm block phía trước · Thêm block phía sau ·
          Sửa code · Remove (Shift←, red). */}
      {ctxMenu && (
        <div className="fixed inset-0 z-[85]">
          <button
            type="button"
            aria-label="Đóng menu ngữ cảnh"
            className="absolute inset-0 h-full w-full cursor-default"
            onClick={() => setCtxMenu(null)}
          />
          {(() => {
            const isSection = !ctxMenu.blockId && ctxMenu.nodeId === ctxMenu.moduleId;
            const isBlock = !!ctxMenu.blockId;
            const deleted = ctxMenu.blockId
              ? (form.deletedBlocks ?? []).includes(ctxMenu.blockId)
              : false;
            const blockHiddenNow = ctxMenu.blockId
              ? blockHidden(form, ctxMenu.blockId)
              : false;
            const moduleEnabled = modules.find(
              (m) => m.id === ctxMenu.moduleId,
            )?.enabled;
            const canDuplicate =
              ctxMenu.nodeId.startsWith("details:tier-") ||
              ctxMenu.nodeId.startsWith("faq:row-");
            // Title/Text rows of the split modules have no working
            // hide/remove (see renderTreeNode) — the context menu
            // omits both items for them too.
            const isCtxTitleText =
              TITLE_TEXT_MODULES.includes(ctxMenu.moduleId) &&
              (ctxMenu.nodeId.endsWith(":title") ||
                ctxMenu.nodeId.endsWith(":text"));
            const itemCls =
              "flex w-full items-center justify-between gap-6 px-3 py-[7px] text-left text-[13.5px] text-[var(--text)] transition hover:bg-[var(--hover)] disabled:text-[#b5b9be] disabled:hover:bg-transparent";
            const shortcutCls = "text-[12.5px] text-[var(--dim)]";
            const close = () => setCtxMenu(null);
            const rename = () => {
              setSel(ctxMenu.nodeId);
              setRenameText(
                form.moduleLabels?.[ctxMenu.nodeId] ?? ctxMenu.label,
              );
              setRenaming(true);
              close();
            };
            const hide = () => {
              if (ctxMenu.blockId) toggleBlockHidden(ctxMenu.blockId);
              else toggleModule(ctxMenu.moduleId);
              close();
            };
            const editCode = () => {
              openCodeEditor(ctxMenu.nodeId, ctxMenu.label);
              close();
            };
            return (
              <div
                role="menu"
                aria-label={`Menu cho ${ctxMenu.label}`}
                className="absolute w-60 rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1.5 shadow-2xl"
                style={{
                  left: Math.min(ctxMenu.x, window.innerWidth - 252),
                  top: Math.min(
                    ctxMenu.y,
                    window.innerHeight - (isBlock ? 330 : 240),
                  ),
                }}
              >
                {isSection && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`Paste vào ${ctxMenu.label}`}
                      disabled={!clipboard}
                      onClick={() => {
                        pasteTreeNode();
                        close();
                      }}
                      className={itemCls}
                    >
                      Paste
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`Đổi tên ${ctxMenu.label}`}
                      onClick={rename}
                      className={itemCls}
                    >
                      Đổi tên
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`${moduleEnabled ? "Ẩn" : "Hiện"} ${ctxMenu.label}`}
                      onClick={hide}
                      className={itemCls}
                    >
                      {moduleEnabled ? "Ẩn" : "Hiện"}
                      <span className={shortcutCls}>CtrlShiftH</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`Thêm mục phía trước ${ctxMenu.label}`}
                      onClick={() => {
                        setInsertAfter({
                          id: ctxMenu.moduleId,
                          where: "before",
                        });
                        close();
                      }}
                      className={itemCls}
                    >
                      Thêm mục phía trước
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`Thêm mục phía sau ${ctxMenu.label}`}
                      onClick={() => {
                        setInsertAfter({
                          id: ctxMenu.moduleId,
                          where: "after",
                        });
                        close();
                      }}
                      className={itemCls}
                    >
                      Thêm mục phía sau
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`Sửa code ${ctxMenu.label}`}
                      onClick={editCode}
                      className={itemCls}
                    >
                      {"</>"} Sửa code
                    </button>
                  </>
                )}
                {isBlock && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`Sao chép ${ctxMenu.label}`}
                      onClick={() => {
                        copyTreeNode(ctxMenu.nodeId, ctxMenu.label);
                        close();
                      }}
                      className={itemCls}
                    >
                      Sao chép
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`Paste tại ${ctxMenu.label}`}
                      disabled={!clipboard}
                      onClick={() => {
                        pasteTreeNode();
                        close();
                      }}
                      className={itemCls}
                    >
                      Paste
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`Nhân bản ${ctxMenu.label}`}
                      disabled={!canDuplicate}
                      onClick={() => {
                        duplicateTreeNode(ctxMenu.nodeId);
                        close();
                      }}
                      className={itemCls}
                    >
                      Nhân bản
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`Đổi tên ${ctxMenu.label}`}
                      onClick={rename}
                      className={itemCls}
                    >
                      Đổi tên
                    </button>
                    {!isCtxTitleText && (
                      <button
                        type="button"
                        role="menuitem"
                        aria-label={`${blockHiddenNow ? "Hiện" : "Ẩn"} ${ctxMenu.label}`}
                        disabled={deleted}
                        onClick={hide}
                        className={itemCls}
                      >
                        {blockHiddenNow ? "Hiện" : "Ẩn"}
                        <span className={shortcutCls}>CtrlShiftH</span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`Thêm block phía trước ${ctxMenu.label}`}
                      onClick={() => {
                        if (
                          ctxMenu.nodeId.startsWith("details:tier-") ||
                          ctxMenu.nodeId.startsWith("faq:row-")
                        ) {
                          insertListCopyAt(ctxMenu.nodeId, "before");
                        } else if (
                          ctxMenu.blockId?.startsWith("details:") &&
                          deletedDetailsBlocks.length > 0
                        ) {
                          setBlockInsert({
                            targetKey: ctxMenu.blockId.slice("details:".length),
                            where: "before",
                          });
                        }
                        close();
                      }}
                      className={itemCls}
                    >
                      Thêm block phía trước
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`Thêm block phía sau ${ctxMenu.label}`}
                      onClick={() => {
                        if (
                          ctxMenu.nodeId.startsWith("details:tier-") ||
                          ctxMenu.nodeId.startsWith("faq:row-")
                        ) {
                          insertListCopyAt(ctxMenu.nodeId, "after");
                        } else if (
                          ctxMenu.blockId?.startsWith("details:") &&
                          deletedDetailsBlocks.length > 0
                        ) {
                          setBlockInsert({
                            targetKey: ctxMenu.blockId.slice("details:".length),
                            where: "after",
                          });
                        }
                        close();
                      }}
                      className={itemCls}
                    >
                      Thêm block phía sau
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`Sửa code ${ctxMenu.label}`}
                      onClick={editCode}
                      className={itemCls}
                    >
                      {"</>"} Sửa code
                    </button>
                    {!isCtxTitleText && (
                      <button
                        type="button"
                        role="menuitem"
                        aria-label={`Xoá ${ctxMenu.label}`}
                        disabled={deleted}
                        onClick={() => {
                          deleteTreeNode({
                            id: ctxMenu.nodeId,
                            label: ctxMenu.label,
                            kind: "block",
                            moduleId: ctxMenu.moduleId,
                            blockId: ctxMenu.blockId,
                          });
                          close();
                        }}
                        className="flex w-full items-center justify-between gap-6 px-3 py-[7px] text-left text-[13.5px] font-medium text-[#d72c0d] transition hover:bg-[#2b110d] disabled:text-[#b5b9be] disabled:hover:bg-transparent"
                      >
                        Remove
                        <span className={shortcutCls}>Shift←</span>
                      </button>
                    )}
                  </>
                )}
                {!isSection && !isBlock && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`Đổi tên ${ctxMenu.label}`}
                      onClick={rename}
                      className={itemCls}
                    >
                      Đổi tên
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`${moduleEnabled ? "Ẩn" : "Hiện"} ${ctxMenu.label}`}
                      onClick={hide}
                      className={itemCls}
                    >
                      {moduleEnabled ? "Ẩn" : "Hiện"}
                      <span className={shortcutCls}>CtrlShiftH</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={`Sửa code ${ctxMenu.label}`}
                      onClick={editCode}
                      className={itemCls}
                    >
                      {"</>"} Sửa code
                    </button>
                  </>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* Edit-code PAGE — the measured Shopify code editor
          (code-editor.tsx): Activity Bar + 348px Explorer + title
          bar with the theme-name pill + tab bar with a text Save +
          breadcrumb + a real Monaco editor (bundled locally) +
          the 24px status bar. Same codeOverrides store as before:
          seeds, originals, save and reset all flow through the
          handlers above. */}
      {codeEdit && (
        <CodeEditorPage
          form={form}
          files={codeFiles}
          activeNodeId={codeEdit.nodeId}
          codeText={codeText}
          codeSaved={codeSaved}
          caret={codeCaret}
          drafts={codeDrafts}
          seedFor={codeSeedFor}
          originalFor={generatedTextFor}
          onTextChange={(t) => {
            setCodeText(t);
            setCodeSaved(false);
          }}
          onCaretChange={(ln, col) => setCodeCaret({ ln, col })}
          onSwitchFile={switchCodeFile}
          onSave={saveCodeEdit}
          onReset={resetCodeEdit}
          onClose={() => setCodeEdit(null)}
          onCreateFile={createUserFile}
        />
      )}

      {/* "+ Add block" popover — shopify-theme-editor-ui skill,
          step 5 (verbatim): a floating popover anchored next to
          the Left Sidebar (not a page change, not a full-screen
          modal). Left pane: "Search blocks" input, Blocks | Apps
          tabs, the catalog grouped by category; right pane: a
          visual preview card that follows the hovered entry.
          Clicking an entry inserts it at its real position. */}
      {addBlockPop && (
        <div className="fixed inset-0 z-[90]">
          <button
            type="button"
            aria-label="Đóng danh sách thêm block"
            className="absolute inset-0 h-full w-full cursor-default"
            onClick={() => setAddBlockPop(false)}
          />
          <div
            role="dialog"
            aria-label="Thêm block — chọn block để chèn"
            className="absolute left-2 top-[52px] flex max-h-[78vh] w-[min(492px,94vw)] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-2xl md:left-[280px]"
          >
            {(() => {
              const entries = (
                addBlockTab === "blocks" ? blockCatalog : appCatalog
              ).filter((e) =>
                e.label
                  .toLowerCase()
                  .includes(addBlockQuery.trim().toLowerCase()),
              );
              const preview =
                entries.find((e) => e.id === addBlockHover) ?? entries[0];
              const categories = [
                ...new Set(entries.map((e) => e.category)),
              ];
              return (
                <>
                  <div className="flex w-[252px] shrink-0 flex-col border-r border-[var(--border)]">
                    <div className="px-2.5 pt-2.5">
                      <input
                        aria-label="Tìm block"
                        placeholder="Tìm block"
                        value={addBlockQuery}
                        onChange={(e) => setAddBlockQuery(e.target.value)}
                        className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-[13px] text-[var(--text)] placeholder:text-[var(--dim)] focus:border-[var(--accent-strong)] focus:outline-none"
                      />
                      <div
                        className="mt-2 flex gap-1 border-b border-[var(--border)]"
                        role="tablist"
                        aria-label="Loại block: Blocks hoặc Apps"
                      >
                        {(
                          [
                            ["blocks", "Blocks"],
                            ["apps", "Apps"],
                          ] as const
                        ).map(([tab, label]) => (
                          <button
                            key={tab}
                            type="button"
                            role="tab"
                            aria-selected={addBlockTab === tab}
                            onClick={() => setAddBlockTab(tab)}
                            className={`px-2 pb-1.5 text-[13px] font-semibold ${
                              addBlockTab === tab
                                ? "border-b-2 border-[var(--accent-strong)] text-[var(--accent-strong)]"
                                : "text-[var(--dim)] hover:text-[var(--text)]"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2">
                      {entries.length === 0 ? (
                        <p className="px-1 py-2 text-[13px] leading-relaxed text-[var(--dim)]">
                          {addBlockTab === "blocks"
                            ? "Không còn block nào để thêm — mọi block của Product Details đều đang ở trên trang (hoặc không khớp từ khoá)."
                            : "Không còn app slot nào để thêm — các khe app đều đang ở trên trang (hoặc không khớp từ khoá)."}
                        </p>
                      ) : (
                        categories.map((cat) => (
                          <div key={cat} className="mb-2">
                            <p className="px-1 pb-1 pt-1 text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">
                              {cat}
                            </p>
                            {entries
                              .filter((e) => e.category === cat)
                              .map((e) => (
                                <button
                                  key={e.id}
                                  type="button"
                                  aria-label={`Chèn block ${e.label}`}
                                  onMouseEnter={() => setAddBlockHover(e.id)}
                                  onFocus={() => setAddBlockHover(e.id)}
                                  onClick={e.insert}
                                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition ${
                                    preview?.id === e.id
                                      ? "bg-[var(--surface-alt)] text-[var(--text)]"
                                      : "text-[var(--text)] hover:bg-[var(--hover)]"
                                  }`}
                                >
                                  <span aria-hidden className="shrink-0 text-[13px] text-[var(--dim)]">
                                    ▤
                                  </span>
                                  <span className="min-w-0 flex-1 truncate">
                                    {e.label}
                                  </span>
                                </button>
                              ))}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                  <div className="hidden w-[216px] shrink-0 flex-col bg-[var(--surface-alt)] p-3 sm:flex">
                    {preview ? (
                      <>
                        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
                          <BlockArt art={preview.art} />
                        </div>
                        <p className="mt-2.5 text-[13px] font-semibold text-[var(--text)]">
                          {preview.label}
                        </p>
                        <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
                          {preview.blurb}
                        </p>
                        <p className="mt-auto pt-3 text-[11px] text-[var(--dim)]">
                          Bấm vào tên block để chèn vào trang.
                        </p>
                      </>
                    ) : (
                      <p className="text-[13px] text-[var(--dim)]">
                        Di chuột qua một block để xem trước.
                      </p>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* "Thêm block phía trước/after" picker: choose a deleted Product
          Details block to restore at the target position. */}
      {blockInsert && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Đóng danh sách thêm block"
            className="absolute inset-0 h-full w-full cursor-default bg-black/60"
            onClick={() => setBlockInsert(null)}
          />
          <div
            role="dialog"
            aria-label="Thêm block vào Product Details"
            className="relative max-h-[80vh] w-full max-w-[380px] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-2xl"
          >
            <p className="font-display text-base font-extrabold">
              Thêm block {blockInsert.where === "before" ? "trước" : "sau"} “
              {DETAILS_BLOCK_LABEL_EN[blockInsert.targetKey] ??
                blockInsert.targetKey}
              ”
            </p>
            <div className="mt-3 space-y-1.5">
              {deletedDetailsBlocks.map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-label={`Thêm block ${DETAILS_BLOCK_LABEL_EN[k] ?? k}`}
                  onClick={() => pickBlockInsert(k)}
                  className="flex w-full items-center justify-between rounded-lg border border-[var(--border)] px-3 py-2 text-left text-sm font-semibold transition hover:border-[var(--accent)]"
                >
                  + {DETAILS_BLOCK_LABEL_EN[k] ?? k}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setBlockInsert(null)}
              className="mt-4 w-full rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-bold"
            >
              Huỷ
            </button>
          </div>
        </div>
      )}

      {/* Insert picker (opened from the tree's right-click menu —
          Thêm mục phía trước/after — or the tree's Add section
          button): re-add a deleted module or enable a hidden one,
          placed relative to the anchor module. */}
      {insertAfter && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Đóng danh sách chèn module"
            className="absolute inset-0 h-full w-full cursor-default bg-black/60"
            onClick={() => setInsertAfter(null)}
          />
          <div
            role="dialog"
            aria-label="Chèn module"
            className="relative max-h-[80vh] w-full max-w-[380px] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-2xl"
          >
            <p className="font-display text-base font-extrabold">
              {insertAfter.where === "before" ? "Chèn trước" : "Chèn sau"} “
              {moduleLabel(insertAfter.id)}”
            </p>
            {insertCandidates.length === 0 ? (
              <p className="mt-2 text-sm text-[var(--dim)]">
                Mọi module đều đang có trên trang — không còn module
                nào để chèn thêm.
              </p>
            ) : (
              <div className="mt-3 space-y-1.5">
                {insertCandidates.map((m) => {
                  const st = modules.find((x) => x.id === m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      aria-label={`Chèn module ${m.label}`}
                      onClick={() => pickInsert(m.id)}
                      className="flex w-full items-center justify-between rounded-lg border border-[var(--border)] px-3 py-2 text-left text-sm font-semibold transition hover:border-[var(--accent)]"
                    >
                      {m.label}
                      <span className="text-xs font-normal text-[var(--dim)]">
                        {st ? "đang ẩn — bật & chèn" : "đã xoá — thêm lại"}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            <button
              type="button"
              onClick={() => setInsertAfter(null)}
              className="mt-4 w-full rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-bold"
            >
              Huỷ
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
