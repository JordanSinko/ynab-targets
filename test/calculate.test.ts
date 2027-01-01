import { expect, test } from "vitest";
import { byCycle, calculateCategory, type CategoryInput } from "../src/calculate.js";
import { parseMonth } from "../src/month.js";
import type { SpendingSummary } from "../src/spending.js";
import { parseNote, type Template } from "../src/templates.js";
import { UTIL } from "./fixtures.js";

const M = (s: string) => parseMonth(s)!;
const [refill, dues, water] = parseNote(UTIL).templates as [Template, Template, Template];
type By = Extract<Template, { kind: "by" }>;
const one = (note: string) => parseNote(note).templates[0]!;
const spend = (basis: number, norefillCount = 0): SpendingSummary => ({ spent: basis, excluded: 0, basis, norefillCount });
const calc = (o: Partial<CategoryInput>) =>
  calculateCategory({
    name: "Utilities", month: M("2026-12"), carryover: 0, budgeted: 0,
    templates: [refill, dues, water], spending: spend(212_000), decimalDigits: 2, ...o,
  });

test("byCycle", () => {
  expect(byCycle(dues as By, M("2026-12"))).toEqual({ due: M("2027-01"), remaining: 2, length: 12, elapsed: 10 });
  expect(byCycle(water as By, M("2026-12"))).toEqual({ due: M("2027-01"), remaining: 2, length: 3, elapsed: 1 });
  expect(byCycle(water as By, M("2027-01"))).toMatchObject({ remaining: 1, elapsed: 2 });
  expect(byCycle(water as By, M("2027-02"))).toMatchObject({ due: M("2027-04"), remaining: 3, elapsed: 0 });
  // The written date is the next due month; earlier occurrences are not inferred.
  expect(byCycle(water as By, M("2026-10"))).toMatchObject({ due: M("2027-01"), remaining: 4, elapsed: 0 });
  const once = one("#template 600 by 2027-02") as By;
  expect(byCycle(once, M("2026-12"))).toEqual({ due: M("2027-02"), remaining: 3, length: null, elapsed: 0 });
  expect(byCycle(once, M("2027-03"))).toBeNull();
});

test("repeating date more than one cycle ahead is the next due month", () => {
  const dvc = one("#template 4350 by 2028-01 repeat every 1 years; DVC") as By;
  expect(byCycle(dvc, M("2027-01"))).toEqual({ due: M("2028-01"), remaining: 13, length: 12, elapsed: 0 });
  expect(byCycle(dvc, M("2026-01"))).toEqual({ due: M("2028-01"), remaining: 25, length: 12, elapsed: 0 });
  expect(byCycle(dvc, M("2028-01"))).toEqual({ due: M("2028-01"), remaining: 1, length: 12, elapsed: 11 });
  expect(byCycle(dvc, M("2028-02"))).toEqual({ due: M("2029-01"), remaining: 12, length: 12, elapsed: 0 });
});

test("worked example from the spec", () => {
  const r = calc({ carryover: 4_400_000 });
  expect(r.lines.map((l) => l.need)).toEqual([12_000, 416_670, 33_340]);
  expect(r.total).toBe(462_010);
  expect(r).toMatchObject({ newBudgeted: 462_010, increase: 462_010, warnings: [] });
});

test("never lowers, never double-assigns", () => {
  expect(calc({ carryover: 4_400_000, budgeted: 500_000 })).toMatchObject({ newBudgeted: 500_000, increase: 0 });
  expect(calc({ carryover: 4_400_000, budgeted: 100_000 })).toMatchObject({ newBudgeted: 462_010, increase: 362_010 });
});

test("money moved out: shortfall spread, paid-early warnings", () => {
  const r = calc({ carryover: 1_000_000 });
  expect(r.lines.map((l) => l.need)).toEqual([212_000, 2_000_000, 50_000]);
  expect(r.warnings).toContainEqual({ kind: "paidEarly", category: "Utilities", target: "Dues", short: 3_166_666 });
  expect(r.warnings).toContainEqual({ kind: "paidEarly", category: "Utilities", target: "Water", short: 33_333 });
});

test("saved ahead lowers by-needs", () => {
  const r = calc({ carryover: 5_300_000 });
  expect(r.lines.map((l) => l.need)).toEqual([0, 0, 6_000]);
  expect(r.lines[2]!.held).toBe(88_000);
  expect(r.surplus).toBe(0);
});

