// Built-in icon library. The primary set is Google Material Symbols
// (rounded, weight 400 — icons-material.ts, Apache-2.0), the same
// library GetBlocky's picker uses: every glyph is embedded as inline
// SVG path data, so the editor canvas, the previews and every export
// (Shopify template JSON/Liquid, offline HTML) render fully offline
// with no icon font and no network request. Slots store the official
// Material name (local_shipping, verified, sentiment_very_satisfied…).
//
// Backward compatibility: clones saved before this library stored
// ids from the older hand-drawn + Lucide set. Those ids resolve
// through LEGACY_TO_MATERIAL to their Material Symbols equivalent
// (truck → local_shipping, heart → favorite, …); any legacy id with
// no Material equivalent keeps rendering its original glyph from the
// legacy layer below, so no saved page loses an icon.

import { LUCIDE_ICONS } from "./icons-lucide";
import { MATERIAL_ICON_DATA } from "./icons-material";

export interface IconDef {
  id: string;
  name: string;
  body: string;
  aliases?: string[];
  // Material Symbols glyph: a filled path on the 960 grid
  // (viewBox "0 -960 960 960"), rendered solid in currentColor —
  // the stroke/line treatment of the legacy layer does not apply.
  material?: boolean;
}

const HAND_DRAWN: IconDef[] = [
  { id: "truck", name: "Truck", body: `<path d="M2.5 5.5h11v10h-11z"/><path d="M13.5 9h3.8l3.2 3.4v3.1h-7z"/><circle cx="6.8" cy="17.6" r="1.9"/><circle cx="16.9" cy="17.6" r="1.9"/><path d="M2.5 17.6h2.4M8.7 17.6h6.3M18.8 17.6h2.7"/>` },
  { id: "shield", name: "Shield", body: `<path d="M12 3l7 2.4v5.4c0 4.6-2.9 7.9-7 9.7-4.1-1.8-7-5.1-7-9.7V5.4z"/><path d="M8.8 11.6l2.3 2.3 4.2-4.4"/>` },
  { id: "headset", name: "Headset", body: `<path d="M4.5 14.5v-2.3a7.5 7.5 0 0115 0v2.3"/><path d="M3.8 13.8h3v5h-3zM17.2 13.8h3v5h-3z"/><path d="M20.2 18.8a4.2 4.2 0 01-4.2 3.4h-2.6"/><circle cx="12.9" cy="22.1" r="1"/>` },
  { id: "smile", name: "Smile", body: `<circle cx="12" cy="12" r="8.6"/><circle cx="9" cy="10" r="1.05"/><circle cx="15" cy="10" r="1.05"/><path d="M8.2 13.8a4.6 4.6 0 007.6 0"/>` },
  { id: "star", name: "Star", body: `<path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6L12 17l-5.4 2.8 1.1-6L3.2 9.6l6.1-.8z"/>` },
  { id: "starburst", name: "Starburst", body: `<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/>` },
  { id: "sparkle", name: "Sparkle", body: `<path d="M12 3c.7 4.8 2.2 6.8 7 8-4.8 1.2-6.3 3.2-7 8-.7-4.8-2.2-6.8-7-8 4.8-1.2 6.3-3.2 7-8z"/>` },
  { id: "bolt", name: "Lightning Bolt", body: `<path d="M13 2.8L4.8 13.4h5L9.6 21.2l8.4-10.8h-5.2z"/>` },
  { id: "scissors", name: "Scissors", body: `<circle cx="6" cy="7" r="2.4"/><circle cx="6" cy="17" r="2.4"/><path d="M8 8.8L20 17M8 15.2L20 7"/>` },
  { id: "droplet", name: "Droplet", body: `<path d="M12 3.2c2.8 3.9 6 7.3 6 10.6a6 6 0 11-12 0c0-3.3 3.2-6.7 6-10.6z"/>` },
  { id: "ruler", name: "Ruler", body: `<path d="M3 9h18v6H3z"/><path d="M7 9v3M11 9v3M15 9v3M19 9v3"/>` },
  { id: "shoe", name: "Shoe", body: `<path d="M3 15.6c3.2-.2 5.3-1.5 7-3.6l2.2-2.9 2 2.2c1.1 1.2 2.6 2 4.3 2.4 1.2.3 2.2.8 2.5 1.6v1.3H3z"/><path d="M3 18.8h18"/>` },
  { id: "tools", name: "Tools", body: `<path d="M15.5 3.5a4.3 4.3 0 00-4.2 5.6L4 16.4a2.12 2.12 0 103 3l7.3-7.3a4.3 4.3 0 005.5-4.3l-2.8 2.8-2.4-.6-.6-2.4z"/>` },
  { id: "tag", name: "Price Tag", body: `<path d="M3.5 3.5h7.6l9.4 9.4a2 2 0 010 2.9l-4.7 4.7a2 2 0 01-2.9 0L3.5 11.1z"/><circle cx="8" cy="8" r="1.6"/>` },
  { id: "box", name: "Box", body: `<path d="M12 3l8.5 4.5v9L12 21l-8.5-4.5v-9z"/><path d="M3.8 7.7L12 12l8.2-4.3M12 12v8.7"/>` },
  { id: "dollar", name: "Dollar", body: `<circle cx="12" cy="12" r="8.6"/><path d="M15.2 8.4c-.6-.9-1.8-1.5-3.2-1.5-1.8 0-3.1 1-3.1 2.3 0 1.5 1.3 2 3.1 2.4 1.8.4 3.1 1 3.1 2.5 0 1.3-1.3 2.3-3.1 2.3-1.4 0-2.6-.6-3.2-1.5M12 5v14"/>` },
  { id: "heart", name: "Heart", body: `<path d="M12 20.3S4 14.9 4 9.9C4 7.2 6 5.2 8.4 5.2c1.5 0 2.9.8 3.6 2 .7-1.2 2.1-2 3.6-2C18 5.2 20 7.2 20 9.9c0 5-8 10.4-8 10.4z"/>` },
  { id: "cloud", name: "Cloud", body: `<path d="M6.8 18.2a4.1 4.1 0 01-.5-8.15A6.1 6.1 0 0118 10.9a3.7 3.7 0 01-.6 7.3z"/>` },
  { id: "footprint", name: "Footprint", body: `<path d="M13.2 9.2c2.4.3 3.8 2.3 3.8 4.7 0 2-.8 3.1-1.6 4.5-.7 1.2-1.2 2.4-2.8 2.4-1.8 0-2.3-1.4-2.2-2.8.1-1.8.5-2.8.5-4.7 0-2.5.5-4.4 2.3-4.1z"/><circle cx="9.2" cy="6" r="1"/><circle cx="11.9" cy="4.7" r="1.1"/><circle cx="14.7" cy="4.9" r="1"/><circle cx="17" cy="6.2" r=".9"/>` },
  { id: "clock", name: "Clock", body: `<circle cx="12" cy="12" r="8.6"/><path d="M12 7v5.2l3.4 2"/>` },
  { id: "gift", name: "Gift", body: `<path d="M3.5 8h17v4h-17z"/><path d="M5 12h14v8.5H5z"/><path d="M12 8v12.5"/><path d="M12 8c-4.5 0-5.5-1.3-5.5-2.7C6.5 3.7 8 3 9.2 3.4 11 4 12 8 12 8zm0 0c4.5 0 5.5-1.3 5.5-2.7 0-1.6-1.5-2.3-2.7-1.9C13 4 12 8 12 8z"/>` },
  { id: "refresh", name: "Returns", body: `<path d="M19.5 12a7.5 7.5 0 11-2.2-5.3"/><path d="M19.8 3.8v4h-4"/>` },
  { id: "medal", name: "Medal", body: `<circle cx="12" cy="14.5" r="5.5"/><path d="M8.6 9.9L5.6 3.5h4L12 7.2l2.4-3.7h4l-3 6.4"/>` },
  { id: "leaf", name: "Leaf", body: `<path d="M5 19C5 10 11 4.5 20 4.5c0 9-5.5 15-14.5 15"/><path d="M5 19c2-5 5.5-8.5 10-10.5"/>` },
  { id: "eye", name: "Eye", body: `<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>` },
  { id: "person", name: "Person", body: `<circle cx="12" cy="8" r="3.6"/><path d="M5 20.5c.8-3.6 3.6-5.4 7-5.4s6.2 1.8 7 5.4"/>` },
  { id: "check", name: "Check", body: `<path d="M4.5 12.5l5 5L19.5 7"/>` },
];

