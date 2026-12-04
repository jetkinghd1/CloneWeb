// Single-file preview (.html) — user order 2026-11-28: ONE
// self-contained .html of the current editor state for the user's
// own Stage-3 check. Contract locked here: images inlined as data
// URLs within a 15MB budget, failures/budget overruns are
// skip-and-report (original URL kept), videos are NEVER inlined
// (original src + badge), scripts stay classic (file:// refuses
// type="module"), and a localStorage guard with an in-memory
// fallback is injected. The Playwright file:// proof lives in
// scripts/verify-single-file.mjs (verify:single).

import { describe, expect, test } from "bun:test";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
  type CloneForm,
  type Draft,
} from "../client/src/clone-shared";
import {
  buildSingleFilePreviewHtml,
  downloadSingleFilePreviewHtml,
  SINGLE_FILE_BUDGET_BYTES,
} from "../client/src/shopify-export";

const draftJson = await Bun.file(
  "tests/fixtures/stepprs-draft.json",
).json();
const draft = draftJson as unknown as Draft;
const form: CloneForm = applyDraft(
  blankForm(),
  draft,
  "https://stepprs.com/products/massage",
);
const modules = modulesFromDetected(draft.detectedSections);
const opts = { showImageFrames: true, showVideoFrame: true };
const meta = { sourceUrl: "https://stepprs.com/products/massage" };

// A real 1×1 PNG so inlined data URLs are genuine images.
const PNG_1PX = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);
const imgFetcher = async (url: string) =>
  url.endsWith(".png") || url.includes(".png") ? PNG_1PX : new Uint8Array(24).fill(5);

describe("Single-file preview (.html)", () => {
  test("images are inlined as data URLs and the file name ends .html", async () => {
    const built = await buildSingleFilePreviewHtml(
      form,
      modules,
      opts,
      meta,
      imgFetcher,
    );
    if (!built.ok) throw new Error(built.errors.join("; "));
    expect(built.fileName).toBe("clone-preview-massage-insoles.html");
    expect(built.inlinedCount).toBeGreaterThan(5);
    expect(built.html).toContain("data:image/");
    expect(built.totalBytes).toBeLessThanOrEqual(SINGLE_FILE_BUDGET_BYTES);
  });

  test("no module scripts, localStorage guard injected, video badge present", async () => {
    const built = await buildSingleFilePreviewHtml(
      form,
      modules,
      opts,
      meta,
      imgFetcher,
    );
    if (!built.ok) throw new Error(built.errors.join("; "));
    expect(built.html).not.toContain('type="module"');
    expect(built.html).not.toContain("type='module'");
    expect(built.html).toContain("__csp_probe__");
    expect(built.html).toContain("Bản xem 1 file");
    expect(built.html).toContain("Local Preview (.zip)");
  });

  test("videos are never inlined as data URLs", async () => {
    const built = await buildSingleFilePreviewHtml(
      form,
      modules,
      opts,
      meta,
      imgFetcher,
    );
    if (!built.ok) throw new Error(built.errors.join("; "));
    expect(built.html).not.toContain("data:video");
    expect(built.html).not.toContain("data:application/octet-stream;base64");
    // The video element keeps a real src (stored path or original).
    expect(built.html).toMatch(/<video[^>]+src="[^"]+"/);
  });

  test("a dead image is skip-and-report: build still succeeds, original URL kept, skipped named", async () => {
    const deadName = "Saving_lives_Nurse.webp";
    const fetcher = async (url: string) => {
      if (url.includes(deadName)) throw new Error("HTTP 404");
      return imgFetcher(url);
    };
    const built = await buildSingleFilePreviewHtml(
      form,
      modules,
      opts,
      meta,
      fetcher,
    );
    if (!built.ok) throw new Error(built.errors.join("; "));
    expect(built.skipped.length).toBe(1);
    expect(built.skipped[0]!.originalUrl).toContain(deadName);
    expect(built.skipped[0]!.status).toBe(404);
    expect(built.html).toContain(deadName);
  });

  test("the budget skips (never truncates) images that do not fit", async () => {
    // Fat fake images (~40KB per data URL): a 200KB budget fits
    // the ~101KB base HTML plus only the first couple of images —
    // the rest must be budget-skipped, never truncated mid-file.
    const fatFetcher = async () => new Uint8Array(30_000).fill(9);
    const built = await buildSingleFilePreviewHtml(
      form,
      modules,
      opts,
      meta,
      fatFetcher,
      { budgetBytes: 200_000 },
    );
    if (!built.ok) throw new Error(built.errors.join("; "));
    expect(built.skipped.length).toBeGreaterThan(0);
    expect(
      built.skipped.some((s) => s.reason.includes("ngân sách")),
    ).toBe(true);
    // Total stays within budget + the small badge/meta tail.
    // [Allowance raised 5_000 -> 8_000, Reset 2B 2026-12-02: the
    // buy-box behavior scripts grew the base HTML (color readout
    // + bundle price sync), so more images are budget-skipped
    // and the embedded skip report in the meta tail grows with
    // them. The invariant — skip, never truncate — is unchanged.]
    // [Raised 8_000 -> 9_000, Build 52 A1 2026-12-04: the price
    // block now ALWAYS carries its purchase-controller sync
    // script when a bundle exists (the measurement gate is
    // retired) — +560 measured bytes on this fixture's base
    // HTML (117_509 -> 118_069). Same invariant.]
    expect(built.totalBytes).toBeLessThanOrEqual(200_000 + 9_000);
    expect(built.inlinedCount).toBeGreaterThan(0);
  });

  test("download wrapper emits the built HTML bytes", async () => {
    let captured: { name: string; bytes: Uint8Array } | null = null;
    const res = await downloadSingleFilePreviewHtml(
      form,
      modules,
      opts,
      meta,
      imgFetcher,
      (name, bytes) => {
        captured = { name, bytes };
      },
    );
    if (!res.ok) throw new Error(res.errors.join("; "));
    expect(captured!.name).toEndWith(".html");
    const text = new TextDecoder().decode(captured!.bytes);
    expect(text).toContain("data:image/");
    expect(res.inlinedCount).toBeGreaterThan(5);
  });
});
