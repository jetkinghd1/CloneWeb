// Universal Countdown Cloning — detection pipeline (spec:
// countdown-cloning spec, "Detection").
//
// The analyzer works ONLY from server-fetched HTML/CSS: no page-JS
// execution, no hydration wait. The pipeline runs in a locked
// order:
//
//   0. Fetch state FIRST — a blocked fetch is NEVER "no
//      countdown": it yields a Tier 3 model with gate_status
//      flag_requires_review and no scoring at all.
//   A. Pass A — class-name-independent scoring over candidate
//      containers (total text <= 220 chars): +35 unit-slot
//      cluster, +25 urgency/deadline copy, +20 semantic hints,
//      +15 inline-script binding; −70 per disqualifier.
//      Thresholds LOCKED: accept >= 70, ambiguous 45–69,
//      reject < 45.
//   B. Pass B — embedded JSON / inline config mining (the Vairo
//      `countdonwTimerProduct = {...}` route): a config that
//      yields an end behavior restores a Tier 1 model.
//   C. Footprint — an empty app mount (<countdown-timer>, an
//      empty shopify-app-block, an empty vairo-countdown-timer-bar)
//      or a known app's loader script (essential-countdown,
//      hextom, hurry-timer, avada, hulk, countdown321, vairo) is a
//      JS-only countdown (Tier 3), NOT a no-countdown page.
//      `null` is returned ONLY when the fetch was ok AND the
//      footprint is zero AND no candidate scored >= 45.
//
// Pure string functions only (imported by the server bundle too).

import {
  defaultCountdownUnits,
  emptyCountdownModel,
  type CountdownDetectionSource,
  type CountdownGateStatus,
  type CountdownLayout,
  type CountdownModel,
  type CountdownPlacement,
  type CountdownUnit,
  type CountdownUnitKind,
} from "./schema";
import {
  countdownTextOf,
  endBehaviorFromDataAttrs,
  extractCountdownTokens,
  inlineScriptBodies,
  mineCountdownEmbeddedConfig,
  recoverCountdownEndBehavior,
  type CountdownStylesheetInput,
} from "./scraper";

// ---------------------------------------------------------------------
// Shared patterns

const UNIT_ORDER: Record<CountdownUnitKind, number> = {
  days: 0,
  hours: 1,
  minutes: 2,
  seconds: 3,
};

const UNIT_LABEL_RE =
  /\b(days?|hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/i;

// The trailing boundary is (?![a-z]) rather than \b: the
// "Ends:" alternative ends on a colon (a non-word char), where
// \b can never match before a following space.
const URGENCY_RE =
  /\b(?:ends?\s+in|ends?\s*:|sale\s+ends|offer\s+ends|expires?|expiring|limited\s+time|flash\s+sale|hurry|order\s+within|exclusive\s+sale|deal\s+ends|ending\s+soon|last\s+chance|today\s+only|countdown)(?![a-z])/i;

const KNOWN_COUNTDOWN_APPS: [RegExp, string][] = [
  [/essential-countdown/i, "essential-countdown"],
  [/hextom/i, "hextom"],
  [/hurry-timer/i, "hurry-timer"],
  [/avada/i, "avada"],
  [/hulk/i, "hulk"],
  [/countdown321/i, "countdown321"],
  [/vairo/i, "vairo"],
];

export function detectCountdownAppSignature(html: string): string {
  for (const [re, name] of KNOWN_COUNTDOWN_APPS) {
    if (re.test(html)) return name;
  }
  return "";
}

// ---------------------------------------------------------------------
// Candidate extraction (Pass A)
//
// Two cluster shapes are recognised, class-name independent:
//   1. a colon-separated digit sequence ("04 : 18 : 52") in the
//      visible text — positions imply H/M/S (or D/H/M/S);
//   2. sibling slots: a short numeric token paired with a time-unit
//      label, repeated 2–4 times in strictly descending unit
//      order (the boxed-digits shape).

export interface CountdownCandidate {
  /** Raw HTML window the candidate was read from. */
  fragment: string;
  /** Index of the fragment's start in the source HTML. */
  index: number;
  units: CountdownUnit[];
  /** True when the digits were colon-separated in the source. */
  colonSeparated: boolean;
  /** The candidate container's visible text (<= 220 chars for a
   *  scorable container, per the spec). */
  text: string;
}

/** Spans that are not rendered page content: <head> (metadata
 *  URLs carry colon-separated ids that look like digit slots),
 *  <script>/<style> bodies (a JS template string that BUILDS a
 *  timer — e.g. an upsell app's `timer-box` template on
 *  FeetyFirst — is not a rendered countdown), and <template>. */
function nonRenderedSpans(html: string): [number, number][] {
  const spans: [number, number][] = [];
  const re =
    /<(?:script|style|template)\b[^>]*>[\s\S]*?<\/(?:script|style|template)>|<head\b[^>]*>[\s\S]*?<\/head>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    spans.push([m.index, m.index + m[0].length]);
  }
  return spans;
}

