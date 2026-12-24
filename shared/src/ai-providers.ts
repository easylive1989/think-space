/**
 * Who can answer AI 翻譯 and 白板 AI (docs/superpowers/specs/2026-11-07-multi-provider-ai-design.md): each provider's
 * models, what they cost, and how hard each may think. A provider is one entry here plus its adapters on the server;
 * nothing else knows which model answered. The models are fixed here (checked against each provider's docs).
 */

export interface AiModelInfo {
  id: string;
  label: string;
  /** US$ per million tokens, input and output; only for a rough estimate before a long article. Absent while the
   * provider's pricing page does not list the model yet */
  input?: number;
  output?: number;
}

export interface AiProviderInfo {
  id: string;
  /** the provider's name on the settings page */
  label: string;
  /** what its key is called on the settings page */
  keyLabel: string;
  /** where the owner gets a key */
  keyUrl: string;
  models: readonly AiModelInfo[];
  defaultModel: string;
  /** how hard it may think; providers name theirs differently */
  efforts: readonly string[];
  defaultEffort: string;
}

export const AI_PROVIDERS = [
  {
    id: "anthropic", label: "Claude", keyLabel: "Claude API key", keyUrl: "https://console.anthropic.com/settings/keys",
    models: [
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5（最便宜、最快）", input: 0.1, output: 0.5 },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5（建議）", input: 2, output: 10 },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5（更好）", input: 4, output: 20 },
      { id: "claude-fable-5-1", label: "Claude Fable 5.1（最好、最貴）", input: 10, output: 50 },
    ],
    defaultModel: "claude-sonnet-5-5",
    efforts: ["low", "medium", "high", "xhigh", "max"], defaultEffort: "medium",
  },
  {
    id: "openai", label: "OpenAI", keyLabel: "OpenAI API key", keyUrl: "https://platform.openai.com/api-keys",
    models: [
      { id: "gpt-6-luna", label: "GPT-6 Luna（最便宜、最快）", input: 0.1, output: 0.5 },
      { id: "gpt-6.1-sol", label: "GPT-6.1 Sol（建議）", input: 2, output: 10 },
      { id: "gpt-6-astra", label: "GPT-6 Astra（最好、最貴）", input: 10, output: 50 },
    ],
    defaultModel: "gpt-6.1-sol",
    efforts: ["low", "medium", "high", "xhigh", "max"], defaultEffort: "medium",
  },
] as const satisfies readonly AiProviderInfo[];

export type AiProvider = (typeof AI_PROVIDERS)[number]["id"];
export const AI_PROVIDER_IDS = AI_PROVIDERS.map((p) => p.id) as [AiProvider, ...AiProvider[]];
export const DEFAULT_AI_PROVIDER: AiProvider = "anthropic";

export const aiProvider = (id: unknown): AiProviderInfo | undefined => AI_PROVIDERS.find((p) => p.id === id);
export const isAiProvider = (id: unknown): id is AiProvider => !!aiProvider(id);
export const isAiModel = (provider: unknown, model: unknown): boolean => !!aiProvider(provider)?.models.some((m) => m.id === model);
export const isAiEffort = (provider: unknown, effort: unknown): boolean => !!aiProvider(provider)?.efforts.includes(effort as string);

/** a model by its id, whichever provider makes it */
export const aiModel = (id: string): (AiModelInfo & { provider: AiProvider }) | undefined => {
  for (const p of AI_PROVIDERS) {
    const m = (p.models as readonly AiModelInfo[]).find((x) => x.id === id);
    if (m) return { ...m, provider: p.id };
  }
  return undefined;
};
/** a model's name without the note in brackets, e.g. "Claude Sonnet 5.5"; an unknown id as it is */
export const aiModelName = (id: string): string => aiModel(id)?.label.replace(/（.*）$/, "") ?? id;

/** the effort kept when switching to another provider: the same one if it has it, else its default */
export const effortFor = (provider: AiProvider, effort: string): string => {
  const info = aiProvider(provider)!;
  return info.efforts.includes(effort) ? effort : info.defaultEffort;
};

