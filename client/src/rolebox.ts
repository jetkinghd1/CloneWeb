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
  /** Build 48 (B2, Carbon Q1 ruling): the top-level source
   *  section this box belongs to. Clone boxes read it from
   *  the render's data-source-section-id stamp; source boxes
   *  get it from the geometry adapter (the outermost
   *  shopify-section wrapper ancestor's key). diffRoleBoxes
   *  aggregates boxes sharing it into ONE comparison unit
   *  before pairing — regions are never merged at build. */
  sourceSectionId?: string;
  /** The section is (or mounts) a third-party app widget —
   *  the clone represents it as an app_slot placeholder, so
   *  parity_geometry exempts it explicitly
   *  (EXEMPT_DYNAMIC_SLOT, Handoff 3A) instead of failing or
   *  silently passing its geometry. */
  appSlot?: boolean;
  viewportWidth: number;
  moduleAR: number;
  media?: RoleBoxMedia;
  columns?: { boxes: RoleBoxColumn[]; mediaTextHRatio: number | null };
  nav?: { prevCx: number; nextCx: number; span: number; cy: number };
  items?: { count: number; axis: "x" | "y"; w: number; h: number };
  heading?: { x: number; y: number; w: number };
  cta?: { x: number; y: number; w: number };
  /** Build 57 (WS1, Gemini Phase-Invariant Carousel Matching):
   *  the heading/cta position is expressed in the box of the
   *  repeating item (slide) that carries it, not the section
   *  box — the two frames are never mixed in one comparison. */
  headingLocal?: boolean;
  ctaLocal?: boolean;
  /** Build 61 (WS2/Q6): the section's PAINTED span in
   *  page-absolute Y — box edges plus the extreme painted
   *  leaf edges. Section-box geometry alone is blind to
   *  dead space INSIDE the box (a section can paint every
   *  leaf in its top half and leave 450px of dead bottom);
   *  the flow check (flow.inter_band_dead_space) compares
   *  leaf-to-leaf gaps between adjacent sections. */
  paintSpan?: {
    boxTop: number;
    boxBottom: number;
    leafTop: number;
    leafBottom: number;
    /** Build 74 (WS3): horizontal leaf union — the
     *  layoutFrame rho/mu oracle (ruling F2). */
    leafLeft?: number;
    leafRight?: number;
  };
}

