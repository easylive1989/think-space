import { describe, expect, it } from "vitest";
import { connect, json, login, makeApp } from "./helpers";

/**
 * Every route the app has, asked by those who may not: a route added later is asked too, so forgetting to ask who it is
 * for fails here. What each route does for the owner is in its own http-*.test.ts.
 */

/** open to anyone by design: signing in, a connector finding its way here, whether the server is up */
const OPEN = new Set([
  "GET /api/health", "GET /api/auth/me", "GET /api/auth/options", "POST /api/auth/login", "POST /api/auth/logout", "GET /api/auth/handoff",
  "GET /api/auth/google/start", "GET /api/auth/google/callback", "GET /api/auth/google/linked",
  "GET /.well-known/oauth-protected-resource", "GET /.well-known/oauth-protected-resource/mcp", "GET /.well-known/oauth-authorization-server",
  "POST /api/oauth/register", "POST /api/oauth/token",
]);
/** a file's address answers a visitor as one that is not there */
const FILES = new Set(["GET /api/files/:id/:variant", "GET /api/videos/:id", "GET /api/pages/:id", "GET /api/pdfs/:id"]);

function everyRoute(app: ReturnType<typeof makeApp>["app"]) {
  return [...new Set(app.routes.filter((r) => r.method !== "ALL").map((r) => `${r.method} ${r.path}`))]
    .map((key) => ({ key, method: key.split(" ")[0]!, path: key.split(" ")[1]! }));
}
const at = (path: string, id: string) => path.replace(/:[a-zA-Z]+(\{[^}]*\})?/g, id);
const send = (method: string, headers: Record<string, string> = {}) =>
  ({ method, headers: { "content-type": "application/json", ...headers }, ...(method === "GET" ? {} : { body: "{}" }) });

describe("every route of the app", () => {
  it("answers a visitor with one 401 (a file: one 404), whether what they ask for is there or not", async () => {
    const { app, services } = makeApp();
    const space = services.spaces.create("白板");
    const article = services.reading.createArticle({ title: "文章", body: "內容" });
    const wrong: string[] = [];
    const routes = everyRoute(app);
    expect(routes.length).toBeGreaterThan(150);
    for (const { key, method, path } of routes) {
      if (OPEN.has(key)) continue;
      const want = FILES.has(key) ? '404 {"error":"not_found"}' : '401 {"error":"unauthorized"}';
      for (const id of ["nope", space.id, article.id]) {
        const res = await app.request(at(path, id), send(method));
        const got = `${res.status} ${await res.text()}`;
        if (got !== want) wrong.push(`${key} (${id}): ${got.slice(0, 80)}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("refuses every write from another site's page, and from a token or a connector that may only read", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const readOnly = { authorization: `Bearer ${services.apiTokens.create("唯讀", { readOnly: true }).token}` };
    const { tokens } = await connect(app, { allowWrite: true });
    const connector = { authorization: `Bearer ${tokens.access_token}` };
    const space = services.spaces.create("白板");
    const wrong: string[] = [];
    for (const { key, method, path } of everyRoute(app)) {
      if (method === "GET") continue;
      const url = at(path, space.id);
      const elsewhere = await app.request(url, send(method, { cookie, origin: "https://evil.example" }));
      if (elsewhere.status !== 403) wrong.push(`${key} from another site: ${elsewhere.status}`);
      if (OPEN.has(key)) continue;
      const reading = await app.request(url, send(method, readOnly));
      if (reading.status !== 403) wrong.push(`${key} with a read-only token: ${reading.status}`);
      // a connector's token is for /mcp alone
      const mcp = await app.request(url, send(method, connector));
      if (mcp.status !== 401) wrong.push(`${key} with a connector's token: ${mcp.status}`);
    }
    expect(wrong).toEqual([]);
    expect(services.spaces.list("owner").map((s) => s.name)).toEqual(["白板"]);
  });
});
