// Universal Countdown Cloning — end-behavior recovery + style
// tokens (spec: countdown-cloning spec, "End-behavior recovery"
// and the token fallback chain).
//
// The analyzer runs server-side and cannot execute the source
// page's JavaScript, so the timer's end behavior is RECOVERED
// from static evidence in a STRICT order — a later step runs only
// when every earlier step found nothing:
//
//   1. data-* attributes / <time datetime> / embedded JSON and
//      inline config objects (high confidence);
//   2. pattern scans over ONLY the inline scripts bound to the
//      matched container (medium–high);
//   3. honest fallbacks (low confidence, NEVER silent): non-zero
//      static digits seed an evergreen duration; all-zero digits
//      or logic living in an external bundle fall back to a
//      2-hour evergreen default.
//
// A recovered fixed date that is already past at analysis time is
// kept but warned (fixed_date_expired) and gate-flagged — the
// clone never ships a dead 00:00:00 timer as if it were live.
//
// Pure string functions only: this file is imported by the server
// bundle as well as the client, so no DOM APIs may be used.

import {
  DEFAULT_COUNTDOWN_TOKENS,
  countdownUnitsToSeconds,
  type CountdownEndBehavior,
  type CountdownTokens,
  type CountdownUnit,
} from "./schema";

// ---------------------------------------------------------------------
// Small HTML helpers (mirrors the bundle scraper's conventions)

export function decodeCountdownEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n: string) =>
      String.fromCodePoint(Number.parseInt(n, 10) || 32),
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) =>
      String.fromCodePoint(Number.parseInt(n, 16) || 32),
    );
}

/** Visible text of an HTML fragment: script/style/template
 *  bodies dropped, tags stripped, entities decoded, whitespace
 *  collapsed. Candidate fragments are ±2500-char WINDOWS cut from
 *  the page, so a window can START or END in the middle of a
 *  script/style body (the Stepprs sale bar sits right after
 *  Shopify's analytics bootstrap script): a dangling partial body
 *  at either edge is dropped too — through the first unmatched
 *  close tag at the head, and from an unmatched open tag at the
 *  tail — otherwise script code floods the "visible text" and
 *  trips the stat-counter disqualifier on a real timer. */
export function countdownTextOf(fragment: string): string {
  let s = fragment
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi, " ");
  // Head: an unmatched close tag means the window opened inside
  // that element's body — drop everything through it.
  for (const tag of ["script", "style", "template"]) {
    const closeIdx = s.search(new RegExp(`</${tag}>`, "i"));
    const openIdx = s.search(new RegExp(`<${tag}\\b`, "i"));
    if (closeIdx >= 0 && (openIdx < 0 || closeIdx < openIdx)) {
      s = s.slice(closeIdx + tag.length + 3);
    }
  }
  // Tail: an unmatched open tag means the window ends inside
  // that element's body — drop from it onward.
  for (const tag of ["script", "style", "template"]) {
    const opens = [...s.matchAll(new RegExp(`<${tag}\\b`, "gi"))].length;
    const closes = [...s.matchAll(new RegExp(`</${tag}>`, "gi"))].length;
    if (opens > closes) {
      const lastOpen = s.toLowerCase().lastIndexOf(`<${tag}`);
      if (lastOpen >= 0) s = s.slice(0, lastOpen);
    }
  }
  return decodeCountdownEntities(s.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/** The bodies of every INLINE <script> (src= scripts carry no
 *  body the analyzer can read — their logic is external). */
export function inlineScriptBodies(html: string): string[] {
  const out: string[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    if (/\bsrc\s*=/i.test(m[1] ?? "")) continue;
    const body = (m[2] ?? "").trim();
    if (body) out.push(body);
  }
  return out;
}

function attrOf(tag: string, name: string): string {
  const m = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i",
  ).exec(tag);
  return decodeCountdownEntities(m?.[1] ?? m?.[2] ?? m?.[3] ?? "");
}

// ---------------------------------------------------------------------
// Colour helpers

