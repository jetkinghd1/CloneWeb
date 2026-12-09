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
  /** Build 75 (WS1): rolebox reads the section id from
   *  the element's `id` PROPERTY (as on a real DOM node);
   *  the adapter previously exposed it only through
   *  getAttribute("id"), so every source box fell back to
   *  a heading-hash key and canonical pairing starved. */
  id: string;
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
      get id() {
        return entry?.secSelf ? `shopify-section-${entry.sec ?? ""}` : "";
      },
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
/**
 * Build 48 (B12, Carbon ruling 2026-12-03): the source-side
 * scoped video count for a 2.0 capture, derived from the
 * geometry map with the SAME eligible-set definition the
 * in-page scan applies live (parity-probes videoRegions):
 * videos inside the page's eligible MAIN sections only —
 * header/footer subtrees, app-slot subtrees and loop clones
 * excluded — deduped by normalized video URL, grouped by
 * section key. Whole-page counts (the old 21) are rejected;
 * the set is the source's eligible sections, never "what
 * the clone happened to emit".
 */
export function deriveVideosScopedFromGeometry(
  map: GeometryEntry[],
): { total: number; regions: { region: string; kind: string; count: number }[] } {
  const byNid = new Map<number, GeometryEntry>();
  for (const e of map) byNid.set(e.nid, e);
  const ancestorsOf = (e: GeometryEntry): GeometryEntry[] => {
    const chain: GeometryEntry[] = [];
    let cur: GeometryEntry | undefined = e;
    const guard = new Set<number>();
    while (cur && !guard.has(cur.nid)) {
      guard.add(cur.nid);
      chain.push(cur);
      cur = cur.parentNid ? byNid.get(cur.parentNid) : undefined;
    }
    return chain;
  };
  const mainEntry = map.find((e) => e.main) ?? map.find((e) => e.tag === "MAIN");
  const LOOP_TOKENS = new Set(["cloned", "swiper-slide-duplicate", "slick-cloned"]);
  const isLoopCloneCls = (cls: string): boolean =>
    (cls || "").split(/\s+/).some((t) => LOOP_TOKENS.has(t) || t.endsWith("--clone"));
  const APP_SLOT_RE = /jdgm|judgeme|loox|okendo|stamped|yotpo/;
  const normUrl = (u: string): string => {
    let x = String(u || "").trim();
    if (x.indexOf("//") === 0) x = "https:" + x;
    const cut = x.search(/[?#]/);
    if (cut > 0) x = x.slice(0, cut);
    return x;
  };
  const seen = new Set<string>();
  const byRegion = new Map<string, number>();
  let total = 0;
  for (const e of map) {
    if (e.tag !== "VIDEO") continue;
    const chain = ancestorsOf(e);
    if (mainEntry && !chain.some((a) => a.nid === mainEntry.nid)) continue;
    if (chain.some((a) => a.tag === "HEADER" || a.tag === "FOOTER")) continue;
    if (chain.some((a) => APP_SLOT_RE.test((a.cls || "").toLowerCase()))) continue;
    if (chain.some((a) => isLoopCloneCls(a.cls || ""))) continue;
    const url = normUrl(e.src || "");
    if (url) {
      if (seen.has(url)) continue;
      seen.add(url);
    }
    const key = e.sec || "(no-section)";
    byRegion.set(key, (byRegion.get(key) ?? 0) + 1);
    total += 1;
  }
  const regions = [...byRegion.entries()]
    .map(([region, count]) => ({ region, kind: "video", count }))
    .sort((a, b) => (a.region < b.region ? -1 : 1));
  return { total, regions };
}

export function deriveRoleBoxesFromGeometry(
  map: GeometryEntry[],
  viewportWidth: number,
): RoleBoxSection[] {
  const { doc } = buildGeometryAdapter(map, {
    innerWidth: viewportWidth,
    innerHeight: 900,
  });
  const boxes = measureRoleBoxes(doc);
  // Build 48 (B2, Carbon Q1): stamp each source box with
  // its TOP-LEVEL source section — the outermost ancestor
  // entry that is itself a shopify-section wrapper (its cls
  // carries the theme's "shopify-section" class and it is a
  // section root). diffRoleBoxes aggregates boxes sharing
  // the stamp into one comparison unit, the same identity
  // the clone stamps from its inventory regions.
  const byNid = new Map(map.map((e) => [e.nid, e] as const));
  const secSelfBySec = new Map<string, GeometryEntry>();
  for (const e of map) {
    if (e.secSelf && e.sec) secSelfBySec.set(e.sec, e);
  }
  const isWrapper = (e: GeometryEntry): boolean =>
    !!e.secSelf && /\bshopify-section\b/.test(e.cls || "");
  for (const b of boxes) {
    // Build 75 (WS1): box keys carry the section id with
    // the "shopify-section-" prefix stripped (rolebox
    // convention) while the geometry map keys it whole —
    // try both forms before giving up on the box.
    const own =
      secSelfBySec.get(b.key) ?? secSelfBySec.get(`shopify-section-${b.key}`);
    if (!own) continue;
    let top: GeometryEntry | undefined = isWrapper(own) ? own : undefined;
    let cur: GeometryEntry | undefined = own;
    const guard = new Set<number>();
    while (cur && cur.parentNid && !guard.has(cur.nid)) {
      guard.add(cur.nid);
      cur = byNid.get(cur.parentNid);
      if (cur && isWrapper(cur)) top = cur;
    }
    if (top?.sec) b.sourceSectionId = top.sec;
  }
  return boxes;
}

/** Build 48 (B2/Q1): the page's top-level source section
 *  keys in document order, deduped — the sequence
 *  section_order_equality compares the clone's stamped
 *  sequence against. */
export function topLevelSectionSequence(map: GeometryEntry[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const e of map) {
    if (!e.secSelf || !e.sec) continue;
    if (!/\bshopify-section\b/.test(e.cls || "")) continue;
    if (seen.has(e.sec)) continue;
    seen.add(e.sec);
    out.push(e.sec);
  }
  return out;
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

/** Build 49 (B49-2 + B49-5b): the buy-box gallery count,
 *  derived from the raw geometry map under CURRENT code —
 *  stored manifests keep whatever counting their Companion
 *  era used (294 page-wide on Stepprs, 52 over-wide on
 *  FeetyFirst), so deriveManifestFields re-derives this at
 *  verify time and stamps the derivation version. Scope is
 *  the stamped buy-box section boundary: the section of the
 *  first product (cart) form plus its shopify-section wrapper
 *  section. Inside that scope, the gallery cluster is the
 *  closest ancestor of the widest media entry that holds
 *  >= 2 distinct media files (the slide track; thumbnails of
 *  the same files dedupe by normalized URL, loop clones
 *  likewise). Returns null when no product form / no media
 *  cluster can be established — the stored count then stands.
 */
export const GALLERY_DERIVATION_VERSION = "gallery-scope/v2";

/** The canonical media identity for gallery counting: the
 *  file key (lowercased basename, query stripped) — the
 *  same identity the extractor's file set uses, so both
 *  sides of the parity comparison dedupe identically. */
export function canonicalGalleryMediaKey(u: string): string {
  const path = (String(u || "").split("?")[0] ?? "").toLowerCase();
  const file = path.slice(path.lastIndexOf("/") + 1);
  return file || path;
}

/** Structural minimum of a geometry entry for gallery
 *  selection (GeometryEntry satisfies it; the server's
 *  mirrored entry shape does too). */
export interface GalleryGeometryEntry {
  nid: number;
  parentNid: number;
  tag: string;
  cls?: string;
  sec?: string;
  secSelf?: boolean;
  src?: string;
  rect?: readonly number[] | [number, number, number, number];
}

export interface GallerySlideSelection {
  key: string;
  src: string;
  nid: number;
}

/** Build 60 (B60-1, Gemini ruling 2026-12-07): THE gallery
 *  slide ontology — one pure function both the extractor
 *  (draft gallery file set) and the verifier (source slide
 *  count) call, each measuring independently on its own
 *  surface. Report 192's Steppillow 9!=8 was ontology drift:
 *  F8 taught the EXTRACTOR that a trust badge stamped inside
 *  every slide is overlay chrome, while the verifier still
 *  counted distinct URLs under the cluster root (8 media +
 *  1 badge = 9). The clone's 8 was correct.
 *
 *  What a slide IS, measured on the four production maps —
 *  two evidence forms, one selection:
 *  (a) CELL form (Stepprs 12, Steppillow 8): every slide
 *      renders at full size in the track — a CELL is a
 *      candidate at >= 0.50 of the reference width W_ref,
 *      and each cell candidate is a primary (stacked
 *      slides sharing one box still count individually;
 *      same-key renditions collapse in the dedup).
 *  (b) STRIP form (CloudSole 7, FeetyFirst 8): only the
 *      active slide renders full-size; the remaining slides
 *      exist ONLY as thumbnails in the gallery's thumbnail
 *      strip. Those loose members are slide records too:
 *      any non-chrome candidate inside the cluster that is
 *      not a cell rendition joins the selection (its key
 *      dedupes against the cell it duplicates).
 *  Overlay chrome (generalized F8) is excluded before
 *  either form counts: a media key whose instances are ALL
 *  sub-primary (major-axis ratio max(w/W_ref, h/H_ref)
 *  < 0.50) is chrome when its instances' centers land in
 *  >= 2 distinct cells OR inside a cell owned by a
 *  different key (a badge stamped over a real slide); a
 *  key owning a cell is never chrome. Loop clones never
 *  become primaries. The selection is deduped by canonical
 *  key in rail (document) order. */
export function selectPrimaryGallerySlides(
  root: GalleryGeometryEntry,
  map: GalleryGeometryEntry[],
): GallerySlideSelection[] {
  if (!root || !Array.isArray(map) || map.length === 0) return [];
  const byNid = new Map<number, GalleryGeometryEntry>();
  for (const e of map) byNid.set(e.nid, e);
  const orderOf = new Map<number, number>();
  map.forEach((e, i) => orderOf.set(e.nid, i));
  const ancestorsOf = (e: GalleryGeometryEntry): GalleryGeometryEntry[] => {
    const chain: GalleryGeometryEntry[] = [];
    let cur: GalleryGeometryEntry | undefined = e;
    const guard = new Set<number>();
    while (cur && !guard.has(cur.nid)) {
      guard.add(cur.nid);
      chain.push(cur);
      cur = cur.parentNid ? byNid.get(cur.parentNid) : undefined;
    }
    return chain;
  };
  const wOf = (e: GalleryGeometryEntry): number => Number(e.rect?.[2] ?? 0);
  const hOf = (e: GalleryGeometryEntry): number => Number(e.rect?.[3] ?? 0);
  const centerOf = (e: GalleryGeometryEntry): [number, number] => [
    Number(e.rect?.[0] ?? 0) + wOf(e) / 2,
    Number(e.rect?.[1] ?? 0) + hOf(e) / 2,
  ];
  const inside = (pt: [number, number], e: GalleryGeometryEntry): boolean =>
    pt[0] >= Number(e.rect?.[0] ?? 0) &&
    pt[0] <= Number(e.rect?.[0] ?? 0) + wOf(e) &&
    pt[1] >= Number(e.rect?.[1] ?? 0) &&
    pt[1] <= Number(e.rect?.[1] ?? 0) + hOf(e);
  // Ancestors strictly between e and the cluster root
  // (the walk stops AT the root: signals above the root —
  // e.g. the product container's product--thumbnail_slider
  // layout class — describe the page, not this gallery).
  const belowRoot = (e: GalleryGeometryEntry): GalleryGeometryEntry[] => {
    const out: GalleryGeometryEntry[] = [];
    for (const a of ancestorsOf(e)) {
      if (a.nid === e.nid) continue;
      if (a.nid === root.nid) break;
      out.push(a);
    }
    return out;
  };
  const cloneMarked = (e: GalleryGeometryEntry): boolean =>
    /clone/i.test(e.cls || "") || belowRoot(e).some((a) => /clone/i.test(a.cls || ""));
  const candidates = map.filter(
    (e) =>
      (e.tag === "IMG" || e.tag === "VIDEO") &&
      !!e.src &&
      wOf(e) >= 16 &&
      hOf(e) >= 16 &&
      ancestorsOf(e).some((a) => a.nid === root.nid),
  );
  if (candidates.length === 0) return [];
  const wRef = Math.max(...candidates.map(wOf));
  const hRef = Math.max(...candidates.map(hOf));
  if (wRef <= 0) return [];
  const isCell = (e: GalleryGeometryEntry): boolean => wOf(e) >= wRef * 0.5;
  const cells = candidates.filter((e) => isCell(e) && !cloneMarked(e));
  const cellOf = (e: GalleryGeometryEntry): GalleryGeometryEntry | null => {
    const pt = centerOf(e);
    let best: GalleryGeometryEntry | null = null;
    for (const c of cells) {
      if (inside(pt, c)) {
        if (!best || wOf(c) * hOf(c) < wOf(best) * hOf(best)) best = c;
      }
    }
    return best;
  };
  // Overlay chrome: group every candidate by canonical key.
  const byKey = new Map<string, GalleryGeometryEntry[]>();
  for (const e of candidates) {
    const k = canonicalGalleryMediaKey(e.src!);
    const arr = byKey.get(k) ?? [];
    arr.push(e);
    byKey.set(k, arr);
  }
  const cellKeys = new Set(cells.map((c) => canonicalGalleryMediaKey(c.src!)));
  const chromeKeys = new Set<string>();
  for (const [k, instances] of byKey) {
    if (cellKeys.has(k)) continue;
    const allSmall = instances.every(
      (e) => Math.max(wOf(e) / wRef, hRef > 0 ? hOf(e) / hRef : 0) < 0.5,
    );
    if (!allSmall) continue;
    const touched = new Set<number>();
    let hosted = false;
    for (const e of instances) {
      const cell = cellOf(e);
      if (!cell) continue;
      touched.add(cell.nid);
      if (canonicalGalleryMediaKey(cell.src!) !== k) hosted = true;
    }
    if (touched.size >= 2 || hosted) chromeKeys.add(k);
  }
  // (a) one primary per cell: every cell candidate IS a
  // primary — stacked slides share one box at rest (the
  // Build 49 counterfactual: two distinct full-size media
  // in the same rect are two slides, not one), and
  // same-key renditions of one slide (a VIDEO and its
  // poster IMG carry the same media identity) collapse in
  // the key dedup below.
  const picked = new Map<string, GalleryGeometryEntry>();
  for (const e of cells) {
    const k = canonicalGalleryMediaKey(e.src!);
    if (chromeKeys.has(k) || picked.has(k)) continue;
    picked.set(k, e);
  }
  // (b) loose members: a non-chrome candidate that is
  // not a cell rendition is a slide record in its own
  // right. This is how strip galleries record most of
  // their slides (CloudSole/FeetyFirst thumbnails — one
  // key duplicates the active cell and dedupes away) and
  // how mixed-size rails record their smaller slides
  // (the Build 51 B5 fixture's loose 100px slide). Media
  // inside a cell that is not the cell's own rendition
  // was already judged by the chrome rule above; media
  // outside the cluster root is never a candidate.
  for (const e of candidates) {
    const k = canonicalGalleryMediaKey(e.src!);
    if (chromeKeys.has(k) || picked.has(k)) continue;
    picked.set(k, e);
  }
  return [...picked.values()]
    .sort((a, b) => (orderOf.get(a.nid) ?? 0) - (orderOf.get(b.nid) ?? 0))
    .map((e) => ({ key: canonicalGalleryMediaKey(e.src!), src: e.src!, nid: e.nid }));
}

export function deriveGalleryFromGeometry(
  map: GeometryEntry[],
): { slideCount: number; countVia: string } | null {
  if (!Array.isArray(map) || map.length === 0) return null;
  const byNid = new Map<number, GeometryEntry>();
  for (const e of map) byNid.set(e.nid, e);
  const ancestorsOf = (e: GeometryEntry): GeometryEntry[] => {
    const chain: GeometryEntry[] = [];
    let cur: GeometryEntry | undefined = e;
    const guard = new Set<number>();
    while (cur && !guard.has(cur.nid)) {
      guard.add(cur.nid);
      chain.push(cur);
      cur = cur.parentNid ? byNid.get(cur.parentNid) : undefined;
    }
    return chain;
  };
  const normUrl = (u: string): string => {
    let x = String(u || "").trim();
    if (x.indexOf("//") === 0) x = "https:" + x;
    const cut = x.search(/[?#]/);
    if (cut > 0) x = x.slice(0, cut);
    return x;
  };
  const form = map.find(
    (e) =>
      e.tag === "FORM" &&
      !/localization|newsletter/i.test(e.cls || ""),
  );
  if (!form) return null;
  const scopeSecs = new Set<string>();
  if (form.sec) scopeSecs.add(form.sec);
  for (const a of ancestorsOf(form)) {
    if (a.secSelf && /shopify-section/.test(a.cls || "")) {
      if (a.sec) scopeSecs.add(a.sec);
      break;
    }
  }
  const media = map.filter(
    (e) =>
      (e.tag === "IMG" || e.tag === "VIDEO") &&
      !!e.src &&
      !!e.sec &&
      scopeSecs.has(e.sec),
  );
  if (media.length === 0) return null;
  const width = (e: GeometryEntry): number =>
    Array.isArray(e.rect) ? Number(e.rect[2] ?? 0) : 0;
  const widest = media.reduce((a, b) => (width(b) > width(a) ? b : a), media[0]!);
  const mediaUnder = (ancestor: GeometryEntry): GeometryEntry[] =>
    media.filter((m) => ancestorsOf(m).some((a) => a.nid === ancestor.nid));
  const distinct = (list: GeometryEntry[]): number =>
    new Set(list.map((m) => normUrl(m.src!)).filter(Boolean)).size;
  // The gallery cluster root is the HIGHEST ancestor of
  // the widest slide that does NOT contain the product
  // form: everything above it is the buy-box grid (media
  // column + info column with the form), everything below
  // it inside the media column is gallery (track + lightbox
  // + thumbnail strip). Measured on the four production
  // maps (Build 60 shared selection): Stepprs 12,
  // Steppillow 8, CloudSole 7, FeetyFirst 8 — each the
  // page's true slide set. (The pre-B60 URL-dedup count
  // read Steppillow as 9: it counted the trust badge
  // stamped inside every slide as a slide.)
  const formAncestors = new Set(ancestorsOf(form).map((a) => a.nid));
  let root: GeometryEntry | null = null;
  for (const anc of ancestorsOf(widest)) {
    if (anc.nid === widest.nid) continue;
    if (formAncestors.has(anc.nid)) break;
    root = anc;
  }
  if (root) {
    // Build 60 (B60-1): the count is the SHARED slide
    // selection (selectPrimaryGallerySlides) — the same
    // ontology the extractor's file set uses, so a badge
    // stamped inside every slide no longer counts as a
    // slide on this side either (Steppillow 9 -> 8).
    const slides = selectPrimaryGallerySlides(root, map);
    if (slides.length > 0) return { slideCount: slides.length, countVia: "geometry-scope" };
    const n = distinct(mediaUnder(root));
    if (n > 0) return { slideCount: n, countVia: "geometry-scope" };
  }
  const single = distinct(media);
  return single > 0 ? { slideCount: single, countVia: "geometry-scope" } : null;
}
