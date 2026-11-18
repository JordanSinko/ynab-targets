import { describe, expect, test } from "vitest";
import { formatMoney, parseAmount, roundUpToUnit, USD, type CurrencyFormat } from "../src/money.js";

describe("parseAmount", () => {
  test("parses plain, grouped, symbol and decimal amounts", () => {
    expect(parseAmount("5000")).toBe(5_000_000);
    expect(parseAmount("$5,000.00")).toBe(5_000_000);
    expect(parseAmount("99.5")).toBe(99_500);
    expect(parseAmount("€12", "€")).toBe(12_000);
  });
  test("rejects zero, bad decimals, bad grouping, negatives and junk", () => {
    for (const bad of ["0", "1.234", "abc", "5,00", "-5", ""]) expect(parseAmount(bad)).toBeNull();
  });
});

describe("roundUpToUnit", () => {
  test("rounds up to the currency unit", () => {
    expect(roundUpToUnit(33_333.5, 2)).toBe(33_340);
    expect(roundUpToUnit(416_667, 2)).toBe(416_670);
    expect(roundUpToUnit(12_000, 2)).toBe(12_000);
    expect(roundUpToUnit(1, 0)).toBe(1_000);
    expect(roundUpToUnit(0, 2)).toBe(0);
  });
});

describe("formatMoney", () => {
  test("formats USD", () => {
    expect(formatMoney(462_010, USD)).toBe("$462.01");
    expect(formatMoney(4_166_666, USD)).toBe("$4,166.67");
    expect(formatMoney(-362_010, USD)).toBe("-$362.01");
  });
  test("formats symbol-last with custom separators", () => {
    const EUR: CurrencyFormat = { decimalDigits: 2, decimalSeparator: ",", groupSeparator: ".", symbol: "€", symbolFirst: false, displaySymbol: true };
    expect(formatMoney(1_234_000, EUR)).toBe("1.234,00€");
  });
});
