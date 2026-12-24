import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";

describe("groups API", () => {
  it("requires login to create, update or delete", async () => {
    const { app, services } = makeApp();
    services.groups.create("G");
    expect((await app.request("/api/groups", { method: "POST", ...json({ name: "B" }) })).status).toBe(401);
    expect((await app.request("/api/groups/s1", { method: "PATCH", ...json({ name: "C" }) })).status).toBe(401);
    expect((await app.request("/api/groups/s1", { method: "DELETE" })).status).toBe(401);
  });

  it("lets the owner manage groups", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const created = await app.request("/api/groups", { method: "POST", ...json({ name: "  小說 " }, cookie) });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: "s1", name: "小說" });
    const renamed = await app.request("/api/groups/s1", { method: "PATCH", ...json({ name: "文學" }, cookie) });
    expect(await renamed.json()).toMatchObject({ name: "文學" });
    expect((await (await app.request("/api/groups", { headers: { cookie } })).json()).map((g: any) => g.name)).toEqual(["文學"]);
    expect((await app.request("/api/groups/nope", { method: "PATCH", ...json({ name: "x" }, cookie) })).status).toBe(404);
    expect((await app.request("/api/groups/s1", { method: "DELETE", headers: { cookie } })).status).toBe(204);
    expect((await app.request("/api/groups/s1", { method: "DELETE", headers: { cookie } })).status).toBe(404);
  });

  it("validates names", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    for (const body of [{ name: "   " }, { name: "x".repeat(201) }, {}]) {
      expect((await app.request("/api/groups", { method: "POST", ...json(body, cookie) })).status).toBe(400);
    }
  });

  it("sets a space's group, refusing unknown groups", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    await app.request("/api/groups", { method: "POST", ...json({ name: "G" }, cookie) });
    await app.request("/api/spaces", { method: "POST", ...json({ name: "A" }, cookie) });
    const set = await app.request("/api/spaces/s2", { method: "PATCH", ...json({ groupId: "s1" }, cookie) });
    expect(await set.json()).toMatchObject({ groupId: "s1" });
    expect((await app.request("/api/spaces/s2", { method: "PATCH", ...json({ groupId: "nope" }, cookie) })).status).toBe(400);
    const cleared = await app.request("/api/spaces/s2", { method: "PATCH", ...json({ groupId: null }, cookie) });
    expect((await cleared.json()).groupId).toBeUndefined();
  });

  it("lists no group for visitors", async () => {
    const { app, services } = makeApp();
    services.groups.create("公開組");   // s1
    services.groups.create("秘密組");   // s2
    services.spaces.create("P");        // s3
    services.spaces.create("H");        // s4
    services.spaces.update("s3", { groupId: "s1" });
    services.spaces.update("s4", { groupId: "s2" });
    const res = await app.request("/api/groups");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    const cookie = await login(app);
    expect((await (await app.request("/api/groups", { headers: { cookie } })).json()).map((g: any) => g.id)).toEqual(["s1", "s2"]);
  });

  it("hands the owner the group of the space they open, and a visitor nothing", async () => {
    const { app, services } = makeApp();
    services.groups.create("組");   // s1
    services.spaces.create("P");        // s2
    services.spaces.update("s2", { groupId: "s1" });
    expect((await app.request("/api/spaces/s2/elements")).status).toBe(401);
    const cookie = await login(app);
    expect((await (await app.request("/api/spaces/s2/elements", { headers: { cookie } })).json()).space.groupId).toBe("s1");
  });
});
