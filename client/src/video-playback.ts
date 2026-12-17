// video-playback.ts — Build 60 (B60-2, Gemini ruling
// 2026-12-07, Option A): video playback-mode parity.
//
// The oracle is the source's OBSERVED rest state, recorded
// by the Companion at capture (BehaviorProbe facts: a video
// JS-played by the source's own loader carries no autoplay
// attribute, and an autoplay attribute without muted is
// blocked by Chromium — DOM attributes lie in both
// directions, observed state does not).
//
//   playbackMode = "ambient_autoplay" — the source video
//     was playing at rest: the clone renders the ambient
//     contract (autoplay muted loop playsinline, no
//     controls, no click overlay; muting is a player
//     property — the file's audio track is never stripped).
//   playbackMode = "click_to_play" — the source video
//     rested paused: the clone renders controls +
//     preload="metadata", no autoplay, no muted.
//
// The mode rides the IR (draft videoPlayers + a
// data-csp-playback stamp on preserved-section videos) and
// BOTH renderers (preview + Liquid export) normalize
// stamped videos through applyVideoPlaybackContract, so
// every surface emits the identical contract.

export type VideoPlaybackMode = "ambient_autoplay" | "click_to_play";

/** The capture's per-video observed facts (Companion
 *  captureVideos; 2.1.1 adds the explicit IDL fields —
 *  the derivation reads whichever generation is present). */
export interface VideoProbeFact {
  /** Companion 2.2.0+: the video's src — facts are KEYED
   *  by canonical media key when present (Build 61 Q4). */
  src?: string;
  playing?: boolean;
  muted?: boolean;
  hasProgressBar?: boolean;
  hasVolumeControl?: boolean;
  startsWithSound?: boolean;
  playingAtRest?: boolean;
  effectiveMuted?: boolean;
  effectiveLoop?: boolean;
  controlsVisible?: boolean;
  /** Companion 2.2.0 (Build 61 Q4): the re-observation
   *  protocol scrolled the video into view before sampling,
   *  so its rest state is a viewport-truth. Absent on
   *  2.1.x captures — an off-screen "paused" reading there
   *  is Chromium suspension, not a mode. */
  inViewportAtObservation?: boolean;
}

/** Build 61 (WS2/Q4, Gemini ruling): the video's explicit
 *  HTML contract, read from the source markup itself. */
export interface VideoHtmlContract {
  autoplay: boolean;
  muted: boolean;
  controls: boolean;
  hasPlayOverlay: boolean;
  /** Build 74 (UGC controls ruling): wrapper-chrome
   *  evidence from the DOM segment around the video — a
   *  progress/seek element, a mute/volume button, an
   *  mm:ss duration node. Feeds deriveChromeSpec. */
  hasProgressBar?: boolean;
  hasMuteButton?: boolean;
  hasDurationText?: boolean;
}

/** Build 74 (Gemini UGC-controls ruling, 2026-12-09) —
 *  Source-Measured Video Chrome. A clone <video> may set
 *  controls=true IFF the source <video> itself exhibits
 *  native controls. Every video slot carries this spec,
 *  measured from the captured wrapper (renderedHtml +
 *  elementGeometryMap + BehaviorProbe facts). */
export interface VideoChromeSpec {
  chromeKind: "none" | "native" | "custom";
  playToggle?: "center_overlay" | "corner_button" | "surface_tap";
  timeline?: "none" | "progress_bar" | "progress_with_duration";
  muteControl?: boolean;
  initialAudio?: "muted" | "unmuted";
}

/** Derive the chrome spec from the measured evidence.
 *  ambient → none (mandatory). click_to_play → native
 *  only when the source exhibits native controls AND no
 *  custom overlay; otherwise custom with only the
 *  measured sub-slots mounted. */
export function deriveChromeSpec(
  mode: VideoPlaybackMode | undefined,
  fact: VideoProbeFact | null | undefined,
  contract: VideoHtmlContract | null | undefined,
): VideoChromeSpec {
  if (mode !== "click_to_play") return { chromeKind: "none" };
  const nativeControls =
    contract?.controls === true || fact?.controlsVisible === true;
  const customOverlay =
    contract?.hasPlayOverlay === true ||
    fact?.hasProgressBar === true ||
    contract?.hasProgressBar === true;
  if (nativeControls && !customOverlay) return { chromeKind: "native" };
  const hasBar =
    fact?.hasProgressBar === true || contract?.hasProgressBar === true;
  return {
    chromeKind: "custom",
    playToggle: contract?.hasPlayOverlay ? "center_overlay" : "surface_tap",
    timeline: hasBar
      ? contract?.hasDurationText
        ? "progress_with_duration"
        : "progress_bar"
      : "none",
    muteControl:
      fact?.hasVolumeControl === true || contract?.hasMuteButton === true,
    initialAudio:
      fact?.effectiveMuted === true ||
      fact?.muted === true ||
      contract?.muted === true
        ? "muted"
        : "unmuted",
  };
}

