import { Hono, type Context } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { clientKey } from "./auth-routes";
import { requireOwner, requireSession } from "./space-routes";
import { smallBodyLimit } from "./validation";
import { createLoginLimiter } from "../auth/rate-limit";
import { OAuthError, type AuthorizeRequest } from "../application/oauth-service";
import { OAUTH_SCOPE, WRITE_SCOPE } from "../domain/oauth";
import { accountHost } from "./site";

/**
 * The site as the browser (or Claude) reached it, from the Host that chose its account (the proxy keeps it). A site with
 * secure cookies is served over https (Cloudflare ends TLS, and Caddy behind the tunnel only ever sees http), else
 * X-Forwarded-Proto or the request says. The OAuth metadata names its addresses from this: nothing to configure.
 */
export function siteOrigin(c: Context, cookieSecure: boolean): string {
  const host = accountHost(c);
  const proto = cookieSecure ? "https" : c.req.header("x-forwarded-proto")?.split(",")[0]?.trim() || new URL(c.req.url).protocol.replace(":", "");
  return `${proto}://${host}`;
}

/** where the MCP server is: what tokens are for */
const MCP_PATH = "/mcp";

/** RFC 9728: the MCP server's metadata, at both places Claude looks for it */
export function wellKnownRoutes({ config }: AppDeps) {
  const routes = new Hono<AppEnv>();
  const resource = (c: Context) => {
    const site = siteOrigin(c, config.cookieSecure);
    c.header("Cache-Control", "no-store");
    return c.json({
      resource: `${site}${MCP_PATH}`, authorization_servers: [site], scopes_supported: [OAUTH_SCOPE, WRITE_SCOPE],
      bearer_methods_supported: ["header"], resource_name: "Think Space",
    });
  };
  routes.get("/oauth-protected-resource", resource);
  routes.get(`/oauth-protected-resource${MCP_PATH}`, resource);
  // RFC 8414
  routes.get("/oauth-authorization-server", (c) => {
    const site = siteOrigin(c, config.cookieSecure);
    c.header("Cache-Control", "no-store");
    return c.json({
      issuer: site, authorization_endpoint: `${site}/oauth/authorize`, token_endpoint: `${site}/api/oauth/token`,
      registration_endpoint: `${site}/api/oauth/register`, scopes_supported: [OAUTH_SCOPE, WRITE_SCOPE], response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      // RFC 9207: the answer to an authorization request carries iss (ChatGPT then uses its stable callback)
      authorization_response_iss_parameter_supported: true,
    });
  });
  return routes;
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
/** the authorization request's parameters, by their OAuth names (a query, or the page's JSON) */
const requestOf = (p: Record<string, unknown>): AuthorizeRequest => ({
  responseType: str(p.response_type), clientId: str(p.client_id), redirectUri: str(p.redirect_uri), codeChallenge: str(p.code_challenge),
  codeChallengeMethod: str(p.code_challenge_method), state: str(p.state), resource: str(p.resource), scope: str(p.scope),
});

const oauthError = (c: Context, err: unknown) => {
  if (!(err instanceof OAuthError)) throw err;
  c.header("Cache-Control", "no-store");
  return c.json({ error: err.code, ...(err.message !== err.code ? { error_description: err.message } : {}) }, err.code === "invalid_client" ? 401 : 400);
};

/** form fields (RFC 6749 says form; JSON is taken too) as plain strings */
async function paramsOf(c: Context): Promise<Record<string, string | undefined>> {
  const type = c.req.header("content-type") ?? "";
  try {
    const raw: Record<string, unknown> = type.includes("application/json") ? await c.req.json() : await c.req.parseBody();
    return Object.fromEntries(Object.entries(raw ?? {}).filter(([, v]) => typeof v === "string")) as Record<string, string>;
  } catch {
    return {};
  }
}

/**
 * A log line for a registration refused for its addresses (2026-12-10): which addresses it wanted codes sent to, so a
 * new one of an AI we let in (Muse's changed once already) shows in the log. Only the addresses (a client's own, no
 * secret), each clipped and as JSON (no line breaks), at most 10
 */
function refusedRegistration(body: unknown): string {
  const uris = body && typeof body === "object" ? (body as { redirect_uris?: unknown }).redirect_uris : undefined;
  const list = Array.isArray(uris) ? uris.slice(0, 10).map((u) => String(u).slice(0, 200)) : [];
  return `oauth: refused a client registration for its redirect_uris ${JSON.stringify(list)}`.slice(0, 2400);
}

/** the Claude connector's authorization server: registering, the owner's yes or no, tokens, and the account page's list */
export function oauthRoutes({ services: { oauth }, config, now }: AppDeps) {
  const routes = new Hono<AppEnv>();
  const mcpUrl = (c: Context) => `${siteOrigin(c, config.cookieSecure)}${MCP_PATH}`;
  // registering takes no login, so one address gets a few a minute
  const registering = createLoginLimiter({ maxFailures: 10, windowMs: 60_000, now });

  routes.post("/register", smallBodyLimit, async (c) => {
    const key = clientKey(c, config);
    if (registering.isBlocked(key)) return c.json({ error: "too_many_attempts" }, 429);
    registering.recordFailure(key);
    let body: unknown;
    try { body = await c.req.json(); } catch { body = null; }
    try {
      const client = oauth.register(body);
      c.header("Cache-Control", "no-store");
      return c.json({
        client_id: client.clientId, client_name: client.clientName, redirect_uris: client.redirectUris,
        client_id_issued_at: Math.floor(client.createdAt / 1000), token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
      }, 201);
    } catch (err) {
      if (err instanceof OAuthError && err.code === "invalid_redirect_uri") console.warn(refusedRegistration(body));
      return oauthError(c, err);
    }
  });

  routes.post("/token", smallBodyLimit, async (c) => {
    try {
      const answer = oauth.token(await paramsOf(c), mcpUrl(c));
      c.header("Cache-Control", "no-store");
      return c.json(answer);
    } catch (err) {
      return oauthError(c, err);
    }
  });

  // the authorization page (web/src/pages/AuthorizePage.tsx) asks what it is about to allow, then says yes or no: the
  // owner's browser only, or a leaked API token could make itself a connection that outlives it
  routes.get("/authorize", requireSession, (c) => {
    try {
      return c.json(oauth.check(requestOf(c.req.query()), mcpUrl(c)));
    } catch (err) {
      return oauthError(c, err);
    }
  });

  routes.post("/authorize", requireSession, smallBodyLimit, async (c) => {
    let body: Record<string, unknown>;
    try { body = await c.req.json(); } catch { return c.json({ error: "invalid_request" }, 400); }
    if (body.decision !== "allow" && body.decision !== "deny") return c.json({ error: "invalid_request" }, 400);
    // 也允許修改, ticked or not
    if (body.allowWrite !== undefined && typeof body.allowWrite !== "boolean") return c.json({ error: "invalid_request" }, 400);
    try {
      const req = requestOf(body);
      return c.json({ redirect: body.decision === "allow" ? oauth.approve(req, mcpUrl(c), body.allowWrite === true) : oauth.deny(req, mcpUrl(c)) });
    } catch (err) {
      return oauthError(c, err);
    }
  });

  routes.get("/connections", requireOwner, (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(oauth.connections());
  });
  routes.delete("/connections/:id", requireSession, (c) =>
    (oauth.disconnect(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "not_found" }, 404)));

  return routes;
}
