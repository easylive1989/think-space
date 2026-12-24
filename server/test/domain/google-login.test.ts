import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { checkIdToken, claimsOf, GOOGLE_ISSUERS, pkceChallenge, sitePath } from "../../src/domain/google-login";

const NOW = 1_800_000_000_000;
const good = {
  iss: "https://accounts.google.com", aud: "client-1", sub: "1234567890", email: "Paul@Example.com", email_verified: true,
  nonce: "n-1", exp: NOW / 1000 + 600, iat: NOW / 1000, name: "Paul",
};
const check = (claims: Record<string, unknown>) => checkIdToken(claims, { clientId: "client-1", issuers: GOOGLE_ISSUERS, nonce: "n-1", now: NOW });

describe("checkIdToken", () => {
  it("takes Google's answer for this client and this sign-in", () => {
    expect(check(good)).toEqual({ ok: true, identity: { sub: "1234567890", email: "paul@example.com", name: "Paul" } });
    expect(check({ ...good, iss: "accounts.google.com" })).toMatchObject({ ok: true });
    // several audiences: ours among them, and it is for us
    expect(check({ ...good, aud: ["client-1", "other"], azp: "client-1" })).toMatchObject({ ok: true });
  });

  it("refuses a token for another client, another issuer, another sign-in, or one that ended", () => {
    for (const bad of [
      { ...good, aud: "client-2" }, { ...good, aud: ["client-1", "other"], azp: "other" }, { ...good, aud: undefined },
      { ...good, iss: "https://evil.example" }, { ...good, iss: undefined },
      { ...good, nonce: "n-2" }, { ...good, nonce: undefined },
      { ...good, exp: NOW / 1000 - 1 }, { ...good, exp: "soon" },
      { ...good, sub: "" }, { ...good, sub: 42 },
    ]) expect(check(bad)).toEqual({ ok: false, error: "bad_token" });
  });

  it("wants an email Google has verified", () => {
    expect(check({ ...good, email_verified: false })).toEqual({ ok: false, error: "email_unverified" });
    expect(check({ ...good, email_verified: "true" })).toMatchObject({ ok: true });
    expect(check({ ...good, email: undefined })).toEqual({ ok: false, error: "email_unverified" });
  });
});

describe("claimsOf", () => {
  it("reads a JWT's payload", () => {
    const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    expect(claimsOf(`${part({ alg: "RS256" })}.${part(good)}.c2ln`)).toEqual(good);
    for (const bad of ["", "a.b", "a.!!!.c", `${part({})}.${Buffer.from("[1]").toString("base64url")}.c`]) expect(claimsOf(bad)).toBeUndefined();
  });
});

describe("pkceChallenge", () => {
  it("is S256: the verifier's SHA-256, base64url", () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    expect(pkceChallenge(verifier)).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    expect(pkceChallenge("x")).toBe(createHash("sha256").update("x").digest("base64url"));
  });
});

describe("sitePath", () => {
  it("is a path on this site, else the home page", () => {
    expect(sitePath("/spaces?x=1")).toBe("/spaces?x=1");
    for (const bad of [undefined, "", "https://evil.example", "//evil.example", "/\\evil.example", "spaces", "/a\nb"]) expect(sitePath(bad)).toBe("/");
  });
});
