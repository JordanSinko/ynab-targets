# ynab-targets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A TypeScript CLI, run with `npx github:<owner>/ynab-targets`, that reads `#template` lines from YNAB category notes, computes this month's assignments (refill / by-repeat / fixed, several per category), previews them, and applies them through the YNAB API.

**Architecture:** A pure core (money + month utils → note parser → spending summary → per-category calculation → run plan → text rendering) with no I/O, unit-tested with fixed months. A thin YNAB gateway maps SDK objects to core types. `run()` drives the flow against an injected gateway and IO so the apply/confirm rules are testable with a fake; `cli.ts` only parses args and wires real dependencies.

**Tech Stack:** Node ≥ 22, TypeScript (strict, ESM, `module: NodeNext`), `ynab` SDK 5.x (the only runtime dependency), vitest, `node:util` `parseArgs`, `node:readline/promises`.

**Spec:** `docs/superpowers/specs/2026-11-18-ynab-targets-design.md`

## Global Constraints

- Node floor is **22**, not 20 as the spec says: `ynab@5` declares `engines.node >=22`. Set `"engines": { "node": ">=22" }`.
- `"type": "module"`; package name and bin `ynab-targets` → `dist/cli.js` (shebang `#!/usr/bin/env node`).
- Install from GitHub builds via `"prepare": "tsc -p tsconfig.build.json"`; `"files": ["dist"]`; `dist/` is git-ignored, never committed.
- Runtime dependency: `ynab` only. Dev: `typescript`, `vitest`, `@types/node`.
- SDK 5.x naming: budgets are **plans** — `api.plans.getPlans()`, `api.plans.getPlanSettingsById(id)`, `api.months.getPlanMonth(id, "YYYY-MM-01")`, `api.transactions.getTransactions(id, sinceDate, untilDate)`, `api.categories.updateMonthCategory(id, "YYYY-MM-01", categoryId, { category: { budgeted } })`. Construct with `new API(token)` from `import { API } from "ynab"`. Only `src/ynab.ts` imports `ynab`.
- All money is integer **milliunits**; never parse currency through floats. Needs are rounded **up** to the budget's currency unit (`10 ** (3 − decimal_digits)` milliunits; 10 for USD).
- `expectedReserved = floor(A × elapsed / L)` in milliunits.
- Note lines: only lines whose trimmed text starts with `#template` are read; keywords case-insensitive; text after the first `;` is the label; `#norefill` matched case-insensitively in memos.
- Exit codes: 0 success (warnings allowed); 1 fatal error, refused `--yes`, or any failed write.
- Never lower an existing assigned amount: `newBudgeted = max(budgeted, total)`; only write categories where that exceeds `budgeted`.

## Review Focus

- **Messy notes:** `null` notes, CRLF line endings, blank lines, prose around templates, and mixed-case `#TEMPLATE` are all parsed (Task 2 test `parses CRLF, prose and mixed case`).
- **Cycle boundaries:** running in a due month (remaining = 1), and the month after (new cycle, elapsed = 0), plus months before the written date (k < 0) (Task 4 `byCycle` tests).
- **Negative carryover** (credit-card overspending carries forward): the pool is clamped at 0, so refill asks for the basis, not basis + overspend (Task 4 test `negative carryover`).
- **Transactions outside M−1:** transactions dated in M (or before M−1) are ignored even if the API returns them, as are deleted transactions and deleted subtransactions (Task 3 fixture).
- **Hidden, deleted and internal categories** with templates in their notes are skipped, and a note with only bad lines still reports its parse warnings (Task 5 `buildRunPlan` test).

---

### Task 1: Project scaffold, money and month utilities

**Files:**
- Create: `package.json`, `tsconfig.json`, `tsconfig.build.json`, `.gitignore`, `vitest.config.ts`
- Create: `src/money.ts`, `src/month.ts`
- Test: `test/money.test.ts`, `test/month.test.ts`

**Interfaces:**
- Produces (`src/money.ts`):
  - `type Milliunits = number`
  - `interface CurrencyFormat { decimalDigits: number; decimalSeparator: string; groupSeparator: string; symbol: string; symbolFirst: boolean; displaySymbol: boolean }`
  - `const USD: CurrencyFormat` (`2, ".", ",", "$", true, true`)
  - `parseAmount(text: string, currencySymbol?: string): Milliunits | null`: positive only; optional leading `$` or `currencySymbol`; digits either plain or grouped by `,` in threes; up to 2 decimals after `.`.
  - `roundUpToUnit(m: number, decimalDigits: number): Milliunits`
  - `formatMoney(m: Milliunits, fmt: CurrencyFormat): string`: rounds half away from zero to `decimalDigits`; a negative amount puts `-` before the symbol.
- Produces (`src/month.ts`):
  - `type Month = number` (`year * 12 + (month − 1)`)
  - `parseMonth(s: string): Month | null` (`YYYY-MM` or `YYYY-MM-DD`, month 01–12)
  - `monthFromDate(d: Date): Month` (local time)
  - `toYearMonth(m: Month): string` → `"2026-12"`; `toIsoFirstDay(m: Month): string` → `"2026-12-01"`; `toIsoLastDay(m: Month): string` → `"2026-11-30"`; `monthLabel(m: Month): string` → `"Dec 2026"`

