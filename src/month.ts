/** A calendar month as an integer: year * 12 + (month - 1). */
export type Month = number;

const NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_RE = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/;

export function parseMonth(s: string): Month | null {
  const m = MONTH_RE.exec(s.trim());
  if (!m) return null;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  if (m[3] !== undefined) {
    const day = Number(m[3]);
    if (day < 1 || day > daysIn(Number(m[1]), month)) return null;
  }
  return Number(m[1]) * 12 + (month - 1);
}

export function monthFromDate(d: Date): Month {
  return d.getFullYear() * 12 + d.getMonth();
}

const year = (m: Month) => Math.floor(m / 12);
const mon = (m: Month) => (m % 12) + 1; // 1-12
const pad = (n: number) => String(n).padStart(2, "0");
const daysIn = (y: number, month: number) => new Date(y, month, 0).getDate();

export function toYearMonth(m: Month): string {
  return `${year(m)}-${pad(mon(m))}`;
}
export function toIsoFirstDay(m: Month): string {
  return `${toYearMonth(m)}-01`;
}
export function toIsoLastDay(m: Month): string {
  return `${toYearMonth(m)}-${pad(daysIn(year(m), mon(m)))}`;
}
export function monthLabel(m: Month): string {
  return `${NAMES[m % 12]} ${year(m)}`;
}
