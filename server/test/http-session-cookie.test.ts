import { describe, it, expect } from "vitest";
import { makeApp, login } from "./helpers";
import { createSite } from "../src/http/site";

const me = (app: any, cookie: string) => app.request("/api/auth/me", { headers: { cookie } });
const owner = async (app: any, cookie: string) => (await (await me(app, cookie)).json()).owner as boolean;
/** the cookie a login made, as the browser had it before __Host-: the same token under ts_session */
const asBefore = (cookie: string) => cookie.replace(/^__Host-ts_session=/, "ts_session=");

describe("the session cookie over https is __Host-", () => {
  it("is set host-only, Secure, on path /", async () => {
    const { app } = makeApp();
    const res = await app.request("/api/auth/login", {
      method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "1.1.1.1" },
      body: JSON.stringify({ password: "correct horse battery" }),
    });
    const set = res.headers.get("set-cookie")!;
    expect(set).toMatch(/^__Host-ts_session=[^;]+; /);
    for (const part of ["Secure", "Path=/", "HttpOnly", "SameSite=Lax"]) expect(set).toContain(part);
    expect(set).not.toMatch(/Domain=/i);
  });

  it("moves a browser signed in before it over: still signed in, given the __Host- cookie, the old one cleared", async () => {
    const { app } = makeApp();
    const before = asBefore(await login(app));
    const res = await me(app, before);
    expect((await res.json()).owner).toBe(true);
    const set = res.headers.get("set-cookie")!;
    expect(set).toMatch(/^__Host-ts_session=[^;]+; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax/);
    expect(set).toMatch(/, ts_session=; Max-Age=0; Path=\/; Secure/);
    const moved = set.split(";")[0]!;
    expect(await owner(app, moved)).toBe(true);
  });

  it("never lets a ts_session shadow the __Host- one (another host under the site can set ts_session, not __Host-)", async () => {
    const { app } = makeApp();
    const mine = await login(app);
    // a ts_session set from elsewhere does not sign this browser out
    expect(await owner(app, `${mine}; ts_session=junk`)).toBe(true);
    expect(await owner(app, `ts_session=junk; ${mine}`)).toBe(true);
    // and a __Host- cookie that is no longer good is not rescued by a ts_session next to it
    const other = asBefore(await login(app));
    expect(await owner(app, `__Host-ts_session=stale; ${other}`)).toBe(false);
  });

  it("asks nothing of a browser with the __Host- cookie (no new cookie on each request)", async () => {
    const { app } = makeApp();
    const res = await me(app, await login(app));
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("logging out clears both names", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const res = await app.request("/api/auth/logout", { method: "POST", headers: { cookie } });
    expect(res.status).toBe(204);
    const set = res.headers.get("set-cookie")!;
    expect(set).toMatch(/^__Host-ts_session=; Max-Age=0; Path=\/; Secure/);
    expect(set).toMatch(/, ts_session=; Max-Age=0; Path=\/; Secure/);
  });
});

describe("the session cookie over plain http (development, e2e)", () => {
  it("is ts_session: browsers take a __Host- cookie only over https", async () => {
    const { app } = makeApp({ cookieSecure: false });
    const cookie = await login(app);
    expect(cookie).toMatch(/^ts_session=/);
    const res = await me(app, cookie);
    expect((await res.json()).owner).toBe(true);
    expect(res.headers.get("set-cookie")).toBeNull();
    const out = await app.request("/api/auth/logout", { method: "POST", headers: { cookie } });
    expect(out.headers.get("set-cookie")).toBe("ts_session=; Max-Age=0; Path=/");
  });
});

describe("nosniff", () => {
  it("is on every answer: the API's JSON, refusals and the static pages alike", async () => {
    const { app } = makeApp();
    for (const [path, init] of [
      ["/api/spaces", {}],
      ["/api/auth/me", {}],
      ["/api/no-such-thing", {}],
      ["/api/health", {}],
      ["/api/spaces", { method: "POST", headers: { origin: "https://evil.example" } }],
    ] as const) {
      const res = await app.request(path, init);
      expect(res.headers.get("x-content-type-options"), path).toBe("nosniff");
    }
  });

  it("is on a host no account answers on", async () => {
    const site = createSite({ appFor: () => undefined, checkHealth: () => true });
    const res = await site.request("/api/spaces", { headers: { host: "nobody.example" } });
    expect(res.status).toBe(404);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
