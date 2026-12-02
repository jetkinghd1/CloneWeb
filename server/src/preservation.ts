// ---------------------------------------------------------------------
// Tier B — Scoped DOM/CSS Section Preservation (Architectural Reset
// Phase 2, Handoff 2A). Instead of re-compiling a body section into
// an archetype (which loses the coupled source CSS — report 128:
// source two-column intro rendered one-column, column heights
// 0.30 → 1.00), a stylesheet-complete section is PRESERVED: its
// sanitized DOM plus the distilled subset of the page's CSS that
// actually targets it, scoped under #csp-sec-<id>, with editable
// leaves parameterized into Shopify section/block settings.
//
// Pure functions only — the builder (actions.ts) feeds page HTML +
// stylesheet texts in and stores the result on the draft; the
// client renders/exports from the stored record. No sample-page
// values live here: every parameter comes from the section's own
// DOM/CSS (Oracle rule).
// ---------------------------------------------------------------------

import { sanitizeSnippet } from "./coverage";

export interface PreservedSetting {
  id: string;
  type: "text" | "richtext" | "image_picker" | "url" | "color";
  label: string;
  value: string;
}

export interface PreservedBlockGroup {
  id: string;
  label: string;
  settings: { id: string; type: PreservedSetting["type"]; label: string }[];
  /** One item's markup with [[csp-block:<id>]] placeholders. */
  itemHtml: string;
  items: { values: Record<string, string> }[];
}

export interface AnimationRecord {
  sectionId: string;
  name: string;
  trigger: "css" | "scroll-reveal" | "css-initial-hidden";
  action: "kept" | "neutralized";
}

export interface PreservedSectionData {
  html: string;
  css: string;
  settings: PreservedSetting[];
  blocks: PreservedBlockGroup[];
  animations: AnimationRecord[];
}

export const SETTING_PLACEHOLDER = (id: string) => `[[csp-set:${id}]]`;
export const BLOCK_PLACEHOLDER = (id: string) => `[[csp-block:${id}]]`;
export const MAX_SECTION_SETTINGS = 25;

// ---------------------------------------------------------------------
// Mini DOM (sections are capped ~30k chars; a small tag-stack parser
// is enough and keeps this module dependency-free).
// ---------------------------------------------------------------------

interface El {
  tag: string;
  attrs: [string, string][];
  children: (El | string)[];
}

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);

export function parseHtml(html: string): El {
  const root: El = { tag: "#root", attrs: [], children: [] };
  const stack: El[] = [root];
  const tokenRe = /<!--[\s\S]*?-->|<![^>]*>|<\/?[a-zA-Z][^>]*>|[^<]+/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html))) {
    const tok = m[0];
    if (tok.startsWith("<!--") || tok.startsWith("<!")) continue;
    if (tok.startsWith("</")) {
      const name = tok.slice(2, -1).trim().toLowerCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i]!.tag === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (tok.startsWith("<")) {
      const inner = tok.slice(1, -1);
      const selfClose = /\/\s*$/.test(inner);
      const nameM = inner.match(/^([a-zA-Z][\w-]*)/);
      if (!nameM) continue;
      const tag = nameM[1]!.toLowerCase();
      const attrSrc = inner.slice(nameM[0].length);
      const attrs: [string, string][] = [];
      const attrRe = /([\w-]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
      let am: RegExpExecArray | null;
      while ((am = attrRe.exec(attrSrc))) {
        attrs.push([am[1]!.toLowerCase(), am[3] ?? am[4] ?? am[5] ?? ""]);
      }
      const el: El = { tag, attrs, children: [] };
      stack[stack.length - 1]!.children.push(el);
      if (!selfClose && !VOID_TAGS.has(tag)) stack.push(el);
      continue;
    }
    stack[stack.length - 1]!.children.push(tok);
  }
  return root;
}

