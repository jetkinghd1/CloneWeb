// Build 63 (WS-G) — wizard step-2 thumbnails. The check
// screen must show the FETCHED product's real photos (the
// owner's Mirel report: numbered placeholder boxes defeated
// the screen's purpose). Display source = the entry's own
// HTTPS origin; Shopify CDN takes a width variant; entries
// with no HTTPS source keep the placeholder.

import { describe, expect, test } from "bun:test";
import { confirmMediaSrcFor } from "../client/src/clone-shared";

describe("Build 63 WS-G — confirmMediaSrcFor", () => {
  test("mirrored entry (Mirel 228 shape) resolves to its CDN sourceUrl with width", () => {
    const im = {
      url: "./blobs/YW5hbHlzaXMtbWVkaWEvMWc0MXJnMy9QYXJjaGVfZGVfZWxlY3Ryb2Rvcw",
      sourceUrl:
        "https://cdn.shopify.com/s/files/1/1026/6096/4678/files/Parche.png?v=1791181534",
    };
    expect(confirmMediaSrcFor(im, 240)).toBe(
      "https://cdn.shopify.com/s/files/1/1026/6096/4678/files/Parche.png?v=1791181534&width=240",
    );
    expect(confirmMediaSrcFor(im, 800)).toContain("width=800");
  });

  test("plain HTTPS url entry (Stepprs draft shape) is used directly", () => {
    const im = {
      url: "https://cdn.shopify.com/s/files/1/0804/hero.webp?v=1782488342",
      sourceUrl: "",
    };
    expect(confirmMediaSrcFor(im, 240)).toBe(
      "https://cdn.shopify.com/s/files/1/0804/hero.webp?v=1782488342&width=240",
    );
  });

  test("counterfactual: a non-CDN HTTPS source gets NO width param and no CDN rewrite", () => {
    const im = {
      url: "./blobs/xyz",
      sourceUrl: "https://images.example-store.com/a/photo.jpg",
    };
    expect(confirmMediaSrcFor(im, 240)).toBe(
      "https://images.example-store.com/a/photo.jpg",
    );
  });

  test("blob-token-only entry (uploaded, unmirrored) yields '' → placeholder stays", () => {
    expect(confirmMediaSrcFor({ url: "./blobs/abc", sourceUrl: "" }, 240)).toBe("");
    expect(confirmMediaSrcFor(undefined, 240)).toBe("");
  });

  test("data: URLs pass through untouched", () => {
    const im = { url: "data:image/png;base64,AAAA", sourceUrl: "" };
    expect(confirmMediaSrcFor(im, 240)).toBe("data:image/png;base64,AAAA");
  });
});