// The legacy layer: hand-drawn glyphs first (they win an id over a
// Lucide entry of the same name), then every Lucide icon whose id is
// new. Kept as the fallback so ids with no Material equivalent still
// render, and as the alias source for the Material mapping below.
const legacyIcons: IconDef[] = [...HAND_DRAWN];
for (const lucide of LUCIDE_ICONS) {
  const existing = legacyIcons.find((i) => i.id === lucide.id);
  if (!existing) {
    legacyIcons.push(lucide);
  } else if (lucide.aliases?.length) {
    existing.aliases = [...(existing.aliases ?? []), ...lucide.aliases];
  }
}
const LEGACY_BY_ID = new Map(legacyIcons.map((i) => [i.id, i]));

// ---------------------------------------------------------------------
// Material Symbols set, parsed from the embedded path data.
// ---------------------------------------------------------------------

function materialTitle(id: string): string {
  return id
    .split("_")
    .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");
}

const MATERIAL_BY_ID = new Map<string, IconDef>();
for (const line of MATERIAL_ICON_DATA.split("\n")) {
  const tab = line.indexOf("\t");
  if (tab < 1) continue;
  const id = line.slice(0, tab);
  const d = line.slice(tab + 1);
  MATERIAL_BY_ID.set(id, {
    id,
    name: materialTitle(id),
    body: `<path d="${d}"/>`,
    material: true,
  });
}

