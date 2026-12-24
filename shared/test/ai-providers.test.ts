import { describe, expect, it } from "vitest";
import {
  AI_KEY_MAX, AI_PROVIDERS, cloudflareKey, readCloudflareKey, aiModel, aiModelName, effortFor, hideKeys, isAiEffort, isAiModel, isAiProvider, keyHeaders, keyHint,
  keysForChoice, keysForTranscribing, keysFromHeaders,
} from "../src";

describe("AI providers", () => {
  it("offers Claude and OpenAI (Gemini taken out 2026-11-25), three or four models each, the default among them", () => {
    expect(AI_PROVIDERS.map((p) => p.id)).toEqual(["anthropic", "openai"]);
    for (const p of AI_PROVIDERS) {
      expect(p.models.length).toBeGreaterThanOrEqual(3);
      expect(p.models.map((m) => m.id)).toContain(p.defaultModel);
      expect(p.efforts).toContain(p.defaultEffort);
      // cheapest first, dearest last, where the prices are known
      const first = p.models[0] as { output?: number };
      const last = p.models[p.models.length - 1] as { output?: number };
      if (first.output !== undefined && last.output !== undefined) expect(first.output).toBeLessThan(last.output);
    }
    expect(AI_PROVIDERS[0]).toMatchObject({ defaultModel: "claude-sonnet-5-5", defaultEffort: "medium" });
  });

  it("tells a provider's models and efforts from another's", () => {
    expect(isAiProvider("openai")).toBe(true);
    expect(isAiProvider("mistral")).toBe(false);
    expect(isAiModel("anthropic", "claude-opus-5-5")).toBe(true);
    expect(isAiModel("anthropic", "gpt-6.1-sol")).toBe(false);
    expect(isAiModel("openai", "gpt-6.1-sol")).toBe(true);
    expect(isAiEffort("anthropic", "max")).toBe(true);
    expect(isAiProvider("google")).toBe(false);
    expect(isAiEffort("openai", "turbo")).toBe(false);
  });

  it("finds a model whoever makes it, and names it without the note", () => {
    expect(aiModel("gemini-3.8-flash")).toBeUndefined();
    expect(aiModel("nope")).toBeUndefined();
    expect(aiModel("claude-fable-5-1")).toMatchObject({ provider: "anthropic", input: 10, output: 50 });
    expect(aiModelName("claude-sonnet-5-5")).toBe("Claude Sonnet 5.5");
    expect(aiModelName("local")).toBe("local");
  });

  it("keeps the effort when switching providers if the new one has it, else takes its default", () => {
    expect(effortFor("anthropic", "high")).toBe("high");
    expect(effortFor("openai", "xhigh")).toBe("xhigh");
  });

  it("shows only a key's well-known start and its last four characters", () => {
    expect(keyHint("sk-ant-api03-abcdefghijklmnopWXYZ")).toBe("sk-ant-…WXYZ");
    expect(keyHint("sk-proj-abcdefghijklmnopWXYZ")).toBe("sk-proj-…WXYZ");
    expect(keyHint("short")).toBe("…hort");
  });
});

describe("AI keys sent with a request (2026-11-18: kept in the browser alone)", () => {
  it("writes only the keys asked for that are there", () => {
    const keys = { anthropic: "sk-ant-aaaaaaaaaaaa", openai: "sk-bbbbbbbbbbbb", groq: "gsk_cccccccccccc" };
    expect(keyHeaders(keys, ["anthropic"])).toEqual({ "X-Think-Key-Anthropic": "sk-ant-aaaaaaaaaaaa" });
    expect(keyHeaders(keys, ["openai", "groq"])).toEqual({ "X-Think-Key-OpenAI": "sk-bbbbbbbbbbbb", "X-Think-Key-Groq": "gsk_cccccccccccc" });
    expect(keyHeaders(keys, [])).toEqual({});
    // what a header cannot carry is left out rather than breaking the request
    expect(keyHeaders({ anthropic: "鑰匙\n" }, ["anthropic"])).toEqual({});
  });

  it("reads them back trimmed, an empty one as none, and refuses one too long", () => {
    const from = (h: Record<string, string>) => keysFromHeaders((name) => h[name.toLowerCase()]);
    expect(from({ "x-think-key-anthropic": "  sk-ant-aaaaaaaaaaaa ", "x-think-key-openai": "   ", "x-think-key-google": "AIza-gone", authorization: "Bearer x" }))
      .toEqual({ anthropic: "sk-ant-aaaaaaaaaaaa" });
    expect(from({})).toEqual({});
    expect(from({ "x-think-key-groq": "g".repeat(AI_KEY_MAX) })).toEqual({ groq: "g".repeat(AI_KEY_MAX) });
    expect(from({ "x-think-key-groq": "g".repeat(AI_KEY_MAX + 1) })).toBeNull();
  });

  it("takes every key given out of words that may hold one", () => {
    const keys = { anthropic: "sk-ant-aaaaaaaaaaaa", groq: "gsk_cccccccccccc" };
    expect(hideKeys("bad key sk-ant-aaaaaaaaaaaa, and gsk_cccccccccccc twice gsk_cccccccccccc", keys)).toBe("bad key …, and … twice …");
    expect(hideKeys("nothing here", keys)).toBe("nothing here");
    expect(hideKeys("nothing here", {})).toBe("nothing here");
  });

  it("knows which keys each job needs", () => {
    expect(keysForChoice({ provider: "openai" })).toEqual(["openai"]);
    expect(keysForTranscribing("whisper-large-v3", "anthropic")).toEqual(["groq", "anthropic"]);
    expect(keysForTranscribing("whisper-1", "openai")).toEqual(["openai"]);
    expect(keysForTranscribing("whisper-1", "anthropic")).toEqual(["openai", "anthropic"]);
  });

  it("hints at a Groq key as at the others", () => {
    expect(keyHint("gsk_abcdefghijklmnopWXYZ")).toBe("gsk_…WXYZ");
  });
});

describe("a Cloudflare key (生圖, 2026-11-30): the account's id and a token, kept as one", () => {
  const account = "0123456789abcdef0123456789ABCDEF";
  const token = "cfTokenAbcdefghijklmnop_-WXYZ";

  it("is written as <account>:<token>, and read back", () => {
    const key = cloudflareKey(` ${account} `, ` ${token} `);
    expect(key).toBe(`${account.toLowerCase()}:${token}`);
    expect(readCloudflareKey(key)).toEqual({ accountId: account.toLowerCase(), token });
  });

  it("is no key without both parts in their shape", () => {
    expect(readCloudflareKey(token)).toBeNull();
    expect(readCloudflareKey(`nothex:${token}`)).toBeNull();
    expect(readCloudflareKey(`${account}:short`)).toBeNull();
    expect(readCloudflareKey(`${account}:bad token with spaces here`)).toBeNull();
  });

  it("travels in its own header, and its token alone is hidden in words too", () => {
    const key = cloudflareKey(account, token);
    expect(keyHeaders({ cloudflare: key, openai: "sk-bbbbbbbbbbbb" }, ["cloudflare"])).toEqual({ "X-Think-Key-Cloudflare": key });
    expect(hideKeys(`Authentication error for ${token}`, { cloudflare: key })).toBe("Authentication error for …");
    expect(keyHint(key)).toBe("…WXYZ");
  });
});
