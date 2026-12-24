import { createMiddleware } from "hono/factory";
import type { AppEnv } from "./app";
import { accountHost } from "./site";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const hostnameOf = (host: string) => host.replace(/:\d+$/, "").toLowerCase();

/** the site itself, or a browser extension (the clipper); "null" and anything unparsable are not */
function originAllowed(origin: string, host: string): boolean {
  let url: URL;
  try { url = new URL(origin); } catch { return false; }
  if (url.protocol === "chrome-extension:" || url.protocol === "moz-extension:") return true;
  return url.hostname.toLowerCase() === hostnameOf(host);
}

/**
 * A write that a browser says comes from another site is refused, so the session cookie alone cannot be made to act
 * for the owner from a page elsewhere (the cookie's SameSite=Lax is the first lock, this the second). A request
 * without an Origin header (the CLI, curl) or with an API token is not a browser's doing and goes through.
 */
export const sameOriginWrites = createMiddleware<AppEnv>(async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method) && !c.req.header("authorization")) {
    const origin = c.req.header("origin");
    // the Host that chose the account, never X-Forwarded-Host (a client sends that one as it likes): accounts on
    // sibling hosts (*.thinkspace.page) are one site to a browser, and this check is what keeps them apart
    if (origin !== undefined && !originAllowed(origin, accountHost(c))) return c.json({ error: "bad_origin" }, 403);
  }
  await next();
});