function inSpans(spans: [number, number][], index: number): boolean {
  return spans.some(([a, b]) => index >= a && index < b);
}

function unitKindOf(label: string): CountdownUnitKind | null {
  const l = label.toLowerCase();
  if (/^d/.test(l)) return "days";
  if (/^h/.test(l)) return "hours";
  if (/^m/.test(l)) return "minutes";
  if (/^s/.test(l)) return "seconds";
  return null;
}

function isDescending(units: CountdownUnit[]): boolean {
  for (let i = 1; i < units.length; i++) {
    const prev = units[i - 1];
    const cur = units[i];
    if (!prev || !cur) return false;
    if (UNIT_ORDER[cur.unit] <= UNIT_ORDER[prev.unit]) return false;
  }
  return units.length >= 2;
}

/** Labels that follow a colon sequence in the source text, in
 *  order ("… 05 : 12 : 30 Hours Minutes Seconds"). */
function labelsAfter(html: string, from: number): string[] {
  const windowText = countdownTextOf(html.slice(from, from + 400));
  const labels: string[] = [];
  const re = /\b(days?|hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(windowText)) !== null && labels.length < 4) {
    labels.push(m[1] ?? "");
  }
  return labels;
}

function findColonCandidate(html: string): CountdownCandidate | null {
  // Search the raw HTML for digit runs separated by colons, with
  // only tags / whitespace between the digits and the colons.
  const re =
    /(\d{1,2})(?:\s|<\/?[a-zA-Z][^>]*>)*:(?:\s|<\/?[a-zA-Z][^>]*>)*(\d{1,2})(?:(?:\s|<\/?[a-zA-Z][^>]*>)*:(?:\s|<\/?[a-zA-Z][^>]*>)*(\d{1,2}))?(?:(?:\s|<\/?[a-zA-Z][^>]*>)*:(?:\s|<\/?[a-zA-Z][^>]*>)*(\d{1,2}))?/g;
  const spans = nonRenderedSpans(html);
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const values = [m[1], m[2], m[3], m[4]].filter(
      (v): v is string => typeof v === "string" && v !== "",
    );
    if (values.length < 2 || values.length > 4) continue;
    // A time-of-day / ratio look-alike inside a script or a style
    // is not a rendered slot cluster.
    if (inSpans(spans, m.index)) continue;
    const kinds: CountdownUnitKind[] =
      values.length === 4
        ? ["days", "hours", "minutes", "seconds"]
        : values.length === 3
          ? ["hours", "minutes", "seconds"]
          : ["minutes", "seconds"];
    const labels = labelsAfter(html, m.index + m[0].length);
    const defaultLabels: Record<CountdownUnitKind, string> = {
      days: "Days",
      hours: "Hours",
      minutes: "Minutes",
      seconds: "Seconds",
    };
    const units: CountdownUnit[] = values.map((v, i) => {
      const kind = kinds[i] ?? "seconds";
      const label = labels[i] ?? defaultLabels[kind];
      // Keep only labels whose kind matches the positional kind;
      // a mismatched label means the words were prose, not labels.
      return {
        unit: kind,
        label: unitKindOf(label) === kind ? label : defaultLabels[kind],
        initial_static_value: v.padStart(2, "0"),
      };
    });
    const start = Math.max(0, m.index - 2500);
    const fragment = html.slice(start, m.index + m[0].length + 2500);
    return {
      fragment,
      index: m.index,
      units,
      colonSeparated: true,
      text: countdownTextOf(fragment),
    };
  }
  return null;
}