// Legacy id → Material Symbols equivalent. Hand-picked for the
// hand-drawn set and for Lucide names whose Material counterpart is
// not derivable; the rest is derived at load: a Lucide entry maps to
// the Material icon named by its snake_case id or by one of its
// existing Material aliases (local_shipping, verified, …).
const LEGACY_TO_MATERIAL: Record<string, string> = {
  truck: "local_shipping",
  headset: "headset_mic",
  smile: "sentiment_satisfied",
  starburst: "emergency",
  sparkle: "flare",
  scissors: "content_cut",
  droplet: "water_drop",
  ruler: "straighten",
  shoe: "steps",
  tools: "build",
  tag: "sell",
  box: "inventory_2",
  dollar: "attach_money",
  heart: "favorite",
  clock: "schedule",
  gift: "redeem",
  refresh: "autorenew",
  medal: "workspace_premium",
  leaf: "eco",
  eye: "visibility",
};
for (const legacy of legacyIcons) {
  if (LEGACY_TO_MATERIAL[legacy.id]) continue;
  const candidates = [
    legacy.id.replace(/-/g, "_"),
    ...(legacy.aliases ?? []),
  ];
  for (const c of candidates) {
    if (MATERIAL_BY_ID.has(c)) {
      LEGACY_TO_MATERIAL[legacy.id] = c;
      break;
    }
  }
}

