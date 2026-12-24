import { describe, it, expect } from "vitest";
import { imageModelFor, keysForImage, IMAGE_MODELS, DEFAULT_IMAGE_MODELS } from "../src/article-image";

describe("生圖: which model draws", () => {
  it("is the chosen one when its key is here, else none", () => {
    expect(imageModelFor("gpt-image-2.6-sunburst", (p) => p === "openai")?.id).toBe("gpt-image-2.6-sunburst");
    expect(imageModelFor("gpt-image-2.6-sunburst", () => false)).toBeUndefined();
  });

  it("with none chosen (or one no longer offered), is the default of the first provider with a key", () => {
    expect(imageModelFor(null, () => true)?.id).toBe("gpt-image-2.6-flare");
    // Gemini's models were taken out (2026-11-25): one kept is as none chosen
    expect(imageModelFor("gemini-3-pro-image", (p) => p === "openai")?.id).toBe("gpt-image-2.6-flare");
    expect(imageModelFor("dall-e-3", (p) => p === "openai")?.id).toBe("gpt-image-2.6-flare");
    expect(imageModelFor(null, () => false)).toBeUndefined();
  });

  it("asks for the keys it may need, and only those", () => {
    expect(keysForImage({ model: "gpt-image-2.6-sunburst" })).toEqual(["openai"]);
    expect(keysForImage({ model: null })).toEqual(["openai", "cloudflare"]);
    expect(keysForImage({ model: "@cf/stabilityai/stable-diffusion-xl-base-1.0" })).toEqual(["cloudflare"]);
  });

  it("offers each provider's default", () => {
    for (const id of Object.values(DEFAULT_IMAGE_MODELS)) expect(IMAGE_MODELS.some((m) => m.id === id)).toBe(true);
  });
});

describe("生圖 with Cloudflare Workers AI (2026-11-30)", () => {
  it("with none chosen, OpenAI draws when its key is here, else Cloudflare's FLUX.1 Schnell", () => {
    expect(imageModelFor(null, () => true)?.provider).toBe("openai");
    expect(imageModelFor(null, (p) => p === "cloudflare")?.id).toBe("@cf/black-forest-labs/flux-1-schnell");
  });

  it("draws with Cloudflare's chosen model only with Cloudflare's key", () => {
    expect(imageModelFor("@cf/stabilityai/stable-diffusion-xl-base-1.0", (p) => p === "cloudflare")?.id).toBe("@cf/stabilityai/stable-diffusion-xl-base-1.0");
    expect(imageModelFor("@cf/stabilityai/stable-diffusion-xl-base-1.0", (p) => p === "openai")).toBeUndefined();
  });

  it("knows Cloudflare's models draw from words alone", () => {
    for (const m of IMAGE_MODELS) expect(m.fromImages).toBe(m.provider === "openai");
  });
});
