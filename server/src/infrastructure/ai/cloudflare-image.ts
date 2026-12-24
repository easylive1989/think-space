import { readCloudflareKey, type ImageShape } from "@think/shared";
import { ImageError, type ImageMaker } from "../../application/image-maker";
import { clipDetail } from "./chat";

const CLOUDFLARE_API = "https://api.cloudflare.com";
/** Stable Diffusion XL's sizes for each shape (about a megapixel, multiples of 64); FLUX.1 Schnell takes none */
const CLOUDFLARE_SIZES: Record<ImageShape, { width: number; height: number }> = {
  wide: { width: 1216, height: 832 }, square: { width: 1024, height: 1024 }, tall: { width: 832, height: 1216 },
};
/** how Workers AI says it would not draw a description */
const REFUSALS = /nsfw|unsafe|not allowed/i;

/** a failed answer's status and Cloudflare's own first error (`{ errors: [{ code, message }] }`) */
function cloudflareDetail(status: number, body: string): string {
  let words = "";
  try {
    const e = (JSON.parse(body) as { errors?: { code?: unknown; message?: unknown }[] }).errors?.[0];
    if (e) words = `${typeof e.code === "number" ? ` ${e.code}` : ""}${typeof e.message === "string" && e.message.trim() ? `：${e.message.trim()}` : ""}`;
  } catch {
    // not JSON: the status alone
  }
  return clipDetail(`HTTP ${status}${words}`);
}

/**
 * Cloudflare Workers AI's text-to-image models through its REST API, with plain fetch: POST
 * /client/v4/accounts/<account>/ai/run/<model>, the token in its header and nowhere else. The key is `<account>:<token>`
 * (shared/src/ai-providers.ts). FLUX.1 Schnell answers JSON with a base64 JPEG (result.image); Stable Diffusion XL
 * answers the PNG itself. Neither draws from pictures: the tool says so before asking (media-tools.ts). A day's free
 * Neurons used up is a 429.
 * baseURL: only for tests and e2e (web/e2e/fake-cloudflare.ts).
 */
export function createCloudflareImageMaker(opts: { baseURL?: string } = {}): ImageMaker {
  const base = (opts.baseURL ?? CLOUDFLARE_API).replace(/\/$/, "");
  return {
    provider: "cloudflare",
    // Workers AI takes the key when it lists the account's models with it
    async check(apiKey) {
      const key = readCloudflareKey(apiKey);
      if (!key) throw new Error("not a Cloudflare key");
      const res = await fetch(`${base}/client/v4/accounts/${key.accountId}/ai/models/search?per_page=1`, {
        headers: { authorization: `Bearer ${key.token}` }, signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`Cloudflare answered ${res.status}`);
    },
    async make(ask, config, signal) {
      const key = readCloudflareKey(config.apiKey);
      if (!key) throw new ImageError("invalid_key", "Cloudflare 的 Account ID 或 API Token 格式不對");
      const sdxl = config.model.includes("stable-diffusion");
      const body = sdxl
        ? { prompt: ask.prompt, ...(ask.shape ? CLOUDFLARE_SIZES[ask.shape] : {}) }
        : { prompt: ask.prompt.slice(0, 2048), steps: 4 };
      let res: Response;
      try {
        res = await fetch(`${base}/client/v4/accounts/${key.accountId}/ai/run/${config.model}`, {
          method: "POST", signal,
          headers: { authorization: `Bearer ${key.token}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      } catch (err) {
        if (signal.aborted) throw err;
        throw new ImageError("error", "Cloudflare 沒有回應");
      }
      const type = res.headers.get("content-type") ?? "";
      if (res.ok && type.startsWith("image/")) return new Uint8Array(await res.arrayBuffer());
      const text = await res.text().catch(() => "");
      if (!res.ok) {
        const detail = cloudflareDetail(res.status, text);
        if (res.status === 401 || res.status === 403) throw new ImageError("invalid_key", detail);
        if (res.status === 429) throw new ImageError("rate_limited", detail);
        if (REFUSALS.test(text)) throw new ImageError("refused", detail);
        throw new ImageError("error", detail);
      }
      let b64: unknown;
      try {
        b64 = (JSON.parse(text) as { result?: { image?: unknown } }).result?.image;
      } catch {
        // read as none below
      }
      if (typeof b64 !== "string" || !b64) throw new ImageError("error", "Cloudflare 的回答裡沒有圖片");
      return new Uint8Array(Buffer.from(b64, "base64"));
    },
  };
}

