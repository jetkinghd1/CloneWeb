// Mirror budget + HTML srcset re-attachment (2026-11-28, Việc A —
// analyses 78–81 all partial, score 66, same fingerprint).
// Two root causes, both proven on production draft 81:
//  1. The mirror plan's 40-file cap silently cut the queue: the
//     current Stepprs page carries 45 unique media files (three
//     new seasonal colour variants — freedom/spooky/santa heroes —
//     pushed it over), so gallery images[9..11] were never planned
//     (mirrored=false, mirrorFailed=false, no provenance entry).
//     The cap is now 80; the plan must contain the seasonal
//     gallery files even in a 45+ file queue.
//  2. applyMediaMirror's HTML rewrite (rwHtml) matched planned
//     URLs by exact string only, while rw() for named fields
//     falls back by FILE key. The plan downloads ONE width form
//     per file, so a captured srcset's other widths (375–2000)
//     survived in genericBlocks[1].html and kept hotlinking the
//     source CDN — 7 use-case files flagged media_not_mirrored
//     although their width=3840 form had mirrored fine.
import { describe, expect, test } from "bun:test";
import {
  applyMediaMirror,
  formDraftSchema,
  planMediaMirror,
  type FormDraft,
} from "../server/src/actions";

const draftJson = (await Bun.file(
  "tests/fixtures/stepprs-draft.json",
).json()) as Record<string, unknown>;
const fixtureDraft = (): FormDraft =>
  formDraftSchema.parse(JSON.parse(JSON.stringify(draftJson)));

const SEASONAL = [
  "https://cdn.shopify.com/s/files/1/0804/7935/5213/files/stepprs-freedom-insoles-black-background-hero-image.webp?v=1795697056",
  "https://cdn.shopify.com/s/files/1/0804/7935/5213/files/stepprs-spooky-insoles-black-background-hero-image.webp?v=1795697056",
  "https://cdn.shopify.com/s/files/1/0804/7935/5213/files/stepprs-santa-insoles-black-background-hero-image.webp?v=1795697056",
];

describe("mirror plan budget (Việc A.1)", () => {
  test("a 45+ file queue still plans the seasonal gallery heroes", () => {
    const draft = fixtureDraft();
    // Pad the queue the way the real page does: many distinct
    // page images ahead of the gallery tail, then the seasonal
    // heroes as gallery entries 10–12.
    const pad = Array.from({ length: 30 }, (_, i) => ({
      url: `https://cdn.shopify.com/s/files/1/0804/7935/5213/files/pad-${i}.webp?v=1`,
      alt: "",
      origin: "page" as const,
      sourceUrl: "",
      mirrored: false,
      mirrorFailed: false,
    }));
    const heroes = SEASONAL.map((url) => ({
      url,
      alt: "Massage Insoles",
      origin: "gallery" as const,
      sourceUrl: "",
      mirrored: false,
      mirrorFailed: false,
    }));
    draft.images = [...pad, ...heroes, ...(draft.images ?? [])] as never;
    const plan = planMediaMirror(draft);
    const urls = plan.map((t) => t.url);
    for (const u of SEASONAL) {
      expect(urls).toContain(u);
    }
    expect(plan.length).toBeGreaterThan(40);
  });
});

describe("HTML srcset re-attachment by file key (Việc A.2)", () => {
  test("srcset widths of a mirrored file are rewritten inside generic blocks", () => {
    const draft = fixtureDraft();
    const wide =
      "https://stepprs.com/cdn/shop/files/Adventure_Hiking.webp?v=1771507188&width=3840";
    const token = "./blobs/TESTTOKEN";
    draft.genericBlocks = [
      {
        id: "generic-region-40",
        html:
          `<div><img src="${wide}" ` +
          `srcset="//stepprs.com/cdn/shop/files/Adventure_Hiking.webp?v=1771507188&amp;width=375 375w, ` +
          `//stepprs.com/cdn/shop/files/Adventure_Hiking.webp?v=1771507188&amp;width=1100 1100w, ` +
          `https://stepprs.com/cdn/shop/files/Adventure_Hiking.webp?v=1771507188&amp;width=3840 3840w" alt=""></div>`,
      } as never,
    ];
    const results = new Map<string, string | null>([[wide, token]]);
    applyMediaMirror(draft, results);
    const html = (draft.genericBlocks?.[0] as { html: string }).html;
    expect(html).not.toContain("stepprs.com");
    expect(html).toContain(`src="${token}"`);
    expect(html).toContain(`${token} 375w`);
    expect(html).toContain(`${token} 1100w`);
  });

  test("a file with no mirrored copy keeps its URLs (fail-closed)", () => {
    const draft = fixtureDraft();
    const html0 =
      `<div><img src="https://stepprs.com/cdn/shop/files/Never_Mirrored.webp?v=1&amp;width=800" ` +
      `srcset="//stepprs.com/cdn/shop/files/Never_Mirrored.webp?v=1&amp;width=375 375w" alt=""></div>`;
    draft.genericBlocks = [{ id: "g", html: html0 } as never];
    applyMediaMirror(draft, new Map());
    const html = (draft.genericBlocks?.[0] as { html: string }).html;
    expect(html).toBe(html0);
  });
});
