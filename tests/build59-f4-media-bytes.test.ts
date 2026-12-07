// Build 59 (F4): the Stepprs comparison-table logo rendered as
// an empty orange block in the eye pass. Root cause: the asset
// lives at a .webp URL but its bytes are a JPEG (Shopify serves
// the uploaded JPEG under the .webp name). The Local Preview
// packager named the bundled file by the URL's claimed
// extension, so any extension-trusting static host (the bridge
// included) served it as image/webp and the browser's WebP
// decoder rejected it. The packager now names bundled files by
// their sniffed bytes. The CLAIM OFFER / marquee overlap half
// of F4 was a downstream symptom of F2's lost section padding
// (padding-bottom 80px zeroed by the cascade inversion) and is
// covered by the F2 gate.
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
  sniffMediaExtension,
} from "../client/src/shopify-export";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0xae, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x49, 0x49, 0x2a, 0x00]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

describe("Build 59 F4 — sniffMediaExtension", () => {
  test("magic bytes name the type: jpeg / webp / png", () => {
    expect(sniffMediaExtension(JPEG)).toBe("jpg");
    expect(sniffMediaExtension(WEBP)).toBe("webp");
    expect(sniffMediaExtension(PNG)).toBe("png");
  });
  test("unrecognized bytes → null (the claimed name is kept)", () => {
    expect(sniffMediaExtension(new Uint8Array(16).fill(7))).toBeNull();
    expect(sniffMediaExtension(new Uint8Array(0))).toBeNull();
  });
});

describe("Build 59 F4 — the packager names files by their bytes", () => {
  test("JPEG bytes fetched for a .webp URL land as .jpg and the HTML points at the .jpg (fixture media: the comparison image; the live case was the comparison-table logo, same mechanism)", async () => {
    const draftJson = await Bun.file("tests/fixtures/stepprs-draft.json").json();
    const draft = draftJson as unknown as Draft;
    const form: CloneForm = applyDraft(blankForm(), draft, "https://stepprs.com/products/massage");
    const modules = modulesFromDetected(draft.detectedSections);
    const fetcher = async (url: string) =>
      url.includes("stepprs-massage-insoles-orange-comparison") ? JPEG : new Uint8Array(url.includes(".mp4") ? 64 : 16).fill(7);
    const built = await buildLocalPreviewFiles(
      form,
      modules,
      { showImageFrames: true, showVideoFrame: true },
      { sourceUrl: "https://stepprs.com/products/massage" },
      fetcher as never,
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const paths = built.files.map((f) => f.path);
    const logoPaths = paths.filter((p) => p.includes("stepprs-massage-insoles-orange-comparison"));
    expect(logoPaths.length).toBeGreaterThan(0);
    expect(logoPaths.every((p) => p.endsWith(".jpg"))).toBe(true);
    const htmlFile = built.files.find((f) => f.path === "index.html");
    const html = new TextDecoder().decode(htmlFile!.data);
    expect(html).toContain("./blobs/stepprs-massage-insoles-orange-comparison.jpg");
    // The original remote URL (with its .webp claim) may still
    // appear inside the snapshot-meta JSON; the LOCAL reference
    // must carry the corrected extension.
    expect(html).not.toContain("./blobs/stepprs-massage-insoles-orange-comparison.webp");
    expect(html).not.toContain('"path":"blobs/stepprs-massage-insoles-orange-comparison.webp"');
    // Counterfactual: an unrecognized payload keeps its claimed name.
    const others = paths.filter((p) => !p.includes("stepprs-massage-insoles-orange-comparison") && p.startsWith("blobs/"));
    expect(others.some((p) => p.endsWith(".webp"))).toBe(true);
  });
});
