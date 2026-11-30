// Lối A canvas channel (2026-11-30): the overlay injected into
// the bridge-served canvas package + the package builder. The
// overlay is serialized out of the app bundle, so it obeys the
// serialized-code discipline (plain page APIs, no setAttribute —
// the tunnel trap that verification-probe.ts documents).
import { describe, expect, test } from "bun:test";
import {
  buildCanvasFiles,
  canvasIdForAnalysis,
  canvasPackageVersion,
  injectCanvasOverlay,
} from "../client/src/canvas-bridge";
import type { LocalPreviewFile } from "../client/src/shopify-export";

const HTML =
  "<!doctype html><html><head><title>x</title></head><body><div class=\"csp-page\"><div data-csp-module=\"ebook\">e</div></div></body></html>";

describe("canvas overlay injection", () => {
  test("config + overlay land in the document; script is valid JS", () => {
    const out = injectCanvasOverlay(HTML, {
      canvasId: "c93",
      bridgeBase: "http://127.0.0.1:4173",
      version: "v1-abc",
    });
    expect(out).toContain("__CSP_CANVAS_CONFIG__");
    expect(out).toContain('"canvasId":"c93"');
    expect(out).toContain("/canvas-event");
    expect(out).toContain("/canvas-state/");
    const scripts = [...out.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
      (m) => m[1]!,
    );
    expect(scripts.length).toBeGreaterThanOrEqual(2);
    for (const s of scripts) {
      expect(() => new Function(s)).not.toThrow();
    }
  });

  test("serialized overlay never calls setAttribute (tunnel trap)", () => {
    const out = injectCanvasOverlay(HTML, {
      canvasId: "c93",
      bridgeBase: "http://127.0.0.1:4173",
      version: "v1-abc",
    });
    expect(out).not.toContain("setAttribute");
    expect(out).not.toContain("removeAttribute");
  });

  test("overlay maps clicks by the editor's stamp priority", () => {
    const out = injectCanvasOverlay(HTML, {
      canvasId: "c93",
      bridgeBase: "http://127.0.0.1:4173",
      version: "v1-abc",
    });
    // closest holder carrying any stamp, then block ?? unit ??
    // module read off that holder — the in-shell delegation's
    // exact semantics, carried to the bridge page.
    expect(out).toContain(
      "[data-csp-block],[data-csp-unit],[data-csp-module]",
    );
    expect(out).toContain('getAttribute("data-csp-block")');
  });
});

describe("canvas package builder", () => {
  const files: LocalPreviewFile[] = [
    { path: "index.html", data: new TextEncoder().encode(HTML) },
    { path: "assets/a.webp", data: new Uint8Array([1, 2, 3]) },
  ];

  test("only index.html changes; media pass through byte-identical", () => {
    const out = buildCanvasFiles(files, {
      canvasId: "c93",
      version: "v2-zz",
    });
    expect(out).toHaveLength(2);
    expect(out[1]).toBe(files[1]);
    const html = new TextDecoder().decode(out[0]!.data);
    expect(html).toContain("__CSP_CANVAS_CONFIG__");
    expect(html).toContain('"version":"v2-zz"');
  });

  test("canvas ids + version stamps are bridge-safe and distinct", () => {
    expect(canvasIdForAnalysis(93)).toBe("c93");
    expect(canvasIdForAnalysis(null)).toBe("c0");
    const v1 = canvasPackageVersion(files, 1);
    const v2 = canvasPackageVersion(files, 2);
    expect(v1).not.toBe(v2);
    expect(v1).toMatch(/^v1-[a-z0-9]+$/);
  });
});
