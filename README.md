# ynab-targets

Several targets per YNAB category, written as `#template` lines in the category's **Notes**, in the style of [Actual Budget's goal templates](https://actualbudget.org/docs/experimental/goal-templates/). YNAB only allows one target per category; this tool reads your notes, works out what to assign this month, shows you a preview, and assigns it when you confirm.

## Run it

```sh
npx github:JordanSinko/ynab-targets            # preview, then asks "Apply? (y/N)"
npx github:JordanSinko/ynab-targets --dry-run  # preview only
```

Requires Node 22+. The first run takes a few seconds while npm builds it.

### Token

Create a personal access token in YNAB: **Account Settings → Developer Settings → New Token**. Then either:

- set `YNAB_TOKEN=<token>`, or
- just run the tool. It prompts for the token (input hidden) and offers to save it to `~/.config/ynab-targets/config.json` (readable only by you).

## Note syntax

Put one template per line anywhere in a category's note. Other text in the note is ignored.

```
#template refill; Last months spending
#template 5000 by 2027-01 repeat every 1 year; Dues
#template 100 by 2027-01 repeat every 3 months; Water
```

| Template | Meaning |
|---|---|
| `#template refill` | Top the category up to what you spent in it last month. |
| `#template 50` | Assign 50 every month, regardless of balance. |
| `#template 600 by 2027-02` | Save 600 by Feb 2027, spread over the months left. |
| `#template 5000 by 2027-01 repeat every 1 year` | Save 5000 for a bill paid every January, then start again. |
| `… repeat every 3 months` / `repeat every month` / `repeat every 2 years` | Other intervals. |

- **Labels:** anything after `;` is a label shown in the preview.
- **Dates:** use `YYYY-MM` or `YYYY-MM-DD`. The date is the **month you pay the bill in**: the target is fully funded by that month. A bill due on January 1 that you pay in late December is `by 2026-12`. `01-01-2027`-style dates are rejected because the day and month order is ambiguous.
- **Repeating dates:** the date is the **next** due month. Months before it save toward that date; earlier due months are not inferred. After you pay, move the date to the next payment (for example `by 2028-01` after paying in December 2026).
- **Amounts:** `5000`, `$5,000.00` or `99.5`. Use `.` as the decimal separator and `,` for thousands.
- **Several templates in one category:** they add up. Only one `refill` per category is used.

### `#norefill`

Refill looks at last month's spending in the category. Tag a transaction's memo with `#norefill` (any case) to leave it out. Use it for the dues or water payment itself, or for any one-off you don't want refilled. Each line of a split transaction can be tagged separately.

If a savings target came due last month and no transaction in that category has `#norefill`, the preview warns you.

### How one balance is shared

The tool keeps no state between runs. Each run derives everything from YNAB:

1. Each repeating savings target is assumed to hold its share so far. For example, 10 months into a 12-month cycle for 5000, it holds about 4166.67.
2. Refill gets what's left, up to last month's spending.
3. One-time `by` targets take what's left after that.
4. Fixed amounts are always assigned in full.
5. Any extra goes to savings targets that are still short, so saving ahead lowers later months.

If a repeating target holds less than half of its expected share, the preview asks whether it was paid early. That usually means the template date is wrong. If the next payment is more than one cycle away, move the date forward; the tool will save toward that date and will not treat earlier months as already due.

## Options

| Flag | Meaning |
|---|---|
| `--budget <name\|id>` | Budget to use. Defaults to your only budget (or YNAB's default one). With several budgets you must choose one, so the tool never writes to the wrong one (for example an archived Fresh Start copy). |
| `--month <YYYY-MM>` | Month to assign. Defaults to the current month. "Last month" follows it. |
| `--dry-run` | Preview only. |
| `--yes` | Apply without asking, for scripts and schedules. |

What happens when you run it:

| Situation | Result |
|---|---|
| Terminal, no flags | Preview, then `Apply? (y/N)` |
| `--dry-run` | Preview only, exit 0 |
| Not a terminal, no `--yes` | Preview only, exit 0 |
| `--yes` | Applies, exit 0 |
| `--yes` and Ready to Assign would go negative | Applies nothing, exit 1 |
| Interactive and Ready to Assign would go negative | Red warning; you can still confirm |
| Nothing to change | Says so, exit 0 |
| A write fails | The others still run; exit 1 |

Re-running in the same month is safe. The tool only ever **raises** a category's assigned amount to what its templates need. It never lowers an amount you assigned yourself, and it never adds the same money twice. If you change an amount in YNAB while the `Apply?` prompt is waiting, the tool checks again before writing and skips any category you've already raised.

## Not supported (yet)

`up to` caps, `average`, `copy`, percent-of-income, `remainder`, priorities (`#template-N`), `#goal`, schedules, and per-week/per-day amounts. The tool also ignores YNAB's native targets. If a category has one, YNAB keeps showing its own indicator.

## Development

```sh
npm install
npm test
npm run typecheck
npm run build && node dist/cli.js --help
```
