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
  buildLocalPreviewFiles,
  checkLocalPreviewBridge,
  createServerMediaFetcher,
  downloadLocalPreviewZip,
  downloadMediaZip,
  exportShopifyZip,
  LOCAL_PREVIEW_CAP_BYTES,
  pushLocalPreviewToBridge,
  type LocalPreviewMediaChunk,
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

describe("Local Preview Bridge (1 click)", () => {
  test("the shared builder's file list is exactly what the .zip carries", async () => {
    const built = await buildLocalPreviewFiles(
      form,
      modules,
      opts,
      { sourceUrl: "https://stepprs.com/products/massage" },
      smallFetcher,
    );
    if (!built.ok) throw new Error(`build failed: ${built.errors.join("; ")}`);
    const paths = built.files.map((f) => f.path);
    expect(paths[0]).toBe("index.html");
    expect(paths).toContain("MO-XEM.txt");
    expect(paths.filter((p) => p.startsWith("blobs/")).length).toBe(
      built.fileCount,
    );
    expect(paths.some((p) => p.endsWith(".mp4"))).toBe(true);
    const html = new TextDecoder().decode(built.files[0]!.data);
    expect(html).toContain('id="csp-snapshot-meta"');
    // Same list, zipped: identical path set.
    const { captured } = await buildBundle();
    expect([...unzipStored(captured.bytes).keys()].sort()).toEqual(
      [...paths].sort(),
    );
  });

  const healthyFetch = async (url: string) => {
    if (url.endsWith("/health")) {
      return new Response(
        JSON.stringify({
          ok: true,
          app: "clone-studio-preview-bridge",
          version: 1,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    throw new Error(`unexpected fetch ${url}`);
  };

  test("health check accepts only the bridge's own identity", async () => {
    expect(await checkLocalPreviewBridge("http://127.0.0.1:4173", 100, healthyFetch)).toBe(true);
    const wrongApp = async () =>
      new Response(JSON.stringify({ ok: true, app: "something-else" }), {
        status: 200,
      });
    expect(await checkLocalPreviewBridge("http://127.0.0.1:4173", 100, wrongApp)).toBe(false);
    const down = async () => {
      throw new Error("ECONNREFUSED");
    };
    expect(await checkLocalPreviewBridge("http://127.0.0.1:4173", 100, down)).toBe(false);
  });

  test("push POSTs the file list as JSON base64 and returns the tab URL", async () => {
    const built = await buildLocalPreviewFiles(
      form,
      modules,
      opts,
      { sourceUrl: "https://stepprs.com/products/massage" },
      smallFetcher,
    );
    if (!built.ok) throw new Error("build failed");
    let seenUrl = "";
    let seenInit: RequestInit | undefined;
    const pushFetch = async (url: string, init?: RequestInit) => {
      seenUrl = url;
      seenInit = init;
      return new Response(
        JSON.stringify({ ok: true, url: "http://127.0.0.1:4173/" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };
    const res = await pushLocalPreviewToBridge(
      built.files,
      "http://127.0.0.1:4173",
      pushFetch,
    );
    expect(res).toEqual({ ok: true, url: "http://127.0.0.1:4173/" });
    expect(seenUrl).toBe("http://127.0.0.1:4173/preview");
    expect(seenInit?.method).toBe("POST");
    const payload = JSON.parse(String(seenInit?.body)) as {
      files: { path: string; base64: string }[];
    };
    expect(payload.files.map((f) => f.path)).toEqual(
      built.files.map((f) => f.path),
    );
    // Base64 round-trips back to the exact bytes.
    const roundTripped = payload.files.map((f) =>
      Buffer.from(f.base64, "base64"),
    );
    for (let i = 0; i < built.files.length; i += 1) {
      expect(Buffer.from(built.files[i]!.data).equals(roundTripped[i]!)).toBe(
        true,
      );
    }
    const failing = async () => new Response("nope", { status: 500 });
    const failed = await pushLocalPreviewToBridge(
      built.files,
      "http://127.0.0.1:4173",
      failing,
    );
    expect(failed.ok).toBe(false);
  });
});

describe("Local Preview — skip-and-report (2026-11-28)", () => {
  test("a dead CDN file no longer aborts the bundle: zip ships, skipped is recorded, original URL stays", async () => {
    const deadName = "Social_pickleball.webp";
    let deadCalls = 0;
    const flakyFetcher = async (url: string) => {
      if (url.includes(deadName)) {
        deadCalls++;
        throw new Error("HTTP 404");
      }
      return new Uint8Array(url.includes(".mp4") ? 64 : 16).fill(7);
    };
    const { res, captured } = await buildBundle(flakyFetcher);
    // The bundle shipped despite the dead file…
    expect(res.fileCount).toBeGreaterThan(10);
    // …the dead file was retried exactly once (2 attempts total)…
    expect(deadCalls).toBe(2);
    // …and reported with its original URL + parsed HTTP status.
    expect(res.skipped.length).toBe(1);
    expect(res.skipped[0]!.originalUrl).toContain(deadName);
    expect(res.skipped[0]!.status).toBe(404);
    expect(res.skipped[0]!.path).toContain(deadName);
    const files = unzipStored(captured.bytes);
    expect(
      [...files.keys()].some((n) => n.includes(deadName)),
      "the dead file is not in the folder",
    ).toBe(false);
    const html = new TextDecoder().decode(files.get("index.html"));
    // The original CDN URL stays in the markup (loads when online)…
    const markupOnly = html.replace(
      /<script id="csp-snapshot-meta"[\s\S]*?<\/script>/,
      "",
    );
    expect(markupOnly).toContain(deadName);
    // …and the skipped entry is recorded in the snapshot manifest.
    const meta = JSON.parse(
      html.match(
        /<script id="csp-snapshot-meta" type="application\/json">([\s\S]*?)<\/script>/,
      )![1]!,
    );
    expect(meta.mediaManifest.skipped.length).toBe(1);
    expect(meta.mediaManifest.skipped[0].originalUrl).toContain(deadName);
    expect(meta.mediaManifest.skipped[0].status).toBe(404);
  });

  test("a fetcher that succeeds on the retry is bundled, not skipped", async () => {
    let calls = 0;
    const onceFlaky = async (url: string) => {
      calls++;
      if (calls === 1) throw new Error("aborted");
      return new Uint8Array(16).fill(3);
    };
    const built = await buildLocalPreviewFiles(
      form,
      modules,
      opts,
      { sourceUrl: "https://stepprs.com/products/massage" },
      onceFlaky,
    );
    if (!built.ok) throw new Error(built.errors.join("; "));
    expect(built.skipped.length).toBe(0);
    expect(built.fileCount).toBeGreaterThan(10);
  });

  test("a hanging fetcher times out, retries once, then skips — the bundle still ships", async () => {
    let calls = 0;
    const hanging = async (_url: string) => {
      calls++;
      return new Promise<Uint8Array>(() => {});
    };
    const built = await buildLocalPreviewFiles(
      form,
      modules,
      opts,
      { sourceUrl: "https://stepprs.com/products/massage" },
      hanging as (url: string) => Promise<Uint8Array>,
      { timeoutMs: 40, attempts: 2 },
    );
    if (!built.ok) throw new Error(built.errors.join("; "));
    expect(built.fileCount).toBe(0);
    expect(built.skipped.length).toBeGreaterThan(10);
    expect(built.skipped[0]!.reason).toContain("timeout");
    expect(built.skipped[0]!.status).toBeNull();
    // Every candidate got exactly 2 attempts (1 + 1 retry).
    expect(calls).toBe(built.skipped.length * 2);
  });
});

describe("Local Preview — server media channel (2026-11-28)", () => {
  // The production defect: the browser's own fetch() of the blob
  // route failed for 37/42 files in the app shell while the same
  // media rendered fine in the canvas. The default fetcher now
  // assembles files from server chunks (getLocalPreviewMediaChunk).
  const CHUNK = 4;
  function chunkCaller(store: Map<string, Uint8Array>, dead?: string) {
    return async (
      url: string,
      offset: number,
    ): Promise<LocalPreviewMediaChunk> => {
      if (dead && url.includes(dead)) {
        return {
          ok: false,
          status: 404,
          contentType: "",
          totalSize: 0,
          chunkBase64: "",
          done: true,
          reason: "HTTP 404",
        };
      }
      const body = store.get(url) ?? new Uint8Array(10).fill(5);
      const slice = body.subarray(offset, offset + CHUNK);
      return {
        ok: true,
        status: 200,
        contentType: "application/octet-stream",
        totalSize: body.length,
        chunkBase64: Buffer.from(slice).toString("base64"),
        done: offset + slice.length >= body.length,
        reason: "",
      };
    };
  }

  test("assembles a file from multiple offset chunks, byte-exact", async () => {
    const body = new Uint8Array(11).map((_, i) => i * 7);
    const fetcher = createServerMediaFetcher(
      chunkCaller(new Map([["./blobs/TOKEN", body]])),
      async () => {
        throw new Error("fallback must not run");
      },
    );
    const out = await fetcher("./blobs/TOKEN");
    expect([...out]).toEqual([...body]);
  });

  test("a server verdict (ok=false) throws with its HTTP status — no fallback", async () => {
    let fallbackCalls = 0;
    const fetcher = createServerMediaFetcher(
      chunkCaller(new Map(), "dead-file"),
      async () => {
        fallbackCalls++;
        return new Uint8Array(1);
      },
    );
    await expect(fetcher("https://cdn.example/dead-file.webp")).rejects.toThrow(
      "HTTP 404",
    );
    expect(fallbackCalls).toBe(0);
  });

  test("a dead action channel falls back to the direct fetch", async () => {
    const fetcher = createServerMediaFetcher(
      async () => {
        throw new Error("action unavailable");
      },
      async () => new Uint8Array(3).fill(9),
    );
    expect([...(await fetcher("./blobs/TOKEN"))]).toEqual([9, 9, 9]);
    // A malformed chunk response is also a channel failure.
    const fetcher2 = createServerMediaFetcher(
      async () => ({ nope: true }) as unknown as LocalPreviewMediaChunk,
      async () => new Uint8Array(2).fill(4),
    );
    expect([...(await fetcher2("./blobs/TOKEN"))]).toEqual([4, 4]);
  });

  test("the builder bundles the full media set through the channel; only the genuinely dead file skips", async () => {
    const fetcher = createServerMediaFetcher(
      chunkCaller(new Map(), "Social_pickleball"),
    );
    const built = await buildLocalPreviewFiles(
      form,
      modules,
      opts,
      { sourceUrl: "https://stepprs.com/products/massage" },
      fetcher,
    );
    if (!built.ok) throw new Error(built.errors.join("; "));
    expect(built.fileCount).toBeGreaterThan(10);
    for (const s of built.skipped) {
      expect(s.originalUrl).toContain("Social_pickleball");
      expect(s.status).toBe(404);
    }
  });

  // The two packagers that still defaulted to a plain browser
  // fetch() after the first channel round (2026-11-28 follow-up,
  // user's downloaded .zip carried 37 "Failed to fetch" skips):
  // the media .zip and the Shopify OS 2.0 template .zip. Their
  // default fetcher must be the server channel — proven here by
  // stubbing the network: the action endpoint answers in ≤4MB
  // chunks, and a plain fetch() of any media URL throws exactly
  // like the production shell ("Failed to fetch"). If either
  // packager regresses to a direct fetch, its download fails.
  test("media .zip and Shopify .zip defaults fetch through the server channel, never a plain fetch", async () => {
    const mediaBytes = new Uint8Array(10).fill(6);
    const b64 = Buffer.from(mediaBytes).toString("base64");
    const originalFetch = globalThis.fetch;
    let directMediaFetches = 0;
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input);
      if (url.includes("actions")) {
        return new Response(
          JSON.stringify({
            result: {
              ok: true,
              status: 200,
              contentType: "application/octet-stream",
              totalSize: mediaBytes.length,
              chunkBase64: b64,
              done: true,
              reason: "",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      directMediaFetches++;
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    try {
      let mediaZip: { name: string; bytes: Uint8Array } | null = null;
      const mediaRes = await downloadMediaZip(
        form,
        undefined as never,
        (name, bytes) => {
          mediaZip = { name, bytes };
        },
      );
      expect(mediaRes.ok).toBe(true);
      if (mediaRes.ok) expect(mediaRes.count).toBeGreaterThan(10);
      expect(mediaZip).not.toBeNull();
      const mediaEntries = unzipStored(
        (mediaZip as { bytes: Uint8Array }).bytes,
      );
      expect(mediaEntries.size).toBeGreaterThan(10);
      for (const data of mediaEntries.values()) {
        expect([...data]).toEqual([...mediaBytes]);
      }

      let shopZip: { name: string; bytes: Uint8Array } | null = null;
      const shopRes = await exportShopifyZip(
        form,
        modules,
        opts,
        undefined as never,
        (name, bytes) => {
          shopZip = { name, bytes };
        },
      );
      expect(shopRes.ok).toBe(true);
      if (shopRes.ok) expect(shopRes.assetCount).toBeGreaterThan(0);
      expect(shopZip).not.toBeNull();
      const shopEntries = unzipStored((shopZip as { bytes: Uint8Array }).bytes);
      const assetData = [...shopEntries.entries()]
        .filter(([p]) => p.startsWith("assets/"))
        .map(([, d]) => d);
      expect(assetData.length).toBeGreaterThan(0);
      for (const data of assetData) {
        expect([...data]).toEqual([...mediaBytes]);
      }
      // The channel fallback never engaged: no media URL was ever
      // fetched directly by the browser.
      expect(directMediaFetches).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
