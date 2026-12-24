import { describe, expect, it } from "vitest";
import {
  appNameOf, appOf, CONNECTION_IDLE_MS, connectionAlive, grantedScope, isPkceChallenge, isPkceVerifier, readRegistration, redirectAllowed, sameResource, scopeCanWrite,
} from "../../src/domain/oauth";

/** where Meta's Muse is sent back */
const MUSE = [
  "https://agent.meta.ai/api/hatch/oauth/callback", "https://muse.ai/api/hatch/oauth/callback", "https://platform.muse.ai/oauth/credential-test/callback",
];

describe("oauth redirect addresses", () => {
  it("sends codes back to Claude's apps", () => {
    expect(redirectAllowed("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(redirectAllowed("https://claude.com/api/mcp/auth_callback")).toBe(true);
  });

  it("sends codes back to ChatGPT (its stable address, or one with a callback id)", () => {
    expect(redirectAllowed("https://chatgpt.com/connector_platform_oauth_redirect")).toBe(true);
    expect(redirectAllowed("https://chatgpt.com/connector/oauth/abc_123-XYZ")).toBe(true);
  });

  it("sends codes back to Meta's Muse at exactly the addresses it registers (2026-12-10)", () => {
    for (const uri of MUSE) expect(redirectAllowed(uri), uri).toBe(true);
  });

  it("sends codes back to the owner's own computer on any port (Claude Code)", () => {
    expect(redirectAllowed("http://localhost:3118/callback")).toBe(true);
    expect(redirectAllowed("http://127.0.0.1:50211/callback")).toBe(true);
    expect(redirectAllowed("http://localhost/callback")).toBe(true);
  });

  it("sends codes nowhere else", () => {
    for (const uri of [
      "https://claude.ai/somewhere-else", "https://evil.example/api/mcp/auth_callback", "http://claude.ai/api/mcp/auth_callback",
      "https://claude.ai.evil.example/api/mcp/auth_callback", "https://claude.ai/api/mcp/auth_callback?x=1",
      "https://claude.ai/api/mcp/auth_callback#x", "http://localhost.evil.example/callback", "https://user@claude.ai/api/mcp/auth_callback",
      "http://192.168.1.2:3000/callback", "javascript:alert(1)", "not a url",
      "https://chatgpt.com/somewhere-else", "https://evil.chatgpt.com/connector_platform_oauth_redirect",
      "http://chatgpt.com/connector_platform_oauth_redirect", "https://chatgpt.com.evil.example/connector_platform_oauth_redirect",
      "https://chatgpt.com/connector_platform_oauth_redirect?x=1", "https://chatgpt.com/connector/oauth/", "https://chatgpt.com/connector/oauth/a/b",
      "https://chatgpt.com/connector/oauth/a%2Fb", "https://chatgpt.com/connector/oauth/a?x=1", "https://chatgpt.com/connector/oauth/a#x",
      "https://chatgpt.com:8443/connector_platform_oauth_redirect",
      "https://muse.ai/api/hatch/oauth/callback/x", "https://muse.ai/api/hatch/oauth/callback?x=1", "https://muse.ai/api/hatch/oauth/callback#x",
      "http://muse.ai/api/hatch/oauth/callback", "https://evil.muse.ai/api/hatch/oauth/callback", "https://muse.ai.evil.example/api/hatch/oauth/callback",
      "https://agent.meta.ai/api/hatch/oauth/other", "https://meta.ai/api/hatch/oauth/callback", "https://platform.muse.ai/oauth/credential-test",
      "https://muse.ai:8443/api/hatch/oauth/callback", "https://user@muse.ai/api/hatch/oauth/callback",
    ]) expect(redirectAllowed(uri), uri).toBe(false);
  });
});

describe("which app a client is", () => {
  it("knows Claude, ChatGPT and Muse by where the code goes, anything else as a program on this computer", () => {
    expect(appOf("https://claude.ai/api/mcp/auth_callback")).toBe("claude");
    expect(appOf("https://chatgpt.com/connector_platform_oauth_redirect")).toBe("chatgpt");
    for (const uri of MUSE) expect(appOf(uri), uri).toBe("muse");
    expect(appOf("http://localhost:3118/callback")).toBe("local");
  });

  it("names Muse by its addresses, never by the name a client gives itself", () => {
    expect(appNameOf({ name: "Hatch", redirectUris: MUSE })).toBe("Muse");
    expect(appNameOf({ name: "Muse", redirectUris: ["http://localhost:1/cb"] })).toBe("Muse");
    expect(appNameOf({ name: "Claude", redirectUris: ["https://muse.ai/api/hatch/oauth/callback"] })).toBe("Muse");
  });
});

describe("oauth client registration", () => {
  it("takes Muse's registration, both of its addresses", () => {
    const uris = ["https://platform.muse.ai/oauth/credential-test/callback", "https://muse.ai/api/hatch/oauth/callback"];
    expect(readRegistration({ client_name: "Muse", redirect_uris: uris })).toEqual({ ok: true, name: "Muse", redirectUris: uris });
  });

  it("takes a public client whose addresses are all allowed", () => {
    expect(readRegistration({ client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] }))
      .toEqual({ ok: true, name: "Claude", redirectUris: ["https://claude.ai/api/mcp/auth_callback"] });
  });

  it("names a client without a name, and keeps names short", () => {
    const r = readRegistration({ redirect_uris: ["http://localhost:1/callback"] });
    expect(r).toMatchObject({ ok: true, name: "MCP client" });
    const long = readRegistration({ client_name: "x".repeat(500), redirect_uris: ["http://localhost:1/callback"] });
    expect(long.ok && long.name.length).toBe(100);
  });

  it("refuses addresses that are not allowed, and missing ones", () => {
    expect(readRegistration({ redirect_uris: ["https://evil.example/cb"] })).toEqual({ ok: false, error: "invalid_redirect_uri" });
    expect(readRegistration({ redirect_uris: [] })).toEqual({ ok: false, error: "invalid_redirect_uri" });
    expect(readRegistration({})).toEqual({ ok: false, error: "invalid_redirect_uri" });
    expect(readRegistration(null)).toEqual({ ok: false, error: "invalid_client_metadata" });
    expect(readRegistration({ redirect_uris: Array(11).fill("http://localhost/cb") })).toEqual({ ok: false, error: "invalid_redirect_uri" });
  });
});

describe("pkce", () => {
  it("knows a verifier and an S256 challenge by their shape", () => {
    expect(isPkceVerifier("a".repeat(43))).toBe(true);
    expect(isPkceVerifier("a-._~".repeat(20) + "abc")).toBe(true);
    expect(isPkceVerifier("a".repeat(42))).toBe(false);
    expect(isPkceVerifier("a".repeat(129))).toBe(false);
    expect(isPkceVerifier("a".repeat(42) + "+")).toBe(false);
    expect(isPkceChallenge("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")).toBe(true);
    expect(isPkceChallenge("short")).toBe(false);
  });
});

describe("resource", () => {
  it("takes no resource, or this site's /mcp however it ends", () => {
    expect(sameResource(undefined, "https://think.example/mcp")).toBe(true);
    expect(sameResource("https://think.example/mcp", "https://think.example/mcp")).toBe(true);
    expect(sameResource("https://think.example/mcp/", "https://think.example/mcp")).toBe(true);
    expect(sameResource("https://think.example/", "https://think.example/mcp")).toBe(true);
    expect(sameResource("https://think.example", "https://think.example/mcp")).toBe(true);
    expect(sameResource("https://other.example/mcp", "https://think.example/mcp")).toBe(false);
    expect(sameResource("https://think.example/api", "https://think.example/mcp")).toBe(false);
  });
});

describe("scope", () => {
  it("grants writing only when the owner allowed it", () => {
    expect(grantedScope(false)).toBe("think");
    expect(grantedScope(true)).toBe("think think:write");
    expect(scopeCanWrite("think")).toBe(false);
    expect(scopeCanWrite("think think:write")).toBe(true);
    expect(scopeCanWrite("think:writer")).toBe(false);
  });
});

describe("connections", () => {
  const conn = { epoch: 7, usedAt: 1_000 };
  it("lives while the owner has not logged out everywhere and it is used", () => {
    expect(connectionAlive(conn, 1_000 + CONNECTION_IDLE_MS - 1, 7)).toBe(true);
    expect(connectionAlive(conn, 1_000 + CONNECTION_IDLE_MS, 7)).toBe(false);
    expect(connectionAlive(conn, 2_000, 8)).toBe(false);
  });
});
