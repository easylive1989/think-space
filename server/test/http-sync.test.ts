import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";

// Notion sync is gone (docs/superpowers/specs/2026-11-09-remove-notion-sync-design.md): its API with it
describe("sync API", () => {
  it("is not there any more", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    expect((await app.request("/api/sync/status", { headers: { cookie } })).status).toBe(404);
    expect((await app.request("/api/sync/resync", { method: "POST", ...json({ scope: "all" }, cookie) })).status).toBe(404);
  });

  it("answers a visitor the same as a path that never was", async () => {
    const { app } = makeApp();
    const never = await app.request("/api/never-was");
    const status = await app.request("/api/sync/status");
    expect(status.status).toBe(404);
    expect([status.status, await status.text()]).toEqual([never.status, await never.text()]);
  });

  it("queues nothing for Notion as the owner writes", async () => {
    const { app, db } = makeApp();
    const cookie = await login(app);
    expect((await app.request("/api/spaces", { method: "POST", ...json({ name: "書" }, cookie) })).status).toBe(201);
    expect((await app.request("/api/folders", { method: "POST", ...json({ name: "讀書" }, cookie) })).status).toBe(201);
    expect(db.prepare("SELECT COUNT(*) FROM spaces").pluck().get()).toBe(1);
    expect(db.prepare("SELECT COUNT(*) FROM outbox").pluck().get()).toBe(0);
  });
});
