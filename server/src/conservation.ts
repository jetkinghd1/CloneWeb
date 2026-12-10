// Build 64 (WS1b — Gemini consolidated ruling Q-B): the
// CaptureConservationManifest -> DraftConservationLedger.
//
// The stamp-69 lesson: modules the source page provably had
// (Steppillow's countdown, CloudSole's marquee) vanished
// from fresh drafts and NO gate owned the loss — parity only
// found it later, at runtime, on the served package. The
// conservation law moves the verdict to draft-build time:
// a manifest is derived at Phase 0 from the RAW capture
// (before routing, before Stage-0 hygiene — the stripper
// must never be able to erase the evidence that a unit
// existed), and every unit must be dispositioned in the
// draft as EMITTED (with the construct that carries it) or
// EXEMPT_CONTRACT (with a reason). Anything else is
// DROPPED, and DROPPED is a hard ConservationError at draft
// build — parity at Stage 3 stays a runtime witness, never
// the first place a loss is discovered.
//
// Structural signatures only (Oracle rule): no store names,
// no brand strings, no class-hash fingerprints of any
// sample page.

import type { FormDraft, VaultPayload } from "./actions";

export interface ConservationUnit {
  /** Stable id: the capability/landmark kind. */
  id: string;
  kind: "landmark" | "capability";
  label: string;
  /** What in the raw capture proves the unit exists. */
  evidence: string;
  /** WHICH evidence channels agreed on this unit (Main's
   *  formalization condition, Build 64): the ledger records
   *  the agreement it actually measured — e.g. the
   *  Steppillow countdown's two sources are the companion
   *  text cluster + timer text in the geometry map, NOT an
   *  observed tick (its observedTick was false). */
  sources: string[];
}

export interface ConservationEntry extends ConservationUnit {
  disposition: "EMITTED" | "EXEMPT_CONTRACT" | "DROPPED" | "UNRESOLVED";
  /** The draft construct carrying the unit, or the exemption
   *  reason, or why nothing carries it. */
  detail: string;
  /** Build 77 (hotfix, Gemini ruling 2026-12-10): the
   *  structured reason when disposition is UNRESOLVED —
   *  INSUFFICIENT_ITEMS / MISSING_MEDIA_OR_TIMING /
   *  UNANCHORED_FRAGMENT. Sufficiency is judged on the RAW
   *  manifest witness (see evaluateCapabilitySufficiency):
   *  a capture whose raw witness carries renderable items
   *  can never hide behind UNRESOLVED — it EMITS or it
   *  DROPPED-hard-fails. */
  reason?: string;
}

export class ConservationError extends Error {
  dropped: string[];
  constructor(dropped: string[]) {
    super(
      `${dropped.length} captured unit(s) DROPPED from the draft: ${dropped.join(", ")}`,
    );
    this.name = "ConservationError";
    this.dropped = dropped;
  }
}

const TIMER_TEXT =
  /\b\d{1,2}:\d{2}(?::\d{2})?\b|\b\d+\s*(?:HRS?|MINS?|SECS?|DAYS?)\b/i;
/** A bare-number delta ("58" -> "57") is a clock/counter
 *  leaf changing, never marquee motion. */
const BARE_NUMBER = /^\d{1,4}$/;

/** Build 77 (hotfix): the wider timer vocabulary the
 *  SUFFICIENCY judge uses — a seconds leaf in another
 *  locale ("33 SEG") is still a timer leaf, never a
 *  marquee message; and a number + short unit word
 *  ("33 SEG", "12 MIN") is a timer leaf whatever the
 *  unit's language. */
const TIMERISH =
  /\b\d{1,2}:\d{2}(?::\d{2})?\b|\b\d+\s*(?:HRS?|MINS?|SECS?|SEGS?|DAYS?|HORAS?)\b/i;
const NUMBER_UNIT_LEAF = /^\d{1,4}\s*[A-Za-zÀ-ÿ]{1,6}$/;

function isMarqueeMessage(text: string): boolean {
  const t = text.trim();
  return (
    t.length >= 4 &&
    /[A-Za-zÀ-ÿ]/.test(t) &&
    !TIMERISH.test(t) &&
    !NUMBER_UNIT_LEAF.test(t) &&
    !BARE_NUMBER.test(t)
  );
}

