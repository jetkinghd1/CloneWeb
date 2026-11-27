// Regression test for the intro-autoplay failure on the REAL saved
// draft (2026-11-27). The previous ambient-intro fix was verified
// only against hand-shaped fixtures whose media URLs carry visible
// file extensions ("…/fa08e56c….mp4"); the user's production check
// still showed a static poster. Root cause: a real analyzer draft
// stores mirrored media as opaque "./blobs/<base64>" tokens — the
// file name (and its extension) lives inside the decoded blob key —
// and ambientVideoForPoster classified "is this a video file" with
// a raw extension regex on the stored string, which never matches a
// blob token. The binding now goes through isVideoMediaUrl (which
// decodes the blob key).
//
// The fixture is analysis id 48's draft EXACTLY as the analyzer
// saved it (production, source=shopify-json, gate 96/100,
// partial=false): introImage is the fa08e56c poster blob token,
// there is NO dedicated intro video field, and the intro video is
// videoPlayers[0] — identified by poster identity with introImage.

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ambientVideoForPoster,
  applyDraft,
  blankForm,
  isVideoMediaUrl,
  modulesFromDetected,
  type CloneForm,
  type Draft,
} from "../client/src/clone-shared";
import { buildOfflineHtml, buildPreviewHtml } from "../client/src/export";
import { Preview } from "../client/src/preview";

const draftJson = await Bun.file(
  "tests/fixtures/stepprs-draft-48.json",
).json();
const draft = draftJson as unknown as Draft;
const form: CloneForm = applyDraft(
  blankForm(),
  draft,
  "https://stepprs.com/products/massage",
);
const modules = modulesFromDetected(draft.detectedSections);
const opts = { showImageFrames: true, showVideoFrame: true };

const introPoster = form.introImage.trim();
const introPlayer = (form.videoPlayers ?? [])[0];

describe("real draft 48 — the intro's data shape", () => {
  test("introImage is an opaque blob token (no visible extension) and videoPlayers[0] shares its poster", () => {
    expect(introPoster.startsWith("./blobs/")).toBe(true);
    expect(introPoster).not.toMatch(/\.(jpe?g|png|webp|mp4|webm|mov)$/i);
    expect(introPlayer).toBeDefined();
    expect(introPlayer?.poster).toBe(introPoster);
    expect(introPlayer?.src.startsWith("./blobs/")).toBe(true);
    expect(introPlayer?.src).not.toMatch(/\.(mp4|webm|mov)$/i);
    // The draft carries no dedicated intro video field — the video
    // is reachable ONLY through the poster identity.
    expect((draft as unknown as Record<string, unknown>).introVideo).toBeUndefined();
  });

  test("isVideoMediaUrl reads the extension from inside the blob key", () => {
    expect(isVideoMediaUrl(introPlayer?.src ?? "")).toBe(true);
    expect(isVideoMediaUrl(introPoster)).toBe(false);
  });

  test("ambientVideoForPoster resolves the intro video through the poster identity", () => {
    const ambient = ambientVideoForPoster(form, introPoster);
    expect(ambient).toBeDefined();
    expect(ambient?.src).toBe(introPlayer?.src);
    expect(ambient?.poster).toBe(introPoster);
  });
});

describe("real draft 48 — the intro renders as the ambient autoplay video", () => {
  test("React canvas (Preview): intro region is an ambient <video>, not a still", () => {
    const canvas = renderToStaticMarkup(
      createElement(Preview, {
        form,
        modules,
        opts,
        full: true,
        editorSelected: null,
      }),
    );
    const introFrame = canvas.indexOf('data-media-frame="intro"');
    expect(introFrame).toBeGreaterThan(-1);
    const introRegion = canvas.slice(introFrame, introFrame + 2000);
    const video = introRegion.match(/<video\b[^>]*>/);
    expect(video).not.toBeNull();
    const tag = video?.[0] ?? "";
    expect(tag).toContain(`src="${introPlayer?.src}"`);
    expect(tag).toContain(`poster="${introPoster}"`);
    const lower = tag.toLowerCase();
    expect(lower).toContain("data-ambient-video");
    expect(lower).toContain("autoplay");
    expect(lower).toContain("muted");
    expect(lower).toContain("loop");
    expect(lower).toContain("playsinline");
    expect(lower).not.toContain("controls");
    // No click-to-play chrome and no still image in the intro frame.
    expect(introRegion).not.toContain('data-video-play="intro"');
    expect(introRegion).not.toContain(`<img src="${introPoster}"`);
  });

  test("generated preview HTML: the intro section carries the ambient <video>", () => {
    const doc = buildPreviewHtml(form, modules, opts);
    const ambient = (doc.match(/<video\b[^>]*>/gi) ?? []).filter((t) =>
      t.includes("data-ambient-video"),
    );
    expect(ambient.length).toBe(1);
    const tag = ambient[0] ?? "";
    expect(tag).toContain(`src="${introPlayer?.src}"`);
    expect(tag).toContain(`poster="${introPoster}"`);
    const lower = tag.toLowerCase();
    expect(lower).toContain("autoplay");
    expect(lower).toContain("muted");
    expect(lower).toContain("loop");
    expect(lower).toContain("playsinline");
    expect(lower).not.toContain("controls");
  });

  test("offline HTML export: the intro section carries the ambient <video>", () => {
    const doc = buildOfflineHtml(form, modules, opts);
    const ambient = (doc.match(/<video\b[^>]*>/gi) ?? []).filter((t) =>
      t.includes("data-ambient-video"),
    );
    expect(ambient.length).toBeGreaterThanOrEqual(1);
    expect(ambient[0]).toContain(`src="${introPlayer?.src}"`);
    expect(ambient[0]).toContain(`poster="${introPoster}"`);
  });
});

describe("real draft 48 — the playable-intro variant stays intact", () => {
  test("an intro assigned the video file itself (blob token) renders click-to-play, not ambient", () => {
    const playable: CloneForm = { ...form, introImage: introPlayer?.src ?? "" };
    expect(ambientVideoForPoster(playable, playable.introImage)).toBeUndefined();
    const canvas = renderToStaticMarkup(
      createElement(Preview, {
        form: playable,
        modules,
        opts,
        full: true,
        editorSelected: null,
      }),
    );
    const introFrame = canvas.indexOf('data-media-frame="intro"');
    expect(introFrame).toBeGreaterThan(-1);
    const introRegion = canvas.slice(introFrame, introFrame + 2000);
    expect(introRegion).toContain('data-video-play="intro"');
    expect(introRegion).not.toContain("data-ambient-video");
  });

  test("an intro still that matches no player's poster stays a plain image", () => {
    const orphan: CloneForm = {
      ...form,
      introImage:
        "https://cdn.example.com/images/plain-still.jpg",
    };
    expect(ambientVideoForPoster(orphan, orphan.introImage)).toBeUndefined();
    const canvas = renderToStaticMarkup(
      createElement(Preview, {
        form: orphan,
        modules,
        opts,
        full: true,
        editorSelected: null,
      }),
    );
    const introFrame = canvas.indexOf('data-media-frame="intro"');
    const introRegion = canvas.slice(introFrame, introFrame + 2000);
    expect(introRegion).toContain(
      `<img src="https://cdn.example.com/images/plain-still.jpg"`,
    );
    expect(introRegion).not.toContain("data-ambient-video");
  });
});
