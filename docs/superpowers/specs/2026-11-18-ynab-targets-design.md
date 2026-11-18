# ynab-targets — design

Date: 2026-11-18
Status: approved 2026-11-18

## Intent

YNAB allows **one target per category**. Real categories often need several: a
"Utilities" category covers monthly bills that vary *and* a yearly dues payment
*and* a quarterly water bill. Actual Budget solves this with `#template` lines in
category notes ([goal templates](https://actualbudget.org/docs/experimental/goal-templates/)).

`ynab-targets` brings that to YNAB: a TypeScript/Node CLI, hosted on GitHub and
run with `npx`, that reads `#template` lines from each category's **Notes**,
computes how much to assign this month, previews it, and (on confirmation)
assigns it through the YNAB API.

The motivating example (the user's Utilities category note):

```
#template refill; Last months spending
#template 5000 by 2027-01 repeat every 1 year; Dues
#template 100 by 2027-01 repeat every 3 months; Water
```

## Goals

- Multiple templates per category, combined against the category's single balance.
- Three template types (v1):
  - **refill** — top the category up to what was spent last month.
  - **by / repeat** — save `A` by a due month, optionally repeating every N months/years.
  - **fixed** — assign a flat amount every month (`#template 50`).
- `#norefill` memo tag on transactions to exclude them from refill's "last month's spending".
- Preview first; nothing changes without confirmation (or `--yes`).
- Idempotent: re-running in the same month never adds money twice, never lowers
  an amount the user assigned themselves.
- Stateless: everything is derived from YNAB data + note text on each run.

## Non-goals (v1)

- Other Actual templates: `up to` caps, `average`, `copy`, percent-of-income,
  `remainder`, priorities (`#template-N`), `#goal`, schedules, per-week/per-day.
- Reading or changing YNAB's native targets. A category may still have a native
  YNAB target; the tool ignores it (YNAB will keep showing its own indicator).
- Publishing to npm, a web UI, or any stored state beyond an optional saved token.

## Anti-goals (failure even if it "works")

- Silently over-assigning (pushing Ready to Assign negative) in an unattended run.
- Lowering an assigned amount the user set by hand.
- Double-assigning when run twice in a month.
- One malformed note line blocking the whole run.
- Refilling a big one-off bill (e.g. the $5,000 dues) back into the category the
  following month.

## Constraints

- YNAB API v1 via the official `ynab` npm SDK. Auth with a personal access token.
  Rate limit is 200 requests/hour per token; a run should use a handful of calls
  plus one PATCH per changed category.
- YNAB amounts are **milliunits** (integers, 1000 = 1 unit). All math is in
  integer milliunits. Rounding and display follow the budget's
  `currency_format` (`decimal_digits`, symbol, separators), so cents for USD
  and whole units for e.g. JPY. *(My call.)* The note parser accepts the
  budget's currency symbol as well as `$`.
- Distribution: `npx github:<owner>/ynab-targets`. A `prepare` script compiles
  TypeScript on install (npm installs devDependencies for git installs to run
  `prepare`). No committed `dist/`.
- Node ≥ 20, ESM.

## Approaches considered

Code structure is the same in every option: a pure calculation core (parse note
lines → compute per-template amounts; no I/O, unit-tested with fixed dates), a
thin YNAB adapter, and a CLI/rendering layer on top. The choice was how `npx`
gets the code:

| Option | Trade-off |
|---|---|
| **A. Run from GitHub, built on install (`prepare`)** — **chosen** | Push to GitHub and it's live; no publish step, nothing built committed. First run is a few seconds slower while it compiles. |
| B. Publish to npm | Shorter command, faster start; needs a publish step per release and a free package name. |
| C. GitHub with committed `dist/` | Fast, no build; built output can drift from source unless CI rebuilds. |

The user picked A: it matches "host on GitHub, run with npx" with nothing extra
to maintain. Moving to B later is a small change.

## Note syntax

Only lines that begin with `#template` (after trimming whitespace) are read;
everything else in the note is ignored. Keywords are case-insensitive. Text
after the first `;` is a **label**, shown in output only.

```
#template refill                                   [; label]
#template <amount>                                 [; label]
#template <amount> by <date> [repeat every [<n>] month(s)|year(s)]  [; label]
```

- `<amount>`: positive number, optional `$` and thousands commas, up to 2
  decimals (`5000`, `$5,000.00`, `99.5`).
- `<date>`: `YYYY-MM` or `YYYY-MM-DD`; only the month matters. It is the
  **month the bill is paid in** (decided by the user): the target must be fully
  funded by that month's assignment, and the payment lands sometime in that
  month. A bill due Jan 1 but paid in late December is written `by YYYY-12`.
  `01-01-2027`-style dates are rejected with a warning suggesting `2027-01`
  (ambiguous day/month order). *(My call; the user's original example used
  `01-01-2027`.)*
- `repeat every year` means every 1 year; `repeat every 3 months` etc.
- A line that fails to parse → warning naming the category and line; the line
  is skipped; the rest of the category's templates still run.
- More than one `refill` in a category → warning; only the first is used.
  Multiple `fixed` and `by` lines are allowed and add up.

## Calculation

Terms, for budget month **M** (default: current local month) and category **c**:

- From `GET /budgets/{b}/months/{M}` (category entry): `budgeted` (assigned in
  M), `activity` (M), `balance` (end of M so far).
- **carryover** = `balance − budgeted − activity`: the money the category
  started M with, as YNAB actually computed it (including its own handling of
  overspending). All "needed" math works off carryover so that spending or
  assigning earlier in M doesn't change the answer.

### by / repeat template (`A` by due month `D`, cycle length `L` months)

- `L` = N for "every N months", 12·N for "every N years". No repeat → single
  cycle ending at `D`.
- Due months are `D + k·L` for integer k (including earlier ones). Let `Dn` be
  the first due month ≥ M. A cycle is the `L` months ending at a due month,
  so the cycle containing M starts at `Dn − L + 1`.
  - Non-repeating: there is no cycle start to derive an expected reservation
    from, so it claims greedily instead (see allocation step 3). If M > D it is
    **inactive** (contributes 0, claims nothing, warns "target date has passed").
- `elapsed` = months of the cycle before M = `M − cycleStart`.
  `remaining` = months from M to `Dn` inclusive = `Dn − M + 1`.
- **expected reserved** = `A × elapsed / L`: how much of carryover is
  presumed to already belong to this target.
- Worked example (Dues, 5000 by 2027-01 yearly, M = Dec 2026): cycle
  Feb 2026–Jan 2027, elapsed 10, remaining 2, expected reserved $4,166.67.

### Allocating carryover across templates

Carryover is one pool; templates claim from it in this order:

1. **Repeating by** templates, in note order:
   `held = min(expectedReserved, max(pool, 0))`; `pool −= held`;
   `need = (A − held) / remaining`, rounded **up** to the cent (in the final
   month of a cycle, exactly `A − held`). If the user moved money out, `held`
   is lower and the shortfall is spread over the months left (self-correcting,
   like Actual).
   *(Note-order priority when carryover is short is my call.)*
2. **refill**: `basis` = last month's spending (below).
   `held = min(basis, max(pool, 0))`; `pool −= held`; `need = basis − held`.
3. **Non-repeating by** templates, in note order: claim greedily from what's
   left — `held = min(A, max(pool, 0))`; `pool −= held`;
   `need = (A − held) / remaining`, rounded up to the cent. This is Actual's
   "subtract the balance, spread over the remaining months", applied to the
   leftover pool so it never starves refill.
4. **fixed**: `need = amount`, regardless of balance (matches Actual's plain
   `#template N`).
5. **Saved-ahead surplus**: any pool still left is offered back to the by
   templates that still have a need, in note order (repeating first, then
   non-repeating). Each takes up to `A − held` (its remaining gap), and its
   `need` is recomputed from the new `held`. Saving ahead therefore lowers
   later months' needs, as in Actual ("extra deposits lower them").
   *(My call.)* Whatever is still left over is surplus and stays in the category.

Category total **N** = sum of needs. New assigned for M =
**max(current `budgeted`, N)**. Only categories where that's greater than
current `budgeted` are written.

Worked example (Utilities, M = Dec 2026, carryover $4,400, Nov spending $212
of which $0 tagged `#norefill`):

| Template | Calc | Need |
|---|---|---|
| Dues 5000 by 2027-01 yearly | held 4,166.67 of 5,000, 2 months left | $416.67 |
| Water 100 by 2027-01 every 3 months | cycle Nov–Jan, elapsed 1, held 33.33, 2 left | $33.34 |
| refill | pool after reservations 4,400 − 4,200 = 200; basis 212 | $12.00 |
| **Total** | | **$462.01** |

### Last month's spending (refill basis)

- Fetch `GET /budgets/{b}/transactions?since_date=<first of M−1>` once for all
  categories; keep transactions dated within M−1 (date strings compared as
  `YYYY-MM`). Skip deleted.
- For split transactions, use each subtransaction whose `category_id` is c
  (with the subtransaction's memo; also honour `#norefill` on the parent memo).
  For non-split, use the transaction if its `category_id` is c.
- Exclude any whose memo contains `#norefill` (case-insensitive).
- `basis = max(0, −sum(amounts))` — net of refunds/inflows.

### Warnings

- Parse failures (per line).
- A by-template with `Dn_previous == M − 1` (it came due last month) and no
  `#norefill` transaction in c during M−1: "Water came due in Nov, but no
  #norefill transaction was found in Utilities" (for example, in a Nov 2026
  run, Water last came due in Oct).
- Non-repeating target whose date has passed.
- **Looks paid early**: a by template whose `held` (after the surplus pass) is
  below half of its `expectedReserved`: "Dues looks $4,500 short — was it paid
  early? Check the template date." The need is still computed normally; the
  warning is there so the user catches it before confirming. *(Threshold is my call.)*
- Ready to Assign would go negative after applying.
- The category has both `refill` and `fixed`: spending covered by the fixed
  amount is also counted in refill's basis, so it is double-assigned unless
  those transactions are tagged `#norefill`. *(Warn only; my call.)*

## CLI

```
npx github:<owner>/ynab-targets [options]

  --budget <name|id>   default: last-used
  --month <YYYY-MM>    default: current local month ("last month" follows it)
  --dry-run            preview only, never apply
  --yes                apply without prompting
```

Flow: authenticate → load budget, month M, M's categories, M−1 transactions →
parse notes for every non-hidden, non-deleted category with at least one
`#template` line → compute → print preview → apply.

Preview (illustrative layout):

```
Budget: My Budget · Month: Dec 2026 · Ready to Assign: $1,240.00

Category    Template                          Detail                          Need
Utilities   refill · Last months spending     spent $212 (−$0 #norefill)     $12.00
            5000 by 2027-01 yearly · Dues     $4,166.67 held, 2 mo left     $416.67
            100 by 2027-01 /3mo · Water       $33.33 held, 2 mo left         $33.34
            assigned $0.00 → $462.01                                 +$462.01
⚠ …warnings…

Total to assign: $462.01 · Ready to Assign after: $777.99
Apply? (y/N)
```

Apply behaviour:

| Situation | Behaviour |
|---|---|
| TTY, no flags | preview, prompt `y/N` |
| `--dry-run` | preview, exit 0 |
| not a TTY, no `--yes` | preview only, exit 0 |
| `--yes` | apply without prompt |
| `--yes` and Ready to Assign would go negative | apply nothing, exit 1 |
| interactive and RTA would go negative | red warning; user may still confirm |
| nothing to change | say so, exit 0 |

Writes: `PATCH /budgets/{b}/months/{M}/categories/{c}` with the new `budgeted`
per changed category. Print each result; on a failed PATCH, report it, continue
with the rest, exit 1 at the end.

Exit codes: 0 success (warnings allowed); 1 fatal error, refused `--yes`, or any
failed write.

## Auth

- `YNAB_TOKEN` env var, if set.
- Otherwise, in a TTY, prompt (hidden input) and offer to save it to
  `~/.config/ynab-targets/config.json` with mode 0600; read from there next time.
  *(Saving is my call.)*
- No TTY and no token → error, exit 1.

## Decided by the user

- Refill means "up to last month's spending" (net of what's still in the pool), not "assign X again".
- Multiple templates per category.
- `#norefill` memo tag to exclude one-off/non-monthly bills from refill.
- The by-date is the month the bill is paid in.
- Run by hand monthly, interactive by default, plus a non-interactive `--yes` mode.
- Distribution: run from GitHub, built on install.

## Calls I made (correctable)

- `;` starts a label; `YYYY-MM[-DD]` dates only.
- Stateless "expected reserved" model for splitting one balance across templates.
- Order: repeating by (note order) → refill → non-repeating by → fixed →
  saved-ahead surplus back to by templates.
- Warn when `refill` and `fixed` share a category.
- Currency handling follows the budget's `currency_format`.
- Idempotence via carryover + `max(current, needed)`; never lowers.
- `--yes` refuses to over-assign; interactive allows it with a warning.
- Include plain fixed `#template N`.
- Offer to save the token locally.

## Left to the builder

- Arg parsing (`node:util` `parseArgs` is enough), table/colour rendering, prompt library.
- Test framework (vitest suggested); test the calculation core with fixed months and fixtures.
- Repo layout, README with note syntax and examples, `.gitignore`, licence.
- Exact preview wording/columns, as long as each template's detail line shows
  how its need was derived.
