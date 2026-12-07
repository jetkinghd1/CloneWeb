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
  playing?: boolean;
  muted?: boolean;
  hasProgressBar?: boolean;
  hasVolumeControl?: boolean;
  startsWithSound?: boolean;
  playingAtRest?: boolean;
  effectiveMuted?: boolean;
  effectiveLoop?: boolean;
  controlsVisible?: boolean;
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
    } else {
      kept.push(["controls", null], ["preload", "metadata"]);
    }
    return `<video${renderAttrs(kept)}>`;
  });
}
