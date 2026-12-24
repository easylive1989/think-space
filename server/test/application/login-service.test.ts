import { describe, it, expect } from "vitest";
import { openAccountsDb } from "../../src/db/accounts-schema";
import { createSqliteAccountRepository } from "../../src/infrastructure/sqlite/account-repository";
import { createAccountDirectory } from "../../src/application/account-directory";
import { createLoginService, type Origin } from "../../src/application/login-service";
import type { GoogleSignIn } from "../../src/application/google-sign-in";
import { PRIMARY_ACCOUNT_ID } from "../../src/domain/account";
import { pkceChallenge } from "../../src/domain/google-login";

const LOGIN: Origin = { proto: "https", host: "paul.thinkspace.page", port: "" };
const BOB: Origin = { proto: "https", host: "bob.thinkspace.page", port: "" };

/** Google, as the service sees it: the consent page remembers what it was asked, the token endpoint answers for `as` */
function fakeGoogle() {
  const asked: { redirectUri: string; state: string; nonce: string; challenge: string }[] = [];
  const fake: {
    as: { sub: string; email: string; email_verified?: boolean } | null; refuse: boolean; asked: typeof asked; google: GoogleSignIn;
  } = {
    as: { sub: "g-paul", email: "Paul@Example.com" },
    refuse: false,
    asked,
    google: {
      clientId: "client-1", issuers: ["https://accounts.google.com"],
      authorizeUrl(p) { asked.push(p); return `https://accounts.google.com/auth?state=${p.state}`; },
      async exchange({ code, verifier, redirectUri }) {
        const last = asked.at(-1)!;
        if (fake.refuse || code !== "code-1" || pkceChallenge(verifier) !== last.challenge || redirectUri !== last.redirectUri) throw new Error("400");
        return { iss: "https://accounts.google.com", aud: "client-1", exp: 2e9, nonce: last.nonce, email_verified: true, ...fake.as };
      },
    },
  };
  return fake;
}

function setup(opts: { google?: boolean; ownerEmail?: string } = {}) {
  const db = openAccountsDb(":memory:");
  const repo = createSqliteAccountRepository(db);
  const directory = createAccountDirectory({ accounts: repo, now: () => 1000, transaction: (fn) => db.transaction(fn)() });
  directory.ensurePrimary({ dbPath: "/d/think.db", filesDir: "/d/files", hosts: ["paul.thinkspace.page"] });
  repo.save({ id: "bob", name: "Bob", isAdmin: false, status: "active", dbPath: "/b.db", filesDir: "/b", createdAt: 2000 });
  repo.setHosts("bob", ["bob.thinkspace.page"]);
  directory.reload();
  const g = fakeGoogle();
  const clock = { t: 1_000_000 };
  const login = createLoginService({ directory, google: opts.google === false ? null : g.google, now: () => clock.t, ownerEmail: opts.ownerEmail });
  /** the bind cookie the last sign-in's browser got on the host it is for */
  const browser: { bind?: string } = {};
  return { login, directory, g, clock, browser };
}

/** the handoff, as the account's host takes it in the browser that started the sign-in */
const take = (s: ReturnType<typeof setup>, code: string, accountId: string, host: string, browser: { bind?: string } = s.browser) =>
  s.login.takeHandoff(code, { accountId, host, bind: browser.bind });

/** the browser's way through: start (wherever), Google's page, the callback on the login host */
async function signIn(s: ReturnType<typeof setup>, at: Origin, q: { next?: string; link?: string } = {}) {
  let started = s.login.start(at, q);
  s.browser.bind = started.kind === "redirect" ? started.bind : undefined;
  if (started.kind === "redirect" && started.location.startsWith(`https://${LOGIN.host}/`)) {
    const url = new URL(started.location);
    started = s.login.start(LOGIN, Object.fromEntries(url.searchParams));
    if (started.kind === "redirect" && started.bind) s.browser.bind = started.bind;
  }
  if (started.kind !== "redirect" || !started.state) throw new Error(`did not start: ${JSON.stringify(started)}`);
  return s.login.finish(LOGIN, { state: started.state, code: "code-1" }, started.state);
}

