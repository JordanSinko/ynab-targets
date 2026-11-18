import { expect, test } from "vitest";
import { parseMonth } from "../src/month.js";
import { parseNote, targetName } from "../src/templates.js";
import { UTIL } from "./fixtures.js";

test("parses the Utilities example", () => {
  const { templates, issues } = parseNote(UTIL);
  expect(issues).toEqual([]);
  expect(templates).toMatchObject([
    { kind: "refill", label: "Last months spending" },
    { kind: "by", amount: 5_000_000, due: parseMonth("2027-01"), repeatMonths: 12, label: "Dues", text: "5000 by 2027-01 repeat every 1 year" },
    { kind: "by", amount: 100_000, due: parseMonth("2027-01"), repeatMonths: 3, label: "Water" },
  ]);
  expect(templates.map(targetName)).toEqual(["Last months spending", "Dues", "Water"]);
});

test("parses CRLF, prose and mixed case", () => {
  const r = parseNote("Bills go here\r\n#TEMPLATE Refill\r\n\r\n  #template $50\r\n");
  expect(r.issues).toEqual([]);
  expect(r.templates.map((t) => t.kind)).toEqual(["refill", "fixed"]);
  expect(targetName(r.templates[1]!)).toBe("$50");
});

test("repeat intervals", () => {
  expect(parseNote("#template 500 by 2025-03 repeat every year").templates[0]).toMatchObject({ repeatMonths: 12 });
  expect(parseNote("#template 500 by 2025-03 repeat every 2 years").templates[0]).toMatchObject({ repeatMonths: 24 });
  expect(parseNote("#template 500 by 2025-03 repeat every month").templates[0]).toMatchObject({ repeatMonths: 1 });
  expect(parseNote("#template 500 by 2025-03-15").templates[0]).toMatchObject({ repeatMonths: null, due: parseMonth("2025-03") });
});

test("labels, currency symbol, empty notes", () => {
  expect(parseNote("#template 12 ; Netflix; HD").templates[0]).toMatchObject({ kind: "fixed", amount: 12_000, label: "Netflix; HD" });
  expect(parseNote("#template €12", "€").templates[0]).toMatchObject({ amount: 12_000 });
  expect(parseNote(null)).toEqual({ templates: [], issues: [] });
});

test("ambiguous dates are rejected with a YYYY-MM suggestion", () => {
  const amb = parseNote("#template 5000 by 01-01-2027");
  expect(amb.templates).toEqual([]);
  expect(amb.issues[0]!.message).toMatch(/YYYY-MM/);
  expect(amb.issues[0]!.message).toContain("2027-01");
  expect(amb.issues[0]!.line).toBe("#template 5000 by 01-01-2027");
});

test("unsupported templates, priorities and zero intervals are issues", () => {
  expect(parseNote("#template up to 150").issues[0]!.message).toMatch(/unsupported/i);
  expect(parseNote("#template-4 50").issues[0]!.message).toMatch(/priorit/i);
  expect(parseNote("#template 50 by 2027-01 repeat every 0 months").issues).toHaveLength(1);
  expect(parseNote("#template 50 by 2027-01 repeat every 0 months").templates).toEqual([]);
});

test("only the first refill is used", () => {
  const two = parseNote("#template refill\n#template refill; again");
  expect(two.templates).toHaveLength(1);
  expect(two.issues[0]!.message).toMatch(/only the first refill/i);
});
