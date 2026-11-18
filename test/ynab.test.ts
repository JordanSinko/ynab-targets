import { expect, test } from "vitest";
import { USD } from "../src/money.js";
import { toCurrencyFormat, toMonthCategory, toTxLine } from "../src/ynab.js";

test("toCurrencyFormat maps SDK fields and defaults to USD", () => {
  expect(toCurrencyFormat({ iso_code: "EUR", example_format: "", decimal_digits: 2, decimal_separator: ",", symbol_first: false, group_separator: ".", currency_symbol: "€", display_symbol: true }))
    .toEqual({ decimalDigits: 2, decimalSeparator: ",", groupSeparator: ".", symbol: "€", symbolFirst: false, displaySymbol: true });
  expect(toCurrencyFormat(null)).toEqual(USD);
});

test("toTxLine maps transactions and subtransactions", () => {
  const sdk = {
    id: "t", date: "2026-11-12", amount: -70_000, memo: "Costco", category_id: null, deleted: false,
    subtransactions: [{ id: "s", transaction_id: "t", amount: -30_000, memo: null, category_id: "U", deleted: false }],
  };
  expect(toTxLine(sdk as never)).toEqual({
    date: "2026-11-12", categoryId: null, amount: -70_000, memo: "Costco", deleted: false,
    subtransactions: [{ categoryId: "U", amount: -30_000, memo: null, deleted: false }],
  });
});

test("toMonthCategory maps categories, missing note becomes null", () => {
  const sdk = { id: "U", name: "Utilities", note: undefined, hidden: false, deleted: false, internal: false, budgeted: 1, activity: 2, balance: 3 };
  expect(toMonthCategory(sdk as never)).toEqual({ id: "U", name: "Utilities", note: null, hidden: false, deleted: false, internal: false, budgeted: 1, activity: 2, balance: 3 });
});
