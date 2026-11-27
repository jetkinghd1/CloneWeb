// Universal Countdown Cloning — data model (spec:
// ~/workspace/clone-studio-pro-countdown-cloning-spec-2026-11-27.md).
//
// Single source of truth for the countdown timer's shape, shared
// by the detection pipeline (./detect.ts, imported by the server
// too), the end-behavior / token recovery (./scraper.ts), the
// canvas renderer (./CountdownRenderer.tsx) and the exporters
// (./exporter.ts). Like the bundle module, the countdown is cloned
// as a REAL working timer (Tier 1) driven by extracted config —
// not an app-owned placeholder slot. What stays app-owned:
// server-enforced per-visitor discount expiry, cross-device /
// incognito-proof tracking, cart-reservation locks and
// multi-campaign scheduling / analytics.
//
// Field names follow the spec verbatim (placement, layout, units,
// separator, end_behavior, tokens, diagnostics) so a value keeps
// the same name from the source page's markup to the export.

/** Where on the page the countdown lives. Detection scans the
 *  header + main + top-level sections, not only the buy box. */
export type CountdownPlacement =
  | "buy_box"
  | "announcement_bar"
  | "section_banner"
  | "cart_drawer";

export type CountdownLayout =
  | "boxed_digits"
  | "inline_colon"
  | "minimal_pill";

export type CountdownUnitKind = "days" | "hours" | "minutes" | "seconds";

export interface CountdownUnit {
  unit: CountdownUnitKind;
  /** Unit label verbatim from the source ("Hours", "HRS", "H"). */
  label: string;
  /** The digit string the source page rendered statically
   *  ("05", "12"); "--" / "" when the source left the slot empty
   *  for its JS to fill. Seeds the honest static-digits fallback. */
  initial_static_value: string;
}

/** LOCKED enum — how the end behavior was recovered. The recovery
 *  order is strict (see ./scraper.ts): data attributes / embedded
 *  JSON first, bound inline scripts second, honest fallbacks last. */
export type CountdownEndSource =
  | "data_attr"
  | "inline_script_ast"
  | "embedded_json"
  | "static_digits_inferred"
  | "fallback_default";

export type CountdownEndMode =
  | "fixed_datetime"
  | "evergreen_duration"
  | "daily_reset"
  | "unknown";

export type CountdownExpiryAction =
  | "hide"
  | "show_zero"
  | "show_message"
  | "restart";

export type CountdownConfidence = "high" | "medium" | "low";

export interface CountdownEndBehavior {
  mode: CountdownEndMode;
  /** fixed_datetime: the recovered end instant, ISO-8601. */
  fixed_end_iso?: string;
  /** evergreen_duration: the per-visitor duration, in seconds. */
  evergreen_seconds?: number;
  /** daily_reset: local time-of-day the timer resets at ("23:59"). */
  daily_cutoff_hhmm?: string;
  timezone_hint?: string;
  expiry_action: CountdownExpiryAction;
  expiry_message?: string;
  /** The localStorage key the SOURCE page used for its evergreen
   *  deadline, when its script exposed one — a hint only; the
   *  clone always persists under its own scoped key. */
  persistence_key_hint?: string;
  source: CountdownEndSource;
  confidence: CountdownConfidence;
  /** The user has reviewed a low-confidence end behavior in the
   *  Inspector and confirmed it ("End time estimated — verify"
   *  banner + Confirm button). Unconfirmed inferred / default end
   *  behavior hard-fails the strict gate. */
  user_confirmed?: boolean;
}

/** LOCKED enum — token provenance. Resolution order is
 *  inline_css > stylesheet_css > atc_button_fallback > neutral;
 *  both fallbacks flag the gate. NEVER hardcode a brand colour
 *  (the source's orange is read as a token, never assumed). */
export type CountdownTokenSource =
  | "inline_css"
  | "stylesheet_css"
  | "atc_button_fallback"
  | "neutral";

export interface CountdownTokens {
  container_bg: string;
  /** Background of one digit box (boxed_digits layout). */
  box_bg: string;
  digit_color: string;
  label_color: string;
  heading_color: string;
  border_color: string;
  /** Digit-box corner radius in px. */
  border_radius: number;
  token_source: CountdownTokenSource;
}

/** The neutral fallback token set: a near-black neutral
 *  (#111827), never a brand colour. Used when neither the page's
 *  own CSS nor its Add-to-Cart button exposes a colour. */
export const DEFAULT_COUNTDOWN_TOKENS: CountdownTokens = {
  container_bg: "#ffffff",
  box_bg: "#111827",
  digit_color: "#ffffff",
  label_color: "#111827",
  heading_color: "#111827",
  border_color: "#111827",
  border_radius: 8,
  token_source: "neutral",
};

/** LOCKED enum — how the countdown was detected. */
export type CountdownDetectionSource =
  | "dom_scoring"
  | "embedded_json"
  | "app_mount_only"
  | "script_footprint_only"
  | "none";

/** LOCKED enum — what the comparison gate records. Uncertainty is
 *  always flagged, never silently passed. */
