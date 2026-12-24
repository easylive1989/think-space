import { describe, it, expect } from "vitest";
import { buildCard } from "@think/shared";
import { makeApp, login, json } from "./helpers";

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  ctx.services.spaces.create("A"); ctx.services.spaces.create("B");
  const card = buildCard({ kind: "sticky", text: "想法", x: 0, y: 0, index: "a0" });
  ctx.services.canvas.save("s1", { upserts: [card], deletes: [] });
  return { ...ctx, cookie, card };
}
const place = (app: any, space: string, body: unknown, cookie?: string) =>
  app.request(`/api/spaces/${space}/cards`, { method: "POST", ...json(body, cookie) });
const unshare = (app: any, space: string, id: string, cookie?: string) =>
  app.request(`/api/spaces/${space}/elements/${id}/unshare`, { method: "POST", ...json({}, cookie) });

describe("shared cards API", () => {
  it("puts a card into another space", async () => {
    const { app, cookie, card } = await setup();
    const res = await place(app, "s2", { from: card.id, center: { x: 500, y: 400 } }, cookie);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ element: { spaceId: "s2", text: "想法", cardId: expect.any(String), version: 1 }, revision: expect.any(Number) });
    expect(body.element.data).toMatchObject({ x: 400, y: 300 });
    const got = await (await app.request("/api/spaces/s2/elements", { headers: { cookie } })).json();
    expect(got.elements.map((e: any) => e.id)).toEqual([body.element.id]);
  });

  it("answers what cannot be placed", async () => {
    const { app, cookie, card } = await setup();
    expect((await place(app, "zzz", { from: card.id }, cookie)).status).toBe(404);
    const missing = await place(app, "s2", { from: "nope" }, cookie);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "card_not_found" });
    const again = await place(app, "s1", { from: card.id }, cookie);
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "already_in_space" });
    for (const body of [{}, { from: "bad id!" }, { from: card.id, center: { x: "1", y: 2 } }, { from: card.id, center: { x: 1 } }]) {
      expect((await place(app, "s2", body, cookie)).status).toBe(400);
    }
  });

  it("takes a copy out of its card", async () => {
    const { app, cookie, card, services } = await setup();
    const { element } = await (await place(app, "s2", { from: card.id }, cookie)).json();
    const res = await unshare(app, "s2", element.id, cookie);
    expect(res.status).toBe(200);
    expect(services.canvas.open("owner", "s2")!.elements[0]!.cardId).toBeUndefined();
    expect((await unshare(app, "s1", element.id, cookie)).status).toBe(404);
  });

  it("is the owner's alone", async () => {
    const { app, card } = await setup();
    expect((await place(app, "s2", { from: card.id })).status).toBe(401);
    expect((await unshare(app, "s1", card.id)).status).toBe(401);
  });

  it("hands an open canvas its shared cards alone, as visible as the whole canvas", async () => {
    const { app, cookie, card, services } = await setup();
    const { element } = await (await place(app, "s2", { from: card.id }, cookie)).json();
    const plain = buildCard({ kind: "sticky", text: "單獨", x: 0, y: 0, index: "a1" });
    services.canvas.save("s2", { upserts: [plain], deletes: [] });
    services.canvas.save("s1", { upserts: [{ ...card, text: "改了" }], deletes: [] });
    const full = await (await app.request("/api/spaces/s2/elements", { headers: { cookie } })).json();
    expect(full.cardRevision).toBe(1);
    const res = await app.request("/api/spaces/s2/elements?shared=1", { headers: { cookie } });
    const body = await res.json();
    expect(body.elements.map((e: any) => [e.id, e.text])).toEqual([[element.id, "改了"]]);
    expect(body).toMatchObject({ cardRevision: 1, sharedCards: { [element.id]: [{ id: card.id, spaceId: "s1", spaceName: "A" }] } });
    // visitors get the same 401 as for a missing space
    const visitor = await app.request("/api/spaces/s2/elements?shared=1");
    const missing = await app.request("/api/spaces/zzz/elements?shared=1");
    expect(visitor.status).toBe(401);
    expect(await visitor.text()).toBe(await missing.text());
  });


  it("tells an open canvas when its cards were rewritten from another space", async () => {
    const { app, cookie, card, services } = await setup();
    await place(app, "s2", { from: card.id }, cookie);
    const before = await (await app.request("/api/spaces/s2/revision", { headers: { cookie } })).json();
    expect(before).toEqual({ revision: expect.any(Number), cardRevision: 0 });
    services.canvas.save("s1", { upserts: [{ ...card, text: "改了" }], deletes: [] });
    const after = await (await app.request("/api/spaces/s2/revision", { headers: { cookie } })).json();
    expect(after).toEqual({ revision: before.revision, cardRevision: 1 });
  });
});
