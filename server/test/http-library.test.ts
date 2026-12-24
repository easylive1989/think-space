import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";

const send = (app: ReturnType<typeof makeApp>["app"], method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(path, body === undefined ? { method, headers: cookie ? { cookie } : {} } : { method, ...json(body, cookie) });
const item = (id: string) => ({ id, status: "published", created: 1, elements: [{ id: `${id}-e`, type: "rectangle" }] });

describe("library API", () => {
  it("answers visitors with the same 401, and writes nothing", async () => {
    const { app, services } = makeApp();
    services.library.save([item("a")], 0);
    const bodies = new Set<string>();
    for (const [method, body] of [["GET", undefined], ["PUT", { items: [], base: 1 }], ["PUT", { nope: 1 }]] as const) {
      const res = await send(app, method, "/api/library", body);
      expect(res.status, method).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(services.library.get()).toMatchObject({ items: [item("a")], version: 1 });
  });

  it("is empty at first, then saved whole on the version it was read at", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    expect(await (await send(app, "GET", "/api/library", undefined, cookie)).json()).toEqual({ items: [], version: 0 });

    const saved = await send(app, "PUT", "/api/library", { items: [item("a"), item("b")], base: 0 }, cookie);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ items: [item("a"), item("b")], version: 1 });
    expect(await (await send(app, "GET", "/api/library", undefined, cookie)).json()).toEqual({ items: [item("a"), item("b")], version: 1 });

    // another device saved first
    const stale = await send(app, "PUT", "/api/library", { items: [], base: 0 }, cookie);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "conflict", version: 1 });
    expect(await (await send(app, "PUT", "/api/library", { items: [], base: 1 }, cookie)).json()).toEqual({ items: [], version: 2 });
  });

  it("refuses what is not a library, and one too large", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    for (const body of [{ items: {}, base: 0 }, { items: [{ id: "a" }], base: 0 }, { items: [], base: -1 }, { items: [] },
      // a frame that loads a web page by itself is not something a canvas holds
      { items: [{ id: "a", elements: [{ id: "e", type: "iframe", customData: { generationData: { status: "done", html: "<p>x</p>" } } }] }], base: 0 },
      { items: [{ id: "a", elements: [{ id: "e", type: "rectangle" }, { id: "f", type: "magicframe" }] }], base: 0 }]) {
      const res = await send(app, "PUT", "/api/library", body, cookie);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const huge = [{ id: "a", elements: [{ id: "e", type: "text", text: "x".repeat(5_000_000) }] }];
    const res = await send(app, "PUT", "/api/library", { items: huge, base: 0 }, cookie);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "payload_too_large" });
    expect(services.library.get().version).toBe(0);
  });
});
