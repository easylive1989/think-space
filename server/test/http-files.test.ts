import { describe, it, expect } from "vitest";
import { rmSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import type { ElementInput } from "@think/shared";
import { makeApp, login } from "./helpers";

const png = () => sharp({ create: { width: 40, height: 30, channels: 3, background: "#c84" } }).png().toBuffer();
const image = (id: string, fileId: string): ElementInput => ({ id, kind: "image", text: "", data: { type: "image", fileId, status: "saved" } });
const upload = (app: any, body: Buffer, cookie?: string, type = "image/png") =>
  app.request("/api/files", { method: "POST", headers: { "content-type": type, ...(cookie ? { cookie } : {}) }, body });

async function setup(opts: Parameters<typeof makeApp>[0] = {}) {
  const ctx = makeApp(opts);
  const cookie = await login(ctx.app);
  ctx.services.spaces.create("一"); ctx.services.spaces.create("二");
  return { ...ctx, cookie };
}

describe("files api", () => {
  it("lets the owner upload and read back a webp", async () => {
    const { app, cookie } = await setup();
    const res = await upload(app, await png(), cookie);
    expect(res.status).toBe(201);
    const meta = await res.json();
    expect(meta).toMatchObject({ width: 40, height: 30 });
    expect(meta.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const got = await app.request(`/api/files/${meta.id}/display`, { headers: { cookie } });
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/webp");
    expect(got.headers.get("cache-control")).toBe("private, max-age=3600");
    expect(got.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await sharp(Buffer.from(await got.arrayBuffer())).metadata()).format).toBe("webp");
    expect((await app.request(`/api/files/${meta.id}/thumb`, { headers: { cookie } })).status).toBe(200);
  });

  it("refuses visitors, non-images and oversized uploads", async () => {
    const { app, cookie } = await setup();
    expect((await upload(app, await png())).status).toBe(401);
    const text = await upload(app, Buffer.from("hello"), cookie, "text/plain");
    expect(text.status).toBe(415);
    expect(await text.json()).toEqual({ error: "unsupported_image" });
    expect((await upload(app, Buffer.from("not really a png"), cookie)).status).toBe(415);
    const big = await upload(app, Buffer.alloc(26 * 1024 * 1024), cookie);
    expect(big.status).toBe(413);
  });

  it("serves an svg upload only as a raster image", async () => {
    const { app, cookie } = await setup();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><script>alert(1)</script></svg>');
    const meta = await (await upload(app, svg, cookie, "image/svg+xml")).json();
    const got = await app.request(`/api/files/${meta.id}/display`, { headers: { cookie } });
    expect(got.headers.get("content-type")).toBe("image/webp");
  });

  it("shows a visitor no image at all, used or not, exactly as a missing file", async () => {
    const { app, cookie, services } = await setup();
    const used = (await (await upload(app, await png(), cookie)).json()).id;
    const cover = (await (await upload(app, await png(), cookie)).json()).id;
    services.canvas.save("s1", { upserts: [image("p1", used)], deletes: [] });
    services.spaces.update("s2", { coverFileId: cover });
    const missing = await (await app.request("/api/files/doesnotexist0000000000/display")).text();
    for (const path of [`/api/files/${used}/display`, `/api/files/${cover}/thumb`, `/api/files/${used}/original`]) {
      const res = await app.request(path);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe(missing);
    }
    expect((await app.request(`/api/files/${used}/display`, { headers: { cookie } })).status).toBe(200);
  });

  it("only takes uploaded files as covers", async () => {
    const { app, cookie } = await setup();
    const patch = (body: unknown) => app.request("/api/spaces/s1", {
      method: "PATCH", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await patch({ coverFileId: "AAAAAAAAAAAAAAAAAAAAAA" })).status).toBe(400);
    expect((await patch({ coverFileId: "../../etc/passwd" })).status).toBe(400);
    expect((await patch({ coverFileId: 5 })).status).toBe(400);
  });

  it("answers 404 for ids that are not file ids", async () => {
    const { app, cookie } = await setup();
    for (const id of ["..%2F..%2Fetc", "..", "short"]) {
      expect((await app.request(`/api/files/${id}/display`, { headers: { cookie } })).status).toBe(404);
    }
  });

  it("answers 304 when the browser already has the file", async () => {
    const { app, cookie } = await setup();
    const id = (await (await upload(app, await png(), cookie)).json()).id;
    const first = await app.request(`/api/files/${id}/display`, { headers: { cookie } });
    const etag = first.headers.get("etag")!;
    const again = await app.request(`/api/files/${id}/display`, { headers: { cookie, "if-none-match": etag } });
    expect(again.status).toBe(304);
  });

  it("recovers a file missing from disk when it can", async () => {
    let restored = 0;
    let ctx!: Awaited<ReturnType<typeof setup>>;
    ctx = await setup({
      recoverFile: async (fileId) => {
        restored++;
        const src = await sharp({ create: { width: 5, height: 5, channels: 3, background: "#000" } }).webp().toBuffer();
        await ctx.files.save({ display: src, thumb: src, width: 5, height: 5, sha256: "cd".repeat(32) }, fileId);
        return true;
      },
    });
    const id = (await (await upload(ctx.app, await png(), ctx.cookie)).json()).id;
    rmSync(join(ctx.filesDir, `${id}.display.webp`));
    expect((await ctx.app.request(`/api/files/${id}/display`, { headers: { cookie: ctx.cookie } })).status).toBe(200);
    expect(restored).toBe(1);
  });

  it("answers 404 when a missing file cannot be recovered", async () => {
    const { app, cookie, filesDir } = await setup({ recoverFile: async () => false });
    const id = (await (await upload(app, await png(), cookie)).json()).id;
    rmSync(join(filesDir, `${id}.display.webp`));
    expect((await app.request(`/api/files/${id}/display`, { headers: { cookie } })).status).toBe(404);
  });
});
