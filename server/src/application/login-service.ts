import { createHash, randomBytes } from "node:crypto";
import type { AccountDirectory } from "./account-directory";
import type { GoogleSignIn } from "./google-sign-in";
import { hostnameOf } from "../domain/account";
import { PRIMARY_ACCOUNT_ID } from "../domain/account";
import { checkIdToken, pkceChallenge, sitePath } from "../domain/google-login";

/** the address a request came to: its scheme, host name and port (":5173", or "" for the scheme's own) */
export interface Origin { proto: "http" | "https"; host: string; port: string }
export const hrefOf = (o: Origin) => `${o.proto}://${o.host}${o.port}`;

export type StartResult =
  /**
   * state: the browser's own (a cookie on the login host), so only the browser that started a sign-in can finish it.
   * bind: a cookie for this host's /api/auth/handoff, so only the browser that started a sign-in is signed in by it
   */
  | { kind: "redirect"; location: string; state?: string; bind?: string }
  | { kind: "error"; status: 400 | 404; error: string };

export interface LoginService {
  /** whether Google 登入 is on (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET set) */
  readonly google: boolean;
  /**
   * GET /api/auth/google/start: on an account's own host, off to the login host (where Google's callback is); there,
   * off to Google. host: whose sign-in it is (a host some account has); link: a ticket from linkUrl; next: where to go
   * after
   */
  start(at: Origin, q: { host?: string; next?: string; link?: string; bind?: string }): StartResult;
  /** GET /api/auth/google/callback (on the login host): where the browser goes next */
  finish(at: Origin, q: { state?: string; code?: string; error?: string }, browserState: string | undefined): Promise<string>;
  /**
   * GET /api/auth/handoff on the account's host: the one-time code a sign-in ended with, for this account and host
   * only, and the browser that started it (its bind cookie)
   */
  takeHandoff(code: string, at: { accountId: string; host: string; bind?: string }): { next: string } | undefined;
  /** where the owner goes to link a Google account to theirs (帳號頁's 連結 Google 帳號): good once, for 5 minutes */
  linkUrl(at: Origin, accountId: string): string;
  /**
   * GET /api/auth/google/linked on the account's host, in the owner's signed-in browser: the Google account a link
   * ended with becomes the one this account signs in with. Where it ends there is no owner, nothing is linked, so a
   * link ticket sent to someone else cannot tie their Google account to the account
   */
  finishLink(code: string, accountId: string): "linked" | "in_use" | "failed";
  googleOf(accountId: string): { email: string } | null;
  unlink(accountId: string): void;
}

type Purpose =
  | { kind: "login"; next: string }
  | { kind: "link"; accountId: string };

/**
 * a sign-in on its way through Google: the browser has `state` as a cookie. bind: the hash of the cookie the browser
 * has on the target host (a sign-in in), which its handoff asks for
 */
interface Pending { nonce: string; verifier: string; redirectUri: string; target: string; purpose: Purpose; bind?: string; expires: number }

const START_MS = 10 * 60_000;
const HANDOFF_MS = 60_000;
const LINK_MS = 5 * 60_000;
/** sign-ins waiting at Google at once; past this the oldest are dropped (nobody can fill memory with starts) */
const MAX_WAITING = 1000;

const random = () => randomBytes(32).toString("base64url");
const hashOf = (secret: string) => createHash("sha256").update(secret).digest("base64url");
/** a bind's hash, as the target host passes it on (43 characters of base64url) */
const BIND_RE = /^[A-Za-z0-9_-]{43}$/;

/** a map whose entries end; the oldest go first once it is full */
function expiring<T extends { expires: number }>(now: () => number) {
  const entries = new Map<string, T>();
  return {
    put(key: string, value: T) {
      for (const [k, v] of entries) if (v.expires <= now()) entries.delete(k);
      while (entries.size >= MAX_WAITING) entries.delete(entries.keys().next().value!);
      entries.set(key, value);
    },
    /** the entry, once: it is gone after */
    take(key: string): T | undefined {
      const value = entries.get(key);
      entries.delete(key);
      return value && value.expires > now() ? value : undefined;
    },
  };
}