/** Build 61 (WS2/Q6): one adjacent-section flow record. */
export interface RoleBoxFlowRecord {
  beforeKey: string;
  afterKey: string;
  sourceGap: number;
  cloneGap: number;
  delta: number;
  verdict: "PASS" | "FAIL" | "UNVERIFIED";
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
    // Shared heading pick (Handoff 3A, parity-probes contract):
    // the first visible h1-h3 that is actually ON SCREEN
    // horizontally. An offscreen carousel slide's heading
    // (rect fully outside the viewport — the 854b8c46
    // negative-x case), an aria-hidden heading, or a
    // loop-clone duplicate's heading is not the section's
    // heading; the old first-visible rule anchored the whole
    // section (key + geometry) on that poisoned element.
    const hs = sec.querySelectorAll("h1,h2,h3");
    for (let i = 0; i < hs.length; i++) {
      const h = hs[i];
      if (!visible(h)) continue;
      const r = rect(h);
      if (vw > 0 && (r.right <= 0 || r.left >= vw)) continue;
      let hidden = false;
      let n = h;
      while (n && n !== sec) {
        if (n.getAttribute && n.getAttribute("aria-hidden") === "true") { hidden = true; break; }
        const cn = String((n && n.className) || "");
        // Build 56 (G-CAROUSEL): loop-clone slides of EVERY
        // carousel library (Splide's --clone token included)
        // are runtime duplicates, never the section's
        // heading — the old check named only the Swiper and
        // Slick classes, so a Splide clone's heading (sitting
        // partially off-section at the track's left edge)
        // poisoned the source pick.
        const toks = cn.split(/\s+/);
        for (let t = 0; t < toks.length; t++) {
          const tok = toks[t];
          if (tok && (tok === "swiper-slide-duplicate" || tok === "slick-cloned" || tok === "cloned" || tok.endsWith("--clone"))) { hidden = true; break; }
        }
        if (hidden) break;
        n = n.parentElement;
      }
      if (hidden) continue;
      return h;
    }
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
    let headingEl = headingOf(sec);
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
    // Build 61 (WS2/Q6): painted span — box edges and the
    // extreme painted-leaf edges, page-absolute (rects are
    // viewport-relative live, document-relative in the
    // geometry adapter where scrollY is 0; one formula).
    try {
      const sy =
        doc.defaultView && doc.defaultView.scrollY
          ? doc.defaultView.scrollY
          : 0;
      let leafTop = Infinity;
      let leafBottom = -Infinity;
      let leafLeft = Infinity;
      let leafRight = -Infinity;
      // Children-recursion, not querySelectorAll("*"):
      // the geometry adapter's selector engine has no
      // universal selector (it returned 0 there, silently
      // vacating every source-side span).
      // Build 76 (WS-B): leaf boxes are CLIPPED by their
      // overflow-clipping ancestors before they enter
      // the span. A rail's off-window slides are not
      // painted mass: unclipped, the source span of a
      // rail section measured its track extending right
      // from rest while the clone's measured its track
      // translated left — the layoutFrame mu "inversion"
      // on all four benchmark stores was the two rails'
      // rest states, not the sections' formations.
      const clipOf = (el: any): any => {
        try {
          const cs = doc.defaultView.getComputedStyle(el);
          const ox = cs.overflowX || cs.overflow || "visible";
          const oy = cs.overflowY || cs.overflow || "visible";
          const c = (v: string): boolean =>
            v === "hidden" || v === "clip" || v === "auto" || v === "scroll";
          return { x: c(ox), y: c(oy) };
        } catch (e) {
          return { x: false, y: false };
        }
      };
      const walkLeaves = (node: any, clip: any): void => {
        const kids = node.children || [];
        for (let li = 0; li < kids.length; li++) {
          const el = kids[li];
          if (el.children && el.children.length > 0) {
            const cc = clipOf(el);
            const er = rect(el);
            walkLeaves(el, {
              l: cc.x ? Math.max(clip.l, er.left) : clip.l,
              r: cc.x ? Math.min(clip.r, er.right) : clip.r,
              t: cc.y ? Math.max(clip.t, er.top) : clip.t,
              b: cc.y ? Math.min(clip.b, er.bottom) : clip.b,
            });
            continue;
          }
          if (!visible(el)) continue;
          const lr0 = rect(el);
          const l = Math.max(lr0.left, clip.l);
          const r = Math.min(lr0.right, clip.r);
          const t = Math.max(lr0.top, clip.t);
          const b = Math.min(lr0.bottom, clip.b);
          if (r - l < 4 || b - t < 4) continue;
          if (t < leafTop) leafTop = t;
          if (b > leafBottom) leafBottom = b;
          if (l < leafLeft) leafLeft = l;
          if (r > leafRight) leafRight = r;
        }
      };
      const secClip = clipOf(sec);
      walkLeaves(sec, {
        l: secClip.x ? sr.left : -Infinity,
        r: secClip.x ? sr.right : Infinity,
        t: secClip.y ? sr.top : -Infinity,
        b: secClip.y ? sr.bottom : Infinity,
      });
      if (leafTop !== Infinity) {
        rb.paintSpan = {
          boxTop: Math.round(sr.top + sy),
          boxBottom: Math.round(sr.bottom + sy),
          leafTop: Math.round(leafTop + sy),
          leafBottom: Math.round(leafBottom + sy),
          leafLeft: Math.round(leafLeft),
          leafRight: Math.round(leafRight),
        };
      }
    } catch (e) {}
    const keyFromHash = !sectionId && !!headingHash;
    const moduleId = sec.getAttribute ? sec.getAttribute("data-csp-module") : null;
    if (moduleId) rb.moduleId = moduleId;
    if (sectionId) rb.sectionId = sectionId;
    const srcSecId = sec.getAttribute
      ? sec.getAttribute("data-source-section-id")
      : null;
    if (srcSecId) rb.sourceSectionId = srcSecId;
    // App-slot signature (same list as the parity scan's
    // app-slot exclusion): the section itself or any mount
    // inside it belongs to a review/loyalty app.
    try {
      const ownSig = (String(sec.id || "") + " " + String(sec.className || "")).toLowerCase();
      if (
        /jdgm|judgeme|loox|okendo|stamped|yotpo/.test(ownSig) ||
        sec.querySelector('[class*="jdgm" i],[id*="jdgm" i],[class*="judgeme" i],[class*="loox" i],[id*="loox" i],[class*="okendo" i],[class*="stamped" i],[class*="yotpo" i],[data-app-slot]')
      ) {
        rb.appSlot = true;
      }
    } catch (e) {
      /* signature scan is best-effort */
    }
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
    // similarly-sized children. Build 57 (WS1 — Gemini's
    // Phase-Invariant Carousel Matching, laws 1+2): the count
    // is taken over the slides occupying the ACTIVE window,
    // never the raw phase the capture froze: (1) loop-clone
    // children are excluded on BOTH sides (a library clone
    // duplicates a real slide's identity; counting it double
    // counts), and (2) a child counts when the majority of
    // its width sits inside the container's CLIP box — the
    // nearest overflow-clipping ancestor (the carousel
    // viewport), falling back to the section box. A window
    // resting at any phase holds the same number of
    // majority-visible slides (the per-view count); the old
    // any-sliver-in-the-section count moved with the phase
    // (Steppillow ba0cbde4: the source's is-prev slide sat
    // fully outside the track yet inside the wide section —
    // 5 vs the clone's rested 4 for the identical slide set).
    let itemsContainer: any = null;
    let countedKids: any[] = [];
    function isLoopCloneEl(el: any): boolean {
      if (!el) return false;
      if (el.getAttribute && (el.getAttribute("aria-hidden") === "true" || el.getAttribute("data-clone") !== null && el.getAttribute("data-clone") !== "")) return true;
      const toks = String(el.className || "").split(/\s+/);
      for (let t = 0; t < toks.length; t++) {
        const tok = toks[t];
        if (tok && (tok === "cloned" || tok === "swiper-slide-duplicate" || tok === "slick-cloned" || tok.endsWith("--clone"))) return true;
      }
      return false;
    }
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
      // clip box: the container ITSELF first (a scrollable
      // list — Dawn's product__media-list runs overflow:auto
      // — clips its slides to its own box), then the nearest
      // clipping ancestor (the carousel track). Any of
      // hidden/clip/auto/scroll makes the element a window
      // its children are visible through.
      let clipR: any = sr;
      let anc: any = c;
      while (anc && anc !== sec) {
        const acs = doc.defaultView.getComputedStyle(anc);
        const clips = (v: string) => v === "hidden" || v === "clip" || v === "auto" || v === "scroll";
        if (clips(acs.overflowX) || clips(acs.overflow)) {
          clipR = rect(anc);
          break;
        }
        anc = anc.parentElement;
      }
      countedKids = [];
      for (let k = 0; k < similar.length; k++) {
        const kid = similar[k];
        if (isLoopCloneEl(kid)) continue;
        const kr = rect(kid);
        if (kr.width < 2) continue;
        const inside = Math.max(0, Math.min(kr.right, clipR.right) - Math.max(kr.left, clipR.left));
        if (inside >= kr.width * 0.5) countedKids.push(kid);
      }
      itemsContainer = c;
      const first = norm(rect(similar[0]));
      rb.items = { count: countedKids.length, axis: "x", w: first.w, h: first.h };
      break;
    }
    // heading + cta roles
    // Build 57 (WS1, law 3 — Slide-Local Role Normalization):
    // a heading that lives inside the items container belongs
    // to a slide; when the initial pick sits in an UNCOUNTED
    // slide (a loop clone or an off-window neighbour — the
    // Stepprs d62fc14a poison: the clone's pick landed on the
    // is-prev slide's heading), re-pick the first eligible
    // heading inside a COUNTED slide, and express the role in
    // that slide's own box. The window's phase then cancels:
    // identical card layouts carry their heading at identical
    // slide-local coordinates on both sides. Headings outside
    // the items container (section titles) are untouched.
    const countedHostOf = (el: any): any => {
      if (!el || !itemsContainer) return null;
      for (let k = 0; k < countedKids.length; k++) {
        if (countedKids[k] === el || (countedKids[k].contains && countedKids[k].contains(el))) return countedKids[k];
      }
      return null;
    };
    if (headingEl && itemsContainer && itemsContainer.contains(headingEl) && !countedHostOf(headingEl)) {
      let repicked: any = null;
      for (let k = 0; k < countedKids.length && !repicked; k++) {
        const hs = countedKids[k].querySelectorAll("h1,h2,h3");
        for (let j = 0; j < hs.length; j++) {
          const h = hs[j];
          if (!visible(h)) continue;
          const hr = rect(h);
          if (vw > 0 && (hr.right <= 0 || hr.left >= vw)) continue;
          repicked = h;
          break;
        }
      }
      if (repicked) {
        headingEl = repicked;
        const finalHash = hash(headingEl.textContent || "");
        if (finalHash && finalHash !== rb.headingHash) {
          rb.headingHash = finalHash;
          if (keyFromHash) rb.key = finalHash;
        }
      }
    }
    if (headingEl) {
      const host = countedHostOf(headingEl);
      if (host) {
        const hr = rect(headingEl);
        const kr = rect(host);
        rb.heading = { x: (hr.left - kr.left) / kr.width, y: (hr.top - kr.top) / kr.height, w: hr.width / kr.width };
        rb.headingLocal = true;
      } else {
        const hb = norm(rect(headingEl));
        rb.heading = { x: hb.x, y: hb.y, w: hb.w };
      }
    }
    const ctas = sec.querySelectorAll("a,button,input");
    // Primary-CTA semantics (build-36 Mục A, completed by
    // Handoff 3A's shared pick — parity-probes.ts
    // pickPrimaryConversionCta): the role is the section's
    // primary conversion action. Preference order, identical
    // on both sides: (1) a visible submit of the /cart/add
    // form or a [name="add"] control; (2) a conversion-named
    // control (add to cart / buy now); (3) the first large
    // control (legacy fallback for non-buy-box sections).
    // Excluded at every step: variant swatches, quantity
    // steppers, SIZE CHART triggers, express-checkout rails —
    // the two sides used to pick different members of this
    // population and fail the role on position alone.
    function ctaExcluded(el: any): boolean {
      const txt = String(el.textContent || "").trim();
      const label = (String((el.getAttribute && el.getAttribute("aria-label")) || "") + " " + String((el.getAttribute && el.getAttribute("name")) || "") + " " + txt).toLowerCase();
      if ((el.getAttribute && (el.getAttribute("data-color-option") || el.getAttribute("data-size-option") || el.getAttribute("data-swatch"))) || "") return true;
      if (txt === "+" || txt === "-" || txt === "−" || /quantity|increase|decrease/.test(label)) return true;
      if (/size chart|size guide/.test(label)) return true;
      if (/shop pay|paypal|apple pay|g pay/.test(label)) return true;
      let n = el;
      while (n && n !== sec) {
        const sig = (String((n.getAttribute && n.getAttribute("id")) || "") + " " + String(n.className || "")).toLowerCase();
        if (/shopify-payment-button|dynamic-checkout|swatch/.test(sig)) return true;
        n = n.parentElement;
      }
      return false;
    }
    function ctaUsable(el: any): boolean {
      if (!visible(el) || el.disabled || ctaExcluded(el)) return false;
      if (content) {
        const r = rect(el);
        const cr2 = rect(content);
        if (r.left >= cr2.left - 2 && r.right <= cr2.right + 2 && r.top >= cr2.top - 2 && r.bottom <= cr2.bottom + 2) return false;
      }
      return true;
    }
    let ctaPick: any = null;
    // Build 57 (WS3): within each preference step the pick
    // is the LARGEST qualifying control, not the first in
    // document order. A /cart/add form holds many controls
    // (quantity icons, wishlist toggles) and the first
    // empty-type button inside Steppillow's form is a 23px
    // icon at the column's top-right — first-pick made the
    // source's "primary CTA" that icon while the clone
    // (whose ATC is a text-matched anchor) picked its real
    // ATC, failing the role on position alone. "Primary"
    // is the dominant conversion control: largest area
    // wins, document order breaks ties.
    function pickLargest(qualifies: (el: any) => boolean): any {
      let best: any = null;
      let bestArea = -1;
      for (let i = 0; i < ctas.length; i++) {
        const el = ctas[i];
        if (!qualifies(el)) continue;
        const r = rect(el);
        const area = r.width * r.height;
        if (area > bestArea) { best = el; bestArea = area; }
      }
      return best;
    }
    ctaPick = pickLargest((el) => {
      if (!ctaUsable(el)) return false;
      let form: any = null;
      let n = el;
      while (n && n !== sec) {
        if (String(n.tagName || "") === "FORM" && String((n.getAttribute && n.getAttribute("action")) || "").indexOf("/cart/add") >= 0) { form = n; break; }
        n = n.parentElement;
      }
      const type = String((el.getAttribute && el.getAttribute("type")) || "").toLowerCase();
      return !!(form && (String((el.getAttribute && el.getAttribute("name")) || "") === "add" || type === "submit" || type === ""));
    });
    if (!ctaPick) {
      ctaPick = pickLargest((el) => ctaUsable(el) && String((el.getAttribute && el.getAttribute("name")) || "") === "add");
    }
    if (!ctaPick) {
      ctaPick = pickLargest((el) => ctaUsable(el) && /add to cart|buy now/i.test(String(el.textContent || "")));
    }
    if (!ctaPick) {
      for (let i = 0; i < ctas.length && !ctaPick; i++) {
        const el = ctas[i];
        if (!visible(el) || ctaExcluded(el)) continue;
        const r = rect(el);
        if (r.width * r.height < 1500) continue;
        const txt = String(el.textContent || "").trim();
        if (txt.length < 2) continue;
        if (content && r.left >= rect(content).left - 2 && r.right <= rect(content).right + 2 && r.top >= rect(content).top - 2 && r.bottom <= rect(content).bottom + 2) continue;
        ctaPick = el;
      }
    }
    if (ctaPick) {
      const host = countedHostOf(ctaPick);
      if (host) {
        const cr3 = rect(ctaPick);
        const kr2 = rect(host);
        rb.cta = { x: (cr3.left - kr2.left) / kr2.width, y: (cr3.top - kr2.top) / kr2.height, w: cr3.width / kr2.width };
        rb.ctaLocal = true;
      } else {
        const cb = norm(rect(ctaPick));
        rb.cta = { x: cb.x, y: cb.y, w: cb.w };
      }
    }
    out.push(rb);
    if (out.length >= 24) break;
  }
  return out;
}