/** The ambient HTML contract: autoplay + muted + no
 *  controls + no play overlay. */
export function isAmbientHtmlContract(
  c: VideoHtmlContract | null | undefined,
): boolean {
  return !!c && c.autoplay && c.muted && !c.controls && !c.hasPlayOverlay;
}

/** Per-video HTML contracts in page DOM order (the same
 *  enumeration extractVideoPlayers uses). The overlay read
 *  is a bounded heuristic: a <deferred-media> wrapper still
 *  open at the tag, or a play-labelled button in the chunk
 *  right after the element before the next video. */
export function videoHtmlContractsFromHtml(
  html: string,
): VideoHtmlContract[] {
  if (!html) return [];
  const out: VideoHtmlContract[] = [];
  const re = /<video\b([^>]*)>([\s\S]*?)<\/video>/gi;
  let m: RegExpExecArray | null;
  let prevEnd = 0;
  while ((m = re.exec(html)) !== null) {
    const attrs = (m[1] ?? "") + ">";
    const before = html.slice(Math.max(prevEnd, m.index - 500), m.index);
    const after = html.slice(re.lastIndex, re.lastIndex + 500);
    const deferredOpen =
      before.lastIndexOf("<deferred-media") >
      before.lastIndexOf("</deferred-media>");
    // Build 62 (audit-20261207-verify-unit-red): a lazy-load
    // wrapper can DECLARE the contract itself — Shrine's
    // <internal-video data-autoplay="true"
    // data-no-play-btn="true"> wraps an ambient video whose
    // <video> tag carries no autoplay attribute, and its
    // fallback play button is visibility:hidden. Reading
    // that hidden button as a play overlay inverted the
    // mode to click_to_play (the Steppillow unit red: the
    // wrapper's own declarations are the contract).
    const wrapperAutoplay = /data-autoplay\s*=\s*["']true["']/i.test(before);
    const wrapperNoPlayBtn = /data-no-play-btn\s*=\s*["']true["']/i.test(before);
    const overlayBtn =
      !/<video\b/i.test(after) &&
      [...after.matchAll(/<button\b[^>]*>/gi)].some((b) => {
        const tag = b[0];
        if (/(aria-label|class|data-[a-z-]*)=["'][^"']*play/i.test(tag) === false)
          return false;
        // A hidden fallback button is not a visible trigger.
        if (/style\s*=\s*["'][^"']*(visibility\s*:\s*hidden|display\s*:\s*none)/i.test(tag))
          return false;
        return true;
      });
    // Build 74 (UGC controls ruling): wrapper-chrome
    // evidence from the DOM segment this video owns —
    // from its tag to the next <video> (bounded). A
    // progress/seek element, an mm:ss duration node, or
    // a mute/volume button in that segment is measured
    // chrome, not decoration to invent or drop.
    let segEnd = html.indexOf("<video", re.lastIndex);
    if (segEnd < 0 || segEnd > re.lastIndex + 6000) segEnd = re.lastIndex + 6000;
    const seg = html.slice(re.lastIndex, segEnd);
    const hasProgressBar =
      /<input\b[^>]*type=["']range["']/i.test(seg) ||
      /(?:class|role|data-[a-z-]*)=["'][^"']*(progress|seek|scrub|timeline)[^"']*["']/i.test(seg);
    const hasDurationText = /\b\d{1,2}:\d{2}\b/.test(
      seg.replace(/<[^>]+>/g, " "),
    );
    const hasMuteButton = [...seg.matchAll(/<button\b[^>]*>/gi)].some((b) =>
      /(aria-label|class|data-[a-z-]*)=["'][^"']*(mute|volume|sound|speaker)/i.test(b[0]),
    );
    out.push({
      autoplay: /\bautoplay(\s|=|>)/i.test(attrs) || wrapperAutoplay,
      muted: /\bmuted(\s|=|>)/i.test(attrs),
      controls: /\bcontrols(\s|=|>)/i.test(attrs),
      hasPlayOverlay: !wrapperNoPlayBtn && (deferredOpen || overlayBtn),
      hasProgressBar,
      hasMuteButton,
      hasDurationText,
    });
    prevEnd = re.lastIndex;
    if (out.length >= 12) break;
  }
  return out;
}

/** Build 61 (WS2/Q4): the conflict rule. A probe reading
 *  taken IN the viewport is the unconditional oracle, both
 *  directions. An off-screen reading (or a legacy capture
 *  without inViewportAtObservation) is asymmetric:
 *  playingAtRest=true still proves ambient (a suspended
 *  video cannot fake playing), but =false is UNINFORMATIVE
 *  (Chromium suspends off-screen autoplay) — then the
 *  explicit ambient HTML contract wins. With neither, the
 *  fact's negative reading stands as click-to-play. */
export function resolveVideoPlaybackMode(
  fact: VideoProbeFact | null | undefined,
  contract: VideoHtmlContract | null | undefined,
): VideoPlaybackMode {
  if (fact && fact.inViewportAtObservation === true) {
    return playbackModeFromFact(fact);
  }
  if (fact && (fact.playingAtRest === true || fact.playing === true)) {
    return "ambient_autoplay";
  }
  if (isAmbientHtmlContract(contract)) return "ambient_autoplay";
  return "click_to_play";
}

/** Build 63 (WS-A): the contract-only resolution, used when
 *  a capture carries NO probe fact for a video (the pinned
 *  Dec-7 Steppillow capture has videos:null — its preserved
 *  intro video shipped unstamped and rendered as a static
 *  poster). Stricter than resolveVideoPlaybackMode: an
 *  ambient contract proves ambient; an explicit controls /
 *  visible play-overlay contract proves click-to-play;
 *  anything else is NO evidence → undefined (the node stays
 *  unstamped and verification reports the missing field,
 *  exactly as the no-fact rule demands). */
export function playbackModeFromContract(
  contract: VideoHtmlContract | null | undefined,
): VideoPlaybackMode | undefined {
  if (!contract) return undefined;
  if (isAmbientHtmlContract(contract)) return "ambient_autoplay";
  if (contract.autoplay && contract.muted && !contract.hasPlayOverlay)
    return "ambient_autoplay";
  if (contract.controls || contract.hasPlayOverlay) return "click_to_play";
  return undefined;
}

/** A video observed playing at rest is ambient; anything
 *  else with a recorded fact is click-to-play. (No fact at
 *  all is NOT a mode — callers leave the node unstamped
 *  and verification reports UNVERIFIED_MISSING_FIELD.) */
export function playbackModeFromFact(fact: VideoProbeFact): VideoPlaybackMode {
  return fact.playingAtRest === true || fact.playing === true
    ? "ambient_autoplay"
    : "click_to_play";
}

const MANAGED_ATTRS = ["autoplay", "muted", "loop", "playsinline", "controls", "preload"];

function parseAttrs(attrText: string): [string, string | null][] {
  const out: [string, string | null][] = [];
  const re = /([a-zA-Z][a-zA-Z0-9-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    out.push([m[1]!.toLowerCase(), m[2] ?? m[3] ?? m[4] ?? null]);
  }
  return out;
}

function renderAttrs(attrs: [string, string | null][]): string {
  return attrs
    .map(([k, v]) => (v === null ? ` ${k}` : ` ${k}="${v.replace(/"/g, "&quot;")}"`))
    .join("");
}

/** Normalize every data-csp-playback-stamped <video> in an
 *  HTML fragment to its mode's contract. Unstamped videos
 *  pass through byte-identical (legacy surfaces keep their
 *  established rendering). The stamp attribute itself is
 *  KEPT: the page-level preload pass keys on it, and it is
 *  the rendered evidence of the measured mode. */
export function applyVideoPlaybackContract(html: string): string {
  if (!html || !html.includes("data-csp-playback")) return html;
  return html.replace(/<video\b([^>]*)>/gi, (tag, attrText: string) => {
    const attrs = parseAttrs(attrText);
    const stamp = attrs.find(([k]) => k === "data-csp-playback")?.[1];
    if (stamp !== "ambient_autoplay" && stamp !== "click_to_play") return tag;
    const kept = attrs.filter(([k]) => !MANAGED_ATTRS.includes(k));
    if (stamp === "ambient_autoplay") {
      kept.push(
        ["autoplay", null],
        ["muted", null],
        ["loop", null],
        ["playsinline", null],
        ["preload", "auto"],
      );
    } else if (attrs.find(([k]) => k === "data-csp-chrome")?.[1] === "custom") {
      // Build 74 (UGC controls ruling): a custom-chrome
      // click-to-play video NEVER gains native controls —
      // its measured toggle/timeline is the chrome.
      // EXCEPTION: if the chrome spec says "native", we keep
      // native controls. Custom chrome means we have our own
      // toggle/timeline, so we suppress native controls.
      // But if the chrome spec says "native", we keep controls.
      const chromeSpec = attrs.find(([k]) => k === "data-csp-chrome-spec")?.[1];
      if (chromeSpec === "native") {
        kept.push(["controls", null], ["preload", "metadata"]);
      } else {
        kept.push(["preload", "metadata"]);
      }
    } else {
      kept.push(["controls", null], ["preload", "metadata"]);
    }
    return `<video${renderAttrs(kept)}>`;
  });
}
