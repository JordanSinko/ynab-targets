import type { CurrencyFormat } from "./money.js";
import { formatMoney } from "./money.js";
import { monthFromDate, type Month } from "./month.js";
import { buildRunPlan } from "./plan.js";
import { renderPreview } from "./render.js";
import type { YnabGateway } from "./ynab.js";

export interface RunOptions {
  budget?: string;
  month?: Month;
  dryRun: boolean;
  yes: boolean;
}

export interface RunIO {
  out(s: string): void;
  err(s: string): void;
  isTTY: boolean;
  color: boolean;
  now(): Date;
  confirm(q: string): Promise<boolean>;
}

/** Readable message for an Error, a YNAB SDK error body ({ error: { detail } }), or anything else. */
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  const detail = (e as { error?: { detail?: unknown } } | null)?.error?.detail;
  if (typeof detail === "string") return detail;
  return String(e);
}

export async function resolveBudget(
  g: YnabGateway,
  flag?: string,
): Promise<{ id: string; name: string; currency: CurrencyFormat }> {
  const { budgets, defaultId } = await g.listBudgets();
  const pick = flag
    ? budgets.find((b) => b.id === flag) ?? budgets.find((b) => b.name.toLowerCase() === flag.toLowerCase())
    : (defaultId ? budgets.find((b) => b.id === defaultId) : undefined) ?? (budgets.length === 1 ? budgets[0] : undefined);

  const names = budgets.map((b) => b.name).join(", ");
  if (flag && !pick) throw new Error(`Budget "${flag}" not found. Available: ${names}`);
  // With several budgets and no default, "last-used" can't be named in the preview, so it
  // could silently write to the wrong one (e.g. an archived Fresh Start copy).
  if (!pick && budgets.length > 1) throw new Error(`Several budgets found; choose one with --budget: ${names}`);
  const ref = pick ?? { id: "last-used", name: "last-used budget", currency: null };
  return { id: ref.id, name: ref.name, currency: ref.currency ?? (await g.getCurrency(ref.id)) };
}

export async function run(opts: RunOptions, g: YnabGateway, io: RunIO): Promise<number> {
  const budget = await resolveBudget(g, opts.budget);
  const month = opts.month ?? monthFromDate(io.now());
  const [monthData, transactions] = await Promise.all([
    g.getMonth(budget.id, month),
    g.getTransactions(budget.id, month - 1),
  ]);

  const plan = buildRunPlan({
    budgetName: budget.name,
    month,
    readyToAssign: monthData.readyToAssign,
    currency: budget.currency,
    categories: monthData.categories,
    transactions,
  });
  io.out(renderPreview(plan, { color: io.color }));

  if (plan.changes.length === 0) {
    io.out("Nothing to change.");
    return 0;
  }
  if (opts.dryRun) return 0;
  const skipIfRaised = new Map<string, number | undefined>();
  if (opts.yes) {
    if (plan.readyAfter < 0) {
      io.err("Refusing to apply: Ready to Assign would go negative. Run interactively to override.");
      return 1;
    }
  } else if (!io.isTTY) {
    io.out("Preview only (not a terminal). Re-run with --yes to apply.");
    return 0;
  } else {
    if (!(await io.confirm("Apply? (y/N) "))) {
      io.out("Nothing applied.");
      return 0;
    }
    // The prompt can wait indefinitely; re-read so a hand-assigned amount is never lowered.
    const fresh = new Map((await g.getMonth(budget.id, month)).categories.map((c) => [c.id, c.budgeted]));
    for (const c of plan.changes) skipIfRaised.set(c.categoryId, fresh.get(c.categoryId));
  }

  let failed = 0;
  for (const c of plan.changes) {
    const now = skipIfRaised.get(c.categoryId);
    if (now !== undefined && now >= c.newBudgeted) {
      io.out(`– ${c.name}: skipped, now ${formatMoney(now, budget.currency)} (changed since preview)`);
      continue;
    }
    try {
      await g.setBudgeted(budget.id, month, c.categoryId, c.newBudgeted);
      io.out(`✓ ${c.name} → ${formatMoney(c.newBudgeted, budget.currency)}`);
    } catch (e) {
      failed++;
      io.out(`✗ ${c.name}: ${errorMessage(e)}`);
    }
  }
  return failed > 0 ? 1 : 0;
}
