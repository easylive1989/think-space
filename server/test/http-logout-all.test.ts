import { describe, it, expect, vi } from "vitest";
import { makeApp, login, PASSWORD } from "./helpers";

const me = async (app: any, cookie: string) => (await (await app.request("/api/auth/me", { headers: { cookie } })).json()).owner;
const attempt = (app: any, password: string, ip: string) => app.request("/api/auth/login", {
  method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ password }),
});

describe("登出所有裝置", () => {
  it("ends every session, this one included; a new login works", async () => {
    const { app } = makeApp();
    const here = await login(app);
    const elsewhere = await login(app);
    expect(await me(app, elsewhere)).toBe(true);
    const res = await app.request("/api/auth/logout-all", { method: "POST", headers: { cookie: here } });
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toMatch(/^__Host-ts_session=;.*, ts_session=;/);
    expect(await me(app, here)).toBe(false);
    expect(await me(app, elsewhere)).toBe(false);
    expect(await me(app, await login(app))).toBe(true);
  });

  it("is the owner's alone", async () => {
    const { app } = makeApp();
    const res = await app.request("/api/auth/logout-all", { method: "POST" });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });
});

describe("wrong passwords from many addresses", () => {
  it("are told in the log once past 30 in a minute, but never lock the owner out", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { app } = makeApp();
      for (let i = 0; i < 29; i++) expect((await attempt(app, "nope", `10.1.${i}.1`)).status).toBe(401);
      expect(warned).not.toHaveBeenCalled();
      expect((await attempt(app, "nope", "10.1.99.1")).status).toBe(401);
      expect(warned).toHaveBeenCalledTimes(1);
      expect(warned.mock.calls[0]![0]).toMatch(/30 wrong passwords/);
      expect((await attempt(app, "nope", "10.1.98.1")).status).toBe(401);
      expect(warned).toHaveBeenCalledTimes(1);
      expect((await attempt(app, PASSWORD, "8.8.8.8")).status).toBe(204);
    } finally {
      warned.mockRestore();
    }
  });
});
