import { createHash, randomBytes } from "node:crypto";
import {
  ACCESS_PREFIX, ACCESS_TTL_MS, CLIENT_UNUSED_MS, UNUSED_CLIENTS_MAX, CODE_TTL_MS, connectionAlive, grantedScope, isPkceChallenge, isPkceVerifier,
  appNameOf, readRegistration, REFRESH_GRACE_MS, REFRESH_PREFIX, sameResource, scopeCanWrite,
} from "../domain/oauth";
import type { OAuthRepository } from "../domain/repositories";
import type { UnitOfWork } from "./unit-of-work";

/** RFC 6749 / 7591 error codes, as the HTTP layer answers them */
export type OAuthErrorCode =
  | "invalid_request" | "invalid_client" | "invalid_grant" | "unsupported_grant_type" | "unsupported_response_type"
  | "invalid_target" | "invalid_redirect_uri" | "invalid_client_metadata";

export class OAuthError extends Error {
  constructor(public code: OAuthErrorCode, message?: string) {
    super(message ?? code);
  }
}

/** what Claude sends the owner's browser to the authorization page with (RFC 6749 4.1.1, PKCE, RFC 8707) */
export interface AuthorizeRequest {
  responseType?: string; clientId?: string; redirectUri?: string; codeChallenge?: string; codeChallengeMethod?: string;
  state?: string; resource?: string; scope?: string;
}

interface TokenAnswer {
  access_token: string; token_type: "Bearer"; expires_in: number; refresh_token: string; scope: string;
}

/** a connection as the account page lists it; canWrite: the owner ticked 也允許修改 */
interface ConnectionView { id: string; clientName: string; createdAt: number; usedAt: number; canWrite: boolean }

/** what a good access token lets its holder do on /mcp */
export interface AccessGrant {
  write: boolean;
  /** who holds it, for what it proposes to be said whose: "Claude", "ChatGPT", else the name the client registered */
  app?: string;
}

/**
 * The Claude connector's authorization server (owner only: the HTTP layer checks that whoever approves is the owner).
 * Codes live in memory for a minute; tokens are kept as their SHA-256.
 */
export interface OAuthService {
  /** RFC 7591; throws OAuthError("invalid_redirect_uri" | "invalid_client_metadata") */
  register(body: unknown): { clientId: string; clientName: string; redirectUris: string[]; createdAt: number };
  /**
   * checks an authorization request before the owner is asked; throws OAuthError when it is not one to send back to
   * (unknown client, an address it did not register, no S256 challenge, another resource)
   */
  check(req: AuthorizeRequest, mcpUrl: string): { clientName: string; redirectUri: string };
  /** the owner allowed it (and writing too, when allowWrite): where to send the browser, with a fresh code */
  approve(req: AuthorizeRequest, mcpUrl: string, allowWrite?: boolean): string;
  /** the owner said no: where to send the browser, with access_denied */
  deny(req: AuthorizeRequest, mcpUrl: string): string;
  /** RFC 6749 section 3.2: the authorization_code and refresh_token grants; throws OAuthError */
  token(params: Record<string, string | undefined>, mcpUrl: string): TokenAnswer;
  /** for an access token of a connection still alive, what it may do; undefined for any other */
  authenticate(accessToken: string): AccessGrant | undefined;
  connections(): ConnectionView[];
  /** false when there was no such connection */
  disconnect(id: string): boolean;
  /** forgets codes past their minute, connections that ended and clients that never got one */
  prune(): void;
}

interface Code {
  clientId: string; redirectUri: string; challenge: string; scope: string; expiresAt: number;
  /** the resource it was asked for (RFC 8707), when one was named */
  resource?: string;
  /** the connection the code was exchanged for: ended if the code comes again (RFC 6749 4.1.2) */
  usedBy?: string;
}

/** RFC 9207: the issuer named in every answer, the same as the metadata's (the site the MCP server is on) */
const issuerOf = (mcpUrl: string) => new URL(mcpUrl).origin;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const token = (prefix: string) => prefix + randomBytes(32).toString("base64url");
/** a connection's last use is written at most once a minute, not on every call */
const TOUCH_EVERY_MS = 60_000;

