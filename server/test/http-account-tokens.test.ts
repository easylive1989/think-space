import { describe, it, expect } from "vitest";
import { makeApp, json, login } from "./helpers";

const bearer = (token: string, ip = "2.2.2.2") => ({ authorization: `Bearer ${token}`, "x-forwarded-for": ip });
const mcpList = (token: string) => ({
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...bearer(token) },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
});

describe("the account's own API tokens (多帳號 Task 3)", () => {
  it("are made on 帳號頁, shown once, and let the CLI in as the owner until revoked", async () => {
    const { app, clock } = makeApp();
    const cookie = await login(app);
    const made = await app.request("/api/tokens", { method: "POST", ...json({ name: "  CLI  " }, cookie) });
    expect(made.status).toBe(201);
    const { token, record } = await made.json();
    expect(token).toMatch(/^tsk_[A-Za-z0-9_-]{43}$/);
    expect(record).toEqual({ id: expect.any(String), name: "CLI", createdAt: 1000, usedAt: null });

    clock.t = 5000;
    expect((await app.request("/api/spaces", { headers: bearer(token) })).status).toBe(200);
    const listed = await (await app.request("/api/tokens", { headers: { cookie } })).json();
    // the list never has the token itself
    expect(listed).toEqual([{ ...record, usedAt: 5000 }]);
    expect(JSON.stringify(listed)).not.toContain(token);

    expect((await app.request(`/api/tokens/${record.id}`, { method: "DELETE", headers: { cookie } })).status).toBe(204);
    expect((await app.request("/api/spaces", { headers: bearer(token) })).status).toBe(401);
    expect((await app.request(`/api/tokens/${record.id}`, { method: "DELETE", headers: { cookie } })).status).toBe(404);
  });

  it("let the account's AI in on /mcp, as THINK_API_TOKEN does", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const { token } = await (await app.request("/api/tokens", { method: "POST", ...json({ name: "新聞 AI" }, cookie) })).json();
    expect((await app.request("/mcp", mcpList(token))).status).toBe(200);
    expect((await app.request("/mcp", mcpList(`${token}x`))).status).toBe(401);
  });

  it("are the owner's: a visitor, or a token, gets the same 401 as anywhere; a token cannot make more tokens", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const { token } = await (await app.request("/api/tokens", { method: "POST", ...json({ name: "CLI" }, cookie) })).json();
    expect((await app.request("/api/tokens")).status).toBe(401);
    expect((await app.request("/api/tokens", { method: "POST", ...json({ name: "x" }) })).status).toBe(401);
    expect(await (await app.request("/api/tokens")).json()).toEqual({ error: "unauthorized" });
    // a token acts as the owner everywhere else, so it may list them too; making one is fine as well (the CLI could)
    expect((await app.request("/api/tokens", { headers: bearer(token) })).status).toBe(200);
  });

  it("may only read: the blog's build reads every API with one, and writes nothing, here or on /mcp", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const made = await (await app.request("/api/tokens", { method: "POST", ...json({ name: "部落格", readOnly: true }, cookie) })).json();
    expect(made.record).toMatchObject({ name: "部落格", readOnly: true });
    const { token } = made;
    services.reading.createFolder("部落格");
    const article = services.reading.createArticle({ title: "一篇", body: "內文" });
    for (const path of ["/api/folders", "/api/articles", `/api/articles/${article.id}`, "/api/listed-books", "/api/spaces"]) {
      expect((await app.request(path, { headers: bearer(token) })).status, path).toBe(200);
    }
    for (const [method, path, body] of [
      ["POST", "/api/articles", { title: "x", body: "" }],
      ["PATCH", `/api/articles/${article.id}`, { base: 1, title: "改" }],
      ["DELETE", `/api/articles/${article.id}`, undefined],
      ["POST", "/api/spaces", { name: "x" }],
      ["PUT", "/api/folders/order", { ids: [] }],
    ] as const) {
      const res = await app.request(path, { method, headers: { ...bearer(token), ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(await res.json()).toEqual({ error: "read_only_token" });
    }
    expect(services.reading.getArticle(article.id)).toMatchObject({ title: "一篇", version: 1 });
    expect(services.spaces.list("owner")).toEqual([]);
    // on /mcp it reads, and the write tools refuse it
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await app.request("/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...bearer(token) },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      });
      expect(res.status).toBe(200);
      return (await res.json()).result;
    };
    expect((await call("read_article", { article: article.id })).isError).not.toBe(true);
    const wrote = await call("create_note", { title: "不行", body: "" });
    expect(wrote.isError).toBe(true);
    expect(services.reading.listArticles().map((a) => a.title)).toEqual(["一篇"]);
    // a token is still not a browser: it lists tokens, it makes none
    expect((await app.request("/api/tokens", { headers: bearer(token) })).status).toBe(200);
    expect((await app.request("/api/tokens", { method: "POST", headers: { ...bearer(token), "content-type": "application/json" }, body: "{}" })).status).toBe(403);
    expect((await app.request("/api/tokens", { method: "POST", ...json({ name: "x", readOnly: "yes" }, cookie) })).status).toBe(400);
  });

  it("need a name", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    for (const name of ["", "   ", "x".repeat(61), 42, undefined]) {
      const res = await app.request("/api/tokens", { method: "POST", ...json({ name }, cookie) });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_name" });
    }
  });

  it("are one account's: another account's app does not take them", async () => {
    const paul = makeApp();
    const bob = makeApp({ account: { id: "bob", primary: false } });
    const { token } = await (await paul.app.request("/api/tokens", { method: "POST", ...json({ name: "CLI" }, await login(paul.app)) })).json();
    expect((await bob.app.request("/api/spaces", { headers: bearer(token) })).status).toBe(401);
    expect((await bob.app.request("/mcp", mcpList(token))).status).toBe(401);
  });

  it("are guessed no faster than THINK_API_TOKEN", async () => {
    const { app } = makeApp();
    for (let i = 0; i < 5; i++) await app.request("/api/spaces", { headers: bearer(`tsk_guess${i}`, "3.3.3.3") });
    expect((await app.request("/api/spaces", { headers: bearer("tsk_again", "3.3.3.3") })).status).toBe(429);
  });
});