function rgbToHex(r: number, g: number, b: number): string {
  const h = (n: number) =>
    Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0").toUpperCase();
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** A CSS colour value ("255, 91, 0", "rgb(255,91,0)", "#A1B2C3")
 *  as an uppercase hex string; "" when unrecognized. */
export function countdownCssColorToHex(value: string): string {
  const v = value.trim();
  const hex = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(v);
  if (hex) {
    const h = hex[1] ?? "";
    return h.length === 3
      ? `#${h.split("").map((c) => c + c).join("")}`.toUpperCase()
      : `#${h}`.toUpperCase();
  }
  const rgb = /(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(v);
  if (rgb) return rgbToHex(Number(rgb[1]), Number(rgb[2]), Number(rgb[3]));
  return "";
}

// ---------------------------------------------------------------------
// Step 1b — embedded JSON / inline config mining (Pass B)
//
// Sources, in order: <script type="application/json"> bodies,
// data-* attributes carrying JSON, and inline config-object
// assignments (`const countdonwTimerProduct = {...}` — the Vairo
// app block on FeetyFirst, typo and all: the app assigns the
// product JSON to a misspelled `countdonwTimer*` global beside an
// external storefront.js and an empty mount div). A config yields
// an end behavior ONLY when it carries end / duration / daily
// keys of its own — the FeetyFirst product object carries none
// (its dates are product published_at / created_at), so it
// correctly yields nothing and the footprint route decides.

export interface CountdownEmbeddedConfig {
  endBehavior: CountdownEndBehavior | null;
  /** The variable the config was assigned to, when known
   *  ("countdonwTimerProduct"). */
  configName: string;
  /** A known countdown app's signature, when the config or the
   *  surrounding markup names one ("vairo"). */
  appSignature: string;
}

const ISO_DATE_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function endBehaviorFromConfigValue(
  value: unknown,
  depth: number,
): CountdownEndBehavior | null {
  if (depth > 6 || value === null || typeof value !== "object") return null;
  const obj = value as Record<string, unknown>;
  const num = (v: unknown): number | null => {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  // Fixed end: an end/deadline/expires key holding an ISO string
  // or a Unix timestamp (10-digit seconds / 13-digit ms). Product
  // timestamps (published_at, created_at) are deliberately NOT
  // end keys.
  for (const key of [
    "end", "end_date", "endDate", "deadline", "expires_at",
    "expiresAt", "ends_at", "endsAt", "target_date", "targetDate",
  ]) {
    const v = obj[key];
    if (typeof v === "string" && ISO_DATE_RE.test(v.trim())) {
      const d = new Date(v.trim());
      if (Number.isFinite(d.getTime())) {
        return {
          mode: "fixed_datetime",
          fixed_end_iso: d.toISOString(),
          expiry_action: "show_zero",
          source: "embedded_json",
          confidence: "high",
        };
      }
    }
    const ts = num(v);
    if (ts !== null && ts >= 1e9) {
      const ms = ts >= 1e12 ? ts : ts * 1000;
      return {
        mode: "fixed_datetime",
        fixed_end_iso: new Date(ms).toISOString(),
        expiry_action: "show_zero",
        source: "embedded_json",
        confidence: "high",
      };
    }
  }
  // Daily reset: an explicit daily flag or a cutoff time-of-day.
  const cutoff = obj.daily_cutoff ?? obj.cutoff_time ?? obj.cutoffTime;
  if (
    obj.daily === true ||
    obj.reset_daily === true ||
    (typeof cutoff === "string" && /^\d{1,2}:\d{2}$/.test(cutoff))
  ) {
    return {
      mode: "daily_reset",
      daily_cutoff_hhmm:
        typeof cutoff === "string" ? cutoff : "23:59",
      expiry_action: "restart",
      source: "embedded_json",
      confidence: "high",
    };
  }
  // Evergreen duration: explicit duration keys, in seconds /
  // minutes / a days+hours+minutes composite (popup-style configs
  // such as duration_days / duration_hours / duration_minutes).
  const seconds = num(obj.duration_seconds ?? obj.durationSeconds ?? obj.evergreen_seconds);
  if (seconds !== null) {
    return {
      mode: "evergreen_duration",
      evergreen_seconds: Math.round(seconds),
      expiry_action: "restart",
      source: "embedded_json",
      confidence: "high",
    };
  }
  const minutes = num(obj.duration_minutes ?? obj.durationMinutes ?? obj.duration);
  const hours = num(obj.duration_hours ?? obj.durationHours);
  const days = num(obj.duration_days ?? obj.durationDays);
  if (minutes !== null || hours !== null || days !== null) {
    const total =
      (days ?? 0) * 86400 + (hours ?? 0) * 3600 + (minutes ?? 0) * 60;
    if (total > 0) {
      return {
        mode: "evergreen_duration",
        evergreen_seconds: total,
        expiry_action: "restart",
        source: "embedded_json",
        confidence: "high",
      };
    }
  }
  for (const v of Object.values(obj)) {
    const found = endBehaviorFromConfigValue(v, depth + 1);
    if (found) return found;
  }
  return null;
}

/** Extract the balanced `{...}` object literal starting at
 *  `start` (index of "{"), honouring string literals. */
function balancedObjectLiteral(text: string, start: number): string {
  let depth = 0;
  let inStr: string | null = null;
  for (let i = start; i < text.length; i++) {
    const ch = text[i] ?? "";
    if (inStr) {
      if (ch === "\\") i += 1;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") inStr = ch;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return "";
}

/** Mine embedded JSON / inline config objects for an end
 *  behavior. Returns the config's provenance even when it carries
 *  no end behavior (configName / appSignature still identify the
 *  app for the footprint route). */
export function mineCountdownEmbeddedConfig(
  html: string,
): CountdownEmbeddedConfig {
  let appSignature = "";
  if (/vairo/i.test(html)) appSignature = "vairo";
  const candidates: { raw: string; name: string }[] = [];
  const jsonRe = /<script\b[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = jsonRe.exec(html)) !== null) {
    if (m[1]) candidates.push({ raw: m[1], name: "" });
  }
  // Inline config assignments, countdown-named first (the Vairo
  // `countdonwTimerProduct` global — source typo preserved), then
  // any `countdown*` / `timer*` global.
  const assignRe =
    /\b(?:const|let|var|window\.)\s*([A-Za-z_$][\w$]*)\s*=\s*\{/g;
  const bodies = inlineScriptBodies(html);
  for (const body of bodies) {
    assignRe.lastIndex = 0;
    let am: RegExpExecArray | null;
    while ((am = assignRe.exec(body)) !== null) {
      const name = am[1] ?? "";
      if (!/countdow?n|timer/i.test(name)) continue;
      const raw = balancedObjectLiteral(body, am.index + am[0].length - 1);
      if (raw) candidates.push({ raw, name });
    }
  }
  let firstConfigName = "";
  for (const cand of candidates.slice(0, 12)) {
    try {
      const parsed: unknown = JSON.parse(cand.raw);
      const eb = endBehaviorFromConfigValue(parsed, 0);
      if (eb) {
        return { endBehavior: eb, configName: cand.name, appSignature };
      }
      if (cand.name && !firstConfigName) {
        // A named countdown config that parsed but carries no end
        // behavior: record its name and keep mining the rest.
        firstConfigName = cand.name;
      }
    } catch {
      // Not JSON (a JS object literal with unquoted keys, etc.) —
      // keep mining; the footprint route handles the rest.
    }
  }
  return { endBehavior: null, configName: firstConfigName, appSignature };
}

// ---------------------------------------------------------------------
// Step 1a — data-* attributes / <time datetime> on the container

function fixedFromIso(
  iso: string,
  source: CountdownEndBehavior["source"],
): CountdownEndBehavior | null {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  return {
    mode: "fixed_datetime",
    fixed_end_iso: d.toISOString(),
    expiry_action: "show_zero",
    source,
    confidence: "high",
  };
}

/** The data-attribute end-behavior read, exposed for the
 *  widget-tag scan in detect.ts (Pass B2): app widgets that render
 *  client-side often still inline their whole timer config as
 *  data-* attributes on the mount element itself. */
export function endBehaviorFromDataAttrs(
  fragment: string,
): CountdownEndBehavior | null {
  return endFromDataAttrs(fragment);
}

function endFromDataAttrs(containerHtml: string): CountdownEndBehavior | null {
  // <time datetime="…"> inside the container.
  const timeM = /<time\b[^>]*\bdatetime\s*=\s*"([^"]+)"/i.exec(containerHtml);
  if (timeM?.[1] && ISO_DATE_RE.test(timeM[1].trim())) {
    const eb = fixedFromIso(timeM[1].trim(), "data_attr");
    if (eb) return eb;
  }
  // data-end / data-end-date / data-deadline / data-countdown-end …
  const endM =
    /\bdata-(?:end(?:-date)?|deadline|countdown-end|target(?:-date)?)\s*=\s*"([^"]+)"/i
      .exec(containerHtml);
  if (endM?.[1]) {
    const raw = endM[1].trim();
    if (ISO_DATE_RE.test(raw)) {
      const eb = fixedFromIso(raw, "data_attr");
      if (eb) return eb;
    }
    if (/^\d{13}$/.test(raw)) {
      const eb = fixedFromIso(new Date(Number(raw)).toISOString(), "data_attr");
      if (eb) return eb;
    }
    if (/^\d{10}$/.test(raw)) {
      const eb = fixedFromIso(
        new Date(Number(raw) * 1000).toISOString(),
        "data_attr",
      );
      if (eb) return eb;
    }
  }
  // data-end-utc: an epoch end some widgets carry beside a mode
  // flag ("0" is the unset placeholder, never a 1970 end date).
  const utcM =
    /\bdata-end-utc\s*=\s*"([^"]+)"/i.exec(containerHtml);
  if (utcM?.[1] && utcM[1].trim() !== "0") {
    const raw = utcM[1].trim();
    if (/^\d{13}$/.test(raw)) {
      const eb = fixedFromIso(new Date(Number(raw)).toISOString(), "data_attr");
      if (eb) return eb;
    } else if (/^\d{10}$/.test(raw)) {
      const eb = fixedFromIso(
        new Date(Number(raw) * 1000).toISOString(),
        "data_attr",
      );
      if (eb) return eb;
    } else if (ISO_DATE_RE.test(raw)) {
      const eb = fixedFromIso(raw, "data_attr");
      if (eb) return eb;
    }
  }
  // Mode-flagged fixed duration: data-mode="fixedDuration" (and
  // its snake/kebab spellings) with the length in a duration attr
  // — the inline config shape app widgets ship when the timer
  // itself renders client-side (2026-11-28: the buy-box bundle
  // countdown on FeetyFirst; the shape is app-agnostic).
  const modeM = /\bdata-mode\s*=\s*"([^"]+)"/i.exec(containerHtml);
  if (modeM?.[1] && /fixed[-_]?duration|evergreen|duration/i.test(modeM[1])) {
    const dm =
      /\bdata-duration-minutes\s*=\s*"(\d+)"/i.exec(containerHtml) ??
      /\bdata-duration-seconds\s*=\s*"(\d+)"/i.exec(containerHtml) ??
      /\bdata-duration\s*=\s*"(\d+)"/i.exec(containerHtml);
    if (dm?.[1]) {
      const isMinutes = /minutes/i.test(dm[0]);
      return {
        mode: "evergreen_duration",
        evergreen_seconds: Number(dm[1]) * (isMinutes ? 60 : 1),
        expiry_action: "restart",
        source: "data_attr",
        confidence: "high",
      };
    }
  }
  // Daily reset: a data-daily flag or a time-of-day cutoff attr.
  const dailyM =
    /\bdata-(?:daily-cutoff|cutoff|reset-time)\s*=\s*"(\d{1,2}:\d{2})"/i
      .exec(containerHtml);
  if (dailyM?.[1] || /\bdata-daily(?:-reset)?\b/i.test(containerHtml)) {
    return {
      mode: "daily_reset",
      daily_cutoff_hhmm: dailyM?.[1] ?? "23:59",
      expiry_action: "restart",
      source: "data_attr",
      confidence: "high",
    };
  }
  // Evergreen duration attrs (checked after daily so an explicit
  // daily flag is never read as a duration).
  const minutesM = /\bdata-(?:minutes|duration-minutes)\s*=\s*"(\d+)"/i.exec(containerHtml);
  if (minutesM?.[1]) {
    return {
      mode: "evergreen_duration",
      evergreen_seconds: Number(minutesM[1]) * 60,
      expiry_action: "restart",
      source: "data_attr",
      confidence: "high",
    };
  }
  const durationM =
    /\bdata-(?:duration|evergreen)(?:-seconds)?\s*=\s*"(\d+)"/i.exec(containerHtml);
  if (durationM?.[1]) {
    return {
      mode: "evergreen_duration",
      evergreen_seconds: Number(durationM[1]),
      expiry_action: "restart",
      source: "data_attr",
      confidence: "high",
    };
  }
  return null;
}