export type CountdownGateStatus =
  | "pass"
  | "flag_uncertain"
  | "flag_ambiguous"
  | "flag_requires_review";

export interface CountdownDiagnostics {
  /** tier1_preset = a real cloned timer; tier3_hydration_stub =
   *  a diagnostic stub for an app mount / JS-only / blocked page. */
  tier: "tier1_preset" | "tier3_hydration_stub";
  fetch_status: "ok" | "blocked";
  detection_source: CountdownDetectionSource;
  /** 0–100 structural confidence (Pass A score; thresholds LOCKED:
   *  accept >= 70, ambiguous 45–69, reject < 45). */
  confidence: number;
  gate_status: CountdownGateStatus;
  /** Machine-readable warning codes (fixed_date_expired,
   *  disqualifier:stat_counter, fetch_blocked, …). */
  warnings: string[];
}

export interface CountdownModel {
  placement: CountdownPlacement;
  layout: CountdownLayout;
  /** Heading verbatim from the source ("EXCLUSIVE SALE"). */
  heading_text?: string;
  subtext?: string;
  /** 2–4 units in strictly descending order (D>H>M>S). */
  units: CountdownUnit[];
  /** Separator rendered between units (":" for inline_colon,
   *  "" for boxed digits with no visible separator). */
  separator: string;
  end_behavior: CountdownEndBehavior;
  tokens: CountdownTokens;
  diagnostics: CountdownDiagnostics;
}

/** The default H/M/S unit set (labels as full words) used for
 *  Tier 3 stubs and empty models — the most common source shape. */
export function defaultCountdownUnits(): CountdownUnit[] {
  return [
    { unit: "hours", label: "Hours", initial_static_value: "00" },
    { unit: "minutes", label: "Minutes", initial_static_value: "00" },
    { unit: "seconds", label: "Seconds", initial_static_value: "00" },
  ];
}

/** A well-formed empty model: no heading, H/M/S units, an UNKNOWN
 *  end behavior at low confidence from the fallback default — an
 *  empty model never fabricates an end time silently. */
export function emptyCountdownModel(
  partial: Partial<CountdownModel> = {},
): CountdownModel {
  return {
    placement: partial.placement ?? "buy_box",
    layout: partial.layout ?? "boxed_digits",
    heading_text: partial.heading_text,
    subtext: partial.subtext,
    units: partial.units ?? defaultCountdownUnits(),
    separator: partial.separator ?? ":",
    end_behavior: partial.end_behavior ?? {
      mode: "unknown",
      expiry_action: "show_zero",
      source: "fallback_default",
      confidence: "low",
    },
    tokens: partial.tokens ?? { ...DEFAULT_COUNTDOWN_TOKENS },
    diagnostics: partial.diagnostics ?? {
      tier: "tier1_preset",
      fetch_status: "ok",
      detection_source: "none",
      confidence: 0,
      gate_status: "pass",
      warnings: [],
    },
  };
}

/** Seconds represented by a unit set's static digits (the seed for
 *  the static_digits_inferred evergreen fallback). Non-numeric
 *  slots ("--", "") count as zero. */
export function countdownUnitsToSeconds(units: CountdownUnit[]): number {
  const per: Record<CountdownUnitKind, number> = {
    days: 86400,
    hours: 3600,
    minutes: 60,
    seconds: 1,
  };
  let total = 0;
  for (const u of units) {
    const n = Number.parseInt(u.initial_static_value, 10);
    if (Number.isFinite(n) && n > 0) total += n * per[u.unit];
  }
  return total;
}

/** True when the gate must NOT pass this model clean: a Tier 3
 *  stub, any non-pass gate status, a low-confidence end behavior,
 *  an inferred / default end source the user has not confirmed,
 *  or an expired fixed date. Mirrors the bundle module's rule
 *  that uncertainty is flagged, never silently passed. */
export function countdownIsUncertain(model: CountdownModel): boolean {
  const d = model.diagnostics;
  if (d.tier === "tier3_hydration_stub") return true;
  if (d.gate_status !== "pass") return true;
  if (d.warnings.includes("fixed_date_expired")) return true;
  const eb = model.end_behavior;
  if (eb.confidence === "low") return true;
  if (
    (eb.source === "static_digits_inferred" ||
      eb.source === "fallback_default") &&
    eb.user_confirmed !== true
  ) {
    return true;
  }
  return false;
}

/** Zero-pad a remaining-seconds count into per-unit digit strings
 *  following the model's own unit sequence. Shared by the React
 *  renderer and (as an algorithm reference) the exported JS. */
export function countdownDigitsFor(
  units: CountdownUnit[],
  remainingSeconds: number,
): string[] {
  const per: Record<CountdownUnitKind, number> = {
    days: 86400,
    hours: 3600,
    minutes: 60,
    seconds: 1,
  };
  let rest = Math.max(0, Math.floor(remainingSeconds));
  return units.map((u, i) => {
    const isLast = i === units.length - 1;
    const size = per[u.unit];
    const value = isLast && u.unit !== "seconds"
      ? Math.floor(rest / size)
      : Math.floor(rest / size);
    rest -= value * size;
    return String(value).padStart(2, "0");
  });
}
