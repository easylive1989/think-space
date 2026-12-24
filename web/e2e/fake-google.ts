import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createHash, randomBytes } from "node:crypto";

/** the client the fake knows: what the server is configured with in tests and e2e */
export const FAKE_GOOGLE_CLIENT_ID = "e2e-client.apps.googleusercontent.com";
export const FAKE_GOOGLE_CLIENT_SECRET = "e2e-google-secret";

/** who signs in at the fake's consent page */
export interface FakeGoogleUser { sub: string; email: string; emailVerified?: boolean; name?: string }

interface Grant { user: FakeGoogleUser; nonce: string; challenge: string; redirectUri: string; clientId: string }

/**
 * A stand-in for Google's sign-in (OpenID Connect), so tests and e2e never reach Google. Its consent page signs in
 * whoever `as` names at that moment, at once, and sends the browser back with a code; the token endpoint checks the
 * client, the redirect URI and PKCE, and answers an id_token with the nonce it was given (signed with nothing: the
 * server reads it straight from the token endpoint and does not check signatures). Its issuer is its own address.
 */
export async function startFakeGoogle(): Promise<{
  url: string;
  /** the Google account that signs in next; null: the person cancels */
  as: FakeGoogleUser | null;
  /** what the consent page was asked: one entry per sign-in */
  authorizations: URLSearchParams[];
  close(): Promise<void>;
}> {
  const grants = new Map<string, Grant>();
  const state = {
    url: "",
    as: { sub: "google-paul", email: "paul@example.com", name: "Paul" } as FakeGoogleUser | null,
    authorizations: [] as URLSearchParams[],
    close: () => Promise.resolve(),
  };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (d: Buffer) => chunks.push(d));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", state.url);
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify(body));
      };
      if (req.method === "GET" && url.pathname === "/o/oauth2/v2/auth") {
        const q = url.searchParams;
        state.authorizations.push(q);
        const redirectUri = q.get("redirect_uri") ?? "";
        if (q.get("client_id") !== FAKE_GOOGLE_CLIENT_ID || q.get("response_type") !== "code" || q.get("code_challenge_method") !== "S256"
          || !q.get("code_challenge") || !q.get("nonce") || !/^https?:\/\//.test(redirectUri)) return send(400, { error: "invalid_request" });
        const back = new URL(redirectUri);
        back.searchParams.set("state", q.get("state") ?? "");
        if (!state.as) {
          back.searchParams.set("error", "access_denied");
        } else {
          const code = randomBytes(16).toString("hex");
          grants.set(code, { user: state.as, nonce: q.get("nonce")!, challenge: q.get("code_challenge")!, redirectUri, clientId: q.get("client_id")! });
          back.searchParams.set("code", code);
        }
        res.writeHead(302, { location: back.toString() });
        return res.end();
      }
      if (req.method === "POST" && url.pathname === "/token") {
        const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
        const code = form.get("code") ?? "";
        const grant = grants.get(code);
        grants.delete(code);
        const verifier = form.get("code_verifier") ?? "";
        if (form.get("grant_type") !== "authorization_code" || form.get("client_id") !== FAKE_GOOGLE_CLIENT_ID
          || form.get("client_secret") !== FAKE_GOOGLE_CLIENT_SECRET) return send(401, { error: "invalid_client" });
        if (!grant || grant.redirectUri !== form.get("redirect_uri")
          || createHash("sha256").update(verifier).digest("base64url") !== grant.challenge) return send(400, { error: "invalid_grant" });
        const now = Math.floor(Date.now() / 1000);
        const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
        const claims = {
          iss: state.url, aud: grant.clientId, azp: grant.clientId, sub: grant.user.sub, email: grant.user.email,
          email_verified: grant.user.emailVerified ?? true, name: grant.user.name, nonce: grant.nonce, iat: now, exp: now + 3600,
        };
        return send(200, { access_token: "fake", token_type: "Bearer", expires_in: 3600, scope: "openid email profile",
          id_token: `${part({ alg: "RS256", typ: "JWT" })}.${part(claims)}.ZmFrZQ` });
      }
      send(404, { error: "not_found" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  state.url = `http://127.0.0.1:${port}`;
  state.close = () => new Promise((r) => server.close(() => r()));
  return state;
}
