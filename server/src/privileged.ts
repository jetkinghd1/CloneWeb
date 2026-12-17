// Privileged host functions for Clone Studio Pro.
//
// The action sandbox forbids Node/Bun host modules in action code,
// so the analyzer's outbound HTTP transport lives here, on the
// host. It deliberately does NOT use the global `fetch`: Bun's
// fetch presents a TLS fingerprint that Shopify's bot protection
// (Cloudflare "Verifying your connection…" challenge) rejects on
// real stores — measured live on stepprs.com: global fetch got a
// 403 challenge on /products/<handle>.js and an ECONNRESET on the
// page itself, while the node:http(s) stack below (and curl, and
// Node's own fetch) received the real 200 responses. Every outbound
// request the analyzer makes — page HTML, the Shopify JSON
// endpoint, media liveness probes and the media mirror downloads —
// goes through this one contract so a store that challenges the
// fetch fingerprint cannot kill an analysis whose page is publicly
// readable in any ordinary client.

import {
  definePrivilegedContracts,
  definePrivilegedHandlers,
  z,
} from "./contracts";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import {
  brotliDecompressSync,
  gunzipSync,
  inflateSync,
} from "node:zlib";
import {
  appendFile,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { bakePreservedSections } from "./baking";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";

export const privileged = definePrivilegedContracts({
  fetchHttp: {
    request: z.object({
      url: z.string().min(1).max(8192),
      method: z.enum(["GET", "HEAD"]).default("GET"),
      headers: z.record(z.string(), z.string()).default({}),
      timeoutMs: z.number().int().min(1000).max(60000).default(20000),
    }),
    response: z.object({
      status: z.number(),
      contentType: z.string(),
      // Base64 so binary media survives the JSON boundary intact.
      bodyBase64: z.string(),
    }),
    capabilities: ["network.fetch"],
    timeoutMs: 70000,
  },
  // Append-only text log on the host (the Wave 0 library growth
  // log, diagnostics/unknown-candidates.jsonl). Lives here — not
  // in action code — because the action sandbox forbids host fs
  // modules and dynamic import() alike (build validation rejected
  // the old `await import("node:fs/promises")` in actions.ts,
  // 2026-11-27). The path is confined to a plain relative .jsonl
  // path by the handler below.
  appendTextFile: {
    request: z.object({
      path: z.string().min(1).max(256),
      contents: z.string().max(1_000_000),
    }),
    response: z.object({
      ok: z.boolean(),
    }),
    capabilities: ["filesystem.write"],
    timeoutMs: 10000,
  },
  // Read one chunk of a stored media blob (Local Preview export
  // channel, 2026-11-28). The browser's own fetch() of the blob
  // route fails en masse inside the production app shell (37/42
  // files skipped while the same files render fine as <img>),
  // so the export fetches stored media through the server: the
  // action decodes the "./blobs/<token>" URL to its key, and this
  // handler reads the object file from the blob store on disk.
  // Use the blob index for object identity and the recorded MIME type.
  // Older unindexed objects use the SHA-256 of the key.
  readBlobChunk: {
    request: z.object({
      token: z.string().min(1).max(4096),
      offset: z.number().int().min(0),
      length: z.number().int().min(1).max(8 * 1024 * 1024),
    }),
    response: z.object({
      found: z.boolean(),
      totalSize: z.number(),
      chunkBytes: z.number(),
      contentType: z.string(),
      chunkBase64: z.string(),
    }),
    capabilities: ["filesystem.read"],
    timeoutMs: 30000,
  },
  // Mirror-time image optimization (2026-11-29): resize an image
  // DOWN to a role ceiling (longest edge) and re-encode as WebP,
  // on the host — the action sandbox has no image engine. The
  // handler is fail-closed: animated images, already-fitting
  // WebP, a missing engine, or any error return the ORIGINAL
  // bytes with optimized=false and a reason, so mirroring never
  // depends on the optimizer existing. SVG/GIF never reach this
  // contract (the caller passes them through untouched).
  optimizeImage: {
    request: z.object({
      bodyBase64: z.string().min(1).max(12_000_000),
      maxEdge: z.number().int().min(64).max(4096),
      quality: z.number().int().min(1).max(100),
      // Responsive variant widths (build 10 media policy v2):
      // extra WebP encodes of the same image at these widths,
      // kept only when each saves ≥25% against the base output.
      variantWidths: z.array(z.number().int().min(64).max(4096)).max(3).default([]),
    }),
    response: z.object({
      optimized: z.boolean(),
      bodyBase64: z.string(),
      width: z.number(),
      height: z.number(),
      reason: z.string(),
      // Dominant colour (average hex) for the frame background
      // while the image loads; "" when it cannot be read.
      dominantColor: z.string().default(""),
      variants: z
        .array(
          z.object({
            width: z.number(),
            height: z.number(),
            bodyBase64: z.string(),
          }),
        )
        .default([]),
    }),
    capabilities: [],
    timeoutMs: 30000,
  },
  // Mirror-time video transcode (2026-11-29, build 10 feasibility
  // gate): H.264 720p-cap re-encode via the bundled ffmpeg-static
  // binary, spawned from the host. Fail-closed exactly like
  // optimizeImage: a missing binary, a failed spawn, or a larger
  // output returns transcoded=false with a reason and the mirror
  // keeps the original bytes (or, past the export budget, the
  // poster + external URL fallback). Ambient clips lose their
  // audio track; UGC keeps it. A WebP poster is extracted from
  // frame ~0.1s at the requested width either way it can.
  transcodeVideo: {
    request: z.object({
      bodyBase64: z.string().min(1).max(30_000_000),
      kind: z.enum(["ambient", "ugc"]),
      posterWidth: z.number().int().min(64).max(2048),
    }),
    response: z.object({
      transcoded: z.boolean(),
      bodyBase64: z.string(),
      posterBase64: z.string(),
      width: z.number(),
      height: z.number(),
      reason: z.string(),
    }),
    capabilities: [],
    timeoutMs: 180000,
  },
  // Stored-object variant of the transcode (Stage-3 fix,
  // 2026-11-29): the base64 contract above fails on real UGC
  // clips in production — every clip whose base64 body passed
  // ~5MB came back as a thrown contract error while the 0.8MB
  // ambient clip passed, i.e. the bridge rejects large request
  // bodies even though large RESPONSES (fetchHttp downloads of
  // the same files) cross fine. This contract moves NO video
  // bytes: the caller stores the original in the blob store
  // first and passes its token (same addressing as
  // readBlobChunk: object_id = sha256(key)); the handler reads
  // the object from disk, transcodes it, writes the result as
  // an UNREGISTERED derived object (<key>-720p), and the caller
  // reads it back via readBlobChunk and stores it under the
  // final key through the platform's own blob writer.
  transcodeStoredVideo: {
    request: z.object({
      token: z.string().min(1).max(4096),
      kind: z.enum(["ambient", "ugc"]),
      posterWidth: z.number().int().min(64).max(2048),
    }),
    response: z.object({
      transcoded: z.boolean(),
      reason: z.string(),
      outputKey: z.string(),
      outputBytes: z.number(),
      posterBase64: z.string(),
      width: z.number(),
      height: z.number(),
    }),
    capabilities: ["filesystem.read", "filesystem.write"],
    timeoutMs: 180000,
  },
  // Delete ONE derived transcode object (cleanup, 2026-11-30):
  // transcodeStoredVideo writes its result as an unregistered
  // <key>-720p object and the mirror reads it back into a
  // registered put — the derived file itself is then garbage
  // that would sit in the store forever. This contract removes
  // it, FAIL-CLOSED on every doubt: the decoded key must carry
  // the exact -720p derivation shape, and the blob registry
  // (blobs/index.sqlite) must hold NO row for that key or that
  // object_id — a registered blob is never deleted, and if the
  // registry cannot be read nothing is deleted at all.
  deleteDerivedBlob: {
    request: z.object({
      token: z.string().min(1).max(4096),
    }),
    response: z.object({
      deleted: z.boolean(),
      reason: z.string(),
      bytes: z.number(),
    }),
    capabilities: ["filesystem.read", "filesystem.write"],
    timeoutMs: 30000,
  },
  // Build 55 — Dual-Viewport Structural Baking (see
  // server/src/baking.ts): replay a Vault capture in headless
  // Chromium at 1440 + 390 and bake the measured layout into
  // each preserved section. The replay drives Playwright, a
  // host-only engine the action sandbox cannot load — and the
  // sandbox also forbids the dynamic module load the action
  // used to reach ./baking (build validation rejects it in
  // action code), so the bake runs behind this contract
  // instead. The
  // caller treats ANY failure as "unbaked draft" (status quo
  // ante), so this handler never needs to fail-soft itself.
  bakeSections: {
    request: z.object({
      renderedHtml: z.string(),
      cssBundle: z.array(z.string()),
      sections: z.array(
        z.object({
          id: z.string(),
          sourceSectionId: z.string().optional(),
          html: z.string(),
        }),
      ),
      // Build 56 (bake aspect guard restored from the 55C
      // inventory): the capture's live geometry map — the
      // guard's ground truth for media aspect stamps.
      geometryMap: z
        .array(
          z.object({
            sec: z.string().optional(),
            tag: z.string(),
            rect: z.tuple([z.number(), z.number(), z.number(), z.number()]),
          }).passthrough(),
        )
        .optional(),
    }),
    response: z.object({
      results: z.array(
        z.object({
          sectionId: z.string(),
          bakedCss: z.string(),
          bakeHits: z.number(),
          neutralizedCount: z.number(),
        }),
      ),
    }),
    capabilities: [],
    timeoutMs: 240000,
  },
});

const BLOB_CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

function blobContentTypeForKey(key: string): string {
  const lower = key.toLowerCase();
  for (const [ext, mime] of Object.entries(BLOB_CONTENT_TYPES)) {
    if (lower.endsWith(ext)) return mime;
  }
  return "application/octet-stream";
}

// Bodies larger than this are refused outright: the analyzer's own
// caps are 8MB per image / 20MB per video, and a product page is a
// few MB at most — anything bigger is not a page the clone pipeline
// can use anyway.
const MAX_BODY_BYTES = 32_000_000;

function rawFetch(
  url: string,
  method: "GET" | "HEAD",
  headers: Record<string, string>,
  timeoutMs: number,
  redirectsLeft: number,
): Promise<{ status: number; contentType: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      reject(new Error(`URL không hợp lệ: ${url}`));
      return;
    }
    const lib = u.protocol === "http:" ? httpRequest : httpsRequest;
    const req = lib(u, { method, headers }, (res) => {
      const status = res.statusCode ?? 0;
      const location = res.headers.location;
      if (
        (status === 301 ||
          status === 302 ||
          status === 303 ||
          status === 307 ||
          status === 308) &&
        location &&
        redirectsLeft > 0
      ) {
        res.resume();
        try {
          resolve(
            rawFetch(
              new URL(location, u).toString(),
              method,
              headers,
              timeoutMs,
              redirectsLeft - 1,
            ),
          );
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)));
        }
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      res.on("data", (c: Buffer) => {
        total += c.length;
        if (total > MAX_BODY_BYTES) {
          req.destroy(
            new Error(`Trang/media quá lớn (> ${MAX_BODY_BYTES} bytes): ${url}`),
          );
          return;
        }
        chunks.push(c);
      });
      res.on("end", () => {
        let body = Buffer.concat(chunks);
        const enc = (res.headers["content-encoding"] ?? "")
          .toLowerCase()
          .trim();
        try {
          if (enc === "gzip") body = gunzipSync(body);
          else if (enc === "deflate") body = inflateSync(body);
          else if (enc === "br") body = brotliDecompressSync(body);
        } catch {
          // Undecodable body: hand back the raw bytes — the caller's
          // own parse/validation decides what to do with them.
        }
        resolve({
          status,
          contentType: res.headers["content-type"] ?? "",
          body,
        });
      });
      res.on("error", reject);
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(
        new Error(`Hết thời gian chờ ${timeoutMs}ms khi tải ${url}`),
      );
    });
    req.on("error", reject);
    req.end();
  });
}

