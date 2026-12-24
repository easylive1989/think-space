import { describe, it, expect, vi } from "vitest";
import crypto from "node:crypto";
import { makeApp, json, login } from "./helpers";

const TOKEN = "k".repeat(40);
const bearer = (token: string, ip = "2.2.2.2") => ({ authorization: `Bearer ${token}`, "x-forwarded-for": ip });

describe("API token", () => {
  it("treats a matching bearer token as the owner", async () => {
    const { app } = makeApp({ apiToken: TOKEN });
    const created = await app.request("/api/spaces", { method: "POST", ...json({ name: "藏書" }), headers: { ...json({}).headers, ...bearer(TOKEN) } });
    expect(created.status).toBe(201);
    const list = await (await app.request("/api/spaces", { headers: bearer(TOKEN) })).json();
    expect(list.map((s: { name: string }) => s.name)).toContain("藏書");
  });

  it("treats a wrong token like no token", async () => {
    const { app } = makeApp({ apiToken: TOKEN });
    const cookie = await login(app);
    await app.request("/api/spaces", { method: "POST", ...json({ name: "藏書" }, cookie) });
    const created = await app.request("/api/spaces", { method: "POST", ...json({ name: "x" }), headers: { ...json({}).headers, ...bearer("w".repeat(40)) } });
    expect(created.status).toBe(401);
    expect((await app.request("/api/spaces", { headers: bearer("w".repeat(40)) })).status).toBe(401);
  });

  it("ignores bearer tokens when THINK_API_TOKEN is not set", async () => {
    const { app } = makeApp();
    const res = await app.request("/api/spaces", { method: "POST", ...json({ name: "x" }), headers: { ...json({}).headers, ...bearer(TOKEN) } });
    expect(res.status).toBe(401);
  });

  it("slows down guessing", async () => {
    const { app } = makeApp({ apiToken: TOKEN });
    for (let i = 0; i < 5; i++) await app.request("/api/spaces", { headers: bearer(`guess${i}`.padEnd(40, "x"), "3.3.3.3") });
    const res = await app.request("/api/spaces", { headers: bearer(TOKEN, "3.3.3.3") });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "too_many_attempts" });
    // another address is not affected
    expect((await app.request("/api/spaces", { headers: bearer(TOKEN, "4.4.4.4") })).status).toBe(200);
  });

  it("compares tokens in constant time", async () => {
    const spy = vi.spyOn(crypto, "timingSafeEqual");
    const { app } = makeApp({ apiToken: TOKEN });
    await app.request("/api/spaces", { headers: bearer(TOKEN) });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
