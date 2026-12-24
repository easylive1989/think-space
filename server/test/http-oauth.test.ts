import { describe, it, expect, vi } from "vitest";
import { CALLBACK, connect, makeApp, json, login, PKCE_CHALLENGE as challenge } from "./helpers";

const SITE = "https://localhost";
const form = (params: Record<string, string>) => ({
  method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString(),
});

type App = ReturnType<typeof makeApp>["app"];
async function register(app: App, redirectUris = [CALLBACK]) {
  const res = await app.request("/api/oauth/register", { method: "POST", ...json({ client_name: "Claude", redirect_uris: redirectUris }) });
  return { res, body: await res.json() };
}
const authorizeQuery = (clientId: string, over: Record<string, string> = {}) => new URLSearchParams({
  response_type: "code", client_id: clientId, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: "S256",
  state: "xyz", resource: `${SITE}/mcp`, ...over,
});
describe("OAuth metadata", () => {
  it("says where the MCP server's authorization server is, and what it takes", async () => {
    const { app } = makeApp();
    for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) {
      const res = await app.request(path);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ resource: `${SITE}/mcp`, authorization_servers: [SITE], scopes_supported: ["think", "think:write"] });
    }
    const as = await (await app.request("/.well-known/oauth-authorization-server")).json();
    expect(as).toMatchObject({
      issuer: SITE, authorization_endpoint: `${SITE}/oauth/authorize`, token_endpoint: `${SITE}/api/oauth/token`,
      registration_endpoint: `${SITE}/api/oauth/register`, response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"], authorization_response_iss_parameter_supported: true,
    });
  });

  it("names the site as the browser reached it through the proxy (by its Host, never X-Forwarded-Host)", async () => {
    const { app } = makeApp();
    const res = await app.request("/.well-known/oauth-authorization-server", { headers: { host: "think.example", "x-forwarded-proto": "http", "x-forwarded-host": "evil.example" } });
    expect((await res.json()).issuer).toBe("https://think.example");
  });
});

describe("OAuth registration", () => {
  it("registers a public client", async () => {
    const { app } = makeApp();
    const { res, body } = await register(app);
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ client_name: "Claude", redirect_uris: [CALLBACK], token_endpoint_auth_method: "none" });
    expect(typeof body.client_id).toBe("string");
  });

  it("refuses an address that is not Claude's or the owner's computer", async () => {
    const { app } = makeApp();
    const { res, body } = await register(app, ["https://evil.example/cb"]);
    expect(res.status).toBe(400);
    expect(body.error).toBe("invalid_redirect_uri");
  });

  it("logs where a refused registration wanted codes to go, so a new address of an AI (Muse's) shows up (2026-12-10)", async () => {
    const { app } = makeApp();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await register(app, ["https://muse.ai/api/hatch/oauth/new-callback", "x\nforged line".padEnd(400, "y")]);
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0]![0]);
      expect(line).toContain("https://muse.ai/api/hatch/oauth/new-callback");
      expect(line).not.toContain("\n");
      expect(line.length).toBeLessThan(600);
    } finally { warn.mockRestore(); }
  });

  it("registers Muse with both of its addresses", async () => {
    const { app } = makeApp();
    const uris = ["https://platform.muse.ai/oauth/credential-test/callback", "https://muse.ai/api/hatch/oauth/callback"];
    const { res, body } = await register(app, uris);
    expect(res.status).toBe(201);
    expect(body.redirect_uris).toEqual(uris);
  });

  it("slows down registering from one address", async () => {
    const { app } = makeApp();
    const once = () => app.request("/api/oauth/register", { method: "POST", ...json({ redirect_uris: [CALLBACK] }), headers: { "content-type": "application/json", "x-forwarded-for": "5.5.5.5" } });
    for (let i = 0; i < 10; i++) expect((await once()).status).toBe(201);
    expect((await once()).status).toBe(429);
  });
});

describe("OAuth registration, which takes no login, cannot fill the database", () => {
  it("refuses a redirect address longer than any real one", async () => {
    const { app } = makeApp();
    const base = "http://localhost:1234/";
    expect((await register(app, [base.padEnd(512, "a")])).res.status).toBe(201);
    const { res, body } = await register(app, [base.padEnd(513, "a")]);
    expect(res.status).toBe(400);
    expect(body.error).toBe("invalid_redirect_uri");
  });

  it("keeps only the newest clients that never connected, and every one that did", async () => {
    const { app, db } = makeApp();
    const add = db.prepare("INSERT INTO oauth_clients (id, name, redirect_uris, created_at, connected_at) VALUES (?, 'x', '[]', ?, ?)");
    add.run("connected", 1, 2);
    for (let i = 0; i < 1000; i++) add.run(`unused-${i}`, 10 + i, null);
    const { body } = await register(app);
    const ids = db.prepare("SELECT id FROM oauth_clients").pluck().all();
    expect(ids).toHaveLength(1001);
    expect(ids).toEqual(expect.arrayContaining(["connected", "unused-1", body.client_id]));
    expect(ids).not.toContain("unused-0");
  });
});

