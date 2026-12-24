import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";

/** a card made on the card wall's API (from an article), in no board */
async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  ctx.services.spaces.create("A");
  const make = (body: unknown, who = cookie) => ctx.app.request("/api/cards", { method: "POST", ...json(body, who) });
  const res = await make({ title: "邊際報酬遞減", text: "投入越多，每多一單位帶來的效果越少。" });
  const made = res.status === 201 ? (await res.json()).card : undefined;
  return { ...ctx, cookie, make, res, made };
}
const get = (app: any, path: string, cookie?: string) => app.request(path, { headers: cookie ? { cookie } : {} });

describe("a card made outside any board", () => {
  it("is made with a title and a text, in no board", async () => {
    const { res, made } = await setup();
    expect(res.status).toBe(201);
    expect(made).toMatchObject({ kind: "sticky", text: "投入越多，每多一單位帶來的效果越少。", placements: [], version: 1 });
    expect(made.look.customData.title).toBe("邊際報酬遞減");
    expect(made.elementId).toEqual(expect.any(String));
  });

  it("takes a title alone or a text alone, and refuses neither", async () => {
    const { make } = await setup();
    expect((await make({ title: "只有標題", text: "" })).status).toBe(201);
    expect((await make({ text: "只有內文" })).status).toBe(201);
    expect((await make({ title: "  ", text: " \n" })).status).toBe(400);
    expect((await make({ title: "x".repeat(101), text: "" })).status).toBe(201);
  });

  it("is the owner's alone: a visitor gets the one 401, a read-only token a 403", async () => {
    const { app, make, cookie } = await setup();
    expect((await app.request("/api/cards", { method: "POST", ...json({ text: "訪客" }) })).status).toBe(401);
    const { token } = await (await app.request("/api/tokens", { method: "POST", ...json({ name: "讀", readOnly: true }, cookie) })).json();
    const res = await app.request("/api/cards", {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ text: "讀" }),
    });
    expect(res.status).toBe(403);
    expect((await make({ text: "擁有者" })).status).toBe(201);
  });

  it("is on the card wall, and opens by its element's id", async () => {
    const { app, cookie, made } = await setup();
    const { cards } = await (await get(app, "/api/cards", cookie)).json();
    expect(cards.map((c: any) => c.elementId)).toContain(made.elementId);
    expect(await (await get(app, `/api/cards/${made.elementId}`, cookie)).json()).toMatchObject({ elementId: made.elementId, placements: [] });
  });

  it("puts no board anywhere: not in the list, not openable, not searched, not a mention", async () => {
    const { app, cookie, made } = await setup();
    const spaces = await (await get(app, "/api/spaces", cookie)).json();
    expect(spaces.map((s: any) => s.name)).toEqual(["A"]);
    const boxId: string = (await (await get(app, `/api/elements/lookup?ids=${made.elementId}`, cookie)).json())[0].spaceId;
    expect((await get(app, `/api/spaces/${boxId}`, cookie)).status).toBe(404);
    expect((await get(app, `/api/spaces/${boxId}/elements`, cookie)).status).toBe(404);
    const [asMention] = await (await get(app, `/api/elements/lookup?ids=${boxId}`, cookie)).json();
    expect(asMention.status).not.toBe("ok");
    const found = await (await get(app, `/api/search?q=${encodeURIComponent("卡片")}`, cookie)).json();
    expect(found.spaces).toEqual([]);
  });

  it("is found by its title: a mention names it so, search and [[ find it", async () => {
    const { app, cookie, made } = await setup();
    const [summary] = await (await get(app, `/api/elements/lookup?ids=${made.elementId}`, cookie)).json();
    expect(summary).toMatchObject({ status: "ok", kind: "sticky", label: "邊際報酬遞減", spaceName: "" });
    expect(summary.placements ?? []).toEqual([]);
    const found = await (await get(app, `/api/search?q=${encodeURIComponent("報酬遞減")}`, cookie)).json();
    expect(found.elements.map((e: any) => e.element.id)).toContain(made.elementId);
    const offered = await (await get(app, `/api/elements/search?q=${encodeURIComponent("報酬")}`, cookie)).json();
    expect(JSON.stringify(offered)).toContain(made.elementId);
  });

  it("goes into a board as the same card, and stays when the board's copy goes", async () => {
    const { app, cookie, made, services } = await setup();
    const placed = await app.request("/api/spaces/s1/cards", { method: "POST", ...json({ from: made.elementId }, cookie) });
    expect(placed.status).toBe(200);
    const { element } = await placed.json();
    const wall = await (await get(app, `/api/cards/${made.elementId}`, cookie)).json();
    expect(wall.placements).toEqual([{ id: element.id, spaceId: "s1", spaceName: "A" }]);
    const [summary] = await (await get(app, `/api/elements/lookup?ids=${made.elementId}`, cookie)).json();
    expect(summary.placements.map((p: any) => p.spaceId)).toEqual(["s1"]);

    // written on the board: the wall and the mention follow
    const copy = services.canvas.open("owner", "s1")!.elements.find((e: any) => e.id === element.id)!;
    services.canvas.save("s1", { upserts: [{ id: copy.id, kind: copy.kind, text: "白板上改的", data: copy.data }], deletes: [], base: { [copy.id]: copy.version } });
    expect((await (await get(app, `/api/cards/${made.elementId}`, cookie)).json()).text).toBe("白板上改的");

    // the board's copy deleted: the card is still on the wall, in no board
    const now = services.canvas.open("owner", "s1")!.elements.find((e: any) => e.id === element.id)!;
    services.canvas.save("s1", { upserts: [], deletes: [now.id], base: { [now.id]: now.version } });
    expect(await (await get(app, `/api/cards/${made.elementId}`, cookie)).json()).toMatchObject({ text: "白板上改的", placements: [] });
  });

  it("is changed and deleted from the wall, its board copies with it", async () => {
    const { app, cookie, made } = await setup();
    await app.request("/api/spaces/s1/cards", { method: "POST", ...json({ from: made.elementId }, cookie) });
    const edited = await app.request(`/api/cards/${made.elementId}`, { method: "PATCH", ...json({ base: 1, title: "新標題", text: "新內文" }, cookie) });
    expect(edited.status).toBe(200);
    const [summary] = await (await get(app, `/api/elements/lookup?ids=${made.elementId}`, cookie)).json();
    expect(summary.label).toBe("新標題");
    const { card } = await edited.json();
    const removed = await app.request(`/api/cards/${card.elementId}?base=${card.version}`, { method: "DELETE", headers: { cookie } });
    expect(removed.status).toBe(204);
    expect((await get(app, `/api/cards/${made.elementId}`, cookie)).status).toBe(404);
    const { cards } = await (await get(app, "/api/cards", cookie)).json();
    expect(cards).toEqual([]);
  });

  it("keeps one box for every card made", async () => {
    const { make, app, cookie, made } = await setup();
    const two = (await (await make({ text: "第二張" })).json()).card;
    const boxOf = async (id: string) => (await (await get(app, `/api/elements/lookup?ids=${id}`, cookie)).json())[0].spaceId;
    expect(await boxOf(two.elementId)).toBe(await boxOf(made.elementId));
  });
});