// Vietnamese search aliases for the icons a product page reaches for
// most, keyed by Material name — "giao hàng", "bảo hành", "đổi trả"
// find the same glyphs as their official codes.
const VI_ALIASES: Record<string, string[]> = {
  local_shipping: ["giao hàng", "vận chuyển", "ship", "xe tải"],
  verified: ["xác thực", "chính hãng", "đã xác minh"],
  verified_user: ["bảo hành", "bảo vệ"],
  shield: ["khiên", "bảo vệ", "an toàn"],
  support_agent: ["hỗ trợ", "tư vấn", "chăm sóc khách hàng"],
  headset_mic: ["tai nghe", "hỗ trợ"],
  sentiment_satisfied: ["hài lòng", "mặt cười"],
  sentiment_very_satisfied: ["rất hài lòng", "mặt cười"],
  favorite: ["yêu thích", "trái tim", "tim"],
  star: ["ngôi sao", "đánh giá", "sao"],
  sell: ["thẻ giá", "giảm giá", "khuyến mãi"],
  attach_money: ["tiền", "giá", "đô la"],
  payments: ["thanh toán", "tiền"],
  credit_card: ["thẻ tín dụng", "thanh toán"],
  autorenew: ["đổi trả", "hoàn tiền", "trả hàng"],
  currency_exchange: ["hoàn tiền", "đổi tiền"],
  straighten: ["thước", "kích thước", "kích cỡ", "size"],
  footprint: ["dấu chân", "bàn chân"],
  steps: ["bước chân", "giày"],
  water_drop: ["giọt nước", "chống nước", "nước"],
  schedule: ["đồng hồ", "thời gian"],
  redeem: ["quà tặng", "tặng quà"],
  eco: ["lá cây", "thiên nhiên", "lá"],
  cloud: ["mây", "thoáng khí", "mềm"],
  bolt: ["sét", "năng lượng", "nhanh"],
  lock: ["khóa", "bảo mật"],
  shopping_cart: ["giỏ hàng", "mua hàng"],
  check: ["dấu tích", "đúng", "hoàn thành"],
  percent: ["phần trăm", "giảm giá"],
  savings: ["tiết kiệm", "heo đất"],
  spa: ["thư giãn", "spa"],
  healing: ["chữa lành", "giảm đau"],
  health_and_safety: ["sức khỏe", "an toàn"],
  flare: ["lấp lánh", "nổi bật"],
  build: ["công cụ", "cờ lê", "độ bền"],
};

// Search aliases on the Material defs: the Vietnamese terms above,
// plus the legacy names that now point at each glyph — so "truck",
// "Truck" and "local_shipping" all find the same icon.
for (const [matId, words] of Object.entries(VI_ALIASES)) {
  const def = MATERIAL_BY_ID.get(matId);
  if (def) def.aliases = [...(def.aliases ?? []), ...words];
}
for (const legacy of legacyIcons) {
  const target = LEGACY_TO_MATERIAL[legacy.id];
  if (!target) continue;
  const def = MATERIAL_BY_ID.get(target);
  if (!def) continue;
  const extra = [legacy.id, legacy.name, ...(legacy.aliases ?? [])].filter(
    (a) => a !== target,
  );
  def.aliases = [...new Set([...(def.aliases ?? []), ...extra])];
}

// The pickable library: the full Material Symbols set, then any
// legacy glyph that has no Material equivalent (kept pickable so
// nothing a user already uses can disappear).
const unmappedLegacy = legacyIcons.filter((i) => !LEGACY_TO_MATERIAL[i.id]);
export const ICONS: IconDef[] = [
  ...MATERIAL_BY_ID.values(),
  ...unmappedLegacy,
];
export const ICON_TOTAL = ICONS.length;

// Picker search: matches the id, the display name, and aliases, with
// underscores / hyphens / spaces treated as the same separator (so
// "local_shipping", "local shipping" and "local-shipping" all find
// the truck). Haystacks are precomputed once — the set holds
// thousands of glyphs and the picker filters on every keystroke.
function normIconQuery(s: string): string {
  return s.toLowerCase().replace(/[_-]+/g, " ").trim();
}

const HAYSTACKS = new Map<IconDef, string>(
  ICONS.map((i) => [
    i,
    normIconQuery([i.id, i.name, ...(i.aliases ?? [])].join(" ")),
  ]),
);