- [ ] **Step 1: Scaffold.** `git init`. Write `package.json` (see Global Constraints; scripts `build`, `prepare`, `test: vitest run`, `typecheck: tsc --noEmit`), `tsconfig.json` (strict, `NodeNext`, `target ES2023`, includes `src` and `test`), `tsconfig.build.json` (extends it, `rootDir: src`, `outDir: dist`, excludes `test`), `.gitignore` (`node_modules`, `dist`, `*.tgz`). Run `npm install ynab@^5 && npm install -D typescript vitest @types/node`.

- [ ] **Step 2: Write the failing tests**

```ts
// test/money.test.ts
expect(parseAmount("5000")).toBe(5_000_000);
expect(parseAmount("$5,000.00")).toBe(5_000_000);
expect(parseAmount("99.5")).toBe(99_500);
expect(parseAmount("€12", "€")).toBe(12_000);
for (const bad of ["0", "1.234", "abc", "5,00", "-5", ""]) expect(parseAmount(bad)).toBeNull();
expect(roundUpToUnit(33_333.5, 2)).toBe(33_340);
expect(roundUpToUnit(416_667, 2)).toBe(416_670);
expect(roundUpToUnit(12_000, 2)).toBe(12_000);
expect(roundUpToUnit(1, 0)).toBe(1_000);
expect(roundUpToUnit(0, 2)).toBe(0);
expect(formatMoney(462_010, USD)).toBe("$462.01");
expect(formatMoney(4_166_666, USD)).toBe("$4,166.67");
expect(formatMoney(-362_010, USD)).toBe("-$362.01");
const EUR = { decimalDigits: 2, decimalSeparator: ",", groupSeparator: ".", symbol: "€", symbolFirst: false, displaySymbol: true };
expect(formatMoney(1_234_000, EUR)).toBe("1.234,00€");

// test/month.test.ts
expect(parseMonth("2027-01")).toBe(2027 * 12);
expect(parseMonth("2027-01-15")).toBe(2027 * 12);
for (const bad of ["01-01-2027", "2027-13", "2027-1", "soon"]) expect(parseMonth(bad)).toBeNull();
const dec = parseMonth("2026-12")!;
expect(toYearMonth(dec)).toBe("2026-12");
expect(toIsoFirstDay(dec)).toBe("2026-12-01");
expect(toIsoLastDay(parseMonth("2026-11")!)).toBe("2026-11-30");
expect(toIsoLastDay(parseMonth("2028-02")!)).toBe("2028-02-29");
expect(monthLabel(dec)).toBe("Dec 2026");
expect(monthFromDate(new Date(2026, 10, 18))).toBe(parseMonth("2026-11"));
```

- [ ] **Step 3: Run `npx vitest run test/money.test.ts test/month.test.ts`.** Expected: FAIL (modules not found).
- [ ] **Step 4: Implement `src/money.ts` and `src/month.ts`** to the interfaces above. `parseAmount` splits on `.` and builds milliunits from integer strings, with no floats.
- [ ] **Step 5: Run `npm test && npm run typecheck`.** Expected: PASS, no type errors.
- [ ] **Step 6: Commit** the scaffold, sources, tests, the spec and this plan.

```bash
git add -A && git commit -m "chore: scaffold ynab-targets with money and month utils"
```

---

### Task 2: Note parser

**Files:**
- Create: `src/templates.ts`
- Test: `test/templates.test.ts`

**Interfaces:**
- Consumes: `parseAmount`, `parseMonth`, `Milliunits`, `Month`.
- Produces:

```ts
type TemplateBase = { line: string; text: string; label?: string }; // line: trimmed original; text: body after "#template", before ";"
export type Template =
  | (TemplateBase & { kind: "refill" })
  | (TemplateBase & { kind: "fixed"; amount: Milliunits })
  | (TemplateBase & { kind: "by"; amount: Milliunits; due: Month; repeatMonths: number | null });
export interface ParseIssue { line: string; message: string }
export function parseNote(note: string | null | undefined, currencySymbol?: string): { templates: Template[]; issues: ParseIssue[] };
export function targetName(t: Template): string; // label ?? text
```

Grammar for the body, which is matched case-insensitively after splitting off the label:
- `refill`
- `<amount>`
- `<amount> by <date> [repeat every [<n>] month(s)|year(s)]`. With no `n`, the interval is 1. Years are multiplied by 12, so `repeatMonths` = 12·n. Without the `repeat` clause, `repeatMonths` is `null`.

- [ ] **Step 1: Write the failing tests**

