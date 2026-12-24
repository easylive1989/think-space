import type { ApiTokenCreated, ApiTokenRecord } from "@think/shared";
import type { ApiTokenRepository } from "../domain/repositories";
import { DomainError } from "../domain/errors";
import { API_TOKEN_PREFIX, API_TOKEN_USED_EVERY_MS, apiTokenHash, apiTokenName, newApiToken } from "../domain/api-token";

export interface ApiTokenService {
  list(): ApiTokenRecord[];
  /** a new token: the answer is the only time the token itself is seen. readOnly: it reads and writes nothing */
  create(name: unknown, opts?: { readOnly?: boolean }): ApiTokenCreated;
  revoke(id: string): void;
  /** the token, when it is one of this account's (and it is marked used): whether it may only read */
  authenticate(token: string): { readOnly: boolean } | undefined;
}

/** an account's own API tokens (多帳號 Task 3; 帳號頁 makes, lists and revokes them) */
export function createApiTokenService(deps: { tokens: ApiTokenRepository; now: () => number; newId: () => string }): ApiTokenService {
  const { tokens, now } = deps;
  return {
    list: () => tokens.list(),
    create(given, opts = {}) {
      const name = apiTokenName(given);
      if (!name) throw new DomainError("invalid_name");
      const token = newApiToken();
      const record: ApiTokenRecord = { id: deps.newId(), name, createdAt: now(), usedAt: null, ...(opts.readOnly ? { readOnly: true as const } : {}) };
      tokens.add({ ...record, hash: apiTokenHash(token) });
      return { token, record };
    },
    revoke(id) {
      if (!tokens.remove(id)) throw new DomainError("token_not_found");
    },
    authenticate(token) {
      if (!token.startsWith(API_TOKEN_PREFIX)) return undefined;
      const found = tokens.byHash(apiTokenHash(token));
      if (!found) return undefined;
      if (found.usedAt === null || now() - found.usedAt >= API_TOKEN_USED_EVERY_MS) tokens.markUsed(found.id, now());
      return { readOnly: found.readOnly === true };
    },
  };
}