describe("LoginService: Google 登入", () => {
  it("is off without Google", () => {
    const s = setup({ google: false });
    expect(s.login.google).toBe(false);
    expect(s.login.start(LOGIN, {})).toEqual({ kind: "error", status: 404, error: "not_found" });
  });

  it("sends a sign-in on another host to the login host first (Google's callback is registered there)", () => {
    const s = setup();
    const started = s.login.start({ ...BOB, port: ":8443" }, { next: "/spaces", host: "paul.thinkspace.page" });
    if (started.kind !== "redirect") throw new Error("no redirect");
    // and gives this browser a cookie here, whose hash goes along: the handoff back asks for it
    expect(started.bind).toMatch(/^[\w-]{43}$/);
    const there = new URL(started.location);
    expect(`${there.origin}${there.pathname}`).toBe("https://paul.thinkspace.page:8443/api/auth/google/start");
    expect(Object.fromEntries(there.searchParams)).toEqual({ host: "bob.thinkspace.page", next: "/spaces", bind: expect.stringMatching(/^[\w-]{43}$/) });
    expect(there.searchParams.get("bind")).not.toBe(started.bind);
  });

  it("signs the owner in on their own host: Google, then a one-time code that host trades for its session", async () => {
    const s = setup();
    s.directory.setGoogle("bob", { sub: "g-bob", email: "bob@example.com" });
    s.g.as = { sub: "g-bob", email: "bob@example.com" };
    const to = new URL(await signIn(s, BOB, { next: "/read" }));
    expect(s.g.asked[0]!.redirectUri).toBe("https://paul.thinkspace.page/api/auth/google/callback");
    expect(`${to.origin}${to.pathname}`).toBe("https://bob.thinkspace.page/api/auth/handoff");
    const code = to.searchParams.get("code")!;
    // once
    expect(take(s, code, "bob", BOB.host)).toEqual({ next: "/read" });
    expect(take(s, code, "bob", BOB.host)).toBeUndefined();
    // for that account only: another account's host cannot use it, and it is spent
    const other = new URL(await signIn(s, BOB)).searchParams.get("code")!;
    expect(take(s, other, PRIMARY_ACCOUNT_ID, LOGIN.host)).toBeUndefined();
    expect(take(s, other, "bob", BOB.host)).toBeUndefined();
  });

  it("lets the primary account sign in on its own host, with no round trip", async () => {
    const s = setup();
    s.directory.setGoogle(PRIMARY_ACCOUNT_ID, { sub: "g-paul", email: "paul@example.com" });
    const to = new URL(await signIn(s, LOGIN));
    expect(`${to.origin}${to.pathname}`).toBe("https://paul.thinkspace.page/api/auth/handoff");
    expect(take(s, to.searchParams.get("code")!, PRIMARY_ACCOUNT_ID, LOGIN.host)).toEqual({ next: "/" });
  });

  it("signs in only the browser that started the sign-in (its bind cookie): a code sent to another browser is no good", async () => {
    const s = setup();
    s.directory.setGoogle("bob", { sub: "g-bob", email: "bob@example.com" });
    s.g.as = { sub: "g-bob", email: "bob@example.com" };
    for (const browser of [{}, { bind: "another-browsers-cookie" }]) {
      const code = new URL(await signIn(s, BOB)).searchParams.get("code")!;
      expect(take(s, code, "bob", BOB.host, browser)).toBeUndefined();
    }
    // on another host of the same account neither
    const code = new URL(await signIn(s, BOB)).searchParams.get("code")!;
    expect(take(s, code, "bob", "bob2.thinkspace.page")).toBeUndefined();
  });

  it("refuses a sign-in for another host started on the login host itself (no cookie there to bind it to)", () => {
    const s = setup();
    expect(s.login.start(LOGIN, { host: "bob.thinkspace.page" })).toEqual({ kind: "error", status: 400, error: "expired" });
    expect(s.login.start(LOGIN, { host: "bob.thinkspace.page", bind: "short" })).toEqual({ kind: "error", status: 400, error: "expired" });
  });

  it("never sends a sign-in to a host no account has by name, PRIMARY_HOSTS unset or not", async () => {
    const db = openAccountsDb(":memory:");
    const directory = createAccountDirectory({ accounts: createSqliteAccountRepository(db), now: () => 1000 });
    directory.ensurePrimary({ dbPath: "/d/think.db", filesDir: "/d/files", hosts: [] });
    directory.setGoogle(PRIMARY_ACCOUNT_ID, { sub: "g-paul", email: "paul@example.com" });
    const login = createLoginService({ directory, google: fakeGoogle().google, now: () => 1 });
    // the primary account answers evil.example (no PRIMARY_HOSTS), but a sign-in is never sent there
    expect(login.start(LOGIN, { host: "evil.example", bind: "a".repeat(43) })).toEqual({ kind: "error", status: 400, error: "unknown_host" });
    expect(login.start({ ...LOGIN, host: "evil.example" }, {})).toEqual({ kind: "error", status: 400, error: "unknown_host" });
  });

  it("says not invited for a Google account no account has, or another host's", async () => {
    const s = setup();
    expect(await signIn(s, BOB)).toBe("https://bob.thinkspace.page/login?error=not_invited");
    s.directory.setGoogle(PRIMARY_ACCOUNT_ID, { sub: "g-paul", email: "paul@example.com" });
    // Paul's Google account is no way into Bob's
    expect(await signIn(s, BOB)).toBe("https://bob.thinkspace.page/login?error=not_invited");
  });

  it("refuses a start for a host no account has (no open redirect)", () => {
    const s = setup();
    expect(s.login.start(LOGIN, { host: "evil.example" })).toEqual({ kind: "error", status: 400, error: "unknown_host" });
    expect(s.login.start(LOGIN, { host: "not a host" })).toEqual({ kind: "error", status: 400, error: "unknown_host" });
  });

  it("takes the callback only in the browser that started it, once", async () => {
    const s = setup();
    s.directory.setGoogle("bob", { sub: "g-bob", email: "bob@example.com" });
    s.g.as = { sub: "g-bob", email: "bob@example.com" };
    const at = new URL((s.login.start(BOB, {}) as { location: string }).location);
    const started = s.login.start(LOGIN, Object.fromEntries(at.searchParams)) as { state: string };
    // another browser (no cookie, or another one): nothing signs in
    expect(await s.login.finish(LOGIN, { state: started.state, code: "code-1" }, undefined)).toBe("https://bob.thinkspace.page/login?error=google_failed");
    expect(await s.login.finish(LOGIN, { state: started.state, code: "code-1" }, started.state)).toBe("https://paul.thinkspace.page/login?error=google_failed");
    expect(await s.login.finish(LOGIN, { state: "made-up", code: "code-1" }, "made-up")).toBe("https://paul.thinkspace.page/login?error=google_failed");
  });

  it("fails the sign-in when Google says no, or its answer does not hold up", async () => {
    const s = setup();
    s.directory.setGoogle("bob", { sub: "g-bob", email: "bob@example.com" });
    s.g.as = { sub: "g-bob", email: "bob@example.com" };
    s.g.refuse = true;
    expect(await signIn(s, BOB)).toBe("https://bob.thinkspace.page/login?error=google_failed");
    s.g.refuse = false;
    s.g.as = { sub: "g-bob", email: "bob@example.com", email_verified: false };
    expect(await signIn(s, BOB)).toBe("https://bob.thinkspace.page/login?error=not_invited");
    // the person cancelled at Google
    const started = s.login.start(LOGIN, { host: "bob.thinkspace.page", bind: "b".repeat(43) }) as { state: string };
    expect(await s.login.finish(LOGIN, { state: started.state, error: "access_denied" }, started.state)).toBe("https://bob.thinkspace.page/login?error=google_failed");
  });

  it("forgets a start after ten minutes, and a handoff after a minute", async () => {
    const s = setup();
    s.directory.setGoogle("bob", { sub: "g-bob", email: "bob@example.com" });
    s.g.as = { sub: "g-bob", email: "bob@example.com" };
    const started = s.login.start(LOGIN, { host: "bob.thinkspace.page", bind: "b".repeat(43) }) as { state: string };
    s.clock.t += 10 * 60_000 + 1;
    expect(await s.login.finish(LOGIN, { state: started.state, code: "code-1" }, started.state)).toBe("https://paul.thinkspace.page/login?error=google_failed");
    const code = new URL(await signIn(s, BOB)).searchParams.get("code")!;
    s.clock.t += 60_001;
    expect(take(s, code, "bob", BOB.host)).toBeUndefined();
  });

  it("links the owner's Google account from the account page, and unlinks it", async () => {
    const s = setup();
    const link = new URL(s.login.linkUrl(LOGIN, PRIMARY_ACCOUNT_ID));
    expect(`${link.origin}${link.pathname}`).toBe("https://paul.thinkspace.page/api/auth/google/start");
    s.g.as = { sub: "g-paul", email: "Paul@Example.com" };
    // the Google account goes back to the account's host, where the owner's browser takes it
    const back = new URL(await signIn(s, LOGIN, { link: link.searchParams.get("link")! }));
    expect(`${back.origin}${back.pathname}`).toBe("https://paul.thinkspace.page/api/auth/google/linked");
    expect(s.login.googleOf(PRIMARY_ACCOUNT_ID)).toBeNull();
    expect(s.login.finishLink(back.searchParams.get("code")!, "bob")).toBe("failed");
    expect(s.login.finishLink(back.searchParams.get("code")!, PRIMARY_ACCOUNT_ID)).toBe("failed");
    const again = new URL(await signIn(s, LOGIN, { link: new URL(s.login.linkUrl(LOGIN, PRIMARY_ACCOUNT_ID)).searchParams.get("link")! }));
    expect(s.login.finishLink(again.searchParams.get("code")!, PRIMARY_ACCOUNT_ID)).toBe("linked");
    expect(s.login.googleOf(PRIMARY_ACCOUNT_ID)).toEqual({ email: "paul@example.com" });
    // the ticket is good once
    expect(s.login.start(LOGIN, { link: link.searchParams.get("link")! })).toEqual({ kind: "error", status: 400, error: "expired" });
    s.login.unlink(PRIMARY_ACCOUNT_ID);
    expect(s.login.googleOf(PRIMARY_ACCOUNT_ID)).toBeNull();
    expect(await signIn(s, LOGIN)).toBe("https://paul.thinkspace.page/login?error=not_invited");
  });

  it("does not link a Google account another account signs in with", async () => {
    const s = setup();
    s.directory.setGoogle("bob", { sub: "g-bob", email: "bob@example.com" });
    s.g.as = { sub: "g-bob", email: "bob@example.com" };
    const link = new URL(s.login.linkUrl(LOGIN, PRIMARY_ACCOUNT_ID)).searchParams.get("link")!;
    expect(await signIn(s, LOGIN, { link })).toBe("https://paul.thinkspace.page/settings/account?google=in_use");
    expect(s.login.googleOf(PRIMARY_ACCOUNT_ID)).toBeNull();
    // a disabled account's Google account too (no 500 from the unique index)
    s.directory.setStatus("bob", "disabled");
    const again = new URL(s.login.linkUrl(LOGIN, PRIMARY_ACCOUNT_ID)).searchParams.get("link")!;
    expect(await signIn(s, LOGIN, { link: again })).toBe("https://paul.thinkspace.page/settings/account?google=in_use");
    expect(s.login.googleOf(PRIMARY_ACCOUNT_ID)).toBeNull();
  });

  it("makes the first Google account with OWNER_EMAIL's verified email the owner's, and knows it by its sub after", async () => {
    const s = setup({ ownerEmail: "paul@example.com" });
    expect(s.login.googleOf(PRIMARY_ACCOUNT_ID)).toBeNull();
    // another email, and the right one unverified: nobody's, and nothing is linked
    s.g.as = { sub: "g-x", email: "x@example.com" };
    expect(await signIn(s, LOGIN)).toBe("https://paul.thinkspace.page/login?error=not_invited");
    s.g.as = { sub: "g-paul", email: "paul@example.com", email_verified: false };
    expect(await signIn(s, LOGIN)).toBe("https://paul.thinkspace.page/login?error=not_invited");
    expect(s.login.googleOf(PRIMARY_ACCOUNT_ID)).toBeNull();
    // the owner's, whatever its case: linked and signed in
    s.g.as = { sub: "g-paul", email: "Paul@Example.com" };
    const to = new URL(await signIn(s, LOGIN, { next: "/read" }));
    expect(`${to.origin}${to.pathname}`).toBe("https://paul.thinkspace.page/api/auth/handoff");
    expect(take(s, to.searchParams.get("code")!, PRIMARY_ACCOUNT_ID, LOGIN.host)).toEqual({ next: "/read" });
    expect(s.directory.get(PRIMARY_ACCOUNT_ID)).toMatchObject({ googleSub: "g-paul", email: "paul@example.com" });
    // again, as any linked account
    expect(new URL(await signIn(s, LOGIN)).pathname).toBe("/api/auth/handoff");
    // the same email on another Google account (an address that changed hands) is not the owner
    s.g.as = { sub: "g-impostor", email: "paul@example.com" };
    expect(await signIn(s, LOGIN)).toBe("https://paul.thinkspace.page/login?error=not_invited");
    expect(s.directory.get(PRIMARY_ACCOUNT_ID)!.googleSub).toBe("g-paul");
  });

  it("claims the owner's account on the owner's host alone, and never with a Google account another account has", async () => {
    const s = setup({ ownerEmail: "paul@example.com" });
    // a sign-in for bob's host makes nobody the owner
    s.g.as = { sub: "g-paul", email: "paul@example.com" };
    expect(await signIn(s, BOB)).toBe("https://bob.thinkspace.page/login?error=not_invited");
    expect(s.login.googleOf(PRIMARY_ACCOUNT_ID)).toBeNull();
    // a Google account that is a disabled account's stays that account's
    s.directory.setGoogle("bob", { sub: "g-paul", email: "paul@example.com" });
    s.directory.setStatus("bob", "disabled");
    expect(await signIn(s, LOGIN)).toBe("https://paul.thinkspace.page/login?error=not_invited");
    expect(s.login.googleOf(PRIMARY_ACCOUNT_ID)).toBeNull();
  });

  it("links nobody by email without OWNER_EMAIL", async () => {
    const s = setup();
    s.g.as = { sub: "g-paul", email: "paul@example.com" };
    expect(await signIn(s, LOGIN)).toBe("https://paul.thinkspace.page/login?error=not_invited");
    expect(s.login.googleOf(PRIMARY_ACCOUNT_ID)).toBeNull();
  });
});