```ts
const UTIL = "#template refill; Last months spending\n#template 5000 by 2027-01 repeat every 1 year; Dues\n#template 100 by 2027-01 repeat every 3 months; Water";
const { templates, issues } = parseNote(UTIL);
expect(issues).toEqual([]);
expect(templates).toMatchObject([
  { kind: "refill", label: "Last months spending" },
  { kind: "by", amount: 5_000_000, due: parseMonth("2027-01"), repeatMonths: 12, label: "Dues", text: "5000 by 2027-01 repeat every 1 year" },
  { kind: "by", amount: 100_000, due: parseMonth("2027-01"), repeatMonths: 3, label: "Water" },
]);

test("parses CRLF, prose and mixed case", () => {
  const r = parseNote("Bills go here\r\n#TEMPLATE Refill\r\n\r\n  #template $50\r\n");
  expect(r.issues).toEqual([]);
  expect(r.templates.map(t => t.kind)).toEqual(["refill", "fixed"]);
});
expect(parseNote("#template 500 by 2025-03 repeat every year").templates[0]).toMatchObject({ repeatMonths: 12 });
expect(parseNote("#template 500 by 2025-03 repeat every 2 years").templates[0]).toMatchObject({ repeatMonths: 24 });
expect(parseNote("#template 500 by 2025-03 repeat every month").templates[0]).toMatchObject({ repeatMonths: 1 });
expect(parseNote("#template 500 by 2025-03-15").templates[0]).toMatchObject({ repeatMonths: null, due: parseMonth("2025-03") });
expect(parseNote("#template 12 ; Netflix; HD").templates[0]).toMatchObject({ kind: "fixed", amount: 12_000, label: "Netflix; HD" });
expect(parseNote("#template €12", "€").templates[0]).toMatchObject({ amount: 12_000 });
expect(parseNote(null)).toEqual({ templates: [], issues: [] });

const amb = parseNote("#template 5000 by 01-01-2027");
expect(amb.templates).toEqual([]);
expect(amb.issues[0].message).toMatch(/YYYY-MM/);
expect(amb.issues[0].message).toContain("2027-01");     // suggestion = year + first number
expect(parseNote("#template up to 150").issues[0].message).toMatch(/unsupported/i);
expect(parseNote("#template-4 50").issues[0].message).toMatch(/priorit/i);
expect(parseNote("#template 50 by 2027-01 repeat every 0 months").issues).toHaveLength(1);

const two = parseNote("#template refill\n#template refill; again");
expect(two.templates).toHaveLength(1);
expect(two.issues[0].message).toMatch(/only the first refill/i);
```

- [ ] **Step 2: Run `npx vitest run test/templates.test.ts`.** Expected: FAIL.
- [ ] **Step 3: Implement `parseNote` and `targetName`** in `src/templates.ts`. Split lines on `/\r?\n/`. A line that starts with `#template` and is immediately followed by something other than whitespace or end of line (for example `#template-4`) is an issue, never a template.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit:** `git add -A && git commit -m "feat: parse #template lines from category notes"`.

---

### Task 3: Last month's spending

**Files:**
- Create: `src/spending.ts`
- Test: `test/spending.test.ts`

**Interfaces:**
- Consumes: `Milliunits`, `Month`, `toYearMonth`.
- Produces:

```ts
export interface SubLine { categoryId: string | null; amount: Milliunits; memo: string | null; deleted: boolean }
export interface TxLine extends SubLine { date: string; subtransactions: SubLine[] } // date "YYYY-MM-DD"
export interface SpendingSummary { spent: Milliunits; excluded: Milliunits; basis: Milliunits; norefillCount: number }
export function summarizeSpending(txs: TxLine[], categoryId: string, month: Month): SpendingSummary;
```

Rules:
- `spent` is the negative of the sum over all matching lines, so it is net of refunds.
- `excluded` is the negative of the sum over matching lines tagged `#norefill`.
- `basis` is `max(0, spent − excluded)`.
- A line matches when its date is in `month` and neither it nor its parent is deleted. For a transaction with subtransactions, each subtransaction whose `categoryId` is the category matches. Its own memo or the parent's memo can carry `#norefill`.

- [ ] **Step 1: Write the failing test**

```ts
const NOV = parseMonth("2026-11")!;
const tx = (date: string, categoryId: string | null, amount: number, memo: string | null = null, extra: Partial<TxLine> = {}): TxLine =>
  ({ date, categoryId, amount, memo, deleted: false, subtransactions: [], ...extra });
const txs = [
  tx("2026-11-03", "U", -120_000, "Power"),
  tx("2026-11-20", "U", -92_000),
  tx("2026-11-25", "U", -100_000, "water #NoRefill"),
  tx("2026-12-01", "U", -50_000),                       // in M, ignored
  tx("2026-10-31", "U", -1_000),                        // before M−1, ignored
  tx("2026-11-10", "U", -999_000, null, { deleted: true }),
  tx("2026-11-12", null, -70_000, "Costco", { subtransactions: [
    { categoryId: "U", amount: -30_000, memo: null, deleted: false },
    { categoryId: "G", amount: -40_000, memo: null, deleted: false },
    { categoryId: "U", amount: -5_000, memo: null, deleted: true },
  ] }),
  tx("2026-11-15", "U", 10_000, "refund"),
  tx("2026-11-16", null, -8_000, "dues #norefill", { subtransactions: [{ categoryId: "U", amount: -8_000, memo: null, deleted: false }] }),
];
expect(summarizeSpending(txs, "U", NOV)).toEqual({ spent: 340_000, excluded: 108_000, basis: 232_000, norefillCount: 2 });
expect(summarizeSpending([tx("2026-11-02", "U", 5_000)], "U", NOV).basis).toBe(0);
expect(summarizeSpending(txs, "nobody", NOV)).toEqual({ spent: 0, excluded: 0, basis: 0, norefillCount: 0 });
```

