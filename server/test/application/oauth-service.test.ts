import { describe, it, expect, beforeEach } from "vitest";
import { createHash } from "node:crypto";
import { openDb } from "../../src/db/open";
import { createSqliteUnitOfWork } from "../../src/infrastructure/sqlite/unit-of-work";
import { createSqliteOAuthRepository } from "../../src/infrastructure/sqlite/oauth-repository";
import { createOAuthService, OAuthError, type OAuthService } from "../../src/application/oauth-service";
import { ACCESS_TTL_MS, CLIENT_UNUSED_MS, CODE_TTL_MS, CONNECTION_IDLE_MS, REFRESH_GRACE_MS } from "../../src/domain/oauth";

const MCP = "https://think.example/mcp";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const verifier = "v".repeat(50);
const challenge = createHash("sha256").update(verifier).digest("base64url");

let t: number; let epoch: number; let oauth: OAuthService; let clientId: string;
beforeEach(() => {
  t = 1_000_000; epoch = 1; let n = 0;
  const db = openDb(":memory:");
  oauth = createOAuthService({
    uow: createSqliteUnitOfWork(db), oauth: createSqliteOAuthRepository(db), now: () => t, newId: () => `id${++n}`, epoch: () => epoch,
  });
  clientId = oauth.register({ client_name: "Claude", redirect_uris: [CALLBACK] }).clientId;
});

const request = (over: Record<string, string | undefined> = {}) => ({
  responseType: "code", clientId, redirectUri: CALLBACK, codeChallenge: challenge, codeChallengeMethod: "S256", state: "st", resource: MCP, ...over,
});
const codeOf = (redirect: string) => new URL(redirect).searchParams.get("code")!;
const exchange = (code: string, over: Record<string, string | undefined> = {}) =>
  oauth.token({ grant_type: "authorization_code", code, redirect_uri: CALLBACK, code_verifier: verifier, client_id: clientId, resource: MCP, ...over }, MCP);
const fails = (fn: () => unknown, code: string) => {
  try { fn(); } catch (err) { expect(err).toBeInstanceOf(OAuthError); expect((err as OAuthError).code).toBe(code); return; }
  throw new Error(`expected ${code}`);
};