/** Build 77: the geometry-track witness — a wide, short
 *  measured parent whose children TILE horizontally and
 *  REPEAT their texts (the loop copies every seamless
 *  marquee ships). Pure structure: no class names, no
 *  page vocabulary. Returns the distinct item texts in
 *  document order. */
export function geometryTrackItems(
  map: GeoLike[],
): { items: string[]; parentNid: number | null } {
  const byParent = new Map<number, GeoLike[]>();
  for (const e of map) {
    if (typeof e.parentNid !== "number") continue;
    const arr = byParent.get(e.parentNid) ?? [];
    arr.push(e);
    byParent.set(e.parentNid, arr);
  }
  const byNid = new Map<number, GeoLike>();
  for (const e of map) if (typeof e.nid === "number") byNid.set(e.nid, e);
  for (const [parentNid, kids] of byParent) {
    const parent = byNid.get(parentNid);
    const rect = parent?.rect;
    if (!rect || (rect[2] ?? 0) < 600 || (rect[3] ?? 0) <= 0 || (rect[3] ?? 0) > 160)
      continue;
    const texts = kids
      .map((k) => (k.text ?? "").trim())
      .filter((t) => t.length >= 3 && t.length <= 120);
    if (texts.length < 4) continue;
    const counts = new Map<string, number>();
    for (const t of texts) counts.set(t, (counts.get(t) ?? 0) + 1);
    const distinct = [...counts.keys()];
    const hasLoopCopy = [...counts.values()].some((c) => c >= 2);
    if (distinct.length >= 2 && hasLoopCopy) {
      return { items: distinct.slice(0, 8), parentNid };
    }
  }
  return { items: [], parentNid: null };
}

/** Build 77: every marquee item the RAW capture witness
 *  carries, across all channels, with its grounding. The
 *  sufficiency judge and the assembler's synthesis both
 *  read THIS — the extractor cannot relabel its way out:
 *  items present here force emission or a hard fail. */
export function marqueeWitnessItems(payload: VaultPayload): {
  items: string[];
  grounded: boolean;
  channels: string[];
} {
  const channels: string[] = [];
  // Channel 1: the companion's observed strips (live
  // observation IS the grounding).
  const observed: string[] = [];
  for (const s of payload.marqueeStrips ?? []) {
    for (const part of s.split("•")) {
      const t = part.trim();
      if (t && !observed.includes(t)) observed.push(t);
    }
  }
  if (observed.length > 0) channels.push("companion_manifest");
  if (observed.length >= 2) {
    return { items: observed.slice(0, 8), grounded: true, channels };
  }
  // Channel 2: the geometry track (grounded by the
  // parent's measured box).
  const map = (payload.elementGeometryMap ?? []) as GeoLike[];
  const track = geometryTrackItems(map);
  if (track.items.length > 0) channels.push("geometry_track");
  if (track.items.length >= 2) {
    return { items: track.items, grounded: true, channels };
  }
  // Channel 3: tick rotation — one node cycling REAL
  // messages (timer leaves are not messages).
  const ticks = (payload.tickDeltas ?? []) as (TickLike & { nid?: number })[];
  const byNode = new Map<number, Set<string>>();
  for (const d of ticks) {
    if (typeof d.nid !== "number") continue;
    for (const t of [d.t0 ?? "", d.t1 ?? ""]) {
      if (!isMarqueeMessage(t)) continue;
      const set = byNode.get(d.nid) ?? new Set<string>();
      set.add(t.trim());
      byNode.set(d.nid, set);
    }
  }
  for (const [nid, set] of byNode) {
    if (set.size < 2) continue;
    channels.push("tick_rotation");
    const node = map.find((e) => e.nid === nid);
    const grounded = !!node?.rect && (node.rect[2] ?? 0) > 0;
    return { items: [...set].slice(0, 8), grounded, channels };
  }
  // No channel produced a renderable item set: report
  // whatever partial items exist (for the reason text).
  return {
    items: observed.length > 0 ? observed : track.items,
    grounded: false,
    channels,
  };
}