- [ ] **Step 2: Run `npx vitest run test/spending.test.ts`.** Expected: FAIL.
- [ ] **Step 3: Implement `summarizeSpending`.** Match the month by comparing `date.slice(0, 7)` with `toYearMonth(month)`.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit:** `git add -A && git commit -m "feat: summarize last month's spending with #norefill"`.

---

### Task 4: Per-category calculation

**Files:**
- Create: `src/calculate.ts`
- Test: `test/calculate.test.ts`

**Interfaces:**
- Consumes: `Template`, `targetName`, `SpendingSummary`, `roundUpToUnit`, `Month`, `Milliunits`.
- Produces:

```ts
export interface Cycle { due: Month; remaining: number; length: number | null; elapsed: number } // non-repeating: length null, elapsed 0
export function byCycle(t: Extract<Template, { kind: "by" }>, month: Month): Cycle | null; // null = inactive (non-repeating, month > due)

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
  held: Milliunits;                 // fixed: 0
  cycle?: Cycle;                    // by only
  expectedReserved?: Milliunits;    // repeating by only
  inactive?: boolean;
}
export interface CategoryInput { name: string; month: Month; carryover: Milliunits; budgeted: Milliunits; templates: Template[]; spending: SpendingSummary; decimalDigits: number }
export interface CategoryResult { name: string; lines: LineResult[]; spending: SpendingSummary; total: Milliunits; budgeted: Milliunits; newBudgeted: Milliunits; increase: Milliunits; surplus: Milliunits; warnings: Warning[] }
export function calculateCategory(input: CategoryInput): CategoryResult;
```

- `lines` stay in note order. Allocation runs in the spec's order: repeating by, then refill, then non-repeating by, then fixed, then the saved-ahead surplus pass. See the spec section "Allocating carryover across templates".
- Repeating `due` = `D + L × ceil((M − D) / L)`. In the cycle containing M, `elapsed` = `L − remaining`, and `remaining` = `due − M + 1`.
- Every `need` goes through `roundUpToUnit(·, decimalDigits)`.
- Warnings:
  - `dueLastMonth`: `M − 1` is a due month (`(M − 1 − D) mod L == 0`, or equal to `D` for non-repeating) and `spending.norefillCount === 0`.
  - `datePassed`: inactive.
  - `paidEarly`: repeating only, when `expectedReserved > 0 && 2 × held < expectedReserved`; `short = expectedReserved − held`.
  - `refillWithFixed`: the category has both.

- [ ] **Step 1: Write the failing tests**

```ts
const M = (s: string) => parseMonth(s)!;
const [refill, dues, water] = parseNote(UTIL).templates;   // UTIL from Task 2
const spend = (basis: number, norefillCount = 0) => ({ spent: basis, excluded: 0, basis, norefillCount });
const calc = (o: Partial<CategoryInput>) =>
  calculateCategory({ name: "Utilities", month: M("2026-12"), carryover: 0, budgeted: 0, templates: [refill, dues, water], spending: spend(212_000), decimalDigits: 2, ...o });

test("byCycle", () => {
  expect(byCycle(dues as any, M("2026-12"))).toEqual({ due: M("2027-01"), remaining: 2, length: 12, elapsed: 10 });
  expect(byCycle(water as any, M("2026-12"))).toEqual({ due: M("2027-01"), remaining: 2, length: 3, elapsed: 1 });
  expect(byCycle(water as any, M("2027-01"))).toMatchObject({ remaining: 1, elapsed: 2 });
  expect(byCycle(water as any, M("2027-02"))).toMatchObject({ due: M("2027-04"), remaining: 3, elapsed: 0 });
  expect(byCycle(water as any, M("2026-10"))).toMatchObject({ due: M("2026-10"), remaining: 1, elapsed: 2 });
  const once = parseNote("#template 600 by 2027-02").templates[0] as any;
  expect(byCycle(once, M("2026-12"))).toEqual({ due: M("2027-02"), remaining: 3, length: null, elapsed: 0 });
  expect(byCycle(once, M("2027-03"))).toBeNull();
});

test("worked example from the spec", () => {
  const r = calc({ carryover: 4_400_000 });
  expect(r.lines.map(l => l.need)).toEqual([12_000, 416_670, 33_340]);
  expect(r.total).toBe(462_010);
  expect(r).toMatchObject({ newBudgeted: 462_010, increase: 462_010, warnings: [] });
});
test("never lowers, never double-assigns", () => {
  expect(calc({ carryover: 4_400_000, budgeted: 500_000 })).toMatchObject({ newBudgeted: 500_000, increase: 0 });
  expect(calc({ carryover: 4_400_000, budgeted: 100_000 })).toMatchObject({ newBudgeted: 462_010, increase: 362_010 });
});
test("money moved out: shortfall spread, paid-early warnings", () => {
  const r = calc({ carryover: 1_000_000 });
  expect(r.lines.map(l => l.need)).toEqual([212_000, 2_000_000, 50_000]);
  expect(r.warnings).toContainEqual({ kind: "paidEarly", category: "Utilities", target: "Dues", short: 3_166_666 });
  expect(r.warnings).toContainEqual({ kind: "paidEarly", category: "Utilities", target: "Water", short: 33_333 });
});
test("saved ahead lowers by-needs", () => {
  const r = calc({ carryover: 5_300_000 });
  expect(r.lines.map(l => l.need)).toEqual([0, 0, 6_000]);
  expect(r.lines[2].held).toBe(88_000);
  expect(r.surplus).toBe(0);
});
test("negative carryover", () => {
  expect(calc({ carryover: -50_000, templates: [refill] }).lines[0].need).toBe(212_000);
});
test("fixed ignores balance; refill+fixed warns", () => {
  const fixed = parseNote("#template 50").templates[0];
  const r = calc({ carryover: 1_000_000, templates: [refill, fixed] });
  expect(r.lines[1].need).toBe(50_000);
  expect(r.warnings).toContainEqual({ kind: "refillWithFixed", category: "Utilities" });
});
test("due last month without #norefill", () => {
  const r = calc({ month: M("2026-11"), carryover: 0, templates: [water] });
  expect(r.warnings).toContainEqual({ kind: "dueLastMonth", category: "Utilities", target: "Water", month: M("2026-10") });
  expect(calc({ month: M("2026-11"), templates: [water], spending: spend(0, 1) }).warnings.filter(w => w.kind === "dueLastMonth")).toEqual([]);
});
test("non-repeating: greedy after refill, inactive after due", () => {
  const once = parseNote("#template 600 by 2027-02").templates[0];
  const r = calc({ carryover: 300_000, templates: [refill, once] });
  expect(r.lines.map(l => [l.held, l.need])).toEqual([[212_000, 0], [88_000, 170_670]]);
  const late = parseNote("#template 600 by 2026-06; Couch").templates[0];
  const p = calc({ templates: [late] });
  expect(p.lines[0]).toMatchObject({ need: 0, inactive: true });
  expect(p.warnings).toContainEqual({ kind: "datePassed", category: "Utilities", target: "Couch", due: M("2026-06") });
});
test("due month finishes exactly", () => {
  expect(calc({ month: M("2027-01"), carryover: 66_666, templates: [water] }).lines[0]).toMatchObject({ held: 66_666, need: 33_340 });
});
```

