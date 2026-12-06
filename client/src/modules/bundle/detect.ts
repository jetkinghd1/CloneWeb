// Universal Bundle Cloning — detection pipeline (2026-11-27
// upgrade; spec: .agents/skills/bundle-cloning/SKILL.md "Detection
// pipeline" + the locked Muse×Gemini spec).
//
// The analyzer works ONLY from server-fetched HTML/CSS: no page-JS
// execution, no hydration wait, no real-browser getComputedStyle.
// The pipeline runs in a locked order:
//
//   0. Fetch state FIRST — a blocked fetch (403/429/Cloudflare/bot
//      page) is NEVER "no bundle": it yields a Tier 3 model with
//      gate_status flag_requires_review and no scoring at all.
//   A. Pass A — semantic structural scoring, class-name
//      independent: candidate = 2–8 structurally similar siblings
//      (Jaccard >= 0.60 over the depth-2 child-tag signature,
//      text-length ratio <= 4.0) scored AFTER nested variant
//      selectors are stripped out of the signature. Thresholds
//      LOCKED: accept >= 70, ambiguous 45–69, reject < 45.
//   B. Pass B — embedded JSON mining (static rescue): application/
//      json scripts, window.* configs, data-* JSON on app mounts,
//      Shopify selling_plan_groups.
//   C. Footprint — an empty app mount or a lone loader script is
//      a JS-only bundle (Tier 3), NOT a no-bundle page. `null` is
//      returned ONLY when the fetch was ok AND the footprint is
//      zero AND no candidate scored >= 45.
//
// Pure string functions only (imported by the server bundle too).

import {
  DEFAULT_BUNDLE_TOKENS,
  type BundleArchetype,
  type BundleData,
  type BundleDetectionSource,
  type BundleGateStatus,
  type BundleModel,
  type BundleModelTier,
  type BundlePreset,
  type BundleSecondarySurface,
  type BundleTokens,
  type KitIncludedProduct,
} from "./schema";
import {
  bundleTextOf,
  extractBundleWidget,
  parseAllBundleMoney,
  parseBundleMoney,
  sanitizeBundleFallback,
} from "./scraper";

// ---------------------------------------------------------------------
// Fetch state

export interface FetchClassification {
  status: "ok" | "blocked";
  /** "http_403" / "http_429" / "cloudflare_challenge" / "bot_wall". */
  blockSignature: string;
}

const BOT_WALL_RE =
  /just a moment|attention required|are you a robot|verify you are (?:a )?human|access denied|please enable cookies|bot detection/i;

/** Classify the fetch BEFORE any scoring. A blocked fetch must
 *  never be read as "the page has no bundle". */
export function classifyFetch(
  html: string,
  httpStatus?: number,
): FetchClassification {
  if (httpStatus === 403 || httpStatus === 429) {
    return { status: "blocked", blockSignature: `http_${httpStatus}` };
  }
  if (httpStatus !== undefined && httpStatus >= 400) {
    return { status: "blocked", blockSignature: `http_${httpStatus}` };
  }
  const head = html.slice(0, 6000);
  if (BOT_WALL_RE.test(head) && html.length < 60000) {
    return {
      status: "blocked",
      blockSignature: /cloudflare|just a moment/i.test(head)
        ? "cloudflare_challenge"
        : "bot_wall",
    };
  }
  return { status: "ok", blockSignature: "" };
}

// ---------------------------------------------------------------------
// Mini HTML tree (tolerant, offset-preserving)

export interface HNode {
  tag: string;
  attrs: Record<string, string>;
  children: HNode[];
  /** Own text chunks (descendant text is gathered by textOf). */
  texts: string[];
  parent: HNode | null;
  /** Offsets into the source HTML (for Tier 2 fragment capture). */
  start: number;
  end: number;
}

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

function parseAttrs(tagInner: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][\w:.-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tagInner)) !== null) {
    const name = (m[1] ?? "").toLowerCase();
    if (name) attrs[name] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return attrs;
}

/** Parse HTML into a tolerant element tree. Script/style bodies
 *  are skipped (their text is mined separately, by regex). */
export function parseHtmlTree(html: string): HNode {
  const root: HNode = {
    tag: "#root", attrs: {}, children: [], texts: [], parent: null,
    start: 0, end: html.length,
  };
  const stack: HNode[] = [root];
  const tokenRe =
    /<!--[\s\S]*?-->|<![^>]*>|<\/?[a-zA-Z][^>]*>|[^<]+/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html)) !== null) {
    const tok = m[0];
    const top = stack[stack.length - 1] ?? root;
    if (tok.startsWith("<!--") || tok.startsWith("<!")) continue;
    if (!tok.startsWith("<")) {
      top.texts.push(tok);
      continue;
    }
    if (tok.startsWith("</")) {
      const name = /^<\/([a-zA-Z][\w-]*)/.exec(tok)?.[1]?.toLowerCase() ?? "";
      // Pop to the matching open tag (tolerant of misnesting).
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i]?.tag === name) {
          for (let j = stack.length - 1; j >= i; j--) {
            const n = stack[j];
            if (n) n.end = m.index + tok.length;
          }
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const nameM = /^<([a-zA-Z][\w-]*)/.exec(tok);
    const name = (nameM?.[1] ?? "").toLowerCase();
    if (!name) continue;
    const node: HNode = {
      tag: name,
      attrs: parseAttrs(tok.slice(nameM?.[0].length ?? 0)),
      children: [],
      texts: [],
      parent: top,
      start: m.index,
      end: m.index + tok.length,
    };
    top.children.push(node);
    if (name === "script" || name === "style") {
      // Skip the body: jump the scanner past the closing tag.
      const closeRe = new RegExp(`</${name}\\s*>`, "gi");
      closeRe.lastIndex = tokenRe.lastIndex;
      const cm = closeRe.exec(html);
      node.end = cm ? cm.index + cm[0].length : html.length;
      tokenRe.lastIndex = node.end;
      continue;
    }
    if (!VOID_TAGS.has(name) && !/\/>$/.test(tok)) stack.push(node);
  }
  return root;
}

/** Visible text of a subtree (tags stripped by construction). */
export function textOf(node: HNode): string {
  const parts: string[] = [...node.texts];
  for (const c of node.children) parts.push(textOf(c));
  return bundleTextOf(parts.join(" "));
}

function* walk(node: HNode): Generator<HNode> {
  yield node;
  for (const c of node.children) yield* walk(c);
}

function ancestors(node: HNode, max: number): HNode[] {
  const out: HNode[] = [];
  let cur = node.parent;
  while (cur && out.length < max) {
    out.push(cur);
    cur = cur.parent;
  }
  return out;
}

function classIdOf(node: HNode): string {
  return `${node.attrs.class ?? ""} ${node.attrs.id ?? ""}`;
}

// ---------------------------------------------------------------------
// Pass A — structural scoring

/** Subtrees that are variant selectors, stripped before a tier's
 *  signature is computed (score only the tier summary shell). */
export function isVariantSelectorSubtree(node: HNode): boolean {
  if (node.tag === "select" || node.tag === "fieldset") return true;
  if ("data-variant-selector" in node.attrs) return true;
  if (node.tag === "input" && (node.attrs.name ?? "").startsWith("properties[")) {
    return true;
  }
  return false;
}

/** Depth-2 child-tag signature of a node's SHELL: tags of the node
 *  and its descendants two levels down, with variant-selector
 *  subtrees pruned. Returned as a set of "tag" and "parent>tag"
 *  path strings. */
export function tierShellSignature(node: HNode): Set<string> {
  const sig = new Set<string>();
  const visit = (n: HNode, depth: number, path: string) => {
    if (depth > 0 && isVariantSelectorSubtree(n)) return;
    const p = path ? `${path}>${n.tag}` : n.tag;
    sig.add(p);
    if (depth >= 2) return;
    for (const c of n.children) visit(c, depth + 1, p);
  };
  visit(node, 0, "");
  return sig;
}

