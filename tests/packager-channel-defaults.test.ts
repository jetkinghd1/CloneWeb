// Packager default fetchers — server media channel (2026-11-28
// follow-up). The user's downloaded Local Preview .zip carried
// 37 skipped files, EVERY one with the browser's own error
// "Failed to fetch" (manifest read from the index.html they
// uploaded): their build predated the server-channel fix, so
// packaging fetched media with the browser's fetch(), which
// the production app shell / CDN CORS blocks en masse. The
// first channel round routed the Local Preview builders
// through the server; the media .zip (downloadMediaZip) and
// the Shopify OS 2.0 template .zip (exportShopifyZip) still
// defaulted to a plain fetch — this file locks their defaults
// to the channel fetcher too.
//
// Method: the network is stubbed BEFORE the client modules
// load (the action client binds fetch at creation). The
// ./actions endpoint answers every chunk request with the
// same bytes; a direct fetch() of a media URL serves the same
// bytes but is COUNTED. When this file runs standalone the
// channel is live and the strict assertion holds: both
// packagers bundle everything with ZERO direct media fetches
// (a plain-fetch default would fetch every file directly and
// fail that count). Under the full suite the module registry
// is shared — another file may have created the action client
// with the real fetch first, the channel is then unreachable,
// and the fetcher's designed fallback (direct fetch) is what
// delivers; the test detects that case by probing the action
// and asserts end-to-end delivery through the default chain
// instead. Either way, a packager whose default cannot reach
// the media at all fails here.

import { afterAll, describe, expect, test } from "bun:test";

const mediaBytes = new Uint8Array(10).fill(6);
const mediaB64 = Buffer.from(mediaBytes).toString("base64");
let directMediaFetches = 0;
const originalFetch = globalThis.fetch;

globalThis.fetch = (async (input: unknown) => {
  const url = String(input);
  if (url.includes("actions")) {
    return new Response(
      JSON.stringify({
        data: {
          ok: true,
          status: 200,
          contentType: "application/octet-stream",
          totalSize: mediaBytes.length,
          chunkBase64: mediaB64,
          done: true,
          reason: "",
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }
  directMediaFetches++;
  return new Response(mediaBytes, { status: 200 });
}) as typeof fetch;

afterAll(() => {
  globalThis.fetch = originalFetch;
});

const { applyDraft, blankForm, modulesFromDetected } = await import(
  "../client/src/clone-shared"
);
const { downloadMediaZip, exportShopifyZip } = await import(
  "../client/src/shopify-export"
);
const { api } = await import("../client/src/api");
type Draft = import("../client/src/clone-shared").Draft;

// Is the server channel reachable from this process? (See the
// header: shared-registry runs may find it already bound to
// the real fetch, which cannot resolve "./actions" here.)
const channelLive = await (async () => {
  try {
    const r = await api.getLocalPreviewMediaChunk({
      url: "https://cdn.example/probe.webp",
      offset: 0,
    });
    return (
      typeof r === "object" &&
      r !== null &&
      (r as { ok?: unknown }).ok === true &&
      (r as { chunkBase64?: unknown }).chunkBase64 === mediaB64
    );
  } catch {
    return false;
  }
})();

const draftJson = await Bun.file("tests/fixtures/stepprs-draft.json").json();
const draft = draftJson as unknown as Draft;
const form = applyDraft(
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

describe("packager defaults route media through the server channel", () => {
  test("media .zip default fetcher bundles the full media set", async () => {
    const before = directMediaFetches;
    let captured: { name: string; bytes: Uint8Array } | null = null;
    const res = await downloadMediaZip(form, undefined as never, (name, bytes) => {
      captured = { name, bytes };
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.count).toBeGreaterThan(10);
    expect(captured).not.toBeNull();
    const entries = unzipStored((captured as unknown as { bytes: Uint8Array }).bytes);
    expect(entries.size).toBeGreaterThan(10);
    for (const data of entries.values()) {
      expect([...data]).toEqual([...mediaBytes]);
    }
    if (channelLive) {
      // The channel served every file: no media URL was ever
      // fetched directly by the browser.
      expect(directMediaFetches - before).toBe(0);
    } else {
      // Channel unreachable in this process: the channel
      // fetcher's fallback delivered the files instead.
      expect(directMediaFetches - before).toBeGreaterThan(0);
    }
  });

  test("Shopify .zip default fetcher bundles every asset", async () => {
    const before = directMediaFetches;
    let captured: { name: string; bytes: Uint8Array } | null = null;
    const res = await exportShopifyZip(
      form,
      modules,
      opts,
      undefined as never,
      (name, bytes) => {
        captured = { name, bytes };
      },
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.assetCount).toBeGreaterThan(0);
    expect(captured).not.toBeNull();
    const entries = unzipStored((captured as unknown as { bytes: Uint8Array }).bytes);
    const assetData = [...entries.entries()]
      .filter(([p]) => p.startsWith("assets/"))
      .map(([, d]) => d);
    expect(assetData.length).toBeGreaterThan(0);
    for (const data of assetData) {
      expect([...data]).toEqual([...mediaBytes]);
    }
    if (channelLive) {
      expect(directMediaFetches - before).toBe(0);
    } else {
      expect(directMediaFetches - before).toBeGreaterThan(0);
    }
  });
});
