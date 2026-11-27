// Server media channel — privileged readBlobChunk (2026-11-28).
//
// The Local Preview defect on the user's machine: the browser's
// fetch() of the blob route failed for 37/42 stored files inside
// the production app shell while the same files rendered fine in
// the editor canvas. Stored media is therefore read through the
// server: the privileged host handler resolves a "./blobs/<token>"
// URL to its object file (object_id = sha256(key) hex, the blob
// store's own layout — verified against blobs/index.sqlite) and
// returns byte chunks. This test writes a synthetic object into
// the real store layout, reads it back in chunks through the
// actual handler, and cleans up after itself.

import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { privilegedHandlers } from "../server/src/privileged";

type ReadBlobChunk = (args: {
  token: string;
  offset: number;
  length: number;
}) => Promise<{
  found: boolean;
  totalSize: number;
  chunkBytes: number;
  contentType: string;
  chunkBase64: string;
}>;

const entry = privilegedHandlers.entries.find(
  (e) => e.contract.name === "readBlobChunk",
);
if (!entry) throw new Error("readBlobChunk privileged handler missing");
const readBlobChunk = entry.handler as unknown as ReadBlobChunk;

const key = "analysis-media/testchan/unit-test-image.jpg";
const token = Buffer.from(key).toString("base64url");
const objectId = createHash("sha256").update(key).digest("hex");
const dir = join("blobs", "objects", objectId.slice(0, 2));
const file = join(dir, objectId);
const body = new Uint8Array(2500).map((_, i) => (i * 31) % 256);
mkdirSync(dir, { recursive: true });
writeFileSync(file, body);

afterAll(() => {
  if (existsSync(file)) rmSync(file);
});

describe("privileged readBlobChunk", () => {
  test("reads a stored blob back in chunks, byte-exact, with its content type", async () => {
    const parts: Buffer[] = [];
    let offset = 0;
    for (let guard = 0; guard < 10; guard++) {
      const r = await readBlobChunk({ token, offset, length: 1000 });
      expect(r.found).toBe(true);
      expect(r.totalSize).toBe(body.length);
      expect(r.contentType).toBe("image/jpeg");
      parts.push(Buffer.from(r.chunkBase64, "base64"));
      offset += r.chunkBytes;
      if (offset >= r.totalSize) break;
    }
    expect(Buffer.concat(parts).equals(Buffer.from(body))).toBe(true);
  });

  test("an unknown token reports found=false (the action turns it into a 404 skip)", async () => {
    const r = await readBlobChunk({
      token: Buffer.from("analysis-media/nope/missing.png").toString(
        "base64url",
      ),
      offset: 0,
      length: 100,
    });
    expect(r.found).toBe(false);
    expect(r.chunkBase64).toBe("");
  });
});
