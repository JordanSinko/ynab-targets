import { describe, expect, test } from "vitest";
import { USD } from "../src/money.js";
import { parseMonth, type Month } from "../src/month.js";
import type { MonthCategory } from "../src/plan.js";
import { errorMessage, resolveBudget, run, type RunIO, type RunOptions } from "../src/run.js";
import type { TxLine } from "../src/spending.js";
import type { BudgetRef, YnabGateway } from "../src/ynab.js";
import { cat, snap } from "./fixtures.js";

const M = (s: string) => parseMonth(s)!;

class FakeGateway implements YnabGateway {
  categories: MonthCategory[];
  transactions: TxLine[];
  readyToAssign: number;
  budgets: BudgetRef[] = [{ id: "b1", name: "My Budget", currency: USD }];
  defaultId: string | null = null;
  calls: [string, number][] = [];
  transactionMonths: Month[] = [];
  failFor = new Set<string>();

  constructor(o: { readyToAssign?: number; categories?: MonthCategory[] } = {}) {
    const s = snap();
    this.categories = o.categories ?? s.categories;
    this.transactions = s.transactions;
    this.readyToAssign = o.readyToAssign ?? s.readyToAssign;
  }
  async listBudgets() { return { budgets: this.budgets, defaultId: this.defaultId }; }
  async getCurrency() { return USD; }
  async getMonth() { return { readyToAssign: this.readyToAssign, categories: this.categories.map((c) => ({ ...c })) }; }
  async getTransactions(_b: string, month: Month) { this.transactionMonths.push(month); return this.transactions; }
  async setBudgeted(_b: string, _m: Month, categoryId: string, budgeted: number) {
    if (this.failFor.has(categoryId)) throw new Error("boom");
    const c = this.categories.find((x) => x.id === categoryId)!;
    const delta = budgeted - c.budgeted;
    c.budgeted = budgeted;
    c.balance += delta;
    this.readyToAssign -= delta;
    this.calls.push([categoryId, budgeted]);
  }
}

const makeIO = (o: { isTTY?: boolean; answer?: boolean; onConfirm?: () => void } = {}) => {
  const out: string[] = [];
  const err: string[] = [];
  let confirms = 0;
  const io: RunIO = {
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    isTTY: o.isTTY ?? true,
    color: false,
    now: () => new Date(2026, 11, 3),
    confirm: async () => { confirms++; o.onConfirm?.(); return o.answer ?? false; },
  };
  return { io, out: () => out.join("\n"), err: () => err.join("\n"), confirms: () => confirms };
};
const opts = (o: Partial<RunOptions> = {}): RunOptions => ({ dryRun: false, yes: false, ...o });