function findSiblingCandidate(html: string): CountdownCandidate | null {
  // A slot = a short numeric token rendered as a TEXT NODE (the
  // digit sits between ">" and "<"), then (within a small markup
  // gap) a unit label. Anchoring the digit to a text node is
  // load-bearing: digits inside attribute values (a hex colour
  // like #FF5B00 in a style attribute, a width, a data-id) are
  // not slots, and an unanchored scan lets them swallow the real
  // slot's label before the real digit is ever reached.
  const slotRe =
    />(\d{1,2}|--)\s*<[\s\S]{0,140}?\b(days?|hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/gi;
  interface SlotHit {
    index: number;
    end: number;
    value: string;
    label: string;
    kind: CountdownUnitKind;
  }
  const hits: SlotHit[] = [];
  const spans = nonRenderedSpans(html);
  let m: RegExpExecArray | null;
  while ((m = slotRe.exec(html)) !== null) {
    if (inSpans(spans, m.index)) continue;
    const kind = unitKindOf(m[2] ?? "");
    if (!kind) continue;
    // The gap between digit and label must be markup / whitespace
    // only — prose between them means this is a sentence, not a
    // slot ("Ships in 24 Hours" never pairs a digit this way
    // because its digit follows the label, and a price's digits
    // are followed by decimals / currency, not unit words).
    const gap = m[0].slice(
      1 + (m[1] ?? "").length,
      m[0].length - (m[2] ?? "").length,
    );
    if (!/^(?:\s|<[^>]*>)*$/.test(gap)) continue;
    hits.push({
      index: m.index,
      end: m.index + m[0].length,
      value: m[1] ?? "",
      label: m[2] ?? "",
      kind,
    });
  }
  // Group hits into descending runs of 2–4 within one container
  // window (slots of one timer sit close together).
  for (let i = 0; i < hits.length; i++) {
    const run: SlotHit[] = [hits[i] as SlotHit];
    for (let j = i + 1; j < hits.length && run.length < 4; j++) {
      const next = hits[j] as SlotHit;
      const prev = run[run.length - 1] as SlotHit;
      if (next.index - prev.end > 1200) break;
      if (UNIT_ORDER[next.kind] <= UNIT_ORDER[prev.kind]) continue;
      run.push(next);
    }
    if (run.length < 2) continue;
    const first = run[0] as SlotHit;
    const last = run[run.length - 1] as SlotHit;
    const units: CountdownUnit[] = run.map((h) => ({
      unit: h.kind,
      label: h.label,
      initial_static_value: h.value === "--" ? "--" : h.value.padStart(2, "0"),
    }));
    if (!isDescending(units)) continue;
    const start = Math.max(0, first.index - 2500);
    const fragment = html.slice(start, last.end + 2500);
    return {
      fragment,
      index: first.index,
      units,
      colonSeparated: false,
      text: countdownTextOf(fragment),
    };
  }
  return null;
}

export function findCountdownCandidate(html: string): CountdownCandidate | null {
  return findSiblingCandidate(html) ?? findColonCandidate(html);
}

// ---------------------------------------------------------------------
// Pass A scoring

export interface CountdownScore {
  score: number;
  cluster: boolean;
  urgency: boolean;
  semantic: boolean;
  scriptBinding: boolean;
  disqualifiers: string[];
}

export function scoreCountdownCandidate(
  html: string,
  cand: CountdownCandidate,
): CountdownScore {
  const disqualifiers: string[] = [];
  const text = cand.text;
  const frag = cand.fragment;

  const cluster = cand.units.length >= 2 && isDescending(cand.units);
  // Urgency copy = the container's visible text PLUS its
  // accessible names: a hand-coded timer bar routinely carries
  // its deadline copy in the timer element's aria-label
  // ("Sale ends in" on the Stepprs SBF bar) — that IS the copy a
  // screen-reader user hears, so it scores like visible text.
  const ariaCopy = [...frag.matchAll(/\baria-label\s*=\s*"([^"]{1,80})"/gi)]
    .map((m) => m[1] ?? "")
    .join(" ");
  const urgency = URGENCY_RE.test(`${text} ${ariaCopy}`);
  const semantic =
    /<time\b[^>]*\bdatetime\s*=/i.test(frag) ||
    /role\s*=\s*"timer"/i.test(frag) ||
    /aria-live/i.test(frag) ||
    /\bdata-[a-z-]*(?:end|countdown|timer|expire|deadline|duration|cutoff)/i.test(frag) ||
    /\b(?:id|class)\s*=\s*"[^"]*(?:countdown|countdonw)/i.test(frag);
  const scriptBinding = inlineScriptBodies(html).some(
    (body) =>
      /countdow?n|countdown|timer/i.test(body) &&
      /(?:setInterval|Date\.now|getTime|86400|3600|localStorage)/.test(body),
  );

  // Disqualifiers (−70 each).
  // Currency inside the numeric slots: a money amount sitting in
  // the candidate's own digit region.
  if (/[$€£¥₫]\s*\d{1,2}\s*(?::|\b(?:hours?|hrs?|minutes?|mins?|seconds?|secs?)\b)/i.test(text)) {
    disqualifiers.push("currency_in_slots");
  }
  // Stat / social-proof counters: % / + / K / stars / sold /
  // reviews language dominating the candidate text, with no
  // urgency copy to explain a timer. EXEMPTION (G5a, 2026-12-01
  // — CloudSole): a candidate that identifies ITSELF as a
  // countdown construct (descending labelled cluster + a
  // semantic countdown marker in its own markup) is a timer
  // even when its bar also carries promo copy ("Up to 60%
  // OFF" beside "Cyber Monday Ends:") — the disqualifier
  // exists for stat counters MASQUERADING as timers, and a
  // self-labelled timer is not masquerading.
  if (
    /(?:\d\s*%|\d\+|\d\s*K\b|★|reviews?|sold|in\s+stock|happy\s+customers)/i.test(text) &&
    !urgency &&
    !(cluster && semantic)
  ) {
    disqualifiers.push("stat_counter");
  }
  // Plain dates / timestamps with no descending unit labels of
  // their own (a bare colon clock read inside a date string).
  if (
    /\b\d{4}-\d{2}-\d{2}\b/.test(text) &&
    !UNIT_LABEL_RE.test(text) &&
    !semantic
  ) {
    disqualifiers.push("plain_date");
  }
  // Single static time mentions ("Ships in 24 Hours", "30-Day
  // Guarantee"): one unit word, no cluster of descending slots.
  if (!cluster && /\b(?:ships?\s+in|guarantee|delivery)\b/i.test(text)) {
    disqualifiers.push("static_time_mention");
  }

  let score = 0;
  if (cluster) score += 35;
  if (urgency) score += 25;
  if (semantic) score += 20;
  if (scriptBinding) score += 15;
  score -= 70 * disqualifiers.length;
  score = Math.max(0, Math.min(100, score));
  return { score, cluster, urgency, semantic, scriptBinding, disqualifiers };
}

