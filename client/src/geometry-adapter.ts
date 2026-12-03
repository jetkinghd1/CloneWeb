// geometry-adapter.ts — Build 43 amendment (Q3, Carbon
// ruling): comparability with reports 120–136 is preserved by
// running the EXISTING probe-contract algorithms —
// paritySemanticScan (parity-probes.ts) and measureRoleBoxes
// (rolebox.ts) — UNCHANGED, over a thin DOM adapter built
// from the Frozen Companion 2.0 raw geometry map. No second
// implementation of the metrics exists anymore: the adapter
// only supplies the DOM surface the algorithms read
// (children / parentElement / tagName / className /
// getAttribute / textContent / getBoundingClientRect /
// querySelector(All) / contains / defaultView
// .getComputedStyle). Rects are document coordinates — every
// comparison the algorithms make is relative, so the pairing
// holds; the Stage-3 harness measures the clone in an iframe
// at the SAME viewport the capture recorded.

import {
  paritySemanticScan,
  type GeometryEntry,
  type SemanticScan,
  type TickDelta,
} from "./parity-probes";
import { measureRoleBoxes, type RoleBoxSection } from "./rolebox";

interface AdapterEl {
  tagName: string;
  className: string;
  children: AdapterEl[];
  parentElement: AdapterEl | null;
  textContent: string;
  currentSrc?: string;
  __entry: GeometryEntry | null;
  getBoundingClientRect: () => {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
    x: number;
    y: number;
  };
  getAttribute: (name: string) => string;
  querySelectorAll: (sel: string) => AdapterEl[];
  querySelector: (sel: string) => AdapterEl | null;
  contains: (other: AdapterEl | null) => boolean;
}

