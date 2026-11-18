#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { defaultConfigPath, resolveToken } from "./auth.js";
import { parseMonth } from "./month.js";
import { errorMessage, run, type RunOptions } from "./run.js";
import { createYnabGateway } from "./ynab.js";

const HELP = `ynab-targets — apply #template targets from YNAB category notes

Usage: npx github:JordanSinko/ynab-targets [options]

Options:
  --budget <name|id>   budget to use (required if you have several budgets)
  --month <YYYY-MM>    month to assign (default: current month)
  --dry-run            preview only, never apply
  --yes                apply without prompting (refuses if Ready to Assign would go negative)
  -h, --help           show this help

Auth: set YNAB_TOKEN to a personal access token, or you'll be prompted (and can save it).`;

export function parseCliArgs(argv: string[]): RunOptions | { help: true } | { error: string } {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        budget: { type: "string" },
        month: { type: "string" },
        "dry-run": { type: "boolean", default: false },
        yes: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    }));
  } catch (e) {
    return { error: errorMessage(e) };
  }
  if (values.help) return { help: true };

  const opts: RunOptions = { dryRun: values["dry-run"], yes: values.yes };
  if (values.budget !== undefined) opts.budget = values.budget;
  if (values.month !== undefined) {
    const month = /^\d{4}-\d{2}$/.test(values.month) ? parseMonth(values.month) : null;
    if (month === null) return { error: `Invalid --month "${values.month}": use YYYY-MM` };
    opts.month = month;
  }
  return opts;
}

async function ask(question: string, hidden = false): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) process.stdout.write(chunk);
      cb();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  try {
    const answer = rl.question(question);
    muted = hidden;
    return await answer;
  } finally {
    rl.close();
    if (hidden) process.stdout.write("\n");
  }
}

const confirm = async (q: string) => /^y(es)?$/i.test((await ask(q)).trim());

export async function main(argv: string[]): Promise<number> {
  const parsed = parseCliArgs(argv);
  if ("help" in parsed) {
    console.log(HELP);
    return 0;
  }
  if ("error" in parsed) {
    console.error(`Error: ${parsed.error}\n\n${HELP}`);
    return 1;
  }

  const isTTY = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const token = await resolveToken({
    env: process.env,
    isTTY,
    configPath: defaultConfigPath(),
    promptHidden: (q) => ask(q, true),
    confirm,
  });

  return run(parsed, createYnabGateway(token), {
    out: (s) => console.log(s),
    err: (s) => console.error(s),
    isTTY,
    color: isTTY && !process.env.NO_COLOR,
    now: () => new Date(),
    confirm,
  });
}

const isEntry = (() => {
  try {
    return process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isEntry) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(`Error: ${errorMessage(e)}`);
      process.exit(1);
    },
  );
}
