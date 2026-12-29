import { describe, it, expect } from "vitest";
import { makeApp, login, json, PASSWORD } from "./helpers";

const attempt = (app: any, password: string, ip = "9.9.9.9") => app.request("/api/auth/login", {
  method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip },
  body: JSON.stringify({ password }) });

describe("auth", () => {
  it("logs in and sets a secure httpOnly cookie", async () => {
    const { app } = makeApp();
    const res = await attempt(app, PASSWORD);
    expect(res.status).toBe(204);
    const c = res.headers.get("set-cookie")!;
    expect(c).toMatch(/^__Host-ts_session=/);
    for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=2592000"]) expect(c).toContain(part);
    const me = await app.request("/api/auth/me", { headers: { cookie: c.split(";")[0]! } });
    expect(await me.json()).toEqual({ owner: true });
  });

  it("rejects a wrong password", async () => {
    const { app } = makeApp();
    const res = await attempt(app, "nope");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "invalid_password" });
  });

  it("blocks the 6th attempt in a minute even with the right password", async () => {
    const { app, clock } = makeApp();
    for (let i = 0; i < 5; i++) await attempt(app, "nope");
    const blocked = await attempt(app, PASSWORD);
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ error: "too_many_attempts" });
    expect((await attempt(app, PASSWORD, "8.8.8.8")).status).toBe(204);
    clock.t += 60_000;
    expect((await attempt(app, PASSWORD)).status).toBe(204);
  });

  it("counts guesses sent at the same time", async () => {
    const { app } = makeApp();
    const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => attempt(app, i === 19 ? PASSWORD : "nope")));
    expect(answers.map((r) => r.status)).toEqual([...Array(5).fill(401), ...Array(15).fill(429)]);
  });

  it("keys the limiter on the address our proxy appended, not a spoofed first value", async () => {
    const { app } = makeApp();
    for (let i = 0; i < 5; i++) await attempt(app, "nope", `10.0.0.${i}, 9.9.9.9`);
    expect((await attempt(app, "nope", "10.0.0.99, 9.9.9.9")).status).toBe(429);
  });

  it("rejects oversized login bodies before parsing them", async () => {
    const { app } = makeApp();
    const res = await attempt(app, "x".repeat(100 * 1024));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "payload_too_large" });
  });

  it("treats visitors and expired sessions as not owner", async () => {
    const { app, clock } = makeApp();
    expect(await (await app.request("/api/auth/me")).json()).toEqual({ owner: false });
    const cookie = await login(app);
    clock.t += 2_592_000_000;
    expect(await (await app.request("/api/auth/me", { headers: { cookie } })).json()).toEqual({ owner: false });
  });
});

describe("spaces API", () => {
  it("requires login to create, update or delete", async () => {
    const { app, services } = makeApp();
    services.spaces.create("A");
    expect((await app.request("/api/spaces", { method: "POST", ...json({ name: "B" }) })).status).toBe(401);
    expect((await app.request("/api/spaces/s1", { method: "PATCH", ...json({ name: "C" }) })).status).toBe(401);
    expect((await app.request("/api/spaces/s1", { method: "DELETE" })).status).toBe(401);
  });

  it("lets the owner manage spaces, and shows visitors none", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const created = await app.request("/api/spaces", { method: "POST", ...json({ name: "  書 A  " }, cookie) });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: "s1", name: "書 A" });
    expect((await (await app.request("/api/spaces", { headers: { cookie } })).json()).map((s: any) => s.id)).toEqual(["s1"]);
    const visitor = await app.request("/api/spaces");
    expect(visitor.status).toBe(401);
    expect(await visitor.json()).toEqual({ error: "unauthorized" });
    expect((await app.request("/api/spaces/s1/elements")).status).toBe(401);
    // isPublic is no part of a space: alone it is no change, and a space never says it
    expect((await app.request("/api/spaces/s1", { method: "PATCH", ...json({ isPublic: true }, cookie) })).status).toBe(400);
    expect(await (await app.request("/api/spaces/s1/elements", { headers: { cookie } })).json()).toMatchObject({ space: { id: "s1" } });
    expect((await (await app.request("/api/spaces/s1/elements", { headers: { cookie } })).json()).space).not.toHaveProperty("isPublic");
    expect((await app.request("/api/spaces/s1", { method: "DELETE", headers: { cookie } })).status).toBe(204);
    expect((await app.request("/api/spaces/s1", { method: "DELETE", headers: { cookie } })).status).toBe(404);
  });

  it("rejects oversized space bodies", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const res = await app.request("/api/spaces", { method: "POST", ...json({ name: "x".repeat(100 * 1024) }, cookie) });
    expect(res.status).toBe(413);
  });

  it("validates names", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    for (const body of [{ name: "   " }, { name: "x".repeat(201) }, {}, { name: 3 }]) {
      const res = await app.request("/api/spaces", { method: "POST", ...json(body, cookie) });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_body" });
    }
    const raw = await app.request("/api/spaces", { method: "POST",
      headers: { "content-type": "application/json", cookie }, body: "{not json" });
    expect(raw.status).toBe(400);
  });
});
