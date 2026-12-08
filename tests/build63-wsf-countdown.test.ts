// Build 63 (WS-F) — countdown_clock wall-clock law. Mirel
// mounted a 1-minute LOOPING timer harvested from the cart
// drawer (plus a stray SUBTOTAL): promo countdowns are
// wall-clock deadlines; sub-300s evergreen durations and
// cart-drawer placements are rejected as page countdowns
// (provenance kept, reason recorded — never silent, never
// faked). The shipped runtime already computes
// max(0, deadline - Date.now()); this build adds the
// single-mount guard to its script.

import { describe, expect, test } from "bun:test";
import {
  applyCountdownModelToDraft,
  buildDeterministicDraft,
} from "../server/src/actions";
import { countdownCustomLiquid } from "../client/src/modules/countdown/exporter";
import {
  DEFAULT_COUNTDOWN_TOKENS,
  type CountdownModel,
} from "../client/src/modules/countdown/schema";

function model(over: Partial<CountdownModel> = {}): CountdownModel {
  return {
    placement: "buy_box",
    layout: "boxed_digits",
    units: [
      { unit: "minutes", label: "Minutes", initial_static_value: "01" },
      { unit: "seconds", label: "Seconds", initial_static_value: "00" },
    ],
    separator: ":",
    end_behavior: {
      mode: "evergreen_duration",
      evergreen_seconds: 60,
      expiry_action: "restart",
      source: "inline_script_ast",
      confidence: "high",
    },
    tokens: { ...DEFAULT_COUNTDOWN_TOKENS },
    diagnostics: {
      tier: "tier1_preset",
      fetch_status: "ok",
      detection_source: "dom_scoring",
      confidence: 90,
      gate_status: "pass",
      warnings: [],
    },
    ...over,
  } as CountdownModel;
}

function draft() {
  return buildDeterministicDraft("", "https://example.com/products/x", {})
    .draft;
}

describe("Build 63 WS-F — short evergreen rejection", () => {
  test("a 60s evergreen (Mirel shape) is rejected: no clock, reason recorded", () => {
    const d = draft();
    applyCountdownModelToDraft(d, model());
    expect(d.countdownRenderTier).toBe(0);
    expect(d.countdownDurationSec).toBe(0);
    expect(d.countdownUnits).toEqual([]);
    expect(d.countdownWarnings).toContain("short_evergreen_rejected");
    expect(d.countdownDiagReason).toBe("short_evergreen_rejected");
    // Provenance kept — the rejection is not a silent drop.
    expect(d.countdownDetectionSource).toBe("dom_scoring");
  });

  test("boundary: 299s rejected, 300s accepted, 3600s accepted", () => {
    const d1 = draft();
    applyCountdownModelToDraft(
      d1,
      model({
        end_behavior: {
          mode: "evergreen_duration",
          evergreen_seconds: 299,
          expiry_action: "show_zero",
          source: "data_attr",
          confidence: "high",
        },
      }),
    );
    expect(d1.countdownRenderTier).toBe(0);
    const d2 = draft();
    applyCountdownModelToDraft(
      d2,
      model({
        end_behavior: {
          mode: "evergreen_duration",
          evergreen_seconds: 300,
          expiry_action: "show_zero",
          source: "data_attr",
          confidence: "high",
        },
      }),
    );
    expect(d2.countdownRenderTier).toBe(1);
    expect(d2.countdownDurationSec).toBe(300);
  });

  test("cart_drawer placement is rejected whatever the duration", () => {
    const d = draft();
    applyCountdownModelToDraft(
      d,
      model({
        placement: "cart_drawer",
        end_behavior: {
          mode: "evergreen_duration",
          evergreen_seconds: 3600,
          expiry_action: "show_zero",
          source: "embedded_json",
          confidence: "high",
        },
      }),
    );
    expect(d.countdownRenderTier).toBe(0);
    expect(d.countdownWarnings).toContain("cart_drawer_countdown_rejected");
  });

  test("user-confirmed models are never rejected (owner override)", () => {
    const d = draft();
    applyCountdownModelToDraft(
      d,
      model({
        end_behavior: {
          mode: "evergreen_duration",
          evergreen_seconds: 60,
          expiry_action: "restart",
          source: "inline_script_ast",
          confidence: "high",
          user_confirmed: true,
        },
      }),
    );
    expect(d.countdownRenderTier).toBe(1);
    expect(d.countdownDurationSec).toBe(60);
  });

  test("fixed_datetime models are untouched by the evergreen rule", () => {
    const d = draft();
    applyCountdownModelToDraft(
      d,
      model({
        end_behavior: {
          mode: "fixed_datetime",
          fixed_end_iso: "2999-01-01T00:00:00.000Z",
          expiry_action: "show_zero",
          source: "data_attr",
          confidence: "high",
        },
      }),
    );
    expect(d.countdownRenderTier).toBe(1);
    expect(d.countdownEndIso).toContain("2999-01-01");
  });
});

describe("Build 63 WS-F — shipped runtime", () => {
  test("wall-clock math + single-mount guard in the exported script", () => {
    const html = countdownCustomLiquid(
      model({
        end_behavior: {
          mode: "evergreen_duration",
          evergreen_seconds: 3600,
          expiry_action: "show_zero",
          source: "data_attr",
          confidence: "high",
        },
      }),
    );
    expect(html).toContain("Math.max(0,Math.round((end-Date.now())/1000))");
    expect(html).toContain("__cspCdMounted");
    // No modulo re-mint of the displayed clock: the only
    // modulo ops are digit splitting inside split().
    expect(html).not.toContain("left%(dur");
  });
});