export function createOAuthService(deps: {
  uow: UnitOfWork; oauth: OAuthRepository; now: () => number; newId: () => string;
  /** the session epoch: 登出所有裝置 ends every connection too */
  epoch: () => number;
}): OAuthService {
  const { uow, oauth, now } = deps;
  const codes = new Map<string, Code>();

  function check(req: AuthorizeRequest, mcpUrl: string) {
    const client = req.clientId ? oauth.getClient(req.clientId) : undefined;
    if (!client) throw new OAuthError("invalid_client", "unknown client");
    if (!req.redirectUri || !client.redirectUris.includes(req.redirectUri)) throw new OAuthError("invalid_redirect_uri");
    if (req.responseType !== "code") throw new OAuthError("unsupported_response_type");
    if (req.codeChallengeMethod !== "S256" || !isPkceChallenge(req.codeChallenge)) throw new OAuthError("invalid_request", "PKCE S256 is required");
    if (!sameResource(req.resource, mcpUrl)) throw new OAuthError("invalid_target");
    return { clientName: client.name, redirectUri: req.redirectUri };
  }

  const back = (redirectUri: string, params: Record<string, string | undefined>) => {
    const url = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
    return url.toString();
  };

  const issue = () => {
    const access = token(ACCESS_PREFIX);
    const refresh = token(REFRESH_PREFIX);
    return { access, refresh, accessHash: sha256(access), refreshHash: sha256(refresh), accessExpiresAt: now() + ACCESS_TTL_MS };
  };
  const answer = (t: { access: string; refresh: string }, scope: string): TokenAnswer => ({
    access_token: t.access, token_type: "Bearer", expires_in: ACCESS_TTL_MS / 1000, refresh_token: t.refresh, scope,
  });

  function prune() {
    const t = now();
    for (const [code, c] of codes) if (c.expiresAt <= t) codes.delete(code);
    // ended by 登出所有裝置 or left unused: nothing can bring them back
    for (const c of oauth.list()) if (!connectionAlive(c, t, deps.epoch())) oauth.remove(c.id);
    oauth.removeUnusedClients(t - CLIENT_UNUSED_MS);
  }

  function exchangeCode(params: Record<string, string | undefined>, mcpUrl: string): TokenAnswer {
    const { code, redirect_uri: redirectUri, code_verifier: verifier, client_id: clientId } = params;
    if (!code || !redirectUri || !clientId) throw new OAuthError("invalid_request");
    if (!oauth.getClient(clientId)) throw new OAuthError("invalid_client");
    const found = codes.get(code);
    if (!found || found.expiresAt <= now()) throw new OAuthError("invalid_grant");
    if (found.usedBy) {
      // a code that comes twice was seen by someone else too: the tokens it gave stop working
      oauth.remove(found.usedBy);
      codes.delete(code);
      throw new OAuthError("invalid_grant");
    }
    if (found.clientId !== clientId || found.redirectUri !== redirectUri) throw new OAuthError("invalid_grant");
    if (!isPkceVerifier(verifier) || createHash("sha256").update(verifier).digest("base64url") !== found.challenge) {
      throw new OAuthError("invalid_grant");
    }
    if (!sameResource(params.resource, mcpUrl)) throw new OAuthError("invalid_target");
    // the token is for what the code was for (RFC 8707 2.2)
    if (params.resource !== undefined && found.resource !== undefined && params.resource !== found.resource) throw new OAuthError("invalid_target");
    const t = issue();
    const id = deps.newId();
    uow.run(() => {
      oauth.addConnection({
        id, clientId, epoch: deps.epoch(), scope: found.scope, accessHash: t.accessHash, accessExpiresAt: t.accessExpiresAt,
        refreshHash: t.refreshHash, createdAt: now(), usedAt: now(),
      });
      oauth.markConnected(clientId, now());
    });
    found.usedBy = id;
    return answer(t, found.scope);
  }

  function refresh(params: Record<string, string | undefined>, mcpUrl: string): TokenAnswer {
    const { refresh_token: given, client_id: clientId } = params;
    if (!given || !clientId) throw new OAuthError("invalid_request");
    if (!oauth.getClient(clientId)) throw new OAuthError("invalid_client");
    if (!sameResource(params.resource, mcpUrl)) throw new OAuthError("invalid_target");
    const hash = sha256(given);
    const reused = uow.run(() => {
      const conn = oauth.byRefreshHash(hash);
      if (!conn || conn.clientId !== clientId || !connectionAlive(conn, now(), deps.epoch())) return "invalid" as const;
      // a refresh token already replaced: a retry while it is fresh, else someone else has it and the connection ends
      if (conn.refreshHash !== hash && now() - (conn.rotatedAt ?? 0) >= REFRESH_GRACE_MS) {
        oauth.remove(conn.id);
        return "invalid" as const;
      }
      return conn;
    });
    if (reused === "invalid") throw new OAuthError("invalid_grant");
    return uow.run(() => {
      const conn = reused;
      // the refresh token is used up: the next one comes with these
      const t = issue();
      oauth.rotate(conn.id, { accessHash: t.accessHash, accessExpiresAt: t.accessExpiresAt, refreshHash: t.refreshHash, usedAt: now() });
      return answer(t, conn.scope);
    });
  }

  return {
    register(body) {
      const r = readRegistration(body);
      if (!r.ok) throw new OAuthError(r.error);
      const client = { id: deps.newId(), name: r.name, redirectUris: r.redirectUris, createdAt: now() };
      uow.run(() => {
        oauth.addClient(client);
        oauth.keepNewestUnusedClients(UNUSED_CLIENTS_MAX);
      });
      return { clientId: client.id, clientName: client.name, redirectUris: client.redirectUris, createdAt: client.createdAt };
    },
    check,
    approve(req, mcpUrl, allowWrite = false) {
      const { redirectUri } = check(req, mcpUrl);
      prune();
      const code = randomBytes(32).toString("base64url");
      codes.set(code, {
        clientId: req.clientId!, redirectUri, challenge: req.codeChallenge!, scope: grantedScope(allowWrite), expiresAt: now() + CODE_TTL_MS,
        ...(req.resource !== undefined ? { resource: req.resource } : {}),
      });
      return back(redirectUri, { code, state: req.state, iss: issuerOf(mcpUrl) });
    },
    deny(req, mcpUrl) {
      const { redirectUri } = check(req, mcpUrl);
      return back(redirectUri, { error: "access_denied", state: req.state, iss: issuerOf(mcpUrl) });
    },
    token(params, mcpUrl) {
      if (params.grant_type === "authorization_code") return exchangeCode(params, mcpUrl);
      if (params.grant_type === "refresh_token") return refresh(params, mcpUrl);
      throw new OAuthError(params.grant_type ? "unsupported_grant_type" : "invalid_request");
    },
    authenticate(accessToken) {
      if (!accessToken.startsWith(ACCESS_PREFIX)) return undefined;
      const conn = oauth.byAccessHash(sha256(accessToken));
      const t = now();
      if (!conn || conn.accessExpiresAt <= t || !connectionAlive(conn, t, deps.epoch())) return undefined;
      if (t - conn.usedAt >= TOUCH_EVERY_MS) oauth.touch(conn.id, t);
      const client = oauth.getClient(conn.clientId);
      return { write: scopeCanWrite(conn.scope), app: client ? appNameOf(client) : "connector" };
    },
    connections: () => oauth.list().filter((c) => connectionAlive(c, now(), deps.epoch())).map((c) => ({
      id: c.id, clientName: c.clientName, createdAt: c.createdAt, usedAt: c.usedAt, canWrite: scopeCanWrite(c.scope),
    })),
    disconnect: (id) => oauth.remove(id),
    prune,
  };
}