// ---------------------------------------------------------------------
// Step 2 — inline scripts BOUND to the matched container
//
// Only scripts that reference the container (by its id, or by an
// unmistakable countdown/timer/countdonw name) are scanned — a
// page carries dozens of unrelated scripts and another widget's
// Date math must never leak into this timer.

/** Every id appearing in the container fragment. The fragment is
 *  a window around the matched slots, so its FIRST tag is often
 *  an ancestor (<main>, a section) — binding must consider the
 *  ids of the container and its descendants, not just the first
 *  tag's. */
function containerIdsOf(containerHtml: string): string[] {
  const ids: string[] = [];
  const re = /<[a-zA-Z][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(containerHtml)) !== null) {
    const id = attrOf(m[0], "id");
    if (id) ids.push(id);
  }
  return ids;
}

/** Every data-* attribute NAME appearing in the container
 *  fragment (data-sbf-h, data-end-date, …): a script that queries
 *  one of the container's own hooks is bound to this timer just
 *  as surely as one that names its id — hand-coded bars (the
 *  Stepprs SBF bar) bind exclusively through data-* selectors
 *  and carry no countdown/timer word in the script at all. */
function containerDataHooksOf(containerHtml: string): string[] {
  const hooks = new Set<string>();
  // Attribute names with OR without a value — hand-coded bars
  // use bare presence hooks (`<span data-sbf-h>`), which an
  // =-anchored pattern silently misses.
  const re = /\b(data-[a-z][a-z0-9-]*)(?=[\s=>/])/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(containerHtml)) !== null) {
    if (m[1]) hooks.add(m[1].toLowerCase());
  }
  return [...hooks];
}

