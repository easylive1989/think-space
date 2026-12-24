import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import { createOpenAiImageMaker } from "../src/infrastructure/ai/openai-image";
import { FAKE_OPENAI_BUSY_KEY, FAKE_OPENAI_KEY, startFakeOpenAi } from "../../web/e2e/fake-openai";
import { createCloudflareImageMaker } from "../src/infrastructure/ai/cloudflare-image";
import { FAKE_CLOUDFLARE_ACCOUNT, FAKE_CLOUDFLARE_KEY, FAKE_CLOUDFLARE_SPENT_KEY, startFakeCloudflare } from "../../web/e2e/fake-cloudflare";

let openai: Awaited<ReturnType<typeof startFakeOpenAi>>;
let cloudflare: Awaited<ReturnType<typeof startFakeCloudflare>>;
beforeAll(async () => { openai = await startFakeOpenAi(); cloudflare = await startFakeCloudflare(); });
afterAll(async () => { await openai.close(); await cloudflare.close(); });
const signal = () => new AbortController().signal;
const sizeOf = async (bytes: Uint8Array) => { const m = await sharp(bytes).metadata(); return [m.width, m.height]; };

describe("文章 AI's pictures from OpenAI", () => {
  it("asks the Images API for the shape's size and reads the base64 picture", async () => {
    const maker = createOpenAiImageMaker({ baseURL: openai.url });
    const bytes = await maker.make({ prompt: "紅色的貓", shape: "tall" }, { model: "gpt-image-2.6-flare", apiKey: FAKE_OPENAI_KEY }, signal());
    expect(await sizeOf(bytes)).toEqual([200, 300]);
    expect(openai.images.at(-1)).toEqual({ model: "gpt-image-2.6-flare", prompt: "紅色的貓", size: "1024x1536", n: 1 });
  });

  it("lets the model choose the size when no shape is asked", async () => {
    const maker = createOpenAiImageMaker({ baseURL: openai.url });
    const bytes = await maker.make({ prompt: "直式的海報" }, { model: "gpt-image-2.6-flare", apiKey: FAKE_OPENAI_KEY }, signal());
    expect(await sizeOf(bytes)).toEqual([200, 300]);
    expect(openai.images.at(-1)).toEqual({ model: "gpt-image-2.6-flare", prompt: "直式的海報", size: "auto", n: 1 });
  });

  it("draws from attached pictures through the edits endpoint, each an image[]", async () => {
    const maker = createOpenAiImageMaker({ baseURL: openai.url });
    const blue = (await sharp({ create: { width: 8, height: 8, channels: 3, background: "#1971c2" } }).png().toBuffer()).toString("base64");
    const bytes = await maker.make({ prompt: "照這張圖", images: [{ mediaType: "image/png", base64: blue }, { mediaType: "image/jpeg", base64: blue }] },
      { model: "gpt-image-2.6-flare", apiKey: FAKE_OPENAI_KEY }, signal());
    const { dominant } = await sharp(bytes).stats();
    expect([dominant.b > dominant.r, dominant.b > 150]).toEqual([true, true]);
    expect(openai.images.at(-1)).toMatchObject({ model: "gpt-image-2.6-flare", prompt: "照這張圖", size: "auto", n: 1,
      image: [{ name: "image-1.png", type: "image/png" }, { name: "image-2.jpg", type: "image/jpeg" }] });
  });

  it("tells a refusal, a bad key and a used-up quota apart, without the key", async () => {
    const maker = createOpenAiImageMaker({ baseURL: openai.url });
    const ask = (prompt: string, apiKey: string) => maker.make({ prompt, shape: "wide" }, { model: "gpt-image-2.6-flare", apiKey }, signal());
    await expect(ask("違規的圖", FAKE_OPENAI_KEY)).rejects.toMatchObject({ reason: "refused", detail: expect.stringContaining("moderation_blocked") });
    const bad = await ask("貓", "sk-proj-wrong-1234").then(() => ({ reason: "drawn", detail: "" }), (e: unknown) => e as { reason: string; detail: string });
    expect(bad.reason).toBe("invalid_key");
    expect(JSON.stringify(bad)).not.toContain("sk-proj-wrong-1234");
    await expect(ask("貓", FAKE_OPENAI_BUSY_KEY)).rejects.toMatchObject({ reason: "rate_limited" });
  });
});

describe("AI 生成's pictures from Cloudflare Workers AI (2026-11-30)", () => {
  const FLUX = "@cf/black-forest-labs/flux-1-schnell";
  const SDXL = "@cf/stabilityai/stable-diffusion-xl-base-1.0";

  it("runs FLUX.1 Schnell on the key's account with its token, and reads the base64 picture", async () => {
    const maker = createCloudflareImageMaker({ baseURL: cloudflare.url });
    const bytes = await maker.make({ prompt: "藍色的海" }, { model: FLUX, apiKey: FAKE_CLOUDFLARE_KEY }, signal());
    const { dominant } = await sharp(bytes).stats();
    expect(dominant.b > dominant.r).toBe(true);
    expect(cloudflare.runs.at(-1)).toEqual({ account: FAKE_CLOUDFLARE_ACCOUNT, model: FLUX, body: { prompt: "藍色的海", steps: 4 } });
  });

  it("runs Stable Diffusion XL at the shape's size, and keeps the PNG it answers", async () => {
    const maker = createCloudflareImageMaker({ baseURL: cloudflare.url });
    const bytes = await maker.make({ prompt: "綠色的山", shape: "tall" }, { model: SDXL, apiKey: FAKE_CLOUDFLARE_KEY }, signal());
    expect(await sizeOf(bytes)).toEqual([200, 300]);
    expect(cloudflare.runs.at(-1)!.body).toEqual({ prompt: "綠色的山", width: 832, height: 1216 });
  });

  it("tells a refusal, a bad token and a spent day apart, without the token", async () => {
    const maker = createCloudflareImageMaker({ baseURL: cloudflare.url });
    const ask = (prompt: string, apiKey: string) => maker.make({ prompt }, { model: FLUX, apiKey }, signal())
      .then(() => ({ reason: "drawn", detail: "" }), (e: unknown) => e as { reason: string; detail: string });
    expect(await ask("違規的圖", FAKE_CLOUDFLARE_KEY)).toMatchObject({ reason: "refused" });
    const wrong = `${FAKE_CLOUDFLARE_ACCOUNT}:cf-wrong-token-00000000000099`;
    const bad = await ask("貓", wrong);
    expect(bad.reason).toBe("invalid_key");
    expect(JSON.stringify(bad)).not.toContain("cf-wrong-token");
    expect(await ask("貓", FAKE_CLOUDFLARE_SPENT_KEY)).toMatchObject({ reason: "rate_limited", detail: expect.stringContaining("daily free allocation") });
    expect(await ask("貓", "not-a-cloudflare-key")).toMatchObject({ reason: "invalid_key" });
  });

  it("checks a key by listing the account's models", async () => {
    const maker = createCloudflareImageMaker({ baseURL: cloudflare.url });
    await expect(maker.check!(FAKE_CLOUDFLARE_KEY)).resolves.toBeUndefined();
    await expect(maker.check!(FAKE_CLOUDFLARE_SPENT_KEY)).resolves.toBeUndefined();
    await expect(maker.check!(`${FAKE_CLOUDFLARE_ACCOUNT}:cf-wrong-token-00000000000099`)).rejects.toThrow();
    await expect(maker.check!("ffffffffffffffffffffffffffffffff:cf-e2e-fake-token-0000000000001")).rejects.toThrow();
  });
});
