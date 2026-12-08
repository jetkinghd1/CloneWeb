// Build 62 · WS-A — one shared Stage-3 surface + pinned
// captures + draft provenance.
//
// (1) The formal verify route measures through the
// capturedViewport emulator: buildVerificationFiles with a
// viewport emits the emulator host as index.html and the
// package (probe inside) under pkg/; without a viewport the
// legacy flat layout is byte-for-byte the old contract.
// (2) The pinned capture set: benchmark drafts build only
// from the pinned generation; provenance blockers name a
// wrong capture or a stale creating build.
// (3) The write path keeps what extraction measured:
// serializeDraft round-trips the icon flags (the stamp-67
// text-icon mechanism was zod stripping them here) and
// stamps createdBuildId exactly once.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildVerificationFiles,
  emulatorHostPage,
} from "../client/src/verification-probe";
import {
  draftProvenanceBlockers,
  pinnedCaptureBlocker,
  pinnedCaptureFor,
} from "../client/src/stage3-pins";
import {
  formDraftSchema,
  serializeDraft,
  type FormDraft,
} from "../server/src/actions";
import { BUILD_ID } from "../client/src/build-info";
import type { LocalPreviewFile } from "../client/src/shopify-export";

const enc = new TextEncoder();
const dec = new TextDecoder();
const pkgFiles: LocalPreviewFile[] = [
  { path: "index.html", data: enc.encode("<html><head></head><body><p>clone</p></body></html>") },
  { path: "blobs/abc", data: enc.encode("IMG") },
];

describe("Build 62 · WS-A — emulator on the formal route", () => {
  test("with a captured viewport: host at root, package + probe under pkg/", () => {
    const out = buildVerificationFiles(pkgFiles, "run-62", "http://127.0.0.1:4173", {
      innerWidth: 1456,
      innerHeight: 975,
    });
    const byPath = new Map(out.map((f) => [f.path, dec.decode(f.data)]));
    const host = byPath.get("index.html") ?? "";
    expect(host).toContain('id="csp-verify-frame"');
    expect(host).toContain('src="./pkg/index.html"');
    expect(host).toContain("Captured 1456×975");
    expect(host).toContain("Mobile 380×768");
    // Build 64 (EXIT adjudication): the host must never
    // DEFINE the verify config — it lives only in the
    // package page. The WS1c Phase-2 driver READS the
    // config from the frame (frame.contentWindow) to learn
    // the runId; a read is not a definition. The lock is
    // therefore on the assignment shape, not the bare
    // identifier (the old substring lock predates the
    // driver and would ban the read it now requires).
    expect(host).not.toMatch(/__CSP_VERIFY_CONFIG__\s*=\s*\{/);
    expect(host).toContain("__cspRunMobilePhase");
    const inner = byPath.get("pkg/index.html") ?? "";
    expect(inner).toContain("__CSP_VERIFY_CONFIG__");
    expect(inner).toContain("clone");
    expect(byPath.get("pkg/blobs/abc")).toBe("IMG");
  });

  test("without a viewport: legacy flat layout unchanged", () => {
    const out = buildVerificationFiles(pkgFiles, "run-62", "http://127.0.0.1:4173");
    const byPath = new Map(out.map((f) => [f.path, dec.decode(f.data)]));
    expect(byPath.get("index.html")).toContain("__CSP_VERIFY_CONFIG__");
    expect(byPath.has("pkg/index.html")).toBe(false);
    expect(byPath.get("blobs/abc")).toBe("IMG");
  });

  test("host page sizes the frame by scrollbar compensation, not a bare CSS width", () => {
    const host = emulatorHostPage(1662, 975);
    expect(host).toContain("contentWindow.innerWidth");
    expect(host).toContain("frame inner:");
  });
});

describe("Build 62 · WS-A — pinned captures + provenance", () => {
  test("the four benchmark pins are the Dec-7 captures behind drafts 215–218", () => {
    expect(pinnedCaptureFor("https://stepprs.com/products/massage")?.captureId).toBe(2);
    expect(pinnedCaptureFor("https://steppillow.com/products/steppillow-insoles")?.captureId).toBe(1);
    expect(pinnedCaptureFor("https://shopcloudsole.com/products/cloudsole-insoles")?.captureId).toBe(3);
    expect(pinnedCaptureFor("https://feetyfirst.com/products/cloud-insoles")?.captureId).toBe(4);
  });

  test("the pinned row is admissible; a re-Sync generation swap blocks", () => {
    const url = "https://stepprs.com/products/massage";
    expect(
      pinnedCaptureBlocker(url, { id: 2, capturedAt: "2026-12-07T01:10:42.295Z" }),
    ).toBeNull();
    const swapped = pinnedCaptureBlocker(url, {
      id: 2,
      capturedAt: "2026-12-08T01:10:42.295Z",
    });
    expect(swapped).toContain("PINNED_CAPTURE_MISMATCH");
    expect(pinnedCaptureBlocker("https://example.com/x", { id: 9, capturedAt: "z" })).toBeNull();
  });

  test("provenance blockers name wrong capture and stale build separately", () => {
    const url = "https://stepprs.com/products/massage";
    expect(
      draftProvenanceBlockers(url, { vaultCaptureId: 2, createdBuildId: BUILD_ID }, BUILD_ID),
    ).toEqual([]);
    const bad = draftProvenanceBlockers(
      url,
      { vaultCaptureId: 7, createdBuildId: "1 · old" },
      BUILD_ID,
    );
    expect(bad.some((b) => b.startsWith("PROVENANCE_CAPTURE"))).toBe(true);
    expect(bad.some((b) => b.startsWith("PROVENANCE_BUILD"))).toBe(true);
  });
});

describe("Build 62 · WS-A/WS-B — the write path keeps measured flags", () => {
  const stored104 = readFileSync(
    "tests/fixtures/draft-104-cloudsole-form.json",
    "utf8",
  );

  test("icon flags survive serializeDraft → parse on section AND block settings", () => {
    const draft = formDraftSchema.parse(JSON.parse(stored104)) as FormDraft;
    draft.preservedSections = [
      {
        id: "sec-test",
        regionId: "r1",
        label: "Difference",
        order: 0,
        basis: "",
        html: "<div>[[csp-set:item_1]]</div>",
        css: "",
        settings: [
          { id: "item_1", type: "text", label: "Glyph", value: "star", icon: true },
        ],
        blocks: [
          {
            id: "g1",
            label: "Cards",
            itemHtml: "<div></div>",
            settings: [
              { id: "item_3", type: "text", label: "Short text", icon: true },
            ],
            items: [{ values: { item_3: "bolt" } }],
          },
        ],
      } as FormDraft["preservedSections"][number],
    ];
    const reopened = formDraftSchema.parse(JSON.parse(serializeDraft(draft)));
    const sec = reopened.preservedSections[0]!;
    expect(sec.settings[0]?.icon).toBe(true);
    expect(sec.blocks[0]?.settings[0]?.icon).toBe(true);
  });

  test("createdBuildId stamps once at first persist and is never laundered", () => {
    const draft = formDraftSchema.parse(JSON.parse(stored104)) as FormDraft;
    expect(draft.createdBuildId).toBe("");
    const once = formDraftSchema.parse(JSON.parse(serializeDraft(draft)));
    expect(once.createdBuildId).toBe(BUILD_ID);
    const preset = formDraftSchema.parse(JSON.parse(stored104)) as FormDraft;
    preset.createdBuildId = "60 · abc1234";
    const kept = formDraftSchema.parse(JSON.parse(serializeDraft(preset)));
    expect(kept.createdBuildId).toBe("60 · abc1234");
  });
});