test("leftover after every target is surplus", () => {
  expect(calc({ carryover: 6_000_000 }).surplus).toBe(6_000_000 - 5_000_000 - 100_000 - 212_000);
});

test("negative carryover", () => {
  expect(calc({ carryover: -50_000, templates: [refill] }).lines[0]!.need).toBe(212_000);
});

test("fixed ignores balance; refill+fixed warns", () => {
  const r = calc({ carryover: 1_000_000, templates: [refill, one("#template 50")] });
  expect(r.lines[1]!.need).toBe(50_000);
  expect(r.warnings).toContainEqual({ kind: "refillWithFixed", category: "Utilities" });
});

test("due last month without #norefill", () => {
  // Months before the written date are not treated as due, even on the repeat grid.
  const before = calc({ month: M("2026-11"), templates: [water] });
  expect(before.warnings.filter((w) => w.kind === "dueLastMonth")).toEqual([]);
  const r = calc({ month: M("2027-02"), templates: [water] });
  expect(r.warnings).toContainEqual({ kind: "dueLastMonth", category: "Utilities", target: "Water", month: M("2027-01") });
  const tagged = calc({ month: M("2027-02"), templates: [water], spending: spend(0, 1) });
  expect(tagged.warnings.filter((w) => w.kind === "dueLastMonth")).toEqual([]);
});

test("non-repeating: greedy after refill, inactive after due", () => {
  const r = calc({ carryover: 300_000, templates: [refill, one("#template 600 by 2027-02")] });
  expect(r.lines.map((l) => [l.held, l.need])).toEqual([[212_000, 0], [88_000, 170_670]]);
  const p = calc({ templates: [one("#template 600 by 2026-06; Couch")] });
  expect(p.lines[0]).toMatchObject({ need: 0, inactive: true });
  expect(p.warnings).toContainEqual({ kind: "datePassed", category: "Utilities", target: "Couch", due: M("2026-06") });
});

test("due month finishes exactly", () => {
  expect(calc({ month: M("2027-01"), carryover: 66_666, templates: [water] }).lines[0]).toMatchObject({ held: 66_666, need: 33_340 });
});

test("repeating target dated more than one cycle ahead saves toward that date", () => {
  const dvc = one("#template 4350 by 2028-01 repeat every 1 years; DVC");
  const r = calc({
    name: "DVC", month: M("2027-01"), carryover: 0, templates: [dvc], spending: spend(0),
  });
  expect(r.lines[0]).toMatchObject({
    held: 0, need: 334_620, expectedReserved: 0,
    cycle: { due: M("2028-01"), remaining: 13, length: 12, elapsed: 0 },
  });
  expect(r).toMatchObject({ newBudgeted: 334_620, increase: 334_620, warnings: [] });
});

test("no paid-early or due-last-month warning while the next due date is still ahead", () => {
  const dvc = one("#template 4350 by 2028-01 repeat every 1 years; DVC");
  const jan = calc({
    name: "DVC", month: M("2027-01"), carryover: 0, templates: [dvc], spending: spend(0),
  });
  expect(jan.warnings.filter((w) => w.kind === "paidEarly" || w.kind === "dueLastMonth")).toEqual([]);
  const feb = calc({
    name: "DVC", month: M("2027-02"), carryover: 334_620, templates: [dvc], spending: spend(0),
  });
  expect(feb.warnings.filter((w) => w.kind === "paidEarly" || w.kind === "dueLastMonth")).toEqual([]);
  expect(feb.lines[0]!.cycle).toMatchObject({ due: M("2028-01"), remaining: 12 });
});

test("after the written due date, repeating cycles and due-last-month warnings continue", () => {
  const dvc = one("#template 4350 by 2028-01 repeat every 1 years; DVC");
  const after = calc({
    name: "DVC", month: M("2028-02"), carryover: 0, templates: [dvc], spending: spend(0),
  });
  expect(after.lines[0]!.cycle).toMatchObject({ due: M("2029-01"), remaining: 12, elapsed: 0 });
  expect(after.warnings).toContainEqual({ kind: "dueLastMonth", category: "DVC", target: "DVC", month: M("2028-01") });
});