export type UnresolvedReason =
  | "INSUFFICIENT_ITEMS"
  | "MISSING_MEDIA_OR_TIMING"
  | "UNANCHORED_FRAGMENT";

/** Build 77 (Gemini ruling Q1): is the RAW witness for
 *  this capability unit sufficient to demand emission?
 *  Sufficient = grounded (a measured box or a bound
 *  anchor) AND a renderable payload (marquee: >=2 items;
 *  countdown: a readable timing; video: a media source
 *  or poster). */
export function evaluateCapabilitySufficiency(
  payload: VaultPayload,
  unitId: string,
): { sufficient: boolean; reason?: UnresolvedReason } {
  if (unitId === "capability_marquee") {
    const w = marqueeWitnessItems(payload);
    if (w.items.length < 2) {
      return { sufficient: false, reason: "INSUFFICIENT_ITEMS" };
    }
    if (!w.grounded) {
      return { sufficient: false, reason: "UNANCHORED_FRAGMENT" };
    }
    return { sufficient: true };
  }
  if (unitId === "capability_countdown") {
    const cd = payload.countdown;
    const readings = [cd?.textAt0 ?? "", cd?.textAt1200 ?? ""];
    if (readings.some((r) => TIMERISH.test(r))) return { sufficient: true };
    const markupText = (payload.renderedHtml ?? "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ");
    if (TIMERISH.test(markupText)) return { sufficient: true };
    const map = (payload.elementGeometryMap ?? []) as GeoLike[];
    if (map.some((e) => TIMERISH.test((e.text ?? "").trim()) && (e.text ?? "").trim().length <= 48))
      return { sufficient: true };
    return { sufficient: false, reason: "MISSING_MEDIA_OR_TIMING" };
  }
  if (unitId === "capability_video") {
    const vids = (payload.videos ?? []) as { src?: string; poster?: string }[];
    if (vids.some((v) => (v.src ?? "").trim() || (v.poster ?? "").trim()))
      return { sufficient: true };
    const map = (payload.elementGeometryMap ?? []) as GeoLike[];
    if (map.some((e) => e.tag === "VIDEO" && (e.src ?? "").trim()))
      return { sufficient: true };
    return { sufficient: false, reason: "MISSING_MEDIA_OR_TIMING" };
  }
  return { sufficient: true };
}

/** The payload's geometry/tick arrays are untyped at the
 *  Vault boundary; the manifest reads only these fields. */
interface GeoLike {
  nid?: number;
  parentNid?: number;
  tag?: string;
  cls?: string;
  sec?: string;
  text?: string;
  src?: string;
  rect?: number[] | null;
  styles?: { position?: string };
}
interface TickLike {
  t0?: string;
  t1?: string;
}

function footerLandmarkIn(html: string): boolean {
  if (/<footer\b/i.test(html)) return true;
  if (/role="contentinfo"/i.test(html)) return true;
  if (
    /<(?:section|div|footer)\b[^>]*(?:id|class)="[^"]*footer/i.test(html) &&
    /<\/main>/i.test(html)
  )
    return true;
  // Build 74 (WS4, ruling F8): the terminal-legal shape —
  // no footer tag at all, just a bottom block carrying
  // legal signals (a © line plus >=2 legal link labels)
  // after </main>. The witness is the legal cluster's
  // position in the terminal zone, not a tag name.
  const mainEnd = html.lastIndexOf("</main>");
  const tail = mainEnd >= 0 ? html.slice(mainEnd) : html.slice(-20000);
  const tailText = tail
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ");
  const legalLabels = new Set<string>();
  for (const a of tailText.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
    const t = (a[1] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (
      /privacy|terms|refund|impressum|datenschutz|widerruf/i.test(t) &&
      t.length <= 60
    )
      legalLabels.add(t.toLowerCase());
  }
  return /©\s*\d{4}/.test(tailText) && legalLabels.size >= 2;
}

/** Phase 0: derive the manifest from the RAW payload —
 *  call BEFORE any hygiene/routing touches the capture. */
