export const UTIL =
  "#template refill; Last months spending\n" +
  "#template 5000 by 2027-01 repeat every 1 year; Dues\n" +
  "#template 100 by 2027-01 repeat every 3 months; Water";

import { USD } from "../src/money.js";
import { parseMonth } from "../src/month.js";
import type { BudgetSnapshot, MonthCategory } from "../src/plan.js";

export const cat = (o: Partial<MonthCategory> & Pick<MonthCategory, "id" | "name">): MonthCategory => ({
  note: null, hidden: false, deleted: false, internal: false, budgeted: 0, activity: 0, balance: 0, ...o,
});

export const snap = (): BudgetSnapshot => ({
  budgetName: "My Budget",
  month: parseMonth("2026-12")!,
  readyToAssign: 1_240_000,
  currency: USD,
  categories: [
    cat({ id: "U", name: "Utilities", note: UTIL, activity: -15_000, balance: 4_385_000 }),
    cat({ id: "G", name: "Groceries" }),
    cat({ id: "H", name: "Hidden", note: "#template 50", hidden: true }),
    cat({ id: "D", name: "Gone", note: "#template 50", deleted: true }),
    cat({ id: "I", name: "Inflow", note: "#template 50", internal: true }),
    cat({ id: "B", name: "BadNote", note: "#template up to 150" }),
  ],
  transactions: [{ date: "2026-11-05", categoryId: "U", amount: -212_000, memo: null, deleted: false, subtransactions: [] }],
});
