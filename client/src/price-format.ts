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
  } else if (cleaned.includes(",")) {
    numStr = cleaned.replace(",", ".");
  }
  const n = Number(numStr);
  return Number.isFinite(n) ? n : null;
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
