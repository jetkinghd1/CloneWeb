// Shared price DISPLAY formatting (2026-11-28 supplement, item 5).
//
// The clone's price DATA is stored as plain major-unit strings
// ("526000", "29.00") — correct but unformatted. Rendering used to
// concatenate symbol + raw digits ("₫526000") while the source
// page displays its own format ("526.000₫": dot thousands, symbol
// suffixed, no decimals). The analyzer now extracts the source's
// format signature (extractPriceFormat, server) onto the draft and
// every renderer formats through here, so the clone shows prices
// the way the source shows them — per the SOURCE's format, never
// a hardcoded locale.
//
// No format extracted → the legacy convention (symbol prefix, raw
// value) so pages without format evidence render exactly as before.

export interface PriceFormat {
  /** Currency symbol as printed by the source ("₫", "$", "€"). */
  symbol: string;
  position: "prefix" | "suffix";
  /** Thousands separator char; "" = no grouping. */
  thousandsSep: string;
  decimalSep: string;
  decimals: number;
  /** A space sits between symbol and amount in the source. */
  symbolSpace: boolean;
}

export const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
  VND: "₫",
  AUD: "A$",
  CAD: "C$",
  JPY: "¥",
  KRW: "₩",
  INR: "₹",
  RUB: "₽",
};

export function currencySymbol(currency: string): string {
  return (
    CURRENCY_SYMBOLS[(currency || "USD").toUpperCase()] ??
    `${(currency || "USD").toUpperCase()} `
  );
}

/** Parse a stored price string ("526000", "29.00", "1,265.00")
 *  into a number of major units. Null when unparseable. */
export function parseStoredPrice(value: string): number | null {
  const cleaned = (value ?? "").replace(/[^0-9.,-]/g, "");
  if (!cleaned || cleaned === "-") return null;
  let numStr = cleaned;
  if (cleaned.includes(",") && cleaned.includes(".")) {
    numStr = cleaned.replace(/,/g, "");
  } else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    numStr = cleaned.replace(/,/g, "");
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    // Build 52 (A3): dot-grouped integers (VND-style
    // "984.400", "1.364.250") — the mirror of the comma rule
    // above. A dot followed by exactly 3 digits, repeated,
    // with no other decimal part, is a thousands separator,
    // not a decimal point: "29.00" (2-digit tail) and
    // "984.4" never match this shape and stay decimal.
    numStr = cleaned.replace(/\./g, "");
  } else if (cleaned.includes(",")) {
    numStr = cleaned.replace(",", ".");
  }
  const n = Number(numStr);
  return Number.isFinite(n) ? n : null;
}

/** Build 52 (A3 refinement): every plausible numeric reading
 *  of a price string. The single-group shapes are genuinely
 *  ambiguous — "984.400" is VND-grouped 984400 AND the plain
 *  decimal 984.4; "$26.990" is the decimal 26.99 with a
 *  trailing zero AND a grouped 26990. parseStoredPrice picks
 *  the grouped reading as primary (stored prices and VND
 *  surfaces need it); a COMPARISON against an expectation
 *  accepts any candidate, so neither locale false-fails
 *  (Build 51's "$26.990" case vs Build 52's "984.400₫" case). */
export function parsePriceCandidates(value: string): number[] {
  const primary = parseStoredPrice(value);
  if (primary === null) return [];
  const cleaned = (value ?? "").replace(/[^0-9.,-]/g, "");
  const out = [primary];
  if (/^-?\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    const plain = Number(cleaned);
    if (Number.isFinite(plain) && !out.includes(plain)) out.push(plain);
  } else if (/^-?\d{1,3}(,\d{3})+$/.test(cleaned)) {
    const dec = Number(cleaned.replace(",", "."));
    if (Number.isFinite(dec) && !out.includes(dec)) out.push(dec);
  }
  return out;
}

/** Build 65 (WS1/Q7): derive a PriceFormat from ONE
 *  rendered price string — the buy-box payable oracle.
 *  Separator rules mirror the server's renderer-side
 *  derivation: with both separators the last is decimal;
 *  a lone separator followed by exactly 3 digits is a
 *  thousands separator (0 decimals); followed by 1–2
 *  digits it is the decimal separator. */