/** Text length of the tier shell (variant selectors stripped). */
function shellTextLength(node: HNode): number {
  if (isVariantSelectorSubtree(node)) return 0;
  let len = node.texts.join(" ").trim().length;
  for (const c of node.children) len += shellTextLength(c);
  return len;
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

const QTY_CUE_RE =
  /\b\d+\s*(?:x|×)\b|\bbuy\s+\d+\b|\b\d+\s*(?:pairs?|packs?|pcs|pieces|items|bottles|boxes|rolls|jars|tubes)\b|quantity\s*break|volume\s*discount|bundle\s*(?:&|and)\s*save|\bkit\b/i;
const SUBSCRIPTION_CUE_RE =
  /subscribe|subscription|deliver\s+every|auto-?ship|recurring\s+delivery/i;
const CONSTRUCT_RE =
  /quantity-breaks|kaching|pumper|volume-discount|qty-break|wide-?bundle|bundler|fast-?bundle/i;
const EXCLUDED_REGION_RE =
  /cart-drawer|drawer|reviews?|modal|popup|cookie|newsletter/i;

export interface PassACandidate {
  confidence: number;
  container: HNode;
  members: HNode[];
  quantityCue: boolean;
  priceDelta: boolean;
  selectionControl: boolean;
  /** The app declares the tiers' selection model as data
   *  attributes (quantity + machine price per member). */
  appConfigCue: boolean;
  subscriptionCue: boolean;
  constructBonus: boolean;
  /** Disqualifier codes that fired (−70 each). */
  disqualifiers: string[];
  statefulControls: string[];
  inBuyBox: boolean;
}

function hasSelectionControl(container: HNode, members: HNode[]): boolean {
  for (const n of walk(container)) {
    if (
      n.tag === "input" &&
      (n.attrs.type === "radio" || n.attrs.type === "checkbox")
    ) {
      return true;
    }
    if (n.attrs.role === "radio") return true;
  }
  return members.some(
    (mm) => (mm.tag === "label" && ("for" in mm.attrs || "data-input" in mm.attrs)),
  );
}

function scoreCluster(
  container: HNode,
  members: HNode[],
  inBuyBox: boolean,
): PassACandidate {
  const memberTexts = members.map((mm) => textOf(mm));
  const allText = memberTexts.join(" \n ");
  const quantityCue = members.some(
    (mm, i) =>
      QTY_CUE_RE.test(memberTexts[i] ?? "") || "data-quantity" in mm.attrs,
  );
  const moneyCounts = memberTexts.map((t) => parseAllBundleMoney(t).length);
  const distinctPrices = new Set(
    memberTexts.flatMap((t) => parseAllBundleMoney(t).map((x) => x.value)),
  );
  // Price+discount delta: prices that differ across members, an
  // explicit save/% cue, OR members that each carry several
  // prices (a kit's component prices) — all are price structure
  // a plain option list does not have.
  const multiPriceMembers = moneyCounts.filter((c) => c >= 2).length >= 2;
  const priceDelta =
    (moneyCounts.filter((c) => c > 0).length >= 2 &&
      (distinctPrices.size >= 2 || /save|off|\d\s*%/i.test(allText))) ||
    multiPriceMembers;
  const selectionControl = hasSelectionControl(container, members);
  // The container's own text counts too: a "Subscribe & Save"
  // banner line sitting under quantity tiers is a layer cue, not
  // part of any single tier.
  const subscriptionCue = SUBSCRIPTION_CUE_RE.test(textOf(container));
  const constructBonus = [container, ...ancestors(container, 3)].some(
    (n) => n.tag === "quantity-breaks" || CONSTRUCT_RE.test(classIdOf(n)),
  );
  // App-config cue (Tier 1 platform evidence): the app declares
  // each tier's selection model as data attributes — quantity AND
  // a machine-readable price, on the member or inside its subtree
  // (the theme's tier card wraps the app's config element). A
  // cluster of ≥2 such members is enumerable + priced by the app,
  // which is selection evidence of the same strength as a radio
  // input: the tiers are the app's own declared options even
  // though the click wiring is JS.
  const hasAppConfig = (mm: HNode): boolean =>
    [mm, ...walk(mm)].some(
      (n) =>
        "data-quantity" in n.attrs &&
        ("data-bundle-cents" in n.attrs ||
          "data-orig-cents" in n.attrs ||
          "data-price-cents" in n.attrs ||
          "data-price" in n.attrs),
    );
  const appConfigCue = members.filter(hasAppConfig).length >= 2;

  const disqualifiers: string[] = [];
  // Priced size/colour variant pickers — even when their prices
  // differ per option, they are NOT a bundle (−70).
  const variantContext =
    [container, ...ancestors(container, 3)].some((n) =>
      /size|colou?r/i.test(
        `${classIdOf(n)} ${n.attrs["aria-label"] ?? ""} ${
          n.tag === "fieldset"
            ? textOf(n.children.find((c) => c.tag === "legend") ?? n)
            : ""
        }`,
      ),
    ) ||
    [...walk(container)].some(
      (n) =>
        n.tag === "select" &&
        /variant|options/i.test(n.attrs.name ?? ""),
    );
  if (variantContext && !quantityCue) disqualifiers.push("variant_picker");
  // Related-product carousels wearing "Save" badges but carrying
  // no quantity multiplier / BOGO / unified bundle CTA (−70).
  const relatedContext = ancestors(container, 4).some((n) =>
    /related|recommended|you-may-also/i.test(classIdOf(n)),
  );
  const memberLinks = members.flatMap((mm) =>
    [...walk(mm)].filter(
      (n) => n.tag === "a" && (n.attrs.href ?? "").includes("/products/"),
    ),
  );
  if (
    relatedContext &&
    memberLinks.length >= 2 &&
    !(selectionControl && quantityCue)
  ) {
    disqualifiers.push("related_carousel");
  }
  // FAQ / shipping accordions (−70).
  if (
    members.some((mm) => mm.tag === "details" || [...walk(mm)].some((n) => n.tag === "details")) ||
    /accordion|faq/i.test(classIdOf(container))
  ) {
    disqualifiers.push("accordion");
  }

  const statefulControls: string[] = [];
  if (members.every((mm) => mm.tag === "option")) {
    statefulControls.push("select");
  }
  const hasCheckbox = [...walk(container)].some(
    (n) => n.tag === "input" && n.attrs.type === "checkbox",
  );
  if (hasCheckbox && /\btotal\b/i.test(textOf(container))) {
    statefulControls.push("checkbox_total");
  }
  if (
    subscriptionCue &&
    /one-?time/i.test(allText) &&
    members.length <= 3
  ) {
    statefulControls.push("subscription_toggle");
  }

  let confidence = 0;
  if (quantityCue) confidence += 30;
  if (priceDelta) confidence += 25;
  // One selection-evidence slot (+20): a real radio/checkbox, OR
  // the app's own declarative tier config standing in for it.
  if (selectionControl || appConfigCue) confidence += 20;
  if (subscriptionCue) confidence += 15;
  if (constructBonus) confidence += 15;
  confidence -= 70 * disqualifiers.length;
  confidence = Math.max(0, Math.min(100, confidence));
  return {
    confidence,
    container,
    members,
    quantityCue,
    priceDelta,
    selectionControl,
    appConfigCue,
    subscriptionCue,
    constructBonus,
    disqualifiers,
    statefulControls,
    inBuyBox,
  };
}

function findBuyBoxScope(root: HNode): HNode | null {
  let anchor: HNode | null = null;
  for (const n of walk(root)) {
    if (n.tag === "form" && (n.attrs.action ?? "").includes("/cart/add")) {
      anchor = n;
      break;
    }
  }
  if (!anchor) {
    for (const n of walk(root)) {
      if (
        (n.tag === "button" || n.tag === "input") &&
        (n.attrs.name === "add" || /add to cart/i.test(textOf(n)))
      ) {
        anchor = n;
        break;
      }
    }
  }
  if (!anchor) return null;
  const chain = [anchor, ...ancestors(anchor, 6)];
  return chain[chain.length - 1] ?? anchor;
}

function isExcludedRegion(node: HNode): boolean {
  if (["header", "footer", "nav", "aside"].includes(node.tag)) return true;
  return EXCLUDED_REGION_RE.test(classIdOf(node));
}

/** Pass A: find and score every similar-sibling cluster in the
 *  page's main content; returns the best candidate (or null). */
export function scoreBundleCandidates(html: string): PassACandidate | null {
  const root = parseHtmlTree(html);
  return bestCandidateInTree(root);
}

export function bestCandidateInTree(root: HNode): PassACandidate | null {
  const buyBox = findBuyBoxScope(root);
  const inScope = (n: HNode): boolean => {
    if (!buyBox) return true;
    let cur: HNode | null = n;
    while (cur) {
      if (cur === buyBox) return true;
      cur = cur.parent;
    }
    return false;
  };
  let best: PassACandidate | null = null;
  const visit = (node: HNode) => {
    if (node.tag !== "#root" && isExcludedRegion(node)) return;
    const kids = node.children;
    if (kids.length >= 2 && kids.length <= 24) {
      // Greedy clustering by shell-signature similarity.
      const sigs = kids.map((k) => tierShellSignature(k));
      const lens = kids.map((k) => Math.max(1, shellTextLength(k)));
      const used = new Set<number>();
      for (let i = 0; i < kids.length; i++) {
        if (used.has(i)) continue;
        const cluster = [i];
        used.add(i);
        for (let j = i + 1; j < kids.length; j++) {
          if (used.has(j)) continue;
          const sim = jaccardSimilarity(sigs[i] ?? new Set(), sigs[j] ?? new Set());
          const ratio =
            Math.max(lens[i] ?? 1, lens[j] ?? 1) /
            Math.min(lens[i] ?? 1, lens[j] ?? 1);
          if (sim >= 0.6 && ratio <= 4.0) {
            cluster.push(j);
            used.add(j);
          }
        }
        if (cluster.length >= 2 && cluster.length <= 8) {
          const members = cluster
            .map((ix) => kids[ix])
            .filter((k): k is HNode => k !== undefined);
          const cand = scoreCluster(node, members, inScope(node));
          if (
            !best ||
            cand.confidence > best.confidence ||
            (cand.confidence === best.confidence && cand.inBuyBox && !best.inBuyBox)
          ) {
            best = cand;
          }
        }
      }
    }
    for (const c of node.children) visit(c);
  };
  visit(root);
  return best;
}

// ---------------------------------------------------------------------
// Tier extraction from a scored candidate

function allMoney(text: string): { value: string; rest: string }[] {
  // One shared locale-aware tokenizer (scraper.ts): suffix-symbol
  // amounts ("526.000₫") count exactly like prefix ones.
  return parseAllBundleMoney(text);
}

function firstStrongText(node: HNode): string {
  for (const n of walk(node)) {
    if (/^(?:strong|b|h[1-6])$/.test(n.tag)) {
      const t = textOf(n);
      if (t) return t;
    }
  }
  return "";
}

function memberLinks(node: HNode): HNode[] {
  return [...walk(node)].filter(
    (n) => n.tag === "a" && (n.attrs.href ?? "").includes("/products/"),
  );
}

export interface ExtractedCandidate {
  tiers: BundleModelTier[];
  archetype: BundleArchetype;
  selectionMode: "single" | "multi" | "dropdown" | "table";
  subscriptionLayer: boolean;
}

function blankTier(id: string): BundleModelTier {
  return {
    id,
    qty: 0,
    title: "",
    subtitle: "",
    discountPct: 0,
    discountBadge: "",
    highlightBadge: "",
    price: "",
    compareAtPrice: "",
    unitSuffix: "",
    giftBar: "",
    nestedVariants: [],
    selected: false,
    inferredPrice: false,
    priceConfirmed: false,
    is_default_selected: false,
    bundle_price: null,
    price_source: "missing",
    included_products: [],
  };
}

// ---------------------------------------------------------------------
// Structural segmentation of one tier card (2026-11-28). A card's
// parts are located by STRUCTURE — machine-readable data-*
// attributes, class-token roles (title / subtitle / badge / price /
// gift), selection state carried on the card or its wrapper — and
// only then by text fallbacks. The previous text-first read glued
// title + pill + subtitle into one 48-char blob whenever the parts
// were plain <span>s (FeetyFirst draft 69), never assigned the
// subtitle at all, and could not see a `selected` class sitting on
// the card's wrapper. All rules are token/attribute shapes, never
// app or domain names.

function classTokens(node: HNode): string[] {
  return (node.attrs.class ?? "").split(/\s+/).filter(Boolean);
}

function tokenMatches(node: HNode, re: RegExp): boolean {
  return classTokens(node).some((t) => re.test(t));
}

/** First descendant (not the node itself) carrying a class token
 *  that matches `re`, skipping subtrees for which `skip` holds. */
function firstByToken(
  node: HNode,
  re: RegExp,
  skip?: (n: HNode) => boolean,
): HNode | null {
  for (const n of walk(node)) {
    if (n === node) continue;
    if (skip?.(n)) continue;
    if (tokenMatches(n, re)) return n;
  }
  return null;
}

/** Visible text of a subtree with whole subtrees pruned. */
function textOfPruned(node: HNode, prune: (n: HNode) => boolean): string {
  const parts: string[] = [...node.texts];
  for (const c of node.children) {
    if (prune(c)) continue;
    parts.push(textOfPruned(c, prune));
  }
  return bundleTextOf(parts.join(" "));
}

/** An attribute value that is a literal, not an unrendered
 *  template (`SAVE {{saved_percentage}} + …` must never ship). */
function literalAttr(node: HNode, name: string): string {
  const v = (node.attrs[name] ?? "").trim();
  return v && !v.includes("{{") && !v.includes("}}") ? v : "";
}

export function extractCandidateTiers(
  cand: PassACandidate,
): ExtractedCandidate {
  const containerText = textOf(cand.container);
  const tiers: BundleModelTier[] = cand.members.map((member, i) => {
    const tier = blankTier(`tier-${i + 1}`);
    const text = textOf(member);
    // Gift subtrees (free-item rows inside the card) are segmented
    // separately; their struck prices must never pollute the
    // tier's own price scan (gift rows reuse price-compare hooks).
    const giftCandidates = [...walk(member)].filter(
      (n) => n !== member && tokenMatches(n, /gift/i),
    );
    const giftCandidateSet = new Set(giftCandidates);
    // Topmost gift blocks only (a gifts section, or a lone gift
    // row); badges/titles inside them are parts, not roots.
    const giftRoots = giftCandidates.filter(
      (n) => !ancestors(n, 12).some((a) => giftCandidateSet.has(a)),
    );
    const giftNodes = new Set<HNode>();
    for (const g of giftRoots) for (const n of walk(g)) giftNodes.add(n);
    const inGift = (n: HNode) => giftNodes.has(n);

    // --- Title / subtitle: data-* template attributes first,
    // then class-token roles, then the legacy text fallbacks.
    const titleEl = firstByToken(member, /(^|[-_])title($|[-_])/i, inGift);
    // Badge elements are often nested INSIDE the title element —
    // prune them (and any highlight tab) from the title's text.
    const badgePrune = (n: HNode) =>
      tokenMatches(n, /badge|pill|highlight/i);
    tier.title =
      literalAttr(member, "data-tpl-title") ||
      (titleEl ? textOfPruned(titleEl, badgePrune) : "") ||
      firstStrongText(member) ||
      (text.split(/(?<=[.!?])\s+/)[0] ?? "").slice(0, 48) ||
      `Option ${i + 1}`;
    const subtitleEl = firstByToken(
      member,
      /(^|[-_])(?:subtitle|sub-title|caption)($|[-_])/i,
      inGift,
    );
    tier.subtitle =
      literalAttr(member, "data-tpl-subtitle") ||
      (subtitleEl ? textOf(subtitleEl) : "");
    tier.qty =
      Number.parseInt(member.attrs["data-quantity"] ?? "", 10) ||
      Number.parseInt(tier.title, 10) ||
      i + 1;

    // --- Badges: the floating highlight tab (class token carries
    // "highlight", or a tpl attribute) vs the in-card pill (any
    // other badge/pill/tag token). Rendered text only.
    const highlightEl = firstByToken(member, /highlight/i, inGift);
    // The pill is a badge element that is neither the highlight
    // tab nor one of its ancestors/descendants (wrappers around
    // the tab inherit its text and its badge-ish class names).
    const highlightSet = new Set<HNode>(
      highlightEl
        ? [...walk(highlightEl), ...ancestors(highlightEl, 8)]
        : [],
    );
    const pillEl = [...walk(member)].find(
      (n) =>
        n !== member &&
        !highlightSet.has(n) &&
        !inGift(n) &&
        !tokenMatches(n, /highlight/i) &&
        tokenMatches(n, /badge|pill|tag/i),
    );
    tier.highlightBadge =
      literalAttr(member, "data-tpl-highlight") ||
      (highlightEl ? textOf(highlightEl) : "");
    const pillText = pillEl ? textOf(pillEl) : "";
    if (pillText) {
      if (
        !tier.highlightBadge &&
        /popular|best|recommended/i.test(pillText)
      ) {
        tier.highlightBadge = pillText;
      } else {
        tier.discountBadge = pillText;
      }
    }

    // --- Prices: machine-readable cents attributes are
    // locale-proof and win outright; otherwise the money scan is
    // scoped to the card's price container, gift subtrees pruned.
    let priceCents: number | null = null;
    let compareCents: number | null = null;
    for (const [k, v] of Object.entries(member.attrs)) {
      if (!/cents/i.test(k)) continue;
      const n = Number.parseInt(v, 10);
      if (!Number.isFinite(n)) continue;
      if (/compare|was|original|regular/i.test(k)) compareCents = n;
      else if (/price|bundle|total|amount/i.test(k)) priceCents = n;
    }
    const centsToPrice = (c: number): string =>
      c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2);
    const priceBox = firstByToken(member, /(^|[-_])price($|[-_])/i, inGift);
    const scopedMoney = priceBox
      ? allMoney(textOf(priceBox))
      : allMoney(textOfPruned(member, (n) => giftRoots.includes(n)));
    const money = allMoney(text);
    let price = scopedMoney[0];
    let compare =
      scopedMoney.length > 1 ? scopedMoney[1] : undefined;
    if (priceBox) {
      const currentEl = firstByToken(priceBox, /current|sale|now/i);
      const compareEl = firstByToken(priceBox, /compare|was|old|strike/i);
      if (currentEl) price = allMoney(textOf(currentEl))[0] ?? price;
      if (compareEl) compare = allMoney(textOf(compareEl))[0] ?? compare;
    }
    if (priceCents != null) {
      tier.price = centsToPrice(priceCents);
      tier.price_source = "scraped";
      tier.bundle_price = priceCents / 100;
    } else if (price) {
      tier.price = price.value;
      tier.price_source = "scraped";
      tier.bundle_price = Number(price.value) || null;
      tier.unitSuffix = price.rest;
    }
    if (compareCents != null) {
      tier.compareAtPrice = centsToPrice(compareCents);
    } else if (compare && compare.value !== tier.price) {
      tier.compareAtPrice = compare.value;
    }
    const pct = /(\d+(?:\.\d+)?)\s*%\s*(?:off|save)|save\s*(\d+(?:\.\d+)?)\s*%/i.exec(text);
    const effPrice = tier.price ? { value: tier.price } : undefined;
    const effCompare = tier.compareAtPrice
      ? { value: tier.compareAtPrice }
      : undefined;
    tier.discountPct = pct
      ? Number.parseFloat(pct[1] ?? pct[2] ?? "")
      : effPrice && effCompare
        ? Math.round(
            (1 - Number(effPrice.value) / Number(effCompare.value)) * 100,
          )
        : 0;
    if (!Number.isFinite(tier.discountPct)) tier.discountPct = 0;

    // --- Gift bar: one composed line per gift row — its title,
    // its struck price as rendered, and the FREE marker.
    if (giftRoots.length > 0) {
      // Rows: explicit gift-item rows inside a gifts section, or
      // the gift block itself when it is a single row.
      const rowEls: HNode[] = [];
      for (const root of giftRoots) {
        const items = [...walk(root)].filter(
          (n) => n !== root && tokenMatches(n, /gift-item|gift-row/i),
        );
        if (items.length > 0) rowEls.push(...items.slice(0, 4));
        else rowEls.push(root);
      }
      const lines: string[] = [];
      for (const g of rowEls) {
        const rowTitle =
          firstByToken(g, /(^|[-_])title($|[-_])/i) ??
          firstByToken(g, /gift/i);
        const struckEl = firstByToken(g, /compare|was|old|strike/i);
        const struck = struckEl ? textOf(struckEl) : "";
        const hasFree =
          firstByToken(g, /free/i) != null || /\bfree\b/i.test(textOf(g));
        const titleText = rowTitle ? textOf(rowTitle) : textOf(g);
        const line = [titleText, struck, hasFree ? "FREE" : ""]
          .filter(Boolean)
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        if (line) lines.push(line);
      }
      tier.giftBar = lines.join(" + ").slice(0, 300);
    }

    // --- Nested per-item variant selectors: each <select> in the
    // card contributes its chosen option, grouped by the item
    // container it sits in ("#1 — Color: Orange · Size: XS").
    const selects = [...walk(member)].filter(
      (n) => n.tag === "select" && !inGift(n),
    );
    if (selects.length > 0) {
      const groups = new Map<HNode, HNode[]>();
      for (const sel of selects) {
        // The NEAREST item-shaped ancestor is the per-item box;
        // climbing further reaches the shared selectors container
        // and would merge every item into one group.
        let box: HNode = sel;
        for (const a of ancestors(sel, 4)) {
          if (a === member) break;
          // The item box carries the item's identity (an index
          // attribute or its "#n" label); inner wrappers like a
          // selects container match the token shape but hold
          // neither, so the climb continues past them.
          if (
            tokenMatches(a, /variant-item|item|pair/i) &&
            (a.attrs["data-item-index"] != null ||
              firstByToken(a, /label/i) != null)
          ) {
            box = a;
            break;
          }
        }
        const arr = groups.get(box) ?? [];
        arr.push(sel);
        groups.set(box, arr);
      }
      const entries: string[] = [];
      for (const [box, sels] of groups) {
        const parts = sels.map((sel) => {
          const opts = sel.children.filter((c) => c.tag === "option");
          const chosen =
            opts.find((o) => "selected" in o.attrs) ?? opts[0];
          const label =
            sel.attrs["aria-label"] ?? sel.attrs.name ?? "";
          const val = chosen ? textOf(chosen) : "";
          return [label, val].filter(Boolean).join(": ");
        });
        const labelEl =
          box !== sels[0]
            ? firstByToken(box, /label/i)
            : null;
        const idx = box.attrs["data-item-index"];
        const head =
          (labelEl ? textOf(labelEl) : "") ||
          (idx != null && idx !== ""
            ? `#${Number.parseInt(idx, 10) + 1}`
            : "") ||
          (/#\s*\d+/.exec(box === sels[0] ? "" : textOf(box))?.[0] ?? "");
        const entry = [head, parts.filter(Boolean).join(" · ")]
          .filter(Boolean)
          .join(" — ");
        if (entry) entries.push(entry.slice(0, 60));
      }
      tier.nestedVariants = entries.slice(0, 12);
    }

    // --- Selected: a real checked input, or the selection state
    // class/ARIA the widget paints on the card or its wrapper
    // (styled-span radios carry no <input> at all).
    const input =
      [...walk(member)].find(
        (n) =>
          n.tag === "input" &&
          (n.attrs.type === "radio" || n.attrs.type === "checkbox"),
      ) ??
      (member.attrs.for
        ? [...walk(cand.container)].find(
            (n) => n.tag === "input" && n.attrs.id === member.attrs.for,
          )
        : undefined);
    const stateCarriers = [member, ...ancestors(member, 2)];
    tier.selected =
      (input ? "checked" in input.attrs : false) ||
      stateCarriers.some(
        (n) =>
          tokenMatches(n, /^(?:selected|checked)$/i) ||
          n.attrs["aria-checked"] === "true" ||
          n.attrs["data-selected"] === "true",
      );
    tier.is_default_selected = tier.selected;
    // Multi-product kit: >= 2 distinct product links in one item.
    const links = memberLinks(member);
    const handles = new Set(
      links.map((l) => /\/products\/([^/?#]+)/.exec(l.attrs.href ?? "")?.[1] ?? ""),
    );
    handles.delete("");
    if (handles.size >= 2) {
      tier.included_products = links
        .map((l): KitIncludedProduct | null => {
          const handle = /\/products\/([^/?#]+)/.exec(l.attrs.href ?? "")?.[1];
          if (!handle) return null;
          const img = [...walk(l)].find((n) => n.tag === "img");
          return {
            product_ref: {
              product_handle: handle,
              title: textOf(l) || (img?.attrs.alt ?? "") || handle,
              product_url: l.attrs.href ?? "",
              image_url: img?.attrs.src ?? "",
            },
            quantity: 1,
            unit_price: null,
            is_free_item: /free/i.test(textOf(l)),
          };
        })
        .filter((x): x is KitIncludedProduct => x !== null);
      // The kit total: a money amount near a total/only cue, else
      // the member's LAST money amount; none -> missing (Tier 3).
      const totalCue = /total/i.exec(text);
      const totalMoney = totalCue
        ? parseBundleMoney(text.slice(totalCue.index, totalCue.index + 40))
        : null;
      const last = money[money.length - 1];
      if (totalMoney) {
        tier.bundle_price = Number(totalMoney.value) || null;
        tier.price = totalMoney.value;
        tier.price_source = "scraped";
      } else if (last && money.length > tier.included_products.length) {
        tier.bundle_price = Number(last.value) || null;
        tier.price = last.value;
        tier.price_source = "scraped";
      } else {
        tier.bundle_price = null;
        tier.price = "";
        tier.price_source = "missing";
      }
    }
    return tier;
  });

  let archetype: BundleArchetype = "quantity_break";
  let selectionMode: ExtractedCandidate["selectionMode"] = "single";
  if (tiers.some((t) => t.included_products.length >= 2)) {
    archetype = "multi_product_kit";
  } else if (cand.members.every((mm) => mm.tag === "option")) {
    archetype = "dropdown_select";
    selectionMode = "dropdown";
  } else if (cand.statefulControls.includes("checkbox_total")) {
    archetype = "checkbox_list";
    selectionMode = "multi";
  } else if (
    cand.container.tag === "table" ||
    cand.members.some((mm) => mm.tag === "tr")
  ) {
    archetype = "comparison_table";
    selectionMode = "table";
  } else if (/buy\s+one\s+get|\bbogo\b/i.test(containerText)) {
    archetype = "bogo_gift";
  }
  const subscriptionLayer =
    cand.subscriptionCue && archetype === "quantity_break";
  if (cand.subscriptionCue && /one-?time/i.test(containerText) && archetype === "quantity_break" && !cand.quantityCue) {
    archetype = "subscription_bundle";
  }
  return { tiers, archetype, selectionMode, subscriptionLayer };
}

// ---------------------------------------------------------------------
// Pass B — embedded JSON mining

export interface EmbeddedJsonResult {
  tiers: BundleModelTier[];
  appSignature: string;
  subscriptionLayer: boolean;
}

const APP_SIGNATURES: [RegExp, string][] = [
  [/kaching/i, "kaching"],
  [/pumper/i, "pumper"],
  [/wide[\s_-]?bundles?/i, "wide-bundles"],
  [/bundler/i, "bundler"],
  [/fast[\s_-]?bundle/i, "fast-bundle"],
  [/recharge/i, "recharge"],
  [/skio/i, "skio"],
  [/quantity[\s_-]?breaks?/i, "quantity-breaks"],
];

export function detectAppSignature(html: string): string {
  for (const [re, name] of APP_SIGNATURES) {
    if (re.test(html)) return name;
  }
  return "";
}

function tiersFromJsonValue(value: unknown, depth: number): BundleModelTier[] | null {
  if (depth > 6 || value === null || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    const items = value.filter(
      (v): v is Record<string, unknown> =>
        v !== null && typeof v === "object" && !Array.isArray(v),
    );
    const looksLikeTiers =
      items.length >= 2 &&
      items.every((it) => {
        const keys = Object.keys(it).join(" ").toLowerCase();
        return /price/.test(keys) && /quant|qty|title|name|label/.test(keys);
      });
    if (looksLikeTiers) {
      return items.map((it, i) => {
        const tier = blankTier(`tier-${i + 1}`);
        const num = (v: unknown): number | null => {
          const n = typeof v === "number" ? v : Number.parseFloat(String(v ?? ""));
          return Number.isFinite(n) ? n : null;
        };
        tier.title = String(it.title ?? it.name ?? it.label ?? `Option ${i + 1}`);
        tier.qty = num(it.quantity ?? it.qty) ?? i + 1;
        const price = num(it.price);
        if (price !== null) {
          tier.price = String(price);
          tier.bundle_price = price;
          tier.price_source = "scraped";
        }
        const compare = num(it.compare_at_price ?? it.compareAtPrice);
        if (compare !== null) tier.compareAtPrice = String(compare);
        const pct = num(it.discount_pct ?? it.discountPct ?? it.discount);
        if (pct !== null) tier.discountPct = pct;
        tier.selected = it.selected === true || it.is_default_selected === true;
        tier.is_default_selected = tier.selected;
        return tier;
      });
    }
    for (const item of value) {
      const found = tiersFromJsonValue(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  for (const v of Object.values(value as Record<string, unknown>)) {
    const found = tiersFromJsonValue(v, depth + 1);
    if (found) return found;
  }
  return null;
}

/** Pass B: mine embedded JSON (application/json scripts, data-*
 *  JSON on app mounts) for bundle tier data. A rescue path, never
 *  the primary source. */
export function mineEmbeddedBundleJson(html: string): EmbeddedJsonResult | null {
  const appSignature = detectAppSignature(html);
  const subscriptionLayer = /selling_plan_groups/.test(html);
  const candidates: string[] = [];
  const scriptRe = /<script\b[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = scriptRe.exec(html)) !== null) {
    if (m[1]) candidates.push(m[1]);
  }
  const dataRe = /\bdata-[a-z0-9-]*="(\{[^"]{20,})"/gi;
  while ((m = dataRe.exec(html)) !== null) {
    if (m[1]) candidates.push(m[1].replace(/&quot;/g, '"'));
  }
  for (const raw of candidates.slice(0, 12)) {
    try {
      const parsed: unknown = JSON.parse(raw);
      const tiers = tiersFromJsonValue(parsed, 0);
      if (tiers && tiers.length >= 2) {
        return { tiers, appSignature, subscriptionLayer };
      }
    } catch {
      // Not JSON — keep mining.
    }
  }
  if (subscriptionLayer && appSignature) {
    return { tiers: [], appSignature, subscriptionLayer };
  }
  return null;
}

// ---------------------------------------------------------------------
// Footprint detection

export interface BundleFootprint {
  source: "app_mount_only" | "script_footprint_only" | "";
  appSignature: string;
}

/** A bundle that exists but renders only via JS: an EMPTY app
 *  mount in the buy box, or nothing but the app's loader script. */
export function detectBundleFootprint(html: string): BundleFootprint {
  const appSignature = detectAppSignature(html);
  const emptyMount =
    /<shopify-app-block\b[^>]*>\s*<\/shopify-app-block>/i.test(html) ||
    /<(?:div|section)\b[^>]*(?:id|class)="[^"]*(?:kaching|pumper|bundle|quantity-break|wide-bundle)[^"]*"[^>]*>\s*<\/(?:div|section)>/i
      .test(html);
  if (emptyMount) return { source: "app_mount_only", appSignature };
  const loader =
    /<script\b[^>]*src="[^"]*(?:kaching|pumper|widebundle|wide-bundle|bundler|fastbundle|fast-bundle|quantity-break)[^"]*"/i
      .test(html);
  if (loader) return { source: "script_footprint_only", appSignature };
  return { source: "", appSignature };
}

// ---------------------------------------------------------------------
// CSS token resolution (capped external stylesheets)

export interface ExternalStylesheet {
  url: string;
  css: string;
  loadMs?: number;
}

export interface TokenResolution {
  accent: string;
  selectedBg: string;
  tokenSource: "inline_css" | "stylesheet_css" | "uncertain_tokens";
  warnings: string[];
}

const ACCENT_VARS = [
  "--color-base-accent-1",
  "--color-accent-1",
  "--gradient-base-accent-1",
  "--accent-color",
  "--accent",
];

function cssColorToHexDetect(value: string): string {
  const v = value.trim();
  const hex = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(v);
  if (hex) {
    const h = hex[1] ?? "";
    return h.length === 3
      ? `#${h.split("").map((c) => c + c).join("")}`.toUpperCase()
      : `#${h}`.toUpperCase();
  }
  const rgb = /(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(v);
  if (rgb) {
    const h = (n: number) =>
      Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0").toUpperCase();
    return `#${h(Number(rgb[1]))}${h(Number(rgb[2]))}${h(Number(rgb[3]))}`;
  }
  return "";
}

function accentFromCss(css: string): string {
  for (const varName of ACCENT_VARS) {
    const m = new RegExp(
      `${varName.replace(/-/g, "\\-")}\\s*:\\s*([^;]+);`,
    ).exec(css);
    if (m) {
      const hex = cssColorToHexDetect(m[1] ?? "");
      if (hex) return hex;
    }
  }
  // Role-named custom properties (bench round, 2026-12-01):
  // bundle apps embed their OWN token block as CSS variables
  // named by ROLE, not by the theme's accent-1 vocabulary —
  // e.g. --<app>-selected-tier-border, --<app>-radio-color,
  // --<app>-selected-radio-color all carrying the widget's
  // interactive accent (FeetyFirst's block: #20414f, while the
  // theme-var pass found nothing and the accent fell back to
  // the neutral palette). The pass keys on the ROLE words
  // (selected / radio / accent) inside the property name —
  // never on a vendor prefix — in priority order: a
  // selected-state colour first, then a radio colour, then
  // any accent-named property.
  const decls = [...css.matchAll(/(--[A-Za-z0-9-]+)\s*:\s*([^;]+);/g)].map(
    (m) => ({ name: m[1] ?? "", value: m[2] ?? "" }),
  );
  // Candidates: role word (selected / radio / accent /
  // primary) + a colour-bearing suffix (color / border / bg).
  // A lone candidate is weak evidence — a selected tier's BG
  // is a surface (often white), while its BORDER and the
  // radio colour carry the accent. So the winner is by
  // CONSENSUS: the hex named by the most role vars wins;
  // ties break toward selected/radio over accent/primary,
  // then document order.
  const candidates: { hex: string; strong: boolean; index: number }[] = [];
  decls.forEach((d, index) => {
    const role = /selected|radio|accent|primary/i.test(d.name);
    if (!role) return;
    if (!/color|border|bg|background/i.test(d.name)) return;
    const hex = cssColorToHexDetect(d.value);
    if (!hex) return;
    candidates.push({
      hex,
      strong: /selected|radio/i.test(d.name),
      index,
    });
  });
  if (candidates.length === 0) return "";
  const tally = new Map<string, { count: number; strong: number; first: number }>();
  for (const c of candidates) {
    const t = tally.get(c.hex) ?? { count: 0, strong: 0, first: c.index };
    t.count += 1;
    if (c.strong) t.strong += 1;
    tally.set(c.hex, t);
  }
  let best = "";
  let bestKey: [number, number, number] = [-1, -1, Number.MAX_SAFE_INTEGER];
  for (const [hex, t] of tally) {
    const key: [number, number, number] = [t.count, t.strong, -t.first];
    if (
      key[0] > bestKey[0] ||
      (key[0] === bestKey[0] && key[1] > bestKey[1]) ||
      (key[0] === bestKey[0] && key[1] === bestKey[1] && key[2] > bestKey[2])
    ) {
      best = hex;
      bestKey = key;
    }
  }
  return best;
}

function tintOf(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "";
  const n = Number.parseInt(m[1] ?? "", 16);
  if (!Number.isFinite(n)) return "";
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, 0.07)`;
}

/** Resolve the accent token with LOCKED caps and fallback order:
 *  inline_css > stylesheet_css (max 3 files, 2500 ms/file,
 *  5000 ms total, <= 512 KB/file, same-origin + cdn.shopify.com)
 *  > Add-to-Cart button colour > neutral #111827. Both fallbacks
 *  report tokenSource "uncertain_tokens". NEVER hardcodes orange. */
export function resolveBundleTokens(
  html: string,
  stylesheets: ExternalStylesheet[] = [],
  pageOrigin = "",
): TokenResolution {
  const warnings: string[] = [];
  const inlineCss = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((x) => x[1] ?? "")
    .join("\n");
  const inlineAccent = accentFromCss(inlineCss) || accentFromCss(html);
  if (inlineAccent) {
    return {
      accent: inlineAccent,
      selectedBg: tintOf(inlineAccent),
      tokenSource: "inline_css",
      warnings,
    };
  }
  let used = 0;
  let totalMs = 0;
  for (const sheet of stylesheets) {
    if (used >= 3) {
      warnings.push("css_file_skipped");
      continue;
    }
    const loadMs = sheet.loadMs ?? 0;
    if (loadMs > 2500 || totalMs + loadMs > 5000) {
      warnings.push("css_file_skipped");
      continue;
    }
    if (new TextEncoder().encode(sheet.css).length > 512 * 1024) {
      warnings.push("css_file_skipped");
      continue;
    }
    if (pageOrigin) {
      let origin = "";
      try {
        origin = new URL(sheet.url).origin;
      } catch {
        origin = "";
      }
      if (origin !== pageOrigin && origin !== "https://cdn.shopify.com") {
        warnings.push("css_file_skipped");
        continue;
      }
    }
    used += 1;
    totalMs += loadMs;
    const accent = accentFromCss(sheet.css);
    if (accent) {
      return {
        accent,
        selectedBg: tintOf(accent),
        tokenSource: "stylesheet_css",
        warnings,
      };
    }
  }
  // Add-to-Cart button fallback: an inline style or a CSS rule for
  // the ATC selectors. Uncertain by definition.
  const atcRule =
    /(?:add-to-cart|product-form__submit|btn--add)[^{]*\{[^}]*?background(?:-color)?\s*:\s*([^;}]+)/i
      .exec(inlineCss);
  const atcInline =
    /<button\b[^>]*(?:name="add"|id="add-to-cart")[^>]*style="[^"]*background(?:-color)?\s*:\s*([^;"]+)/i
      .exec(html);
  const atcHex = cssColorToHexDetect(atcRule?.[1] ?? atcInline?.[1] ?? "");
  if (atcHex) {
    return {
      accent: atcHex,
      selectedBg: tintOf(atcHex),
      tokenSource: "uncertain_tokens",
      warnings,
    };
  }
  return {
    accent: "#111827",
    selectedBg: tintOf("#111827"),
    tokenSource: "uncertain_tokens",
    warnings,
  };
}

// ---------------------------------------------------------------------
// Inferred prices (guard-railed)

/** Inference is allowed ONLY for single-SKU quantity_break tiers
 *  with an explicit base price, an integer qty, an explicit
 *  discount % and an EMPTY price slot:
 *  per-unit price = basePrice × (1 − discountPct / 100)
 *  (equivalently the tier total basePrice × qty × (1 − pct) spread
 *  over qty units). FORBIDDEN for every other archetype — those
 *  keep price_source "missing" and route by the tier rules. */
export function applyInferredPrices(
  tiers: BundleModelTier[],
  archetype: BundleArchetype,
  basePrice: string,
): boolean {
  if (archetype !== "quantity_break") return false;
  const base = Number(basePrice);
  if (!Number.isFinite(base) || base <= 0) return false;
  let applied = false;
  for (const tier of tiers) {
    if (tier.price.trim() !== "") continue;
    if (!Number.isInteger(tier.qty) || tier.qty <= 0) continue;
    if (!(tier.discountPct > 0)) continue;
    tier.price = (base * (1 - tier.discountPct / 100)).toFixed(2);
    tier.inferredPrice = true;
    tier.priceConfirmed = false;
    tier.price_source = "scraped";
    applied = true;
  }
  return applied;
}

/** Export/verify gate: unconfirmed inferred prices are a HARD
 *  failure until the user confirms each one. */
export function inferredPriceGateViolations(model: BundleModel): string[] {
  return model.tiers
    .filter((t) => t.inferredPrice === true && t.priceConfirmed !== true)
    .map((t) => `unconfirmed_inferred_price:${t.id}`);
}

// ---------------------------------------------------------------------
// Media caps

export interface BundleMediaCandidate {
  url: string;
  sizeBytes?: number;
  loadMs?: number;
}

/** Mirror at most 12 bundle images (<= 512 KB, <= 3000 ms each).
 *  Skips are warnings, never failures. */
export function planBundleMedia(images: BundleMediaCandidate[]): {
  kept: string[];
  warnings: string[];
} {
  const kept: string[] = [];
  const warnings: string[] = [];
  for (const img of images) {
    if (
      (img.sizeBytes !== undefined && img.sizeBytes > 512 * 1024) ||
      (img.loadMs !== undefined && img.loadMs > 3000)
    ) {
      warnings.push("media_skipped");
      continue;
    }
    if (kept.length >= 12) {
      warnings.push("media_cap_exceeded");
      continue;
    }
    kept.push(img.url);
  }
  return { kept, warnings };
}

// ---------------------------------------------------------------------
// Tier routing (LOCKED)

export interface TierRoutingInput {
  confidence: number;
  archetype: BundleArchetype;
  preset: BundlePreset | "";
  statefulControls: string[];
  allPricesScraped: boolean;
  tokensResolved: boolean;
  exoticLayout: boolean;
  kitMissingPrice: boolean;
  /** False for multi-select shapes (checkbox lists) — Tier 2 is
   *  single-choice only. */
  selectionIsSingleChoice: boolean;
}

/** Tier 1 needs confidence >= 70 AND a clean preset map AND 100%
 *  scraped data AND resolved tokens AND no stateful controls.
 *  Tier 2 is ONLY static single-choice radio/card stacks and fixed
 *  display kits with 100% scraped prices. Everything else is
 *  Tier 3 — it always carries a gate flag. */
export function routeBundleRenderTier(
  input: TierRoutingInput,
): { renderTier: 1 | 2 | 3; reason: string } {
  if (input.kitMissingPrice) {
    return { renderTier: 3, reason: "kit_missing_bundle_price" };
  }
  if (input.statefulControls.length > 0) {
    return {
      renderTier: 3,
      reason: `stateful_control:${input.statefulControls[0] ?? ""}`,
    };
  }
  if (input.confidence < 40) {
    return { renderTier: 3, reason: "low_confidence" };
  }
  if (
    input.confidence >= 70 &&
    input.preset !== "" &&
    input.allPricesScraped &&
    input.tokensResolved &&
    !input.exoticLayout
  ) {
    return { renderTier: 1, reason: "preset_match" };
  }
  // NOTE: comparison_table / dropdown_select / checkbox_list /
  // subscription shapes are NEVER Tier 2 — a table may reach
  // Tier 1 as the comparison_table preset, the rest are Tier 3.
  const tier2Shape =
    input.archetype === "quantity_break" ||
    input.archetype === "bogo_gift" ||
    input.archetype === "multi_product_kit";
  if (
    tier2Shape &&
    input.allPricesScraped &&
    input.selectionIsSingleChoice &&
    (input.confidence >= 40 || input.exoticLayout)
  ) {
    return { renderTier: 2, reason: "static_fallback" };
  }
  return { renderTier: 3, reason: "unroutable" };
}

// ---------------------------------------------------------------------
// Orchestration

export interface DetectBundleInput {
  html: string;
  sourceUrl?: string;
  sourcePageType?: string;
  httpStatus?: number;
  fetchStatus?: "ok" | "blocked";
  stylesheets?: ExternalStylesheet[];
  pageOrigin?: string;
  /** The product's explicit base (unit) price, when known. */
  basePrice?: string;
  /** The HTML was pasted by the user from their own browser
   *  (Tier 3 recovery) instead of fetched. */
  pasted?: boolean;
}

function modelTierFromData(
  t: BundleData["tiers"][number],
  i: number,
): BundleModelTier {
  const tier = blankTier(`tier-${i + 1}`);
  return {
    ...tier,
    qty: t.qty,
    title: t.title,
    subtitle: t.subtitle,
    discountPct: t.discountPct,
    discountBadge: t.discountBadge,
    highlightBadge: t.highlightBadge,
    price: t.price,
    compareAtPrice: t.compareAtPrice,
    unitSuffix: t.unitSuffix,
    giftBar: t.giftBar,
    nestedVariants: t.nestedVariants,
    nestedVariantGroups: t.nestedVariantGroups,
    selected: t.selected,
    inferredPrice: t.inferredPrice === true,
    priceConfirmed: t.priceConfirmed === true,
    is_default_selected: t.selected,
    bundle_price: t.price ? Number(t.price) || null : null,
    price_source: t.price ? "scraped" : "missing",
  };
}

function hashString(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(36);
}

function scanSecondarySurfaces(
  root: HNode,
  primary: HNode | null,
): BundleSecondarySurface[] {
  const out: BundleSecondarySurface[] = [];
  const insidePrimary = (n: HNode): boolean => {
    let cur: HNode | null = n;
    while (cur) {
      if (cur === primary) return true;
      cur = cur.parent;
    }
    return false;
  };
  for (const n of walk(root)) {
    if (n.tag === "#root" || insidePrimary(n)) continue;
    if (ancestors(n, 8).some((a) => isExcludedRegion(a))) continue;
    const cls = n.attrs.class ?? "";
    const style = n.attrs.style ?? "";
    const text = textOf(n);
    if (
      (/sticky/i.test(cls) || /position\s*:\s*(?:fixed|sticky)/i.test(style)) &&
      /[$€£¥₫]/.test(text) &&
      QTY_CUE_RE.test(text) &&
      !out.some((s) => s.archetype === "sticky_bar")
    ) {
      out.push({ archetype: "sticky_bar", label: "Sticky bundle bar" });
    }
  }
  return out;
}

function emptyModel(input: DetectBundleInput): BundleModel {
  return {
    bundle_id: `bundle-${hashString(input.sourceUrl ?? "")}`,
    source_url: input.sourceUrl ?? "",
    source_page_type: input.sourcePageType ?? "product",
    detection_source: "none",
    detection_confidence: 0,
    gate_status: "pass",
    archetype: "unknown",
    preset: "",
    layout: "stack",
    selection_mode: "single",
    subscription_layer: false,
    renderTier: 3,
    header: "",
    tiers: [],
    tokens: { ...DEFAULT_BUNDLE_TOKENS, accent: "", selectedBg: "" },
    currency: "USD",
    fallbackHtml: "",
    diagnostics: {
      warnings: [],
      reason: "",
      appSignature: "",
      fetchStatus: "ok",
      httpStatus: input.httpStatus ?? 200,
      blockSignature: "",
      tokenSource: "",
      statefulControls: [],
    },
    secondary_surfaces: [],
  };
}

/** Run the full detection pipeline over one fetched page.
 *  Returns null ONLY when the fetch was ok, the footprint is
 *  zero, and no candidate scored >= 45 — a true no-bundle page. */
export function detectBundle(input: DetectBundleInput): BundleModel | null {
  const html = input.html ?? "";
  const fetchCls: FetchClassification =
    input.fetchStatus !== undefined
      ? {
          status: input.fetchStatus,
          blockSignature:
            input.fetchStatus === "blocked"
              ? `http_${input.httpStatus ?? 0}`
              : "",
        }
      : classifyFetch(html, input.httpStatus);
  const model = emptyModel(input);
  model.diagnostics.appSignature = detectAppSignature(html);

  // Step 0 — fetch state first. Blocked: no scoring, Tier 3,
  // flag_requires_review. A blocked fetch is NEVER "no bundle".
  if (fetchCls.status === "blocked") {
    model.gate_status = "flag_requires_review";
    model.renderTier = 3;
    model.diagnostics.fetchStatus = "blocked";
    model.diagnostics.blockSignature = fetchCls.blockSignature;
    model.diagnostics.reason = "fetch_blocked";
    return model;
  }

  const legacy = extractBundleWidget(html);
  const passA = scoreBundleCandidates(html);
  const passB = mineEmbeddedBundleJson(html);
  const footprint = detectBundleFootprint(html);
  const resolution = resolveBundleTokens(
    html,
    input.stylesheets ?? [],
    input.pageOrigin ?? "",
  );
  model.diagnostics.warnings.push(...resolution.warnings);
  model.diagnostics.tokenSource = resolution.tokenSource;
  if (passB?.appSignature) {
    model.diagnostics.appSignature = passB.appSignature;
  }

  let tiers: BundleModelTier[] = [];
  let archetype: BundleArchetype = "quantity_break";
  let preset: BundlePreset | "" = "";
  let layout: "stack" | "grid" = "stack";
  let selectionMode: BundleModel["selection_mode"] = "single";
  let subscriptionLayer = passB?.subscriptionLayer ?? false;
  let statefulControls: string[] = [];
  let exoticLayout = false;
  let fallbackHtml = "";
  let confidence = 0;
  let detectionSource: BundleDetectionSource = input.pasted
    ? "pasted_html"
    : "dom_scoring";
  let header = "";
  let baseTokens: BundleTokens = {
    ...DEFAULT_BUNDLE_TOKENS, accent: "", selectedBg: "",
  };
  let primaryContainer: HNode | null = passA?.container ?? null;

  if (legacy && legacy.tiers.length > 0) {
    // Recognized construct with fully extracted tiers — the
    // strongest signal there is; Pass A corroborates it.
    tiers = legacy.tiers.map(modelTierFromData);
    header = legacy.header;
    baseTokens = legacy.tokens;
    preset = legacy.preset;
    layout = legacy.layout;
    exoticLayout = legacy.layout === "grid";
    fallbackHtml = legacy.fallbackHtml;
    subscriptionLayer = subscriptionLayer || (passA?.subscriptionCue ?? false);
    const allPriced = legacy.tiers.every((t) => t.price !== "");
    confidence = Math.max(passA?.confidence ?? 0, allPriced ? 92 : 85);
  } else if (passA && passA.confidence >= 45) {
    const extracted = extractCandidateTiers(passA);
    tiers = extracted.tiers;
    archetype = extracted.archetype;
    selectionMode = extracted.selectionMode;
    subscriptionLayer = subscriptionLayer || extracted.subscriptionLayer;
    statefulControls = passA.statefulControls;
    confidence = passA.confidence;
    exoticLayout = /grid|horizontal/i.test(classIdOf(passA.container));
    preset =
      archetype === "quantity_break"
        ? exoticLayout
          ? "horizontal_grid"
          : "kaching-stack"
        : archetype === "comparison_table"
          ? "comparison_table"
          : archetype === "dropdown_select"
            ? "dropdown_select"
            : archetype === "checkbox_list"
              ? "checkbox_list"
              : "";
    if (passA.confidence >= 40) {
      fallbackHtml = sanitizeBundleFallback(
        html.slice(passA.container.start, passA.container.end),
      );
    }
  } else if (passB && passB.tiers.length >= 2) {
    tiers = passB.tiers;
    confidence = 75;
    detectionSource = input.pasted ? "pasted_html" : "embedded_json";
    preset = "kaching-stack";
    subscriptionLayer = passB.subscriptionLayer;
  } else if (legacy && legacy.fallbackHtml) {
    // A recognized construct whose tiers could not be read: the
    // sanitized fragment ships as Tier 2 (existing behaviour).
    model.tiers = [];
    model.tokens = { ...legacy.tokens, tokenSource: resolution.tokenSource };
    if (resolution.accent) model.tokens.accent = resolution.accent;
    model.renderTier = 2;
    model.fallbackHtml = legacy.fallbackHtml;
    model.preset = legacy.preset;
    model.detection_confidence = 55;
    model.detection_source = detectionSource;
    model.gate_status = "flag_ambiguous";
    model.diagnostics.reason = "construct_tiers_unreadable";
    model.secondary_surfaces = scanSecondarySurfaces(
      parseHtmlTree(html),
      primaryContainer,
    );
    return model;
  } else if (footprint.source) {
    // JS-only bundle: a mount or a loader script, no readable
    // data. Tier 3 diagnostic — never a silent "no bundle".
    model.detection_source = footprint.source;
    model.renderTier = 3;
    model.gate_status =
      footprint.source === "app_mount_only"
        ? "flag_requires_review"
        : "flag_ambiguous";
    model.diagnostics.reason = footprint.source;
    model.diagnostics.appSignature =
      footprint.appSignature || model.diagnostics.appSignature;
    return model;
  } else {
    return null;
  }

  // Inferred prices (guard-railed) — quantity_break only.
  const basePrice =
    input.basePrice ??
    tiers.find((t) => t.compareAtPrice !== "")?.compareAtPrice ??
    "";
  const inferredApplied = applyInferredPrices(tiers, archetype, basePrice);

  // Tokens: the resolution wins when it found a real accent.
  const tokens: BundleTokens = { ...baseTokens };
  if (resolution.accent) {
    tokens.accent = resolution.accent;
    if (resolution.selectedBg) tokens.selectedBg = resolution.selectedBg;
  }
  tokens.tokenSource = resolution.tokenSource;
  model.tokens = tokens;

  const allPricesScraped =
    tiers.length > 0 &&
    tiers.every(
      (t) => t.price !== "" && t.price_source === "scraped" && !t.inferredPrice,
    );
  const kitMissingPrice =
    archetype === "multi_product_kit" &&
    tiers.some((t) => t.bundle_price === null);
  const routing = routeBundleRenderTier({
    confidence,
    archetype,
    preset,
    statefulControls,
    allPricesScraped,
    tokensResolved: resolution.tokenSource !== "uncertain_tokens",
    exoticLayout,
    kitMissingPrice,
    selectionIsSingleChoice:
      selectionMode === "single" || selectionMode === "table",
  });
  let renderTier = routing.renderTier;
  if (renderTier === 2 && !fallbackHtml) {
    renderTier = 3;
    model.diagnostics.reason = "no_fallback_fragment";
  } else {
    model.diagnostics.reason = routing.reason;
  }

  // Gate status: uncertainty is always flagged, never passed over.
  let gate: BundleGateStatus = "pass";
  if (confidence >= 45 && confidence < 70) gate = "flag_ambiguous";
  if (inferredApplied || resolution.tokenSource === "uncertain_tokens") {
    if (gate === "pass") gate = "flag_uncertain";
  }
  if (renderTier === 3 && gate === "pass") gate = "flag_ambiguous";

  model.tiers = tiers;
  model.header = header;
  model.archetype = archetype;
  model.preset = preset;
  model.layout = layout;
  model.selection_mode = selectionMode;
  model.subscription_layer = subscriptionLayer;
  model.renderTier = renderTier;
  model.fallbackHtml = renderTier === 2 ? fallbackHtml : "";
  model.detection_confidence = confidence;
  model.detection_source = detectionSource;
  model.gate_status = gate;
  model.diagnostics.statefulControls = statefulControls;
  model.secondary_surfaces = scanSecondarySurfaces(
    parseHtmlTree(html),
    primaryContainer,
  );
  return model;
}

/** Tier 3 recovery: the user pastes the HYDRATED DOM copied from
 *  their own browser; Pass A re-runs locally on the pasted HTML —
 *  no fetch, no JS. */
export function analyzePastedBundleHtml(
  html: string,
  sourceUrl = "",
): BundleModel | null {
  const model = detectBundle({ html, sourceUrl, pasted: true });
  if (model && model.detection_source !== "none") {
    model.detection_source = "pasted_html";
  }
  return model;
}
