// Universal Bundle Cloning — Tier 1 renderer + Tier 2 fallback +
// Tier 3 diagnostic card (spec: .agents/skills/bundle-cloning/
// SKILL.md).
//
// Tier 1 is the flexible token-driven component: every colour,
// radius and badge style comes from the BundleData tokens the
// scraper read off the source page. The kaching-stack preset
// matches the source widgets on the four locked fidelity points:
//   1. the highlight badge is a floating pill at the card's
//      TOP-RIGHT, overlapping its top border (white-space: nowrap
//      — it can never wrap onto two lines);
//   2. the gift bar is a full-width strip FLUSH with the card's
//      bottom edge, not a detached pill;
//   3. prices are STACKED (main price large on top, compare-at
//      below) when tokens.priceLayout is "stacked";
//   4. the selection indicator is a small ROUND tick at the left.
// Tier switching is genuinely interactive — clicking a card moves
// the selected border / background / tick to it. Selection is
// VISUAL state only: no price anywhere else on the page changes
// (checkout pricing is wired on Shopify later).
//
// Tier 2 renders the sanitized, scoped fallback fragment the
// scraper captured for exotic layouts the token model cannot
// express. Tier 3 renders a diagnostic card (BundleDiagnosticCard)
// — it never pretends to be the widget.

import { useEffect, useState, type CSSProperties } from "react";
import {
  bundleBoldWeight,
  formatBundleMoney,
  selectedTierIndex,
  syncNestedVariantColor,
  type BundleData,
  type BundleModel,
  type BundleTextStyle,
  type BundleTierData,
  type BundleTypography,
} from "./schema";
import { purifyBundleHtml } from "./purify";

export interface BundleRendererProps {
  data: BundleData;
  /** Controlled selection; omit for uncontrolled (the renderer
   *  then keeps its own state, starting at the source's selected
   *  tier). */
  selected?: number;
  onSelect?: (index: number) => void;
  /** Editor hooks: extra attributes per tier card (the visual
   *  editor passes data-editor-block / data-editor-label so a tier
   *  stays individually selectable on the canvas). */
  tierAttrs?: (index: number) => Record<string, string> | undefined;
}

/** The neutral fallback accent when no token was resolved — never
 *  a hardcoded brand colour. */
const NEUTRAL_ACCENT = "#111827";

/** One typography element as an inline style. The values come from
 *  the widget-wide BundleTypography (schema.ts); at the defaults
 *  they reproduce the classes' long-standing rendering exactly, so
 *  the style only ever MOVES the rendering when the user edits a
 *  control in the Typography inspector group. */
function typoStyle(
  el: keyof BundleTypography,
  s: BundleTextStyle,
): CSSProperties {
  return {
    fontSize: s.fontSizePx,
    fontWeight: bundleBoldWeight(el, s),
    fontStyle: s.italic ? "italic" : "normal",
    letterSpacing: s.letterSpacingPx,
    lineHeight: s.lineHeight,
  };
}