export function searchIcons(query: string): IconDef[] {
  const q = normIconQuery(query);
  if (!q) return ICONS;
  return ICONS.filter((i) => (HAYSTACKS.get(i) ?? "").includes(q));
}

// Resolve any stored icon id to its glyph: a Material name resolves
// directly, a legacy id resolves to its Material equivalent, and a
// legacy id with no equivalent resolves to its original glyph.
export function iconDef(id: string): IconDef | undefined {
  if (!id) return undefined;
  const mat = MATERIAL_BY_ID.get(id);
  if (mat) return mat;
  const target = LEGACY_TO_MATERIAL[id];
  if (target) return MATERIAL_BY_ID.get(target);
  return LEGACY_BY_ID.get(id);
}

// Exact-code lookup for the picker's "Material icon name" field:
// typing a known code (official Material name, or a legacy id)
// selects that icon. Spaces and hyphens count as underscores.
export function iconByCode(code: string): IconDef | undefined {
  const key = code.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!key) return undefined;
  return iconDef(key) ?? LEGACY_BY_ID.get(key.replace(/_/g, "-"));
}

export function iconName(id: string): string {
  return iconDef(id)?.name ?? id;
}

// The fields every icon slot carries: a library glyph id, an optional
// "image icon" (an image used instead of the glyph, Shopify-style), and
// the display width in px (Shopify's Icon block defaults to 32).
export interface IconSlot {
  icon: string;
  iconImage: string;
  iconWidth: number;
}

export const DEFAULT_ICON_WIDTH = 32;

export function clampIconWidth(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_ICON_WIDTH;
  return Math.min(96, Math.max(12, Math.round(n)));
}

// Full inline SVG markup for one glyph at a treatment. Material
// glyphs always render solid in currentColor on their 960 grid (the
// way the Material Symbols font renders them); legacy glyphs keep
// the filled / line treatments. `filled` renders the glyph solid in
// `color`; otherwise it renders as a line icon.
export function iconSvgString(
  id: string,
  opts: { width: number; color: string; filled: boolean },
): string {
  const def = iconDef(id);
  if (!def) return "";
  const w = clampIconWidth(opts.width);
  if (def.material) {
    return `<svg data-icon="${def.id}" width="${w}" height="${w}" viewBox="0 -960 960 960" fill="currentColor" style="color:${opts.color};display:inline-block;vertical-align:middle;flex:none" aria-hidden="true">${def.body}</svg>`;
  }
  const fill = opts.filled ? "currentColor" : "none";
  const sw = opts.filled ? 1.2 : 1.7;
  return `<svg data-icon="${def.id}" width="${w}" height="${w}" viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" style="color:${opts.color};display:inline-block;vertical-align:middle;flex:none" aria-hidden="true">${def.body}</svg>`;
}

/** Build 74 (WS1, ruling F6): clean vector bodies for the
 *  unicode glyphs sources print as bullet/icon characters.
 *  fill=true renders solid (star/heart/dot); otherwise a
 *  stroked line vector (check/close/arrow). */
const GLYPH_VECTORS: Record<string, { body: string; fill: boolean }> = {
  // Build 74 (WS1) scope, narrowed at EXIT adjudication:
  // ONLY the check/cross icon family vectorises — those are
  // the glyphs the ruling banned as raw text (a text ✓ in
  // an icon slot reads as a font accident, not artwork).
  // Every other glyph (arrows, stars, hearts, bullets) is
  // CONTENT: the D1 lock preserves it as the glyph itself,
  // never substituted (tests/extraction-fidelity D1).
  "✓": { body: `<path d="M4.5 12.5l5 5L19.5 7"/>`, fill: false },
  "✔": { body: `<path d="M4.5 12.5l5 5L19.5 7"/>`, fill: false },
  "✕": { body: `<path d="M6 6l12 12M18 6L6 18"/>`, fill: false },
  "✗": { body: `<path d="M6 6l12 12M18 6L6 18"/>`, fill: false },
  "✖": { body: `<path d="M6 6l12 12M18 6L6 18"/>`, fill: false },
};