function boundScripts(html: string, containerHtml: string): string[] {
  const ids = containerIdsOf(containerHtml);
  const hooks = containerDataHooksOf(containerHtml);
  return inlineScriptBodies(html).filter((body) => {
    if (ids.some((id) => body.includes(id))) return true;
    if (hooks.some((h) => body.includes(h))) return true;
    return (
      /countdow?n|countdown|timer/i.test(body) &&
      /setInterval|Date\.now|localStorage|new Date|setHours/.test(body)
    );
  });
}

/** Evaluate a millisecond constant expression the way the source
 *  script writes it: a bare number (7200000), a product chain
 *  (2 * 60 * 60 * 1000), or a seconds constant × 1000. Returns
 *  seconds, or null when nothing readable is there. */
function msExpressionToSeconds(script: string): number | null {
  const chain = /(\d[\d\s*]*\*\s*1000)\b/.exec(script);
  if (chain?.[1]) {
    const parts = chain[1].split("*").map((p) => Number(p.trim()));
    if (parts.every((n) => Number.isFinite(n) && n > 0)) {
      const ms = parts.reduce((a, b) => a * b, 1);
      if (ms >= 1000) return Math.round(ms / 1000);
    }
  }
  const bare = /\b(\d{5,})\b/.exec(script);
  if (bare?.[1]) {
    const n = Number(bare[1]);
    if (n >= 10000 && n % 1000 === 0) return Math.round(n / 1000);
  }
  return null;
}

