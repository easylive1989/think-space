import { describe, it, expect, afterEach, beforeAll, afterAll } from "vitest";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { startServer, type RunningServer } from "../src/boot";
import type { Config } from "../src/config";
import { openDb } from "../src/db/open";
import { openAccountsDb } from "../src/db/accounts-schema";
import { createSqliteAccountRepository } from "../src/infrastructure/sqlite/account-repository";
import { PASSWORD } from "./helpers";
import { browser } from "./site-browser";
import { FAKE_GOOGLE_CLIENT_ID, FAKE_GOOGLE_CLIENT_SECRET, startFakeGoogle } from "../../web/e2e/fake-google";

let google: Awaited<ReturnType<typeof startFakeGoogle>>;
beforeAll(async () => { google = await startFakeGoogle(); });
afterAll(() => google.close());

let running: RunningServer | null = null;
afterEach(async () => { await running?.shutdown().catch(() => {}); running = null; });

/** Paul's account on localhost, and Bob's on bob.localhost (he signs in with Google account g-bob) */
async function start(opts: { google?: boolean; ownerPassword?: string | null; ownerEmail?: string | null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "think-google-"));
  const config: Config = {
    port: 0, dbPath: join(dir, "think.db"), filesDir: join(dir, "files"), ownerPassword: opts.ownerPassword === undefined ? PASSWORD : opts.ownerPassword, ownerEmail: opts.ownerEmail ?? null, quotaBytes: null,
    sessionSecret: "z".repeat(32), cookieSecure: false, trustProxy: true, webDist: null, apiToken: null, importAllowPrivate: false,
    anthropicBaseUrl: null, groqBaseUrl: null, openaiBaseUrl: null, cloudflareBaseUrl: null, backup: null, litestreamConfig: null,
    primaryHosts: ["localhost"], litestreamAccountConfig: null,
    google: opts.google === false ? null : { clientId: FAKE_GOOGLE_CLIENT_ID, clientSecret: FAKE_GOOGLE_CLIENT_SECRET },
    googleBaseUrl: google.url,
  };
  const bobDb = join(dir, "accounts", "bob", "think.db");
  mkdirSync(dirname(bobDb), { recursive: true });
  openDb(bobDb).close();
  const accounts = openAccountsDb(join(dir, "accounts.db"));
  const repo = createSqliteAccountRepository(accounts);
  repo.save({ id: "bob", name: "Bob", isAdmin: false, status: "active", dbPath: bobDb, filesDir: join(dir, "accounts", "bob", "files"), createdAt: 5 });
  repo.setHosts("bob", ["bob.localhost"]);
  repo.setGoogle("bob", { sub: "g-bob", email: "bob@example.com" });
  accounts.close();
  running = await startServer({ config, log: () => {} });
  return running.port;
}

