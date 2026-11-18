import { expect, test } from "vitest";
import { parseMonth } from "../src/month.js";
import { summarizeSpending, type TxLine } from "../src/spending.js";

const NOV = parseMonth("2026-11")!;
const tx = (date: string, categoryId: string | null, amount: number, memo: string | null = null, extra: Partial<TxLine> = {}): TxLine => ({
  date, categoryId, amount, memo, deleted: false, subtransactions: [], ...extra,
});

const txs: TxLine[] = [
  tx("2026-11-03", "U", -120_000, "Power"),
  tx("2026-11-20", "U", -92_000),
  tx("2026-11-25", "U", -100_000, "water #NoRefill"),
  tx("2026-12-01", "U", -50_000), // in M, ignored
  tx("2026-10-31", "U", -1_000), // before M−1, ignored
  tx("2026-11-10", "U", -999_000, null, { deleted: true }),
  tx("2026-11-12", null, -70_000, "Costco", {
    subtransactions: [
      { categoryId: "U", amount: -30_000, memo: null, deleted: false },
      { categoryId: "G", amount: -40_000, memo: null, deleted: false },
      { categoryId: "U", amount: -5_000, memo: null, deleted: true },
    ],
  }),
  tx("2026-11-15", "U", 10_000, "refund"),
  tx("2026-11-16", null, -8_000, "dues #norefill", { subtransactions: [{ categoryId: "U", amount: -8_000, memo: null, deleted: false }] }),
];

test("sums last month's matching lines, excluding #norefill", () => {
  expect(summarizeSpending(txs, "U", NOV)).toEqual({ spent: 340_000, excluded: 108_000, basis: 232_000, norefillCount: 2 });
});
test("net inflows give a zero basis", () => {
  expect(summarizeSpending([tx("2026-11-02", "U", 5_000)], "U", NOV).basis).toBe(0);
});
test("unknown category is all zeros", () => {
  expect(summarizeSpending(txs, "nobody", NOV)).toEqual({ spent: 0, excluded: 0, basis: 0, norefillCount: 0 });
});
test("deleted split parent ignores its subtransactions", () => {
  const t = tx("2026-11-12", null, -9_000, null, { deleted: true, subtransactions: [{ categoryId: "U", amount: -9_000, memo: null, deleted: false }] });
  expect(summarizeSpending([t], "U", NOV).spent).toBe(0);
});
