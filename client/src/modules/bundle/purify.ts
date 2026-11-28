// Universal Bundle Cloning — Tier 2 fragment purification.
//
// A Tier 2 fallback fragment originates from a THIRD-PARTY page the
// user pointed the analyzer at, so it is untrusted markup. The
// scraper's capture-time pass (sanitizeBundleFallback in
// ./scraper.ts) is only the first layer; before the fragment is
// rendered in a browser (BundleRenderer) or embedded into an
// exported file (exporter.ts) it MUST pass through DOMPurify — a
// proven allowlist sanitizer — which removes scripts, event
// handlers, javascript:/data: URLs, foreign (SVG/MathML) vectors
// and anything else outside its allowlist.
//
// DOMPurify needs a real DOM, which every production consumer of
// this helper has (the artifact only ever renders/exports in the
// viewer's browser). In a non-DOM environment (unit tests, SSR
// smoke renders) there is no DOM to purify against and no browser
// to execute anything in, so the capture-time-sanitized fragment
// is returned unchanged.

import DOMPurify from "dompurify";

/** Lazy-image promotion (2026-11-28, verification cluster 1):
 *  captured third-party markup (Judge.me review photos are the
 *  proven case) ships <img data-src="…"> with NO src — the source
 *  page's widget JS copies data-src into src at runtime, JS the
 *  clone does not carry. Left as-is the image can never load in
 *  any clone surface and the verification probe reports it broken
 *  with an empty src. data-src IS the image's real URL (the lazy
 *  contract), so an <img> whose src is missing or empty gains
 *  src="<data-src>" here — after which the media pipeline mirrors
 *  it like every other image. String-level, so it also applies in
 *  non-DOM environments (tests, SSR) where DOMPurify cannot run. */
export function promoteLazyImageSrc(html: string): string {
  if (!html || !/data-src/i.test(html)) return html;
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    const srcM = /(?<![-\w])src\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag);
    const srcVal = (srcM?.[2] ?? srcM?.[3] ?? "").trim();
    if (srcVal) return tag;
    const dsM = /\bdata-src\s*=\s*("([^"]+)"|'([^']+)')/i.exec(tag);
    const url = (dsM?.[2] ?? dsM?.[3] ?? "").trim();
    if (!url) return tag;
    if (srcM) {
      return tag.replace(srcM[0], `src="${url.replace(/"/g, "&quot;")}"`);
    }
    return tag.replace(/<img\b/i, `<img src="${url.replace(/"/g, "&quot;")}"`);
  });
}

export function purifyBundleHtml(html: string): string {
  const promoted = promoteLazyImageSrc(html);
  if (typeof window === "undefined" || !promoted) return promoted;
  return DOMPurify.sanitize(promoted, {
    // The fragment's own <style> (already re-scoped under
    // .csp-bundle-scope at capture time) is part of the layout and
    // stays; everything executable or foreign is removed by the
    // default allowlist plus these explicit forbids.
    ADD_TAGS: ["style"],
    FORBID_TAGS: ["form", "iframe", "object", "embed", "base"],
    FORBID_ATTR: ["id"],
  });
}
