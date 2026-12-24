import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { AiProvider } from "@think/shared";

export interface Settings {
  /** the site's address; "" until it is set (every site is someone's own, so there is none to fall back on) */
  url: string; token: string | null;
  /**
   * --yes (or THINK_YES=1): what a command changes of an article or a board that is there is written at once. Without
   * it the change is a proposal, which the owner applies on the site
   */
  yes?: boolean;
}

export const configPath = (env: Record<string, string | undefined>) =>
  env.THINK_CONFIG || join(homedir(), ".config", "think-space", "config.json");

/** THINK_URL / THINK_TOKEN win over the config file written by `think login` */
export function loadSettings(env: Record<string, string | undefined>): Settings {
  let file: Partial<Settings> = {};
  const path = configPath(env);
  if (existsSync(path)) {
    try { file = JSON.parse(readFileSync(path, "utf8")); } catch { /* unreadable: treated as absent */ }
  }
  return {
    url: (env.THINK_URL || file.url || "").replace(/\/+$/, ""),
    token: env.THINK_TOKEN || file.token || null,
    ...(/^(1|true|yes)$/i.test(env.THINK_YES ?? "") ? { yes: true } : {}),
  };
}

/**
 * where `think article translate` reads the AI key of each provider (the server keeps none, 2026-11-18): only in
 * the environment, never in the config file, and only the one AI 翻譯 is set to is sent
 */
export const AI_KEY_ENV: Record<AiProvider, string> = { anthropic: "THINK_ANTHROPIC_KEY", openai: "THINK_OPENAI_KEY" };
export const aiKeyFrom = (env: Record<string, string | undefined>, provider: AiProvider): string | undefined => env[AI_KEY_ENV[provider]]?.trim() || undefined;

/** this machine, a container's host, or the private network: a development server, not the internet */
const LOCAL_HOST = /^(?:localhost|[^.]+\.localhost|host\.docker\.internal|::1|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/i;

/**
 * The token goes in every request, so a plain http:// address would send it in the clear: why it is refused unless it
 * is local (this machine or the private network, where a development server runs). Returns what is wrong, or undefined.
 */
export function insecureUrl(url: string): string | undefined {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return `網址不對：${url}`; }
  if (parsed.protocol === "https:") return undefined;
  if (parsed.protocol !== "http:") return `網址要以 https:// 開頭：${url}`;
  if (LOCAL_HOST.test(parsed.hostname.replace(/^\[|\]$/g, ""))) return undefined;
  return `token 會明文傳送，網址要用 https://（只有本機或內網的開發伺服器可以用 http://）：${url}`;
}

/** the token is a password: only the user may read the file */
export function saveSettings(path: string, s: { url: string; token: string }) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify({ url: s.url, token: s.token }, null, 2), { mode: 0o600 });
  chmodSync(path, 0o600);
}
