// Local Preview Bundle (.zip) — user request 2026-11-27 18:37:
// the editor's "Local Preview (.zip)" menu item packages the
// CURRENT draft as index.html + blobs/ (real media files at the
// relative paths the HTML uses) so the clone can be opened from a
// local folder in Chrome. These tests pin the builder's contract
// with an injected fetcher: the snapshot meta, the reference
// rewriting, the MO-XEM instructions, and the 150MB size guard.

import { describe, expect, test } from "bun:test";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
  type CloneForm,
  type Draft,
} from "../client/src/clone-shared";
import {
  downloadLocalPreviewZip,
  LOCAL_PREVIEW_CAP_BYTES,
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

function unzipStored(bytes: Uint8Array): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  let off = 0;
  while (off + 30 <= bytes.length) {
    if (view.getUint32(off, true) !== 0x04034b50) break;
    const size = view.getUint32(off + 18, true);
    const nameLen = view.getUint16(off + 26, true);
    const extraLen = view.getUint16(off + 28, true);
    const name = dec.decode(bytes.subarray(off + 30, off + 30 + nameLen));
    const dataStart = off + 30 + nameLen + extraLen;
    out.set(name, bytes.subarray(dataStart, dataStart + size));
    off = dataStart + size;
  }
  return out;
}

const smallFetcher = async (url: string) =>
  new Uint8Array(url.includes(".mp4") ? 64 : 16).fill(7);

async function buildBundle(fetcher = smallFetcher) {
  let captured: { name: string; bytes: Uint8Array } | null = null;
  const res = await downloadLocalPreviewZip(
    form,
    modules,
    opts,
    {
      sourceUrl: "https://stepprs.com/products/massage",
      gateReport: { issueCount: 0 },
    },
    fetcher,
    (name, bytes) => {
      captured = { name, bytes };
    },
  );
  if (!res.ok) throw new Error(`bundle failed: ${res.errors.join("; ")}`);
  if (!captured) throw new Error("no download captured");
  return { res, captured: captured as { name: string; bytes: Uint8Array } };
}

describe("Local Preview Bundle", () => {
  test("packages index.html + MO-XEM.txt + blobs/ media", async () => {
    const { res, captured } = await buildBundle();
    expect(captured.name).toBe("clone-preview-massage-insoles.zip");
    expect(res.fileCount).toBeGreaterThan(10);
    const files = unzipStored(captured.bytes);
    expect(files.has("index.html")).toBe(true);
    expect(files.has("MO-XEM.txt")).toBe(true);
    const blobNames = [...files.keys()].filter((n) =>
      n.startsWith("blobs/"),
    );
    expect(blobNames.length).toBe(res.fileCount);
    expect(
      blobNames.some((n) => n.endsWith(".mp4")),
      "the intro video ships as a real file",
    ).toBe(true);
    const readme = new TextDecoder().decode(files.get("MO-XEM.txt"));
    expect(readme).toContain(
      "Giải nén cả thư mục, rồi mở file index.html bằng Chrome. Đừng tách index.html ra khỏi thư mục blobs.",
    );
  });

  test("index.html carries the snapshot meta and local references", async () => {
    const { captured } = await buildBundle();
    const files = unzipStored(captured.bytes);
    const html = new TextDecoder().decode(files.get("index.html"));
    const metaMatch = html.match(
      /<script id="csp-snapshot-meta" type="application\/json">([\s\S]*?)<\/script>/,
    );
    expect(metaMatch).not.toBeNull();
    const meta = JSON.parse(metaMatch![1]!);
    expect(meta.sourceUrl).toBe("https://stepprs.com/products/massage");
    expect(typeof meta.exportedAt).toBe("string");
    expect(meta.gateReport).toEqual({ issueCount: 0 });
    expect(meta.mediaManifest.files.length).toBeGreaterThan(10);
    expect(meta.mediaManifest.omitted).toEqual([]);
    expect(meta.mediaManifest.capBytes).toBe(LOCAL_PREVIEW_CAP_BYTES);
    // The ambient video's CDN src is rewritten to its bundled
    // relative path, and the manifest names that same path. (The
    // manifest itself keeps the original URLs as provenance, so
    // assert on the markup with the meta block stripped.)
    expect(html).toContain('src="./blobs/');
    const markupOnly = html.replace(metaMatch![0], "");
    expect(markupOnly).not.toContain("stepprs.com/cdn/shop/videos");
    const videoEntry = meta.mediaManifest.files.find(
      (f: { kind: string }) => f.kind === "video",
    );
    expect(videoEntry?.path.startsWith("blobs/")).toBe(true);
    expect(html).toContain(`./${videoEntry.path}`);
  });

  test("size guard omits the largest files and reports them", async () => {
    const hugeFetcher = async (url: string) =>
      url.includes(".mp4")
        ? new Uint8Array(LOCAL_PREVIEW_CAP_BYTES + 1024)
        : new Uint8Array(16).fill(3);
    const { res, captured } = await buildBundle(hugeFetcher);
    expect(res.omitted.length).toBeGreaterThan(0);
    expect(res.omitted[0]!.url).toContain(".mp4");
    const files = unzipStored(captured.bytes);
    expect(
      [...files.keys()].some((n) => n.endsWith(".mp4")),
      "the oversized video is not in the folder",
    ).toBe(false);
    const html = new TextDecoder().decode(files.get("index.html"));
    const meta = JSON.parse(
      html.match(
        /<script id="csp-snapshot-meta" type="application\/json">([\s\S]*?)<\/script>/,
      )![1]!,
    );
    expect(meta.mediaManifest.omitted.length).toBe(res.omitted.length);
    // An omitted external file keeps its original CDN reference,
    // so the preview still shows it when opened online.
    expect(html).toContain("stepprs.com/cdn/shop/videos");
  });
});
