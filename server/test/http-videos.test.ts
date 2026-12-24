import { describe, it, expect } from "vitest";
import { makeApp, login } from "./helpers";

const MISSING = "00000000-0000-4000-8000-000000000000";
/** the start of an MP4: an ftyp box, then some bytes (never played, only kept and sent back) */
const mp4 = (n = 1000) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(n, 7)]);
const upload = (app: any, body: Buffer, cookie?: string) =>
  app.request("/api/videos", { method: "POST", headers: { "content-type": "video/mp4", ...(cookie ? { cookie } : {}) }, body });

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  return { ...ctx, cookie };
}

describe("videos api", () => {
  it("lets the owner upload a video and play it back in ranges", async () => {
    const { app, cookie } = await setup();
    const res = await upload(app, mp4(), cookie);
    expect(res.status).toBe(201);
    const { id, bytes, existing } = await res.json();
    expect([bytes, existing]).toEqual([1012, false]);
    const whole = await app.request(`/api/videos/${id}`, { headers: { cookie } });
    expect(whole.status).toBe(200);
    expect(whole.headers.get("content-type")).toBe("video/mp4");
    expect(whole.headers.get("accept-ranges")).toBe("bytes");
    expect(whole.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await whole.arrayBuffer()).equals(mp4())).toBe(true);
    const part = await app.request(`/api/videos/${id}`, { headers: { cookie, range: "bytes=4-11" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 4-11/1012");
    expect(Buffer.from(await part.arrayBuffer()).toString()).toBe("ftypmp42");
  });

  it("keeps the same file once", async () => {
    const { app, cookie } = await setup();
    const first = await (await upload(app, mp4(), cookie)).json();
    const again = await upload(app, mp4(), cookie);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ id: first.id, existing: true });
  });

  it("refuses visitors' uploads and files that are not videos", async () => {
    const { app, cookie } = await setup();
    expect((await upload(app, mp4())).status).toBe(401);
    const html = await upload(app, Buffer.from("<html><script>alert(1)</script>"), cookie);
    expect(html.status).toBe(415);
    expect(await html.json()).toEqual({ error: "unsupported_video" });
  });

  it("plays no video to a visitor, used in an article or not, exactly as a missing one", async () => {
    const { app, cookie, services } = await setup();
    const { id } = await (await upload(app, mp4(), cookie)).json();
    const asVisitor = async (vid: string) => {
      const res = await app.request(`/api/videos/${vid}`);
      return `${res.status} ${await res.text()}`;
    };
    expect((await asVisitor(MISSING)).startsWith("404")).toBe(true);
    expect(await asVisitor(id)).toBe(await asVisitor(MISSING));
    services.reading.createArticle({ title: "有影片", body: `看這段\n\n![](/api/videos/${id})` });
    expect(await asVisitor(id)).toBe(await asVisitor(MISSING));
    expect((await app.request(`/api/videos/${id}`, { headers: { cookie } })).status).toBe(200);
  });
});
