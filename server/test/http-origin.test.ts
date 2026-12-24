import { describe, it, expect } from "vitest";
import { makeApp, login, PASSWORD } from "./helpers";

const SITE = "think.example";
const request = (app: any, path: string, method: string, headers: Record<string, string>, body?: unknown) =>
  app.request(path, {
    method, headers: { host: SITE, "content-type": "application/json", ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

describe("writes from another site", () => {
  it("are refused when the browser says the request comes from elsewhere", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    for (const origin of ["https://evil.example", "null", "https://think.example.evil.example", "http://think.example:8080"]) {
      const res = await request(app, "/api/spaces", "POST", { origin, cookie }, { name: "x" });
      expect(res.status, origin).toBe(origin === "http://think.example:8080" ? 201 : 403);
      if (res.status === 403) expect(await res.json()).toEqual({ error: "bad_origin" });
    }
    const login403 = await request(app, "/api/auth/login", "POST", { origin: "https://evil.example" }, { password: PASSWORD });
    expect(login403.status).toBe(403);
    expect(login403.headers.get("set-cookie")).toBeNull();
  });

  it("are taken from the site itself, from a browser extension, from a client without an origin, and with an API token", async () => {
    const { app } = makeApp({ apiToken: "t".repeat(32) });
    const cookie = await login(app);
    expect((await request(app, "/api/spaces", "POST", { origin: `https://${SITE}`, cookie }, { name: "a" })).status).toBe(201);
    expect((await request(app, "/api/spaces", "POST", { origin: `HTTPS://${SITE.toUpperCase()}`, cookie }, { name: "b" })).status).toBe(201);
    expect((await request(app, "/api/spaces", "POST", { origin: "chrome-extension://abcdefghijklmnop", cookie }, { name: "c" })).status).toBe(201);
    expect((await request(app, "/api/spaces", "POST", { cookie }, { name: "d" })).status).toBe(201);
    expect((await request(app, "/api/spaces", "POST", { origin: "https://evil.example", authorization: `Bearer ${"t".repeat(32)}` }, { name: "e" })).status).toBe(201);
  });

  it("go by the Host (Caddy and the vite proxy keep it), never X-Forwarded-Host, which a client sends as it likes", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    expect((await request(app, "/api/spaces", "POST", { host: SITE, origin: `https://${SITE}`, cookie }, { name: "a" })).status).toBe(201);
    // another account's page (a sibling host: the same site to the browser) cannot pass for this one
    const forged = { host: SITE, "x-forwarded-host": "bob.thinkspace.page", origin: "https://bob.thinkspace.page", cookie };
    expect((await request(app, "/api/spaces", "POST", forged, { name: "b" })).status).toBe(403);
  });

  it("do not touch reads, which carry nothing hidden to a visitor anyway", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    expect((await request(app, "/api/spaces", "GET", { origin: "https://evil.example", cookie })).status).toBe(200);
    expect((await request(app, "/api/auth/me", "GET", { origin: "https://evil.example", cookie })).status).toBe(200);
  });
});
