import { expect, test } from "vitest";
import { USD } from "../src/money.js";
import { parseMonth } from "../src/month.js";
import { buildRunPlan } from "../src/plan.js";
import { renderPreview, renderWarning } from "../src/render.js";
import { snap } from "./fixtures.js";

const M = (s: string) => parseMonth(s)!;

test("preview shows header, per-template rows and totals", () => {
  const out = renderPreview(buildRunPlan(snap()), { color: false });
  for (const s of [
    "Budget: My Budget · Month: Dec 2026 · Ready to Assign: $1,240.00",
    "Utilities", "$12.00", "$416.67", "$33.34",
    "$4,166.67 held, 2 mo left", "spent $212.00 (−$0.00 #norefill)",
    "assigned $0.00 → $462.01", "+$462.01",
    "Total to assign: $462.01 · Ready to Assign after: $777.99",
  ]) expect(out).toContain(s);
  expect(out).not.toContain("\x1b[");
});

test("warning texts", () => {
  const w = (x: Parameters<typeof renderWarning>[0]) => renderWarning(x, USD);
  expect(w({ kind: "dueLastMonth", category: "Utilities", target: "Water", month: M("2026-10") }))
    .toBe("⚠ Water came due in Oct 2026, but no #norefill transaction was found in Utilities");
  expect(w({ kind: "paidEarly", category: "Utilities", target: "Dues", short: 3_166_666 }))
    .toBe("⚠ Dues (Utilities) looks $3,166.67 short — was it paid early? Check the template date.");
  expect(w({ kind: "datePassed", category: "Utilities", target: "Couch", due: M("2026-06") }))
    .toBe("⚠ Couch (Utilities): target date 2026-06 has passed");
  expect(w({ kind: "refillWithFixed", category: "Utilities" }))
    .toBe("⚠ Utilities has both refill and a fixed amount — tag the fixed bill's transactions #norefill or refill will count it too");
  expect(w({ kind: "parse", category: "BadNote", line: "#template up to 150", message: "Unsupported template" }))
    .toBe('⚠ BadNote: "#template up to 150" — Unsupported template');
  expect(w({ kind: "overAssign", readyAfter: -362_010 })).toBe("⚠ Ready to Assign would be -$362.01 after applying");
});

test("over-assign warning is red when colour is on", () => {
  const out = renderPreview(buildRunPlan({ ...snap(), readyToAssign: 100_000 }), { color: true });
  expect(out).toContain("\x1b[31m⚠ Ready to Assign would be -$362.01 after applying");
});

test("fixed and inactive detail strings", () => {
  const s = snap();
  s.categories = [{ ...s.categories[0]!, id: "X", name: "Misc", note: "#template 50\n#template 600 by 2026-06; Couch" }];
  const out = renderPreview(buildRunPlan(s), { color: false });
  expect(out).toContain("fixed");
  expect(out).toContain("inactive");
});