// ---------------------------------------------------------------------
// Placement / layout / heading

function placementOf(html: string, index: number): CountdownPlacement {
  const before = html.slice(Math.max(0, index - 6000), index);
  // The candidate's OWN section wrapper is the most local
  // signal and wins over anything farther up the page: a
  // section in the theme's header group is the announcement
  // bar (G5a, 2026-12-01 — CloudSole's header-group countdown
  // was misread as cart_drawer because drawer markup sits
  // earlier in the header's DOM).
  if (/shopify-section-group-header-group/i.test(before.slice(-3000))) {
    return "announcement_bar";
  }
  if (/cart-drawer|drawer__inner|cart\s+drawer/i.test(before.slice(-2000))) {
    return "cart_drawer";
  }
  if (/<header\b/i.test(before) && !/<\/header>/i.test(before)) {
    return "announcement_bar";
  }
  if (/announcement/i.test(before.slice(-2000))) return "announcement_bar";
  // Inside the product form's region = the buy box. The form
  // test scans the FULL prefix, not just the local window: app
  // widgets inject megabytes of markup inside the buy box, so
  // the <form> opening can sit far above the widget while the
  // widget is still inside it (forms never nest — an unclosed
  // /cart/add form at the widget's position settles it).
  const fullBefore = html.slice(0, index);
  const formOpen = fullBefore.lastIndexOf("<form");
  if (formOpen >= 0) {
    const formTag = fullBefore.slice(formOpen, formOpen + 400);
    const formClosed = /<\/form>/i.test(fullBefore.slice(formOpen));
    if (/\/cart\/add/.test(formTag) && !formClosed) return "buy_box";
  }
  if (/product-form|buy-buttons|product__info/i.test(before.slice(-6000))) {
    return "buy_box";
  }
  return "section_banner";
}

function layoutOf(cand: CountdownCandidate): CountdownLayout {
  if (/pill/i.test(cand.fragment)) return "minimal_pill";
  if (cand.colonSeparated) return "inline_colon";
  return "boxed_digits";
}

/** The heading: the urgency-flavoured heading / strong text
 *  closest before the slots inside the candidate fragment. */