function escAttr(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

export function serializeHtml(node: El | string): string {
  if (typeof node === "string") return node;
  if (node.tag === "#root") return node.children.map(serializeHtml).join("");
  const attrs = node.attrs
    .map(([k, v]) => (v === "" ? ` ${k}` : ` ${k}="${escAttr(v)}"`))
    .join("");
  if (VOID_TAGS.has(node.tag)) return `<${node.tag}${attrs}>`;
  return `<${node.tag}${attrs}>${node.children.map(serializeHtml).join("")}</${node.tag}>`;
}

function attrOf(el: El, name: string): string {
  return el.attrs.find(([k]) => k === name)?.[1] ?? "";
}
function setAttr(el: El, name: string, value: string): void {
  const found = el.attrs.find(([k]) => k === name);
  if (found) found[1] = value;
  else el.attrs.push([name, value]);
}
function textOf(el: El): string {
  return el.children
    .map((c) => (typeof c === "string" ? c : textOf(c)))
    .join("");
}
function walk(el: El, fn: (el: El, parent: El) => void, parent: El): void {
  fn(el, parent);
  for (const c of el.children) {
    if (typeof c !== "string") walk(c, fn, el);
  }
}

// ---------------------------------------------------------------------
// Sanitization beyond sanitizeSnippet: drop embed/iframe/object
// elements entirely, unwrap <form> (keep children, drop the posting
// target), strip scroll-reveal attributes/classes.
// ---------------------------------------------------------------------

const REVEAL_CLASS_RE =
  /(^|\s)(aos-init|aos-animate|wow|reveal|reveal-init|invisible|opacity-0)(\s|$)/;

export function sanitizeForPreservation(
  html: string,
  sourceOrigin: string,
  sectionId: string,
): { html: string; animations: AnimationRecord[] } {
  const animations: AnimationRecord[] = [];
  let out = html
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, "")
    .replace(/<object\b[\s\S]*?<\/object>/gi, "")
    .replace(/<embed\b[^>]*>/gi, "")
    .replace(/<form\b[^>]*>/gi, "")
    .replace(/<\/form>/gi, "");
  out = sanitizeSnippet(out, sourceOrigin);
  const root = parseHtml(out);
  walk(
    root,
    (el) => {
      if (el.tag === "#root") return;
      // data-aos / data-reveal attributes mark JS scroll-reveal:
      // the animation can never run in a static clone, so the
      // attribute goes and the skip is recorded (Binary Animation
      // Policy — the element must render in its final state).
      const revealAttrs = el.attrs.filter(([k]) =>
        /^data-(aos|reveal|animate)/.test(k),
      );
      if (revealAttrs.length > 0) {
        animations.push({
          sectionId,
          name: revealAttrs.map(([k]) => k).join(","),
          trigger: "scroll-reveal",
          action: "neutralized",
        });
        el.attrs = el.attrs.filter(([k]) => !/^data-(aos|reveal|animate)/.test(k));
      }
      const cls = attrOf(el, "class");
      if (cls && REVEAL_CLASS_RE.test(` ${cls} `)) {
        animations.push({
          sectionId,
          name: `class:${cls.split(/\s+/).filter((c) => REVEAL_CLASS_RE.test(` ${c} `)).join(",")}`,
          trigger: "scroll-reveal",
          action: "neutralized",
        });
        setAttr(
          el,
          "class",
          cls
            .split(/\s+/)
            .filter((c) => c && !REVEAL_CLASS_RE.test(` ${c} `))
            .join(" "),
        );
      }
      // Inline initial-hidden traps: style="opacity: 0" etc. set by
      // a reveal library's inline bootstrap.
      const style = attrOf(el, "style");
      if (style && /opacity\s*:\s*0(\.0+)?\s*(;|$)/i.test(style)) {
        animations.push({
          sectionId,
          name: "inline opacity:0",
          trigger: "css-initial-hidden",
          action: "neutralized",
        });
        setAttr(
          el,
          "style",
          style
            .replace(/opacity\s*:\s*0(\.0+)?\s*;?/gi, "")
            .replace(/visibility\s*:\s*hidden\s*;?/gi, "")
            .trim(),
        );
      }
    },
    root,
  );
  return { html: serializeHtml(root), animations };
}

