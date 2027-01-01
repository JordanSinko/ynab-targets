import { roundUpToUnit, type Milliunits } from "./money.js";
import type { Month } from "./month.js";
import type { SpendingSummary } from "./spending.js";
import { targetName, type Template } from "./templates.js";

type ByTemplate = Extract<Template, { kind: "by" }>;

export interface Cycle {
  /** The due month this cycle ends at (first due month ≥ the budget month, and never before the template date). */
  due: Month;
  /** Months from the budget month to `due`, inclusive. */
  remaining: number;
  /** Cycle length in months; null for non-repeating targets. */
  length: number | null;
  /** Months of the cycle before the budget month (0 for non-repeating, or when the first saving period is longer than one cycle). */
  elapsed: number;
}

export type Warning =
  | { kind: "parse"; category: string; line: string; message: string }
  | { kind: "dueLastMonth"; category: string; target: string; month: Month }
  | { kind: "datePassed"; category: string; target: string; due: Month }
  | { kind: "paidEarly"; category: string; target: string; short: Milliunits }
  | { kind: "refillWithFixed"; category: string }
  | { kind: "overAssign"; readyAfter: Milliunits };

export interface LineResult {
  template: Template;
  need: Milliunits;
  /** Carryover attributed to this template (0 for fixed). */
  held: Milliunits;
  cycle?: Cycle;
  expectedReserved?: Milliunits;
  inactive?: boolean;
}

export interface CategoryInput {
  name: string;
  month: Month;
  /** Money the category started the month with. */
  carryover: Milliunits;
  /** Already assigned this month. */
  budgeted: Milliunits;
  templates: Template[];
  spending: SpendingSummary;
  decimalDigits: number;
}

export interface CategoryResult {
  name: string;
  lines: LineResult[];
  spending: SpendingSummary;
  total: Milliunits;
  budgeted: Milliunits;
  newBudgeted: Milliunits;
  increase: Milliunits;
  surplus: Milliunits;
  warnings: Warning[];
}

/** The cycle containing `month`, or null when a non-repeating target's date has passed. */
export function byCycle(t: ByTemplate, month: Month): Cycle | null {
  if (t.repeatMonths === null) {
    if (month > t.due) return null;
    return { due: t.due, remaining: t.due - month + 1, length: null, elapsed: 0 };
  }
  const L = t.repeatMonths;
  // The written date is the next due month. Months before it form one saving
  // period ending at that date; earlier cycle occurrences are never counted.
  const due = month <= t.due ? t.due : t.due + L * Math.ceil((month - t.due) / L);
  const remaining = due - month + 1;
  return { due, remaining, length: L, elapsed: Math.max(0, L - remaining) };
}

function dueIn(t: ByTemplate, month: Month): boolean {
  if (month < t.due) return false;
  if (t.repeatMonths === null) return month === t.due;
  return (month - t.due) % t.repeatMonths === 0;
}

export function calculateCategory(input: CategoryInput): CategoryResult {
  const { name, month, templates, spending, decimalDigits } = input;
  const round = (m: number) => roundUpToUnit(Math.max(0, m), decimalDigits);
  const warnings: Warning[] = [];
  const lines: LineResult[] = templates.map((template) => ({ template, need: 0, held: 0 }));
  let pool = input.carryover;

  const claim = (want: Milliunits): Milliunits => {
    const got = Math.min(want, Math.max(pool, 0));
    pool -= got;
    return got;
  };
  const byNeed = (l: LineResult) => {
    const t = l.template as ByTemplate;
    l.need = l.cycle ? round((t.amount - l.held) / l.cycle.remaining) : 0;
  };

  const repeating: LineResult[] = [];
  const once: LineResult[] = [];
  for (const l of lines) {
    if (l.template.kind !== "by") continue;
    const cycle = byCycle(l.template, month);
    if (cycle === null) {
      l.inactive = true;
      warnings.push({ kind: "datePassed", category: name, target: targetName(l.template), due: l.template.due });
    } else {
      l.cycle = cycle;
      (l.template.repeatMonths === null ? once : repeating).push(l);
    }
  }

  // 1. Repeating by templates claim what their schedule says they should already hold.
  for (const l of repeating) {
    const t = l.template as ByTemplate;
    l.expectedReserved = Math.floor((t.amount * l.cycle!.elapsed) / l.cycle!.length!);
    l.held = claim(l.expectedReserved);
  }

  // 2. Refill tops the remaining pool up to last month's spending.
  for (const l of lines) {
    if (l.template.kind !== "refill") continue;
    l.held = claim(spending.basis);
    l.need = round(spending.basis - l.held);
  }

  // 3. Non-repeating by templates claim greedily from what is left.
  for (const l of once) l.held = claim((l.template as ByTemplate).amount);

  // 4. Fixed amounts ignore the balance.
  for (const l of lines) if (l.template.kind === "fixed") l.need = l.template.amount;

  // 5. Saved-ahead surplus goes back to by templates that still have a gap.
  for (const l of [...repeating, ...once]) l.held += claim((l.template as ByTemplate).amount - l.held);
  for (const l of [...repeating, ...once]) byNeed(l);

  for (const l of lines) {
    if (l.template.kind !== "by") continue;
    const target = targetName(l.template);
    if (dueIn(l.template, month - 1) && spending.norefillCount === 0) {
      warnings.push({ kind: "dueLastMonth", category: name, target, month: month - 1 });
    }
    if (l.expectedReserved !== undefined && l.expectedReserved > 0 && 2 * l.held < l.expectedReserved) {
      warnings.push({ kind: "paidEarly", category: name, target, short: l.expectedReserved - l.held });
    }
  }
  if (templates.some((t) => t.kind === "refill") && templates.some((t) => t.kind === "fixed")) {
    warnings.push({ kind: "refillWithFixed", category: name });
  }

  const total = lines.reduce((s, l) => s + l.need, 0);
  const newBudgeted = Math.max(input.budgeted, total);
  return {
    name,
    lines,
    spending,
    total,
    budgeted: input.budgeted,
    newBudgeted,
    increase: newBudgeted - input.budgeted,
    surplus: Math.max(pool, 0),
    warnings,
  };
}
