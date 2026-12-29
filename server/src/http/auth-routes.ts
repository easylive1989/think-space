import { Hono, type Context } from "hono";
import { setCookie, deleteCookie } from "hono/cookie";
import { z } from "zod";
import { PRIMARY_APP_ACCOUNT, type AppDeps, type AppEnv } from "./app";
import { createSessionToken, SESSION_TTL_MS } from "../auth/session";
import { checkPassword } from "../auth/password";
import { createLoginLimiter } from "../auth/rate-limit";
import { visitorAddress } from "../auth/visitor-address";
import { parseBody, smallBodyLimit } from "./validation";

/** the session cookie over plain http (development, e2e), and the name it had before __Host- */
export const SESSION_COOKIE = "ts_session";
/**
 * The session cookie over https: with __Host- the browser takes it only host-only, Secure and on path /, so another
 * host under the same site (*.thinkspace.page) cannot set one that shadows it (cookie tossing)
 */
const HOST_SESSION_COOKIE = "__Host-ts_session";
export const sessionCookie = (cookieSecure: boolean) => cookieSecure ? HOST_SESSION_COOKIE : SESSION_COOKIE;

/** signs this browser out: its session cookie, and the one from before __Host- */
function endSession(c: Context, cookieSecure: boolean) {
  deleteCookie(c, sessionCookie(cookieSecure), { path: "/", secure: cookieSecure });
  if (cookieSecure) deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
}

/** the connection as @hono/node-server hands it over; absent when a request is made without one (unit tests) */
type Connection = { incoming?: { socket?: { remoteAddress?: string } } } | undefined;

/**
 * Whose request it is, for the limits on guessing. Behind a reverse proxy (TRUST_PROXY) it is the last address in
 * X-Forwarded-For, the one the proxy wrote: earlier ones come from the client and can be spoofed. Without a proxy the
 * whole header is the client's to write, a new one for every guess, so the connection's own address is what counts.
 * An IPv6 visitor is counted by the /64 (visitorAddress).
 */
export function clientKey(c: Context, { trustProxy }: { trustProxy: boolean }): string {
  const forwarded = trustProxy ? c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() : undefined;
  return visitorAddress(forwarded || (c.env as Connection)?.incoming?.socket?.remoteAddress || "unknown");
}

/**
 * Wrong passwords from everywhere together: past this many in a minute (which takes six or more addresses, each
 * held to five), the owner is told in the log. Blocking everyone would let anyone lock the owner out for the price of
 * a few addresses, so guessing from many addresses is for the edge (a Cloudflare rate limiting rule) and a long
 * password; see docs/deploy.md.
 */
const SITE_WIDE = "*";
const SITE_WIDE_FAILURES_WARNED = 30;

/** signs this browser in as the owner of this app's account (the password, or Google 登入's handoff) */
export function startSession(c: Context, { config, now, sessions, account = PRIMARY_APP_ACCOUNT }: Pick<AppDeps, "config" | "now" | "sessions" | "account">) {
  setCookie(c, sessionCookie(config.cookieSecure), createSessionToken(config.sessionSecret, now(), SESSION_TTL_MS, sessions.current(), account.id), {
    httpOnly: true, sameSite: "Lax", path: "/", maxAge: SESSION_TTL_MS / 1000, secure: config.cookieSecure,
  });
}

export function authRoutes({ config, now, sessions, account = PRIMARY_APP_ACCOUNT, warn = (m) => console.warn(m) }: AppDeps & { warn?: (message: string) => void }) {
  const limiter = createLoginLimiter({ maxFailures: 5, windowMs: 60_000, now });
  const siteWide = createLoginLimiter({ maxFailures: SITE_WIDE_FAILURES_WARNED, windowMs: 60_000, now });
  const routes = new Hono<AppEnv>();

  routes.post("/login", smallBodyLimit, async (c) => {
    const key = clientKey(c, config);
    if (limiter.isBlocked(key)) return c.json({ error: "too_many_attempts" }, 429);
    const body = await parseBody(c, z.object({ password: z.string() }));
    // again, now that the body has come: guesses sent together all pass the first look, and nothing below waits
    if (limiter.isBlocked(key)) return c.json({ error: "too_many_attempts" }, 429);
    // OWNER_PASSWORD is the primary account's, when it has one: without it (OWNER_EMAIL alone) every password is wrong
    if (!body || !account.primary || config.ownerPassword === null || !checkPassword(body.password, config.ownerPassword)) {
      limiter.recordFailure(key);
      const warned = siteWide.isBlocked(SITE_WIDE);
      siteWide.recordFailure(SITE_WIDE);
      if (!warned && siteWide.isBlocked(SITE_WIDE)) warn(`login: ${SITE_WIDE_FAILURES_WARNED} wrong passwords within a minute, from several addresses`);
      return c.json({ error: "invalid_password" }, 401);
    }
    limiter.reset(key);
    startSession(c, { config, now, sessions, account });
    return c.body(null, 204);
  });

  routes.post("/logout", (c) => {
    endSession(c, config.cookieSecure);
    return c.body(null, 204);
  });

  /** 登出所有裝置: every session made so far, this one included, stops being good */
  // the owner's browser only: a leaked API token cannot sign the owner out everywhere
  routes.post("/logout-all", (c) => {
    if (!c.get("owner") || !c.get("session")) return c.json({ error: "unauthorized" }, 401);
    sessions.next();
    endSession(c, config.cookieSecure);
    return c.body(null, 204);
  });

  routes.get("/me", (c) => c.json({ owner: c.get("owner") }));

  return routes;
}
