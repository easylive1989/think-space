import { describe, it, expect } from "vitest";
import { buildCard } from "@think/shared";
import { makeApp, login, json } from "./helpers";

const sticky = (x: number, y: number) => buildCard({ kind: "sticky", text: "原本的卡", x, y, index: "a1" });

async function setup() {
  const made = makeApp();
  const cookie = await login(made.app);
  const space = made.services.spaces.create("工作的原則");
  const note = made.services.reading.createArticle({ title: "責任", body: "每個人都有責任" });
  const place = (spaceId: string, body: unknown, as: string | undefined = cookie) =>
    made.app.request(`/api/spaces/${spaceId}/articles`, { method: "POST", ...json(body, as) });
  return { ...made, cookie, space, note, place };
}

describe("an article put on a board (插入白板)", () => {
  it("is an article card to the right of what the board holds, which stays", async () => {
    const { services, space, note, place } = await setup();
    const old = sticky(40, 60);
    services.canvas.save(space.id, { upserts: [old], deletes: [] });
    const before = services.canvas.open(space.id)!;
    const res = await place(space.id, { articleId: note.id });
    expect(res.status).toBe(200);
    const { elementId, revision } = await res.json();
    expect(revision).toBeGreaterThan(before.revision);
    const now = services.canvas.open(space.id)!;
    expect(now.elements).toHaveLength(2);
    expect(now.elements.find((e) => e.id === old.id)).toEqual(before.elements[0]);
    const card = now.elements.find((e) => e.id === elementId)!;
    expect(card).toMatchObject({ kind: "reading", text: `[[${note.id}|]]`, data: { customData: { kind: "reading", article: note.id } } });
    const at = (e: { data: unknown }) => e.data as { x: number; y: number; width: number; index: string };
    expect(at(card).x).toBeGreaterThanOrEqual(at(old).x + at(old).width);
    expect(at(card).y).toBe(60);
    expect(at(card).index > at(old).index).toBe(true);
  });

  it("is there once; taken off, it can be put there again", async () => {
    const { services, space, note, place } = await setup();
    const { elementId } = await (await place(space.id, { articleId: note.id })).json();
    const again = await place(space.id, { articleId: note.id });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "already_in_space" });
    services.canvas.save(space.id, { upserts: [], deletes: [elementId] });
    expect((await place(space.id, { articleId: note.id })).status).toBe(200);
  });

  it("takes a web page kept as HTML too, but only articles of 文件, on free boards", async () => {
    const { app, cookie, services, space, note, place } = await setup();
    const html = await (await app.request("/api/articles", { method: "POST", ...json({ title: "網頁", body: "<p>x</p>", format: "html" }, cookie) })).json();
    expect((await place(space.id, { articleId: html.id })).status).toBe(200);
    expect((await place(space.id, { articleId: "nope" })).status).toBe(404);
    expect((await place("nope", { articleId: note.id })).status).toBe(404);
    expect((await place(space.id, {})).status).toBe(400);
    const map = services.spaces.create("心智圖", "mindmap");
    const refused = await place(map.id, { articleId: note.id });
    expect([refused.status, await refused.json()]).toEqual([409, { error: "wrong_board_kind" }]);
  });

  it("answers a visitor with the same 401, whatever exists", async () => {
    const { app, services, space, note } = await setup();
    for (const [id, articleId] of [[space.id, note.id], ["nope", "nope"]]) {
      const res = await app.request(`/api/spaces/${id}/articles`, { method: "POST", ...json({ articleId }) });
      expect([res.status, await res.json()]).toEqual([401, { error: "unauthorized" }]);
    }
    expect(services.canvas.open(space.id)!.elements).toEqual([]);
  });
});
