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
});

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
