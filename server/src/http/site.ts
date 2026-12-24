import { Hono, type Context } from "hono";
import type { AppEnv } from "./app";
import { hostnameOf } from "../domain/account";
import type { Origin } from "../application/login-service";

/** an account's app, as the site hands requests to it */
export interface AccountApp { fetch: Hono<AppEnv>["fetch"] }

/**
 * the host that chooses the account: Host alone, which Cloudflare routes by and Caddy and the vite proxy keep. Not
 * X-Forwarded-Host: a client can send that one through the tunnel, and it is no part of a cache's key
 */
export const accountHost = (c: Context): string => c.req.header("host") || new URL(c.req.url).host;

/**
 * where the request came to, by the Host that chose its account: a site with secure cookies is https (Cloudflare ends
 * TLS; Caddy behind the tunnel sees http), else as the request says. Google 登入 sends browsers between hosts with it
 */
export function requestOrigin(c: Context, cookieSecure: boolean): Origin {
  const given = accountHost(c);
  const host = hostnameOf(given) ?? "localhost";
  const port = given.slice(given.toLowerCase().indexOf(host) + host.length).replace(/\.$/, "");
  const proto = cookieSecure ? "https" : c.req.header("x-forwarded-proto")?.split(",")[0]?.trim() === "https" ? "https"
    : new URL(c.req.url).protocol === "https:" ? "https" : "http";
  return { proto, host, port: /^:\d+$/.test(port) ? port : "" };
}

/**
 * 多帳號: the whole site. Each request goes to the app of the account that has its host; a host no account has gets
 * the same 404 as anything that does not exist (never cached). /api/health is the server's, on any host (the
 * container's health check asks 127.0.0.1).
 */
export function createSite(deps: {
  /** the account's app; a promise while the account opens (its requests wait, nobody else's) */
  appFor: (host: string) => AccountApp | Promise<AccountApp> | undefined;
  /** true when the server can serve: the accounts and the primary account's database answer */
  checkHealth: () => boolean;
  /** told of each request that came with X-Forwarded-For (boot: a proxy the server was not told to trust) */
  onForwarded?: () => void;
}): Hono {
  const site = new Hono();
  site.get("/api/health", (c) => {
    c.header("Cache-Control", "no-store");
    let ok = false;
    try { ok = deps.checkHealth(); } catch { /* reported as unhealthy */ }
    return c.json({ ok }, ok ? 200 : 503);
  });
  const noAccount = (c: Context) => {
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    return c.json({ error: "not_found" }, 404);
  };
  site.all("*", async (c) => {
    if (c.req.header("x-forwarded-for")) deps.onForwarded?.();
    const host = accountHost(c);
    const app = await deps.appFor(host);
    if (app) return app.fetch(c.req.raw, c.env);
    return noAccount(c);
  });
  // an account whose database cannot be opened: the same answer as an error inside an account's app
  site.onError((err, c) => {
    console.error(err);
    return c.json({ error: "internal" }, 500);
  });
  return site;
}