// The markup for a whole icon slot: the image icon wins when set,
// otherwise the chosen glyph (or the module's fallback glyph when the
// slot is unset). Used verbatim by the exporters so the Shopify page
// shows exactly the icons the app preview shows.
export function slotIconHtml(
  slot: IconSlot,
  opts: { color: string; filled: boolean; fallback: string },
): string {
  const w = clampIconWidth(slot.iconWidth);
  const img = slot.iconImage.trim();
  if (img) {
    return `<img data-icon-image src="${img.replace(/"/g, "&quot;")}" alt="" width="${w}" height="${w}" style="width:${w}px;height:${w}px;object-fit:contain;display:inline-block;vertical-align:middle;flex:none">`;
  }
  // A preserved source glyph ("glyph:<char>" — set by extraction
  // when the source's bullet glyph has no icon mapping).
  // Build 74 (WS1, ruling F6): the common glyphs render as
  // clean inline SVG VECTORS in the captured colour — a raw
  // text "✓" fallback is banned (it reads as a font glyph,
  // not the source's artwork, and renders inconsistently).
  // Only a glyph with no vector mapping keeps the character.
  if (slot.icon.startsWith("glyph:")) {
    const ch = slot.icon.slice("glyph:".length);
    const vec = GLYPH_VECTORS[ch];
    if (vec) {
      return `<svg data-icon-glyph-svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="${vec.fill ? "currentColor" : "none"}" stroke="currentColor" stroke-width="${vec.fill ? 0 : 2.2}" stroke-linecap="round" stroke-linejoin="round" style="color:${opts.color};display:inline-block;vertical-align:middle;flex:none" aria-hidden="true">${vec.body}</svg>`;
    }
    const safe = ch.replace(/</g, "&lt;");
    return `<span data-icon-glyph style="font-size:${w}px;line-height:1;color:${opts.color};display:inline-block;vertical-align:middle;flex:none" aria-hidden="true">${safe}</span>`;
  }
  const id = iconDef(slot.icon) ? slot.icon : opts.fallback;
  return iconSvgString(id, { width: w, color: opts.color, filled: opts.filled });
}

// Deterministic keyword → icon defaults, applied when a page is
// analyzed (and for the built-in sample): the same text always yields
// the same icon, on every run. First matching rule wins. Ids are
// official Material Symbols names.
const ICON_KEYWORDS: [RegExp, string][] = [
  [/wash|clean|rinse|soap|giặt|rửa/i, "soap"],
  [/posture|spine|align|tư thế/i, "star"],
  [/performance|boost|spring|energy|perform/i, "bolt"],
  [/massage|acupressure|circulation/i, "footprint"],
  [/ship|deliver|track|giao hàng|vận chuyển/i, "local_shipping"],
  [/return|refund|money-back|money back|hoàn tiền|trả hàng/i, "autorenew"],
  [/guarantee|warranty|bảo hành/i, "verified_user"],
  [/discount|sale|save|offer|deal|giảm giá|khuyến mãi/i, "sell"],
  [/price|cost|afford|giá/i, "attach_money"],
  [/durab|last|tough|sturdy|bền/i, "build"],
  [/size|fit|trim|adjust|kích cỡ/i, "straighten"],
  [/pain|relief|ache|hurt|condition|plantar|fascia|clinic|đau/i, "flare"],
  [/breath|ventilat|moisture|thoáng/i, "eco"],
  [/support|cushion|comfort|arch|hỗ trợ/i, "cloud"],
  [/gift|bonus|ebook|e-book|tặng/i, "redeem"],
  [/all day|hours|shift/i, "schedule"],
  [/heart|love|yêu/i, "favorite"],
];

export function defaultIconFor(text: string): string {
  const t = text.trim();
  if (!t) return "";
  for (const [re, id] of ICON_KEYWORDS) {
    if (re.test(t)) return id;
  }
  return "";
}
