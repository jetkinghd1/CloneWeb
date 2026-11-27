// Universal Countdown Cloning — Tier 1 renderer + Tier 3
// diagnostic card (spec: countdown-cloning spec, "Reproduction").
//
// The Tier 1 renderer is a REAL timer: it ticks on a local
// interval, computes the deadline from the model's end behavior
// (fixed ISO / evergreen duration / next daily cutoff), persists
// the evergreen deadline in localStorage under the same scoped
// key scheme the export uses (csp_cd_<id>) so a refresh does not
// reset it, and executes the expiry action (hide / show_zero /
// show_message / restart).
//
// React-best-practices: all ticking state is LOCAL to this
// component (a deadline ref + one remaining-seconds state), so a
// tick re-renders only the countdown — never the canvas around
// it. Derived digits are computed during render, helpers are
// hoisted to module level, and the interval effect depends only
// on primitives.

import { useEffect, useRef, useState } from "react";
import {
  countdownDigitsFor,
  countdownIsUncertain,
  type CountdownModel,
} from "./schema";

export interface CountdownRendererProps {
  model: CountdownModel;
  /** Instance id used for the evergreen localStorage key
   *  (`csp_cd_<instanceId>`); "preview" on the canvas. */
  instanceId?: string;
}

/** The evergreen storage key for an instance — the same scheme
 *  the exported custom-liquid block uses (csp_cd_{{ block.id }}). */
export function countdownStorageKey(instanceId: string): string {
  return `csp_cd_${instanceId}`;
}

