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

export function purifyBundleHtml(html: string): string {
  if (typeof window === "undefined" || !html) return html;
  return DOMPurify.sanitize(html, {
    // The fragment's own <style> (already re-scoped under
    // .csp-bundle-scope at capture time) is part of the layout and
    // stays; everything executable or foreign is removed by the
    // default allowlist plus these explicit forbids.
    ADD_TAGS: ["style"],
    FORBID_TAGS: ["form", "iframe", "object", "embed", "base"],
    FORBID_ATTR: ["id"],
  });
}
