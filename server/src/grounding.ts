// Wave 0 — Source-Text Grounding Gate + Cross-Fixture Leak Denylist
// (2026-11-27; spec: clone-studio-pro-component-library-architecture-
// 2026-11-27.md, FeetyFirst addendum §C layers 2–3).
//
// Anti-fabrication: every rendered non-stub, non-user-seeded text
// block must be grounded in the page's own Source Lexicon — built
// from ALL real inputs for that page (server HTML, product .js
// fields, JSON-LD, snapshot/pasted HTML). Brand tokens from locked
// fixtures of OTHER pages must never leak into a page's output.
//
// Pure string functions only (no DOM), exported for tests.

import { coverageHtmlToText } from "./coverage";

// ---------------------------------------------------------------------
// Tokenization
// ---------------------------------------------------------------------

export function tokenizeText(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function ngrams(tokens: string[], n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i + n <= tokens.length; i++) {
    out.push(tokens.slice(i, i + n).join(" "));
  }
  return out;
}

// ---------------------------------------------------------------------
// Source Lexicon
// ---------------------------------------------------------------------

export interface SourceLexicon {
  tokens: Set<string>;
  bigrams: Set<string>;
  trigrams: Set<string>;
}

export interface LexiconInputs {
  html?: string;
  productJsonText?: string;
  extraTexts?: string[];
}

/** Recursively collect every string value of a parsed JSON value. */
function jsonStrings(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    out.push(value);
  } else if (typeof value === "number" || typeof value === "boolean") {
    out.push(String(value));
  } else if (Array.isArray(value)) {
    for (const v of value) jsonStrings(v, out);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) jsonStrings(v, out);
  }
}

function productJsonTexts(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    const out: string[] = [];
    jsonStrings(parsed, out);
    return out;
  } catch {
    // Not JSON (or truncated): fall back to the raw text itself.
    return [coverageHtmlToText(raw)];
  }
}

export function buildSourceLexicon(inputs: LexiconInputs): SourceLexicon {
  const lexicon: SourceLexicon = {
    tokens: new Set<string>(),
    bigrams: new Set<string>(),
    trigrams: new Set<string>(),
  };
  const chunks: string[] = [];
  if (inputs.html) chunks.push(coverageHtmlToText(inputs.html));
  if (inputs.productJsonText) chunks.push(...productJsonTexts(inputs.productJsonText));
  for (const t of inputs.extraTexts ?? []) chunks.push(t);

  for (const chunk of chunks) {
    // Each chunk is tokenized separately so n-grams never span
    // across unrelated source inputs.
    const tokens = tokenizeText(chunk);
    for (const t of tokens) lexicon.tokens.add(t);
    for (const g of ngrams(tokens, 2)) lexicon.bigrams.add(g);
    for (const g of ngrams(tokens, 3)) lexicon.trigrams.add(g);
  }
  return lexicon;
}

// ---------------------------------------------------------------------
// UI-chrome allowlist
// ---------------------------------------------------------------------

/** Explicit UI chrome that is legitimate on any storefront and is
 *  therefore exempt from grounding. Phrases are matched (and
 *  removed) before token scoring. Keep this list SMALL. */
export const UI_CHROME_ALLOWLIST: readonly string[] = [
  "add to cart",
  "buy it now",
  "buy now",
  "quantity",
  "sale",
  "sold out",
  "hours",
  "minutes",
  "seconds",
  "days",
  "estimated",
  "view full details",
  "free shipping",
  "checkout",
  "subtotal",
  "your cart",
  "continue shopping",
  "remove",
  "size chart",
  "shoe size",
  "color",
  "colour",
  // Diagnostic-card strings (Tier 3 stubs / editor chrome).
  "paste rendered html",
  "app block placeholder",
  "needs review",
  "unrecognized component",
  "this content could not be read automatically",
];

const ALLOWLIST_SINGLE_TOKENS = new Set<string>(
  UI_CHROME_ALLOWLIST.filter((p) => !p.includes(" ")).map((p) => p.toLowerCase()),
);

/** Remove allowlisted phrases (longest first) from a block's text,
 *  then return the remaining tokens. */
export function nonAllowlistTokens(text: string): string[] {
  let working = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  const phrases = [...UI_CHROME_ALLOWLIST]
    .filter((p) => p.includes(" "))
    .sort((a, b) => b.length - a.length);
  for (const phrase of phrases) {
    working = working.split(` ${phrase} `).join(" ");
  }
  return tokenizeText(working).filter((t) => !ALLOWLIST_SINGLE_TOKENS.has(t));
}

// ---------------------------------------------------------------------
// Grounding gate
// ---------------------------------------------------------------------

export type GroundingBlockKind = "heading" | "body";
export type BlockProvenance = "source" | "stub" | "user_seeded";

export interface GroundingBlock {
  text: string;
  kind: GroundingBlockKind;
  provenance?: BlockProvenance;
}

export interface GroundingViolation {
  text: string;
  kind: GroundingBlockKind;
  ratio: number;
  reason: "fabricated_content_detected";
}

export function checkGrounding(
  blocks: GroundingBlock[],
  lexicon: SourceLexicon,
): GroundingViolation[] {
  const violations: GroundingViolation[] = [];
  for (const block of blocks) {
    if (block.provenance === "stub" || block.provenance === "user_seeded") {
      continue;
    }
    const tokens = nonAllowlistTokens(block.text);
    if (tokens.length < 3) continue;
    const unique = [...new Set(tokens)];
    const grounded = unique.filter((t) => lexicon.tokens.has(t)).length;
    const ratio = grounded / unique.length;

    if (block.kind === "heading") {
      const hasNgram =
        ngrams(tokens, 2).some((g) => lexicon.bigrams.has(g)) ||
        ngrams(tokens, 3).some((g) => lexicon.trigrams.has(g));
      if (ratio < 0.8 || !hasNgram) {
        violations.push({
          text: block.text,
          kind: block.kind,
          ratio: Math.round(ratio * 1000) / 1000,
          reason: "fabricated_content_detected",
        });
      }
    } else if (ratio < 0.6) {
      violations.push({
        text: block.text,
        kind: block.kind,
        ratio: Math.round(ratio * 1000) / 1000,
        reason: "fabricated_content_detected",
      });
    }
  }
  return violations;
}

// ---------------------------------------------------------------------
// Cross-fixture leak denylist
// ---------------------------------------------------------------------

/** Brand/product tokens from locked fixtures. A token here that
 *  appears in a page's output while being ABSENT from that page's
 *  own lexicon is a fixture leak. */
export const DEFAULT_FIXTURE_TOKENS: readonly string[] = ["stepprs"];

export function checkFixtureLeak(
  texts: string[],
  lexicon: SourceLexicon,
  fixtureTokens: readonly string[],
): string[] {
  const leaked = new Set<string>();
  const outputTokens = new Set<string>();
  for (const text of texts) {
    for (const t of tokenizeText(text)) outputTokens.add(t);
  }
  for (const raw of fixtureTokens) {
    const token = raw.toLowerCase().trim();
    if (!token) continue;
    if (outputTokens.has(token) && !lexicon.tokens.has(token)) {
      leaked.add(token);
    }
  }
  return [...leaked];
}
