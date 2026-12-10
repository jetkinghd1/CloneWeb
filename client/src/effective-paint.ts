// Build 55 — visual.section_effective_paint (learning
// registry, docs/qa/checks.json executableChecks).
//
// The Build 49 probe sectionPaint answers a BOOLEAN per
// section (any one leaf painted => painted) at an opacity
// floor of 0.05, with no clipping test. The Build 54 eye
// pass showed the failure shape that slips through it: a
// section whose FAQ items sit in the DOM under a
// scroll-reveal ancestor at opacity 0.01 (Dawn/Shrine
// .scroll-trigger--offscreen) — one stray painted leaf
// flips the whole section "painted" while the section's
// real content never reaches the screen (FeetyFirst
// report 180: 6/10 sections unpainted by eye).
//
// This measure is quantitative per section: for every
// text/media LEAF node, the ancestor-chain effective
// opacity product must be >= 0.15 AND the leaf must keep
// a non-clipped visible area (its rect intersected with
// every overflow-clipping ancestor up to the section
// root). A section FAILS when fewer than 80% of its leaf
// nodes are effectively painted. Sections with no leaf
// nodes are vacuous and never fail (anti-vacuity).
//
// The function is self-contained (DOM APIs only) so it
// can be serialized into a rendered page exactly like
// measureRoleBoxes, and imported by the calibration gate.

export interface EffectivePaintLeaf {
  tag: string;
  text: string;
  effOpacity: number;
  clipped: boolean;
  painted: boolean;
}

export interface EffectivePaintSection {
  id: string;
  totalLeaves: number;
  paintedLeaves: number;
  ratio: number;
  unpainted: EffectivePaintLeaf[];
}

export const EFFECTIVE_PAINT_OPACITY_FLOOR = 0.15;
export const EFFECTIVE_PAINT_SECTION_RATIO = 0.8;