export function priceFormatFromRenderedString(s: string): PriceFormat | null {
  const str = (s ?? "").trim();
  if (!str) return null;
  let symbol = "";
  const symbolChars = new Set(
    Object.values(CURRENCY_SYMBOLS).flatMap((s) => [...s]),
  );
  for (const ch of str) {
    if (symbolChars.has(ch)) {
      symbol = ch;
      break;
    }
  }
  if (!symbol) return null;
  const symAt = str.indexOf(symbol);
  const numPart = str.replace(symbol, "").trim();
  if (!/^\d/.test(numPart) && !/\d$/.test(numPart)) return null;
  const position: PriceFormat["position"] =
    symAt === 0 || str.search(/\d/) > symAt ? "prefix" : "suffix";
  const symbolSpace =
    position === "prefix"
      ? /^\S\s/.test(str.slice(symAt + 1)) || /\s/.test(str.charAt(symAt + 1))
      : /\s/.test(str.charAt(symAt - 1));
  const digits = numPart.replace(/[^\d.,]/g, "");
  const lastDot = digits.lastIndexOf(".");
  const lastComma = digits.lastIndexOf(",");
  let thousandsSep = "";
  let decimalSep = ".";
  let decimals = 0;
  if (lastDot >= 0 && lastComma >= 0) {
    if (lastComma > lastDot) {
      decimalSep = ",";
      thousandsSep = ".";
      decimals = digits.length - lastComma - 1;
    } else {
      decimalSep = ".";
      thousandsSep = ",";
      decimals = digits.length - lastDot - 1;
    }
  } else if (lastComma >= 0 || lastDot >= 0) {
    const at = Math.max(lastComma, lastDot);
    const sep = digits.charAt(at);
    const after = digits.length - at - 1;
    if (after === 3) {
      thousandsSep = sep;
      decimals = 0;
    } else if (after === 1 || after === 2) {
      decimalSep = sep;
      decimals = after;
    }
  }
  return {
    symbol,
    position,
    thousandsSep,
    decimalSep,
    decimals,
    symbolSpace: !!symbolSpace,
  };
}

/** Build 74 (WS4, ruling F7c): THE shared price-pair
 *  normaliser — every price path (bundle tiers, the draft's
 *  compare-at, preserved repeater items, cross-sell cards)
 *  resolves a (price, compareAt) pair through this one
 *  function. A compare-at that is not strictly greater than
 *  the price is not a discount: it normalises to null and
 *  must never render (the CloudSole FBW $62.00 = $62.00
 *  case). Cents are the comparison unit so string-different
 *  equals ("62" vs "62.00", "34,90" vs "34.90") compare
 *  equal. */
export function normalizePricePair(
  price: string,
  compareAt: string,
): { priceCents: number | null; compareAtCents: number | null } {
  const p = parseStoredPrice(price ?? "");
  const c = parseStoredPrice(compareAt ?? "");
  const priceCents = p === null ? null : Math.round(p * 100);
  let compareAtCents = c === null ? null : Math.round(c * 100);
  if (
    priceCents !== null &&
    compareAtCents !== null &&
    compareAtCents <= priceCents
  ) {
    compareAtCents = null;
  }
  return { priceCents, compareAtCents };
}

export function formatPriceDisplay(
  value: string,
  currency: string,
  fmt?: PriceFormat | null,
): string {
  const v = (value ?? "").trim();
  if (!v) return "";
  if (!fmt) return `${currencySymbol(currency)}${v}`;
  const num = parseStoredPrice(v);
  if (num === null) return `${fmt.symbol}${v}`;
  const fixed = Math.abs(num).toFixed(fmt.decimals);
  const fixedParts = fixed.split(".");
  const intPart = fixedParts[0] ?? "";
  const fracPart = fixedParts[1] ?? "";
  const grouped = fmt.thousandsSep
    ? intPart.replace(/\B(?=(\d{3})+(?!\d))/g, fmt.thousandsSep)
    : intPart;
  const body =
    fmt.decimals > 0 ? grouped + fmt.decimalSep + fracPart : grouped;
  const glue = fmt.symbolSpace ? " " : "";
  const sign = num < 0 ? "-" : "";
  return fmt.position === "prefix"
    ? `${sign}${fmt.symbol}${glue}${body}`
    : `${sign}${body}${glue}${fmt.symbol}`;
}