/**
 * Google 登入 for every account (多帳號, docs/superpowers/specs/2026-11-13-multi-account-design.md). Google sends people
 * back only to addresses registered one by one, so every sign-in goes through the login host (the primary account's
 * first host): the browser starts there, Google calls back there, and a one-time code (a minute, in memory) carries
 * the sign-in to the account's own host, which trades it for its own session cookie.
 */
export function createLoginService(deps: {
  directory: AccountDirectory; google: GoogleSignIn | null; now: () => number;
  /**
   * the owner's Google email (OWNER_EMAIL, lower case): while the primary account has no Google account linked, the
   * first one with this verified email that signs in on its host becomes the owner's. After that the account is known
   * by its `sub`, as any linked one is (an email changes hands; a sub does not)
   */
  ownerEmail?: string | null;
}): LoginService {
  const { directory, google, now } = deps;
  const waiting = expiring<Pending>(now);
  const handoffs = expiring<{ accountId: string; host: string; next: string; bind?: string; expires: number }>(now);
  const links = expiring<{ accountId: string; target: string; expires: number }>(now);
  /** Google accounts on their way to the account they are being linked to (its host, in the owner's browser) */
  const linking = expiring<{ accountId: string; sub: string; email: string; expires: number }>(now);
  /**
   * the account that has this host by name: never the primary account's catch-all (PRIMARY_HOSTS not set), so no host
   * anyone makes up is somewhere a sign-in can be sent
   */
  const registered = (host: string | undefined) => {
    const account = host ? directory.forHost(host) : undefined;
    return account && host && account.hosts.includes(host) ? account : undefined;
  };
  /** the account that signs in with this Google account, disabled ones too */
  const holderOf = (sub: string) => directory.all().find((a) => a.googleSub === sub);
  const loginOrigin = (at: Origin): Origin => ({ ...at, host: directory.loginHost(at.host) ?? at.host });
  const onLoginHost = (at: Origin) => loginOrigin(at).host === at.host;
  /** the end of a sign-in: a one-time code the account's own host trades for its session */
  const handoff = (target: string, accountId: string, next: string, bind: string | undefined) => {
    const code = random();
    handoffs.put(code, { accountId, host: new URL(target).hostname, next, bind, expires: now() + HANDOFF_MS });
    return `${target}/api/auth/handoff?${new URLSearchParams({ code })}`;
  };

  return {
    google: google !== null,

    start(at, q) {
      if (!google) return { kind: "error", status: 404, error: "not_found" };
      if (!onLoginHost(at)) {
        // this browser's cookie here, its hash there: the handoff back here signs in this browser alone
        const bind = random();
        const there = new URLSearchParams({ host: at.host, next: sitePath(q.next), bind: hashOf(bind) });
        return { kind: "redirect", location: `${hrefOf(loginOrigin(at))}/api/auth/google/start?${there}`, bind };
      }
      let purpose: Purpose;
      let target: string;
      let bind: string | undefined;
      let pendingBind: string | undefined;
      if (q.link !== undefined) {
        const link = links.take(q.link);
        if (!link) return { kind: "error", status: 400, error: "expired" };
        purpose = { kind: "link", accountId: link.accountId };
        target = link.target;
      } else {
        const host = hostnameOf(q.host ?? at.host);
        if (!host || !registered(host)) return { kind: "error", status: 400, error: "unknown_host" };
        purpose = { kind: "login", next: sitePath(q.next) };
        target = hrefOf({ ...at, host });
        if (host === at.host) {
          bind = random();
          pendingBind = hashOf(bind);
        } else {
          // another host's sign-in starts there (its bind cookie); one started here alone signs nobody in
          if (!q.bind || !BIND_RE.test(q.bind)) return { kind: "error", status: 400, error: "expired" };
          pendingBind = q.bind;
        }
      }
      const state = random();
      const pending: Pending = {
        nonce: random(), verifier: random(), redirectUri: `${hrefOf(at)}/api/auth/google/callback`, target, purpose,
        bind: pendingBind, expires: now() + START_MS,
      };
      waiting.put(state, pending);
      const location = google.authorizeUrl({ redirectUri: pending.redirectUri, state, nonce: pending.nonce, challenge: pkceChallenge(pending.verifier) });
      return { kind: "redirect", location, state, bind };
    },

    async finish(at, q, browserState) {
      const pending = q.state ? waiting.take(q.state) : undefined;
      if (!google || !pending) return `${hrefOf(at)}/login?error=google_failed`;
      const purpose = pending.purpose;
      const failed = purpose.kind === "link" ? `${pending.target}/settings/account?google=failed` : `${pending.target}/login?error=google_failed`;
      // a callback this browser did not start (a link someone sent it) signs nobody in
      if (browserState !== q.state || q.error || !q.code) return failed;
      let claims: Record<string, unknown>;
      try {
        claims = await google.exchange({ code: q.code, verifier: pending.verifier, redirectUri: pending.redirectUri });
      } catch {
        return failed;
      }
      const checked = checkIdToken(claims, { clientId: google.clientId, issuers: google.issuers, nonce: pending.nonce, now: now() });
      if (!checked.ok && checked.error === "bad_token") return failed;
      const identity = checked.ok ? checked.identity : undefined;

      if (purpose.kind === "link") {
        if (!identity) return failed;
        const other = holderOf(identity.sub);
        if (other && other.id !== purpose.accountId) return `${pending.target}/settings/account?google=in_use`;
        // written on the account's host, where the owner's browser shows it is theirs
        const code = random();
        linking.put(code, { accountId: purpose.accountId, sub: identity.sub, email: identity.email, expires: now() + HANDOFF_MS });
        return `${pending.target}/api/auth/google/linked?${new URLSearchParams({ code })}`;
      }
      // the account must be the one that has the host the sign-in is for
      const host = new URL(pending.target).hostname;
      let account = identity && directory.forGoogle(identity.sub);
      // OWNER_EMAIL: the owner's first sign-in, on the owner's host. An email Google has not verified (no identity)
      // is no proof of being the owner; nor is any account once one is linked
      const primary = directory.get(PRIMARY_ACCOUNT_ID);
      if (identity && !account && deps.ownerEmail && primary && primary.googleSub === null && registered(host)?.id === primary.id
        && identity.email.toLowerCase() === deps.ownerEmail && !holderOf(identity.sub)) {
        try {
          directory.setGoogle(primary.id, { sub: identity.sub, email: identity.email });
          account = directory.forGoogle(identity.sub);
        } catch { /* refused below, as anyone else's */ }
      }
      if (!account || registered(host)?.id !== account.id) return `${pending.target}/login?error=not_invited`;
      return handoff(pending.target, account.id, purpose.next, pending.bind);
    },

    takeHandoff(code, at) {
      const handoff = handoffs.take(code);
      if (!handoff || handoff.accountId !== at.accountId || handoff.host !== at.host) return undefined;
      if (handoff.bind !== undefined && (at.bind === undefined || hashOf(at.bind) !== handoff.bind)) return undefined;
      return { next: handoff.next };
    },

    finishLink(code, accountId) {
      const link = linking.take(code);
      if (!link || link.accountId !== accountId) return "failed";
      const other = holderOf(link.sub);
      if (other && other.id !== accountId) return "in_use";
      try {
        directory.setGoogle(accountId, { sub: link.sub, email: link.email });
      } catch {
        return "in_use";
      }
      return "linked";
    },

    linkUrl(at, accountId) {
      const ticket = random();
      links.put(ticket, { accountId, target: hrefOf(at), expires: now() + LINK_MS });
      return `${hrefOf(loginOrigin(at))}/api/auth/google/start?${new URLSearchParams({ link: ticket })}`;
    },

    googleOf(accountId) {
      const email = directory.get(accountId)?.email;
      return email ? { email } : null;
    },

    unlink(accountId) {
      directory.setGoogle(accountId, null);
    },
  };
}