// ---------------------------------------------------------------------
// CSS distillation: keep only the rules that target nodes inside
// the section, scope every selector under #csp-sec-<id>, namespace
// @keyframes, and neutralize initial-hidden reveal traps in the
// kept declarations (Binary Animation Policy, rulebook §3).
// ---------------------------------------------------------------------

interface CssRule {
  prelude: string;
  body: string;
}

/** Split a stylesheet into top-level rules (brace-matched). */
export function splitCssRules(css: string): CssRule[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: CssRule[] = [];
  let i = 0;
  while (i < clean.length) {
    const open = clean.indexOf("{", i);
    if (open < 0) break;
    const prelude = clean.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < clean.length && depth > 0) {
      if (clean[j] === "{") depth++;
      else if (clean[j] === "}") depth--;
      j++;
    }
    if (depth !== 0) break;
    rules.push({ prelude, body: clean.slice(open + 1, j - 1) });
    i = j;
  }
  return rules;
}

export interface SectionVocabulary {
  tags: Set<string>;
  classes: Set<string>;
  ids: Set<string>;
}

export function sectionVocabulary(root: El): SectionVocabulary {
  const vocab: SectionVocabulary = {
    tags: new Set(),
    classes: new Set(),
    ids: new Set(),
  };
  walk(
    root,
    (el) => {
      if (el.tag === "#root") return;
      vocab.tags.add(el.tag);
      for (const c of attrOf(el, "class").split(/\s+/)) {
        if (c) vocab.classes.add(c);
      }
      const id = attrOf(el, "id");
      if (id) vocab.ids.add(id);
    },
    root,
  );
  return vocab;
}

const GLOBAL_ONLY_RE =
  /^(html|body|:root|\*|head|::selection|::before|::after)\b/;

/** Does any compound of this selector reference the section's own
 *  vocabulary (a class/id/tag the section actually contains)? */
function selectorTouchesSection(
  selector: string,
  vocab: SectionVocabulary,
): boolean {
  if (GLOBAL_ONLY_RE.test(selector.trim())) return false;
  for (const m of selector.matchAll(/\.([\w-]+)/g)) {
    if (vocab.classes.has(m[1]!)) return true;
  }
  for (const m of selector.matchAll(/#([\w-]+)/g)) {
    if (vocab.ids.has(m[1]!)) return true;
  }
  for (const m of selector.matchAll(/(?:^|[\s>+~])([a-zA-Z][\w-]*)/g)) {
    if (vocab.tags.has(m[1]!.toLowerCase())) return true;
  }
  return false;
}

const REVEALISH_RE = /reveal|aos|wow|fade|slide-?(in|up)|appear|inview/i;

function neutralizeDeclarations(
  body: string,
  selectorForRecord: string,
  sectionId: string,
  animations: AnimationRecord[],
): string {
  let out = body;
  const hiddenOpacity = /opacity\s*:\s*0(\.0+)?\s*(;|$)/i;
  if (hiddenOpacity.test(out)) {
    animations.push({
      sectionId,
      name: `opacity:0 on ${selectorForRecord.slice(0, 60)}`,
      trigger: REVEALISH_RE.test(selectorForRecord)
        ? "scroll-reveal"
        : "css-initial-hidden",
      action: "neutralized",
    });
    out = out.replace(/opacity\s*:\s*0(\.0+)?\s*;?/gi, "");
  }
  if (/visibility\s*:\s*hidden/i.test(out)) {
    animations.push({
      sectionId,
      name: `visibility:hidden on ${selectorForRecord.slice(0, 60)}`,
      trigger: REVEALISH_RE.test(selectorForRecord)
        ? "scroll-reveal"
        : "css-initial-hidden",
      action: "neutralized",
    });
    out = out.replace(/visibility\s*:\s*hidden\s*;?/gi, "");
  }
  const offCanvas =
    /transform\s*:\s*translate[XY]?\(\s*-?\d{3,}(\.\d+)?(px|%)\s*\)/i;
  if (offCanvas.test(out)) {
    animations.push({
      sectionId,
      name: `off-canvas transform on ${selectorForRecord.slice(0, 60)}`,
      trigger: "scroll-reveal",
      action: "neutralized",
    });
    out = out.replace(
      /transform\s*:\s*translate[XY]?\([^)]*\)\s*;?/gi,
      "",
    );
  }
  return out.trim();
}

