import { createHash } from "node:crypto";

/**
 * Google 登入 (多帳號, docs/superpowers/specs/2026-11-13-multi-account-design.md): OpenID Connect, the authorization code
 * with PKCE. The server trades the code for the id_token at Google's token endpoint itself, over TLS and with the
 * client secret, so the token's signature need not be checked (OpenID Connect Core 3.1.3.7, step 6); its claims are.
 */

/** who Google says signed in: the account is bound to sub (an email can change hands), the email is for showing */
interface GoogleIdentity { sub: string; email: string; name?: string }

export const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

export type IdTokenCheck = { ok: true; identity: GoogleIdentity } | { ok: false; error: "bad_token" | "email_unverified" };

/** the id_token's claims as a sign-in for this client, with this nonce, now */
export function checkIdToken(
  claims: Record<string, unknown>, expected: { clientId: string; issuers: readonly string[]; nonce: string; now: number },
): IdTokenCheck {
  const bad = { ok: false, error: "bad_token" } as const;
  if (typeof claims.iss !== "string" || !expected.issuers.includes(claims.iss)) return bad;
  const aud = claims.aud;
  if (Array.isArray(aud)) {
    if (!aud.includes(expected.clientId) || (aud.length > 1 && claims.azp !== expected.clientId)) return bad;
  } else if (aud !== expected.clientId) return bad;
  if (typeof claims.exp !== "number" || claims.exp * 1000 <= expected.now) return bad;
  if (typeof claims.nonce !== "string" || claims.nonce !== expected.nonce) return bad;
  if (typeof claims.sub !== "string" || claims.sub === "") return bad;
  const verified = claims.email_verified === true || claims.email_verified === "true";
  if (!verified || typeof claims.email !== "string" || claims.email === "") return { ok: false, error: "email_unverified" };
  const identity: GoogleIdentity = { sub: claims.sub, email: claims.email.toLowerCase() };
  if (typeof claims.name === "string" && claims.name) identity.name = claims.name;
  return { ok: true, identity };
}

/** a JWT's payload (unchecked: see checkIdToken); undefined when it is not one */
export function claimsOf(jwt: string): Record<string, unknown> | undefined {
  const parts = jwt.split(".");
  if (parts.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(parts[1]!)) return undefined;
  try {
    const payload: unknown = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8"));
    return payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

/** PKCE's S256: base64url(SHA-256(verifier)) */
export const pkceChallenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

/**
 * Where to go once signed in: a path on this site (the page that sent the owner to the login page); anything else is
 * the home page, so a link cannot send a fresh login off to another site. The web's loginNext is the same rule.
 */
export function sitePath(next: string | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || /[\u0000-\u001f]/.test(next)) return "/";
  return next;
}
