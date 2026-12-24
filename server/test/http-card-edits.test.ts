import { describe, it, expect } from "vitest";
import { buildArrow, buildCard, buildEmbed } from "@think/shared";
import { makeApp, login, json } from "./helpers";

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  ctx.services.spaces.create("A"); ctx.services.spaces.create("B");
  const card = buildCard({ kind: "sticky", text: "想法", x: 0, y: 0, index: "a0" });
  const other = buildCard({ kind: "sticky", text: "另一張", x: 400, y: 0, index: "a1" });
  const embed = buildEmbed({ url: "https://example.com/a", title: "例子", x: 0, y: 400, index: "a2" });
  ctx.services.canvas.save("s1", { upserts: [card, other, embed], deletes: [] });
  return { ...ctx, cookie, card, other, embed };
}
const patch = (app: any, id: string, body: unknown, cookie?: string) =>
  app.request(`/api/cards/${id}`, { method: "PATCH", ...json(body, cookie) });
const remove = (app: any, id: string, base: number | undefined, cookie?: string) =>
  app.request(`/api/cards/${id}${base === undefined ? "" : `?base=${base}`}`, { method: "DELETE", headers: cookie ? { cookie } : {} });
const live = (services: any, space: string) => services.canvas.open("owner", space)!.elements;

