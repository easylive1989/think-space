import type { GoogleSignIn } from "../../application/google-sign-in";
import { claimsOf, GOOGLE_ISSUERS } from "../../domain/google-login";

const TIMEOUT_MS = 15_000;

/**
 * Google's OpenID Connect: the consent page and the token endpoint, with only openid email profile (scopes Google
 * does not review). baseURL: a stand-in for Google (web/e2e/fake-google.ts), for tests and e2e only; its address is
 * its issuer.
 */
export function createGoogleSignIn(opts: { clientId: string; clientSecret: string; baseURL?: string }): GoogleSignIn {
  const authorize = opts.baseURL ? `${opts.baseURL}/o/oauth2/v2/auth` : "https://accounts.google.com/o/oauth2/v2/auth";
  const token = opts.baseURL ? `${opts.baseURL}/token` : "https://oauth2.googleapis.com/token";
  return {
    clientId: opts.clientId,
    issuers: opts.baseURL ? [opts.baseURL] : GOOGLE_ISSUERS,
    authorizeUrl({ redirectUri, state, nonce, challenge }) {
      const q = new URLSearchParams({
        response_type: "code", client_id: opts.clientId, redirect_uri: redirectUri, scope: "openid email profile",
        state, nonce, code_challenge: challenge, code_challenge_method: "S256",
        // someone with several Google accounts picks which one each time, rather than being signed in as the last one
        prompt: "select_account",
      });
      return `${authorize}?${q}`;
    },
    async exchange({ code, verifier, redirectUri }) {
      const res = await fetch(token, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirectUri,
          client_id: opts.clientId, client_secret: opts.clientSecret,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = await res.json().catch(() => null) as { id_token?: unknown; error?: unknown } | null;
      if (!res.ok) throw new Error(`Google token endpoint: ${res.status} ${typeof body?.error === "string" ? body.error : ""}`.trim());
      const claims = typeof body?.id_token === "string" ? claimsOf(body.id_token) : undefined;
      if (!claims) throw new Error("Google token endpoint: no id_token");
      return claims;
    },
  };
}
