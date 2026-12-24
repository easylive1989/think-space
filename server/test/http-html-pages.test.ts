import { describe, it, expect } from "vitest";
import { makeApp, login } from "./helpers";

const MISSING = "00000000-0000-4000-8000-000000000000";
const PAGE = "<!doctype html><title>引擎</title><canvas></canvas><script type=module>document.title='跑了'</script>";
const upload = (app: any, body: string | Uint8Array, cookie?: string, query = "") =>
  app.request(`/api/pages${query}`, { method: "POST", headers: { "content-type": "text/html", ...(cookie ? { cookie } : {}) }, body });

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  return { ...ctx, cookie };
}

describe("html pages api", () => {
  it("lets the owner upload a page and sends it back sandboxed, unable to reach the network", async () => {
    const { app, cookie } = await setup();
    const res = await upload(app, PAGE, cookie);
    expect(res.status).toBe(201);
    const { id, title, bytes, existing } = await res.json();
    expect([title, bytes, existing]).toEqual(["引擎", Buffer.byteLength(PAGE), false]);
    const page = await app.request(`/api/pages/${id}`, { headers: { cookie } });
    expect(page.status).toBe(200);
    expect(await page.text()).toBe(PAGE);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const csp = page.headers.get("content-security-policy")!;
    expect(csp).toContain("sandbox allow-scripts;");
    expect(csp).not.toContain("allow-same-origin");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src data: blob:");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("webrtc 'block'");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).not.toMatch(/https?:|\*/);
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(page.headers.get("etag")).toMatch(/^"[0-9a-f]{64}"$/);
    const again = await app.request(`/api/pages/${id}`, { headers: { cookie, "if-none-match": page.headers.get("etag")! } });
    expect(again.status).toBe(304);
  });

  it("names a page as asked, and tells the owner its name and size", async () => {
    const { app, cookie } = await setup();
    const { id } = await (await upload(app, PAGE, cookie, `?title=${encodeURIComponent("火箭引擎")}`)).json();
    const info = await app.request(`/api/pages/${id}/info`, { headers: { cookie } });
    expect(await info.json()).toEqual({ id, title: "火箭引擎", bytes: Buffer.byteLength(PAGE) });
    expect((await app.request(`/api/pages/${MISSING}/info`, { headers: { cookie } })).status).toBe(404);
  });

  it("keeps the same file once", async () => {
    const { app, cookie } = await setup();
    const first = await (await upload(app, PAGE, cookie)).json();
    const again = await upload(app, PAGE, cookie, "?title=別的名字");
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ id: first.id, title: "引擎", existing: true });
  });

  it("refuses visitors and what is not a page or is too big", async () => {
    const { app, cookie } = await setup();
    expect((await upload(app, PAGE)).status).toBe(401);
    expect((await app.request(`/api/pages/${MISSING}/info`)).status).toBe(401);
    const text = await upload(app, "just text", cookie);
    expect([text.status, await text.json()]).toEqual([415, { error: "not_html" }]);
    const big = await upload(app, `<html>${" ".repeat(5_000_000)}</html>`, cookie);
    expect([big.status, await big.json()]).toEqual([413, { error: "too_large" }]);
  });

  it("shows a visitor no page at all, used in an article or not, exactly as a missing one", async () => {
    const { app, cookie, services } = await setup();
    const { id } = await (await upload(app, PAGE, cookie)).json();
    const asVisitor = async (pid: string) => {
      const res = await app.request(`/api/pages/${pid}`);
      return `${res.status} ${await res.text()}`;
    };
    expect((await asVisitor(MISSING)).startsWith("404")).toBe(true);
    expect(await asVisitor(id)).toBe(await asVisitor(MISSING));
    services.reading.createArticle({ title: "有圖", body: `看這個\n\n![引擎](/api/pages/${id})` });
    expect(await asVisitor(id)).toBe(await asVisitor(MISSING));
    expect((await app.request(`/api/pages/${id}`, { headers: { cookie } })).status).toBe(200);
  });
});
