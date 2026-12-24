import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createGoogleSignIn } from "../src/infrastructure/google/google-sign-in";
import { pkceChallenge } from "../src/domain/google-login";
import { FAKE_GOOGLE_CLIENT_ID, FAKE_GOOGLE_CLIENT_SECRET, startFakeGoogle } from "../../web/e2e/fake-google";

let fake: Awaited<ReturnType<typeof startFakeGoogle>>;
beforeAll(async () => { fake = await startFakeGoogle(); });
afterAll(() => fake.close());

const CALLBACK = "http://localhost:5173/api/auth/google/callback";

/** what the browser does at the consent page: the code Google sends back */
async function consent(url: string): Promise<URL> {
  const res = await fetch(url, { redirect: "manual" });
  return new URL(res.headers.get("location")!);
}

describe("Google sign-in", () => {
  it("asks for openid email profile with PKCE, and trades the code for the id_token's claims", async () => {
    const google = createGoogleSignIn({ clientId: FAKE_GOOGLE_CLIENT_ID, clientSecret: FAKE_GOOGLE_CLIENT_SECRET, baseURL: fake.url });
    expect(google.issuers).toEqual([fake.url]);
    const url = new URL(google.authorizeUrl({ redirectUri: CALLBACK, state: "s1", nonce: "n1", challenge: pkceChallenge("v".repeat(43)) }));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: "code", client_id: FAKE_GOOGLE_CLIENT_ID, redirect_uri: CALLBACK, scope: "openid email profile",
      state: "s1", nonce: "n1", code_challenge_method: "S256",
    });
    fake.as = { sub: "g-1", email: "a@example.com" };
    const back = await consent(url.toString());
    expect(back.searchParams.get("state")).toBe("s1");
    const claims = await google.exchange({ code: back.searchParams.get("code")!, verifier: "v".repeat(43), redirectUri: CALLBACK });
    expect(claims).toMatchObject({ iss: fake.url, aud: FAKE_GOOGLE_CLIENT_ID, sub: "g-1", email: "a@example.com", nonce: "n1" });
  });

  it("throws when Google refuses the code (a wrong verifier, a code used twice, a wrong secret)", async () => {
    const google = createGoogleSignIn({ clientId: FAKE_GOOGLE_CLIENT_ID, clientSecret: FAKE_GOOGLE_CLIENT_SECRET, baseURL: fake.url });
    const url = google.authorizeUrl({ redirectUri: CALLBACK, state: "s", nonce: "n", challenge: pkceChallenge("w".repeat(43)) });
    const code = (await consent(url)).searchParams.get("code")!;
    await expect(google.exchange({ code, verifier: "x".repeat(43), redirectUri: CALLBACK })).rejects.toThrow(/400/);
    await expect(google.exchange({ code, verifier: "w".repeat(43), redirectUri: CALLBACK })).rejects.toThrow(/400/);
    const wrong = createGoogleSignIn({ clientId: FAKE_GOOGLE_CLIENT_ID, clientSecret: "nope", baseURL: fake.url });
    const again = (await consent(url)).searchParams.get("code")!;
    await expect(wrong.exchange({ code: again, verifier: "w".repeat(43), redirectUri: CALLBACK })).rejects.toThrow(/401/);
  });

  it("is Google's own addresses without a stand-in", () => {
    const google = createGoogleSignIn({ clientId: "c", clientSecret: "s" });
    expect(google.authorizeUrl({ redirectUri: CALLBACK, state: "s", nonce: "n", challenge: "c" })).toMatch(/^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
    expect(google.issuers).toContain("https://accounts.google.com");
  });
});
