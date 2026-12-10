// Build 63 (WS-A) — the polymorphic media slot + contract
// fallback. The pinned Dec-7 Steppillow capture carries NO
// probe video facts (payload.videos = null), so
// stampVideoPlaybackModes used to return early and the
// preserved intro video shipped unstamped — rendering as a
// static poster (eye pass, draft 224). Now: extraction
// derives a first-class media slot per preserved section
// (kind/src/poster/playbackMode from the video's own HTML
// contract), the slot survives serialize->reopen (the
// Build 62 icon-strip audit), and the stamper falls back to
// the contract when no fact pairs — facts still outrank.

import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  draftFromVaultPayload,
  formDraftSchema,
  parseVaultPayload,
  serializeDraft,
  stampVideoPlaybackModes,
} from "../server/src/actions";
import { buildPreservedSection } from "../server/src/preservation";
import {
  playbackModeFromContract,
  type VideoHtmlContract,
} from "../client/src/video-playback";

const contract = (over: Partial<VideoHtmlContract>): VideoHtmlContract => ({
  autoplay: false,
  muted: false,
  controls: false,
  hasPlayOverlay: false,
  ...over,
});

describe("Build 63 WS-A — playbackModeFromContract", () => {
  test("ambient contract (wrapper-declared) resolves ambient", () => {
    expect(
      playbackModeFromContract(
        contract({ autoplay: true, muted: true }),
      ),
    ).toBe("ambient_autoplay");
  });
  test("controls / visible overlay resolve click_to_play", () => {
    expect(playbackModeFromContract(contract({ controls: true }))).toBe(
      "click_to_play",
    );
    expect(
      playbackModeFromContract(contract({ hasPlayOverlay: true })),
    ).toBe("click_to_play");
  });
  test("counterfactual: a bare video with NO contract evidence resolves undefined (no invented mode)", () => {
    expect(playbackModeFromContract(contract({}))).toBeUndefined();
    expect(playbackModeFromContract(null)).toBeUndefined();
    expect(playbackModeFromContract(undefined)).toBeUndefined();
  });
  test("autoplay with sound + overlay is NOT ambient (overlay wins as the trigger contract)", () => {
    expect(
      playbackModeFromContract(
        contract({ autoplay: true, muted: false, hasPlayOverlay: true }),
      ),
    ).toBe("click_to_play");
  });
});

describe("Build 63 WS-A — slot derivation at extraction", () => {
  test("buildPreservedSection derives the slot from the section's own video", () => {
    const sec = buildPreservedSection({
      sectionId: "slot-test",
      rawHtml: `<div><internal-video data-autoplay="true" data-no-play-btn="true">
        <video poster="https://cdn.example.com/p.jpg" loop muted playsinline preload="metadata">
          <source data-src="https://cdn.example.com/v.mp4" type="video/mp4">
        </video></internal-video>
        <p>Story copy</p></div>`,
      sourceOrigin: "https://example.com",
      cssTexts: [],
    });
    expect(sec.mediaSlots?.length).toBe(1);
    expect(sec.mediaSlots?.[0]?.kind).toBe("video");
    expect(sec.mediaSlots?.[0]?.src).toContain("v.mp4");
    expect(sec.mediaSlots?.[0]?.playbackMode).toBe("ambient_autoplay");
  });

  test("a section with no video derives no slots", () => {
    const sec = buildPreservedSection({
      sectionId: "slot-none",
      rawHtml: `<div><p>Just prose, no media at all here.</p></div>`,
      sourceOrigin: "https://example.com",
      cssTexts: [],
    });
    expect(sec.mediaSlots).toBeUndefined();
  });
});

describe("Build 63 WS-A — Steppillow pinned capture (the flip)", () => {
  test("no-facts capture: intro video is stamped ambient and the slot survives serialize->reopen", () => {
    const db = new Database("app.db", { readonly: true });
    const row = db
      .query("SELECT payload_json FROM capture_vault WHERE id = 1")
      .get() as { payload_json: string };
    const payload = parseVaultPayload(row.payload_json);
    expect(payload.videos == null || (payload.videos as unknown[]).length === 0).toBe(true);
    const url = "https://steppillow.com/products/steppillow-insoles";
    const { draft } = draftFromVaultPayload(payload, url);
    const sec = (draft.preservedSections ?? []).find((s) =>
      (s.sourceSectionId ?? "").includes("RfUqLD"),
    );
    expect(sec).toBeTruthy();
    expect(sec!.html).toContain('data-csp-playback="ambient_autoplay"');
    expect(sec!.mediaSlots?.[0]?.playbackMode).toBe("ambient_autoplay");
    const ser = serializeDraft(draft as never) as unknown;
    const reopened = formDraftSchema.parse(
      typeof ser === "string" ? JSON.parse(ser) : JSON.parse(JSON.stringify(ser)),
    );
    const sec2 = (reopened.preservedSections ?? []).find((s) =>
      (s.sourceSectionId ?? "").includes("RfUqLD"),
    );
    expect(sec2!.mediaSlots?.[0]?.playbackMode).toBe("ambient_autoplay");
    expect(sec2!.mediaSlots?.[0]?.src).toContain(".mp4");
  }, 60_000); // real-draft build: explicit timeout (Build 80 EXIT hygiene)

  test("stampVideoPlaybackModes with an empty-facts payload still stamps from contracts", () => {
    const db = new Database("app.db", { readonly: true });
    const row = db
      .query("SELECT payload_json FROM capture_vault WHERE id = 1")
      .get() as { payload_json: string };
    const payload = parseVaultPayload(row.payload_json);
    const url = "https://steppillow.com/products/steppillow-insoles";
    const { draft } = draftFromVaultPayload(payload, url);
    // draftFromVaultPayload already stamped; a second call
    // must be a no-op (idempotent, no double stamp).
    const before = (draft.preservedSections ?? []).find((s) =>
      (s.sourceSectionId ?? "").includes("RfUqLD"),
    )!.html;
    stampVideoPlaybackModes(draft, payload, url);
    const after = (draft.preservedSections ?? []).find((s) =>
      (s.sourceSectionId ?? "").includes("RfUqLD"),
    )!.html;
    expect(after).toBe(before);
    expect((after.match(/data-csp-playback/g) ?? []).length).toBe(1);
  });
});

