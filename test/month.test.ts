import { expect, test } from "vitest";
import { monthFromDate, monthLabel, parseMonth, toIsoFirstDay, toIsoLastDay, toYearMonth } from "../src/month.js";

test("parseMonth accepts YYYY-MM and YYYY-MM-DD", () => {
  expect(parseMonth("2027-01")).toBe(2027 * 12);
  expect(parseMonth("2027-01-15")).toBe(2027 * 12);
});
test("parseMonth rejects other shapes", () => {
  for (const bad of ["01-01-2027", "2027-13", "2027-1", "soon"]) expect(parseMonth(bad)).toBeNull();
});
test("formats months", () => {
  const dec = parseMonth("2026-12")!;
  expect(toYearMonth(dec)).toBe("2026-12");
  expect(toIsoFirstDay(dec)).toBe("2026-12-01");
  expect(toIsoLastDay(parseMonth("2026-11")!)).toBe("2026-11-30");
  expect(toIsoLastDay(parseMonth("2028-02")!)).toBe("2028-02-29");
  expect(monthLabel(dec)).toBe("Dec 2026");
});
test("monthFromDate uses local time", () => {
  expect(monthFromDate(new Date(2026, 10, 18))).toBe(parseMonth("2026-11"));
});