describe("editing cards from the card wall", () => {
  it("hands each card its latest copy's element and version", async () => {
    const { app, cookie, card } = await setup();
    const { cards } = await (await app.request("/api/cards?kind=sticky", { headers: { cookie } })).json();
    expect(cards.find((c: any) => c.id === card.id)).toMatchObject({ elementId: card.id, version: 1 });
  });

  it("hands one card as the wall shows it", async () => {
    const { app, cookie, card } = await setup();
    expect(await (await app.request(`/api/cards/${card.id}`, { headers: { cookie } })).json()).toMatchObject({ kind: "sticky", text: "想法", elementId: card.id });
    expect((await app.request("/api/cards/nope", { headers: { cookie } })).status).toBe(404);
    expect((await app.request(`/api/cards/${card.id}`)).status).toBe(401);
  });

  it("changes a sticky's text and colour", async () => {
    const { app, cookie, card, services } = await setup();
    const res = await patch(app, card.id, { base: 1, text: "新的想法", color: "#caffbf" }, cookie);
    expect(res.status).toBe(200);
    const { card: wall } = await res.json();
    expect(wall).toMatchObject({ kind: "sticky", id: card.id, text: "新的想法", version: 2, look: { backgroundColor: "#caffbf" } });
    const saved = live(services, "s1").find((e: any) => e.id === card.id);
    expect(saved).toMatchObject({ text: "新的想法", version: 2 });
    expect(saved.data.backgroundColor).toBe("#caffbf");
  });

  it("changes every copy of a shared card, and their spaces see it", async () => {
    const { app, cookie, card, services } = await setup();
    const placed = services.canvas.place("s2", card.id);
    const before = services.canvas.open("owner", "s2")!.cardRevision;
    const res = await patch(app, card.id, { base: 1, text: "大家都變" }, cookie);
    expect(res.status).toBe(200);
    expect(live(services, "s2").find((e: any) => e.id === placed.element.id).text).toBe("大家都變");
    expect(services.canvas.open("owner", "s2")!.cardRevision).toBeGreaterThan(before);
    expect((await res.json()).card.placements).toHaveLength(2);
  });

  it("gives a sticky a title, every copy of it, and takes it off", async () => {
    const { app, cookie, card, services } = await setup();
    const placed = services.canvas.place("s2", card.id);
    const res = await patch(app, card.id, { base: 1, title: "  複利效應  " }, cookie);
    expect(res.status).toBe(200);
    expect((await res.json()).card.look.customData.title).toBe("複利效應");
    expect(live(services, "s1").find((e: any) => e.id === card.id)).toMatchObject({ text: "想法", data: { customData: { title: "複利效應" } } });
    expect(live(services, "s2").find((e: any) => e.id === placed.element.id).data.customData.title).toBe("複利效應");
    expect((await patch(app, card.id, { base: 2, title: "" }, cookie)).status).toBe(200);
    expect(live(services, "s1").find((e: any) => e.id === card.id).data.customData).not.toHaveProperty("title");
  });

  it("finds a sticky on the wall by its title", async () => {
    const { app, cookie, card } = await setup();
    await patch(app, card.id, { base: 1, title: "複利效應" }, cookie);
    const { cards } = await (await app.request(`/api/cards?q=${encodeURIComponent("複利")}`, { headers: { cookie } })).json();
    expect(cards.map((c: any) => c.id)).toEqual([card.id]);
  });

  it("does not change an embed: embeds are not cards (2026-12-10)", async () => {
    const { app, cookie, embed, services } = await setup();
    expect((await patch(app, embed.id, { base: 1, title: "新標題" }, cookie)).status).toBe(400);
    expect(await (await patch(app, embed.id, { base: 1, text: "x" }, cookie)).json()).toEqual({ error: "not_editable" });
    expect((await remove(app, embed.id, 1, cookie)).status).toBe(400);
    expect(live(services, "s1").some((e: any) => e.id === embed.id)).toBe(true);
  });

  it("writes nothing over a change made since, and says what it is now", async () => {
    const { app, cookie, card, services } = await setup();
    const res0 = await patch(app, card.id, { base: 1, text: "第一次" }, cookie);
    expect(res0.status).toBe(200);
    const res = await patch(app, card.id, { base: 1, text: "舊的分頁" }, cookie);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "conflict", card: { text: "第一次", version: 2 } });
    expect(live(services, "s1").find((e: any) => e.id === card.id).text).toBe("第一次");
  });

  it("answers what cannot be edited", async () => {
    const { app, cookie, card, embed, services } = await setup();
    expect((await patch(app, "nope", { base: 1, text: "x" }, cookie)).status).toBe(404);
    expect((await patch(app, card.id, { base: 1, url: "https://example.com" }, cookie)).status).toBe(400);
    expect((await patch(app, embed.id, { base: 1, text: "x" }, cookie)).status).toBe(400);
    expect((await patch(app, card.id, { base: 1, color: "red" }, cookie)).status).toBe(400);
    expect((await patch(app, card.id, { base: 1 }, cookie)).status).toBe(400);
    expect((await patch(app, card.id, { text: "x" }, cookie)).status).toBe(400);
    const frame = { id: "f1", kind: "frame" as const, text: "框", data: { type: "frame", x: 0, y: 0, width: 10, height: 10, name: "框" } };
    services.canvas.save("s1", { upserts: [frame], deletes: [] });
    expect(await (await patch(app, "f1", { base: 1, text: "x" }, cookie)).json()).toEqual({ error: "not_editable" });
    services.spaces.delete("s1");
    expect((await patch(app, card.id, { base: 1, text: "x" }, cookie)).status).toBe(404);
  });

  it("deletes a card from every space it is in", async () => {
    const { app, cookie, card, services } = await setup();
    services.canvas.place("s2", card.id);
    const revision = services.canvas.open("owner", "s1")!.revision;
    const res = await remove(app, card.id, 1, cookie);
    expect(res.status).toBe(204);
    expect(live(services, "s1").some((e: any) => e.id === card.id)).toBe(false);
    expect(live(services, "s2")).toHaveLength(0);
    expect(services.canvas.open("owner", "s1")!.revision).toBeGreaterThan(revision);
    const { cards } = await (await app.request("/api/cards", { headers: { cookie } })).json();
    expect(cards.some((c: any) => c.id === card.id)).toBe(false);
    expect((await remove(app, card.id, 1, cookie)).status).toBe(404);
  });

  it("takes the arrows on a deleted card with it", async () => {
    const { app, cookie, card, other, services } = await setup();
    const { arrow, from, to } = buildArrow({ from: card, to: other, index: "a3" });
    services.canvas.save("s1", { upserts: [from, to, arrow], deletes: [] });
    const version = live(services, "s1").find((e: any) => e.id === card.id).version;
    expect((await remove(app, card.id, version, cookie)).status).toBe(204);
    const ids = live(services, "s1").map((e: any) => e.id);
    expect(ids).toContain(other.id);
    expect(ids).not.toContain(arrow.id);
  });

  it("deletes nothing when the card changed since", async () => {
    const { app, cookie, card, services } = await setup();
    services.canvas.place("s2", card.id);
    await patch(app, card.id, { base: 1, text: "改過了" }, cookie);
    const res = await remove(app, card.id, 1, cookie);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "conflict", card: { text: "改過了" } });
    expect(live(services, "s1").some((e: any) => e.id === card.id)).toBe(true);
    expect(live(services, "s2")).toHaveLength(1);
    expect((await remove(app, card.id, undefined, cookie)).status).toBe(400);
  });

  it("leaves highlights' cards to the highlight", async () => {
    const { app, cookie, services } = await setup();
    const item = services.highlights.create({ quote: "引文", color: "yellow" });
    services.highlights.place("s1", item.highlight.id);
    const quote = live(services, "s1").find((e: any) => e.kind === "quote");
    expect(await (await patch(app, quote.id, { base: quote.version, text: "x" }, cookie)).json()).toEqual({ error: "not_editable" });
    expect((await remove(app, quote.id, quote.version, cookie)).status).toBe(400);
  });

  it("is the owner's alone: one refusal, whatever is asked", async () => {
    const { app, card } = await setup();
    const bodies = new Set<string>();
    for (const res of [
      await patch(app, card.id, { base: 1, text: "x" }), await patch(app, "nope", {}),
      await remove(app, card.id, 1), await remove(app, "nope", undefined),
    ]) {
      expect(res.status).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
  });
});
