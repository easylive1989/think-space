import type { ImageShape } from "@think/shared";
import { ImageError, type ImageMaker } from "../../application/image-maker";
import { httpDetail } from "./chat";

const OPENAI_API = "https://api.openai.com";
/** the Images API's sizes for each shape (3:2, 1:1, 2:3) */
const OPENAI_SIZES: Record<ImageShape, string> = { wide: "1536x1024", square: "1024x1024", tall: "1024x1536" };
/** what OpenAI calls a picture its moderation refused */
const REFUSALS = ["moderation_blocked", "content_policy_violation"];

const EXTENSIONS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

/**
 * OpenAI's GPT Image models through the Images API, with plain fetch: the key goes in its header and nowhere else.
 * A description alone is POST /v1/images/generations (JSON); with pictures attached, POST /v1/images/edits
 * (multipart, each picture an image[]), which draws from them. No shape is size "auto" (the model chooses). GPT
 * Image models always answer with base64 (data[0].b64_json).
 * baseURL: only for tests and e2e (web/e2e/fake-openai.ts).
 */
export function createOpenAiImageMaker(opts: { baseURL?: string } = {}): ImageMaker {
  const base = (opts.baseURL ?? OPENAI_API).replace(/\/$/, "");
  return {
    provider: "openai",
    async make(ask, config, signal) {
      const size = ask.shape ? OPENAI_SIZES[ask.shape] : "auto";
      const images = ask.images ?? [];
      let request: RequestInit;
      if (images.length) {
        const form = new FormData();
        form.append("model", config.model);
        form.append("prompt", ask.prompt);
        form.append("size", size);
        form.append("n", "1");
        images.forEach((image, i) => {
          form.append("image[]", new Blob([Buffer.from(image.base64, "base64")], { type: image.mediaType }), `image-${i + 1}.${EXTENSIONS[image.mediaType] ?? "png"}`);
        });
        request = { method: "POST", signal, headers: { authorization: `Bearer ${config.apiKey}` }, body: form };
      } else {
        request = {
          method: "POST", signal,
          headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ model: config.model, prompt: ask.prompt, size, n: 1 }),
        };
      }
      let res: Response;
      try {
        res = await fetch(`${base}/v1/images/${images.length ? "edits" : "generations"}`, request);
      } catch (err) {
        if (signal.aborted) throw err;
        throw new ImageError("error", "OpenAI 沒有回應");
      }
      const text = await res.text().catch(() => "");
      if (!res.ok) {
        const detail = httpDetail(res.status, text);
        if (res.status === 401 || res.status === 403) throw new ImageError("invalid_key", detail);
        if (res.status === 429) throw new ImageError("rate_limited", detail);
        if (REFUSALS.some((r) => text.includes(r))) throw new ImageError("refused", detail);
        throw new ImageError("error", detail);
      }
      let b64: unknown;
      try {
        b64 = (JSON.parse(text) as { data?: { b64_json?: unknown }[] }).data?.[0]?.b64_json;
      } catch {
        // read as none below
      }
      if (typeof b64 !== "string" || !b64) throw new ImageError("error", "OpenAI 的回答裡沒有圖片");
      return new Uint8Array(Buffer.from(b64, "base64"));
    },
  };
}
