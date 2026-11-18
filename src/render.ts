import type { LineResult, Warning } from "./calculate.js";
import { formatMoney, type CurrencyFormat } from "./money.js";
import { monthLabel, toYearMonth } from "./month.js";
import type { RunPlan } from "./plan.js";
import { targetName } from "./templates.js";

const RED = "\x1b[31m";
const RESET = "\x1b[0m";

export function renderWarning(w: Warning, fmt: CurrencyFormat): string {
  switch (w.kind) {
    case "dueLastMonth":
      return `⚠ ${w.target} came due in ${monthLabel(w.month)}, but no #norefill transaction was found in ${w.category}`;
    case "paidEarly":
      return `⚠ ${w.target} (${w.category}) looks ${formatMoney(w.short, fmt)} short — was it paid early? Check the template date.`;
    case "datePassed":
      return `⚠ ${w.target} (${w.category}): target date ${toYearMonth(w.due)} has passed`;
    case "refillWithFixed":
      return `⚠ ${w.category} has both refill and a fixed amount — tag the fixed bill's transactions #norefill or refill will count it too`;
    case "parse":
      return `⚠ ${w.category}: "${w.line}" — ${w.message}`;
    case "overAssign":
      return `⚠ Ready to Assign would be ${formatMoney(w.readyAfter, fmt)} after applying`;
  }
}

export function renderPreview(plan: RunPlan, opts: { color: boolean }): string {
  const fmt = plan.currency;
  const money = (m: number) => formatMoney(m, fmt);
  const rows: string[][] = [["Category", "Template", "Detail", "Need"]];

  for (const c of plan.categories) {
    c.lines.forEach((l, i) => {
      rows.push([i === 0 ? c.name : "", targetName(l.template), detail(l, c.spending, money), money(l.need)]);
    });
    rows.push(["", "", `assigned ${money(c.budgeted)} → ${money(c.newBudgeted)}`, `+${money(c.increase)}`]);
  }

  const widths = rows[0]!.map((_, col) => Math.max(...rows.map((r) => r[col]!.length)));
  const table = rows.map((r) =>
    r.map((cell, col) => (col === r.length - 1 ? cell.padStart(widths[col]!) : cell.padEnd(widths[col]!))).join("  ").trimEnd(),
  );

  const warnings = plan.warnings.map((w) => {
    const text = renderWarning(w, fmt);
    return opts.color && w.kind === "overAssign" ? `${RED}${text}${RESET}` : text;
  });

  return [
    `Budget: ${plan.budgetName} · Month: ${monthLabel(plan.month)} · Ready to Assign: ${money(plan.readyToAssign)}`,
    "",
    ...(plan.categories.length > 0 ? table : ["No categories with #template lines found."]),
    ...(warnings.length > 0 ? ["", ...warnings] : []),
    "",
    `Total to assign: ${money(plan.totalIncrease)} · Ready to Assign after: ${money(plan.readyAfter)}`,
  ].join("\n");
}

function detail(l: LineResult, spending: { spent: number; excluded: number }, money: (m: number) => string): string {
  switch (l.template.kind) {
    case "refill":
      return `spent ${money(spending.spent)} (−${money(spending.excluded)} #norefill)`;
    case "fixed":
      return "fixed";
    case "by":
      return l.inactive || !l.cycle ? "inactive" : `${money(l.held)} held, ${l.cycle.remaining} mo left`;
  }
}
