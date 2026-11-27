// Universal Countdown Cloning — exporter unit tests
// (client/src/modules/countdown/exporter.ts). Covers the locked
// export contract: ONE self-contained custom-liquid block, every
// CSS rule scoped under #countdown-{{ block.id }}, the whole
// configuration carried in data-* attributes, and the evergreen
// deadline persisted under the block-scoped localStorage key
// (a refresh must not reset the timer). Run via `npm run verify`.

import { describe, expect, test } from "bun:test";
import {
  countdownCustomLiquid,
  countdownStandaloneHtml,
} from "../../client/src/modules/countdown/exporter";
import {
  emptyCountdownModel,
  type CountdownModel,
} from "../../client/src/modules/countdown/schema";

function evergreenModel(): CountdownModel {
  const model = emptyCountdownModel();
  model.heading_text = "EXCLUSIVE SALE";
  model.layout = "boxed_digits";
  model.units = [
    { unit: "hours", label: "Hours", initial_static_value: "05" },
    { unit: "minutes", label: "Minutes", initial_static_value: "12" },
    { unit: "seconds", label: "Seconds", initial_static_value: "30" },
  ];
  model.separator = "";
  model.end_behavior = {
    mode: "evergreen_duration",
    evergreen_seconds: 7200,
    expiry_action: "restart",
    source: "data_attr",
    confidence: "high",
  };
  return model;
}

function styleRules(html: string): string[] {
  // Parse rules as selector{body} pairs — a naive split on "}"
  // breaks on the scope itself, which contains Liquid braces
  // (#countdown-{{ block.id }}).
  const rawCss = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
  const css = rawCss.replaceAll("{{ block.id }}", "block-id");
  return [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].map((m) => m[0].trim());
}

describe("countdown exporter — scoped custom-liquid block", () => {
  test("every CSS rule is prefixed with the #countdown- scope", () => {
    const html = countdownCustomLiquid(evergreenModel());
    const rules = styleRules(html);
    expect(rules.length).toBeGreaterThan(3);
    for (const rule of rules) {
      expect(rule.startsWith("#countdown-")).toBe(true);
    }
  });

  test("the block carries its whole configuration in data-* attributes", () => {
    const html = countdownCustomLiquid(evergreenModel());
    expect(html).toContain('data-mode="evergreen_duration"');
    expect(html).toContain('data-duration-sec="7200"');
    expect(html).toContain('data-expiry-action="restart"');
    expect(html).toContain("data-end-iso=");
    expect(html).toContain("data-daily-hhmm=");
    expect(html).toContain('data-storage-key="csp_cd_countdown-{{ block.id }}"');
    expect(html).toContain('id="countdown-{{ block.id }}"');
  });

  test("evergreen persistence: the script reads + writes the scoped storage key", () => {
    const html = countdownCustomLiquid(evergreenModel());
    expect(html).toContain("localStorage.getItem(key)");
    expect(html).toContain("localStorage.setItem(key");
    expect(html).toContain('data-unit="hours"');
    expect(html).toContain('data-unit="minutes"');
    expect(html).toContain('data-unit="seconds"');
    expect(html).toContain("EXCLUSIVE SALE");
  });

  test("a fixed_datetime model exports its ISO end + show_message payload", () => {
    const model = evergreenModel();
    model.end_behavior = {
      mode: "fixed_datetime",
      fixed_end_iso: "2099-01-01T00:00:00.000Z",
      expiry_action: "show_message",
      expiry_message: "Sale over.",
      source: "data_attr",
      confidence: "high",
    };
    const html = countdownCustomLiquid(model);
    expect(html).toContain('data-mode="fixed_datetime"');
    expect(html).toContain('data-end-iso="2099-01-01T00:00:00.000Z"');
    expect(html).toContain('data-expiry-action="show_message"');
    expect(html).toContain("Sale over.");
  });

  test("a daily_reset model exports its cutoff", () => {
    const model = evergreenModel();
    model.end_behavior = {
      mode: "daily_reset",
      daily_cutoff_hhmm: "23:59",
      expiry_action: "restart",
      source: "inline_script_ast",
      confidence: "medium",
    };
    const html = countdownCustomLiquid(model);
    expect(html).toContain('data-mode="daily_reset"');
    expect(html).toContain('data-daily-hhmm="23:59"');
  });

  test("the standalone HTML export uses the fixed #countdown-clone scope", () => {
    const html = countdownStandaloneHtml(evergreenModel());
    expect(html).toContain('id="countdown-clone"');
    expect(html).toContain('data-storage-key="csp_cd_countdown-clone"');
    for (const rule of styleRules(html)) {
      expect(rule.startsWith("#countdown-clone")).toBe(true);
    }
  });
});