describe("OAuth authorization", () => {
  it("asks the owner, and only the owner", async () => {
    const { app } = makeApp();
    const { body: client } = await register(app);
    const query = authorizeQuery(client.client_id);
    expect((await app.request(`/api/oauth/authorize?${query}`)).status).toBe(401);
    const cookie = await login(app);
    const res = await app.request(`/api/oauth/authorize?${query}`, { headers: { cookie } });
    expect(await res.json()).toEqual({ clientName: "Claude", redirectUri: CALLBACK });
    const posted = await app.request("/api/oauth/authorize", { method: "POST", ...json({ ...Object.fromEntries(query), decision: "allow" }) });
    expect(posted.status).toBe(401);
  });

  it("says what is wrong with a request it will not send back", async () => {
    const { app } = makeApp();
    const { body: client } = await register(app);
    const cookie = await login(app);
    const res = await app.request(`/api/oauth/authorize?${authorizeQuery(client.client_id, { redirect_uri: "http://localhost:1/cb" })}`, { headers: { cookie } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_redirect_uri" });
  });

  it("refuses an approval sent from another site", async () => {
    const { app } = makeApp();
    const { body: client } = await register(app);
    const cookie = await login(app);
    const res = await app.request("/api/oauth/authorize", {
      method: "POST", headers: { ...json({}, cookie).headers, origin: "https://evil.example" },
      body: JSON.stringify({ ...Object.fromEntries(authorizeQuery(client.client_id)), decision: "allow" }),
    });
    expect(res.status).toBe(403);
  });

  it("sends a refusal back as access_denied", async () => {
    const { app } = makeApp();
    const { body: client } = await register(app);
    const cookie = await login(app);
    const res = await app.request("/api/oauth/authorize", { method: "POST", ...json({ ...Object.fromEntries(authorizeQuery(client.client_id)), decision: "deny" }, cookie) });
    const back = new URL((await res.json()).redirect);
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.get("state")).toBe("xyz");
  });
});

describe("OAuth tokens", () => {
  it("swaps the code for tokens, and a refresh token for new ones", async () => {
    const { app } = makeApp();
    const { client, tokens } = await connect(app);
    expect(tokens).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "think" });
    const res = await app.request("/api/oauth/token", form({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client.client_id }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const madeUp = await app.request("/api/oauth/token", form({ grant_type: "refresh_token", refresh_token: "tsr_madeup", client_id: client.client_id }));
    expect(madeUp.status).toBe(400);
    expect(await madeUp.json()).toMatchObject({ error: "invalid_grant" });
  });

  it("answers an unknown client with invalid_client, so Claude registers again", async () => {
    const { app } = makeApp();
    const res = await app.request("/api/oauth/token", form({ grant_type: "refresh_token", refresh_token: "tsr_x", client_id: "gone" }));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "invalid_client" });
  });

  it("takes JSON too", async () => {
    const { app } = makeApp();
    const res = await app.request("/api/oauth/token", { method: "POST", ...json({ grant_type: "password" }) });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "unsupported_grant_type" });
  });

  it("does not let an access token reach the site's API", async () => {
    const { app } = makeApp({ apiToken: "k".repeat(40) });
    const { tokens } = await connect(app);
    const res = await app.request("/api/spaces", { headers: { authorization: `Bearer ${tokens.access_token}` } });
    expect(res.status).toBe(401);
  });
});

describe("writing", () => {
  it("is granted only when the owner ticks 也允許修改", async () => {
    const { app } = makeApp();
    const reader = await connect(app);
    expect(reader.tokens.scope).toBe("think");
    const writer = await connect(app, { allowWrite: true });
    expect(writer.tokens.scope).toBe("think think:write");
    const list = await (await app.request("/api/oauth/connections", { headers: { cookie: writer.cookie } })).json();
    expect(list.map((c: { canWrite: boolean }) => c.canWrite).sort()).toEqual([false, true]);
  });

  it("takes only yes or no for 也允許修改", async () => {
    const { app } = makeApp();
    const { body: client } = await register(app);
    const cookie = await login(app);
    const res = await app.request("/api/oauth/authorize", {
      method: "POST", ...json({ ...Object.fromEntries(authorizeQuery(client.client_id)), decision: "allow", allowWrite: "yes" }, cookie),
    });
    expect(res.status).toBe(400);
  });
});

describe("connections on the account page", () => {
  it("lists them for the owner and disconnects one", async () => {
    const { app } = makeApp();
    const { cookie } = await connect(app);
    expect((await app.request("/api/oauth/connections")).status).toBe(401);
    const list = await (await app.request("/api/oauth/connections", { headers: { cookie } })).json();
    expect(list).toEqual([{ id: expect.any(String), clientName: "Claude", createdAt: expect.any(Number), usedAt: expect.any(Number), canWrite: false }]);
    expect((await app.request(`/api/oauth/connections/${list[0].id}`, { method: "DELETE" })).status).toBe(401);
    expect((await app.request(`/api/oauth/connections/${list[0].id}`, { method: "DELETE", headers: { cookie } })).status).toBe(204);
    expect((await app.request(`/api/oauth/connections/${list[0].id}`, { method: "DELETE", headers: { cookie } })).status).toBe(404);
  });
});
