import type { Milliunits } from "./money.js";
import { toYearMonth, type Month } from "./month.js";

export interface SubLine {
  categoryId: string | null;
  amount: Milliunits;
  memo: string | null;
  deleted: boolean;
}
export interface TxLine extends SubLine {
  /** "YYYY-MM-DD" */
  date: string;
  subtransactions: SubLine[];
}
export interface SpendingSummary {
  /** Net outflow of all matching lines (refunds reduce it). */
  spent: Milliunits;
  /** Net outflow of matching lines tagged #norefill. */
  excluded: Milliunits;
  /** max(0, spent − excluded): what refill tops up to. */
  basis: Milliunits;
  norefillCount: number;
}

const NOREFILL_RE = /#norefill/i;
const tagged = (memo: string | null) => memo !== null && NOREFILL_RE.test(memo);

export function summarizeSpending(txs: TxLine[], categoryId: string, month: Month): SpendingSummary {
  const ym = toYearMonth(month);
  let sum = 0;
  let excludedSum = 0;
  let norefillCount = 0;

  const add = (amount: Milliunits, isTagged: boolean) => {
    sum += amount;
    if (isTagged) {
      excludedSum += amount;
      norefillCount++;
    }
  };

  for (const t of txs) {
    if (t.deleted || t.date.slice(0, 7) !== ym) continue;
    if (t.subtransactions.length > 0) {
      for (const s of t.subtransactions) {
        if (!s.deleted && s.categoryId === categoryId) add(s.amount, tagged(s.memo) || tagged(t.memo));
      }
    } else if (t.categoryId === categoryId) {
      add(t.amount, tagged(t.memo));
    }
  }

  const spent = -sum + 0; // + 0 normalises -0
  const excluded = -excludedSum + 0;
  return { spent, excluded, basis: Math.max(0, spent - excluded), norefillCount };
}
