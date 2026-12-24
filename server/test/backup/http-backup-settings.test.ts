import { describe, it, expect } from "vitest";
import { makeApp, login } from "../helpers";

describe("GET /api/settings/backup", () => {
  it("answers visitors with the same 401", async () => {
    const { app } = makeApp();
    const res = await app.request("/api/settings/backup");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("tells the owner the backup is off when R2 is not configured", async () => {
    const { app } = makeApp();
    const res = await app.request("/api/settings/backup", { headers: { cookie: await login(app) } });
    expect(await res.json()).toEqual({
      enabled: false, snapshotAt: null, snapshotError: null, verifiedAt: null, verifyError: null,
      filesPending: 0, filesFailing: 0, fileError: null, problems: [], usage: null, usageError: null, usageLimit: 10 * 1024 ** 3,
    });
  });
});

describe("POST /api/backup/now", () => {
  it("answers visitors with the same 401", async () => {
    const { app } = makeApp();
    const res = await app.request("/api/backup/now", { method: "POST" });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("says 409 backup_off when R2 is not configured", async () => {
    const { app } = makeApp();
    const res = await app.request("/api/backup/now", { method: "POST", headers: { cookie: await login(app) } });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "backup_off" });
  });
});
