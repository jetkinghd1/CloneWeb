// Lazy-media packaging (2026-11-28, verification cluster 1 —
// drafts 75/76 on the user's machine: exactly 5 of 53 images
// broken, first with an empty src at div[1]>div[2]>a[0]>img[0]).
// Root causes, both in how captured/source markup reaches the
// Local Preview package:
//   1. Judge.me review photos ship as <img data-src="…"> with NO
//      src (the widget's JS promotes it at runtime on the source
//      page; the clone carries no such JS) — the image can never
//      load. promoteLazyImageSrc applies the lazy contract at
//      purification time: data-src becomes src, after which the
//      media pipeline mirrors the file like any other image.
//   2. Captured srcsets keep protocol-relative candidates
//      ("//stepprs.com/…&width=375"): the package builder's plan
//      only accepted ^https?:// forms, so 56 srcset variants of
//      draft 76 were never fetched or rewritten (the rescan
//      flagged them unaccounted) and the packaged clone kept
//      hotlinking the source CDN — a srcset overrides src in the
//      browser, dead variants included.
import { describe, expect, test } from "bun:test";
import {
  promoteLazyImageSrc,
  purifyBundleHtml,
} from "../client/src/modules/bundle/purify";
import {
  blankForm,
  modulesFromDetected,
} from "../client/src/clone-shared";
import { buildLocalPreviewFiles } from "../client/src/shopify-export";

describe("promoteLazyImageSrc", () => {
  test("a Judge.me-shaped img (single quotes, data-src, no src) gains its src", () => {
    const html =
      `<div class='jdgm-rev__pic'><a href='#'><img data-src='https://review-images.judgeme.com/stepprs/abc__photo.jpg' alt='Mike Kowalski review photo'></a></div>`;
    const out = promoteLazyImageSrc(html);
    expect(out).toContain(
      `src="https://review-images.judgeme.com/stepprs/abc__photo.jpg"`,
    );
  });

  test("an img with a real src is untouched; empty src is filled", () => {
    const withSrc = `<img src="https://cdn.example.com/a.jpg" data-src="https://cdn.example.com/lazy.jpg">`;
    expect(promoteLazyImageSrc(withSrc)).toBe(withSrc);
    const empty = `<img src="" data-src="https://cdn.example.com/b.jpg">`;
    expect(promoteLazyImageSrc(empty)).toContain(
      `src="https://cdn.example.com/b.jpg"`,
    );
  });

  test("purifyBundleHtml applies the promotion outside a DOM too", () => {
    const out = purifyBundleHtml(
      `<img data-src="https://cdn.example.com/c.jpg">`,
    );
    expect(out).toContain(`src="https://cdn.example.com/c.jpg"`);
  });
});

describe("Local Preview package — protocol-relative srcset", () => {
  test("srcset candidates in captured HTML join the fetch plan in https form and are rewritten local", async () => {
    const form = blankForm();
    form.productName = "P";
    form.genericBlocks = [
      {
        id: "cap-1",
        html: `<div><img src="https://cdn.example.com/main.jpg" srcset="//cdn.example.com/main.jpg?width=375 375w, //cdn.example.com/main.jpg?width=750 750w" alt=""></div>`,
      } as never,
    ];
    const modules = modulesFromDetected(["generic_block"]);
    const fetched: string[] = [];
    const fetcher = async (url: string) => {
      fetched.push(url);
      return new Uint8Array(8).fill(3);
    };
    const built = await buildLocalPreviewFiles(
      form,
      modules,
      { showImageFrames: true, showVideoFrame: true },
      { sourceUrl: "https://example.com/p" },
      fetcher as never,
    );
    if (!built.ok) throw new Error(built.errors.join("; "));
    // Both protocol-relative variants were planned (https form).
    expect(fetched).toContain("https://cdn.example.com/main.jpg?width=375");
    expect(fetched).toContain("https://cdn.example.com/main.jpg?width=750");
    // Nothing external remains unaccounted, and the final HTML no
    // longer points at the source CDN through the srcset.
    expect(built.unaccounted).toEqual([]);
    const html = new TextDecoder().decode(built.files[0]!.data);
    // The rendered body (the snapshot-meta JSON legitimately
    // records the original URLs) must not reference the source
    // CDN anywhere — the srcset was rewritten to local files.
    const body = html.slice(html.indexOf("</head>"));
    expect(body).not.toContain("cdn.example.com");
    expect(body).toContain("srcset=\"./blobs/");
    expect(body).toContain("./blobs/");
  });
});