export const privilegedHandlers = definePrivilegedHandlers(privileged, {
  async appendTextFile(args) {
    // Confinement: relative .jsonl path only, no traversal, no
    // absolute paths — this contract exists for the diagnostics
    // growth log and nothing else.
    const p = args.path;
    if (
      p.startsWith("/") ||
      p.includes("..") ||
      p.includes("\\") ||
      !p.endsWith(".jsonl")
    ) {
      return { ok: false };
    }
    try {
      await mkdir(dirname(p), { recursive: true });
      await appendFile(p, args.contents, "utf8");
      return { ok: true };
    } catch {
      return { ok: false };
    }
  },
  async readBlobChunk(args) {
    const empty = {
      found: false,
      totalSize: 0,
      chunkBytes: 0,
      contentType: "",
      chunkBase64: "",
    };
    let key: string;
    try {
      key = Buffer.from(args.token, "base64url").toString("utf8");
    } catch {
      return empty;
    }
    if (!key || key.includes("\0")) return empty;
    type BlobMetadata = { object_id: string | null; content_type: string };
    let metadata: BlobMetadata | null = null;
    const indexPath = join("blobs", "index.sqlite");
    if (await Bun.file(indexPath).exists()) {
      const { Database } = await import("bun:sqlite");
      const db = new Database(indexPath, { readonly: true });
      try {
        metadata = db.query<BlobMetadata, [string]>(
          "SELECT object_id, content_type FROM blobs WHERE key = ?",
        ).get(key);
      } finally {
        db.close();
      }
    }
    const objectId = metadata?.object_id ?? createHash("sha256").update(key).digest("hex");
    if (!/^[a-f0-9]{64}$/.test(objectId)) return empty;
    const contentType = metadata?.content_type || blobContentTypeForKey(key);
    const file = join("blobs", "objects", objectId.slice(0, 2), objectId);
    let fh;
    try {
      fh = await open(file, "r");
    } catch {
      return empty;
    }
    try {
      const stat = await fh.stat();
      const want = Math.max(
        0,
        Math.min(args.length, stat.size - args.offset),
      );
      if (want === 0) {
        return {
          found: true,
          totalSize: stat.size,
          chunkBytes: 0,
          contentType,
          chunkBase64: "",
        };
      }
      const buf = Buffer.alloc(want);
      const { bytesRead } = await fh.read(buf, 0, want, args.offset);
      return {
        found: true,
        totalSize: stat.size,
        chunkBytes: bytesRead,
        contentType,
        chunkBase64: buf.subarray(0, bytesRead).toString("base64"),
      };
    } catch {
      return empty;
    } finally {
      await fh.close().catch(() => {});
    }
  },
  async fetchHttp(args) {
    const r = await rawFetch(
      args.url,
      args.method,
      args.headers,
      args.timeoutMs,
      5,
    );
    return {
      status: r.status,
      contentType: r.contentType,
      bodyBase64: r.body.toString("base64"),
    };
  },
  async optimizeImage(args) {
    const original = Buffer.from(args.bodyBase64, "base64");
    const passthrough = (reason: string, width = 0, height = 0) => ({
      optimized: false,
      bodyBase64: args.bodyBase64,
      width,
      height,
      reason,
      dominantColor: "",
      variants: [] as { width: number; height: number; bodyBase64: string }[],
    });
    // Minimal structural typing for the engine (its own type
    // exports don't survive a dynamic import cleanly).
    interface SharpMeta {
      width?: number;
      height?: number;
      format?: string;
      pages?: number;
    }
    interface SharpPipe {
      metadata(): Promise<SharpMeta>;
      rotate(): SharpPipe;
      resize(opts: {
        width: number;
        height: number;
        fit: string;
        withoutEnlargement: boolean;
      }): SharpPipe;
      webp(opts: { quality: number; smartSubsample?: boolean }): SharpPipe;
      stats(): Promise<{
        dominant?: { r: number; g: number; b: number };
      }>;
      toBuffer(): Promise<Buffer>;
    }
    type SharpFactory = (
      input: Buffer,
      opts?: { failOn?: string },
    ) => SharpPipe;
    let sharp: SharpFactory;
    try {
      sharp = (await import("sharp")).default as unknown as SharpFactory;
    } catch {
      // Engine unavailable in this host build: mirroring keeps
      // the original bytes — visibly, via the reason, never
      // silently pretending optimization happened.
      return passthrough("engine_unavailable");
    }
    try {
      const input = sharp(original, { failOn: "none" });
      const meta = await input.metadata();
      const width = meta.width ?? 0;
      const height = meta.height ?? 0;
      // Animated images (GIF/WebP with frames) pass through —
      // flattening them would destroy the animation.
      if ((meta.pages ?? 1) > 1) return passthrough("animated", width, height);
      if (!width || !height) return passthrough("unreadable", width, height);
      const longest = Math.max(width, height);
      const needsResize = longest > args.maxEdge;
      if (!needsResize && meta.format === "webp") {
        return passthrough("already_webp_within_ceiling", width, height);
      }
      // .rotate() first: EXIF orientation is applied to the
      // pixels before metadata is stripped by the re-encode.
      let pipe = sharp(original, { failOn: "none" }).rotate();
      if (needsResize) {
        pipe = pipe.resize({
          width: args.maxEdge,
          height: args.maxEdge,
          fit: "inside",
          withoutEnlargement: true,
        });
      }
      // smartSubsample everywhere (media policy v2): 4:2:0
      // chroma sampling is the classic blur trap for text and
      // red/orange edges on white — the encoder keeps chroma
      // resolution where it matters.
      const out = await pipe
        .webp({ quality: args.quality, smartSubsample: true })
        .toBuffer();
      // Never ship a LARGER file than the source when nothing was
      // resized away (a tiny already-optimal PNG can grow as WebP
      // at q80 in pathological cases) — resizing is the one case
      // where a bigger byte count is impossible in practice.
      if (!needsResize && out.length >= original.length) {
        return passthrough("no_gain", width, height);
      }
      const outMeta = await sharp(out).metadata();
      const outW = outMeta.width ?? 0;
      const outH = outMeta.height ?? 0;
      // Dominant colour for the loading frame background.
      let dominantColor = "";
      try {
        const st = await sharp(out).stats();
        const d = st.dominant;
        if (d) {
          const hex = (n: number) =>
            Math.max(0, Math.min(255, Math.round(n)))
              .toString(16)
              .padStart(2, "0");
          dominantColor = `#${hex(d.r)}${hex(d.g)}${hex(d.b)}`;
        }
      } catch {
        dominantColor = "";
      }
      // Responsive variants (v2): only from a base output big
      // enough to matter (>80KB), each variant strictly narrower
      // than the base output and saving ≥25% of its bytes.
      const variants: { width: number; height: number; bodyBase64: string }[] =
        [];
      if (out.length > 80_000) {
        for (const vw of args.variantWidths ?? []) {
          if (vw >= outW) continue;
          try {
            const vbuf = await sharp(original, { failOn: "none" })
              .rotate()
              .resize({
                width: vw,
                height: vw,
                fit: "inside",
                withoutEnlargement: true,
              })
              .webp({ quality: args.quality, smartSubsample: true })
              .toBuffer();
            if (vbuf.length <= out.length * 0.75) {
              const vm = await sharp(vbuf).metadata();
              variants.push({
                width: vm.width ?? vw,
                height: vm.height ?? 0,
                bodyBase64: vbuf.toString("base64"),
              });
            }
          } catch {
            // A failed variant is skipped, never fatal.
          }
        }
      }
      return {
        optimized: true,
        bodyBase64: out.toString("base64"),
        width: outW,
        height: outH,
        reason: needsResize ? "resized_to_ceiling" : "reencoded_webp",
        dominantColor,
        variants,
      };
    } catch {
      return passthrough("optimize_failed");
    }
  },
  async transcodeVideo(args) {
    const fail = (reason: string, posterBase64 = "") => ({
      transcoded: false,
      bodyBase64: "",
      posterBase64,
      width: 0,
      height: 0,
      reason,
    });
    let ffmpegPath: string;
    try {
      const mod = await import("ffmpeg-static");
      ffmpegPath = (mod as unknown as { default: string }).default;
      if (!ffmpegPath) return fail("ffmpeg_unavailable");
    } catch {
      return fail("ffmpeg_unavailable");
    }
    const run = (argv: string[], timeoutMs: number) =>
      new Promise<void>((resolve, reject) => {
        execFile(
          ffmpegPath,
          argv,
          { timeout: timeoutMs, maxBuffer: 4_000_000 },
          (err) => (err ? reject(err) : resolve()),
        );
      });
    const original = Buffer.from(args.bodyBase64, "base64");
    let dir = "";
    try {
      dir = await mkdtemp(join(tmpdir(), "csp-ffmpeg-"));
      const inPath = join(dir, "in.mp4");
      const outPath = join(dir, "out.mp4");
      const posterPng = join(dir, "poster.png");
      await writeFile(inPath, original);
      // 720p cap on both axes, aspect preserved, even dimensions
      // for yuv420p. CRF by kind; ambient drops audio entirely,
      // UGC keeps it (optional map — clips without audio pass).
      const scale =
        "scale=min(1280\\,iw):min(1280\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2";
      const argv = [
        "-y",
        "-i",
        inPath,
        "-vf",
        scale,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        args.kind === "ambient" ? "26" : "28",
        "-maxrate",
        "1500k",
        "-bufsize",
        "3000k",
        "-pix_fmt",
        "yuv420p",
        ...(args.kind === "ambient"
          ? ["-an"]
          : ["-c:a", "aac", "-b:a", "96k"]),
        "-movflags",
        "+faststart",
        outPath,
      ];
      await run(argv, 150_000);
      const out = await readFile(outPath);
      // Poster from ~0.1s, converted to WebP via sharp (same
      // guarded engine load as optimizeImage).
      let posterBase64 = "";
      let width = 0;
      let height = 0;
      try {
        await run(
          [
            "-y",
            "-ss",
            "0.1",
            "-i",
            inPath,
            "-frames:v",
            "1",
            "-vf",
            `scale=${args.posterWidth}:-2`,
            posterPng,
          ],
          30_000,
        );
        const png = await readFile(posterPng);
        const sharpMod = await import("sharp");
        const sharp = sharpMod.default as unknown as (
          input: Buffer,
          opts?: { failOn?: string },
        ) => {
          metadata(): Promise<{ width?: number; height?: number }>;
          webp(opts: { quality: number }): {
            toBuffer(): Promise<Buffer>;
          };
          resize(opts: {
            width: number;
            height: number;
            fit: string;
            withoutEnlargement: boolean;
          }): {
            webp(opts: { quality: number }): {
              toBuffer(): Promise<Buffer>;
            };
          };
        };
        const meta = await sharp(png, { failOn: "none" }).metadata();
        width = meta.width ?? 0;
        height = meta.height ?? 0;
        const webp = await sharp(png, { failOn: "none" })
          .webp({ quality: 80 })
          .toBuffer();
        posterBase64 = webp.toString("base64");
      } catch {
        posterBase64 = "";
      }
      if (out.length >= original.length) {
        // No gain: keep the original video; the poster is still
        // a win and travels back on its own.
        return {
          transcoded: false,
          bodyBase64: "",
          posterBase64,
          width,
          height,
          reason: "no_gain",
        };
      }
      return {
        transcoded: true,
        bodyBase64: out.toString("base64"),
        posterBase64,
        width,
        height,
        reason: "transcoded_720p",
      };
    } catch {
      return fail("transcode_failed");
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  },

  async transcodeStoredVideo(args) {
    const fail = (reason: string) => ({
      transcoded: false,
      reason,
      outputKey: "",
      outputBytes: 0,
      posterBase64: "",
      width: 0,
      height: 0,
    });
    let key: string;
    try {
      key = Buffer.from(args.token, "base64url").toString("utf8");
    } catch {
      return fail("bad_token");
    }
    if (!key || key.includes("\0")) return fail("bad_token");
    const objectId = createHash("sha256").update(key).digest("hex");
    const inFile = join("blobs", "objects", objectId.slice(0, 2), objectId);
    let original: Buffer;
    try {
      original = await readFile(inFile);
    } catch {
      return fail("source_missing");
    }
    let ffmpegPath: string;
    try {
      const mod = await import("ffmpeg-static");
      ffmpegPath = (mod as unknown as { default: string }).default;
      if (!ffmpegPath) return fail("ffmpeg_unavailable");
    } catch {
      return fail("ffmpeg_unavailable");
    }
    const run = (argv: string[], timeoutMs: number) =>
      new Promise<void>((resolve, reject) => {
        execFile(
          ffmpegPath,
          argv,
          { timeout: timeoutMs, maxBuffer: 4_000_000 },
          (err) => (err ? reject(err) : resolve()),
        );
      });
    let dir = "";
    try {
      dir = await mkdtemp(join(tmpdir(), "csp-ffmpeg-"));
      const outPath = join(dir, "out.mp4");
      const posterPng = join(dir, "poster.png");
      // Same encode policy as transcodeVideo (720p cap, CRF by
      // kind, ambient drops audio, UGC keeps it).
      const scale =
        "scale=min(1280\\,iw):min(1280\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2";
      await run(
        [
          "-y",
          "-i",
          inFile,
          "-vf",
          scale,
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          args.kind === "ambient" ? "26" : "28",
          "-maxrate",
          "1500k",
          "-bufsize",
          "3000k",
          "-pix_fmt",
          "yuv420p",
          ...(args.kind === "ambient"
            ? ["-an"]
            : ["-c:a", "aac", "-b:a", "96k"]),
          "-movflags",
          "+faststart",
          outPath,
        ],
        150_000,
      );
      const out = await readFile(outPath);
      let posterBase64 = "";
      let width = 0;
      let height = 0;
      try {
        await run(
          [
            "-y",
            "-ss",
            "0.1",
            "-i",
            inFile,
            "-frames:v",
            "1",
            "-vf",
            `scale=${args.posterWidth}:-2`,
            posterPng,
          ],
          30_000,
        );
        const png = await readFile(posterPng);
        const sharpMod = await import("sharp");
        const sharp = sharpMod.default as unknown as (
          input: Buffer,
          opts?: { failOn?: string },
        ) => {
          metadata(): Promise<{ width?: number; height?: number }>;
          webp(opts: { quality: number }): {
            toBuffer(): Promise<Buffer>;
          };
        };
        const meta = await sharp(png, { failOn: "none" }).metadata();
        width = meta.width ?? 0;
        height = meta.height ?? 0;
        const webp = await sharp(png, { failOn: "none" })
          .webp({ quality: 80 })
          .toBuffer();
        posterBase64 = webp.toString("base64");
      } catch {
        posterBase64 = "";
      }
      if (out.length >= original.length) {
        return {
          transcoded: false,
          reason: "no_gain",
          outputKey: "",
          outputBytes: 0,
          posterBase64,
          width,
          height,
        };
      }
      const outputKey = key.toLowerCase().endsWith(".mp4")
        ? `${key.slice(0, -4)}-720p.mp4`
        : `${key}-720p`;
      const outId = createHash("sha256").update(outputKey).digest("hex");
      const outFile = join("blobs", "objects", outId.slice(0, 2), outId);
      await mkdir(dirname(outFile), { recursive: true });
      await writeFile(outFile, out);
      return {
        transcoded: true,
        reason: "transcoded_720p",
        outputKey,
        outputBytes: out.length,
        posterBase64,
        width,
        height,
      };
    } catch {
      return fail("transcode_failed");
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  },

  async deleteDerivedBlob(args) {
    const fail = (reason: string) => ({ deleted: false, reason, bytes: 0 });
    let key: string;
    try {
      key = Buffer.from(args.token, "base64url").toString("utf8");
    } catch {
      return fail("bad_token");
    }
    if (!key || key.includes("\0")) return fail("bad_token");
    // Only the exact shapes transcodeStoredVideo produces:
    // "<stem>-720p.mp4" or "<stem>-720p". Anything else is not
    // a derived object and is never touched.
    if (!/-720p(\.[a-z0-9]+)?$/i.test(key)) return fail("not_derived");
    const objectId = createHash("sha256").update(key).digest("hex");
    // Registry gate: a row for this key OR this object_id means
    // the platform owns the object — refuse. If the registry
    // cannot be read, refuse too (fail-closed).
    try {
      const { Database } = await import("bun:sqlite");
      const db = new Database(join("blobs", "index.sqlite"), {
        readonly: true,
      });
      try {
        const byKey = db
          .query("SELECT object_id FROM blobs WHERE key = ?")
          .get(key);
        const byId = db
          .query("SELECT key FROM blobs WHERE object_id = ?")
          .get(objectId);
        if (byKey || byId) return fail("registered");
      } finally {
        db.close();
      }
    } catch {
      return fail("registry_unavailable");
    }
    const file = join("blobs", "objects", objectId.slice(0, 2), objectId);
    let size = 0;
    try {
      size = (await stat(file)).size;
    } catch {
      return fail("not_found");
    }
    try {
      await rm(file);
    } catch {
      return fail("delete_failed");
    }
    return { deleted: true, reason: "deleted", bytes: size };
  },

  async bakeSections(args) {
    const results = await bakePreservedSections({
      renderedHtml: args.renderedHtml,
      cssBundle: args.cssBundle,
      sections: args.sections,
      geometryMap: args.geometryMap,
    });
    return { results };
  },
});