export interface DistilledCss {
  css: string;
  animations: AnimationRecord[];
  /** Hex colors by frequency in the KEPT css (for the color
   *  setting's measured default). */
  colorCounts: [string, number][];
}

export function distillSectionCss(
  cssTexts: string[],
  root: El,
  sectionId: string,
): DistilledCss {
  const vocab = sectionVocabulary(root);
  const scope = `#csp-sec-${sectionId}`;
  const animations: AnimationRecord[] = [];
  const keyframeNames = new Map<string, string>();
  const kept: string[] = [];

  const processRules = (rules: CssRule[]): string[] => {
    const out: string[] = [];
    for (const rule of rules) {
      const prelude = rule.prelude.trim();
      if (!prelude) continue;
      if (/^@keyframes\b/i.test(prelude)) {
        const name = prelude.replace(/^@keyframes\s+/i, "").trim();
        const renamed = `${name}__${sectionId.replace(/[^a-z0-9]/gi, "")}`;
        keyframeNames.set(name, renamed);
        out.push(`@keyframes ${renamed} {${rule.body}}`);
        animations.push({
          sectionId,
          name,
          trigger: "css",
          action: "kept",
        });
        continue;
      }
      if (/^@(media|supports)\b/i.test(prelude)) {
        const inner = processRules(splitCssRules(rule.body));
        if (inner.length > 0) out.push(`${prelude} { ${inner.join(" ")} }`);
        continue;
      }
      if (prelude.startsWith("@")) continue; // @font-face/@import/@charset: theme-owned
      const selectors = prelude
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const surviving = selectors.filter((s) =>
        selectorTouchesSection(s, vocab),
      );
      if (surviving.length === 0) continue;
      let body = neutralizeDeclarations(
        rule.body,
        surviving[0]!,
        sectionId,
        animations,
      );
      if (!body) continue;
      const scoped = surviving.map((s) => `${scope} ${s}`).join(", ");
      out.push(`${scoped} { ${body} }`);
    }
    return out;
  };

  for (const css of cssTexts) {
    kept.push(...processRules(splitCssRules(css)));
  }
  let css = kept.join("\n");
  // Rewrite animation references to the namespaced keyframes.
  for (const [orig, renamed] of keyframeNames) {
    css = css.replace(
      new RegExp(`(animation(?:-name)?\\s*:[^;}]*?)\\b${orig}\\b`, "g"),
      `$1${renamed}`,
    );
  }
  const colorCounts = new Map<string, number>();
  for (const m of css.matchAll(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g)) {
    const hex = m[0].toLowerCase();
    colorCounts.set(hex, (colorCounts.get(hex) ?? 0) + 1);
  }
  return {
    css,
    animations,
    colorCounts: [...colorCounts.entries()].sort((a, b) => b[1] - a[1]),
  };
}

// ---------------------------------------------------------------------
// Parameterization: editable leaves → settings. Headings and text
// blocks → text/richtext; images → image_picker; links → url; the
// dominant measured color → one color setting. Repeating uniform
// sibling groups (≥3) become a block group whose item leaves are
// parameterized per item. Section settings hard-capped at 25
// (Shopify limit) — overflow leaves stay literal, in priority
// order: headings, images, color, text, urls.
// ---------------------------------------------------------------------