describe("run", () => {
  test("interactive yes applies", async () => {
    const g = new FakeGateway();
    const t = makeIO({ answer: true });
    expect(await run(opts(), g, t.io)).toBe(0);
    expect(g.calls).toEqual([["U", 462_010]]);
    expect(t.out()).toContain("✓ Utilities → $462.01");
  });

  test("an amount raised while the prompt waited is never lowered", async () => {
    const g = new FakeGateway();
    const t = makeIO({ answer: true, onConfirm: () => { const u = g.categories.find((c) => c.id === "U")!; u.budgeted = 600_000; u.balance += 600_000; } });
    expect(await run(opts(), g, t.io)).toBe(0);
    expect(g.calls).toEqual([]);
    expect(t.out()).toContain("– Utilities: skipped, now $600.00 (changed since preview)");
  });

  test("interactive no applies nothing", async () => {
    const g = new FakeGateway();
    const t = makeIO({ answer: false });
    expect(await run(opts(), g, t.io)).toBe(0);
    expect(g.calls).toEqual([]);
    expect(t.out()).toContain("Nothing applied.");
  });

  test("dry run never writes", async () => {
    const g = new FakeGateway();
    const t = makeIO({ answer: true });
    expect(await run(opts({ dryRun: true }), g, t.io)).toBe(0);
    expect(g.calls).toEqual([]);
    expect(t.confirms()).toBe(0);
    expect(t.out()).toContain("Total to assign: $462.01");
  });

  test("non-TTY without --yes previews only", async () => {
    const g = new FakeGateway();
    const t = makeIO({ isTTY: false });
    expect(await run(opts(), g, t.io)).toBe(0);
    expect(g.calls).toEqual([]);
    expect(t.out()).toContain("Re-run with --yes");
  });

  test("--yes applies without prompting", async () => {
    const g = new FakeGateway();
    const t = makeIO({ isTTY: false });
    expect(await run(opts({ yes: true }), g, t.io)).toBe(0);
    expect(t.confirms()).toBe(0);
    expect(g.calls).toEqual([["U", 462_010]]);
  });

  test("--yes refuses over-assign", async () => {
    const g = new FakeGateway({ readyToAssign: 100_000 });
    const t = makeIO();
    expect(await run(opts({ yes: true }), g, t.io)).toBe(1);
    expect(g.calls).toEqual([]);
    expect(t.err()).toContain("Refusing to apply");
  });

  test("interactive over-assign can still be confirmed", async () => {
    const g = new FakeGateway({ readyToAssign: 100_000 });
    const t = makeIO({ answer: true });
    expect(await run(opts(), g, t.io)).toBe(0);
    expect(g.calls).toHaveLength(1);
  });

  test("second run is a no-op", async () => {
    const g = new FakeGateway();
    expect(await run(opts({ yes: true }), g, makeIO().io)).toBe(0);
    const second = makeIO();
    expect(await run(opts({ yes: true }), g, second.io)).toBe(0);
    expect(second.out()).toContain("Nothing to change.");
    expect(g.calls).toHaveLength(1);
  });

  test("failed write continues and exits 1", async () => {
    const g = new FakeGateway({
      categories: [
        cat({ id: "A", name: "Alpha", note: "#template 10" }),
        cat({ id: "B", name: "Beta", note: "#template 20" }),
      ],
    });
    g.failFor.add("A");
    const t = makeIO();
    expect(await run(opts({ yes: true }), g, t.io)).toBe(1);
    expect(g.calls).toEqual([["B", 20_000]]);
    expect(t.out()).toContain("✗ Alpha: boom");
    expect(t.out()).toContain("✓ Beta → $20.00");
  });

  test("--month uses previous month's transactions", async () => {
    const g = new FakeGateway();
    await run(opts({ dryRun: true, month: M("2027-01") }), g, makeIO().io);
    expect(g.transactionMonths).toEqual([M("2026-12")]);
  });

  test("defaults to the current month", async () => {
    const g = new FakeGateway();
    await run(opts({ dryRun: true }), g, makeIO().io);
    expect(g.transactionMonths).toEqual([M("2026-11")]);
  });
});

describe("resolveBudget", () => {
  const gw = (budgets: BudgetRef[], defaultId: string | null = null) => {
    const g = new FakeGateway();
    g.budgets = budgets;
    g.defaultId = defaultId;
    return g;
  };
  const A: BudgetRef = { id: "a", name: "Home", currency: USD };
  const B: BudgetRef = { id: "b", name: "Business", currency: null };

  test("uses the default plan", async () => {
    expect(await resolveBudget(gw([A, B], "b"))).toEqual({ id: "b", name: "Business", currency: USD });
  });
  test("uses the only plan", async () => {
    expect(await resolveBudget(gw([A]))).toMatchObject({ id: "a", name: "Home" });
  });
  test("several budgets and no default requires --budget", async () => {
    await expect(resolveBudget(gw([A, B]))).rejects.toThrow('Several budgets found; choose one with --budget: Home, Business');
  });
  test("no budgets listed falls back to last-used", async () => {
    expect(await resolveBudget(gw([]))).toEqual({ id: "last-used", name: "last-used budget", currency: USD });
  });
  test("matches a flag by id or case-insensitive name", async () => {
    expect(await resolveBudget(gw([A, B]), "HOME")).toMatchObject({ id: "a" });
    expect(await resolveBudget(gw([A, B]), "b")).toMatchObject({ id: "b" });
  });
  test("unknown flag lists available names", async () => {
    await expect(resolveBudget(gw([A, B]), "Nope")).rejects.toThrow('Budget "Nope" not found. Available: Home, Business');
  });
});

test("errorMessage reads YNAB SDK error bodies", () => {
  expect(errorMessage({ error: { id: "401", name: "unauthorized", detail: "Unauthorized" } })).toBe("Unauthorized");
  expect(errorMessage(new Error("boom"))).toBe("boom");
  expect(errorMessage("plain")).toBe("plain");
});