- [ ] **Step 2: Run `npx vitest run test/calculate.test.ts`.** Expected: FAIL.
- [ ] **Step 3: Implement `byCycle` and `calculateCategory`** in `src/calculate.ts`.
- [ ] **Step 4: Run the tests.** Expected: PASS. If a worked-example number differs, re-check against the spec's rounding rules before changing a test value.
- [ ] **Step 5: Commit:** `git add -A && git commit -m "feat: allocate carryover across templates per category"`.

---

### Task 5: Run plan and preview rendering

**Files:**
- Create: `src/plan.ts`, `src/render.ts`
- Test: `test/plan.test.ts`, `test/render.test.ts`

**Interfaces:**
- Consumes: `parseNote`, `summarizeSpending`, `TxLine`, `calculateCategory`, `CategoryResult`, `Warning`, `formatMoney`, `CurrencyFormat`, `monthLabel`, `toYearMonth`.
- Produces:

```ts
// src/plan.ts
export interface MonthCategory { id: string; name: string; note: string | null; hidden: boolean; deleted: boolean; internal: boolean; budgeted: Milliunits; activity: Milliunits; balance: Milliunits }
export interface BudgetSnapshot { budgetName: string; month: Month; readyToAssign: Milliunits; currency: CurrencyFormat; categories: MonthCategory[]; transactions: TxLine[] }
export interface Change { categoryId: string; name: string; newBudgeted: Milliunits; increase: Milliunits }
export interface RunPlan { budgetName: string; month: Month; readyToAssign: Milliunits; currency: CurrencyFormat; categories: CategoryResult[]; changes: Change[]; totalIncrease: Milliunits; readyAfter: Milliunits; warnings: Warning[] }
export function buildRunPlan(s: BudgetSnapshot): RunPlan;

// src/render.ts
export function renderPreview(plan: RunPlan, opts: { color: boolean }): string;
export function renderWarning(w: Warning, fmt: CurrencyFormat): string;
```

- `buildRunPlan` skips categories that are hidden, deleted or internal.
- For every other category, `carryover` = `balance − budgeted − activity`.
- A category appears in `categories` only if it has at least one valid template. Parse issues become `parse` warnings even when no template on the note is valid.
- `warnings` is all category warnings in category order, followed by `overAssign` when `readyAfter < 0`.
- `readyAfter` is `readyToAssign − totalIncrease`.

Warning text, using `targetName` for `target` and `monthLabel`/`toYearMonth` for months:

| kind | text |
|---|---|
| dueLastMonth | `⚠ Water came due in Oct 2026, but no #norefill transaction was found in Utilities` |
| paidEarly | `⚠ Dues (Utilities) looks $3,166.67 short — was it paid early? Check the template date.` |
| datePassed | `⚠ Couch (Utilities): target date 2026-06 has passed` |
| refillWithFixed | `⚠ Utilities has both refill and a fixed amount — tag the fixed bill's transactions #norefill or refill will count it too` |
| parse | `⚠ BadNote: "#template up to 150" — <message>` |
| overAssign | `⚠ Ready to Assign would be -$362.01 after applying` (red when `color`) |