export function measureEffectivePaint(): EffectivePaintSection[] {
  const doc = document;
  const win = window;
  const stamped = doc.querySelectorAll(
    "[data-source-section-id], [data-preserved-section]",
  );
  const seen = new Set<string>();
  const roots: { id: string; el: Element }[] = [];
  for (let i = 0; i < stamped.length; i++) {
    const sel = stamped[i] as Element;
    const sid =
      sel.getAttribute("data-preserved-section") ||
      sel.getAttribute("data-source-section-id") ||
      "";
    if (!sid || seen.has(sid)) continue;
    // Topmost carrier of the id only (mirrors the probe's
    // paint-root discovery): skip elements nested inside
    // another element carrying the same id.
    let nested = false;
    let par = sel.parentElement;
    while (par) {
      const pid =
        par.getAttribute &&
        (par.getAttribute("data-preserved-section") ||
          par.getAttribute("data-source-section-id"));
      if (pid && pid === sid) {
        nested = true;
        break;
      }
      par = par.parentElement;
    }
    if (nested) continue;
    seen.add(sid);
    roots.push({ id: sid, el: sel });
  }

  const out: EffectivePaintSection[] = [];
  for (const root of roots) {
    // Build 74 (WS3/WS5, ruling F3): a root stamped
    // data-csp-overlay is a deliberate overlay whose REST
    // state is hidden-by-design (the in-flow sticky ATC
    // bar: visibility:hidden until the buy box scrolls
    // off). Its paint is a BEHAVIOUR contract, verified by
    // scroll tests, not a rest-state paint contract — the
    // same exemption family as closed dialogs/details
    // below. Counting it here made every store fail paint
    // on the bar forever.
    if (root.el.getAttribute("data-csp-overlay") === "true") continue;
    const leaves: EffectivePaintLeaf[] = [];
    const cand = root.el.querySelectorAll("*");
    for (let ci = 0; ci < cand.length; ci++) {
      const cel = cand[ci] as HTMLElement;
      const cr = cel.getBoundingClientRect();
      // Candidacy is a DOM property (a text/media leaf
      // exists), NOT a rendered-size property: a section
      // hidden wholesale (display:none on its root — the
      // FeetyFirst print-rule shape) has zero-size leaves
      // that must still COUNT, so the section fails by
      // name instead of vanishing from the measure. Real
      // area is required in the painted predicate below.
      // Non-content elements never count as leaves.
      if (
        cel.tagName === "STYLE" ||
        cel.tagName === "SCRIPT" ||
        cel.tagName === "NOSCRIPT" ||
        cel.tagName === "TEMPLATE" ||
        // Build 58 (D3): an <option> has no page box of
        // its own — it renders inside the browser's native
        // dropdown popup. Counting options as leaves made
        // every select-bearing buy box (the bundle's
        // per-pair selectors) read ~40% unpainted.
        cel.tagName === "OPTION" ||
        cel.tagName === "OPTGROUP"
      )
        continue;
      const isMedia =
        cel.tagName === "IMG" ||
        cel.tagName === "VIDEO" ||
        cel.tagName === "PICTURE" ||
        // Build 76 (WS-C): inline SVG paints (wave
        // dividers); its DOM tagName is lowercase "svg".
        cel.tagName === "svg";
      const text = String(cel.textContent || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!isMedia && text.length < 4) continue;
      if (!isMedia && cel.children && cel.children.length > 0) {
        let childText = 0;
        for (let k = 0; k < cel.children.length; k++) {
          childText += String(cel.children[k]!.textContent || "").length;
        }
        if (childText >= String(cel.textContent || "").length - 2) continue;
      }
      // Exempt leaves that are not MEANT to paint at
      // rest: inside a deliberately-closed semantic
      // widget (unopened dialog, aria-hidden subtree, a
      // closed <details> outside its <summary>) or
      // carrying the visually-hidden pattern itself
      // (Dawn's "Variant sold out or unavailable" label:
      // a <=2px absolutely-positioned clipped box). The
      // same exemption family as reveal-neutralization
      // condition (3) — a closed widget is a state, not
      // a paint defect.
      {
        let exempt = false;
        let cur0: Element | null = cel;
        while (cur0 && !exempt) {
          const tag = cur0.tagName;
          if (tag === "DIALOG" && !(cur0 as HTMLElement).hasAttribute("open")) exempt = true;
          else if (cur0.getAttribute && cur0.getAttribute("aria-hidden") === "true") exempt = true;
          else if (tag === "DETAILS" && !(cur0 as HTMLElement).hasAttribute("open")) {
            // Inside a closed details but outside its
            // summary: not meant to paint at rest.
            let inSummary = false;
            let probe: Element | null = cel;
            while (probe && probe !== cur0) {
              if (probe.tagName === "SUMMARY") {
                inSummary = true;
                break;
              }
              probe = probe.parentElement;
            }
            if (!inSummary) exempt = true;
          }
          if (cur0 === root.el) break;
          cur0 = cur0.parentElement;
        }
        if (!exempt) {
          const ownCs = win.getComputedStyle(cel);
          if (
            ownCs.position === "absolute" &&
            cr.width <= 2 &&
            cr.height <= 2 &&
            ownCs.overflow === "hidden"
          )
            exempt = true;
        }
        // Build 58 (D3): a closed disclosure panel that a
        // custom theme represents as display:none (e.g.
        // CloudSole's .ques-desc answers) is the same STATE
        // as a closed <details> — not meant to paint at
        // rest. The signature that separates a panel from a
        // wholesale-hidden section: the display:none element
        // is a proper sub-part of the section (it holds
        // <90% of the section's text) and the section
        // carries real-area content outside it (the header
        // row paints). A display:none wrapper holding ~the
        // whole section is the print-rule shape and still
        // fails by name below.
        if (!exempt) {
          let panel: Element | null = null;
          let cur3: Element | null = cel;
          while (cur3 && cur3 !== root.el) {
            if (win.getComputedStyle(cur3 as HTMLElement).display === "none") {
              panel = cur3;
              break;
            }
            cur3 = cur3.parentElement;
          }
          if (panel) {
            const secText = String(root.el.textContent || "").length;
            const panelText = String(panel.textContent || "").length;
            if (secText > 0 && panelText < secText * 0.9) {
              const outside = root.el.querySelectorAll("*");
              for (let oi = 0; oi < outside.length; oi++) {
                const oel = outside[oi] as HTMLElement;
                if (panel.contains(oel) || oel === panel) continue;
                const or2 = oel.getBoundingClientRect();
                if (or2.width >= 8 && or2.height >= 8) {
                  exempt = true;
                  break;
                }
              }
            }
          }
        }
        // Build 56 (B55-PAINT-FP, carousel half): a leaf on
        // a carousel slide that sits (nearly) wholly
        // outside its track's clip box is OFF-WINDOW by
        // design — the source clips the same leaves at
        // rest (Stepprs sec-region-67 scored 0.66-0.77 on
        // exactly this shape). The signature cannot mask
        // the B55-PAINT collapse class: a broken-rule
        // height-0 wrapper has no slide/track structure.
        // The FAQ-panel half of B55-PAINT-FP stays open —
        // its signature genuinely collides with the
        // collapse class and waits for probe-measured
        // disclosure rest state (Build 57).
        if (!exempt) {
          let slide: Element | null = null;
          let cur1: Element | null = cel;
          while (cur1 && cur1 !== root.el) {
            const toks = String(cur1.className || "").split(/\s+/);
            for (let t = 0; t < toks.length; t++) {
              if (/(^|[-_])slide($|[-_])/.test(toks[t]!) || toks[t] === "splide__slide") {
                slide = cur1;
                break;
              }
            }
            if (slide) break;
            cur1 = cur1.parentElement;
          }
          if (slide) {
            let track: Element | null = slide.parentElement;
            while (track && track !== root.el) {
              const tcs = win.getComputedStyle(track as HTMLElement);
              if (tcs.overflowX === "hidden" || tcs.overflowX === "clip" || tcs.overflow === "hidden" || tcs.overflow === "clip") break;
              track = track.parentElement;
            }
            if (track && track !== root.el) {
              const tr = (track as HTMLElement).getBoundingClientRect();
              const ix = Math.max(0, Math.min(cr.right, tr.right) - Math.max(cr.left, tr.left));
              const iy = Math.max(0, Math.min(cr.bottom, tr.bottom) - Math.max(cr.top, tr.top));
              const leafArea = Math.max(1, cr.width * cr.height);
              if ((ix * iy) / leafArea < 0.25) exempt = true;
            }
          }
        }
        if (exempt) continue;
      }
      // Ancestor chain from the leaf up to and including
      // the section root: effective opacity product,
      // visibility/display vetoes, and clipping by any
      // overflow-clipping ancestor.
      let effOpacity = 1;
      let vetoed = false;
      let clipL = cr.left;
      let clipT = cr.top;
      let clipR = cr.right;
      let clipB = cr.bottom;
      let cur: Element | null = cel;
      while (cur) {
        const cs = win.getComputedStyle(cur as Element);
        if (cs.display === "none") vetoed = true;
        if (cs.visibility === "hidden" || cs.visibility === "collapse")
          vetoed = true;
        const op = parseFloat(cs.opacity || "1");
        if (!Number.isNaN(op)) effOpacity *= op;
        if (cur !== cel) {
          const ox = cs.overflowX;
          const oy = cs.overflowY;
          if (ox === "hidden" || ox === "clip" || oy === "hidden" || oy === "clip") {
            const ar = (cur as Element).getBoundingClientRect();
            if (ox === "hidden" || ox === "clip") {
              clipL = Math.max(clipL, ar.left);
              clipR = Math.min(clipR, ar.right);
            }
            if (oy === "hidden" || oy === "clip") {
              clipT = Math.max(clipT, ar.top);
              clipB = Math.min(clipB, ar.bottom);
            }
          }
        }
        if (cur === root.el) break;
        cur = cur.parentElement;
      }
      const visibleArea = Math.max(0, clipR - clipL) * Math.max(0, clipB - clipT);
      const clipped = visibleArea <= 0;
      const hasArea = cr.width >= 8 && cr.height >= 8;
      const painted =
        !vetoed && !clipped && hasArea && effOpacity >= EFFECTIVE_PAINT_OPACITY_FLOOR;
      // Build 58 (D3): off-window ROW ITEM exemption. A
      // leaf with real area and full effective opacity
      // whose only failure is being clipped to zero
      // HORIZONTALLY by an overflow ancestor — while
      // vertically overlapping that ancestor — is a
      // carousel / scroll-row item outside its window;
      // the source clips the same items at rest. The
      // Build 56 exemption required slide-class tokens;
      // scroll-snap rows and plain-track sliders carry
      // none (FeetyFirst's testimonial row, CloudSole's
      // FBW slider at 380px). The collapse class cannot
      // match: squeezed leaves sit INSIDE their container
      // (never fully outside it), and height-0 wrappers
      // fail hasArea first.
      if (!painted && clipped && !vetoed && hasArea && effOpacity >= EFFECTIVE_PAINT_OPACITY_FLOOR) {
        let rowItem = false;
        let cur4: Element | null = cel.parentElement;
        // The window clipper may sit ABOVE the section
        // root (the preserved-scope wrapper clips every
        // section to the page column) — allow a bounded
        // climb past the root; the veto walk above stays
        // root-bounded by design.
        let aboveRoot = 0;
        while (cur4 && !rowItem) {
          const cs4 = win.getComputedStyle(cur4 as HTMLElement);
          if (cs4.overflowX === "hidden" || cs4.overflowX === "clip" || cs4.overflow === "hidden" || cs4.overflow === "clip") {
            const ar4 = (cur4 as HTMLElement).getBoundingClientRect();
            const outsideX = cr.right <= ar4.left || cr.left >= ar4.right;
            const overlapY = cr.bottom > ar4.top && cr.top < ar4.bottom;
            if (outsideX && overlapY) rowItem = true;
          }
          if (cur4 === root.el) aboveRoot++;
          else if (aboveRoot > 0) aboveRoot++;
          if (aboveRoot > 3) break;
          cur4 = cur4.parentElement;
        }
        if (rowItem) continue;
      }
      leaves.push({
        tag: cel.tagName.toLowerCase(),
        text: text.slice(0, 48),
        effOpacity: Math.round(effOpacity * 1000) / 1000,
        clipped,
        painted,
      });
    }
    const paintedLeaves = leaves.filter((l) => l.painted).length;
    out.push({
      id: root.id,
      totalLeaves: leaves.length,
      paintedLeaves,
      ratio: leaves.length === 0 ? 1 : paintedLeaves / leaves.length,
      unpainted: leaves.filter((l) => !l.painted).slice(0, 6),
    });
  }
  return out;
}

// Verdict: the sections that fail the 80% rule (sections
// with no leaves are vacuous and never appear here).
export function effectivePaintFailures(
  sections: EffectivePaintSection[],
): EffectivePaintSection[] {
  return sections.filter(
    (s) => s.totalLeaves > 0 && s.ratio < EFFECTIVE_PAINT_SECTION_RATIO,
  );
}