function nextDailyCutoff(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((p) => Number.parseInt(p, 10));
  const d = new Date();
  d.setHours(
    Number.isFinite(h as number) ? (h as number) : 23,
    Number.isFinite(m as number) ? (m as number) : 59,
    59,
    999,
  );
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** Resolve (and, for evergreen, persist) the deadline instant. */
function resolveDeadline(model: CountdownModel, storageKey: string): number {
  const eb = model.end_behavior;
  if (eb.mode === "fixed_datetime" && eb.fixed_end_iso) {
    const t = Date.parse(eb.fixed_end_iso);
    return Number.isFinite(t) ? t : 0;
  }
  if (eb.mode === "daily_reset") {
    return nextDailyCutoff(eb.daily_cutoff_hhmm ?? "23:59");
  }
  const dur = eb.evergreen_seconds ?? 0;
  if (dur > 0) {
    try {
      const stored = Number.parseInt(
        window.localStorage.getItem(storageKey) ?? "",
        10,
      );
      if (Number.isFinite(stored) && stored > Date.now()) return stored;
      const fresh = Date.now() + dur * 1000;
      window.localStorage.setItem(storageKey, String(fresh));
      return fresh;
    } catch {
      return Date.now() + dur * 1000;
    }
  }
  return 0;
}

export function CountdownRenderer({
  model,
  instanceId = "preview",
}: CountdownRendererProps) {
  const storageKey = countdownStorageKey(instanceId);
  const mode = model.end_behavior.mode;
  const expiryAction = model.end_behavior.expiry_action;
  // Lazy initial state: the deadline is resolved once per mount
  // (localStorage read included) and kept in a ref so ticks never
  // re-resolve it.
  const deadlineRef = useRef<number>(0);
  const [remaining, setRemaining] = useState<number>(() => {
    deadlineRef.current = resolveDeadline(model, storageKey);
    return deadlineRef.current > 0
      ? Math.max(0, Math.round((deadlineRef.current - Date.now()) / 1000))
      : (model.end_behavior.evergreen_seconds ?? 0);
  });
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    deadlineRef.current = resolveDeadline(model, storageKey);
    const iv = window.setInterval(() => {
      const left = Math.max(
        0,
        Math.round((deadlineRef.current - Date.now()) / 1000),
      );
      if (left > 0) {
        setRemaining(left);
        return;
      }
      // Expiry: execute the action. restart re-resolves a fresh
      // evergreen deadline (clearing the persisted one first);
      // every other action settles the timer as expired.
      if (expiryAction === "restart" && mode === "evergreen_duration") {
        try {
          window.localStorage.removeItem(storageKey);
        } catch {
          // Storage unavailable — the fresh deadline still applies
          // for this mount.
        }
        deadlineRef.current = resolveDeadline(model, storageKey);
        setRemaining(
          Math.max(0, Math.round((deadlineRef.current - Date.now()) / 1000)),
        );
        return;
      }
      setRemaining(0);
      setExpired(true);
      window.clearInterval(iv);
    }, 250);
    return () => window.clearInterval(iv);
    // The model object identity changes on every editor keystroke;
    // the effect keys on the primitive end-behavior fields only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, expiryAction, storageKey, model.end_behavior.fixed_end_iso,
      model.end_behavior.evergreen_seconds, model.end_behavior.daily_cutoff_hhmm]);

  if (model.diagnostics.tier === "tier3_hydration_stub") {
    return <CountdownDiagnosticCard model={model} />;
  }
  if (expired && expiryAction === "hide") return null;
  if (expired && expiryAction === "show_message") {
    return (
      <div role="timer" className="text-center">
        {model.heading_text && (
          <p className="mb-2 text-[15px] font-extrabold uppercase tracking-wide">
            {model.heading_text}
          </p>
        )}
        <p className="text-sm font-bold">
          {model.end_behavior.expiry_message ?? "This offer has ended."}
        </p>
      </div>
    );
  }

  const t = model.tokens;
  const digits = countdownDigitsFor(model.units, remaining);
  const uncertain =
    countdownIsUncertain(model) &&
    model.end_behavior.user_confirmed !== true &&
    (model.end_behavior.source === "static_digits_inferred" ||
      model.end_behavior.source === "fallback_default");

  const unitEls = model.units.map((u, i) => (
    <span key={u.unit} className="contents">
      {i > 0 && model.separator && model.layout === "inline_colon" && (
        <span aria-hidden className="pt-2 text-lg font-extrabold">
          {model.separator}
        </span>
      )}
      <span className="flex flex-col items-center gap-[3px]">
        <span
          data-countdown-digit={u.unit}
          className={
            model.layout === "boxed_digits"
              ? "flex min-w-[46px] items-center justify-center px-1.5 py-[7px] text-xl font-extrabold leading-none"
              : "text-[17px] font-extrabold leading-none"
          }
          style={
            model.layout === "boxed_digits"
              ? {
                  background: t.box_bg,
                  color: t.digit_color,
                  border: `1px solid ${t.border_color}`,
                  borderRadius: t.border_radius,
                  fontVariantNumeric: "tabular-nums",
                }
              : {
                  color: model.layout === "minimal_pill" ? t.digit_color : t.heading_color,
                  fontVariantNumeric: "tabular-nums",
                }
          }
        >
          {digits[i] ?? "00"}
        </span>
        <span
          className="text-[10.5px] font-bold uppercase tracking-wide"
          style={{
            color: model.layout === "minimal_pill" ? t.digit_color : t.label_color,
          }}
        >
          {u.label}
        </span>
      </span>
    </span>
  ));

  return (
    <div role="timer" className="text-center" style={{ background: t.container_bg }}>
      {model.heading_text && (
        <p
          className="mb-2 text-[15px] font-extrabold uppercase tracking-wide"
          style={{ color: t.heading_color }}
        >
          {model.heading_text}
        </p>
      )}
      {model.subtext && (
        <p className="mb-2 text-[13px]" style={{ color: t.label_color }}>
          {model.subtext}
        </p>
      )}
      {model.layout === "minimal_pill" ? (
        <span
          className="inline-flex items-start gap-1.5 rounded-full px-3 py-1"
          style={{ background: t.box_bg, border: `1px solid ${t.border_color}` }}
        >
          {unitEls}
        </span>
      ) : (
        <div className="flex items-start justify-center gap-1.5">{unitEls}</div>
      )}
      {uncertain && (
        <p className="mt-2 inline-block rounded bg-[#fef3c7] px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-[#92400e]">
          End time estimated — verify
        </p>
      )}
    </div>
  );
}

/** Tier 3 diagnostic card: shown when a countdown exists (or may
 *  exist) but could not be cloned — a blocked fetch, a JS-only app
 *  mount (Vairo and friends), a script-only footprint. It names
 *  what was detected and why, and never pretends to be the timer. */
export function CountdownDiagnosticCard({ model }: { model: CountdownModel }) {
  const d = model.diagnostics;
  return (
    <div
      className="rounded-xl border-2 border-dashed border-[#d97706] bg-[#fffbeb] p-4 text-[13.5px] text-[#78350f]"
      role="note"
      data-countdown-diagnostic={d.detection_source}
    >
      <p className="text-[14.5px] font-bold">
        Countdown detected — could not be cloned automatically
      </p>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
        {d.detection_source !== "none" && (
          <li>Detection: {d.detection_source}</li>
        )}
        {d.fetch_status === "blocked" && (
          <li>
            The page fetch was blocked — this is not a no-countdown page.
          </li>
        )}
        {d.warnings.map((w) => (
          <li key={w}>{w}</li>
        ))}
      </ul>
      <p className="mt-2">
        Recovery: start from a Tier 1 preset and fill the end behavior in by
        hand, or paste the timer's rendered HTML from your own browser and
        re-run detection on it locally (no fetch, no page JS).
      </p>
    </div>
  );
}
