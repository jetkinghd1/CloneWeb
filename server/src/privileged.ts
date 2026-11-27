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
} from "@hatch/space-sdk";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import {
  brotliDecompressSync,
  gunzipSync,
  inflateSync,
} from "node:zlib";
import { appendFile, mkdir, open } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";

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
  // The store's object_id is sha256(key) hex (verified against
  // blobs/index.sqlite), so no index lookup is needed and the
  // derived path is traversal-proof by construction (hex only).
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
    const objectId = createHash("sha256").update(key).digest("hex");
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
          contentType: blobContentTypeForKey(key),
          chunkBase64: "",
        };
      }
      const buf = Buffer.alloc(want);
      const { bytesRead } = await fh.read(buf, 0, want, args.offset);
      return {
        found: true,
        totalSize: stat.size,
        chunkBytes: bytesRead,
        contentType: blobContentTypeForKey(key),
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
});
