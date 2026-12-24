import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { makeApp, json, login } from "./helpers";

const png = () => sharp({ create: { width: 8, height: 8, channels: 3, background: "#c33" } }).png().toBuffer();

describe("an account's disk quota (多帳號 Task 6)", () => {
  it("refuses an upload once the account's images, books and videos are at its quota, saying so", async () => {
    const usage = { used: 950 };
    const { app } = makeApp({ quota: { limit: () => 1000, used: () => usage.used } });
    const cookie = await login(app);
    const image = await png();
    const upload = () => app.request("/api/files", {
      method: "POST", headers: { cookie, "content-type": "image/png", "content-length": String(image.length) }, body: image,
    });
    // what it would take past the quota (950 of 1000 used, and more than 50 bytes coming)
    expect(image.length).toBeGreaterThan(50);
    const full = await upload();
    expect(full.status).toBe(413);
    expect(await full.json()).toEqual({ error: "quota_exceeded" });
    // at the quota, every upload
    usage.used = 1000;
    for (const [method, path] of [["POST", "/api/videos"], ["POST", "/api/pages"], ["POST", "/api/books"], ["PUT", "/api/books/x/cover"], ["PUT", "/api/listed-books/x/cover"]] as const) {
      const res = await app.request(path, { method, headers: { cookie, "content-type": "image/png", "content-length": String(image.length) }, body: image });
      expect([path, res.status, await res.json()]).toEqual([path, 413, { error: "quota_exceeded" }]);
    }
    // AI 生成 keeps a picture only when it saves one, and checks the quota then (http-agent-media.test.ts)
    // writing words is not an upload: the account still works
    expect((await app.request("/api/articles", { method: "POST", ...json({ title: "筆記", body: "字" }, cookie) })).status).toBe(201);
    // room again
    usage.used = 0;
    expect((await upload()).status).toBe(201);
  });

  it("says nothing of a quota to a visitor: the same 401 as ever", async () => {
    const { app } = makeApp({ quota: { limit: () => 0, used: () => 10 } });
    const res = await app.request("/api/files", { method: "POST", headers: { "content-type": "image/png" }, body: await png() });
    expect([res.status, await res.json()]).toEqual([401, { error: "unauthorized" }]);
  });

  it("has no quota on the admin's account", async () => {
    const { app } = makeApp({ quota: { limit: () => null, used: () => 10 ** 12 } });
    const cookie = await login(app);
    expect((await app.request("/api/files", { method: "POST", headers: { cookie, "content-type": "image/png" }, body: await png() })).status).toBe(201);
  });

  it("refuses an upload that does not say how large it is (it could not be measured)", async () => {
    const { app } = makeApp({ quota: { limit: () => 10 ** 9, used: () => 0 } });
    const cookie = await login(app);
    const image = await png();
    const res = await app.request("/api/files", { method: "POST", headers: { cookie, "content-type": "image/png" }, body: image });
    expect([res.status, await res.json()]).toEqual([411, { error: "length_required" }]);
  });

  it("counts uploads under way, so many at once cannot pass the quota together", async () => {
    const image = await png();
    // room for two of them, not three; the stored bytes only count once an upload is done
    const { app } = makeApp({ quota: { limit: () => image.length * 2 + 10, used: () => 0 } });
    const cookie = await login(app);
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    // a slow body: the first two uploads are under way while the third asks
    const slow = () => new ReadableStream({
      async start(controller) { await held; controller.enqueue(new Uint8Array(image)); controller.close(); },
    });
    const send = (body: BodyInit) => app.request("/api/files", {
      method: "POST", headers: { cookie, "content-type": "image/png", "content-length": String(image.length) }, body, duplex: "half",
    } as RequestInit);
    const first = send(slow());
    const second = send(slow());
    await new Promise((r) => setTimeout(r, 20));
    const third = await send(image);
    expect([third.status, await third.json()]).toEqual([413, { error: "quota_exceeded" }]);
    release();
    expect((await first).status).toBe(201);
    expect((await second).status).toBe(201);
  });

  it("tells the owner what the account takes and its quota (帳號頁's 空間); a visitor the same 401; the admin's none", async () => {
    const { app } = makeApp({ quota: { limit: () => 2000, used: () => 500 } });
    const cookie = await login(app);
    expect(await (await app.request("/api/account/disk", { headers: { cookie } })).json()).toEqual({ usedBytes: 500, quotaBytes: 2000 });
    const visitor = await app.request("/api/account/disk");
    expect([visitor.status, await visitor.json()]).toEqual([401, { error: "unauthorized" }]);
    const admin = makeApp({ quota: { limit: () => null, used: () => 10 } });
    expect(await (await admin.app.request("/api/account/disk", { headers: { cookie: await login(admin.app) } })).json()).toEqual({ usedBytes: null, quotaBytes: null });
  });
});
