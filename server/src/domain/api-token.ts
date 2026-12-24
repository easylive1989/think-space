import { createHash, randomBytes } from "node:crypto";
import { API_TOKEN_NAME_MAX } from "@think/shared";

/**
 * An account's own API tokens (多帳號 Task 3): what its CLI and scripts sign in with, as THINK_API_TOKEN is for the
 * primary account. They start with this, so they are told apart from the connector's (tsa_, tsr_) and THINK_API_TOKEN
 */
export const API_TOKEN_PREFIX = "tsk_";

export const newApiToken = () => `${API_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;

/** what is kept of a token: its SHA-256 (the token itself is shown once, when it is made) */
export const apiTokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

/** a token is marked used at most this often, so a busy CLI does not write on every request */
export const API_TOKEN_USED_EVERY_MS = 60_000;

/** a token's name, trimmed; undefined when it is empty or too long */
export function apiTokenName(name: unknown): string | undefined {
  if (typeof name !== "string") return undefined;
  const trimmed = name.trim();
  return trimmed && [...trimmed].length <= API_TOKEN_NAME_MAX ? trimmed : undefined;
}
