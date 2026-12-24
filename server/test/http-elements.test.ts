import { liveElements } from "./helpers";
import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";

const sticky = (id: string) => ({ id, kind: "sticky", text: "重點", data: { type: "embeddable", x: 0 } });

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  ctx.services.spaces.create("hidden"); ctx.services.spaces.create("public");
  return { ...ctx, cookie };
}
const put = (app: any, space: string, body: unknown, cookie?: string) =>
  app.request(`/api/spaces/${space}/elements`, { method: "PUT", ...json(body, cookie) });

describe("elements API", () => {
  it("saves and reads back for the owner", async () => {
    const { app, cookie } = await setup();
    const res = await put(app, "s1", { upserts: [sticky("e1")], deletes: [] }, cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ savedAt: 1000, versions: { e1: 1 }, conflicts: [], revision: expect.any(Number) });
    const got = await (await app.request("/api/spaces/s1/elements", { headers: { cookie } })).json();
    expect(got.space.id).toBe("s1");
    expect(got.elements.map((e: any) => e.id)).toEqual(["e1"]);
  });

  it("answers a visitor with the same 401 for any space and a missing one", async () => {
    const { app } = await setup();
    const space = await app.request("/api/spaces/s1/elements");
    const missing = await app.request("/api/spaces/zzz/elements");
    expect(space.status).toBe(401);
    expect(await space.text()).toBe(await missing.text());
  });

  it("takes no new text card: they are gone", async () => {
    const { app, cookie } = await setup();
    const res = await put(app, "s1", { upserts: [{ id: "m1", kind: "markdown", text: "# 筆記", data: {} }], deletes: [] }, cookie);
    expect(res.status).toBe(400);
  });

  it("saves a rectangle, ellipse or plain text card (an old tab's, an old undo's) as the sticky note it became", async () => {
    const { app, cookie } = await setup();
    const shaped = {
      id: "r1", kind: "sticky", text: "框卡",
      data: { type: "embeddable", x: 0, strokeColor: "transparent", backgroundColor: "transparent", customData: { kind: "sticky", shape: "ellipse", fill: "#a0c4ff" } },
    };
    expect((await put(app, "s1", { upserts: [shaped, sticky("e1")], deletes: [] }, cookie)).status).toBe(200);
    const got = await (await app.request("/api/spaces/s1/elements", { headers: { cookie } })).json();
    const saved = got.elements.find((e: any) => e.id === "r1");
    expect(saved.text).toBe("框卡");
    expect(saved.data).toEqual({
      type: "embeddable", x: 0, strokeColor: "#bbbbbb", backgroundColor: "#a0c4ff", customData: { kind: "sticky", textAlign: "center", verticalAlign: "middle" },
    });
    expect(got.elements.find((e: any) => e.id === "e1").data).toEqual({ type: "embeddable", x: 0 });
  });

  it("rejects visitors writing", async () => {
    const { app } = await setup();
    expect((await put(app, "s2", { upserts: [sticky("e1")], deletes: [] })).status).toBe(401);
  });

  it("rejects the whole batch when one element is invalid", async () => {
    const { app, cookie, services } = await setup();
    const bad = [
      { upserts: [sticky("ok"), { ...sticky("bad id!") }], deletes: [] },
      { upserts: [sticky("ok"), { ...sticky("k"), kind: "video" }], deletes: [] },
      { upserts: [sticky("ok"), { ...sticky("t"), text: "x".repeat(200_001) }], deletes: [] },
      { upserts: [sticky("ok"), { id: "d", kind: "sticky", text: "" }], deletes: [] },
      { upserts: [sticky("ok"), sticky("ok")], deletes: [] },
      { upserts: [sticky("ok")], deletes: ["bad id!"] },
      { upserts: [sticky("ok")], deletes: ["ok"] },
      { upserts: [sticky("ok"), { id: "img", kind: "image", text: "", data: { type: "image", fileId: "../pwned" } }], deletes: [] },
      { upserts: [sticky("ok"), { id: "img", kind: "image", text: "", data: { type: "image", fileId: null } }], deletes: [] },
      { upserts: [sticky("ok"), { id: "emb", kind: "embed", text: "", data: { type: "embeddable", link: "javascript:alert(1)" } }], deletes: [] },
      { upserts: [sticky("ok"), { id: "emb", kind: "embed", text: "", data: { type: "embeddable", link: null } }], deletes: [] },
      { upserts: [sticky("ok"), { id: "emb", kind: "embed", text: "", data: { type: "rectangle", link: "https://example.com/" } }], deletes: [] },
      // each kind is the Excalidraw type it is drawn as: never the frame that loads a web page by itself
      { upserts: [sticky("ok"), { id: "f", kind: "shape", text: "", data: { type: "iframe", customData: { generationData: { status: "done", html: "<p>x</p>" } } } }], deletes: [] },
      { upserts: [sticky("ok"), { id: "f", kind: "shape", text: "", data: { type: "magicframe" } }], deletes: [] },
      { upserts: [sticky("ok"), { id: "f", kind: "shape", text: "", data: { type: "image", fileId: "../pwned" } }], deletes: [] },
      { upserts: [sticky("ok"), { id: "f", kind: "shape", text: "", data: {} }], deletes: [] },
      { upserts: [sticky("ok"), { id: "f", kind: "shape", text: "", data: null }], deletes: [] },
      { upserts: [sticky("ok"), { id: "f", kind: "sticky", text: "", data: { type: "iframe" } }], deletes: [] },
      { upserts: [sticky("ok"), { id: "f", kind: "quote", text: "", data: { type: "iframe" } }], deletes: [] },
      { upserts: [sticky("ok"), { id: "f", kind: "frame", text: "", data: { type: "iframe" } }], deletes: [] },
      { upserts: [sticky("ok"), { id: "f", kind: "image", text: "", data: { type: "iframe", fileId: "A".repeat(22) } }], deletes: [] },
      { upserts: Array.from({ length: 2001 }, (_, i) => sticky(`e${i}`)), deletes: [] },
    ];
    for (const body of bad) {
      const res = await put(app, "s1", body, cookie);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_body" });
    }
    expect(liveElements(services, "s1")).toEqual([]);
  });

  it("saves an embedded web page or video", async () => {
    const { app, cookie, services } = await setup();
    const embed = { id: "emb", kind: "embed", text: "訪談\nhttps://youtu.be/dQw4w9WgXcQ", data: { type: "embeddable", link: "https://youtu.be/dQw4w9WgXcQ" } };
    const res = await put(app, "s1", { upserts: [embed], deletes: [] }, cookie);
    expect(res.status).toBe(200);
    expect(liveElements(services, "s1").map((e) => e.kind)).toEqual(["embed"]);
  });

  it("returns 409 when an id belongs to another space and writes nothing", async () => {
    const { app, cookie, services } = await setup();
    await put(app, "s2", { upserts: [sticky("taken")], deletes: [] }, cookie);
    const res = await put(app, "s1", { upserts: [sticky("fresh"), sticky("taken")], deletes: [] }, cookie);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "element_in_other_space", id: "taken" });
    expect(liveElements(services, "s1")).toEqual([]);
  });

  it("returns 404 for unknown spaces and 413 for oversized bodies", async () => {
    const { app, cookie } = await setup();
    expect((await put(app, "zzz", { upserts: [sticky("e1")], deletes: [] }, cookie)).status).toBe(404);
    const huge = { upserts: [{ ...sticky("e1"), data: { type: "embeddable", blob: "x".repeat(11 * 1024 * 1024) } }], deletes: [] };
    const res = await put(app, "s1", huge, cookie);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "payload_too_large" });
  });

  it("answers conflicts with 200 and the elements the server kept", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const space = await (await app.request("/api/spaces", { method: "POST", ...json({ name: "書" }, cookie) })).json();
    const put = (body: unknown) => app.request(`/api/spaces/${space.id}/elements`, { method: "PUT", ...json(body, cookie) });
    const e = { id: "e1", kind: "sticky", text: "a", data: { type: "embeddable" } };
    await put({ upserts: [e], deletes: [], base: { e1: 0 } });
    await put({ upserts: [{ ...e, text: "b" }], deletes: [], base: { e1: 1 } });
    const res = await put({ upserts: [{ ...e, text: "stale" }], deletes: [], base: { e1: 1 } });
    expect(res.status).toBe(200);
    expect((await res.json()).conflicts).toEqual([{ id: "e1", version: 2, deleted: false }]);
    expect((await put({ upserts: [], deletes: [], base: { e1: -1 } })).status).toBe(400);
  });
});