function headingOf(cand: CountdownCandidate): string | undefined {
  const re =
    /<(?:h[1-6]|strong|b)\b[^>]*>([\s\S]*?)<\/(?:h[1-6]|strong|b)>/gi;
  let m: RegExpExecArray | null;
  let best: string | undefined;
  while ((m = re.exec(cand.fragment)) !== null) {
    const t = countdownTextOf(m[1] ?? "");
    if (t && t.length <= 80 && URGENCY_RE.test(t)) best = t;
  }
  if (best) return best;
  // Fall back to a bare urgency phrase in the fragment's text
  // (a heading rendered as plain styled text, e.g. a <p>).
  const phrase = /\b[A-Z][A-Z\s&'!-]{3,60}\b/.exec(cand.text);
  if (phrase && URGENCY_RE.test(phrase[0])) return phrase[0].trim();
  // Last fallback: the nearest heading-like strong/h* BEFORE the
  // slots. A sale bar's heading need not carry urgency vocabulary
  // ("BLACK FRIDAY SALE" on the Stepprs SBF bar matches no
  // urgency pattern) — but a short, letter-bearing strong sitting
  // immediately before the slot cluster inside the timer's own
  // container is the bar's heading, not page prose. The slot
  // offset inside the ±2500 fragment is min(index, 2500) by the
  // finders' construction.
  const slotOffset = Math.min(cand.index, 2500);
  const re2 =
    /<(?:h[1-6]|strong|b)\b[^>]*>([\s\S]*?)<\/(?:h[1-6]|strong|b)>/gi;
  let nearest: string | undefined;
  while ((m = re2.exec(cand.fragment)) !== null) {
    if (m.index >= slotOffset) break;
    const t = countdownTextOf(m[1] ?? "");
    if (
      t &&
      t.length >= 3 &&
      t.length <= 80 &&
      /[A-Za-z]/.test(t) &&
      !/[$€£¥₫%]/.test(t)
    ) {
      nearest = t;
    }
  }
  return nearest;
}

// ---------------------------------------------------------------------
// Footprint detection

export interface CountdownFootprint {
  source: "app_mount_only" | "script_footprint_only" | "";
  appSignature: string;
  evidence: string[];
}

/** A countdown that exists but renders only via JS: an EMPTY app
 *  mount, or nothing but a known app's loader script. The Vairo
 *  shape (FeetyFirst): a shopify-app-block named
 *  `…__vairo_countdown_timer_product_…` holding an inline
 *  `countdonwTimerProduct = {...}` config, an external
 *  storefront.js, and an empty `<div class="vairo-countdown-timer-bar">`. */
export function detectCountdownFootprint(
  html: string,
): CountdownFootprint {
  const evidence: string[] = [];
  const appSignature = detectCountdownAppSignature(html);
  if (/<countdown-timer\b[^>]*(?:\/>|>\s*<\/countdown-timer>)/i.test(html)) {
    evidence.push("empty <countdown-timer> element");
    return { source: "app_mount_only", appSignature, evidence };
  }
  if (
    /<div\b[^>]*class="[^"]*vairo-countdown-timer-bar[^"]*"[^>]*>\s*<\/div>/i.test(html)
  ) {
    evidence.push("empty .vairo-countdown-timer-bar mount (Vairo)");
    return { source: "app_mount_only", appSignature: appSignature || "vairo", evidence };
  }
  if (
    /<div\b[^>]*id="vairo-countdown-timer"[^>]*>\s*<\/div>/i.test(html) ||
    /<div\b[^>]*class="[^"]*vairo-countdown-timer-content[^"]*"[^>]*>\s*<\/div>/i.test(html)
  ) {
    evidence.push("empty Vairo countdown content mount");
    return { source: "app_mount_only", appSignature: appSignature || "vairo", evidence };
  }
  // Structural, app-agnostic: ANY empty element whose class or id
  // names a countdown/timer is a JS-only mount (2026-11-28 —
  // replaces nothing above; the named-app branches stay as
  // richer evidence, this catches every other app's mount).
  const emptyNamed =
    /<([a-z][\w-]*)\b[^>]*(?:class|id)="[^"]*(?:countdown|timer)[^"]*"[^>]*>\s*<\/\1>/i
      .exec(html);
  if (emptyNamed) {
    evidence.push(
      `empty <${emptyNamed[1]}> mount named for a countdown/timer`,
    );
    return { source: "app_mount_only", appSignature, evidence };
  }
  const emptyAppBlock =
    /<div\b[^>]*class="[^"]*shopify-app-block[^"]*"[^>]*>[\s\S]{0,4000}?<\/div>/gi;
  let m: RegExpExecArray | null;
  while ((m = emptyAppBlock.exec(html)) !== null) {
    const block = m[0];
    if (
      /countdow?n|countdown|timer/i.test(block) &&
      countdownTextOf(block).length === 0
    ) {
      evidence.push("empty shopify-app-block with a countdown signature");
      return { source: "app_mount_only", appSignature, evidence };
    }
  }
  if (
    /<shopify-app-block\b[^>]*>\s*<\/shopify-app-block>/i.test(html) &&
    /countdown|timer/i.test(html)
  ) {
    evidence.push("empty <shopify-app-block> on a countdown-carrying page");
    return { source: "app_mount_only", appSignature, evidence };
  }
  const loader =
    /<script\b[^>]*src="[^"]*(?:essential-countdown|hextom|hurry-timer|avada|hulk|countdown321|vairo)[^"]*"/i
      .test(html) ||
    (/countdonw/i.test(html) &&
      /<script\b[^>]*src="[^"]*storefront\.js[^"]*"/i.test(html));
  if (loader) {
    evidence.push("known countdown app loader script (no rendered slots)");
    return { source: "script_footprint_only", appSignature, evidence };
  }
  return { source: "", appSignature, evidence };
}

// ---------------------------------------------------------------------
// Countdown Sentinel (gate-side, independent, recall-first)
//
// A deliberately simple, independent check over the RAW source
// HTML: any descending 2–4 unit sequence, a <countdown-timer>, a
// known app mount or script. The gate compares it against the
// clone: sentinel positive + clone countdown === null is a
// CRITICAL countdown_missed_silently — detection may miss, the
// sentinel must not.

export interface CountdownSentinelResult {
  positive: boolean;
  evidence: string[];
}

export function countdownSentinel(html: string): CountdownSentinelResult {
  const evidence: string[] = [];
  const footprint = detectCountdownFootprint(html);
  evidence.push(...footprint.evidence);
  if (/<countdown-timer\b/i.test(html)) {
    evidence.push("<countdown-timer> element present");
  }
  if (/countdonw/i.test(html)) {
    evidence.push("inline countdonw* config (Vairo) present");
  }
  if (footprint.appSignature) {
    evidence.push(`known countdown app signature: ${footprint.appSignature}`);
  }
  // Collect BOTH evidence classes: a colon sequence elsewhere on
  // the page must not hide a labelled slot cluster (the Stepprs
  // SBF bar carries Hrs/Min/Sec slots while an unrelated colon
  // sequence elsewhere won the else-branch and the gate sentinel
  // — which discounts bare colon sequences — went blind).
  const colon = findColonCandidate(html);
  if (colon) {
    evidence.push(
      `descending colon sequence: ${colon.units.map((u) => u.initial_static_value).join(" : ")}`,
    );
  }
  const sibling = findSiblingCandidate(html);
  if (sibling) {
    evidence.push(
      `descending unit slots: ${sibling.units.map((u) => `${u.initial_static_value} ${u.label}`).join(", ")}`,
    );
  }
  return { positive: evidence.length > 0, evidence };
}

// ---------------------------------------------------------------------
// Orchestration

export interface DetectCountdownOptions {
  fetchState?: "ok" | "blocked";
  /** Stylesheet texts already fetched under the shared caps. */
  stylesheets?: (string | CountdownStylesheetInput)[];
  /** Analysis instant (stale fixed-date guard); defaults to now. */
  now?: Date;
}

function tier3Model(
  detectionSource: CountdownDetectionSource,
  gateStatus: CountdownGateStatus,
  fetchStatus: "ok" | "blocked",
  warnings: string[],
  appSignature: string,
): CountdownModel {
  const model = emptyCountdownModel();
  model.diagnostics = {
    tier: "tier3_hydration_stub",
    fetch_status: fetchStatus,
    detection_source: detectionSource,
    confidence: 0,
    gate_status: gateStatus,
    warnings: appSignature
      ? [...warnings, `app_signature:${appSignature}`]
      : warnings,
  };
  return model;
}

/** Assemble a Tier 1 (or ambiguous Tier 1) model around a scored
 *  candidate: end behavior recovered in the strict order, tokens
 *  resolved through the fallback chain, gate status derived from
 *  every uncertainty the recovery surfaced. */
function modelFromCandidate(
  html: string,
  cand: CountdownCandidate,
  score: CountdownScore,
  detectionSource: CountdownDetectionSource,
  opts: DetectCountdownOptions,
): CountdownModel {
  const now = opts.now ?? new Date();
  const recovery = recoverCountdownEndBehavior(html, cand.fragment, cand.units, now);
  const tokens = extractCountdownTokens(html, opts.stylesheets ?? []);
  const warnings: string[] = [
    ...score.disqualifiers.map((d) => `disqualifier:${d}`),
    ...recovery.warnings,
  ];
  if (recovery.appSignature) {
    warnings.push(`app_signature:${recovery.appSignature}`);
  }
  const eb = recovery.endBehavior;
  // Uncertainty about WHAT the timer does (an inferred / expired
  // end, fallback tokens) outranks ambiguity about WHETHER it is
  // a timer: flag_uncertain wins over flag_ambiguous.
  let gate: CountdownGateStatus = "pass";
  if (
    eb.confidence === "low" ||
    eb.source === "static_digits_inferred" ||
    eb.source === "fallback_default" ||
    warnings.includes("fixed_date_expired") ||
    tokens.token_source === "atc_button_fallback" ||
    tokens.token_source === "neutral"
  ) {
    gate = "flag_uncertain";
  } else if (score.score >= 45 && score.score < 70) {
    gate = "flag_ambiguous";
  }
  const layout = layoutOf(cand);
  return {
    placement: placementOf(html, cand.index),
    layout,
    heading_text: headingOf(cand),
    units: cand.units,
    separator: cand.colonSeparated ? ":" : layout === "inline_colon" ? ":" : "",
    end_behavior: eb,
    tokens,
    diagnostics: {
      tier: "tier1_preset",
      fetch_status: "ok",
      detection_source: detectionSource,
      confidence: score.score,
      gate_status: gate,
      warnings,
    },
  };
}

/** Run the full countdown detection pipeline over one fetched
 *  page. Returns null ONLY when the fetch was ok, the footprint
 *  is zero, and no candidate scored >= 45 — a true no-countdown
 *  page. */
export function detectCountdown(
  html: string,
  opts: DetectCountdownOptions = {},
): CountdownModel | null {
  const source = html ?? "";
  // Step 0 — fetch state first. Blocked: no scoring, Tier 3,
  // flag_requires_review. A blocked fetch is NEVER "no countdown".
  if (opts.fetchState === "blocked") {
    return tier3Model("none", "flag_requires_review", "blocked", [
      "fetch_blocked",
    ], detectCountdownAppSignature(source));
  }

  // Pass A — structural scoring.
  const cand = findCountdownCandidate(source);
  if (cand) {
    const score = scoreCountdownCandidate(source, cand);
    if (score.score >= 45 && score.disqualifiers.length === 0) {
      return modelFromCandidate(source, cand, score, "dom_scoring", opts);
    }
    if (score.score >= 45) {
      // Scored in the ambiguous band only because a disqualifier
      // dragged it there — not a countdown; fall through so the
      // footprint route can still account for app mounts.
    }
  }

  // Pass B — embedded JSON / inline config mining. A config that
  // yields an end behavior (e.g. a Vairo config carrying a
  // duration) restores a Tier 1 model with default H/M/S slots.
  const mined = mineCountdownEmbeddedConfig(source);
  if (mined.endBehavior) {
    const model = emptyCountdownModel();
    const tokens = extractCountdownTokens(source, opts.stylesheets ?? []);
    const warnings: string[] = [];
    if (mined.appSignature) warnings.push(`app_signature:${mined.appSignature}`);
    if (mined.configName) warnings.push(`config:${mined.configName}`);
    const expired =
      mined.endBehavior.mode === "fixed_datetime" &&
      mined.endBehavior.fixed_end_iso !== undefined &&
      new Date(mined.endBehavior.fixed_end_iso).getTime() <=
        (opts.now ?? new Date()).getTime();
    if (expired) warnings.push("fixed_date_expired");
    model.units = defaultCountdownUnits();
    model.end_behavior = mined.endBehavior;
    model.tokens = tokens;
    // Placement from the mined config's own position, not the
    // first countdown-ish string anywhere on the page.
    const cfgIdx = mined.configName ? source.indexOf(mined.configName) : -1;
    model.placement = placementOf(
      source,
      cfgIdx >= 0 ? cfgIdx : source.search(/countdow?n|countdown/i),
    );
    model.diagnostics = {
      tier: "tier1_preset",
      fetch_status: "ok",
      detection_source: "embedded_json",
      confidence: 75,
      gate_status:
        expired || tokens.token_source === "neutral" ||
        tokens.token_source === "atc_button_fallback"
          ? "flag_uncertain"
          : "pass",
      warnings,
    };
    return model;
  }

  // Pass B2 — widget data-attribute config (2026-11-28). App
  // widgets that render client-side often still inline their
  // timer config as data-* attributes on the mount element
  // (data-mode="fixedDuration" data-duration-minutes="15" …) even
  // though no digit slots exist in the static HTML for Pass A.
  // The scan is structural: a countdown/timer-named element, or
  // any element carrying a mode/duration data-config, whose own
  // attributes yield an end behavior. Heading, subtext and the
  // unit set are harvested from the element's neighbourhood —
  // the section header printed just before it, a title span
  // inside it, and the shape of its placeholder value ("--:--"
  // is MM:SS with no unit labels, exactly as rendered live).
  const widgetModel = modelFromWidgetDataAttrs(source, opts);
  if (widgetModel) return widgetModel;

  // Footprint — a JS-only countdown (app mount / loader script).
  const footprint = detectCountdownFootprint(source);
  if (footprint.source) {
    const model = tier3Model(
      footprint.source,
      footprint.source === "app_mount_only"
        ? "flag_requires_review"
        : "flag_ambiguous",
      "ok",
      [...footprint.evidence.map((e) => `footprint:${e}`)],
      footprint.appSignature || mined.appSignature,
    );
    // Tier 3 diagnostic facts (2026-11-28): the stub used to carry
    // nothing but the mount evidence. Harvest what the page DOES
    // state — where the mount sits, the display format hinted by
    // any placeholder near it, and the inline config's name when
    // Pass B found one — so the editor's diagnostic card shows
    // facts, not just a flag.
    const mountIdx = source.search(
      /(?:class|id)="[^"]*(?:countdown|timer)/i,
    );
    if (mountIdx >= 0) model.placement = placementOf(source, mountIdx);
    const facts: string[] = [];
    if (mountIdx >= 0) facts.push(`fact:placement:${model.placement}`);
    const nearMount = mountIdx >= 0 ? source.slice(mountIdx, mountIdx + 3000) : "";
    if (/--:--/.test(nearMount)) facts.push("fact:format:MM:SS");
    else if (/--:--:--/.test(nearMount)) facts.push("fact:format:HH:MM:SS");
    if (mined.configName) facts.push(`fact:config:${mined.configName}`);
    model.diagnostics.warnings = [
      ...model.diagnostics.warnings,
      ...facts,
    ].slice(0, 12);
    return model;
  }

  return null;
}