Preview layout follows the spec's illustrative block. The header and totals lines are fixed text. Each template row shows the category name (first row only), `targetName`, a detail string, and the need. The details:
- **refill:** `spent $212.00 (−$0.00 #norefill)`.
- **by:** `$4,166.67 held, 2 mo left`, or `inactive`.
- **fixed:** `fixed`.

Each category ends with a row `assigned $0.00 → $462.01` and `+$462.01`. Use `+$0.00` when nothing changes.

- [ ] **Step 1: Write the failing tests**

```ts
// test/plan.test.ts
const snap: BudgetSnapshot = {
  budgetName: "My Budget", month: M("2026-12"), readyToAssign: 1_240_000, currency: USD,
  categories: [
    { id: "U", name: "Utilities", note: UTIL, hidden: false, deleted: false, internal: false, budgeted: 0, activity: -15_000, balance: 4_385_000 },
    { id: "G", name: "Groceries", note: null, hidden: false, deleted: false, internal: false, budgeted: 0, activity: 0, balance: 0 },
    { id: "H", name: "Hidden", note: "#template 50", hidden: true, deleted: false, internal: false, budgeted: 0, activity: 0, balance: 0 },
    { id: "D", name: "Gone", note: "#template 50", hidden: false, deleted: true, internal: false, budgeted: 0, activity: 0, balance: 0 },
    { id: "B", name: "BadNote", note: "#template up to 150", hidden: false, deleted: false, internal: false, budgeted: 0, activity: 0, balance: 0 },
  ],
  transactions: [{ date: "2026-11-05", categoryId: "U", amount: -212_000, memo: null, deleted: false, subtransactions: [] }],
};
const plan = buildRunPlan(snap);
expect(plan.categories.map(c => c.name)).toEqual(["Utilities"]);
expect(plan.changes).toEqual([{ categoryId: "U", name: "Utilities", newBudgeted: 462_010, increase: 462_010 }]);
expect(plan).toMatchObject({ totalIncrease: 462_010, readyAfter: 777_990 });
expect(plan.warnings).toEqual([expect.objectContaining({ kind: "parse", category: "BadNote", line: "#template up to 150" })]);
expect(buildRunPlan({ ...snap, readyToAssign: 100_000 }).warnings).toContainEqual({ kind: "overAssign", readyAfter: -362_010 });

// test/render.test.ts
const out = renderPreview(plan, { color: false });
for (const s of ["Budget: My Budget · Month: Dec 2026 · Ready to Assign: $1,240.00", "Utilities", "$12.00", "$416.67", "$33.34",
                 "$4,166.67 held, 2 mo left", "spent $212.00", "Total to assign: $462.01 · Ready to Assign after: $777.99"])
  expect(out).toContain(s);
expect(out).not.toContain("\x1b[");
// one assertion per row of the warning-text table above, via renderWarning(w, USD)
expect(renderPreview(buildRunPlan({ ...snap, readyToAssign: 100_000 }), { color: true })).toContain("\x1b[31m⚠ Ready to Assign would be -$362.01 after applying");
```

- [ ] **Step 2: Run `npx vitest run test/plan.test.ts test/render.test.ts`.** Expected: FAIL.
- [ ] **Step 3: Implement `buildRunPlan`, `renderPreview` and `renderWarning`.** Pad columns with `padEnd`. No colour library is needed: raw `\x1b[31m…\x1b[0m` is enough.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit:** `git add -A && git commit -m "feat: build run plan and render preview"`.

---

### Task 6: YNAB gateway and token resolution

**Files:**
- Create: `src/ynab.ts`, `src/auth.ts`
- Test: `test/ynab.test.ts`, `test/auth.test.ts`

**Interfaces:**
- Consumes: `CurrencyFormat`, `TxLine`, `MonthCategory`, `Month`, `toIsoFirstDay`, `toIsoLastDay`.
- Produces:

```ts
// src/ynab.ts
export interface BudgetRef { id: string; name: string; currency: CurrencyFormat | null }
export interface YnabGateway {
  listBudgets(): Promise<{ budgets: BudgetRef[]; defaultId: string | null }>;
  getCurrency(budgetId: string): Promise<CurrencyFormat>;
  getMonth(budgetId: string, month: Month): Promise<{ readyToAssign: number; categories: MonthCategory[] }>;
  getTransactions(budgetId: string, month: Month): Promise<TxLine[]>;   // since first day, until last day of `month`
  setBudgeted(budgetId: string, month: Month, categoryId: string, budgeted: number): Promise<void>;
}
export function createYnabGateway(token: string): YnabGateway;
export function toCurrencyFormat(f: ynab.CurrencyFormat | null | undefined): CurrencyFormat; // null → USD
export function toTxLine(t: ynab.TransactionDetail): TxLine;
export function toMonthCategory(c: ynab.Category): MonthCategory;

// src/auth.ts
export interface AuthIO { env: Record<string, string | undefined>; isTTY: boolean; configPath: string; promptHidden(q: string): Promise<string>; confirm(q: string): Promise<boolean> }
export const defaultConfigPath: () => string; // ~/.config/ynab-targets/config.json
export async function resolveToken(io: AuthIO): Promise<string>; // throws Error("No YNAB token…") when none and !isTTY
```

