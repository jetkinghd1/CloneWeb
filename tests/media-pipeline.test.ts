// Media pipeline round (2026-11-29): generic-block de-duplication,
// splide mapping, render loading policy, and mirror-time image
// optimization policy. The dedup/splide cases are shaped from the
// REAL draft-83 evidence (Stepprs: the source renders the intro
// video, the use-case splide and the UGC splide twice — natively
// and as independent generic captures).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { blankForm, type CloneForm } from "../client/src/clone-shared";
import {
  absorbGenericBlocks,
  applyMediaLoadingPolicy,
  buildPreviewHtml,
  genericBlocksHtml,
  mediaIdentitiesOf,
  transformGenericCarousel,
} from "../client/src/export";
import {
  IMAGE_CEILING,
  imagePassThrough,
  planMediaMirror,
  type FormDraft,
} from "../server/src/actions";

const ROOT = join(import.meta.dir, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

function formWith(over: Partial<CloneForm>): CloneForm {
  return { ...blankForm(), ...over } as CloneForm;
}

const GALLERY_IMG =
  "https://cdn.shopify.com/s/files/1/0804/7935/5213/files/Adventure_Hiking.webp?width=3840";

describe("media identities", () => {
  test("a CDN original and its mirrored blob token share an identity", () => {
    const token =
      "./blobs/" +
      Buffer.from("analysis-media/yfg400/Adventure_Hiking.jpg", "utf8").toString("base64url");
    const a = mediaIdentitiesOf(GALLERY_IMG);
    const b = mediaIdentitiesOf(token);
    expect(a.some((id) => b.includes(id))).toBe(true);
  });

  test("a video's mp4 and .m3u8 forms share the hash-prefix identity", () => {
    const mp4 = mediaIdentitiesOf(
      "https://cdn.example.com/v/fa08e56c368a4a1f834c8ddb89314112-HD-720p.mp4",
    );
    const hls = mediaIdentitiesOf(
      "https://cdn.example.com/v/fa08e56c368a4a1f834c8ddb89314112/fa08e56c368a4a1f834c8ddb89314112.m3u8",
    );
    expect(mp4.some((id) => hls.includes(id))).toBe(true);
  });
});

describe("generic-block absorption", () => {
  const native = formWith({
    images: [
      { url: GALLERY_IMG, alt: "", included: true, origin: "page" } as never,
    ],
    useCases: [{ label: "Adventure", image: "" } as never],
  });

  test("a block whose media ALL render natively is absorbed, data kept", () => {
    const form = formWith({
      ...native,
      genericBlocks: [
        {
          id: "generic-dup",
          placement: "after:final_cta",
          label: "",
          provenance: "",
          html: `<div><img src="${GALLERY_IMG}"><p>Adventure</p></div>`,
        },
      ],
    });
    const { kept, absorbed } = absorbGenericBlocks(form);
    expect(kept.length).toBe(0);
    expect(absorbed).toEqual([{ id: "generic-dup", mediaCount: 1 }]);
    // The draft data itself is untouched — only rendering skips it.
    expect(form.genericBlocks?.length).toBe(1);
    const html = genericBlocksHtml(form);
    expect(html).toContain("absorbed");
    expect(html).toContain("generic-dup");
    expect(html).not.toContain("Adventure_Hiking");
  });

  test("a block with ANY unique media is kept", () => {
    const form = formWith({
      ...native,
      genericBlocks: [
        {
          id: "generic-unique",
          placement: "",
          label: "",
          provenance: "",
          html: `<div><img src="${GALLERY_IMG}"><img src="https://cdn.example.com/other/unique-diagram-98765.png"></div>`,
        },
      ],
    });
    const { kept, absorbed } = absorbGenericBlocks(form);
    expect(absorbed.length).toBe(0);
    expect(kept.map((g) => g.id)).toEqual(["generic-unique"]);
  });

  test("a media-less block is never absorbed (fail-closed)", () => {
    const form = formWith({
      ...native,
      genericBlocks: [
        {
          id: "generic-text",
          placement: "",
          label: "",
          provenance: "",
          html: `<div><p>Adventure Adventure Adventure</p></div>`,
        },
      ],
    });
    expect(absorbGenericBlocks(form).kept.length).toBe(1);
  });

  test("media match with an UNCOVERED text signature is kept", () => {
    const form = formWith({
      ...native,
      genericBlocks: [
        {
          id: "generic-text-mismatch",
          placement: "",
          label: "",
          provenance: "",
          html: `<div><img src="${GALLERY_IMG}"><p>zanzibar quixotic watermelon jamboree telescopes ultraviolet kangaroo</p></div>`,
        },
      ],
    });
    expect(absorbGenericBlocks(form).kept.length).toBe(1);
  });
});

describe("splide mapping for kept blocks", () => {
  const splide = `<div><h2>Rail</h2><splide-component data-type="loop"><ul class="splide__list"><li class="splide__slide"><img src="https://cdn.example.com/x/photo-alpha-111.jpg"></li><li class="splide__slide"><internal-video><video poster="https://cdn.example.com/x/poster-beta-222.jpg" preload="metadata"><source src="https://cdn.example.com/x/clip-beta-222.mp4"></video><button class="internal-video__play"></button></internal-video></li></ul></splide-component></div>`;

  test("slides become a snap row; video gets poster, preload=none and a CSS play badge", () => {
    const t = transformGenericCarousel(splide, "#E4571D");
    expect(t.transformed).toBe(true);
    expect(t.html).toContain("csp-snap-row");
    expect((t.html.match(/csp-snap-item/g) ?? []).length).toBe(2);
    expect(t.html).not.toContain("<li");
    expect(t.html).not.toContain("splide-component");
    expect(t.html).not.toContain("internal-video__play");
    expect(t.html).toContain("csp-play");
    expect(t.html).toContain('preload="none"');
    expect(t.html).toContain("<h2>Rail</h2>");
  });

  test("non-splide html and splide without slides pass through untouched", () => {
    expect(transformGenericCarousel("<p>hi</p>", "#000").transformed).toBe(false);
    expect(
      transformGenericCarousel("<splide-component></splide-component>", "#000")
        .transformed,
    ).toBe(false);
  });
});

