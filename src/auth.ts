import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface AuthIO {
  env: Record<string, string | undefined>;
  isTTY: boolean;
  configPath: string;
  promptHidden(q: string): Promise<string>;
  confirm(q: string): Promise<boolean>;
}

export const defaultConfigPath = (): string => join(homedir(), ".config", "ynab-targets", "config.json");

async function readSavedToken(path: string): Promise<string | null> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as { token?: unknown };
    return typeof parsed.token === "string" && parsed.token.trim() ? parsed.token.trim() : null;
  } catch {
    return null;
  }
}

/** Token from YNAB_TOKEN, then the saved config file, then (in a terminal) a hidden prompt. */
export async function resolveToken(io: AuthIO): Promise<string> {
  const fromEnv = io.env.YNAB_TOKEN?.trim();
  if (fromEnv) return fromEnv;

  const saved = await readSavedToken(io.configPath);
  if (saved) return saved;

  if (!io.isTTY) {
    throw new Error("No YNAB token. Set YNAB_TOKEN to a personal access token (YNAB → Account Settings → Developer Settings).");
  }

  const token = (await io.promptHidden("YNAB personal access token: ")).trim();
  if (!token) throw new Error("No YNAB token entered.");

  if (await io.confirm(`Save token to ${io.configPath}? (y/N) `)) {
    await mkdir(dirname(io.configPath), { recursive: true, mode: 0o700 });
    await writeFile(io.configPath, JSON.stringify({ token }) + "\n", { mode: 0o600 });
    await chmod(io.configPath, 0o600);
  }
  return token;
}