- Gateway mappings: `getPlans()` returns `plans` and `default_plan` (giving `defaultId`). `getPlanMonth` supplies `to_be_budgeted` and `categories`. `getTransactions` returns transactions. `updateMonthCategory` sets `budgeted`.
- `resolveToken` looks in this order: `env.YNAB_TOKEN`, then `{ "token": "…" }` in `configPath`, then a hidden prompt when `isTTY`. After prompting, it asks `Save token to <configPath>? (y/N)`. On yes it creates the directory with `recursive` and writes the file with mode `0o600`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/ynab.test.ts: SDK-shaped fixtures, no network
expect(toCurrencyFormat({ iso_code: "EUR", example_format: "", decimal_digits: 2, decimal_separator: ",", symbol_first: false, group_separator: ".", currency_symbol: "€", display_symbol: true }))
  .toEqual({ decimalDigits: 2, decimalSeparator: ",", groupSeparator: ".", symbol: "€", symbolFirst: false, displaySymbol: true });
expect(toCurrencyFormat(null)).toEqual(USD);
expect(toTxLine({ id: "t", date: "2026-11-12", amount: -70_000, memo: "Costco", category_id: null, deleted: false,
  subtransactions: [{ id: "s", transaction_id: "t", amount: -30_000, memo: null, category_id: "U", deleted: false }] } as any))
  .toEqual({ date: "2026-11-12", categoryId: null, amount: -70_000, memo: "Costco", deleted: false,
             subtransactions: [{ categoryId: "U", amount: -30_000, memo: null, deleted: false }] });
expect(toMonthCategory({ id: "U", name: "Utilities", note: undefined, hidden: false, deleted: false, internal: false, budgeted: 1, activity: 2, balance: 3 } as any))
  .toEqual({ id: "U", name: "Utilities", note: null, hidden: false, deleted: false, internal: false, budgeted: 1, activity: 2, balance: 3 });

