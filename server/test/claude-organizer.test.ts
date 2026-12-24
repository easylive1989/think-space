import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClaudeOrganizer, ORGANIZE_SYSTEM } from "../src/infrastructure/ai/claude-organizer";
import { FAKE_CLAUDE_KEY, startFakeClaude } from "../../web/e2e/fake-claude";

let fake: Awaited<ReturnType<typeof startFakeClaude>>;
beforeAll(async () => { fake = await startFakeClaude(); });
afterAll(() => fake.close());

const settings = (apiKey = FAKE_CLAUDE_KEY) => ({ provider: "anthropic" as const, apiKey, model: "claude-haiku-5-5" as const, effort: "low" as const });
const episode = { title: "Ep. 47", notes: "Dave talks with Andrey about engineering." };

describe("tidying a transcript with Claude", () => {
  it("asks for paragraphs of a run, with the episode's notes, naming no one", async () => {
    const o = createClaudeOrganizer({ baseURL: fake.url });
    const out = await o.organize(episode, "[0.0] hi\n[3.5] hello", settings(), new AbortController().signal);
    expect(out).toBe("[0.0] hi\n\n[3.5] hello");
    const req = fake.requests.at(-1);
    expect(req).toMatchObject({ model: "claude-haiku-5-5", system: ORGANIZE_SYSTEM, thinking: { type: "adaptive" }, output_config: { effort: "low" } });
    expect(req.messages[0].content).toContain("Dave talks with Andrey");
    expect(req.messages[0].content).not.toContain("Speakers");
  });

  it("fails without telling the key", async () => {
    const o = createClaudeOrganizer({ baseURL: fake.url });
    const err = await o.organize(episode, "[0.0] hi", settings("sk-ant-wrong-key-0000"), new AbortController().signal).catch((e) => e);
    expect(String(err.message)).toBe("Claude HTTP 401");
  });
});
