// Build 63 (WS-0 — Gemini ruling 2026-12-08): Stage-0
// Pre-Extraction DOM Hygiene for the WHOLE-PAGE inputs the
// modeled extractors read (buy-box benefits, countdown
// detection, video contracts, section inventory). The
// per-section tree prune lives in preservation.ts
// (pruneStage0Hygiene, applied inside
// sanitizeForPreservation); this module applies the same
// predicate to a raw HTML string and to a capture geometry
// map, so hidden DOM is stripped BEFORE any construct
// extracts — on both the vault path and the server-fetch
// path (an unseen store analysed from a server fetch leaked
// the same way).

import {
  parseHtml,
  pruneStage0Hygiene,
  serializeHtml,
} from "./preservation";
import type { GeometryEntry } from "../../client/src/parity-probes";

/** Parse → prune hidden/a11y/drawer subtrees → serialize.
 *  Idempotent: pruning an already-hygienic document removes
 *  nothing further. */
export function hygienicHtml(html: string): string {
  if (!html) return html;
  const root = parseHtml(html);
  const removed = pruneStage0Hygiene(root);
  if (removed === 0) return html;
  return serializeHtml(root);
}

const SR_ONLY_CLASS_TOKENS = new Set([
  "visually-hidden",
  "sr-only",
  "screen-reader-text",
]);

function geometryNodeIsHidden(e: GeometryEntry): boolean {
  // A node with no painted box (<=2px on both axes) cannot
  // be content a construct should measure — a11y helpers
  // and clip-rect spacers live here. Rect-less entries
  // (partial fixtures / older payload shapes) carry no
  // size evidence — they are never size-hidden.
  const r = e?.rect;
  if (r && r[2] <= 2 && r[3] <= 2) return true;
  if (e.styles?.visibility === "hidden") return true;
  if (e.tag?.toLowerCase() === "cart-drawer") return true;
  const cls = e.cls ?? "";
  if (cls) {
    const tokens = cls.split(/\s+/);
    if (tokens.some((t) => SR_ONLY_CLASS_TOKENS.has(t))) return true;
    if (tokens.some((t) => t.toLowerCase() === "cart-drawer")) return true;
  }
  return false;
}

/** Drop hidden geometry nodes AND their descendants
 *  (parentNid closure): a hidden container's children are
 *  hidden content too, whatever their own boxes say. */
export function filterStage0Geometry(
  map: GeometryEntry[] | undefined,
): GeometryEntry[] {
  if (!map || map.length === 0) return map ?? [];
  const dropped = new Set<number>();
  for (const e of map) if (e && geometryNodeIsHidden(e)) dropped.add(e.nid);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of map) {
      if (e && !dropped.has(e.nid) && dropped.has(e.parentNid)) {
        dropped.add(e.nid);
        grew = true;
      }
    }
  }
  if (dropped.size === 0) return map;
  return map.filter((e) => e && !dropped.has(e.nid));
}