function endFromBoundScripts(
  html: string,
  containerHtml: string,
): CountdownEndBehavior | null {
  const scripts = boundScripts(html, containerHtml);
  for (const script of scripts) {
    // Daily reset first among script patterns: setHours(23,59,59)
    // is unambiguous and a `new Date()` beside it is just "today".
    // setHours(24, …) and the next-midnight constructor
    // `new Date(y, m, d + 1, 0, 0, 0)` (the Stepprs SBF bar's
    // "each sale runs until midnight that day") are the same
    // daily reset with a 00:00 cutoff.
    const dailyM = /set(?:UTC)?Hours\(\s*(\d{1,2})\s*,\s*(\d{1,2})/.exec(script);
    if (dailyM) {
      const hh = Number(dailyM[1] ?? "23");
      return {
        mode: "daily_reset",
        daily_cutoff_hhmm:
          hh >= 24
            ? "00:00"
            : `${String(hh).padStart(2, "0")}:${(dailyM[2] ?? "59").padStart(2, "0")}`,
        expiry_action: "restart",
        source: "inline_script_ast",
        confidence: "medium",
      };
    }
    if (
      // The constructor's own argument list nests parens
      // (now.getFullYear(), now.getDate() + 1, …), so the span
      // between `new Date(` and the day+1 term is a bounded
      // any-char window, not a [^)]* run.
      /new Date\([\s\S]{0,140}?\.getDate\(\)\s*\+\s*1/.test(script) ||
      /new Date\([\s\S]{0,140}?\+\s*86400000/.test(script)
    ) {
      return {
        mode: "daily_reset",
        daily_cutoff_hhmm: "00:00",
        expiry_action: "restart",
        source: "inline_script_ast",
        confidence: "medium",
      };
    }
    // Evergreen: a persisted deadline — localStorage + Date.now +
    // a millisecond constant. The storage key the source reads is
    // kept as the persistence hint.
    if (/localStorage\.getItem/.test(script) && /Date\.now|new Date\(\)\.getTime/.test(script)) {
      const seconds = msExpressionToSeconds(script);
      if (seconds !== null) {
        const keyM = /localStorage\.getItem\(\s*["']([^"']+)["']/.exec(script);
        return {
          mode: "evergreen_duration",
          evergreen_seconds: seconds,
          expiry_action: "restart",
          persistence_key_hint: keyM?.[1],
          source: "inline_script_ast",
          confidence: "medium",
        };
      }
    }
    // Fixed: new Date("…") / Date.parse("…") / a 13-digit epoch
    // near an end/target/deadline name.
    const dateM =
      /(?:new Date|Date\.parse)\(\s*["']([^"']+)["']/.exec(script);
    if (dateM?.[1] && ISO_DATE_RE.test(dateM[1].trim())) {
      const eb = fixedFromIso(dateM[1].trim(), "inline_script_ast");
      if (eb) return { ...eb, confidence: "medium" };
    }
    const epochM = /\b(1[6-9]\d{11}|2\d{12})\b/.exec(script);
    if (epochM?.[1] && /(?:end|target|deadline|expire)/i.test(script)) {
      const eb = fixedFromIso(
        new Date(Number(epochM[1])).toISOString(),
        "inline_script_ast",
      );
      if (eb) return { ...eb, confidence: "medium" };
    }
  }
  return null;
}

// ---------------------------------------------------------------------
// Recovery orchestration (STRICT order) + the stale-date guard

export interface CountdownEndRecovery {
  endBehavior: CountdownEndBehavior;
  warnings: string[];
  /** App signature an embedded config named ("vairo"), if any. */
  appSignature: string;
}

/** The clone's default evergreen fallback: 2 hours. */
export const COUNTDOWN_FALLBACK_SECONDS = 7200;

/** Recover the end behavior for a matched countdown container.
 *  `containerHtml` is the matched container's own markup (data-*
 *  step + script binding); `html` is the whole page (embedded
 *  configs + scripts); `units` are the extracted static digits
 *  (fallback seed); `now` is the analysis instant (stale guard). */
export function recoverCountdownEndBehavior(
  html: string,
  containerHtml: string,
  units: CountdownUnit[],
  now: Date = new Date(),
): CountdownEndRecovery {
  const warnings: string[] = [];
  let eb: CountdownEndBehavior | null = null;
  let appSignature = "";

  // Step 1a — data-* / <time datetime> on the container itself.
  eb = endFromDataAttrs(containerHtml);
  // Step 1b — embedded JSON / inline config objects.
  if (!eb) {
    const mined = mineCountdownEmbeddedConfig(html);
    appSignature = mined.appSignature;
    eb = mined.endBehavior;
  }
  // Step 2 — inline scripts bound to the container.
  if (!eb) eb = endFromBoundScripts(html, containerHtml);
  // Step 3 — honest fallbacks, low confidence, never silent.
  if (!eb) {
    const seeded = countdownUnitsToSeconds(units);
    eb = seeded > 0
      ? {
          mode: "evergreen_duration",
          evergreen_seconds: seeded,
          expiry_action: "restart",
          source: "static_digits_inferred",
          confidence: "low",
        }
      : {
          mode: "evergreen_duration",
          evergreen_seconds: COUNTDOWN_FALLBACK_SECONDS,
          expiry_action: "restart",
          source: "fallback_default",
          confidence: "low",
        };
  }

  // Stale guard: a recovered fixed date already past at analysis
  // time is kept (it is the source's truth) but warned + flagged
  // — never shipped as a silently dead timer.
  if (
    eb.mode === "fixed_datetime" &&
    eb.fixed_end_iso &&
    new Date(eb.fixed_end_iso).getTime() <= now.getTime()
  ) {
    warnings.push("fixed_date_expired");
  }
  return { endBehavior: eb, warnings, appSignature };
}

// ---------------------------------------------------------------------
// Style tokens
//
// Resolution order (LOCKED): the countdown container's own inline
// styles / the page's inline <style> rules for countdown
// selectors (inline_css) > provided stylesheet texts
// (stylesheet_css) > the Add-to-Cart button's colour
// (atc_button_fallback) > the neutral defaults (neutral). Both
// fallbacks are uncertain by definition and flag the gate.
// NEVER hardcode a brand colour.

export interface CountdownStylesheetInput {
  url?: string;
  css: string;
}

interface PartialTokens {
  container_bg?: string;
  box_bg?: string;
  digit_color?: string;
  label_color?: string;
  heading_color?: string;
  border_color?: string;
  border_radius?: number;
}

function tokensFromCssText(css: string): PartialTokens {
  const out: PartialTokens = {};
  // Rules whose selector names the countdown / its digit boxes.
  const ruleRe = /([^{}]*countdown[^{}]*)\{([^}]*)\}/gi;
  let m: RegExpExecArray | null;
  while ((m = ruleRe.exec(css)) !== null) {
    const selector = m[1] ?? "";
    const body = m[2] ?? "";
    const bg = /background(?:-color)?\s*:\s*([^;]+)/i.exec(body)?.[1];
    const color = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(body)?.[1];
    const border = /border(?:-color)?\s*:\s*([^;]+)/i.exec(body)?.[1];
    const radius = /border-radius\s*:\s*([\d.]+)\s*(rem|em|px)/i.exec(body);
    if (/digit|box|slot|number|unit/i.test(selector)) {
      if (bg && !out.box_bg) out.box_bg = countdownCssColorToHex(bg);
      if (color && !out.digit_color) out.digit_color = countdownCssColorToHex(color);
      if (border && !out.border_color) {
        out.border_color = countdownCssColorToHex(border);
      }
      if (radius && out.border_radius === undefined) {
        const n = Number.parseFloat(radius[1] ?? "");
        if (Number.isFinite(n)) {
          out.border_radius = Math.round(radius[2] === "px" ? n : n * 10);
        }
      }
    } else {
      if (bg && !out.container_bg) out.container_bg = countdownCssColorToHex(bg);
      if (color && !out.heading_color) out.heading_color = countdownCssColorToHex(color);
    }
  }
  // Theme variables a countdown may bind to, in priority order
  // (the same accent-1 family the bundle module reads).
  for (const varName of [
    "--color-base-accent-1",
    "--color-accent-1",
    "--gradient-base-accent-1",
    "--accent-color",
    "--accent",
  ]) {
    const vm = new RegExp(`${varName.replace(/-/g, "\\-")}\\s*:\\s*([^;]+);`).exec(css);
    if (vm?.[1]) {
      const hex = countdownCssColorToHex(vm[1]);
      if (hex && !out.box_bg) out.box_bg = hex;
      if (hex) break;
    }
  }
  return out;
}

/** Inline styles on countdown-ish elements in the raw markup
 *  (a digit box carrying style="background:…;color:…"). */
function tokensFromInlineStyles(html: string): PartialTokens {
  const out: PartialTokens = {};
  // Countdown containers name themselves countdown/timer; their
  // digit boxes use shorter hooks (cd-box, digit, slot, num…) —
  // both are token sources when they carry an inline style.
  const elRe = /<[a-zA-Z][^>]*\b(?:class|id)="[^"]*(?:countdown|timer|cd-|digit|slot)[^"]*"[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = elRe.exec(html)) !== null) {
    const style = attrOf(m[0], "style");
    if (!style) continue;
    const bg = /background(?:-color)?\s*:\s*([^;]+)/i.exec(style)?.[1];
    const color = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style)?.[1];
    const radius = /border-radius\s*:\s*([\d.]+)\s*(rem|em|px)/i.exec(style);
    // The first styled countdown element with a background is a
    // digit box in boxed layouts; a container rarely inlines one.
    if (bg && !out.box_bg) out.box_bg = countdownCssColorToHex(bg);
    if (color && !out.digit_color) out.digit_color = countdownCssColorToHex(color);
    if (radius && out.border_radius === undefined) {
      const n = Number.parseFloat(radius[1] ?? "");
      if (Number.isFinite(n)) {
        out.border_radius = Math.round(radius[2] === "px" ? n : n * 10);
      }
    }
  }
  return out;
}

function mergeTokens(
  base: CountdownTokens,
  found: PartialTokens,
  source: CountdownTokens["token_source"],
): CountdownTokens {
  const pick = (v: string | undefined, fallback: string) =>
    v && v !== "" ? v : fallback;
  return {
    container_bg: pick(found.container_bg, base.container_bg),
    box_bg: pick(found.box_bg, base.box_bg),
    digit_color: pick(found.digit_color, base.digit_color),
    label_color: pick(found.label_color, base.label_color),
    heading_color: pick(found.heading_color, base.heading_color),
    border_color: pick(
      found.border_color,
      found.box_bg ? found.box_bg : base.border_color,
    ),
    border_radius: found.border_radius ?? base.border_radius,
    token_source: source,
  };
}

/** Resolve the countdown's design tokens with the LOCKED fallback
 *  chain. `stylesheets` are stylesheet texts the caller already
 *  fetched under the shared caps (max 3 files / 2500 ms per file /
 *  5000 ms total / 512 KB per file — enforced by the caller's
 *  fetch layer, as in the bundle pipeline). */
export function extractCountdownTokens(
  html: string,
  stylesheets: (string | CountdownStylesheetInput)[] = [],
): CountdownTokens {
  const inlineCss = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((x) => x[1] ?? "")
    .join("\n");
  const fromStyles = tokensFromCssText(inlineCss);
  const fromAttrs = tokensFromInlineStyles(html);
  const inline: PartialTokens = { ...fromStyles, ...fromAttrs };
  if (inline.box_bg || inline.container_bg) {
    return mergeTokens({ ...DEFAULT_COUNTDOWN_TOKENS }, inline, "inline_css");
  }
  for (const sheet of stylesheets.slice(0, 3)) {
    const css = typeof sheet === "string" ? sheet : sheet.css;
    if (css.length > 512 * 1024) continue;
    const found = tokensFromCssText(css);
    if (found.box_bg || found.container_bg) {
      return mergeTokens(
        { ...DEFAULT_COUNTDOWN_TOKENS },
        found,
        "stylesheet_css",
      );
    }
  }
  // Add-to-Cart button fallback: an inline style or a CSS rule for
  // the ATC selectors. Uncertain by definition.
  const atcRule =
    /(?:add-to-cart|product-form__submit|btn--add)[^{]*\{[^}]*?background(?:-color)?\s*:\s*([^;}]+)/i
      .exec(inlineCss);
  const atcInline =
    /<button\b[^>]*(?:name="add"|id="add-to-cart")[^>]*style="[^"]*background(?:-color)?\s*:\s*([^;"]+)/i
      .exec(html);
  const atcHex = countdownCssColorToHex(atcRule?.[1] ?? atcInline?.[1] ?? "");
  if (atcHex) {
    return mergeTokens(
      { ...DEFAULT_COUNTDOWN_TOKENS },
      { box_bg: atcHex, border_color: atcHex, heading_color: atcHex },
      "atc_button_fallback",
    );
  }
  return { ...DEFAULT_COUNTDOWN_TOKENS };
}