/** Split a selector list on top-level commas (bracket-aware). */
function splitSelectors(sel: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of sel) {
    if (ch === "[") depth++;
    if (ch === "]") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Match one compound simple selector: optional tag + any
 *  number of [attr], [attr="v"], [attr*="v"], [attr*="v" i]
 *  and .class parts. That is the full selector vocabulary
 *  paritySemanticScan + measureRoleBoxes use. */
function matchesSimple(el: AdapterEl, part: string): boolean {
  let rest = part.trim();
  const tagMatch = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(rest);
  if (tagMatch) {
    if (el.tagName !== tagMatch[0].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  while (rest.length > 0) {
    if (rest.startsWith(".")) {
      const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
      if (!m) return false;
      const classes = (el.className || "").split(/\s+/);
      if (!classes.includes(m[1]!)) return false;
      rest = rest.slice(m[0].length);
      continue;
    }
    const m =
      /^\[\s*([a-zA-Z-]+)\s*(?:(\*?=)\s*(?:"([^"]*)"|'([^']*)')\s*(i)?)?\]/.exec(
        rest,
      );
    if (!m) return false;
    const actual = el.getAttribute(m[1]!);
    if (!m[2]) {
      // Presence selector: the attribute must be non-empty.
      if (actual === "") return false;
    } else {
      const want = m[3] ?? m[4] ?? "";
      const hay = m[5] ? actual.toLowerCase() : actual;
      const needle = m[5] ? want.toLowerCase() : want;
      if (m[2] === "*=") {
        if (!hay.includes(needle)) return false;
      } else if (hay !== needle) return false;
    }
    rest = rest.slice(m[0].length);
  }
  return true;
}

function queryAllFrom(root: AdapterEl, sel: string): AdapterEl[] {
  const parts = splitSelectors(sel);
  const out: AdapterEl[] = [];
  const walk = (node: AdapterEl) => {
    for (const kid of node.children) {
      if (parts.some((p) => matchesSimple(kid, p))) out.push(kid);
      walk(kid);
    }
  };
  walk(root);
  return out;
}

export interface GeometryAdapter {
  doc: unknown;
  win: unknown;
  body: AdapterEl;
}

export function buildGeometryAdapter(
  map: GeometryEntry[],
  viewport?: { innerWidth: number; innerHeight: number },
): GeometryAdapter {
  const els = new Map<number, AdapterEl>();
  const makeEl = (entry: GeometryEntry | null): AdapterEl => {
    const el: AdapterEl = {
      tagName: entry ? entry.tag : "BODY",
      className: entry?.cls ?? "",
      children: [],
      parentElement: null,
      textContent: entry?.text ?? "",
      currentSrc: entry && entry.tag === "VIDEO" ? (entry.src ?? "") : undefined,
      __entry: entry,
      getBoundingClientRect: () => {
        const r = entry?.rect ?? [0, 0, 0, 0];
        return {
          left: r[0],
          top: r[1],
          right: r[0] + r[2],
          bottom: r[1] + r[3],
          width: r[2],
          height: r[3],
          x: r[0],
          y: r[1],
        };
      },
      getAttribute: (name: string) => {
        if (!entry) return "";
        if (name === "class") return entry.cls ?? "";
        if (name === "id")
          return entry.secSelf ? `shopify-section-${entry.sec ?? ""}` : "";
        if (name === "src") return entry.src ?? "";
        if (name === "action") return entry.act ?? "";
        if (name === "data-csp-module")
          return entry.secSelf ? (entry.sec ?? "") : "";
        return "";
      },
      querySelectorAll: (sel: string) => queryAllFrom(el, sel),
      querySelector: (sel: string) => queryAllFrom(el, sel)[0] ?? null,
      contains: (other: AdapterEl | null) => {
        let n = other;
        while (n) {
          if (n === el) return true;
          n = n.parentElement;
        }
        return false;
      },
    };
    return el;
  };
  for (const e of map) els.set(e.nid, makeEl(e));
  const body = makeEl(null);
  for (const e of map) {
    const el = els.get(e.nid)!;
    const parent =
      e.parentNid && els.has(e.parentNid) ? els.get(e.parentNid)! : body;
    el.parentElement = parent;
    parent.children.push(el);
  }
  const win = {
    innerWidth: viewport?.innerWidth ?? 1440,
    innerHeight: viewport?.innerHeight ?? 900,
    getComputedStyle: (el: AdapterEl) => {
      const s = el.__entry?.styles ?? {};
      return {
        display: s.display ?? "block",
        visibility: s.visibility ?? "visible",
        position: s.position ?? "static",
        flexDirection: s.flexDirection ?? "row",
        gridTemplateColumns: s.gridCols ?? "none",
        objectFit: s.objectFit ?? "fill",
        backgroundColor: s.backgroundColor ?? "rgba(0, 0, 0, 0)",
        borderTopWidth: s.borderTopWidth ?? "0px",
        borderLeftWidth: s.borderLeftWidth ?? "0px",
        overflow: s.overflow ?? "visible",
        overflowX: s.overflowX ?? "visible",
      };
    },
    atob: (globalThis as { atob?: unknown }).atob,
  };
  const doc = {
    defaultView: win,
    body,
    querySelectorAll: (sel: string) => queryAllFrom(body, sel),
    querySelector: (sel: string) => queryAllFrom(body, sel)[0] ?? null,
  };
  return { doc, win, body };
}

/** SemanticScan from the raw geometry map — produced by the
 *  ORIGINAL paritySemanticScan over the adapter, so region
 *  identity, media stems, card grouping and text fingerprints
 *  are the contract's own numbers. */
export function deriveSemanticScanFromGeometry(
  map: GeometryEntry[],
): SemanticScan {
  const { body, win } = buildGeometryAdapter(map);
  return paritySemanticScan(body, win, "source");
}

/** Role boxes from the raw geometry map — produced by the
 *  ORIGINAL measureRoleBoxes over the adapter (section roots
 *  present as [data-csp-module] elements carrying their
 *  section key). */
export function deriveRoleBoxesFromGeometry(
  map: GeometryEntry[],
  viewportWidth: number,
): RoleBoxSection[] {
  const { doc } = buildGeometryAdapter(map, {
    innerWidth: viewportWidth,
    innerHeight: 900,
  });
  return measureRoleBoxes(doc);
}

/** Countdown reading from raw tick deltas: a text node whose
 *  value is a timer pattern at t0 AND t1, decreasing — the
 *  same proof the 1.x text-cluster capture recorded, derived
 *  here from the sensor's generic deltas. (No DOM algorithm
 *  exists for this one; the deltas ARE the sensor's contract.) */
export function deriveCountdownFromTickDeltas(deltas: TickDelta[]): {
  present: boolean;
  textAt0: string | null;
  textAt1200: string | null;
  format: string | null;
  via: string | null;
  observedTick: boolean;
} {
  const TIMER = /(\d{1,2}):(\d{2})(?::(\d{2}))?/;
  const seconds = (t: string): number | null => {
    const m = TIMER.exec(t);
    if (!m) return null;
    const a = parseInt(m[1]!, 10);
    const b = parseInt(m[2]!, 10);
    const c = m[3] !== undefined ? parseInt(m[3], 10) : null;
    return c === null ? a * 60 + b : a * 3600 + b * 60 + c;
  };
  for (const d of deltas) {
    const s0 = seconds(d.t0);
    const s1 = seconds(d.t1);
    if (s0 === null || s1 === null) continue;
    const m = TIMER.exec(d.t0)!;
    return {
      present: true,
      textAt0: d.t0,
      textAt1200: d.t1,
      format: m[3] !== undefined ? "HH:MM:SS" : "MM:SS",
      via: "text-cluster",
      observedTick: s1 < s0,
    };
  }
  return {
    present: false,
    textAt0: null,
    textAt1200: null,
    format: null,
    via: null,
    observedTick: false,
  };
}