function RoundTick({ selected, accent }: { selected: boolean; accent: string }) {
  return (
    <span
      aria-hidden
      className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full"
      style={
        selected
          ? { background: accent }
          : { border: "2px solid #c9d1d9", background: "#ffffff" }
      }
    >
      {selected && (
        <svg viewBox="0 0 12 12" className="h-[11px] w-[11px]" aria-hidden>
          <path
            d="M2.4 6.4 4.9 8.9 9.6 3.4"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </span>
  );
}

export function BundleRenderer({
  data,
  selected,
  onSelect,
  tierAttrs,
}: BundleRendererProps) {
  const [innerSel, setInnerSel] = useState(() => selectedTierIndex(data.tiers));
  const sel = selected ?? innerSel;
  const pick = (i: number) => {
    setInnerSel(i);
    onSelect?.(i);
  };
  // Swatch sync (residual item, 2026-12-01): the buy-box color
  // pick broadcasts csp:color-change ({ name, label }) — the
  // exported fragment rewrites each tier's nested-variant line
  // with it; this React preview now follows the same contract
  // via the shared syncNestedVariantColor rewrite. The pick is
  // display state only; the underlying tier data never mutates.
  const [pickedColor, setPickedColor] = useState<{
    label: string;
    name: string;
  } | null>(null);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onColor = (e: Event) => {
      const d = (e as CustomEvent).detail as
        | { name?: string; label?: string }
        | undefined;
      if (d?.name && d?.label) setPickedColor({ label: d.label, name: d.name });
    };
    document.addEventListener("csp:color-change", onColor);
    return () => document.removeEventListener("csp:color-change", onColor);
  }, []);

  if (data.renderTier === 2 && data.fallbackHtml) {
    return (
      <div
        className="csp-bundle-scope"
        // Tier 2 payload: untrusted third-party markup — sanitized
        // at capture time (sanitizeBundleFallback) and purified
        // with DOMPurify immediately before this render
        // (./purify.ts). Never render data.fallbackHtml raw.
        dangerouslySetInnerHTML={{ __html: purifyBundleHtml(data.fallbackHtml) }}
      />
    );
  }
  if (data.tiers.length === 0) return null;
  const { tokens } = data;
  const typo = data.typography;
  const accent = tokens.accent || NEUTRAL_ACCENT;
  const anyFloating =
    tokens.badgeStyle === "floating" &&
    data.tiers.some((t) => t.highlightBadge);

  const badge = (text: string) => (
    <span
      data-bundle-part="badge"
      className="rounded-full px-2.5 py-[3px] text-[11px] font-bold uppercase"
      style={{
        background: tokens.badgeBg,
        color: tokens.badgeColor,
        whiteSpace: "nowrap",
        ...typoStyle("badge", typo.badge),
      }}
    >
      {text}
    </span>
  );

  const estimatedMark = (t: BundleTierData) =>
    t.inferredPrice && !t.priceConfirmed ? (
      <span className="mt-1 inline-block rounded bg-[#fef3c7] px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-[#92400e]">
        Estimated — verify
      </span>
    ) : null;

  const priceBlock = (t: BundleTierData) => {
    if (!t.price) return null;
    if (tokens.priceLayout === "inline") {
      return (
        <span className="shrink-0 text-right">
          <span
            data-bundle-part="price"
            className="font-bold"
            style={typoStyle("price", typo.price)}
          >
            {formatBundleMoney(t.price, data.currency, data.priceFormat)}
          </span>
          {t.compareAtPrice && t.compareAtPrice !== t.price && (
            <s className="ml-1.5 text-[13px] font-normal text-[#8b96a3]">
              {formatBundleMoney(t.compareAtPrice, data.currency, data.priceFormat)}
            </s>
          )}
          {t.unitSuffix && (
            <span className="block text-[11px] font-normal text-[#8b96a3]">
              {t.unitSuffix}
            </span>
          )}
          {estimatedMark(t)}
        </span>
      );
    }
    // Stacked (the kaching-stack default): main price large on
    // top, compare-at struck through below it, suffix last.
    return (
      <span className="flex shrink-0 flex-col items-end text-right">
        <span
          data-bundle-part="price"
          className="text-[17px] font-bold leading-tight"
          style={typoStyle("price", typo.price)}
        >
          {formatBundleMoney(t.price, data.currency, data.priceFormat)}
        </span>
        {t.compareAtPrice && t.compareAtPrice !== t.price && (
          <s className="text-[13px] font-normal leading-tight text-[#8b96a3]">
            {formatBundleMoney(t.compareAtPrice, data.currency, data.priceFormat)}
          </s>
        )}
        {t.unitSuffix && (
          <span className="text-[11px] font-normal leading-tight text-[#8b96a3]">
            {t.unitSuffix}
          </span>
        )}
        {estimatedMark(t)}
      </span>
    );
  };

  const header = data.header ? (
    <div className="mb-2.5 flex items-center gap-3" aria-hidden={false}>
      <span className="h-0 flex-1 border-t-2 border-[#1c1c1e]" />
      <span className="text-[15px] font-extrabold uppercase tracking-wide text-[#1c1c1e]">
        {data.header}
      </span>
      <span className="h-0 flex-1 border-t-2 border-[#1c1c1e]" />
    </div>
  ) : null;

  // ---- Preset: compact pills ------------------------------------
  if (data.preset === "compact_pills") {
    return (
      <div>
        {header}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Bundle options">
          {data.tiers.map((t, i) => (
            <button
              key={i}
              type="button"
              {...(tierAttrs?.(i) ?? {})}
              aria-pressed={i === sel}
              onClick={() => pick(i)}
              className="rounded-full px-3.5 py-2 text-sm font-semibold transition"
              style={{
                border: `2px solid ${i === sel ? accent : "#d5dbe1"}`,
                background: i === sel ? tokens.selectedBg : "#ffffff",
                borderRadius: 999,
                ...typoStyle("title", typo.title),
              }}
            >
              {t.title}
              {t.price && (
                <span
                  className="ml-2 font-bold"
                  style={typoStyle("price", typo.price)}
                >
                  {formatBundleMoney(t.price, data.currency, data.priceFormat)}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    );
  }

  // ---- Preset: comparison table ---------------------------------
  if (data.preset === "comparison_table") {
    return (
      <div>
        {header}
        <table className="w-full border-collapse text-sm">
          <tbody>
            {data.tiers.map((t, i) => (
              <tr
                key={i}
                onClick={() => pick(i)}
                className="cursor-pointer"
                style={{
                  background: i === sel ? tokens.selectedBg : "#ffffff",
                  outline: i === sel ? `2px solid ${accent}` : undefined,
                }}
              >
                <td
                  className="px-3 py-2 font-semibold"
                  style={typoStyle("title", typo.title)}
                >
                  {t.title}
                </td>
                <td className="px-3 py-2">{t.discountBadge}</td>
                <td
                  className="px-3 py-2 text-right font-bold"
                  style={typoStyle("price", typo.price)}
                >
                  {t.price ? formatBundleMoney(t.price, data.currency, data.priceFormat) : ""}
                  {t.compareAtPrice && t.compareAtPrice !== t.price && (
                    <s className="ml-1.5 text-[13px] font-normal text-[#8b96a3]">
                      {formatBundleMoney(t.compareAtPrice, data.currency, data.priceFormat)}
                    </s>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  // ---- Preset: dropdown select ----------------------------------
  if (data.preset === "dropdown_select") {
    return (
      <div>
        {header}
        <select
          aria-label="Bundle options"
          className="w-full rounded-lg border-2 px-3 py-2.5 text-[15px]"
          style={{ borderColor: accent }}
          value={sel}
          onChange={(e) => pick(Number(e.target.value))}
        >
          {data.tiers.map((t, i) => (
            <option key={i} value={i}>
              {t.title}
              {t.price ? ` — ${formatBundleMoney(t.price, data.currency, data.priceFormat)}` : ""}
              {t.discountBadge ? ` (${t.discountBadge})` : ""}
            </option>
          ))}
        </select>
      </div>
    );
  }

  // ---- Preset: checkbox list ------------------------------------
  if (data.preset === "checkbox_list") {
    return (
      <div>
        {header}
        <div className="space-y-2" role="group" aria-label="Bundle add-ons">
          {data.tiers.map((t, i) => (
            <label
              key={i}
              className="flex cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-[15px]"
              style={{
                border: `2px solid ${t.selected ? accent : "#d5dbe1"}`,
                borderRadius: tokens.radiusPx,
                background: t.selected ? tokens.selectedBg : "#ffffff",
              }}
            >
              <span className="flex items-center gap-2">
                <input type="checkbox" checked={t.selected} readOnly />
                <span
                  className="font-semibold"
                  style={typoStyle("title", typo.title)}
                >
                  {t.title}
                </span>
              </span>
              {t.price && (
                <span
                  className="font-bold"
                  style={typoStyle("price", typo.price)}
                >
                  {formatBundleMoney(t.price, data.currency, data.priceFormat)}
                </span>
              )}
            </label>
          ))}
        </div>
      </div>
    );
  }

  // ---- Presets: kaching-stack (default) + horizontal_grid -------
  const grid = data.preset === "horizontal_grid";
  return (
    <div>
      {header}
      <div
        className={grid ? "grid gap-2.5" : anyFloating ? "space-y-2.5 pt-2.5" : "space-y-2"}
        style={
          grid
            ? {
                gridTemplateColumns: `repeat(${Math.min(data.tiers.length, 4)}, minmax(0, 1fr))`,
                paddingTop: anyFloating ? 10 : undefined,
              }
            : undefined
        }
        role="group"
        aria-label="Bundle options"
      >
        {data.tiers.map((t, i) => {
          const isSel = i === sel;
          const attrs = tierAttrs?.(i) ?? {};
          return (
            <button
              key={i}
              type="button"
              {...attrs}
              aria-pressed={isSel}
              onClick={() => pick(i)}
              className="relative flex w-full flex-col text-left text-[15px] transition"
              style={{
                border: `2px solid ${isSel ? accent : "#d5dbe1"}`,
                background: isSel ? tokens.selectedBg : "#ffffff",
                borderRadius: tokens.radiusPx,
                padding: 0,
                overflow: "visible",
              }}
            >
              {tokens.badgeStyle === "floating" && t.highlightBadge && (
                <span className="absolute -top-[11px] right-4">
                  {badge(t.highlightBadge)}
                </span>
              )}
              <span className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5">
                <span className="flex min-w-0 items-center gap-2">
                  <RoundTick selected={isSel} accent={accent} />
                  <span className="min-w-0">
                    <span
                      data-bundle-part="title"
                      className="font-semibold"
                      style={typoStyle("title", typo.title)}
                    >
                      {t.title}
                      {t.discountBadge && (
                        <span
                          data-bundle-part="badge"
                          className="ml-2 rounded-full px-2 py-0.5 align-middle text-xs font-bold text-white"
                          style={{
                            background: accent,
                            whiteSpace: "nowrap",
                            ...typoStyle("badge", typo.badge),
                          }}
                        >
                          {t.discountBadge}
                        </span>
                      )}
                      {tokens.badgeStyle === "inline" && t.highlightBadge && (
                        <span className="ml-2 align-middle">
                          {badge(t.highlightBadge)}
                        </span>
                      )}
                    </span>
                    {t.subtitle && (
                      <span
                        data-bundle-part="subtitle"
                        className="block text-[13px] font-normal leading-snug text-[#39424d]"
                        style={typoStyle("subtitle", typo.subtitle)}
                      >
                        {t.subtitle}
                      </span>
                    )}
                    {t.nestedVariants.length > 0 && (
                      <span className="mt-1.5 flex flex-wrap gap-1.5">
                        {t.nestedVariants.map((v, vi) => (
                          <span
                            key={vi}
                            className={`rounded-full border px-2 py-0.5 text-[11.5px] font-semibold ${
                              vi === 0
                                ? "border-[#1c1c1e] text-[#1c1c1e]"
                                : "border-[#d5dbe1] text-[#5b6672]"
                            }`}
                          >
                            {pickedColor
                              ? syncNestedVariantColor(
                                  v,
                                  pickedColor.label,
                                  pickedColor.name,
                                )
                              : v}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                </span>
                {priceBlock(t)}
              </span>
              {t.giftBar && (
                <span
                  className="block w-full px-3.5 py-1.5 text-[12.5px] font-semibold leading-snug"
                  style={{
                    color: accent,
                    background: tokens.selectedBg,
                    borderTop: "1px solid #e6eaee",
                    borderBottomLeftRadius: Math.max(0, tokens.radiusPx - 2),
                    borderBottomRightRadius: Math.max(0, tokens.radiusPx - 2),
                  }}
                >
                  {t.giftBar}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Tier 3 diagnostic card: shown when a bundle exists (or may
 *  exist) but could not be cloned — a blocked fetch, a JS-only app
 *  mount, a stateful widget. It names what was detected and why,
 *  and points at the two recoveries (a Tier 1 starter, or pasting
 *  the rendered HTML). It never silently passes as the widget. */
export function BundleDiagnosticCard({ model }: { model: BundleModel }) {
  const d = model.diagnostics;
  return (
    <div
      className="rounded-xl border-2 border-dashed border-[#d97706] bg-[#fffbeb] p-4 text-[13.5px] text-[#78350f]"
      role="note"
      data-bundle-diagnostic={d.reason || "tier3"}
    >
      <p className="text-[14.5px] font-bold">
        Bundle detected — could not be cloned automatically
      </p>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
        {d.appSignature && <li>App signature: {d.appSignature}</li>}
        {model.detection_source !== "none" && (
          <li>Detection: {model.detection_source}</li>
        )}
        {d.fetchStatus === "blocked" && (
          <li>
            The page fetch was blocked ({d.blockSignature || "bot wall"}) —
            this is not a no-bundle page.
          </li>
        )}
        {d.reason && <li>Reason: {d.reason}</li>}
        {d.statefulControls.length > 0 && (
          <li>Stateful controls found: {d.statefulControls.join(", ")}</li>
        )}
      </ul>
      <p className="mt-2">
        Recovery: start from a Tier 1 preset and fill the tiers in by hand,
        or use <strong>Paste Rendered HTML</strong> — copy the bundle
        widget's rendered HTML from your own browser and the analyzer
        re-runs detection on it locally (no fetch, no page JS).
      </p>
    </div>
  );
}