export function buildConservationManifest(
  payload: VaultPayload,
): ConservationUnit[] {
  const units: ConservationUnit[] = [];
  const html = payload.renderedHtml ?? "";
  const map = (payload.elementGeometryMap ?? []) as GeoLike[];
  const ticks = (payload.tickDeltas ?? []) as TickLike[];
  // Landmark evidence reads BODY MARKUP only — script and
  // style text is not a landmark (an announcement-bar app's
  // script mentioning "announcement" proved nothing about
  // the painted page; the CloudSole readout caught this).
  const markupOnly = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");
  if (/announcement/i.test(markupOnly)) {
    units.push({
      id: "landmark_announcement",
      kind: "landmark",
      label: "Announcement bar",
      evidence: "announcement-named region in the captured HTML",
      sources: ["html_markup"],
    });
  }
  if (/<main\b/i.test(html)) {
    units.push({
      id: "landmark_main",
      kind: "landmark",
      label: "Main region",
      evidence: "<main> in the captured HTML",
      sources: ["html_markup"],
    });
  }
  if (footerLandmarkIn(html)) {
    units.push({
      id: "landmark_footer",
      kind: "landmark",
      label: "Footer",
      evidence: "footer landmark in the captured HTML",
      sources: ["html_markup"],
    });
  }
  // Countdown — TWO-SOURCE agreement (ruling Q-B), with
  // every channel VALIDATED (Build 64 EXIT adjudication,
  // measured on the pinned captures + the manifest-derived
  // CloudSole payload):
  // - companion_cluster counts only when an observed
  //   reading is itself timer-shaped (short + timer text).
  //   Two real payloads carried a cluster whose textAt0 is
  //   serialized product JSON — garbage the old rule
  //   trusted on presence alone.
  // - geometry_timer_text counts only a SHORT LEAF
  //   (<=48 chars) carrying a colon time or an HRS/MINS/
  //   SECS unit. The old any-length TIMER_TEXT matched
  //   "30-Day Trial" marketing copy (DAYS branch) inside
  //   60-120-char section texts on three captures.
  // - tick_delta: a tick whose t0 is a short timer leaf
  //   and whose value changed.
  // - html_timer_text: timer-shaped leaf text or a
  //   <countdown-timer> element in the markup. This is
  //   Steppillow's true second source (its drawer timer
  //   element) — the geometry channel never carried it
  //   (the drawer is unpainted); an earlier readout
  //   misattributed it to geometry "90 Days" copy.
  // The unit fires when >=2 validated sources agree, and
  // records exactly which ones did.
  const TIMER_LEAF =
    /\d{1,2}:\d{2}|\b\d+\s*(?:HRS?|MINS?|SECS?)\b/i;
  const cd = payload.countdown;
  const cdSources: string[] = [];
  if (cd?.present) {
    const reading = (cd.textAt0 ?? "").trim();
    const reading2 = (cd.textAt1200 ?? "").trim();
    if (
      (reading.length > 0 && reading.length <= 40 && TIMER_TEXT.test(reading)) ||
      (reading2.length > 0 && reading2.length <= 40 && TIMER_TEXT.test(reading2))
    ) {
      cdSources.push("companion_cluster");
    }
  }
  if (
    map.some((e) => {
      const t = (e.text ?? "").trim();
      return t.length > 0 && t.length <= 48 && TIMER_LEAF.test(t);
    })
  ) {
    cdSources.push("geometry_timer_text");
  }
  if (
    ticks.some((d) => {
      const t = (d.t0 ?? "").trim();
      return t.length > 0 && t.length <= 40 && TIMER_LEAF.test(t) && d.t0 !== d.t1;
    })
  ) {
    cdSources.push("tick_delta");
  }
  if (
    /<countdown-timer/i.test(markupOnly) ||
    TIMER_LEAF.test(markupOnly.replace(/<[^>]+>/g, " "))
  ) {
    cdSources.push("html_timer_text");
  }
  if (cdSources.length >= 2) {
    units.push({
      id: "capability_countdown",
      kind: "capability",
      label: "Countdown timer",
      evidence: `countdown evidence agrees across ${cdSources.length} validated sources`,
      sources: cdSources,
    });
  }
  // Marquee — t0/t1 motion: a node whose text CHANGED
  // between the two capture instants without being a
  // timer (ruling Q-B: marquee = t0/t1 motion). Both
  // readings must be non-empty: an empty -> text delta is
  // lazy content APPEARING, not motion (review counts
  // popping in produced a false marquee unit on a real
  // capture). The companion's own strip observation
  // (payload.marqueeStrips, merged from its manifest) is
  // the second evidence channel — app-injected strips
  // leave neither markup nor geometry.
  const motion = ticks.filter(
    (d) =>
      (d.t0 ?? "").trim().length > 0 &&
      (d.t1 ?? "").trim().length > 0 &&
      d.t0 !== d.t1 &&
      !TIMER_TEXT.test(d.t0 ?? "") &&
      !(
        BARE_NUMBER.test((d.t0 ?? "").trim()) &&
        BARE_NUMBER.test((d.t1 ?? "").trim())
      ),
  );
  const observedStrips = (payload.marqueeStrips ?? []).filter(
    (s) => s.trim().length > 0,
  );
  // Build 77: the geometry-track witness — a marquee in
  // a custom wrapper outside every class vocabulary still
  // paints a wide track of repeating item children in the
  // geometry map (ruling Q2 iii).
  const geoTrack = geometryTrackItems(map);
  if (motion.length > 0 || observedStrips.length > 0 || geoTrack.items.length >= 2) {
    units.push({
      id: "capability_marquee",
      kind: "capability",
      label: "Marquee / rotating strip",
      evidence: [
        motion.length > 0
          ? `${motion.length} node(s) with t0/t1 text motion`
          : "",
        observedStrips.length > 0
          ? `${observedStrips.length} companion-observed strip(s)`
          : "",
        geoTrack.items.length >= 2
          ? `geometry track with ${geoTrack.items.length} distinct repeating item(s)`
          : "",
      ]
        .filter(Boolean)
        .join(" + "),
      sources: [
        ...(motion.length > 0 ? ["tick_motion"] : []),
        ...(observedStrips.length > 0 ? ["companion_manifest"] : []),
        ...(geoTrack.items.length >= 2 ? ["geometry_track"] : []),
      ],
    });
  }
  // Video — a painted frame: a VIDEO geometry entry with a
  // real painted box (>=48px on both axes, ruling Q-B), or
  // the BehaviorProbe's measured video dimensions.
  const paintedVideos = map.filter(
    (e) =>
      e.tag === "VIDEO" &&
      e.rect &&
      (e.rect[2] ?? 0) >= 48 &&
      (e.rect[3] ?? 0) >= 48,
  );
  const probeVideos = (payload.behaviorProbe?.videoDims ?? []).filter(
    (v) => v.w >= 48 && v.h >= 48,
  );
  if (paintedVideos.length > 0 || probeVideos.length > 0) {
    units.push({
      id: "capability_video",
      kind: "capability",
      label: "Painted video",
      evidence: `${paintedVideos.length} VIDEO element(s) painted >=48px in geometry, ${probeVideos.length} in the behavior probe`,
      sources: [
        ...(paintedVideos.length > 0 ? ["geometry"] : []),
        ...(probeVideos.length > 0 ? ["behavior_probe"] : []),
      ],
    });
  }
  // Dialog trigger — a trigger in the page whose target
  // body EXISTS in the same captured HTML. Trigger shapes:
  // a modal-opener-style data-modal="#Id" reference, an
  // aria-haspopup="dialog" control, or aria-controls /
  // data-target pointing at an existing id. Body shapes:
  // a <dialog>, a role="dialog" element, or a modal-named
  // element (e.g. a <modal-dialog> custom element) that
  // carries or contains the dialog content. A trigger
  // whose body the source itself does not carry is not a
  // unit.
  const bodyOpenById = new Map<string, string>();
  for (const m of html.matchAll(/<([a-z0-9-]+)\b[^>]*>/gi)) {
    const tag = (m[1] ?? "").toLowerCase();
    const open = m[0];
    const id = /\bid="([^"]+)"/i.exec(open)?.[1];
    if (!id) continue;
    if (
      tag === "dialog" ||
      /role="dialog"/i.test(open) ||
      /modal/i.test(tag) ||
      /modal/i.test(open)
    ) {
      bodyOpenById.set(id, open);
    }
  }
  // A referenced pair counts only when it is a CONTENT
  // dialog (the ruling's buy-box dialog: size guides and
  // their kin). The media-gallery lightbox is a GALLERY
  // capability, not this unit: its body is a media modal
  // and its triggers carry data-media-id — both shapes are
  // excluded structurally. A bare aria-haspopup with no
  // explicit reference proves nothing either (add-to-cart
  // and search buttons carry it too, pointing at chrome
  // drawers this pipeline deliberately prunes).
  const isContentDialog = (id: string): boolean => {
    const open = bodyOpenById.get(id);
    if (!open) return false;
    return !/media-modal/i.test(open);
  };
  // Main's formalization (Build 64): the unit is a trigger
  // INSIDE the buy-box root pointing at a dialog body. The
  // raw page carries 65-146 dialog-shaped hits (drawers,
  // search, review modals) — none of those is this unit.
  // The buy-box root = the shopify-section wrapper holding
  // the product form (fallback: a window around the form).
  // Bodies resolve page-wide: the size-chart body lives
  // OUTSIDE the section (the WS2 injection case).
  const buyBoxSlice = ((): string => {
    const formAt = html.search(/product-form|\/cart\/add/i);
    if (formAt < 0) return "";
    const secRe = /<div[^>]*\bid="shopify-section-[^"]*"[^>]*>/gi;
    let start = -1;
    let end = html.length;
    let m: RegExpExecArray | null;
    while ((m = secRe.exec(html))) {
      if (m.index <= formAt) start = m.index;
      else {
        end = m.index;
        break;
      }
    }
    if (start < 0) {
      return html.slice(
        Math.max(0, formAt - 12000),
        Math.min(html.length, formAt + 12000),
      );
    }
    return html.slice(start, end);
  })();
  let dialogTarget = "";
  if (buyBoxSlice) {
    for (const m of buyBoxSlice.matchAll(
      /<([a-z0-9-]+)\b[^>]*\bdata-modal="#([A-Za-z0-9_-]+)"[^>]*>/gi,
    )) {
      if (m[2] && isContentDialog(m[2]) && !/data-media-id/i.test(m[0])) {
        dialogTarget = m[2];
        break;
      }
    }
    if (!dialogTarget) {
      for (const m of buyBoxSlice.matchAll(/<[a-z0-9-]+\b[^>]*>/gi)) {
        const open = m[0];
        if (!/aria-haspopup="dialog"/i.test(open)) continue;
        if (/data-media-id/i.test(open)) continue;
        const ref =
          /(?:aria-controls|data-target|data-modal-target)="#?([A-Za-z0-9_-]+)"/i.exec(
            open,
          );
        if (ref?.[1] && isContentDialog(ref[1])) {
          dialogTarget = ref[1];
          break;
        }
      }
    }
  }
  if (dialogTarget) {
    units.push({
      id: "capability_dialog_trigger",
      kind: "capability",
      label: "Dialog trigger with a body",
      evidence: `buy-box trigger references dialog body #${dialogTarget} present in the capture`,
      sources: ["buy_box_trigger", "dialog_body"],
    });
  }
  // Sticky ATC — a fixed/sticky measured element carrying
  // purchase-action text (geometry evidence), or the
  // BehaviorProbe's sticky element observation. The probe
  // channel is VALIDATED (Build 64 EXIT adjudication): the
  // manifest-derived CloudSole payload's probe "sticky"
  // record is the product MEDIA MODAL — position:fixed,
  // visibility:hidden, opacity 0. A hidden modal is not a
  // sticky bar: the record counts only when it is VISIBLE
  // at rest (or after scroll) and is not a modal/dialog
  // element by tag or class.
  const stickyAtc = map.filter(
    (e) =>
      (e.styles?.position === "fixed" || e.styles?.position === "sticky") &&
      /add to cart|buy now/i.test(e.text ?? ""),
  );
  const probeStickyRaw = payload.behaviorProbe?.sticky ?? null;
  const probeSticky = ((): boolean => {
    if (!probeStickyRaw) return false;
    const rec = probeStickyRaw as unknown as {
      tag?: string;
      cls?: string;
      atRest?: { display?: string; visibility?: string; opacity?: string };
      afterScroll?: { display?: string; visibility?: string; opacity?: string };
    };
    if (/modal|dialog/i.test(`${rec.tag ?? ""} ${rec.cls ?? ""}`)) return false;
    const vis = (s?: { display?: string; visibility?: string; opacity?: string }) =>
      !!s &&
      s.display !== "none" &&
      s.visibility !== "hidden" &&
      Number.parseFloat(s.opacity ?? "1") > 0;
    return vis(rec.atRest) || vis(rec.afterScroll);
  })();
  if (stickyAtc.length > 0 || probeSticky) {
    units.push({
      id: "capability_sticky_atc",
      kind: "capability",
      label: "Sticky add-to-cart bar",
      evidence: `${stickyAtc.length} fixed/sticky purchase element(s) in geometry${probeSticky ? ", visible sticky element in the behavior probe" : ""}`,
      sources: [
        ...(stickyAtc.length > 0 ? ["geometry"] : []),
        ...(probeSticky ? ["behavior_probe"] : []),
      ],
    });
  }
  return units;
}