export type RoleDiffStatus = "pass" | "fail" | "missing_clone" | "clone_only" | "unpaired";
export interface RoleDiffEntry {
  key: string;
  pairing: "hash" | "positional" | "shape";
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
export function diffRoleBoxes(sourceIn: RoleBoxSection[], cloneIn: RoleBoxSection[]): RoleDiffEntry[] {
  const entries: RoleDiffEntry[] = [];
  // Build 48 (B2, Carbon Q1 ruling 2026-12-03): the
  // comparison unit is the TOP-LEVEL SOURCE SECTION. Both
  // sides segment a page more finely than that by
  // construction (the source by its inner sections, the
  // clone by preservation fragments + archetype modules —
  // reports 137/138/140: 22 vs 11 boxes, parity_geometry
  // 0 PASS), so boxes sharing a sourceSectionId are
  // aggregated into ONE unit (union semantics: moduleAR
  // sums under the vertical-stack assumption, roles merge
  // by first carrier) BEFORE pairing. Regions themselves
  // are never merged at build time. A box without the
  // stamp stays a unit of one; a unit whose summed
  // geometry is wrong still fails moduleBox, with the
  // aggregate size named in the detail.
  const aggregateOf = new Map<RoleBoxSection, RoleBoxSection[]>();
  const mergeUnit = (members: RoleBoxSection[]): RoleBoxSection => {
    const first = members[0]!;
    const totalAR = members.reduce((sum, m) => sum + m.moduleAR, 0);
    const rebaseY = (m: RoleBoxSection, y: number): number => {
      if (totalAR <= 0) return y;
      let before = 0;
      for (const g of members) {
        if (g === m) break;
        before += g.moduleAR;
      }
      return (before + y * m.moduleAR) / totalAR;
    };
    const headingSrc = members.find((g) => g.heading);
    const ctaSrc = members.find((g) => g.cta);
    const itemHolders = members.filter((g) => g.items);
    let items = itemHolders[0]?.items;
    if (itemHolders.length >= 2 && items) {
      const axis = items.axis;
      if (itemHolders.every((g) => g.items!.axis === axis)) {
        items = {
          count: itemHolders.reduce((sum, g) => sum + g.items!.count, 0),
          axis,
          w: items.w,
          h: items.h,
        };
      }
    }
    return {
      ...first,
      headingHash: members.find((g) => g.headingHash)?.headingHash ?? first.headingHash,
      moduleAR: totalAR,
      media: members.find((g) => g.media)?.media,
      columns: members.find((g) => g.columns)?.columns,
      nav: members.find((g) => g.nav)?.nav,
      items,
      heading: headingSrc?.heading
        ? { ...headingSrc.heading, y: rebaseY(headingSrc, headingSrc.heading.y) }
        : undefined,
      cta: ctaSrc?.cta
        ? { ...ctaSrc.cta, y: rebaseY(ctaSrc, ctaSrc.cta.y) }
        : undefined,
    };
  };
  const groupBySourceSection = (list: RoleBoxSection[]): RoleBoxSection[] => {
    const byKey = new Map<string, RoleBoxSection[]>();
    for (const b of list) {
      if (!b.sourceSectionId) continue;
      const g = byKey.get(b.sourceSectionId) ?? [];
      g.push(b);
      byKey.set(b.sourceSectionId, g);
    }
    const emitted = new Set<string>();
    const out: RoleBoxSection[] = [];
    for (const b of list) {
      const k = b.sourceSectionId;
      if (!k || (byKey.get(k)?.length ?? 0) < 2) {
        out.push(b);
        continue;
      }
      if (emitted.has(k)) continue;
      emitted.add(k);
      const merged = mergeUnit(byKey.get(k)!);
      aggregateOf.set(merged, byKey.get(k)!);
      out.push(merged);
    }
    return out;
  };
  const source = groupBySourceSection(sourceIn);
  const clone = groupBySourceSection(cloneIn);
  const usedClone = new Set<number>();
  const pairs: { s: RoleBoxSection; c: RoleBoxSection; pairing: "hash" | "positional" | "shape" }[] = [];
  // Build 47 (M4d): hash pairing is MONOTONE first. The
  // vault path pairs 11 source sections against 22 clone
  // modules, and duplicate headings are common (the product
  // name heads both the buy box and a body section): the
  // old first-match scan let an early source section claim
  // a LATE clone module and a later source section claim
  // the early one — crossed pairs whose geometry diffs
  // unrelated boxes (report 137: parity_geometry 0 PASS
  // with pairing visibly wrong). Pass 1 takes only matches
  // AFTER the previously matched clone index (document
  // order is evidence); pass 2 keeps recall for genuinely
  // reordered clones by allowing any remaining match.
  let lastMatched = -1;
  const matchOne = (s: RoleBoxSection, afterIdx: number): number => {
    if (!s.headingHash) return -1;
    for (let i = afterIdx + 1; i < clone.length; i++) {
      const cand = clone[i]!;
      if (!usedClone.has(i) && cand.headingHash === s.headingHash && widthClass(cand.viewportWidth) === widthClass(s.viewportWidth)) {
        return i;
      }
    }
    return -1;
  };
  const deferred: RoleBoxSection[] = [];
  for (const s of source) {
    const found = matchOne(s, lastMatched);
    if (found >= 0) {
      usedClone.add(found);
      lastMatched = found;
      pairs.push({ s, c: clone[found]!, pairing: "hash" });
    } else {
      deferred.push(s);
    }
  }
  for (const s of deferred) {
    const found = matchOne(s, -1);
    if (found >= 0) {
      usedClone.add(found);
      pairs.push({ s, c: clone[found]!, pairing: "hash" });
    }
  }
  const unpairedSource = source.filter((s) => !pairs.some((p) => p.s === s));
  const unpairedClone = clone.filter((_, i) => !usedClone.has(i));
  // Strict 1:1 identity pairing (Handoff 3A): positional
  // guessing is allowed ONLY when both sides have the same
  // section count — with 17 clone sections against 19 source
  // sections (production), positional pairing invented pairs
  // between unrelated modules and diffed their geometry as if
  // they were counterparts. On a count mismatch the leftovers
  // stay unpaired (UNVERIFIED at the gate), never guessed.
  const posN =
    source.length === clone.length
      ? Math.min(unpairedSource.length, unpairedClone.length)
      : 0;
  for (let i = 0; i < posN; i++) {
    const us = unpairedSource[i]!;
    const uc = unpairedClone[i]!;
    if (widthClass(us.viewportWidth) !== widthClass(uc.viewportWidth)) continue;
    pairs.push({ s: us, c: uc, pairing: "positional" });
  }
  // Build 54 (B2): SHAPE-anchored leftover pairing. The
  // hash passes anchor sections whose heading text
  // survived identically; the strict positional pass
  // needs equal counts, which real clones rarely have
  // (the clone segments marquees/strips the source
  // adapter groups, and some sections' headings are
  // reworded by parameterization). The leftovers were
  // reported UNVERIFIED with no counterpart ever
  // attempted (Stepprs idx:0, 00001505, idx:8 in report
  // 173). This pass pairs a leftover source section with
  // the FIRST leftover clone section inside its MONOTONE
  // window (between the clone partners of its nearest
  // paired neighbours) whose moduleAR is within 60% —
  // a drifted counterpart still pairs (and can FAIL on
  // the predicates); an unrelated shape never does. The
  // pair is labelled "shape" so the provenance stays
  // visible in every verdict it feeds.
  const SHAPE_AR_TOLERANCE = 0.6;
  const shapePairReasons = new Map<RoleBoxSection, string>();
  {
    const cloneIndexOf = new Map<RoleBoxSection, number>();
    clone.forEach((c, i) => cloneIndexOf.set(c, i));
    const pairOf = new Map<RoleBoxSection, RoleBoxSection>();
    for (const p of pairs) pairOf.set(p.s, p.c);
    const srcOrder = new Map<RoleBoxSection, number>();
    source.forEach((s, i) => srcOrder.set(s, i));
    for (const s of unpairedSource) {
      const si = srcOrder.get(s)!;
      let lo = -1;
      let hi = clone.length;
      for (let j = si - 1; j >= 0; j--) {
        const pc = pairOf.get(source[j]!);
        if (pc) { lo = cloneIndexOf.get(pc)!; break; }
      }
      for (let j = si + 1; j < source.length; j++) {
        const pc = pairOf.get(source[j]!);
        if (pc) { hi = cloneIndexOf.get(pc)!; break; }
      }
      let windowCount = 0;
      let shapeCount = 0;
      let chosen = -1;
      for (let i = lo + 1; i < hi; i++) {
        const cand = clone[i]!;
        if (usedClone.has(i)) continue;
        windowCount++;
        if (widthClass(cand.viewportWidth) !== widthClass(s.viewportWidth)) continue;
        if (relDelta(s.moduleAR, cand.moduleAR) > SHAPE_AR_TOLERANCE) continue;
        shapeCount++;
        chosen = i;
        break;
      }
      if (chosen >= 0) {
        usedClone.add(chosen);
        pairs.push({ s, c: clone[chosen]!, pairing: "shape" });
        pairOf.set(s, clone[chosen]!);
      } else {
        shapePairReasons.set(
          s,
          windowCount === 0
            ? "no unpaired clone section inside its monotone window"
            : shapeCount === 0
              ? `${windowCount} clone candidate(s) in window, none within moduleAR tolerance 60% or same width class`
              : "no eligible clone candidate",
        );
      }
    }
  }
  // Anchoring rule (main, 2026-12-01): a module that cannot
  // be anchored on one side gets NO verdict from silence —
  // it is reported `unpaired`, which the gate surfaces as
  // UNVERIFIED, never as a pass.
  const pairedSource = new Set(pairs.map((p) => p.s));
  const pairedClone = new Set(pairs.map((p) => p.c));
  for (const s of source) {
    if (!pairedSource.has(s)) entries.push({ key: s.key, pairing: "hash", role: "module", status: "unpaired", detail: `source section has no clone counterpart to diff against (${shapePairReasons.get(s) ?? "no pairing pass anchored it"})` });
  }
  for (const c of clone) {
    if (!pairedClone.has(c)) entries.push({ key: c.key, pairing: "hash", role: "module", status: "unpaired", detail: "clone section has no source counterpart to diff against" });
  }
  const T = ROLEBOX_THRESHOLDS;
  for (const { s, c: cRaw, pairing } of pairs) {
    const c = cRaw;
    const aggN = aggregateOf.get(cRaw)?.length ?? 1;
    const aggNSrc = aggregateOf.get(s)?.length ?? 1;
    const key = s.key;
    const push = (role: string, status: RoleDiffStatus, detail: string) => entries.push({ key, pairing, role, status, detail });
    // module box
    if (relDelta(s.moduleAR, c.moduleAR) > T.moduleARDriftRel) push("moduleBox", "fail", `module H/W drift ${(relDelta(s.moduleAR, c.moduleAR) * 100).toFixed(0)}% (source ${s.moduleAR.toFixed(2)} vs clone ${c.moduleAR.toFixed(2)}${aggN > 1 ? `, aggregate of ${aggN} clone sections` : ""}${aggNSrc > 1 ? `, aggregate of ${aggNSrc} source sections` : ""})`);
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
      // Build 57 (WS1): slide-local and section-relative
      // frames are different coordinate systems — a mismatch
      // means one side's heading sits in a slide and the
      // other's does not (a structural drift), never a
      // number to average away.
      if (!!s.headingLocal !== !!c.headingLocal)
        push("heading", "fail", `heading frame mismatch: ${s.headingLocal ? "slide-local" : "section"} vs ${c.headingLocal ? "slide-local" : "section"} — one side's heading is carried by a slide, the other's is not`);
      else if (Math.abs(s.heading.y - c.heading.y) > T.controls || Math.abs(s.heading.x - c.heading.x) > T.controls)
        push("heading", "fail", `heading pos (${s.heading.x.toFixed(2)},${s.heading.y.toFixed(2)})→(${c.heading.x.toFixed(2)},${c.heading.y.toFixed(2)})${s.headingLocal ? " (slide-local)" : ""}`);
    }
    if (s.cta && !c.cta) push("primaryCta", "missing_clone", "source CTA missing in clone");
    else if (s.cta && c.cta) {
      if (!!s.ctaLocal !== !!c.ctaLocal)
        push("primaryCta", "fail", `cta frame mismatch: ${s.ctaLocal ? "slide-local" : "section"} vs ${c.ctaLocal ? "slide-local" : "section"} — one side's CTA is carried by a slide, the other's is not`);
      else if (Math.abs(s.cta.y - c.cta.y) > T.controls || Math.abs(s.cta.x - c.cta.x) > T.controls)
        push("primaryCta", "fail", `cta pos (${s.cta.x.toFixed(2)},${s.cta.y.toFixed(2)})→(${c.cta.x.toFixed(2)},${c.cta.y.toFixed(2)})${s.ctaLocal ? " (slide-local)" : ""}`);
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

/**
 * Build 53 (Carbon D): the report-persistence contract.
 * A verification report persists 100% of its module
 * verdicts — one record per source section, in page
 * order, with the module boxes on both sides — plus an
 * accounting block whose counts must reconcile EXACTLY
 * with the records. The invariant is enforced at SAVE
 * time (saveVerificationReport): a sliced or tampered
 * payload is refused as a Class A verification-plane
 * failure, never stored partial. (Presentation may stay
 * compact; storage may not.)
 */
export interface ModuleVerdictRecord {
  key: string;
  sectionId?: string;
  verdict: "PASS" | "FAIL" | "UNVERIFIED" | "EXEMPT";
  exemptReason?: string;
  /** Build 55C (Gemini Option C): for an UNVERIFIED
   *  verdict caused by a capture-evidence gap, the field
   *  the capture does not carry (e.g.
   *  "videoIntrinsicDimensions" — closed by BehaviorProbe
   *  2.1 in Build 56). */
  missingField?: string;
  /** Every failing/missing role id for this module —
   *  exhaustive, never truncated. */
  failedPredicates: string[];
  /** The module's aspect ratio + the viewport width it
   *  was measured at — the raw module geometry the probe
   *  records (it normalizes role boxes at measure time;
   *  absolute px module boxes are not retained). */
  sourceModule: { ar: number; viewportWidth: number } | null;
  cloneModule: { ar: number; viewportWidth: number } | null;
  roles: { role: string; state: string; detail: string }[];
}

export interface ReportAccounting {
  totalSourceSections: number;
  eligible: number;
  exempt: number;
  passed: number;
  failed: number;
  unverified: number;
}

/** Returns an error string when the report's accounting
 *  does not reconcile with its module verdicts; null when
 *  it reconciles — or when the report predates the
 *  contract (no verdicts carried, nothing to enforce). */
export function validateReportAccounting(report: {
  moduleVerdicts?: ModuleVerdictRecord[];
  accounting?: ReportAccounting;
}): string | null {
  const mv = report.moduleVerdicts;
  const ac = report.accounting;
  if (!mv || !ac) return null;
  if (mv.length !== ac.totalSourceSections)
    return `moduleVerdicts ${mv.length} != totalSourceSections ${ac.totalSourceSections}`;
  if (ac.eligible !== ac.passed + ac.failed + ac.unverified)
    return `eligible ${ac.eligible} != passed+failed+unverified ${ac.passed + ac.failed + ac.unverified}`;
  if (ac.eligible + ac.exempt !== ac.totalSourceSections)
    return `eligible+exempt ${ac.eligible + ac.exempt} != total ${ac.totalSourceSections}`;
  const counts = { PASS: 0, FAIL: 0, UNVERIFIED: 0, EXEMPT: 0 };
  for (const r of mv) counts[r.verdict]++;
  if (
    counts.PASS !== ac.passed ||
    counts.FAIL !== ac.failed ||
    counts.UNVERIFIED !== ac.unverified ||
    counts.EXEMPT !== ac.exempt
  )
    return `verdict tallies ${JSON.stringify(counts)} disagree with accounting ${JSON.stringify(ac)}`;
  return null;
}

// ---------------------------------------------------------------------
// Build 59 (WS1, Gemini Q1 ruling): ONE reconciled geometry
// evaluator. The formal Stage-3 report (client/verification.ts)
// and the witness CLI (scripts/verify-vault-differential.mjs)
// both call evaluateRoleBoxGeometry — same diff, same
// exemption classification, same eligibility filter
// (denominator lock), same verdict records. The measurement
// basis is locked to the capture: when the two sides'
// viewport widths differ by more than 1px the evaluation
// ABORTS (VERIFY_ABORTED: viewport_mismatch) — a harness
// defect, never a product verdict: every module reports
// UNVERIFIED and no PASS/FAIL is issued on a skewed basis
// (report 187's FeetyFirst moduleBox FAILs were exactly
// this: source boxes at 1456 vs clone boxes at 2048).
// ---------------------------------------------------------------------

export interface RoleBoxGeomEntry {
  sec?: string;
  tag: string;
  cls?: string;
  secSelf?: boolean;
  rect: [number, number, number, number];
  styles?: { display?: string; visibility?: string };
}

/** Build 55C (R6b): source-contract evidence that a section
 *  is a third-party app mount (a <product-recommendations>
 *  element, a review-app class) — moved here from
 *  verification.ts so the shared evaluator owns the whole
 *  exemption classification. */
export function sourceSectionAppSlotEvidence(
  entries: { sec?: string; tag: string; cls?: string }[],
): boolean {
  for (const e of entries) {
    if (/related-products|product-recommendations/.test(e.sec ?? ""))
      return true;
    if (e.tag === "PRODUCT-RECOMMENDATIONS") return true;
    if (
      /jdgm|loox|okendo|yotpo|shopify-app-block|app[-_]?widget/.test(
        e.cls ?? "",
      )
    )
      return true;
  }
  return false;
}

/** Build 55C (R6b, Gemini Option C semantics): is the
 *  source media frame FORMED by a <video> element — such a
 *  frame's height depends on the video's intrinsic
 *  dimensions, which the static capture does not record:
 *  the pair is UNVERIFIED_MISSING_FIELD, never a clone FAIL
 *  and never a PASS. Moved here from verification.ts. */
export function videoFormedSourceFrame(
  media: { frameW: number; frameAR: number } | null | undefined,
  secWidth: number,
  entries: { tag: string; rect: [number, number, number, number] }[],
): boolean {
  if (!media || !(secWidth > 0)) return false;
  const frameWpx = media.frameW * secWidth;
  const frameHpx = frameWpx / media.frameAR;
  if (!(frameWpx > 0) || !(frameHpx > 0)) return false;
  const frameArea = frameWpx * frameHpx;
  return entries.some((e) => {
    if (e.tag !== "VIDEO") return false;
    const area = e.rect[2] * e.rect[3];
    if (area < frameArea * 0.55) return false;
    const ar = e.rect[2] / e.rect[3];
    return Math.abs(ar - media.frameAR) / media.frameAR <= 0.15;
  });
}

export type RoleBoxExemptReason =
  | "EXEMPT_CONTINUOUS_TICKER"
  | "EXEMPT_DYNAMIC_SLOT";

export interface RoleBoxEvaluation {
  /** True when the two sides were measured on different
   *  viewport bases (>1px apart): no verdict is honest. */
  aborted: boolean;
  sourceViewportWidth: number | null;
  cloneViewportWidth: number | null;
  diffs: RoleDiffEntry[];
  exemptDiffs: RoleDiffEntry[];
  badKeys: string[];
  unpairedKeys: string[];
  missingFieldKeys: string[];
  exemptReasonOf: (d: RoleDiffEntry) => RoleBoxExemptReason | null;
  records: ModuleVerdictRecord[];
  /** Build 61 (WS2/Q6): inter-band dead-space records —
   *  separate from module records; the geometry
   *  denominator never counts them. */
  flow: RoleBoxFlowRecord[];
  accounting: ReportAccounting;
  state: "VERIFIED_PASS" | "VERIFIED_FAIL" | "UNVERIFIED" | "VERIFY_ABORTED";
  passCount: number;
  judgedBadCount: number;
}

function modalViewportWidth(boxes: RoleBoxSection[]): number | null {
  if (boxes.length === 0) return null;
  const counts = new Map<number, number>();
  for (const b of boxes) {
    if (b.viewportWidth > 0)
      counts.set(b.viewportWidth, (counts.get(b.viewportWidth) ?? 0) + 1);
  }
  let best: number | null = null;
  let bestN = 0;
  for (const [w, n] of counts) {
    if (n > bestN) {
      best = w;
      bestN = n;
    }
  }
  return best;
}

export function evaluateRoleBoxGeometry(
  srcBoxes: RoleBoxSection[],
  cloneBoxes: RoleBoxSection[],
  geomMap: RoleBoxGeomEntry[] = [],
): RoleBoxEvaluation {
  const sourceViewportWidth = modalViewportWidth(srcBoxes);
  const cloneViewportWidth = modalViewportWidth(cloneBoxes);
  const aborted =
    sourceViewportWidth !== null &&
    cloneViewportWidth !== null &&
    Math.abs(sourceViewportWidth - cloneViewportWidth) > 1;
  const noExempt = (): RoleBoxExemptReason | null => null;
  if (aborted) {
    // VERIFY_ABORTED: every module UNVERIFIED, accounting
    // still reconciles (eligible = total, all unverified).
    const records: ModuleVerdictRecord[] = srcBoxes.map((sb) => ({
      key: sb.key,
      sectionId: sb.sectionId,
      verdict: "UNVERIFIED",
      failedPredicates: [],
      sourceModule: { ar: sb.moduleAR, viewportWidth: sb.viewportWidth },
      cloneModule: null,
      roles: [],
    }));
    return {
      aborted: true,
      sourceViewportWidth,
      cloneViewportWidth,
      diffs: [],
      exemptDiffs: [],
      badKeys: [],
      unpairedKeys: [],
      missingFieldKeys: [],
      exemptReasonOf: noExempt,
      records,
      flow: [],
      accounting: {
        totalSourceSections: srcBoxes.length,
        eligible: srcBoxes.length,
        exempt: 0,
        passed: 0,
        failed: 0,
        unverified: srcBoxes.length,
      },
      state: "VERIFY_ABORTED",
      passCount: 0,
      judgedBadCount: 0,
    };
  }
  const diffs = diffRoleBoxes(srcBoxes, cloneBoxes);
  const srcByKey = new Map(srcBoxes.map((b) => [b.key, b]));
  const cloneByHash = new Map(
    cloneBoxes
      .filter((b) => b.headingHash)
      .map((b) => [b.headingHash, b] as const),
  );
  const srcIndexByKey = new Map(srcBoxes.map((b, i) => [b.key, i]));
  const geomSections = geomMap.filter(
    (e) =>
      e.secSelf &&
      e.rect[2] >= 40 &&
      e.styles?.display !== "none" &&
      e.styles?.visibility !== "hidden",
  );
  const linkedSection = (
    sb: RoleBoxSection,
  ): { secEntry: RoleBoxGeomEntry | undefined; entries: RoleBoxGeomEntry[] } => {
    const idx = srcIndexByKey.get(sb.key);
    const secEntry = idx != null ? geomSections[idx] : undefined;
    if (!secEntry?.sec) return { secEntry: undefined, entries: [] };
    return {
      secEntry,
      entries: geomMap.filter((e) => e.sec === secEntry.sec),
    };
  };
  // Build 65 (WS5): failed predicates per key, computed
  // BEFORE exemption — the narrowed EXEMPT_DYNAMIC_SLOT
  // contract needs them (below).
  const failedByKey = new Map<string, RoleDiffEntry[]>();
  for (const d of diffs) {
    if (d.status !== "fail" && d.status !== "missing_clone") continue;
    const arr = failedByKey.get(d.key);
    if (arr) arr.push(d);
    else failedByKey.set(d.key, [d]);
  }
  const exemptReasonOf = (d: RoleDiffEntry): RoleBoxExemptReason | null => {
    const s = srcByKey.get(d.key);
    if (!s) return null;
    // Build 65 (WS5): EXEMPT_DYNAMIC_SLOT narrowed to its
    // ruling contract — ALL three conditions:
    // (1) a recognised third-party app SIGNATURE on the
    // source (the measurement's appSlot flag or geometry
    // app-mount evidence) — a section NAME pattern alone
    // never exempts (the /related-products/ key path is
    // removed);
    // (2) the clone ships a placeholder AT that slot — a
    // paired clone box exists (an absent clone is a
    // missing section, not an exemption: report 221's
    // EXEMPT-with-no-counterpart);
    // (3) the module carries no failed CONTENT predicate
    // (heading) and at most 2 failed predicates in total —
    // a section failing 5 predicates is a broken clone
    // wearing an exemption label, and the exemption itself
    // fails.
    const hasSignature =
      s.appSlot === true ||
      sourceSectionAppSlotEvidence(linkedSection(s).entries);
    if (hasSignature) {
      const pairedClone =
        cloneByHash.get(s.headingHash) ??
        cloneBoxes.find((b) => b.key === d.key);
      const fails = failedByKey.get(d.key) ?? [];
      const contentFail = fails.some((f) => f.role === "heading");
      if (pairedClone && !contentFail && fails.length <= 2)
        return "EXEMPT_DYNAMIC_SLOT";
    }
    if (d.role === "repeatingItems") {
      const c = cloneByHash.get(s.headingHash);
      if (
        /ticker/.test(s.key + " " + (s.sectionId ?? "")) ||
        (c && c.moduleId === "trust_marquee")
      )
        return "EXEMPT_CONTINUOUS_TICKER";
    }
    return null;
  };
  const exemptDiffs = diffs.filter((d) => exemptReasonOf(d) !== null);
  const judged = diffs.filter((d) => exemptReasonOf(d) === null);
  const bad = judged.filter(
    (d) => d.status === "fail" || d.status === "missing_clone",
  );
  const unpaired = judged.filter((d) => d.status === "unpaired");
  const badKeySet = new Set(bad.map((d) => d.key));
  const unpairedKeys = [...new Set(unpaired.map((d) => d.key))];
  const exemptKeys = new Set(exemptDiffs.map((d) => d.key));
  const missingFieldKeySet = new Set<string>();
  for (const key of [...badKeySet]) {
    const keyBad = bad.filter((d) => d.key === key);
    if (!keyBad.some((d) => d.role === "mediaFrame")) continue;
    const sb = srcByKey.get(key);
    if (!sb) continue;
    const { secEntry, entries } = linkedSection(sb);
    if (
      secEntry &&
      videoFormedSourceFrame(sb.media, secEntry.rect[2], entries)
    ) {
      missingFieldKeySet.add(key);
      badKeySet.delete(key);
    }
  }
  const badKeys = [...badKeySet];
  const missingFieldKeys = [...missingFieldKeySet];
  const positional =
    srcBoxes.length === cloneBoxes.length ? cloneBoxes : null;
  const records: ModuleVerdictRecord[] = srcBoxes.map((sb, i) => {
    const cb =
      cloneByHash.get(sb.headingHash) ??
      (positional ? positional[i] : undefined);
    const keyDiffs = diffs.filter((d) => d.key === sb.key);
    const verdict: ModuleVerdictRecord["verdict"] = exemptKeys.has(sb.key)
      ? "EXEMPT"
      : missingFieldKeySet.has(sb.key)
        ? "UNVERIFIED"
        : badKeySet.has(sb.key)
          ? "FAIL"
          : unpairedKeys.includes(sb.key)
            ? "UNVERIFIED"
            : "PASS";
    return {
      key: sb.key,
      sectionId: sb.sectionId,
      verdict,
      ...(verdict === "EXEMPT"
        ? {
            exemptReason:
              keyDiffs
                .map((d) => exemptReasonOf(d))
                .find((r) => r !== null) ?? undefined,
          }
        : {}),
      ...(missingFieldKeySet.has(sb.key)
        ? { missingField: "videoIntrinsicDimensions" }
        : {}),
      failedPredicates: keyDiffs
        .filter((d) => d.status === "fail" || d.status === "missing_clone")
        .map((d) => d.role),
      sourceModule: { ar: sb.moduleAR, viewportWidth: sb.viewportWidth },
      cloneModule: cb
        ? { ar: cb.moduleAR, viewportWidth: cb.viewportWidth }
        : null,
      roles: keyDiffs.map((d) => ({
        role: d.role,
        state: d.status,
        detail: d.detail,
      })),
    };
  });
  const tally = { PASS: 0, FAIL: 0, UNVERIFIED: 0, EXEMPT: 0 };
  for (const r of records) tally[r.verdict]++;
  const accounting: ReportAccounting = {
    totalSourceSections: srcBoxes.length,
    eligible: srcBoxes.length - tally.EXEMPT,
    exempt: tally.EXEMPT,
    passed: tally.PASS,
    failed: tally.FAIL,
    unverified: tally.UNVERIFIED,
  };
  // Build 61 (WS2/Q6): flow.inter_band_dead_space — the
  // dead stretch after each paired section must track the
  // source's: PASS at delta <= max(64px, 25% of source
  // gap), FAIL beyond max(96px, 35%), the band between
  // stays UNVERIFIED rather than rounding either way.
  // The stretch is measured on each side's PAINTED STREAM:
  // every spanned box's [leafTop, leafBottom] merges into
  // painted intervals, and the gap after section K runs
  // from the end of the interval containing K's leafBottom
  // to the next interval's start. (The first implementation
  // paired ADJACENT PAIRED boxes; where intermediate
  // sections key differently per side — Stepprs' clone
  // generic_block vs the source's e8520c7c — its "gap"
  // spanned ~6.7k px of fully painted content and
  // false-FAILed. Stream adjacency is the quantity the
  // ruling names: leaf-to-leaf dead space, whoever paints
  // in between.)
  const flow: RoleBoxFlowRecord[] = [];
  {
    type Interval = { start: number; end: number; startKey: string };
    const intervalsOf = (boxes: RoleBoxSection[]): Interval[] => {
      const spans = boxes
        .filter((b) => b.paintSpan)
        .map((b) => ({
          start: b.paintSpan!.leafTop,
          end: b.paintSpan!.leafBottom,
          startKey: b.key,
        }))
        .sort((a, b) => a.start - b.start);
      const out: Interval[] = [];
      for (const sp of spans) {
        const last = out[out.length - 1];
        if (last && sp.start < last.end) {
          if (sp.end > last.end) last.end = sp.end;
        } else {
          out.push({ ...sp });
        }
      }
      return out;
    };
    const gapAfter = (
      boxes: RoleBoxSection[],
      intervals: Interval[],
      key: string,
    ): { gap: number; afterKey: string } | undefined => {
      const box = boxes.find((b) => b.key === key && b.paintSpan);
      if (!box) return undefined;
      const lb = box.paintSpan!.leafBottom;
      const idx = intervals.findIndex((iv) => iv.start <= lb && lb <= iv.end);
      if (idx < 0) return undefined;
      const next = intervals[idx + 1];
      if (!next) return undefined;
      return { gap: next.start - intervals[idx]!.end, afterKey: next.startKey };
    };
    const srcIntervals = intervalsOf(srcBoxes);
    const cloneIntervals = intervalsOf(cloneBoxes);
    for (let i = 0; i < srcBoxes.length; i++) {
      const sb = srcBoxes[i]!;
      if (!sb.paintSpan) continue;
      const cb =
        cloneByHash.get(sb.headingHash) ??
        (positional ? positional[i] : undefined);
      if (!cb?.paintSpan) continue;
      const sg = gapAfter(srcBoxes, srcIntervals, sb.key);
      const cg = gapAfter(cloneBoxes, cloneIntervals, cb.key);
      if (!sg || !cg) continue;
      const sourceGap = sg.gap;
      const cloneGap = cg.gap;
      const delta = cloneGap - sourceGap;
      const passLine = Math.max(64, 0.25 * Math.max(0, sourceGap));
      const failLine = Math.max(96, 0.35 * Math.max(0, sourceGap));
      flow.push({
        beforeKey: sb.key,
        afterKey: sg.afterKey,
        sourceGap: Math.round(sourceGap),
        cloneGap: Math.round(cloneGap),
        delta: Math.round(delta),
        verdict:
          delta <= passLine ? "PASS" : delta > failLine ? "FAIL" : "UNVERIFIED",
      });
    }
  }
  const judgedBadCount = bad.filter(
    (d) => !missingFieldKeySet.has(d.key),
  ).length;
  const state =
    judgedBadCount > 0
      ? "VERIFIED_FAIL"
      : unpaired.length > 0 || missingFieldKeySet.size > 0
        ? "UNVERIFIED"
        : "VERIFIED_PASS";
  const passCount = srcBoxes.filter(
    (s) =>
      !badKeySet.has(s.key) &&
      !unpairedKeys.includes(s.key) &&
      !exemptKeys.has(s.key) &&
      !missingFieldKeySet.has(s.key),
  ).length;
  return {
    aborted: false,
    sourceViewportWidth,
    cloneViewportWidth,
    diffs,
    exemptDiffs,
    badKeys,
    unpairedKeys,
    missingFieldKeys,
    exemptReasonOf,
    records,
    flow,
    accounting,
    state,
    passCount,
    judgedBadCount,
  };
}