describe("Google 登入 across hosts (多帳號 Task 2)", () => {
  it("signs Bob in on his own host: through the login host and Google, back with a session for his host only", async () => {
    const port = await start();
    const b = browser(port);
    google.as = { sub: "g-bob", email: "bob@example.com" };
    const end = await b.go(`http://bob.localhost:${port}/api/auth/google/start?next=/read`);
    expect(end.url.toString()).toBe(`http://bob.localhost:${port}/read`);
    // Google was told to come back to the login host
    expect(google.authorizations.at(-1)!.get("redirect_uri")).toBe(`http://localhost:${port}/api/auth/google/callback`);
    expect(await b.me(`bob.localhost`)).toBe(true);
    expect(await b.me(`localhost`)).toBe(false);
  });

  it("does not sign in a Google account nobody invited", async () => {
    const port = await start();
    const b = browser(port);
    google.as = { sub: "g-stranger", email: "stranger@example.com" };
    const end = await b.go(`http://bob.localhost:${port}/api/auth/google/start`);
    expect(end.url.toString()).toBe(`http://bob.localhost:${port}/login?error=not_invited`);
    expect(await b.me("bob.localhost")).toBe(false);
  });

  it("refuses a handoff code made up or used, and a start for a host nobody has", async () => {
    const port = await start();
    const b = browser(port);
    google.as = { sub: "g-bob", email: "bob@example.com" };
    // stop just before the handoff
    let answer = await b.send(new URL(`http://bob.localhost:${port}/api/auth/google/start`));
    let url = new URL(answer.location!);
    while (!url.pathname.endsWith("/handoff")) { answer = await b.send(url); url = new URL(answer.location!, url); }
    const tampered = new URL(url);
    tampered.searchParams.set("code", `${url.searchParams.get("code")}x`);
    expect((await b.send(tampered)).location).toBe("/login?error=expired");
    expect((await b.send(url)).location).toBe("/");
    expect(await b.me("bob.localhost")).toBe(true);
    const again = browser(port);
    expect((await again.send(url)).location).toBe("/login?error=expired");
    expect(await again.me("bob.localhost")).toBe(false);

    const unknown = await b.send(new URL(`http://localhost:${port}/api/auth/google/start?host=evil.example&bind=${"a".repeat(43)}`));
    expect(unknown.status).toBe(400);
    expect(unknown.location).toBeNull();
  });

  it("signs in only the browser that started: a handoff link sent to someone else signs them into nothing", async () => {
    const port = await start();
    const bob = browser(port);
    google.as = { sub: "g-bob", email: "bob@example.com" };
    let answer = await bob.send(new URL(`http://bob.localhost:${port}/api/auth/google/start`));
    let url = new URL(answer.location!);
    while (!url.pathname.endsWith("/handoff")) { answer = await bob.send(url); url = new URL(answer.location!, url); }
    // Bob sends the last step to a victim, who has never been to bob.localhost
    const victim = browser(port);
    expect((await victim.send(url)).location).toBe("/login?error=expired");
    expect(await victim.me("bob.localhost")).toBe(false);
    // and a sign-in started on the login host for Bob's host (no cookie on his host) goes nowhere
    expect((await victim.send(new URL(`http://localhost:${port}/api/auth/google/start?host=bob.localhost`))).status).toBe(400);
  });

  it("links Paul's Google account from the account page; then it signs him in", async () => {
    const port = await start();
    const b = browser(port);
    const login = await b.send(new URL(`http://localhost:${port}/api/auth/login`), "POST", { "content-type": "application/json" }, JSON.stringify({ password: PASSWORD }));
    expect(login.status).toBe(204);
    const linked = await b.send(new URL(`http://localhost:${port}/api/auth/google`));
    expect(JSON.parse(linked.body)).toEqual({ linked: false, email: null, canUnlink: true });
    const ticket = JSON.parse((await b.send(new URL(`http://localhost:${port}/api/auth/google/link`), "POST")).body).url as string;
    google.as = { sub: "g-paul", email: "Paul@Example.com" };
    expect((await b.go(ticket)).url.toString()).toBe(`http://localhost:${port}/settings/account?google=linked`);
    expect(JSON.parse((await b.send(new URL(`http://localhost:${port}/api/auth/google`))).body)).toEqual({ linked: true, email: "paul@example.com", canUnlink: true });

    // a ticket opened in another browser (sent to someone) links nothing: it ends where that browser is nobody
    const other = JSON.parse((await b.send(new URL(`http://localhost:${port}/api/auth/google/link`), "POST")).body).url as string;
    google.as = { sub: "g-someone", email: "someone@example.com" };
    expect((await browser(port).go(other)).url.toString()).toBe(`http://localhost:${port}/settings/account?google=failed`);
    expect(JSON.parse((await b.send(new URL(`http://localhost:${port}/api/auth/google`))).body)).toMatchObject({ email: "paul@example.com" });

    const fresh = browser(port);
    google.as = { sub: "g-paul", email: "Paul@Example.com" };
    expect((await fresh.go(`http://localhost:${port}/api/auth/google/start`)).url.toString()).toBe(`http://localhost:${port}/`);
    expect(await fresh.me("localhost")).toBe(true);
    // and not on Bob's host
    const elsewhere = browser(port);
    expect((await elsewhere.go(`http://bob.localhost:${port}/api/auth/google/start`)).url.toString()).toBe(`http://bob.localhost:${port}/login?error=not_invited`);
  });

  it("tells each host how its owner signs in; Bob cannot unlink the Google account he has no password beside", async () => {
    const port = await start();
    const b = browser(port);
    expect(JSON.parse((await b.send(new URL(`http://localhost:${port}/api/auth/options`))).body)).toEqual({ password: true, google: true });
    expect(JSON.parse((await b.send(new URL(`http://bob.localhost:${port}/api/auth/options`))).body)).toEqual({ password: false, google: true });
    google.as = { sub: "g-bob", email: "bob@example.com" };
    await b.go(`http://bob.localhost:${port}/api/auth/google/start`);
    expect(JSON.parse((await b.send(new URL(`http://bob.localhost:${port}/api/auth/google`))).body)).toEqual({ linked: true, email: "bob@example.com", canUnlink: false });
    expect((await b.send(new URL(`http://bob.localhost:${port}/api/auth/google`), "DELETE")).status).toBe(409);
  });

  it("changes how an account signs in from the owner's browser only: an API token is no way to it", async () => {
    const port = await start();
    const b = browser(port);
    google.as = { sub: "g-bob", email: "bob@example.com" };
    await b.go(`http://bob.localhost:${port}/api/auth/google/start`);
    const json = { "content-type": "application/json" };
    const made = await b.send(new URL(`http://bob.localhost:${port}/api/tokens`), "POST", json, JSON.stringify({ name: "CLI" }));
    const { token, record } = JSON.parse(made.body) as { token: string; record: { id: string } };
    const cli = browser(port);
    const auth = { authorization: `Bearer ${token}` };
    expect((await cli.send(new URL(`http://bob.localhost:${port}/api/spaces`), "GET", auth)).status).toBe(200);
    for (const [method, path] of [["POST", "/api/auth/google/link"], ["DELETE", "/api/auth/google"], ["POST", "/api/tokens"],
      ["DELETE", `/api/tokens/${record.id}`], ["POST", "/api/auth/logout-all"],
      // nor to a connector's connection, which would outlive the token
      ["GET", "/api/oauth/authorize"], ["POST", "/api/oauth/authorize"], ["DELETE", "/api/oauth/connections/x"]] as const) {
      const answer = await cli.send(new URL(`http://bob.localhost:${port}${path}`), method, { ...auth, ...json }, method === "POST" ? "{}" : undefined);
      expect([path, answer.status, answer.body]).toEqual([path, 401, JSON.stringify({ error: "unauthorized" })]);
    }
    // listing them is fine
    expect((await cli.send(new URL(`http://bob.localhost:${port}/api/tokens`), "GET", auth)).status).toBe(200);
  });

  it("has no Google 登入 without GOOGLE_CLIENT_ID", async () => {
    const port = await start({ google: false });
    const b = browser(port);
    expect(JSON.parse((await b.send(new URL(`http://localhost:${port}/api/auth/options`))).body)).toEqual({ password: true, google: false });
    expect((await b.send(new URL(`http://localhost:${port}/api/auth/google/start`))).status).toBe(404);
  });
});