function slugId(prefix: string, n: number): string {
  return `${prefix}_${n}`;
}

function parameterizeTree(
  root: El,
  makeSetting: (
    type: PreservedSetting["type"],
    label: string,
    value: string,
    placeholder: (id: string) => string,
  ) => string | null,
  placeholder: (id: string) => string = SETTING_PLACEHOLDER,
): void {
  walk(
    root,
    (el) => {
      if (el.tag === "#root") return;
      if (/^h[1-6]$/.test(el.tag)) {
        const text = textOf(el).trim();
        if (text.length >= 2 && el.children.every((c) => typeof c === "string")) {
          const ph = makeSetting("text", `Heading (${el.tag})`, text, placeholder);
          if (ph) el.children = [ph];
        }
        return;
      }
      if (el.tag === "img") {
        const src = attrOf(el, "src") || attrOf(el, "data-src");
        if (src) {
          const ph = makeSetting("image_picker", "Image", src, placeholder);
          if (ph) setAttr(el, "src", ph);
        }
        const srcset = attrOf(el, "srcset") || attrOf(el, "data-srcset");
        if (srcset) setAttr(el, "srcset", srcset); // mirror pass localizes; not a setting
        return;
      }
      if (el.tag === "source") {
        return; // picture/source rides the mirror pass via srcset
      }
      if (el.tag === "video") {
        const poster = attrOf(el, "poster");
        if (poster) {
          const ph = makeSetting("image_picker", "Video poster", poster, placeholder);
          if (ph) setAttr(el, "poster", ph);
        }
        const src = attrOf(el, "src");
        if (src) {
          const ph = makeSetting("url", "Video URL", src, placeholder);
          if (ph) setAttr(el, "src", ph);
        }
        return;
      }
      if (el.tag === "a") {
        const href = attrOf(el, "href");
        if (href && href !== "#") {
          const ph = makeSetting("url", "Link", href, placeholder);
          if (ph) setAttr(el, "href", ph);
        }
        return;
      }
      if (
        ["p", "li", "blockquote", "span", "div", "td"].includes(el.tag) &&
        el.children.length > 0 &&
        el.children.every((c) => typeof c === "string")
      ) {
        const text = textOf(el).trim();
        if (text.length >= 12) {
          const ph = makeSetting(
            text.length > 140 ? "richtext" : "text",
            "Text",
            text,
            placeholder,
          );
          if (ph) el.children = [ph];
        }
      }
    },
    root,
  );
}

/** Find a repeating uniform sibling group (≥3 siblings sharing
 *  tag + first class token) — the block-group candidate. */
function findBlockGroup(
  root: El,
): { parent: El; items: El[]; signature: string } | null {
  let best: { parent: El; items: El[]; signature: string } | null = null;
  walk(
    root,
    (el) => {
      const groups = new Map<string, El[]>();
      for (const c of el.children) {
        if (typeof c === "string") continue;
        const sig = `${c.tag}.${(attrOf(c, "class").split(/\s+/)[0] ?? "")}`;
        const arr = groups.get(sig) ?? [];
        arr.push(c);
        groups.set(sig, arr);
      }
      for (const [sig, items] of groups) {
        if (items.length >= 3 && (!best || items.length > best.items.length)) {
          best = { parent: el, items, signature: sig };
        }
      }
    },
    root,
  );
  return best;
}

