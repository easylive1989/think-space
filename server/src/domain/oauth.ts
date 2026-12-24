/**
 * The rules of the connector's OAuth (docs/superpowers/specs/2026-11-13-claude-connector-design.md): Think Space
 * is its own authorization server for one person, the owner. A client (Claude) registers itself, the owner allows it on
 * the site, and it gets tokens that are good on /mcp alone.
 */

/** an access token is good for an hour; Claude refreshes it before then */
export const ACCESS_TTL_MS = 60 * 60 * 1000;
/** a code is good for a minute, once */
export const CODE_TTL_MS = 60 * 1000;
/** a connection not used for this long ends: its refresh token stops working */
export const CONNECTION_IDLE_MS = 90 * 24 * 60 * 60 * 1000;
/** a client registered this long ago that never got a connection is forgotten (registering needs no login) */
export const CLIENT_UNUSED_MS = 24 * 60 * 60 * 1000;
/**
 * a refresh token just replaced is taken again for this long (a retry whose answer was lost, two refreshes at once);
 * after that, it coming back means someone else has it, and the connection ends (OAuth 2.1 section 4.3.1)
 */
export const REFRESH_GRACE_MS = 60 * 1000;
/** reading everything the owner sees: every connection has it */
export const OAUTH_SCOPE = "think";
/** adding and changing (never deleting): only when the owner ticked 也允許修改 on the authorization page */
export const WRITE_SCOPE = "think:write";

/** what a connection gets: the owner's choice on the authorization page, whatever the client asked for (RFC 6749 3.3) */
export const grantedScope = (allowWrite: boolean) => (allowWrite ? `${OAUTH_SCOPE} ${WRITE_SCOPE}` : OAUTH_SCOPE);
export const scopeCanWrite = (scope: string) => scope.split(" ").includes(WRITE_SCOPE);
/** access and refresh tokens start with these, so the site's own API token check can tell them apart */
export const ACCESS_PREFIX = "tsa_";
export const REFRESH_PREFIX = "tsr_";

const NAME_MAX = 100;
const REDIRECTS_MAX = 10;
/** an address longer than any an app registers: registering needs no login, so what one can store is kept small */
const REDIRECT_LENGTH_MAX = 512;
/** clients that never got a connection kept at once; past it the oldest go (a real one connects within minutes) */
export const UNUSED_CLIENTS_MAX = 1000;

/** where Claude's apps (claude.ai, the desktop app, the phone) are sent back after the owner allows them */
const CLAUDE_CALLBACKS = new Set(["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"]);

/**
 * where ChatGPT is sent back: its stable address (for a server that names itself in the answer, RFC 9207, as this one
 * does), or one with a callback id (developers.openai.com/plugins/build/auth)
 */
const CHATGPT_CALLBACK = "https://chatgpt.com/connector_platform_oauth_redirect";
const CHATGPT_CALLBACK_WITH_ID = /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,128}$/;

/**
 * where Meta's Muse is sent back (2026-12-10): Meta publishes none, so these are the ones Muse was seen registering
 * (agent.meta.ai first, then muse.ai, Meta's since the video service there left it in 2026, and the connector test)
 */
const MUSE_CALLBACKS = new Set([
  "https://agent.meta.ai/api/hatch/oauth/callback",
  "https://muse.ai/api/hatch/oauth/callback",
  "https://platform.muse.ai/oauth/credential-test/callback",
]);

/**
 * Where a code may be sent: Claude's or ChatGPT's apps, or a program on the owner's own computer (Claude Code listens
 * on a port of localhost, RFC 8252). Nowhere else, so a client that only calls itself Claude or ChatGPT cannot be sent
 * a code.
 */
/** which app a code goes back to, for the authorization page and the account page's list */
export type ClientApp = "claude" | "chatgpt" | "muse" | "local";
export function appOf(redirectUri: string): ClientApp {
  if (CLAUDE_CALLBACKS.has(redirectUri)) return "claude";
  if (redirectUri === CHATGPT_CALLBACK || CHATGPT_CALLBACK_WITH_ID.test(redirectUri)) return "chatgpt";
  if (MUSE_CALLBACKS.has(redirectUri)) return "muse";
  return "local";
}

export function redirectAllowed(uri: string): boolean {
  if (CLAUDE_CALLBACKS.has(uri) || uri === CHATGPT_CALLBACK || CHATGPT_CALLBACK_WITH_ID.test(uri) || MUSE_CALLBACKS.has(uri)) return true;
  let url: URL;
  try { url = new URL(uri); } catch { return false; }
  if (url.protocol !== "http:" || url.username || url.password || url.hash) return false;
  return url.hostname === "localhost" || url.hostname === "127.0.0.1";
}

export type Registration =
  | { ok: true; name: string; redirectUris: string[] }
  | { ok: false; error: "invalid_redirect_uri" | "invalid_client_metadata" };

/** a client's registration (RFC 7591): always a public client, whatever it asked for, with allowed addresses only */
export function readRegistration(body: unknown): Registration {
  if (!body || typeof body !== "object") return { ok: false, error: "invalid_client_metadata" };
  const b = body as Record<string, unknown>;
  const uris = b.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > REDIRECTS_MAX
    || !uris.every((u) => typeof u === "string" && u.length <= REDIRECT_LENGTH_MAX && redirectAllowed(u))) return { ok: false, error: "invalid_redirect_uri" };
  const given = typeof b.client_name === "string" ? b.client_name.trim() : "";
  return { ok: true, name: (given || "MCP client").slice(0, NAME_MAX), redirectUris: [...new Set(uris as string[])] };
}

/** RFC 7636: 43 to 128 of A–Z a–z 0–9 - . _ ~ */
export const isPkceVerifier = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9\-._~]{43,128}$/.test(v);
/** an S256 challenge: the verifier's SHA-256 in base64url, 43 characters */
export const isPkceChallenge = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9\-_]{43}$/.test(v);

/**
 * RFC 8707: a token is asked for this site's /mcp. Claude may name the server's address or its site; anything on
 * another site, or another path of this one, is not this server.
 */
export function sameResource(resource: string | undefined, mcpUrl: string): boolean {
  if (resource === undefined) return true;
  let given: URL, mcp: URL;
  try { given = new URL(resource); mcp = new URL(mcpUrl); } catch { return false; }
  if (given.origin !== mcp.origin || given.search || given.hash) return false;
  const path = given.pathname.replace(/\/+$/, "");
  return path === "" || path === mcp.pathname.replace(/\/+$/, "");
}

/** a connection ends when the owner logs out everywhere (the session epoch moves on) or it is left unused */
export function connectionAlive(c: { epoch: number; usedAt: number }, now: number, epoch: number): boolean {
  return c.epoch === epoch && now - c.usedAt < CONNECTION_IDLE_MS;
}

/**
 * Who a registered client is, in a word: Claude and ChatGPT by where they are sent back to (a client's own name for
 * itself is not trusted for those), any other by the name it registered
 */
export function appNameOf(client: { name: string; redirectUris: string[] }): string {
  const hosts = client.redirectUris.flatMap((u) => { try { return [new URL(u).hostname]; } catch { return []; } });
  if (hosts.some((h) => h === "claude.ai" || h === "claude.com")) return "Claude";
  if (hosts.some((h) => h === "chatgpt.com")) return "ChatGPT";
  if (client.redirectUris.some((u) => MUSE_CALLBACKS.has(u))) return "Muse";
  return client.name.replace(/\s+/g, " ").trim().slice(0, 40) || "connector";
}