// test/auth.test.ts: temp dir via fs.mkdtemp(os.tmpdir())
// env wins: resolveToken({ env: { YNAB_TOKEN: "e" }, ... }) → "e", promptHidden never called
// config file { token: "c" } → "c"
// TTY, no env/config, prompt "p", confirm true → "p", file written, (stat.mode & 0o777) === 0o600
// TTY, confirm false → "p", no file
// !isTTY, nothing found → rejects /No YNAB token/
```

- [ ] **Step 2: Run `npx vitest run test/ynab.test.ts test/auth.test.ts`.** Expected: FAIL.
- [ ] **Step 3: Implement `src/ynab.ts` and `src/auth.ts`.** Before writing calls, check the method names against `node_modules/ynab/dist/apis/*.d.ts`.
- [ ] **Step 4: Run `npm test && npm run typecheck`.** Expected: PASS.
- [ ] **Step 5: Commit:** `git add -A && git commit -m "feat: YNAB gateway and token resolution"`.

---

### Task 7: Run flow (confirm, apply, exit codes)

**Files:**
- Create: `src/run.ts`
- Test: `test/run.test.ts` (with a `FakeGateway` class in the test file)

**Interfaces:**
- Consumes: `YnabGateway`, `BudgetRef`, `buildRunPlan`, `renderPreview`, `renderWarning`, `monthFromDate`, `Month`.
- Produces:

```ts
export interface RunOptions { budget?: string; month?: Month; dryRun: boolean; yes: boolean }
export interface RunIO { out(s: string): void; err(s: string): void; isTTY: boolean; color: boolean; now(): Date; confirm(q: string): Promise<boolean> }
export async function resolveBudget(g: YnabGateway, flag?: string): Promise<{ id: string; name: string; currency: CurrencyFormat }>;
export async function run(opts: RunOptions, g: YnabGateway, io: RunIO): Promise<number>; // exit code
```

**`resolveBudget`** picks the budget in this order:
1. With `flag`: match on `id` or a case-insensitive `name`. No match throws `Budget "<flag>" not found. Available: A, B`.
2. Without a flag: the default plan.
3. Then the only budget, if there is exactly one.
4. Otherwise `{ id: "last-used", name: "last-used budget" }`.

When `BudgetRef.currency` is null, the currency comes from `getCurrency(id)`.

**`run` flow:** resolve month M (`opts.month ?? monthFromDate(io.now())`) → load month M and the transactions for M−1 → `buildRunPlan` → `io.out(renderPreview(…))`. It then branches on the spec's apply table:

| Situation | Behaviour |
|---|---|
| No changes | print `Nothing to change.`, return 0 |
| `dryRun` | return 0 |
| `yes` and `readyAfter < 0` | `err("Refusing to apply: Ready to Assign would go negative. Run interactively to override.")`, return 1, no writes |
| `yes` | apply |
| `!isTTY` | print `Preview only (not a terminal). Re-run with --yes to apply.`, return 0 |
| otherwise | `confirm("Apply? (y/N)")`; no → print `Nothing applied.`, return 0 |

**Apply:** call `setBudgeted` for each change and print `✓ Utilities → $462.01` or `✗ Utilities: <error message>`. A failure doesn't stop the remaining writes. Return 1 if any write failed, otherwise 0.

- [ ] **Step 1: Write the failing tests**

`FakeGateway` holds the Task 5 `snap` categories and transactions. `setBudgeted` records calls, raises the category's `budgeted` and `balance` by the same delta, and can be set to throw for a chosen id. `io.now` is `new Date(2026, 11, 3)` (Dec 2026).

```ts
test("interactive yes applies", async () => { /* confirm → true */ expect(code).toBe(0); expect(g.calls).toEqual([["U", 462_010]]); expect(out).toContain("✓ Utilities → $462.01"); });
test("interactive no applies nothing", ...);                     // calls [], out contains "Nothing applied."
test("dry run never writes", ...);                                 // dryRun: true → 0, calls [], confirm never called
test("non-TTY without --yes previews only", ...);                  // isTTY false → 0, calls [], "Re-run with --yes"
test("--yes applies without prompting", ...);                      // confirm never called, calls [["U", 462_010]]
test("--yes refuses over-assign", ...);                            // readyToAssign 100_000 → 1, calls [], err contains "Refusing to apply"
test("interactive over-assign can still be confirmed", ...);       // readyToAssign 100_000, confirm → true → 0, calls length 1
test("second run is a no-op", ...);                                // run twice with yes on the same fake → 2nd prints "Nothing to change.", calls length 1
test("failed write continues and exits 1", ...);                   // two changing categories, first throws → both attempted, code 1, "✗"
test("--month uses previous month's transactions", ...);           // month Jan 2027 → g.getTransactions called with Dec 2026
test("resolveBudget", ...);                                        // default plan; single plan; last-used fallback; name match case-insensitive; not-found message lists names
```

- [ ] **Step 2: Run `npx vitest run test/run.test.ts`.** Expected: FAIL.
- [ ] **Step 3: Implement `resolveBudget` and `run`** in `src/run.ts`.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit:** `git add -A && git commit -m "feat: run flow with confirm, --yes and --dry-run"`.

---

### Task 8: CLI entry, README, install-from-git check

**Files:**
- Create: `src/cli.ts`, `README.md`
- Test: `test/cli.test.ts`

**Interfaces:**
- Consumes: `run`, `RunOptions`, `resolveToken`, `defaultConfigPath`, `createYnabGateway`, `parseMonth`.
- Produces: `parseCliArgs(argv: string[]): RunOptions | { help: true } | { error: string }` (exported for tests); `main()` runs when the file is the entry point.

**Flags:** `--budget <name|id>`, `--month <YYYY-MM>`, `--dry-run`, `--yes`, `-h`/`--help`.
- An invalid `--month` gives `{ error: 'Invalid --month "<v>": use YYYY-MM' }`.
- An unknown flag gives a `parseArgs` error message.

**`main()` wiring:**
- `isTTY` = `process.stdin.isTTY && process.stdout.isTTY`.
- `color` = `isTTY && !process.env.NO_COLOR`.
- `confirm` and `promptHidden` use `node:readline/promises`, and `promptHidden` mutes echo.
- Any thrown error prints `Error: <message>` to stderr and exits 1.

- [ ] **Step 1: Write the failing test**

```ts
expect(parseCliArgs([])).toEqual({ dryRun: false, yes: false });
expect(parseCliArgs(["--budget", "Home", "--month", "2027-01", "--yes"])).toEqual({ budget: "Home", month: parseMonth("2027-01"), dryRun: false, yes: true });
expect(parseCliArgs(["--dry-run"])).toMatchObject({ dryRun: true });
expect(parseCliArgs(["--help"])).toEqual({ help: true });
expect(parseCliArgs(["--month", "01-2027"])).toEqual({ error: 'Invalid --month "01-2027": use YYYY-MM' });
expect(parseCliArgs(["--bogus"])).toHaveProperty("error");
```

- [ ] **Step 2: Run `npx vitest run test/cli.test.ts`.** Expected: FAIL.
- [ ] **Step 3: Implement `src/cli.ts`.** Keep the shebang on line 1. Help text lists the four flags and the `YNAB_TOKEN` env var.
- [ ] **Step 4: Write `README.md`.** Cover:
  - install/run (`npx github:<owner>/ynab-targets`)
  - getting a personal access token
  - the note syntax, with the Utilities example
  - `#norefill`
  - a by-date means the month the bill is paid in
  - the flags and the apply/exit-code table
  - the v1 non-goals
  - the note that amounts use `.` as the decimal separator
- [ ] **Step 5: Run the tests, then verify install-from-git packaging works.**

```bash
npm test && npm run typecheck
rm -rf dist && npm pack            # runs prepare → builds dist
tar tzf ynab-targets-*.tgz | grep -x 'package/dist/cli.js'
npx --yes ./ynab-targets-*.tgz --help
YNAB_TOKEN= npx --yes ./ynab-targets-*.tgz --dry-run < /dev/null; echo "exit=$?"
rm ynab-targets-*.tgz
```

Expected:
- the tests pass
- the tarball lists `package/dist/cli.js`
- `--help` prints usage
- the last run prints `Error: No YNAB token…` with `exit=1`
- [ ] **Step 6: Commit:** `git add -A && git commit -m "feat: CLI entry point and README"`.

- [ ] **Step 7 (needs the user): live smoke test.** Ask the user to run `YNAB_TOKEN=… node dist/cli.js --dry-run` against their real budget. Check that the Utilities preview matches what they expect before any `--yes` run.
