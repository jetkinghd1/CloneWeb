// Derived-blob cleanup (2026-11-30): transcodeStoredVideo
// writes its result as an UNREGISTERED <key>-720p object; the
// mirror reads it back into a registered put and the derived
// file is garbage from that moment. deleteDerivedBlob removes
// exactly those files, fail-closed: the key must carry the
// -720p derivation shape AND the blob registry must hold no
// row for the key or the object_id. These tests write
// synthetic objects into the real store layout (plus one
// synthetic registry row for the protected case) and clean up
// after themselves, following server-media-channel.test.ts.
import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { privilegedHandlers } from "../server/src/privileged";

type DeleteDerivedBlob = (args: { token: string }) => Promise<{
  deleted: boolean;
  reason: string;
  bytes: number;
}>;

const entry = privilegedHandlers.entries.find(
  (e) => e.contract.name === "deleteDerivedBlob",
);
if (!entry) throw new Error("deleteDerivedBlob privileged handler missing");
const deleteDerivedBlob = entry.handler as unknown as DeleteDerivedBlob;

const tokenOf = (key: string) => Buffer.from(key).toString("base64url");
const objectIdOf = (key: string) =>
  createHash("sha256").update(key).digest("hex");
const fileOf = (key: string) => {
  const id = objectIdOf(key);
  return join("blobs", "objects", id.slice(0, 2), id);
};
const writeObject = (key: string, bytes: number) => {
  const file = fileOf(key);
  mkdirSync(join("blobs", "objects", objectIdOf(key).slice(0, 2)), {
    recursive: true,
  });
  writeFileSync(file, new Uint8Array(bytes).map((_, i) => (i * 17) % 256));
  return file;
};

const ORPHAN_KEY = "analysis-media/testchan/unit-test-clip-720p.mp4";
const PLAIN_KEY = "analysis-media/testchan/unit-test-clip.mp4";
const REGISTERED_KEY = "analysis-media/testchan/unit-test-reg-720p.mp4";
const MISSING_KEY = "analysis-media/testchan/unit-test-gone-720p.mp4";

const orphanFile = writeObject(ORPHAN_KEY, 4321);
const plainFile = writeObject(PLAIN_KEY, 1234);
const registeredFile = writeObject(REGISTERED_KEY, 987);

const db = new Database(join("blobs", "index.sqlite"));
db.run(
  "INSERT OR REPLACE INTO blobs (key, content_type, size_bytes, etag, visibility, created_at_ms, updated_at_ms, object_id) VALUES (?, 'video/mp4', 987, 'test-etag', 'private', 1, 1, ?)",
  [REGISTERED_KEY, objectIdOf(REGISTERED_KEY)],
);
db.close();

afterAll(() => {
  const cleanup = new Database(join("blobs", "index.sqlite"));
  cleanup.run("DELETE FROM blobs WHERE key = ?", [REGISTERED_KEY]);
  cleanup.close();
  for (const f of [orphanFile, plainFile, registeredFile]) {
    if (existsSync(f)) rmSync(f);
  }
});

describe("privileged deleteDerivedBlob — fail-closed cleanup", () => {
  test("deletes an unregistered -720p object and reports its bytes", async () => {
    const r = await deleteDerivedBlob({ token: tokenOf(ORPHAN_KEY) });
    expect(r.deleted).toBe(true);
    expect(r.bytes).toBe(4321);
    expect(existsSync(orphanFile)).toBe(false);
  });

  test("refuses a non-derived key — the object stays intact", async () => {
    const r = await deleteDerivedBlob({ token: tokenOf(PLAIN_KEY) });
    expect(r.deleted).toBe(false);
    expect(r.reason).toBe("not_derived");
    expect(existsSync(plainFile)).toBe(true);
  });

  test("refuses a REGISTERED derived-shaped key — registered blobs are never deleted", async () => {
    const r = await deleteDerivedBlob({ token: tokenOf(REGISTERED_KEY) });
    expect(r.deleted).toBe(false);
    expect(r.reason).toBe("registered");
    expect(existsSync(registeredFile)).toBe(true);
  });

  test("a missing derived object reports not_found", async () => {
    const r = await deleteDerivedBlob({ token: tokenOf(MISSING_KEY) });
    expect(r.deleted).toBe(false);
    expect(r.reason).toBe("not_found");
  });

  test("the contract is wired end to end (handler, generated copy, mirror call)", async () => {
    const priv = await Bun.file("server/src/privileged.ts").text();
    const gen = await Bun.file(
      "server/.generated/privileged.contract.ts",
    ).text();
    const actions = await Bun.file("server/src/actions.ts").text();
    expect(priv).toContain("deleteDerivedBlob");
    expect(gen).toContain("deleteDerivedBlob");
    expect(actions).toContain("privileged.deleteDerivedBlob");
  });
});
