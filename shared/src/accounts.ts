/** 多帳號 (docs/superpowers/specs/2026-11-13-multi-account-design.md): what the API says about accounts */

/** one of the account's own API tokens (帳號頁): never the token itself, which is shown once when it is made */
/** readOnly: the token reads, and nothing else (no write on /api/* nor on /mcp): what the blog's build reads with */
export interface ApiTokenRecord { id: string; name: string; createdAt: number; usedAt: number | null; readOnly?: true }

/** what making a token answers: the token, this once */
export interface ApiTokenCreated { token: string; record: ApiTokenRecord }

/** an API token's name: what it is for ("CLI", "新聞 AI") */
export const API_TOKEN_NAME_MAX = 60;

/** an account's disk (images, books, videos and its database) when it has no quota of its own (多帳號 Task 6) */
export const DEFAULT_QUOTA_BYTES = 2 * 1024 ** 3;
