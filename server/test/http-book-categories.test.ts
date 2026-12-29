import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";

type App = ReturnType<typeof makeApp>["app"];
const send = (app: App, method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(path, body === undefined ? { method, headers: cookie ? { cookie } : {} } : { method, ...json(body, cookie) });
const names = async (app: App, cookie: string) =>
  ((await (await send(app, "GET", "/api/book-categories", undefined, cookie)).json()) as { name: string }[]).map((c) => c.name);

describe("book categories API (書庫的類型)", () => {
  it("answers visitors with the same 401 everywhere, whatever exists", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const made = await (await send(app, "POST", "/api/book-categories", { name: "設計" }, cookie)).json();
    const bodies = new Set<string>();
    const calls: [string, string, unknown?][] = [
      ["GET", "/api/book-categories"], ["POST", "/api/book-categories", { name: "x" }],
      ["PATCH", `/api/book-categories/${made.id}`, { name: "x" }], ["PATCH", "/api/book-categories/nope", { name: "x" }],
      ["PUT", "/api/book-categories/order", { ids: [made.id] }],
      ["DELETE", `/api/book-categories/${made.id}`], ["DELETE", "/api/book-categories/nope"],
    ];
    for (const [method, path, body] of calls) {
      const res = await send(app, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(await names(app, cookie)).toEqual(["設計"]);
  });

  it("lists the ones books have, adds, refuses a name taken or blank or 未分類", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    await send(app, "POST", "/api/listed-books", { title: "重構", category: "軟體工程" }, cookie);
    expect(await names(app, cookie)).toEqual(["軟體工程"]);
    const added = await send(app, "POST", "/api/book-categories", { name: " 設計 " }, cookie);
    expect(added.status).toBe(201);
    expect(await added.json()).toEqual({ id: expect.any(String), name: "設計", books: 0 });
    expect((await send(app, "POST", "/api/book-categories", { name: "設計" }, cookie)).status).toBe(409);
    expect(await (await send(app, "POST", "/api/book-categories", { name: "軟體工程" }, cookie)).json()).toEqual({ error: "category_taken" });
    expect(await (await send(app, "POST", "/api/book-categories", { name: "未分類" }, cookie)).json()).toEqual({ error: "invalid_name" });
    expect((await send(app, "POST", "/api/book-categories", { name: "  " }, cookie)).status).toBe(400);
    expect(await names(app, cookie)).toEqual(["軟體工程", "設計"]);
  });

  it("renames one with every book in it, a new version each; a name another one has is refused", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const book = await (await send(app, "POST", "/api/listed-books", { title: "重構", category: "軟體工程" }, cookie)).json();
    await send(app, "POST", "/api/listed-books", { title: "原子習慣", category: "自我進化" }, cookie);
    const list = (await (await send(app, "GET", "/api/book-categories", undefined, cookie)).json()) as { id: string; name: string }[];
    const soft = list.find((c) => c.name === "軟體工程")!;
    const taken = await send(app, "PATCH", `/api/book-categories/${soft.id}`, { name: "自我進化" }, cookie);
    expect(taken.status).toBe(409);
    const renamed = await send(app, "PATCH", `/api/book-categories/${soft.id}`, { name: "程式設計" }, cookie);
    expect(await renamed.json()).toEqual({ id: soft.id, name: "程式設計", books: 1 });
    expect(services.listedBooks.get(book.id)).toMatchObject({ category: "程式設計", version: 2, updatedAt: book.updatedAt });
    expect((await names(app, cookie)).sort()).toEqual(["程式設計", "自我進化"].sort());
    expect((await send(app, "PATCH", "/api/book-categories/nope", { name: "x" }, cookie)).status).toBe(404);
  });

  it("keeps the order set; one that is not every category is refused", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    for (const name of ["A", "B", "C"]) await send(app, "POST", "/api/book-categories", { name }, cookie);
    const ids = ((await (await send(app, "GET", "/api/book-categories", undefined, cookie)).json()) as { id: string }[]).map((c) => c.id);
    const ordered = await send(app, "PUT", "/api/book-categories/order", { ids: [ids[2], ids[0], ids[1]] }, cookie);
    expect(((await ordered.json()) as { name: string }[]).map((c) => c.name)).toEqual(["C", "A", "B"]);
    const stale = await send(app, "PUT", "/api/book-categories/order", { ids: [ids[0], ids[1]] }, cookie);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "category_order_changed" });
    expect(await names(app, cookie)).toEqual(["C", "A", "B"]);
  });

  it("deletes one: its books have none, or another one's; a category to move to that is not there is refused", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const a = await (await send(app, "POST", "/api/listed-books", { title: "重構", category: "軟體工程" }, cookie)).json();
    const b = await (await send(app, "POST", "/api/listed-books", { title: "原子習慣", category: "自我進化" }, cookie)).json();
    await send(app, "POST", "/api/book-categories", { name: "設計" }, cookie);
    const list = (await (await send(app, "GET", "/api/book-categories", undefined, cookie)).json()) as { id: string; name: string }[];
    const id = (name: string) => list.find((c) => c.name === name)!.id;

    expect((await send(app, "DELETE", `/api/book-categories/${id("軟體工程")}?moveTo=nope`, undefined, cookie)).status).toBe(400);
    expect((await send(app, "DELETE", `/api/book-categories/${id("軟體工程")}?moveTo=${id("軟體工程")}`, undefined, cookie)).status).toBe(400);
    expect(services.listedBooks.get(a.id)!.category).toBe("軟體工程");

    expect((await send(app, "DELETE", `/api/book-categories/${id("軟體工程")}?moveTo=${id("設計")}`, undefined, cookie)).status).toBe(204);
    expect(services.listedBooks.get(a.id)).toMatchObject({ category: "設計", version: 2 });
    expect((await send(app, "DELETE", `/api/book-categories/${id("自我進化")}`, undefined, cookie)).status).toBe(204);
    expect(services.listedBooks.get(b.id)!.category).toBeUndefined();
    expect(await names(app, cookie)).toEqual(["設計"]);
    expect((await send(app, "DELETE", "/api/book-categories/nope", undefined, cookie)).status).toBe(404);
  });
});
