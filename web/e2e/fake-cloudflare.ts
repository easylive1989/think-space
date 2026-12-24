import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { FAKE_REFUSED_PICTURE, fakePicture } from "./fake-picture";

/** the account and token the fake takes (as the browser keeps them, `<account>:<token>`); any other token gets 401 */
export const FAKE_CLOUDFLARE_ACCOUNT = "0123456789abcdef0123456789abcdef";
export const FAKE_CLOUDFLARE_TOKEN = "cf-e2e-fake-token-0000000000001";
/** a token whose account has used up the day's free Neurons: it still lists models, every run is a 429 */
export const FAKE_CLOUDFLARE_SPENT_TOKEN = "cf-e2e-spent-token-000000000002";
/** a token that may read the account's models but not run them (made without Workers AI's edit permission): every run is a 403 */
export const FAKE_CLOUDFLARE_NARROW_TOKEN = "cf-e2e-narrow-token-00000000003";
export const FAKE_CLOUDFLARE_KEY = `${FAKE_CLOUDFLARE_ACCOUNT}:${FAKE_CLOUDFLARE_TOKEN}`;
export const FAKE_CLOUDFLARE_SPENT_KEY = `${FAKE_CLOUDFLARE_ACCOUNT}:${FAKE_CLOUDFLARE_SPENT_TOKEN}`;
export const FAKE_CLOUDFLARE_NARROW_KEY = `${FAKE_CLOUDFLARE_ACCOUNT}:${FAKE_CLOUDFLARE_NARROW_TOKEN}`;
const TOKENS = [FAKE_CLOUDFLARE_TOKEN, FAKE_CLOUDFLARE_SPENT_TOKEN, FAKE_CLOUDFLARE_NARROW_TOKEN];

export interface FakeCloudflareRun { account: string; model: string; body: any }

const FLUX = "@cf/black-forest-labs/flux-1-schnell";
const SDXL = "@cf/stabilityai/stable-diffusion-xl-base-1.0";
const SIZE_SHAPES: Record<string, "wide" | "square" | "tall"> = { "1216x832": "wide", "1024x1024": "square", "832x1216": "tall" };

/**
 * A stand-in for Cloudflare Workers AI's REST API (api.cloudflare.com/client/v4), so tests and e2e never reach
 * Cloudflare. GET /accounts/<id>/ai/models/search answers when the token is right (the settings page's check);
 * POST /accounts/<id>/ai/run/<model> draws fake-picture.ts's picture: FLUX.1 Schnell as JSON `{ result: { image } }`
 * (base64 JPEG), Stable Diffusion XL as the PNG itself, as the real models answer. A description with 違規 is refused
 * as Workers AI refuses NSFW words (400). What each run was sent is in `runs`.
 */
export async function startFakeCloudflare(): Promise<{ url: string; runs: FakeCloudflareRun[]; close(): Promise<void> }> {
  const runs: FakeCloudflareRun[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (d: Buffer) => chunks.push(d));
    req.on("end", async () => {
      const fail = (status: number, code: number, message: string) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ success: false, errors: [{ code, message }], messages: [], result: null }));
      };
      const token = req.headers.authorization?.replace(/^Bearer /, "");
      const path = decodeURIComponent((req.url ?? "").split("?")[0]!);
      const m = /^\/client\/v4\/accounts\/([^/]+)\/ai\/(models\/search|run\/(.+))$/.exec(path);
      if (!m) return fail(404, 7003, "Could not route to " + path);
      const [, account, , model] = m;
      if (account !== FAKE_CLOUDFLARE_ACCOUNT || !TOKENS.includes(token ?? "")) {
        return fail(401, 10000, "Authentication error");
      }
      if (req.method === "GET" && !model) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ success: true, errors: [], messages: [], result: [{ name: FLUX }] }));
      }
      if (req.method !== "POST" || !model) return fail(405, 7001, "Method not allowed");
      let body: any = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return fail(400, 5006, "Invalid JSON"); }
      runs.push({ account, model, body });
      if (token === FAKE_CLOUDFLARE_NARROW_TOKEN) return fail(403, 10000, "Authentication error");
      if (token === FAKE_CLOUDFLARE_SPENT_TOKEN) return fail(429, 4006, "you have used up your daily free allocation of 10,000 neurons, please upgrade to Cloudflare's Workers Paid plan");
      if (model !== FLUX && model !== SDXL) return fail(400, 5007, `No such model ${model} or task`);
      if (typeof body.prompt !== "string" || !body.prompt) return fail(400, 5006, "Error: required properties at '/' are 'prompt'");
      if (body.prompt.includes(FAKE_REFUSED_PICTURE)) return fail(400, 3030, "Input prompt contains NSFW content.");
      const png = Buffer.from(await fakePicture(body.prompt, model === SDXL ? SIZE_SHAPES[`${body.width}x${body.height}`] : "square"), "base64");
      if (model === SDXL) {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(png);
      }
      const jpeg = await sharp(png).jpeg().toBuffer();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ result: { image: jpeg.toString("base64") }, success: true, errors: [], messages: [] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, runs, close: () => new Promise((r) => server.close(() => r())) };
}
