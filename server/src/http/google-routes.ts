import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { PRIMARY_APP_ACCOUNT, type AppDeps, type AppEnv } from "./app";
import { startSession } from "./auth-routes";
import { requireOwner, requireSession } from "./space-routes";
import { requestOrigin } from "./site";
import { clientKey } from "./auth-routes";
import { createLoginLimiter } from "../auth/rate-limit";

/** the browser's half of a Google sign-in on its way (the state it was sent off with), on the login host only */
const STATE_COOKIE = "ts_google";
const STATE_PATH = "/api/auth/google";
/** the browser's half of a sign-in into this host (LoginService's bind), on the host the sign-in is for */
const BIND_COOKIE = "ts_bind";
const BIND_PATH = "/api/auth/handoff";

/**
 * Google 登入 (多帳號 Task 2; LoginService says how): the sign-in itself goes through the login host, and ends on the
 * account's own host with a one-time handoff code traded for that host's session cookie. Under /api/auth.
 */
export function googleRoutes(deps: AppDeps) {
  const { config, login } = deps;
  const account = deps.account ?? PRIMARY_APP_ACCOUNT;
  const routes = new Hono<AppEnv>();
  // OWNER_PASSWORD is the primary account's, when it has one (an owner with OWNER_EMAIL alone signs in with Google)
  const hasPassword = account.primary && config.ownerPassword !== null;
  // Google can be taken off only where the password is another way in, and never from the owner OWNER_EMAIL names
  // (unlinked, the same email would claim the site again at its next sign-in: unlinking would undo nothing)
  const canUnlink = hasPassword && config.ownerEmail === null;
  const noStore = (c: Context) => c.header("Cache-Control", "no-store");
  const at = (c: Context) => requestOrigin(c, config.cookieSecure);
  // a sign-in waiting at Google is kept in memory: nobody starts so many that others' are pushed out
  const starts = createLoginLimiter({ maxFailures: 30, windowMs: 60_000, now: deps.now });

  /** how this account signs in: the login page shows these */
  routes.get("/options", (c) => {
    noStore(c);
    return c.json({ password: hasPassword, google: !!login?.google });
  });

  routes.get("/google/start", (c) => {
    noStore(c);
    if (!login?.google) return c.json({ error: "not_found" }, 404);
    const key = clientKey(c, config);
    if (starts.isBlocked(key)) return c.json({ error: "too_many_attempts" }, 429);
    const started = login.start(at(c), {
      host: c.req.query("host"), next: c.req.query("next"), link: c.req.query("link"),
      bind: c.req.query("bind"),
    });
    if (started.kind === "error") return c.json({ error: started.error }, started.status);
    if (started.state) {
      starts.recordFailure(key);
      setCookie(c, STATE_COOKIE, started.state, {
        httpOnly: true, sameSite: "Lax", path: STATE_PATH, maxAge: 600, secure: config.cookieSecure,
      });
    }
    if (started.bind) {
      setCookie(c, BIND_COOKIE, started.bind, { httpOnly: true, sameSite: "Lax", path: BIND_PATH, maxAge: 600, secure: config.cookieSecure });
    }
    return c.redirect(started.location, 302);
  });

  routes.get("/google/callback", async (c) => {
    noStore(c);
    if (!login?.google) return c.json({ error: "not_found" }, 404);
    const browserState = getCookie(c, STATE_COOKIE);
    deleteCookie(c, STATE_COOKIE, { path: STATE_PATH, secure: config.cookieSecure });
    const to = await login.finish(at(c), { state: c.req.query("state"), code: c.req.query("code"), error: c.req.query("error") }, browserState);
    return c.redirect(to, 302);
  });

  /** the end of a sign-in: on the account's own host, the code becomes this host's session */
  routes.get("/handoff", (c) => {
    noStore(c);
    const handoff = login?.takeHandoff(c.req.query("code") ?? "", { accountId: account.id, host: at(c).host, bind: getCookie(c, BIND_COOKIE) });
    if (!handoff) return c.redirect("/login?error=expired", 302);
    deleteCookie(c, BIND_COOKIE, { path: BIND_PATH, secure: config.cookieSecure });
    startSession(c, deps);
    return c.redirect(handoff.next, 302);
  });

  /** 帳號頁: the Google account the owner signs in with. Only the primary account has a password to fall back on */
  routes.get("/google", requireOwner, (c) => {
    noStore(c);
    if (!login?.google) return c.json({ error: "not_found" }, 404);
    const google = login.googleOf(account.id);
    return c.json({ linked: google !== null, email: google?.email ?? null, canUnlink });
  });

  // what the account signs in with changes in the owner's browser alone (an API token is no way to it)
  routes.post("/google/link", requireSession, (c) => {
    if (!login?.google) return c.json({ error: "not_found" }, 404);
    // with Google the only way in, another Google account in its place could not be undone (a stolen session would
    // take the site for good): the Google account changes only where the password is there to fall back on
    if (!hasPassword) return c.json({ error: "google_only" }, 409);
    return c.json({ url: login.linkUrl(at(c), account.id) });
  });

  /** the end of 連結 Google 帳號, back on this host: only the owner's own browser takes the Google account it chose */
  routes.get("/google/linked", (c) => {
    noStore(c);
    if (!login?.google) return c.json({ error: "not_found" }, 404);
    if (!c.get("owner") || !c.get("session") || !hasPassword) return c.redirect("/settings/account?google=failed", 302);
    return c.redirect(`/settings/account?google=${login.finishLink(c.req.query("code") ?? "", account.id)}`, 302);
  });

  routes.delete("/google", requireSession, (c) => {
    if (!login?.google) return c.json({ error: "not_found" }, 404);
    // an account with no password signs in with Google alone: unlinking would lock its owner out
    if (!canUnlink) return c.json({ error: "cannot_unlink" }, 409);
    login.unlink(account.id);
    return c.body(null, 204);
  });

  return routes;
}
