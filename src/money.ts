/** YNAB amounts: integer thousandths of a currency unit. */
export type Milliunits = number;

export interface CurrencyFormat {
  decimalDigits: number;
  decimalSeparator: string;
  groupSeparator: string;
  symbol: string;
  symbolFirst: boolean;
  displaySymbol: boolean;
}

export const USD: CurrencyFormat = {
  decimalDigits: 2,
  decimalSeparator: ".",
  groupSeparator: ",",
  symbol: "$",
  symbolFirst: true,
  displaySymbol: true,
};

const AMOUNT_RE = /^(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/;

/** Parse a positive amount like "5000", "$5,000.00" or "€12" into milliunits, without floats. */
export function parseAmount(text: string, currencySymbol?: string): Milliunits | null {
  let s = text.trim();
  for (const sym of ["$", currencySymbol]) {
    if (sym && s.startsWith(sym)) {
      s = s.slice(sym.length).trim();
      break;
    }
  }
  const m = AMOUNT_RE.exec(s);
  if (!m) return null;
  const whole = Number(m[1]!.replaceAll(",", ""));
  const frac = Number((m[2] ?? "").padEnd(3, "0"));
  const value = whole * 1000 + frac;
  return value > 0 ? value : null;
}

/** Round up to the smallest unit the currency can represent (10 milliunits for 2 decimals). */
export function roundUpToUnit(m: number, decimalDigits: number): Milliunits {
  const unit = 10 ** (3 - Math.min(Math.max(decimalDigits, 0), 3));
  return Math.ceil(m / unit) * unit;
}

export function formatMoney(m: Milliunits, fmt: CurrencyFormat): string {
  const digits = Math.min(Math.max(fmt.decimalDigits, 0), 3);
  const unit = 10 ** (3 - digits);
  const units = Math.round(Math.abs(m) / unit); // half away from zero on the absolute value
  const scale = 10 ** digits;
  const whole = Math.floor(units / scale);
  const frac = units % scale;
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, fmt.groupSeparator);
  const number = digits > 0 ? `${grouped}${fmt.decimalSeparator}${String(frac).padStart(digits, "0")}` : grouped;
  const sym = fmt.displaySymbol ? fmt.symbol : "";
  const body = fmt.symbolFirst ? `${sym}${number}` : `${number}${sym}`;
  return m < 0 && units > 0 ? `-${body}` : body;
}
