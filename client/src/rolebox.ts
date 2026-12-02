// Role-Box Geometry Diff (2026-12-01, Gemini-consulted
// structural gate, user-approved into the build-31 round).
//
// Diagnosis this replaces: the verification gates were a
// WHITELIST oracle — each asserted only the properties
// someone had already thought of, while a rendered page has
// 30+ spatial dimensions, so every round patched one more
// dimension and the rest stayed open (UGC arrows anchored to
// a card; an eBook frame stretched to its row while the
// measured aspect sat unused in the IR).
//
// The mechanism: ONE probe measures SIX structural ROLES per
// module, normalized by the module's own box, running the
// IDENTICAL algorithm on the source page (Companion manifest)
// and on the rendered clone (Stage-3 probe). The diff fails
// on geometry drift beyond thresholds and HARD-FAILs when a
// role exists in the source but is missing in the clone
// (anti-vacuity: a role absent on BOTH sides is a clean
// VACUOUS_SKIP, never a pass).
//
// measureRoleBoxes is deliberately SELF-CONTAINED (page
// globals only, no imports, no setAttribute, no async) so it
// can be serialized into the verification probe exactly like
// verificationProbeMain, imported by the sandbox layout gate,
// and ported line-for-line into the Companion's capture.js
// (ES5 mirror — the contract test pins the shared constants).