describe("an instance whose owner is OWNER_EMAIL, with no password (一人一個容器)", () => {
  const json = { "content-type": "application/json", "x-forwarded-for": "9.9.9.9" };

  it("offers Google only, and no password signs anyone in", async () => {
    const port = await start({ ownerPassword: null, ownerEmail: "paul@example.com" });
    const b = browser(port);
    expect(JSON.parse((await b.send(new URL(`http://localhost:${port}/api/auth/options`))).body)).toEqual({ password: false, google: true });
    for (const password of [PASSWORD, "", "anything at all"]) {
      const answer = await b.send(new URL(`http://localhost:${port}/api/auth/login`), "POST", json, JSON.stringify({ password }));
      expect([answer.status, answer.body]).toEqual([401, JSON.stringify({ error: "invalid_password" })]);
    }
  });

  it("makes the first verified Google account with that email the owner, and nobody else after", async () => {
    const port = await start({ ownerPassword: null, ownerEmail: "paul@example.com" });
    // somebody else first: refused, and the instance is still unclaimed
    google.as = { sub: "g-stranger", email: "stranger@example.com" };
    expect((await browser(port).go(`http://localhost:${port}/api/auth/google/start`)).url.toString()).toBe(`http://localhost:${port}/login?error=not_invited`);
    // the right email, not verified by Google: refused too
    google.as = { sub: "g-fake", email: "paul@example.com", emailVerified: false };
    expect((await browser(port).go(`http://localhost:${port}/api/auth/google/start`)).url.toString()).toBe(`http://localhost:${port}/login?error=not_invited`);
    // the owner
    const b = browser(port);
    google.as = { sub: "g-paul", email: "Paul@Example.com" };
    expect((await b.go(`http://localhost:${port}/api/auth/google/start`)).url.toString()).toBe(`http://localhost:${port}/`);
    expect(JSON.parse((await b.send(new URL(`http://localhost:${port}/api/auth/me`))).body)).toEqual({ owner: true });
    // bound to that Google account: the same email on another one is nobody
    google.as = { sub: "g-other", email: "paul@example.com" };
    expect((await browser(port).go(`http://localhost:${port}/api/auth/google/start`)).url.toString()).toBe(`http://localhost:${port}/login?error=not_invited`);
    // and the owner signs in again
    google.as = { sub: "g-paul", email: "paul@example.com" };
    expect((await browser(port).go(`http://localhost:${port}/api/auth/google/start`)).url.toString()).toBe(`http://localhost:${port}/`);
    // with no password, Google cannot be taken off
    expect(JSON.parse((await b.send(new URL(`http://localhost:${port}/api/auth/google`))).body)).toEqual({ linked: true, email: "paul@example.com", canUnlink: false });
    const off = await b.send(new URL(`http://localhost:${port}/api/auth/google`), "DELETE");
    expect([off.status, off.body]).toEqual([409, JSON.stringify({ error: "cannot_unlink" })]);
    // nor changed for another: with Google the only way in, that could not be undone
    const link = await b.send(new URL(`http://localhost:${port}/api/auth/google/link`), "POST", json, "{}");
    expect([link.status, link.body]).toEqual([409, JSON.stringify({ error: "google_only" })]);
    expect((await b.send(new URL(`http://localhost:${port}/api/auth/google/linked?code=anything`))).location).toBe("/settings/account?google=failed");
  });

  it("keeps OWNER_EMAIL's Google account on a site that has a password too: unlinked, the email would only claim it again", async () => {
    const port = await start({ ownerEmail: "paul@example.com" });
    const b = browser(port);
    google.as = { sub: "g-paul", email: "paul@example.com" };
    expect((await b.go(`http://localhost:${port}/api/auth/google/start`)).url.toString()).toBe(`http://localhost:${port}/`);
    expect(JSON.parse((await b.send(new URL(`http://localhost:${port}/api/auth/options`))).body)).toEqual({ password: true, google: true });
    expect(JSON.parse((await b.send(new URL(`http://localhost:${port}/api/auth/google`))).body)).toEqual({ linked: true, email: "paul@example.com", canUnlink: false });
    expect((await b.send(new URL(`http://localhost:${port}/api/auth/google`), "DELETE")).status).toBe(409);
    // the password still signs in, and a sixth wrong one in a minute is held back as ever
    for (let i = 0; i < 5; i++) expect((await browser(port).send(new URL(`http://localhost:${port}/api/auth/login`), "POST", json, JSON.stringify({ password: "wrong one" }))).status).toBe(401);
    expect((await browser(port).send(new URL(`http://localhost:${port}/api/auth/login`), "POST", json, JSON.stringify({ password: PASSWORD }))).status).toBe(429);
  });

  it("has no 管理頁 and no invitations: the owner and a visitor get the same 404", async () => {
    const port = await start();
    const owner = browser(port);
    await owner.send(new URL(`http://localhost:${port}/api/auth/login`), "POST", json, JSON.stringify({ password: PASSWORD }));
    expect(JSON.parse((await owner.send(new URL(`http://localhost:${port}/api/auth/me`))).body)).toEqual({ owner: true });
    for (const who of [owner, browser(port)]) {
      for (const path of ["/api/admin/accounts", "/api/admin/invites", "/api/auth/invite/tsi_whatever"]) {
        const answer = await who.send(new URL(`http://localhost:${port}${path}`));
        expect([path, answer.status]).toEqual([path, 404]);
      }
    }
  });
});