/** which provider and model a feature (AI 翻譯, 白板 AI) uses, as the settings page sees it: never a key (the server has none) */
export interface AiChoiceView {
  provider: AiProvider;
  model: string;
  effort: string;
}
export interface AiChoiceInput { provider: AiProvider; model: string; effort: string }

/**
 * The owner's API keys live in the browser alone (docs/superpowers/specs/2026-11-18-browser-ai-keys-design.md): a
 * request that needs one carries it in a header, the server uses it for that job and never writes it anywhere.
 * Whose key: a provider of AI 翻譯 and 白板 AI, or Groq (podcast transcripts).
 */
export type KeyOwner = AiProvider | "groq" | "cloudflare";
export const KEY_OWNERS: readonly KeyOwner[] = [...AI_PROVIDER_IDS, "groq", "cloudflare"];
export const isKeyOwner = (v: unknown): v is KeyOwner => KEY_OWNERS.includes(v as KeyOwner);
/** the keys a request brought: only the ones it had */
export type RequestKeys = Partial<Record<KeyOwner, string>>;
export const AI_KEY_HEADERS: Record<KeyOwner, string> = {
  anthropic: "X-Think-Key-Anthropic", openai: "X-Think-Key-OpenAI", groq: "X-Think-Key-Groq", cloudflare: "X-Think-Key-Cloudflare",
};

/**
 * Cloudflare Workers AI (生圖 only, 2026-11-30) takes two things: the account's id (32 hex characters, in the URL) and an
 * API token. The browser keeps them as one key, `<account id>:<token>`, so they travel and are forgotten together.
 */
export interface CloudflareKey { accountId: string; token: string }
const CLOUDFLARE_ACCOUNT = /^[0-9a-f]{32}$/;
const CLOUDFLARE_TOKEN = /^[A-Za-z0-9_-]{20,200}$/;
export const cloudflareKey = (accountId: string, token: string): string => `${accountId.trim().toLowerCase()}:${token.trim()}`;
/** the account and token of a Cloudflare key; null when it is not one */
export function readCloudflareKey(key: string): CloudflareKey | null {
  const at = key.indexOf(":");
  if (at < 0) return null;
  const accountId = key.slice(0, at).trim().toLowerCase();
  const token = key.slice(at + 1).trim();
  return CLOUDFLARE_ACCOUNT.test(accountId) && CLOUDFLARE_TOKEN.test(token) ? { accountId, token } : null;
}
/** the longest key a request may carry */
export const AI_KEY_MAX = 512;

/** the headers that carry `only` these keys (the ones the job needs), where there is one a header can carry */
export function keyHeaders(keys: RequestKeys, only: readonly KeyOwner[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const owner of only) {
    const key = keys[owner]?.trim();
    if (key && key.length <= AI_KEY_MAX && /^[\x21-\x7e]+$/.test(key)) out[AI_KEY_HEADERS[owner]] = key;
  }
  return out;
}

/** the keys a request's headers carry, trimmed (an empty one is none); null when one is longer than a key may be */
export function keysFromHeaders(header: (name: string) => string | undefined | null): RequestKeys | null {
  const keys: RequestKeys = {};
  for (const owner of KEY_OWNERS) {
    const key = header(AI_KEY_HEADERS[owner])?.trim();
    if (!key) continue;
    if (key.length > AI_KEY_MAX) return null;
    keys[owner] = key;
  }
  return keys;
}

/** words that may hold a key (a provider echoing it back in an error), with every one of these keys taken out */
export function hideKeys(text: string, keys: RequestKeys): string {
  let out = text;
  for (const key of Object.values(keys)) {
    if (!key) continue;
    out = out.split(key).join("…");
    // a Cloudflare key is two parts, and an error may hold the token alone
    const token = readCloudflareKey(key)?.token;
    if (token) out = out.split(token).join("…");
  }
  return out;
}

/** the key a feature's choice runs with */
export const keysForChoice = (choice: { provider: AiProvider }): KeyOwner[] => [choice.provider];

/** the start a provider's keys share (kept in the hint), and the last four characters */
export function keyHint(key: string): string {
  const tail = key.slice(-4);
  const start = ["sk-ant-", "sk-proj-", "gsk_", "sk-"].find((p) => key.startsWith(p) && key.length > p.length + 4);
  return `${start ?? ""}…${tail}`;
}