export interface RoleBoxMedia {
  fillH: number;
  fillW: number;
  frameAR: number;
  contentAR: number;
  naturalAR: number;
  yOff: number;
  /** The frame's own box, normalized by the section box —
   *  lets consumers express control positions frame-relative
   *  (arrows hug the frame's ends) instead of section-relative. */
  frameX: number;
  frameW: number;
}
export interface RoleBoxColumn {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface RoleBoxSection {
  key: string;
  headingHash: string;
  moduleId?: string;
  sectionId?: string;
  viewportWidth: number;
  moduleAR: number;
  media?: RoleBoxMedia;
  columns?: { boxes: RoleBoxColumn[]; mediaTextHRatio: number | null };
  nav?: { prevCx: number; nextCx: number; span: number; cy: number };
  items?: { count: number; axis: "x" | "y"; w: number; h: number };
  heading?: { x: number; y: number; w: number };
  cta?: { x: number; y: number; w: number };
}

export const ROLEBOX_THRESHOLDS = {
  fill: 0.1,
  aspectRel: 0.1,
  columnRatioRel: 0.1,
  controls: 0.12,
  moduleARDriftRel: 0.2,
};

/** djb2 over normalized heading text — MUST match the
 * headingHashOf in server/src/actions.ts and capture.js. */
export function roleboxHeadingHash(text: string): string {
  let h = 5381;
  const t = String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
  for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0;
  return ("0000000" + (h >>> 0).toString(16)).slice(-8);
}

// The measurement half. Written in a portable subset (no
// optional chaining, no async, no setAttribute) — see header.
export function measureRoleBoxes(doc: any): RoleBoxSection[] {
  function rect(el: any): any {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  }
  function visible(el: any): boolean {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = doc.defaultView.getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden";
  }
  function hash(text: string): string {
    let h = 5381;
    const t = String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
    for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0;
    return ("0000000" + (h >>> 0).toString(16)).slice(-8);
  }
  function headingOf(sec: any): any {
    const hs = sec.querySelectorAll("h1,h2,h3");
    for (let i = 0; i < hs.length; i++) if (visible(hs[i])) return hs[i];
    return null;
  }
  function hasBoxStyle(el: any): boolean {
    const cs = doc.defaultView.getComputedStyle(el);
    if (cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent") return true;
    if (parseFloat(cs.borderTopWidth) >= 1 || parseFloat(cs.borderLeftWidth) >= 1) return true;
    if (cs.overflow === "hidden" || cs.overflowX === "hidden" || cs.overflow === "clip" || cs.overflowX === "clip") return true;
    return false;
  }
  function isMultiColRow(el: any): boolean {
    const cs = doc.defaultView.getComputedStyle(el);
    if (cs.display !== "flex" && cs.display !== "grid") return false;
    let wide = 0;
    const er = rect(el);
    for (let i = 0; i < el.children.length; i++) {
      const c = el.children[i];
      if (visible(c) && rect(c).width >= er.width * 0.22) wide++;
    }
    return wide >= 2;
  }
  // The ONE frame rule (identical on both sides): climb from
  // the media content. An ancestor that HUGS the content
  // (width within 10%, height within 35%) extends the frame
  // and the climb continues; a CAROUSEL VIEWPORT (the
  // overflow-clipped parent of a multi-item track) is the
  // frame of its slides; the first wider ancestor carrying a
  // visible box (bg / border / clipping) is the frame; a
  // multi-column row container is never a frame.
  function frameOf(content: any, sec: any): any {
    let frame = content;
    let node = content.parentElement;
    while (node && node !== sec && sec.contains(node)) {
      const nr = rect(node);
      const cr = rect(content);
      if (isMultiColRow(node)) {
        const parent = node.parentElement;
        if (parent && sec.contains(parent)) {
          const pr = rect(parent);
          const pcs = doc.defaultView.getComputedStyle(parent);
          if ((pcs.overflow === "hidden" || pcs.overflowX === "hidden" || pcs.overflow === "clip") && pr.width > cr.width * 1.1) {
            frame = parent;
          }
        }
        break;
      }
      // Width-only hug (Gemini's rule): an ancestor no
      // wider than the content is part of the media's own
      // column — INCLUDING when it is taller than the
      // content, which is precisely the stretched-frame
      // defect the fill ratio must see. (The earlier
      // two-dimensional hug capped the climb by height and
      // went blind to exactly that class — caught when the
      // sandbox stretch counterfactual stayed green.) A
      // side-by-side row stops the climb via isMultiColRow
      // above; a STACKED container (mobile) is climbed
      // into on both sides alike, so the diff stays
      // like-for-like.
      if (nr.width <= cr.width * 1.1) {
        frame = node;
        node = node.parentElement;
        continue;
      }
      if (hasBoxStyle(node)) frame = node;
      break;
    }
    return frame;
  }
  function largestMedia(sec: any): any {
    const els = sec.querySelectorAll("img,video");
    let best: any = null;
    let bestArea = 0;
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      if (!visible(el)) continue;
      const r = rect(el);
      const a = r.width * r.height;
      if (a > bestArea) {
        bestArea = a;
        best = el;
      }
    }
    return best;
  }
  function twoColRow(sec: any): any {
    // BFS (depth <= 4) for the first horizontal 2-column row,
    // mirroring the layoutProbes rule.
    let level: any[] = [sec];
    for (let depth = 0; depth <= 4; depth++) {
      const next: any[] = [];
      for (let i = 0; i < level.length; i++) {
        const el = level[i];
        const cs = doc.defaultView.getComputedStyle(el);
        if ((cs.display === "flex" || cs.display === "grid") && el.children.length >= 2) {
          const er = rect(el);
          const kids: any[] = [];
          for (let k = 0; k < el.children.length; k++) {
            const c = el.children[k];
            if (visible(c)) {
              const cr = rect(c);
              if (cr.width >= er.width * 0.22 && cr.height >= 40) kids.push(c);
            }
          }
          if (kids.length === 2) {
            const a = rect(kids[0]);
            const b = rect(kids[1]);
            if (Math.abs(a.top - b.top) < Math.min(a.height, b.height) * 0.5) return kids;
          }
        }
        for (let k = 0; k < el.children.length; k++) next.push(el.children[k]);
      }
      level = next;
    }
    return null;
  }
  const vw = doc.defaultView && doc.defaultView.innerWidth ? doc.defaultView.innerWidth : 0;
  let sectionEls: any[] = [];
  const mods = doc.querySelectorAll("[data-csp-module]");
  if (mods.length > 0) {
    for (let i = 0; i < mods.length; i++) sectionEls.push(mods[i]);
  } else {
    const main = doc.querySelector("main") || doc.body;
    for (let i = 0; i < main.children.length; i++) {
      const c = main.children[i];
      if (visible(c) && rect(c).height >= 40) sectionEls.push(c);
    }
  }
  const out: RoleBoxSection[] = [];
  for (let s = 0; s < sectionEls.length; s++) {
    const sec = sectionEls[s];
    if (!visible(sec)) continue;
    const sr = rect(sec);
    if (sr.width < 40) continue;
    const headingEl = headingOf(sec);
    const headingHash = headingEl ? hash(headingEl.textContent || "") : "";
    let sectionId = "";
    let node: any = sec;
    while (node && !sectionId) {
      if (node.id && node.id.indexOf("shopify-section-") === 0) sectionId = node.id.slice("shopify-section-".length);
      node = node.parentElement;
    }
    if (!sectionId && sec.id && sec.id.indexOf("shopify-section-") === 0) sectionId = sec.id.slice("shopify-section-".length);
    const rb: RoleBoxSection = {
      key: sectionId || headingHash || "idx:" + s,
      headingHash: headingHash,
      viewportWidth: vw,
      moduleAR: sr.height / sr.width,
    };
    const moduleId = sec.getAttribute ? sec.getAttribute("data-csp-module") : null;
    if (moduleId) rb.moduleId = moduleId;
    if (sectionId) rb.sectionId = sectionId;
    const norm = (r: any) => ({
      x: (r.left - sr.left) / sr.width,
      y: (r.top - sr.top) / sr.height,
      w: r.width / sr.width,
      h: r.height / sr.height,
    });
    // media role
    const content = largestMedia(sec);
    let frameR: any = null;
    let frameEl: any = null;
    if (content) {
      const frame = frameOf(content, sec);
      frameEl = frame;
      const cr = rect(content);
      frameR = rect(frame);
      const natural = content.naturalWidth && content.naturalHeight ? content.naturalWidth / content.naturalHeight : content.videoWidth && content.videoHeight ? content.videoWidth / content.videoHeight : cr.width / cr.height;
      rb.media = {
        fillH: cr.height / frameR.height,
        fillW: cr.width / frameR.width,
        frameAR: frameR.width / frameR.height,
        contentAR: cr.width / cr.height,
        naturalAR: natural,
        yOff: (cr.top - frameR.top) / frameR.height,
        frameX: (frameR.left - sr.left) / sr.width,
        frameW: frameR.width / sr.width,
      };
    }
    // columns role
    const cols = twoColRow(sec);
    if (cols) {
      const boxes = cols.map((c: any) => norm(rect(c)));
      let mediaTextHRatio: number | null = null;
      if (content) {
        let mediaCol: any = null;
        let textCol: any = null;
        for (let i = 0; i < cols.length; i++) {
          if (cols[i].contains(content)) mediaCol = cols[i];
          else textCol = cols[i];
        }
        if (mediaCol && textCol) mediaTextHRatio = rect(mediaCol).height / rect(textCol).height;
      }
      rb.columns = { boxes: boxes, mediaTextHRatio: mediaTextHRatio };
    }
    // nav controls role: visible buttons whose centres lie in
    // the media frame's vertical band and horizontal extent,
    // but NOT inside any media item's subtree (every card's
    // centred play toggle lives inside its item — content
    // chrome, not navigation; the frame's own arrows are
    // siblings of the track/viewport, outside every item).
    if (content && frameR) {
      const itemSubtree = new Set<any>();
      const allMedia = sec.querySelectorAll("img,video");
      for (let i = 0; i < allMedia.length; i++) {
        let n = allMedia[i].parentElement;
        while (n && n !== frameEl && n !== sec) {
          itemSubtree.add(n);
          n = n.parentElement;
        }
      }
      const bandTop = frameR.top - frameR.height * 0.1;
      const bandBottom = frameR.bottom + frameR.height * 0.1;
      const extLeft = frameR.left - frameR.width * 0.1;
      const extRight = frameR.right + frameR.width * 0.1;
      const btns = sec.querySelectorAll("button,[role='button']");
      const cands: any[] = [];
      for (let i = 0; i < btns.length; i++) {
        const b = btns[i];
        if (!visible(b)) continue;
        let inItem = false;
        let bn: any = b;
        while (bn && bn !== sec) {
          if (itemSubtree.has(bn)) {
            inItem = true;
            break;
          }
          bn = bn.parentElement;
        }
        if (inItem) continue;
        const br = rect(b);
        const cx = br.left + br.width / 2;
        const cy = br.top + br.height / 2;
        if (cy < bandTop || cy > bandBottom) continue;
        if (cx < extLeft || cx > extRight) continue;
        cands.push({ cx: cx, cy: cy });
      }
      if (cands.length >= 2) {
        cands.sort((a: any, b: any) => a.cx - b.cx);
        const prev = cands[0];
        const next = cands[cands.length - 1];
        if (next.cx - prev.cx > sr.width * 0.1) {
          rb.nav = {
            prevCx: (prev.cx - sr.left) / sr.width,
            nextCx: (next.cx - sr.left) / sr.width,
            span: (next.cx - prev.cx) / sr.width,
            cy: (prev.cy - sr.top) / sr.height,
          };
        }
      }
    }
    // repeating items role: a container with >= 3 visible,
    // similarly-sized children; count those intersecting the
    // section box.
    const containers = sec.querySelectorAll("div,ul,ol");
    for (let i = 0; i < containers.length; i++) {
      const c = containers[i];
      if (!visible(c) || c.children.length < 3) continue;
      const kids: any[] = [];
      for (let k = 0; k < c.children.length; k++) if (visible(c.children[k])) kids.push(c.children[k]);
      if (kids.length < 3) continue;
      const widths = kids.map((k: any) => rect(k).width).sort((a: number, b: number) => a - b);
      const med = widths[Math.floor(widths.length / 2)];
      if (med < 30) continue;
      const similar = kids.filter((k: any) => Math.abs(rect(k).width - med) / med < 0.3);
      if (similar.length < 3) continue;
      let count = 0;
      for (let k = 0; k < similar.length; k++) {
        const kr = rect(similar[k]);
        if (kr.right > sr.left + 4 && kr.left < sr.right - 4) count++;
      }
      const first = norm(rect(similar[0]));
      rb.items = { count: count, axis: "x", w: first.w, h: first.h };
      break;
    }
    // heading + cta roles
    if (headingEl) {
      const hb = norm(rect(headingEl));
      rb.heading = { x: hb.x, y: hb.y, w: hb.w };
    }
    const ctas = sec.querySelectorAll("a,button");
    // Primary-CTA semantics (build-36 round, Mục A): the role
    // is the section's primary conversion action, so a control
    // whose text names that action (add to cart / buy now /
    // checkout) wins over the merely-first large link — the old
    // first-big rule measured the buy box's "See all reviews"
    // anchor on the clone while the source's first big control
    // was its tier button, a population mismatch that failed
    // the role on position alone. Fallback stays first-big for
    // sections with no conversion-named control.
    let firstBig: any = null;
    for (let i = 0; i < ctas.length; i++) {
      const el = ctas[i];
      if (!visible(el)) continue;
      const r = rect(el);
      if (r.width * r.height < 1500) continue;
      const txt = String(el.textContent || "").trim();
      if (txt.length < 2) continue;
      if (content && r.left >= rect(content).left - 2 && r.right <= rect(content).right + 2 && r.top >= rect(content).top - 2 && r.bottom <= rect(content).bottom + 2) continue;
      if (!firstBig) firstBig = el;
      if (/add to cart|buy now|checkout/i.test(txt)) {
        firstBig = el;
        break;
      }
    }
    if (firstBig) {
      const cb = norm(rect(firstBig));
      rb.cta = { x: cb.x, y: cb.y, w: cb.w };
    }
    out.push(rb);
    if (out.length >= 24) break;
  }
  return out;
}

export type RoleDiffStatus = "pass" | "fail" | "missing_clone" | "clone_only" | "unpaired";
export interface RoleDiffEntry {
  key: string;
  pairing: "hash" | "positional";
  role: string;
  status: RoleDiffStatus;
  detail: string;
}

function widthClass(vw: number): string {
  if (vw >= 1024) return "desktop";
  if (vw > 0 && vw < 640) return "mobile";
  return "mid";
}
function relDelta(a: number, b: number): number {
  return Math.abs(a - b) / Math.max(0.0001, Math.abs(a));
}

/** The diff. Pure — unit-tested on synthetic role boxes.
 * Anti-vacuity: a role present in the source but missing in
 * the clone is `missing_clone` (a HARD FAIL for the gate);
 * absent on both sides produces NO entry (VACUOUS_SKIP). */
export function diffRoleBoxes(source: RoleBoxSection[], clone: RoleBoxSection[]): RoleDiffEntry[] {
  const entries: RoleDiffEntry[] = [];
  const usedClone = new Set<number>();
  const pairs: { s: RoleBoxSection; c: RoleBoxSection; pairing: "hash" | "positional" }[] = [];
  for (const s of source) {
    let found = -1;
    if (s.headingHash) {
      for (let i = 0; i < clone.length; i++) {
        const cand = clone[i]!;
        if (!usedClone.has(i) && cand.headingHash === s.headingHash && widthClass(cand.viewportWidth) === widthClass(s.viewportWidth)) {
          found = i;
          break;
        }
      }
    }
    if (found >= 0) {
      usedClone.add(found);
      pairs.push({ s, c: clone[found]!, pairing: "hash" });
    }
  }
  const unpairedSource = source.filter((s) => !pairs.some((p) => p.s === s));
  const unpairedClone = clone.filter((_, i) => !usedClone.has(i));
  const posN = Math.min(unpairedSource.length, unpairedClone.length);
  for (let i = 0; i < posN; i++) {
    const us = unpairedSource[i]!;
    const uc = unpairedClone[i]!;
    if (widthClass(us.viewportWidth) !== widthClass(uc.viewportWidth)) continue;
    pairs.push({ s: us, c: uc, pairing: "positional" });
  }
  // Anchoring rule (main, 2026-12-01): a module that cannot
  // be anchored on one side gets NO verdict from silence —
  // it is reported `unpaired`, which the gate surfaces as
  // UNVERIFIED, never as a pass.
  const pairedSource = new Set(pairs.map((p) => p.s));
  const pairedClone = new Set(pairs.map((p) => p.c));
  for (const s of source) {
    if (!pairedSource.has(s)) entries.push({ key: s.key, pairing: "hash", role: "module", status: "unpaired", detail: "source section has no clone counterpart to diff against" });
  }
  for (const c of clone) {
    if (!pairedClone.has(c)) entries.push({ key: c.key, pairing: "hash", role: "module", status: "unpaired", detail: "clone section has no source counterpart to diff against" });
  }
  const T = ROLEBOX_THRESHOLDS;
  for (const { s, c, pairing } of pairs) {
    const key = s.key;
    const push = (role: string, status: RoleDiffStatus, detail: string) => entries.push({ key, pairing, role, status, detail });
    // module box
    if (relDelta(s.moduleAR, c.moduleAR) > T.moduleARDriftRel) push("moduleBox", "fail", `module H/W drift ${(relDelta(s.moduleAR, c.moduleAR) * 100).toFixed(0)}% (source ${s.moduleAR.toFixed(2)} vs clone ${c.moduleAR.toFixed(2)})`);
    // media
    if (s.media && !c.media) push("mediaFrame", "missing_clone", "source has media, clone section has none");
    else if (!s.media && c.media) push("mediaFrame", "clone_only", "clone has media the source section lacks");
    else if (s.media && c.media) {
      const d: string[] = [];
      if (Math.abs(s.media.fillH - c.media.fillH) > T.fill) d.push(`fillH ${s.media.fillH.toFixed(2)}→${c.media.fillH.toFixed(2)}`);
      if (Math.abs(s.media.fillW - c.media.fillW) > T.fill) d.push(`fillW ${s.media.fillW.toFixed(2)}→${c.media.fillW.toFixed(2)}`);
      if (relDelta(s.media.frameAR, c.media.frameAR) > T.aspectRel) d.push(`frameAR ${s.media.frameAR.toFixed(2)}→${c.media.frameAR.toFixed(2)}`);
      if (relDelta(s.media.contentAR, c.media.contentAR) > T.aspectRel) d.push(`contentAR ${s.media.contentAR.toFixed(2)}→${c.media.contentAR.toFixed(2)}`);
      if (Math.abs(s.media.yOff - c.media.yOff) > T.fill) d.push(`yOff ${s.media.yOff.toFixed(2)}→${c.media.yOff.toFixed(2)}`);
      if (d.length) push("mediaFrame", "fail", d.join("; "));
    }
    // columns
    if (s.columns && !c.columns) push("primaryColumns", "missing_clone", "source section is two-column, clone is not");
    else if (s.columns && c.columns && s.columns.mediaTextHRatio !== null && c.columns.mediaTextHRatio !== null) {
      if (relDelta(s.columns.mediaTextHRatio, c.columns.mediaTextHRatio) > T.columnRatioRel)
        push("primaryColumns", "fail", `media/text column height ratio ${s.columns.mediaTextHRatio.toFixed(2)}→${c.columns.mediaTextHRatio.toFixed(2)}`);
    }
    // nav
    if (s.nav && !c.nav) push("navControls", "missing_clone", "source has carousel nav controls, clone has none");
    else if (s.nav && c.nav) {
      const d: string[] = [];
      if (Math.abs(s.nav.span - c.nav.span) > T.controls) d.push(`span ${s.nav.span.toFixed(2)}→${c.nav.span.toFixed(2)}`);
      if (Math.abs(s.nav.prevCx - c.nav.prevCx) > T.controls) d.push(`prevCx ${s.nav.prevCx.toFixed(2)}→${c.nav.prevCx.toFixed(2)}`);
      if (Math.abs(s.nav.nextCx - c.nav.nextCx) > T.controls) d.push(`nextCx ${s.nav.nextCx.toFixed(2)}→${c.nav.nextCx.toFixed(2)}`);
      if (d.length) push("navControls", "fail", d.join("; "));
    }
    // items
    if (s.items && !c.items) push("repeatingItems", "missing_clone", "source has repeating items, clone has none");
    else if (s.items && c.items && s.items.count !== c.items.count) push("repeatingItems", "fail", `visible items ${s.items.count}→${c.items.count}`);
    // heading / cta
    if (s.heading && !c.heading) push("heading", "missing_clone", "source heading missing in clone");
    else if (s.heading && c.heading) {
      if (Math.abs(s.heading.y - c.heading.y) > T.controls || Math.abs(s.heading.x - c.heading.x) > T.controls)
        push("heading", "fail", `heading pos (${s.heading.x.toFixed(2)},${s.heading.y.toFixed(2)})→(${c.heading.x.toFixed(2)},${c.heading.y.toFixed(2)})`);
    }
    if (s.cta && !c.cta) push("primaryCta", "missing_clone", "source CTA missing in clone");
    else if (s.cta && c.cta) {
      if (Math.abs(s.cta.y - c.cta.y) > T.controls || Math.abs(s.cta.x - c.cta.x) > T.controls)
        push("primaryCta", "fail", `cta pos (${s.cta.x.toFixed(2)},${s.cta.y.toFixed(2)})→(${c.cta.x.toFixed(2)},${c.cta.y.toFixed(2)})`);
    }
  }
  return entries;
}

/** IR Promotion classification for a split-media frame
 * (Gemini rule): the frame MODE varies by store, so it is an
 * evidence-tagged IR value the renderer consumes.
 * adapt = frame follows the content's own ratio (fill ≈ 1,
 * no crop); fixed = content fills the frame but is cropped
 * to a different ratio; stretch = frame is taller than the
 * content, which keeps its own ratio and leaves void. */
export function classifyFrameMode(media: RoleBoxMedia): "adapt" | "stretch" | "fixed" {
  if (media.fillH < 0.95) return "stretch";
  if (relDelta(media.contentAR, media.naturalAR) > 0.1) return "fixed";
  return "adapt";
}
