import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import { resolveToken, type AuthIO } from "../src/auth.js";

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "ynab-targets-")); });

const io = (o: Partial<AuthIO> & { answer?: string; save?: boolean } = {}) => {
  const calls = { prompted: 0, confirmed: 0 };
  const value: AuthIO = {
    env: {}, isTTY: true, configPath: join(dir, "sub", "config.json"),
    promptHidden: async () => { calls.prompted++; return o.answer ?? "p"; },
    confirm: async () => { calls.confirmed++; return o.save ?? false; },
    ...o,
  };
  return { value, calls };
};

test("env wins without prompting", async () => {
  const { value, calls } = io({ env: { YNAB_TOKEN: "e" } });
  expect(await resolveToken(value)).toBe("e");
  expect(calls.prompted).toBe(0);
});

test("reads the saved config file", async () => {
  const configPath = join(dir, "config.json");
  await writeFile(configPath, JSON.stringify({ token: "c" }));
  const { value, calls } = io({ configPath });
  expect(await resolveToken(value)).toBe("c");
  expect(calls.prompted).toBe(0);
});

test("prompts and saves with mode 0600 when asked", async () => {
  const { value } = io({ answer: " p \n", save: true });
  expect(await resolveToken(value)).toBe("p");
  expect(JSON.parse(await readFile(value.configPath, "utf8"))).toEqual({ token: "p" });
  expect((await stat(value.configPath)).mode & 0o777).toBe(0o600);
});

test("prompts without saving when declined", async () => {
  const { value } = io({ save: false });
  expect(await resolveToken(value)).toBe("p");
  await expect(stat(value.configPath)).rejects.toThrow();
});

test("no TTY and nothing found rejects", async () => {
  const { value } = io({ isTTY: false });
  await expect(resolveToken(value)).rejects.toThrow(/No YNAB token/);
});