import { deriveMediaStoryBeltsBySection } from "../server/src/actions";
import { mediaStoryBeltCss } from "../client/src/export";
import type { GeometryEntry } from "../client/src/parity-probes";
import type { PreservedSectionForm } from "../client/src/clone-shared";

const gEntry = (
  nid: number,
  parentNid: number,
  tag: string,
  rect: [number, number, number, number],
  over: Partial<GeometryEntry> = {},
): GeometryEntry => ({ nid, parentNid, tag, rect, sec: "sec-x", ...over });

function storyMap(mediaX: number, mediaW: number, textX: number, textW: number, secH = 400): GeometryEntry[] {
  return [
    gEntry(1, 0, "SECTION", [0, 0, 1200, secH], { secSelf: true }),
    gEntry(2, 1, "DIV", [0, 0, 1200, secH]),
    gEntry(3, 2, "DIV", [mediaX, 20, mediaW, 360], { cls: "media-wrap col-6" }),
    gEntry(4, 3, "IMG", [mediaX, 20, mediaW, 360], { src: "https://cdn.example.com/story.jpg" }),
    gEntry(5, 2, "DIV", [textX, 20, textW, 360], { cls: "text-wrap col-6", text: "A heading and a long paragraph of story copy that explains the product benefits in detail." }),
    gEntry(6, 5, "H2", [textX, 20, textW, 40], { text: "Our Story" }),
  ];
}

describe("Build 63 WS-A — media_story belt derivation", () => {
  test("real Steppillow capture: RfUqLD story = split, media right, 50%", () => {
    const db = new Database("app.db", { readonly: true });
    const row = db
      .query("SELECT payload_json FROM capture_vault WHERE id = 1")
      .get() as { payload_json: string };
    const payload = parseVaultPayload(row.payload_json);
    const belts = deriveMediaStoryBeltsBySection(
      payload.elementGeometryMap as unknown as GeometryEntry[],
      975,
    );
    const story = belts.find((b) => b.belt.mediaCls.includes("image-with-text__media-item"));
    expect(story?.belt.layout).toBe("split");
    expect(story?.belt.mediaSide).toBe("right");
    expect(story?.belt.splitPct).toBe(50);
  });

  test("counterfactual: media left at 30% derives side left + splitPct ~30", () => {
    const belts = deriveMediaStoryBeltsBySection(storyMap(0, 300, 320, 700), 900);
    expect(belts.length).toBe(1);
    expect(belts[0]!.belt.mediaSide).toBe("left");
    expect(belts[0]!.belt.splitPct).toBe(30);
    expect(belts[0]!.belt.layout).toBe("split");
  });

  test("counterfactual: a >2.5-viewport-tall video section marks heroCollapse", () => {
    const map = storyMap(0, 600, 620, 560, 400);
    // Make the media a VIDEO and the container very tall.
    map[3] = { ...map[3]!, tag: "VIDEO", rect: [0, 20, 600, 2600] };
    map[2] = { ...map[2]!, rect: [0, 0, 1200, 2700] };
    map[0] = { ...map[0]!, rect: [0, 0, 1200, 2700] };
    const belts = deriveMediaStoryBeltsBySection(map, 900);
    expect(belts.length).toBe(1);
    expect(belts[0]!.belt.heroCollapse).toBe(true);
  });

  test("prose-only geometry derives no belt (no media, no story)", () => {
    const map = [
      gEntry(1, 0, "SECTION", [0, 0, 1200, 400], { secSelf: true }),
      gEntry(2, 1, "P", [0, 0, 900, 100], { text: "Just a paragraph of prose with no media and no heading structure at all." }),
    ];
    expect(deriveMediaStoryBeltsBySection(map, 900)).toEqual([]);
  });

  test("CSS: phone stack law targets the measured boxes; hero caps at 85vh contain", () => {
    const p = {
      mediaStoryBelt: {
        layout: "split",
        mediaSide: "right",
        splitPct: 50,
        heroCollapse: true,
        mediaCls: "media-wrap col-6",
        textCls: "text-wrap col-6",
        mediaSrc: "https://cdn.example.com/story.jpg",
      },
    } as unknown as PreservedSectionForm;
    const css = mediaStoryBeltCss("csp-sec-x", p);
    expect(css).toContain("@media (max-width:767px)");
    expect(css).toContain(".media-wrap.col-6");
    expect(css).toContain(".text-wrap.col-6");
    expect(css).toContain("max-height:85vh");
    expect(css).toContain("object-fit:contain");
    // Counterfactual: no belt → no CSS.
    expect(mediaStoryBeltCss("csp-sec-x", {} as PreservedSectionForm)).toBe("");
  });
});