/** Pass B2 builder: a real model from a widget element's own
 *  data-* config. Returns null when no element on the page both
 *  looks like a countdown widget AND yields an end behavior from
 *  its attributes. */
function modelFromWidgetDataAttrs(
  source: string,
  opts: DetectCountdownOptions,
): CountdownModel | null {
  const tagRe = /<([a-z][\w-]*)\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(source)) !== null) {
    const attrs = m[2] ?? "";
    const named = /(?:class|id)="[^"]*(?:countdown|timer)/i.test(attrs);
    const configured =
      /\bdata-mode\s*=/i.test(attrs) ||
      /\bdata-duration(?:-minutes|-seconds)?\s*=/i.test(attrs) ||
      /\bdata-countdown[-_\w]*\s*=/i.test(attrs);
    if (!named && !configured) continue;
    if (!named && !/countdown|timer/i.test(attrs)) continue;
    const eb = endBehaviorFromDataAttrs(m[0]);
    if (!eb) continue;
    const idx = m.index;
    const window = source.slice(idx, idx + 3000);
    // Placeholder shape → unit set (labels stay empty when the
    // source prints none).
    const ph = /(\d{2}|--):(\d{2}|--)(?::(\d{2}|--))?/.exec(window);
    const units: CountdownUnit[] = ph
      ? ph[3] !== undefined
        ? [
            { unit: "hours", label: "", initial_static_value: ph[1] ?? "--" },
            { unit: "minutes", label: "", initial_static_value: ph[2] ?? "--" },
            { unit: "seconds", label: "", initial_static_value: ph[3] ?? "--" },
          ]
        : [
            { unit: "minutes", label: "", initial_static_value: ph[1] ?? "--" },
            { unit: "seconds", label: "", initial_static_value: ph[2] ?? "--" },
          ]
      : defaultCountdownUnits();
    // Subtext: a title-ish span inside the widget element.
    const titleM =
      /<[^>]*class="[^"]*title[^"]*"[^>]*>([^<]{2,90})</i.exec(window);
    const subtext = titleM?.[1]?.trim() ?? "";
    // Heading: the nearest header/heading-classed element printed
    // just before the widget (its section header).
    const before = source.slice(Math.max(0, idx - 1500), idx);
    const headRe =
      /<[^>]*class="[^"]*(?:header|heading)[^"]*"[^>]*>([^<]{2,90})</gi;
    let heading = "";
    let hm: RegExpExecArray | null;
    while ((hm = headRe.exec(before)) !== null) {
      const t = (hm[1] ?? "").trim();
      if (t) heading = t;
    }
    const tokens = extractCountdownTokens(source, opts.stylesheets ?? []);
    const warnings: string[] = ["widget_config:data_attrs"];
    const modeAttr = /\bdata-mode\s*=\s*"([^"]+)"/i.exec(attrs)?.[1];
    if (modeAttr) warnings.push(`widget_config:mode=${modeAttr}`);
    const model = emptyCountdownModel();
    model.placement = placementOf(source, idx);
    // App widgets are commonly injected at the end of <body> and
    // relocated into the buy box by their own JS, so static
    // position alone misreads them as section banners. A widget
    // element sitting inside an unclosed bundle/quantity widget
    // container belongs to that widget's home: the buy box.
    if (model.placement === "section_banner") {
      const near = source.slice(Math.max(0, idx - 3000), idx);
      const bundleOpen = near.lastIndexOf("bundle");
      if (
        bundleOpen >= 0 &&
        /class="[^"]*bundle/i.test(near.slice(Math.max(0, bundleOpen - 200)))
      ) {
        model.placement = "buy_box";
      }
    }
    model.layout = "inline_colon";
    model.heading_text = heading || undefined;
    model.subtext = subtext || undefined;
    model.units = units;
    model.separator = ":";
    model.end_behavior = eb;
    model.tokens = tokens;
    model.diagnostics = {
      tier: "tier1_preset",
      fetch_status: "ok",
      detection_source: "embedded_json",
      confidence: 70,
      gate_status:
        tokens.token_source === "neutral" ||
        tokens.token_source === "atc_button_fallback"
          ? "flag_uncertain"
          : "pass",
      warnings,
    };
    return model;
  }
  return null;
}
