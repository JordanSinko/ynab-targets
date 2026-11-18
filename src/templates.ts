import { parseAmount, type Milliunits } from "./money.js";
import { parseMonth, type Month } from "./month.js";

type TemplateBase = {
  /** The trimmed original note line. */
  line: string;
  /** The template body: after "#template", before the label. */
  text: string;
  label?: string;
};

export type Template =
  | (TemplateBase & { kind: "refill" })
  | (TemplateBase & { kind: "fixed"; amount: Milliunits })
  | (TemplateBase & { kind: "by"; amount: Milliunits; due: Month; repeatMonths: number | null });

export interface ParseIssue {
  line: string;
  message: string;
}

const PREFIX_RE = /^#template(?=\s|$)/i;
const BY_RE = /^(\S+)\s+by\s+(\S+)(?:\s+(.*))?$/i;
const REPEAT_RE = /^repeat\s+every(?:\s+(\d+))?\s+(months?|years?)$/i;
const AMBIGUOUS_DATE_RE = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/;

export function targetName(t: Template): string {
  return t.label ?? t.text;
}

export function parseNote(
  note: string | null | undefined,
  currencySymbol?: string,
): { templates: Template[]; issues: ParseIssue[] } {
  const templates: Template[] = [];
  const issues: ParseIssue[] = [];
  if (!note) return { templates, issues };

  for (const raw of note.split(/\r?\n/)) {
    const line = raw.trim();
    if (!/^#template/i.test(line)) continue;

    if (!PREFIX_RE.test(line)) {
      const message = /^#template-\d/i.test(line)
        ? "Template priorities (#template-N) aren't supported"
        : "Unsupported template";
      issues.push({ line, message });
      continue;
    }

    const rest = line.replace(PREFIX_RE, "");
    const semi = rest.indexOf(";");
    const text = (semi === -1 ? rest : rest.slice(0, semi)).trim();
    const label = semi === -1 ? undefined : rest.slice(semi + 1).trim() || undefined;
    const base: TemplateBase = { line, text, ...(label !== undefined ? { label } : {}) };

    const result = parseBody(text, currencySymbol);
    if ("message" in result) {
      issues.push({ line, message: result.message });
      continue;
    }
    const template = { ...base, ...result } as Template;
    if (template.kind === "refill" && templates.some((t) => t.kind === "refill")) {
      issues.push({ line, message: "Only the first refill template in a category is used" });
      continue;
    }
    templates.push(template);
  }
  return { templates, issues };
}

type Body =
  | { kind: "refill" }
  | { kind: "fixed"; amount: Milliunits }
  | { kind: "by"; amount: Milliunits; due: Month; repeatMonths: number | null }
  | { message: string };

function parseBody(text: string, currencySymbol?: string): Body {
  if (/^refill$/i.test(text)) return { kind: "refill" };

  const fixed = parseAmount(text, currencySymbol);
  if (fixed !== null) return { kind: "fixed", amount: fixed };

  const by = BY_RE.exec(text);
  if (!by) return { message: `Unsupported template "${text}"` };

  const amount = parseAmount(by[1]!, currencySymbol);
  if (amount === null) return { message: `Invalid amount "${by[1]}"` };

  const dateText = by[2]!;
  const due = parseMonth(dateText);
  if (due === null) {
    const amb = AMBIGUOUS_DATE_RE.exec(dateText);
    const hint = amb ? `${amb[3]}-${amb[1]!.padStart(2, "0")}` : "2027-01";
    return { message: `Date "${dateText}" isn't YYYY-MM; write it as YYYY-MM (e.g. ${hint})` };
  }

  if (by[3] === undefined) return { kind: "by", amount, due, repeatMonths: null };

  const rep = REPEAT_RE.exec(by[3].trim());
  if (!rep) return { message: `Unsupported repeat "${by[3].trim()}"; use "repeat every N months" or "repeat every N years"` };
  const n = rep[1] === undefined ? 1 : Number(rep[1]);
  if (n < 1) return { message: "Repeat interval must be at least 1" };
  const repeatMonths = /^year/i.test(rep[2]!) ? n * 12 : n;
  return { kind: "by", amount, due, repeatMonths };
}