describe("OAuthService", () => {
  it("registers a public client with allowed addresses only", () => {
    fails(() => oauth.register({ redirect_uris: ["https://evil.example/cb"] }), "invalid_redirect_uri");
    expect(oauth.check(request(), MCP)).toEqual({ clientName: "Claude", redirectUri: CALLBACK });
  });

  it("refuses requests it cannot trust before the owner is asked", () => {
    fails(() => oauth.check(request({ clientId: "nobody" }), MCP), "invalid_client");
    fails(() => oauth.check(request({ redirectUri: "http://localhost:1/cb" }), MCP), "invalid_redirect_uri");
    fails(() => oauth.check(request({ codeChallengeMethod: "plain" }), MCP), "invalid_request");
    fails(() => oauth.check(request({ codeChallenge: undefined }), MCP), "invalid_request");
    fails(() => oauth.check(request({ responseType: "token" }), MCP), "unsupported_response_type");
    fails(() => oauth.check(request({ resource: "https://other.example/mcp" }), MCP), "invalid_target");
  });

  it("sends the owner back with a code and the state, or with access_denied", () => {
    const redirect = new URL(oauth.approve(request(), MCP));
    expect(redirect.origin + redirect.pathname).toBe(CALLBACK);
    expect(redirect.searchParams.get("state")).toBe("st");
    expect(redirect.searchParams.get("code")).toMatch(/^[\w-]{40,}$/);
    const denied = new URL(oauth.deny(request(), MCP));
    expect(denied.searchParams.get("error")).toBe("access_denied");
    expect(denied.searchParams.get("state")).toBe("st");
  });

  it("names itself in every answer to the authorization request (RFC 9207), allowed or not", () => {
    expect(new URL(oauth.approve(request(), MCP)).searchParams.get("iss")).toBe("https://think.example");
    expect(new URL(oauth.deny(request(), MCP)).searchParams.get("iss")).toBe("https://think.example");
  });

  it("gives tokens for a code with the right verifier, once", () => {
    const code = codeOf(oauth.approve(request(), MCP));
    const answer = exchange(code);
    expect(answer).toMatchObject({ token_type: "Bearer", expires_in: ACCESS_TTL_MS / 1000, scope: "think" });
    expect(answer.access_token).toMatch(/^tsa_/);
    expect(answer.refresh_token).toMatch(/^tsr_/);
    expect(oauth.authenticate(answer.access_token)).toEqual({ write: false, app: "Claude" });
    // the same code again: refused, and the tokens it gave stop working
    fails(() => exchange(code), "invalid_grant");
    expect(oauth.authenticate(answer.access_token)).toBeUndefined();
  });

  it("refuses a code with the wrong verifier, address or client, and one past its minute", () => {
    const code = () => codeOf(oauth.approve(request(), MCP));
    fails(() => exchange(code(), { code_verifier: "w".repeat(50) }), "invalid_grant");
    fails(() => exchange(code(), { redirect_uri: "http://localhost:9/cb" }), "invalid_grant");
    fails(() => exchange(code(), { client_id: "nobody" }), "invalid_client");
    fails(() => exchange("made-up"), "invalid_grant");
    const late = code();
    t += CODE_TTL_MS;
    fails(() => exchange(late), "invalid_grant");
  });

  it("swaps a refresh token for new tokens; the old ones stop working", () => {
    const first = exchange(codeOf(oauth.approve(request(), MCP)));
    const second = oauth.token({ grant_type: "refresh_token", refresh_token: first.refresh_token, client_id: clientId }, MCP);
    expect(second.access_token).not.toBe(first.access_token);
    expect(oauth.authenticate(first.access_token)).toBeUndefined();
    expect(oauth.authenticate(second.access_token)).toEqual({ write: false, app: "Claude" });
  });

  it("lets an access token go after an hour", () => {
    const { access_token } = exchange(codeOf(oauth.approve(request(), MCP)));
    t += ACCESS_TTL_MS;
    expect(oauth.authenticate(access_token)).toBeUndefined();
  });

  it("ends every connection when the owner logs out everywhere", () => {
    const answer = exchange(codeOf(oauth.approve(request(), MCP)));
    epoch++;
    expect(oauth.authenticate(answer.access_token)).toBeUndefined();
    fails(() => oauth.token({ grant_type: "refresh_token", refresh_token: answer.refresh_token, client_id: clientId }, MCP), "invalid_grant");
    expect(oauth.connections()).toEqual([]);
  });

  it("lets a connection write only when the owner allowed it, through every refresh", () => {
    const reader = exchange(codeOf(oauth.approve(request({ scope: "think think:write" }), MCP)));
    // what Claude asked for does not matter: the owner did not tick 也允許修改
    expect(reader.scope).toBe("think");
    expect(oauth.authenticate(reader.access_token)).toEqual({ write: false, app: "Claude" });
    const writer = exchange(codeOf(oauth.approve(request(), MCP, true)));
    expect(writer.scope).toBe("think think:write");
    expect(oauth.authenticate(writer.access_token)).toEqual({ write: true, app: "Claude" });
    const refreshed = oauth.token({ grant_type: "refresh_token", refresh_token: writer.refresh_token, client_id: clientId }, MCP);
    expect(refreshed.scope).toBe("think think:write");
    expect(oauth.authenticate(refreshed.access_token)).toEqual({ write: true, app: "Claude" });
    expect(oauth.connections().map((c) => c.canWrite).sort()).toEqual([false, true]);
  });

  it("ends a connection left unused for 90 days", () => {
    const answer = exchange(codeOf(oauth.approve(request(), MCP)));
    t += CONNECTION_IDLE_MS;
    fails(() => oauth.token({ grant_type: "refresh_token", refresh_token: answer.refresh_token, client_id: clientId }, MCP), "invalid_grant");
  });

  it("lists connections for the account page and disconnects one", () => {
    const answer = exchange(codeOf(oauth.approve(request(), MCP)));
    const [conn] = oauth.connections();
    expect(conn).toMatchObject({ clientName: "Claude", createdAt: t, usedAt: t, canWrite: false });
    expect(oauth.disconnect(conn!.id)).toBe(true);
    expect(oauth.authenticate(answer.access_token)).toBeUndefined();
    expect(oauth.connections()).toEqual([]);
    expect(oauth.disconnect(conn!.id)).toBe(false);
  });

  it("takes neither the site's own token nor anything else as an access token", () => {
    expect(oauth.authenticate("x".repeat(64))).toBeUndefined();
    expect(oauth.authenticate("tsa_nothing")).toBeUndefined();
  });

  it("forgets clients that never got a connection after a day", () => {
    const used = oauth.register({ redirect_uris: [CALLBACK] }).clientId;
    clientId = used;
    exchange(codeOf(oauth.approve(request(), MCP)));
    const unused = oauth.register({ redirect_uris: [CALLBACK] }).clientId;
    t += CLIENT_UNUSED_MS + 1;
    oauth.prune();
    fails(() => oauth.check(request({ clientId: unused }), MCP), "invalid_client");
    expect(oauth.check(request({ clientId: used }), MCP).clientName).toBe("MCP client");
  });

  it("refuses unknown grants", () => {
    fails(() => oauth.token({ grant_type: "password" }, MCP), "unsupported_grant_type");
    fails(() => oauth.token({}, MCP), "invalid_request");
  });

  it("keeps a client that was once connected, so reconnecting after a disconnect works", () => {
    const { access_token } = exchange(codeOf(oauth.approve(request(), MCP)));
    const [conn] = oauth.connections();
    oauth.disconnect(conn!.id);
    t += CLIENT_UNUSED_MS + 1;
    oauth.prune();
    expect(oauth.authenticate(access_token)).toBeUndefined();
    expect(oauth.check(request(), MCP).clientName).toBe("Claude");
  });

  it("takes the refresh token just replaced once more for a short while (a retry), then treats it as stolen", () => {
    const first = exchange(codeOf(oauth.approve(request(), MCP)));
    const refresh = (token: string) => oauth.token({ grant_type: "refresh_token", refresh_token: token, client_id: clientId }, MCP);
    const second = refresh(first.refresh_token);
    t += REFRESH_GRACE_MS - 1;
    const retried = refresh(first.refresh_token);
    expect(oauth.authenticate(retried.access_token)).toEqual({ write: false, app: "Claude" });
    // the replaced token again, long after: someone else has it; the whole connection ends
    t += REFRESH_GRACE_MS;
    fails(() => refresh(second.refresh_token), "invalid_grant");
    expect(oauth.authenticate(retried.access_token)).toBeUndefined();
    fails(() => refresh(retried.refresh_token), "invalid_grant");
  });
});
