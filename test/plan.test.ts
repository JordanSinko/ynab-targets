import { expect, test } from "vitest";
import { buildRunPlan } from "../src/plan.js";
import { snap } from "./fixtures.js";

test("buildRunPlan skips hidden, deleted and internal categories and reports parse issues", () => {
  const plan = buildRunPlan(snap());
  expect(plan.categories.map((c) => c.name)).toEqual(["Utilities"]);
  expect(plan.changes).toEqual([{ categoryId: "U", name: "Utilities", newBudgeted: 462_010, increase: 462_010 }]);
  expect(plan).toMatchObject({ totalIncrease: 462_010, readyAfter: 777_990 });
  expect(plan.warnings).toEqual([expect.objectContaining({ kind: "parse", category: "BadNote", line: "#template up to 150" })]);
});

test("over-assigning adds a warning", () => {
  expect(buildRunPlan({ ...snap(), readyToAssign: 100_000 }).warnings).toContainEqual({ kind: "overAssign", readyAfter: -362_010 });
});
