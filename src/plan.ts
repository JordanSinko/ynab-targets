import { calculateCategory, type CategoryResult, type Warning } from "./calculate.js";
import type { CurrencyFormat, Milliunits } from "./money.js";
import type { Month } from "./month.js";
import { summarizeSpending, type TxLine } from "./spending.js";
import { parseNote } from "./templates.js";

export interface MonthCategory {
  id: string;
  name: string;
  note: string | null;
  hidden: boolean;
  deleted: boolean;
  internal: boolean;
  budgeted: Milliunits;
  activity: Milliunits;
  balance: Milliunits;
}

export interface BudgetSnapshot {
  budgetName: string;
  month: Month;
  readyToAssign: Milliunits;
  currency: CurrencyFormat;
  categories: MonthCategory[];
  /** Transactions for the month before `month`. */
  transactions: TxLine[];
}

export interface Change {
  categoryId: string;
  name: string;
  newBudgeted: Milliunits;
  increase: Milliunits;
}

export interface RunPlan {
  budgetName: string;
  month: Month;
  readyToAssign: Milliunits;
  currency: CurrencyFormat;
  categories: CategoryResult[];
  changes: Change[];
  totalIncrease: Milliunits;
  readyAfter: Milliunits;
  warnings: Warning[];
}

export function buildRunPlan(s: BudgetSnapshot): RunPlan {
  const categories: CategoryResult[] = [];
  const changes: Change[] = [];
  const warnings: Warning[] = [];

  for (const c of s.categories) {
    if (c.hidden || c.deleted || c.internal) continue;
    const { templates, issues } = parseNote(c.note, s.currency.symbol);
    for (const i of issues) warnings.push({ kind: "parse", category: c.name, line: i.line, message: i.message });
    if (templates.length === 0) continue;

    const result = calculateCategory({
      name: c.name,
      month: s.month,
      carryover: c.balance - c.budgeted - c.activity,
      budgeted: c.budgeted,
      templates,
      spending: summarizeSpending(s.transactions, c.id, s.month - 1),
      decimalDigits: s.currency.decimalDigits,
    });
    categories.push(result);
    warnings.push(...result.warnings);
    if (result.increase > 0) {
      changes.push({ categoryId: c.id, name: c.name, newBudgeted: result.newBudgeted, increase: result.increase });
    }
  }

  const totalIncrease = changes.reduce((sum, c) => sum + c.increase, 0);
  const readyAfter = s.readyToAssign - totalIncrease;
  if (readyAfter < 0) warnings.push({ kind: "overAssign", readyAfter });

  return {
    budgetName: s.budgetName,
    month: s.month,
    readyToAssign: s.readyToAssign,
    currency: s.currency,
    categories,
    changes,
    totalIncrease,
    readyAfter,
    warnings,
  };
}