export function buildPreservedSection(args: {
  sectionId: string;
  rawHtml: string;
  sourceOrigin: string;
  cssTexts: string[];
}): PreservedSectionData {
  const { sectionId } = args;
  const sanitized = sanitizeForPreservation(
    args.rawHtml,
    args.sourceOrigin,
    sectionId,
  );
  const root = parseHtml(sanitized.html);
  const distilled = distillSectionCss(args.cssTexts, root, sectionId);
  const animations: AnimationRecord[] = [
    ...sanitized.animations,
    ...distilled.animations,
  ];

  const settings: PreservedSetting[] = [];
  const counters: Record<string, number> = {};
  const makeSetting = (
    type: PreservedSetting["type"],
    label: string,
    value: string,
    placeholder: (id: string) => string,
  ): string | null => {
    if (settings.length >= MAX_SECTION_SETTINGS) return null;
    counters[type] = (counters[type] ?? 0) + 1;
    const prefix =
      type === "image_picker"
        ? "image"
        : type === "url"
          ? "link"
          : type === "color"
            ? "color"
            : "text";
    const id = slugId(prefix, settings.length + 1);
    settings.push({ id, type, label, value });
    return placeholder(id);
  };

  // Block group first (its leaves leave the section-level pool).
  const blocks: PreservedBlockGroup[] = [];
  const group = findBlockGroup(root);
  if (group && settings.length <= MAX_SECTION_SETTINGS - 4) {
    const itemSettings: PreservedBlockGroup["settings"] = [];
    const items: { values: Record<string, string> }[] = [];
    const templateRoot = parseHtml(serializeHtml(group.items[0]!));
    const templateEl = templateRoot.children.find(
      (c) => typeof c !== "string",
    ) as El | undefined;
    if (templateEl) {
      // Parameterize the template with block placeholders.
      const blockCounters = { n: 0 };
      const makeBlockSetting = (
        type: PreservedSetting["type"],
        label: string,
        _value: string,
        placeholder: (id: string) => string,
      ): string | null => {
        if (itemSettings.length >= 12) return null;
        blockCounters.n += 1;
        const id = `item_${blockCounters.n}`;
        itemSettings.push({ id, type, label });
        return placeholder(id);
      };
      parameterizeTree(templateEl, makeBlockSetting, BLOCK_PLACEHOLDER);
      // Read each real item's values by parameterizing clones with
      // a capturing maker (values recorded, placeholders discarded).
      for (const item of group.items) {
        const clone = parseHtml(serializeHtml(item)).children.find(
          (c) => typeof c !== "string",
        ) as El | undefined;
        if (!clone) continue;
        const values: Record<string, string> = {};
        let n = 0;
        const capture = (
          _type: PreservedSetting["type"],
          _label: string,
          value: string,
        ): string | null => {
          n += 1;
          values[`item_${n}`] = value;
          return value;
        };
        parameterizeTree(clone, capture as never);
        items.push({ values });
      }
      if (itemSettings.length > 0 && items.length >= 3) {
        blocks.push({
          id: `items`,
          label: `Items (${group.signature})`,
          settings: itemSettings,
          itemHtml: serializeHtml(templateEl),
          items,
        });
        // Remove the original items; the renderer re-expands them
        // from the block group at the marker position.
        const marker: El = {
          tag: "div",
          attrs: [["data-csp-blocks", "items"]],
          children: [],
        };
        const idx = group.parent.children.indexOf(group.items[0]!);
        group.parent.children = group.parent.children.filter(
          (c) => typeof c === "string" || !group.items.includes(c as El),
        );
        group.parent.children.splice(Math.max(0, idx), 0, marker);
      }
    }
  }

  parameterizeTree(root, makeSetting);

  // Dominant color → one color setting; its occurrences in the
  // distilled CSS become the placeholder so the exported <style>
  // and the standalone both resolve through the setting.
  let css = distilled.css;
  const dominant = distilled.colorCounts.find(
    ([hex, count]) =>
      count >= 2 && hex !== "#ffffff" && hex !== "#000000" && hex !== "#fff",
  );
  if (dominant && settings.length < MAX_SECTION_SETTINGS) {
    const id = slugId("color", settings.length + 1);
    settings.push({
      id,
      type: "color",
      label: "Dominant color",
      value: dominant[0],
    });
    css = css.split(dominant[0]).join(SETTING_PLACEHOLDER(id));
  }

  return {
    html: serializeHtml(root),
    css,
    settings,
    blocks,
    animations,
  };
}
