import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";

type App = ReturnType<typeof makeApp>["app"];
const sticky = (id: string, text = "a") => ({ id, kind: "sticky" as const, text, data: { type: "embeddable" } });
const revisionOf = async (app: App, spaceId: string, cookie?: string) => {
  const res = await app.request(`/api/spaces/${spaceId}/revision`, { headers: cookie ? { cookie } : {} });
  return { status: res.status, body: await res.json(), cache: res.headers.get("cache-control") };
};
async function setup() {
  const made = makeApp();
  const cookie = await login(made.app);
  const space = await (await made.app.request("/api/spaces", { method: "POST", ...json({ name: "書" }, cookie) })).json();
  const put = (body: unknown) => made.app.request(`/api/spaces/${space.id}/elements`, { method: "PUT", ...json(body, cookie) });
  return { ...made, cookie, space, put };
}

describe("space revision", () => {
  it("bumps the revision once per save that writes something", async () => {
    const { app, cookie, space, put } = await setup();
    const start = (await revisionOf(app, space.id, cookie)).body.revision;
    const res = await (await put({ upserts: [sticky("e1"), sticky("e2")], deletes: [], base: { e1: 0, e2: 0 } })).json();
    expect(res.revision).toBe(start + 1);
    expect(await revisionOf(app, space.id, cookie)).toEqual({ status: 200, body: { revision: start + 1, cardRevision: 0 }, cache: "no-store" });
  });

  it("does not bump it for a save that only had conflicts", async () => {
    const { app, cookie, space, put } = await setup();
    await put({ upserts: [sticky("e1")], deletes: [], base: { e1: 0 } });
    await put({ upserts: [sticky("e1", "b")], deletes: [], base: { e1: 1 } });
    const before = (await revisionOf(app, space.id, cookie)).body.revision;
    const res = await (await put({ upserts: [sticky("e1", "stale")], deletes: [], base: { e1: 1 } })).json();
    expect(res.revision).toBe(before);
    expect((await revisionOf(app, space.id, cookie)).body.revision).toBe(before);
  });

  it("bumps it on rename", async () => {
    const { app, cookie, space } = await setup();
    const r0 = (await revisionOf(app, space.id, cookie)).body.revision;
    await app.request(`/api/spaces/${space.id}`, { method: "PATCH", ...json({ name: "新名字" }, cookie) });
    expect((await revisionOf(app, space.id, cookie)).body.revision).toBe(r0 + 1);
  });

  it("answers visitors for any space and a missing one alike", async () => {
    const { app, space } = await setup();
    const hidden = await revisionOf(app, space.id);
    const missing = await revisionOf(app, "no-such-space");
    expect(hidden.status).toBe(401);
    expect(hidden.body).toEqual(missing.body);
  });

  it("sends the revision with the elements", async () => {
    const { app, cookie, space, put } = await setup();
    await put({ upserts: [sticky("e1")], deletes: [], base: { e1: 0 } });
    const got = await (await app.request(`/api/spaces/${space.id}/elements`, { headers: { cookie } })).json();
    expect(got.revision).toEqual(expect.any(Number));
    expect(got.revision).toBe((await revisionOf(app, space.id, cookie)).body.revision);
  });
});
