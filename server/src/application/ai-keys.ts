import type { AiProvider } from "@think/shared";

/** whose keys the settings page's AI section tries: the AI providers', and Cloudflare's (生圖 only, 2026-11-30) */
export type CheckedKeyOwner = AiProvider | "cloudflare";
import { DomainError } from "../domain/errors";

/**
 * Trying a provider's API key (Claude, OpenAI, Cloudflare) before the browser keeps it
 * (docs/superpowers/specs/2026-11-18-browser-ai-keys-design.md): the server keeps no key, anywhere. A key comes
 * with the request that needs it and is gone when that job ends.
 */
export interface AiKeysService {
  /** resolves when the provider takes the key; DomainError("invalid_key") when it does not, whatever went wrong. Keeps nothing */
  check(provider: CheckedKeyOwner, apiKey: string): Promise<void>;
  /** when the keys this account's database kept before 2026-11-18 were deleted (epoch ms); null when it kept none */
  removedAt(): number | null;
}

export function createAiKeysService(deps: {
  /** resolves when the provider takes the key; throws when it does not */
  check: (provider: CheckedKeyOwner, apiKey: string) => Promise<void>;
  removedAt?: () => number | null;
}): AiKeysService {
  return {
    removedAt: () => deps.removedAt?.() ?? null,
    async check(provider, apiKey) {
      try {
        await deps.check(provider, apiKey.trim());
      } catch {
        // never the provider's own error: it may hold the key
        throw new DomainError("invalid_key");
      }
    },
  };
}