function draftCarriesFooter(draft: FormDraft): boolean {
  if ((draft.footerColumns ?? []).length > 0) return true;
  if ((draft.footerNewsletter ?? "").trim()) return true;
  // Build 74 (WS4, ruling F8): a legal-only footer (0
  // columns) carries the construct through its legal line.
  if (((draft as { footerLegalText?: string }).footerLegalText ?? "").trim())
    return true;
  if ((draft.detectedSections ?? []).includes("footer")) return true;
  return (draft.preservedSections ?? []).some((s) =>
    /footer/i.test(
      `${s.sourceSectionId ?? ""} ${s.label ?? ""} ${s.regionId ?? ""}`,
    ),
  );
}

/** Disposition every manifest unit against a built draft.
 *  Build 77: when the RAW payload is supplied, a capability
 *  unit (marquee / countdown / video) that the draft did
 *  not emit is adjudicated by witness sufficiency first —
 *  insufficient witness → UNRESOLVED + structured reason
 *  (no hard fail, no fabricated construct); sufficient
 *  witness → DROPPED keeps its teeth. Without a payload
 *  (legacy stored-draft evaluation) DROPPED semantics are
 *  unchanged. */
export function evaluateConservationLedger(
  units: ConservationUnit[],
  draft: FormDraft,
  payload?: VaultPayload,
): ConservationEntry[] {
  const detected = draft.detectedSections ?? [];
  const adjudicate = (
    unit: ConservationUnit,
    detail: string,
  ): ConservationEntry => {
    if (
      payload &&
      (unit.id === "capability_marquee" ||
        unit.id === "capability_countdown" ||
        unit.id === "capability_video")
    ) {
      const s = evaluateCapabilitySufficiency(payload, unit.id);
      if (!s.sufficient) {
        return {
          ...unit,
          disposition: "UNRESOLVED",
          reason: s.reason,
          detail: `UNRESOLVED ${s.reason}: ${detail} — the raw capture witness is insufficient to demand emission`,
        };
      }
    }
    return { ...unit, disposition: "DROPPED", detail };
  };
  return units.map((u): ConservationEntry => {
    const base = { ...u };
    switch (u.id) {
      case "landmark_main":
        return {
          ...base,
          disposition: "EMITTED",
          detail: "the draft assembles the product main region",
        };
      case "landmark_announcement":
        if (
          detected.includes("promo_banner") ||
          (draft.marqueeItems ?? []).length > 0 ||
          (draft.promoImage ?? "").trim() ||
          (draft.preservedSections ?? []).some((s) =>
            /announcement/i.test(s.sourceSectionId ?? ""),
          )
        ) {
          return {
            ...base,
            disposition: "EMITTED",
            detail: "announcement marquee / promo banner construct",
          };
        }
        return {
          ...base,
          disposition: "DROPPED",
          detail: "no promo/announcement construct in the draft",
        };
      case "landmark_footer":
        return draftCarriesFooter(draft)
          ? {
              ...base,
              disposition: "EMITTED",
              detail: "footer construct in the draft",
            }
          : {
              ...base,
              disposition: "DROPPED",
              detail: "no footer construct in the draft",
            };
      case "capability_countdown":
        return (draft.countdownRenderTier ?? 0) > 0 ||
          (draft.countdownUnits ?? []).length > 0
          ? {
              ...base,
              disposition: "EMITTED",
              detail: `countdown construct (tier ${draft.countdownRenderTier ?? 0})`,
            }
          : adjudicate(
              u,
              "countdown detected in the capture but no countdown construct in the draft",
            );
      case "capability_marquee":
        return detected.includes("trust_marquee") ||
          (draft.trustItems ?? []).length > 0 ||
          (draft.marqueeItems ?? []).length > 0
          ? {
              ...base,
              disposition: "EMITTED",
              detail: "marquee construct / trust strip in the draft",
            }
          : adjudicate(
              u,
              "marquee motion in the capture but no marquee construct in the draft",
            );
      case "capability_video": {
        const slotVideo = (draft.preservedSections ?? []).some((s) =>
          (s.mediaSlots ?? []).some((m) => m.kind === "video"),
        );
        const fieldVideo =
          detected.includes("intro") || detected.includes("ugc");
        return slotVideo || fieldVideo
          ? {
              ...base,
              disposition: "EMITTED",
              detail: slotVideo
                ? "video media slot in a preserved section"
                : "video-bearing construct detected",
            }
          : adjudicate(
              u,
              "painted video in the capture but no video construct in the draft",
            );
      }
      case "capability_dialog_trigger": {
        const chartBody =
          (draft.sizeChartLabel ?? "").trim() &&
          ((draft.sizeChartRows ?? []).length > 0 ||
            (draft.sizeChartColumns ?? []).length > 0 ||
            (draft.sizeChartImage ?? "").trim());
        const preservedBody = (draft.preservedSections ?? []).some((s) =>
          /role="dialog"|<dialog/i.test(s.html ?? ""),
        );
        return chartBody || preservedBody
          ? {
              ...base,
              disposition: "EMITTED",
              detail: chartBody
                ? "size-chart construct carries trigger + body"
                : "dialog body survives in a preserved section",
            }
          : {
              ...base,
              disposition: "DROPPED",
              detail: "dialog trigger in the capture but no dialog body in the draft",
            };
      }
      case "capability_sticky_atc":
        return draft.stickyBar || detected.includes("sticky_bar")
          ? {
              ...base,
              disposition: "EMITTED",
              detail: "sticky bar construct in the draft",
            }
          : {
              ...base,
              disposition: "DROPPED",
              detail: "sticky ATC in the capture but no sticky bar in the draft",
            };
      default:
        return {
          ...base,
          disposition: "EXEMPT_CONTRACT",
          detail: "EXEMPT_CONTRACT: unmodeled unit kind",
        };
    }
  });
}

/** The hard gate: any DROPPED unit fails the build. */
export function assertConservation(entries: ConservationEntry[]): void {
  const dropped = entries
    .filter((e) => e.disposition === "DROPPED")
    .map((e) => e.id);
  if (dropped.length > 0) throw new ConservationError(dropped);
}

/** Second checkpoint (ruling Q-B): the EMITTED units'
 *  surface signatures must exist in the assembled HTML.
 *  Returns the unit ids missing from the surface. */
export function conservationHtmlGaps(
  entries: ConservationEntry[],
  html: string,
): string[] {
  const signatures: Record<string, RegExp> = {
    landmark_footer: /<footer|role="contentinfo"|csp-footer/i,
    capability_countdown: /countdown|data-csp-countdown/i,
    capability_marquee: /marquee|trust/i,
    capability_video: /<video/i,
    capability_dialog_trigger:
      /data-size-chart-open|role="dialog"|<dialog|aria-haspopup="dialog"/i,
    capability_sticky_atc: /sticky/i,
  };
  const gaps: string[] = [];
  for (const e of entries) {
    if (e.disposition !== "EMITTED") continue;
    const sig = signatures[e.id];
    if (sig && !sig.test(html)) gaps.push(e.id);
  }
  return gaps;
}
