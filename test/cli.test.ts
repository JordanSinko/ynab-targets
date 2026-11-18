import { expect, test } from "vitest";
import { parseCliArgs } from "../src/cli.js";
import { parseMonth } from "../src/month.js";

test("defaults", () => {
  expect(parseCliArgs([])).toEqual({ dryRun: false, yes: false });
});
test("all options", () => {
  expect(parseCliArgs(["--budget", "Home", "--month", "2027-01", "--yes"])).toEqual({ budget: "Home", month: parseMonth("2027-01"), dryRun: false, yes: true });
  expect(parseCliArgs(["--dry-run"])).toMatchObject({ dryRun: true });
});
test("help", () => {
  expect(parseCliArgs(["--help"])).toEqual({ help: true });
  expect(parseCliArgs(["-h"])).toEqual({ help: true });
});
test("invalid month and unknown flags are errors", () => {
  expect(parseCliArgs(["--month", "01-2027"])).toEqual({ error: 'Invalid --month "01-2027": use YYYY-MM' });
  expect(parseCliArgs(["--bogus"])).toHaveProperty("error");
});
