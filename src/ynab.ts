import { API, type Category, type CurrencyFormat as SdkCurrencyFormat, type TransactionDetail } from "ynab";
import { USD, type CurrencyFormat } from "./money.js";
import { toIsoFirstDay, toIsoLastDay, type Month } from "./month.js";
import type { MonthCategory } from "./plan.js";
import type { TxLine } from "./spending.js";

export interface BudgetRef {
  id: string;
  name: string;
  currency: CurrencyFormat | null;
}

/** Everything the tool needs from YNAB. Only this module talks to the SDK. */
export interface YnabGateway {
  listBudgets(): Promise<{ budgets: BudgetRef[]; defaultId: string | null }>;
  getCurrency(budgetId: string): Promise<CurrencyFormat>;
  getMonth(budgetId: string, month: Month): Promise<{ readyToAssign: number; categories: MonthCategory[] }>;
  /** Transactions dated within `month`. */
  getTransactions(budgetId: string, month: Month): Promise<TxLine[]>;
  setBudgeted(budgetId: string, month: Month, categoryId: string, budgeted: number): Promise<void>;
}

export function toCurrencyFormat(f: SdkCurrencyFormat | null | undefined): CurrencyFormat {
  if (!f) return USD;
  return {
    decimalDigits: f.decimal_digits,
    decimalSeparator: f.decimal_separator,
    groupSeparator: f.group_separator,
    symbol: f.currency_symbol,
    symbolFirst: f.symbol_first,
    displaySymbol: f.display_symbol,
  };
}

export function toTxLine(t: TransactionDetail): TxLine {
  return {
    date: t.date,
    categoryId: t.category_id ?? null,
    amount: t.amount,
    memo: t.memo ?? null,
    deleted: t.deleted,
    subtransactions: (t.subtransactions ?? []).map((s) => ({
      categoryId: s.category_id ?? null,
      amount: s.amount,
      memo: s.memo ?? null,
      deleted: s.deleted,
    })),
  };
}

export function toMonthCategory(c: Category): MonthCategory {
  return {
    id: c.id,
    name: c.name,
    note: c.note ?? null,
    hidden: c.hidden,
    deleted: c.deleted,
    internal: c.internal,
    budgeted: c.budgeted,
    activity: c.activity,
    balance: c.balance,
  };
}

export function createYnabGateway(token: string): YnabGateway {
  const api = new API(token);
  return {
    async listBudgets() {
      const { data } = await api.plans.getPlans();
      return {
        budgets: data.plans.map((p) => ({ id: p.id, name: p.name, currency: p.currency_format ? toCurrencyFormat(p.currency_format) : null })),
        defaultId: data.default_plan?.id ?? null,
      };
    },
    async getCurrency(budgetId) {
      const { data } = await api.plans.getPlanSettingsById(budgetId);
      return toCurrencyFormat(data.settings.currency_format);
    },
    async getMonth(budgetId, month) {
      const { data } = await api.months.getPlanMonth(budgetId, toIsoFirstDay(month));
      return { readyToAssign: data.month.to_be_budgeted, categories: data.month.categories.map(toMonthCategory) };
    },
    async getTransactions(budgetId, month) {
      const { data } = await api.transactions.getTransactions(budgetId, toIsoFirstDay(month), toIsoLastDay(month));
      return data.transactions.map(toTxLine);
    },
    async setBudgeted(budgetId, month, categoryId, budgeted) {
      await api.categories.updateMonthCategory(budgetId, toIsoFirstDay(month), categoryId, { category: { budgeted } });
    },
  };
}
