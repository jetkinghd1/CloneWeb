// icon-ligature.ts — Build 61 (WS2/Q2 gate half; WS3
// shares the detector): icon-font ligatures that reach a
// rendered page as raw words ("star", "bolt") are invisible
// to geometry — the box is fine, the glyph is missing. One
// detector serves the distillation substitution (WS3), the
// package gate and the unit sabotage lock:
//
//   a ligature candidate is an element whose whole text is
//   ONE lowercase identifier that exists in the bundled
//   Material glyph map AND that carries capture evidence
//   of icon intent (an icon-font class on the element, a
//   data-icon attribute, or — at render-check time — a
//   square captured source box).
//
// Prose is never a candidate: a single word that is not in
// the glyph map, or a glyph name without icon evidence,
// does not fire.

import { iconDef } from "./icons";

const ICON_CLASS_RE =
  /material-symbols|material-icons|material-icon|icomoon|iconfont|icon-font/i;

/** True when the token is exactly one glyph name in the
 *  bundled Material map. */
export function isGlyphName(token: string): boolean {
  const t = (token ?? "").trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]{2,40}$/.test(t)) return false;
  return !!iconDef(t);
}

export interface LigatureCandidate {
  name: string;
  /** data-csp-nid of the source element, when present. */
  nid: string | null;
}

/** Ligature candidates from a captured page's HTML: leaf
 *  elements carrying icon-font evidence whose whole text
 *  is one lowercase identifier token. Glyph-map membership
 *  is NOT the gate: a theme ships its own icon-font build
 *  and can carry names beyond the bundled snapshot
 *  (Stepprs' "washing" is a real source glyph absent from
 *  the app's map) — the icon-font CLASS is the evidence,
 *  the token shape is the guard, and map membership only
 *  decides whether WS3 can render the exact glyph or a
 *  mapped equivalent. Prose never fires: multi-word text
 *  and class-less elements are excluded. */
export function ligatureCandidatesFromHtml(
  html: string,
): LigatureCandidate[] {
  if (!html) return [];
  const out: LigatureCandidate[] = [];
  const seen = new Set<string>();
  const re =
    /<(span|i|em|div|p)\b([^>]*)>([^<]{1,60})<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const attrs = m[2] ?? "";
    const text = (m[3] ?? "").trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{2,40}$/.test(text)) continue;
    const cls = attrs.match(/class="([^"]*)"/i)?.[1] ?? "";
    const hasIconEvidence =
      ICON_CLASS_RE.test(cls) || /\bdata-icon\b/i.test(attrs);
    if (!hasIconEvidence) continue;
    const nid = attrs.match(/data-csp-nid="(\d+)"/)?.[1] ?? null;
    const key = `${text}@${nid ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: text, nid });
  }
  return out;
}

/** Render-side judge (string level): raw ligature text
 *  nodes in a rendered HTML string that were NOT replaced
 *  by an SVG. SVG subtrees are stripped first (their path
 *  data is not text); any remaining `>name<` text node
 *  whose enclosing element carries no data-csp-icon is an
 *  unrendered ligature. Used by the unit sabotage lock;
 *  the package gate runs the DOM-level twin in-page. */
export function findUnrenderedLigatureText(
  html: string,
  names: string[],
): string[] {
  if (!html || names.length === 0) return [];
  const noSvg = html.replace(/<svg\b[\s\S]*?<\/svg>/gi, "");
  const bad: string[] = [];
  for (const name of names) {
    const re = new RegExp(`>(\\s*)${name}(\\s*)<`, "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(noSvg)) !== null) {
      // The text node belongs to the nearest opening tag
      // before it; a data-csp-icon carrier is a rendered
      // substitution shell, not raw text.
      const before = noSvg.slice(Math.max(0, m.index - 300), m.index);
      const lastTag = before.lastIndexOf("<");
      const tagText = lastTag >= 0 ? before.slice(lastTag) : "";
      if (/data-csp-icon/i.test(tagText)) continue;
      bad.push(name);
      break;
    }
  }
  return bad;
}
