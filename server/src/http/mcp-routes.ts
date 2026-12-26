import { Hono, type Context } from "hono";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { AppDeps, AppEnv } from "./app";
import { PRIMARY_APP_ACCOUNT, sameToken } from "./app";
import { siteOrigin } from "./oauth-routes";
import { limitBody } from "./validation";
import { reserveUpload } from "./quota";
import { createMcpServer } from "../mcp/tools";
import { watchCalls } from "../mcp/calls";
import { MAX_IMAGE_DATA, type ImageUploads, type PageUploads } from "../mcp/write-tools";
import { HtmlPageError } from "../application/html-page-service";
import { processImage, UnsupportedImageError } from "../files/process";
import { fetchBytes } from "../infrastructure/web/safe-fetch";
import { ACCESS_PREFIX } from "../domain/oauth";
import type { AccessGrant } from "../application/oauth-service";

/**
 * The Claude connector's MCP server (Streamable HTTP, stateless: a server per request). Only a bearer token gets in:
 * the connector's access token, or THINK_API_TOKEN (Claude Code can send it as a header). A session cookie does not,
 * so a page elsewhere cannot use the owner's browser to call it. Everything else is the same 401, which tells Claude
 * where to log in (RFC 9728).
 */
export function mcpRoutes(deps: AppDeps) {
  const { services, config } = deps;
  // THINK_API_TOKEN is the primary account's
  const apiToken = (deps.account ?? PRIMARY_APP_ACCOUNT).primary ? config.apiToken : null;
  const routes = new Hono<AppEnv>();

  /** what the caller may do: undefined when it may not come in at all */
  const grantOf = (c: Context): AccessGrant | undefined => {
    const auth = c.req.header("authorization");
    if (!auth?.startsWith("Bearer ")) return undefined;
    const token = auth.slice("Bearer ".length);
    // the connector's tokens are told apart by their prefix; anything else may be the API token, whose wrong guesses
    // the app's own check has counted already (with the same parsing). The API token may do anything the CLI can
    if (token.startsWith(ACCESS_PREFIX)) return services.oauth.authenticate(token);
    // the account's own API tokens (帳號頁) may do as much as THINK_API_TOKEN
    // (an API token's holder may say its writes are not to wait for the owner's yes, as the CLI's --yes does; the
    // connector's never can)
    const app = c.req.header("x-think-apply") === "yes" ? {} : { app: "API token" };
    const own = services.apiTokens.authenticate(token);
    if (own) return { write: !own.readOnly, ...app };
    return apiToken && sameToken(token, apiToken) ? { write: true, ...app } : undefined;
  };

  /** upload_image: stored as the site's uploads are, within the account's quota */
  const images: ImageUploads = {
    async save(bytes) {
      // counted with the site's uploads under way, so uploads at once cannot pass the quota
      const reserved = reserveUpload(deps.quota, bytes.length);
      if (typeof reserved === "string") return reserved;
      try {
        const saved = await deps.files.save(await processImage(bytes));
        return { id: saved.id, width: saved.width, height: saved.height };
      } catch (err) {
        if (err instanceof UnsupportedImageError) return "unsupported_image";
        throw err;
      } finally {
        reserved.release();
      }
    },
    fetch: async (url) => (await fetchBytes(url, { allowPrivate: config.importAllowPrivate, types: ["image/"], accept: "image/*", maxBytes: MAX_IMAGE_DATA })).bytes,
    meta: (id) => deps.files.meta(id),
  };

  /** upload_page: kept as the site's 互動頁 are, within the account's quota */
  const pages: PageUploads = {
    async save(html, title) {
      const reserved = reserveUpload(deps.quota, html.length);
      if (typeof reserved === "string") return reserved;
      try {
        const { page, existing } = await services.htmlPages.upload(html, title);
        return { id: page.id, title: page.title, bytes: page.bytes, existing };
      } catch (err) {
        if (err instanceof HtmlPageError) return err.code;
        throw err;
      } finally {
        reserved.release();
      }
    },
    info: (id) => (page => page && { title: page.title })(services.htmlPages.get(id)),
  };

  // a caller that may come in can send an image (upload_image, base64); anyone else no more than a request needs
  const smallBody = limitBody(1024 * 1024);
  const imageBody = limitBody(Math.ceil(MAX_IMAGE_DATA * 4 / 3) + 1024 * 1024);
  // /mcp and /mcp/: whichever the owner pasted into Claude
  routes.all("/*", (c, next) => (grantOf(c)?.write ? imageBody : smallBody)(c, next), async (c) => {
    if (c.req.path !== "/mcp" && c.req.path !== "/mcp/") return c.json({ error: "not_found" }, 404);
    const site = siteOrigin(c, config.cookieSecure);
    const grant = grantOf(c);
    if (!grant) {
      c.header("WWW-Authenticate", `Bearer resource_metadata="${site}/.well-known/oauth-protected-resource/mcp", scope="think"`);
      return c.json({ error: "unauthorized" }, 401);
    }
    // stateless: no stream to open (GET) or session to end (DELETE). A stream that ends at once would have the client
    // reopen it every second; 405 tells it there is none
    if (c.req.method !== "POST") {
      c.header("Allow", "POST");
      return c.json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }, 405);
    }
    const server = createMcpServer({ services, search: deps.search, relations: deps.relations, site, canWrite: grant.write, images, pages, ...(grant.app ? { proposes: grant.app } : {}) });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    // (an API token that writes at once is no app's: grant.app is not there)
    watchCalls(transport, (tool) => services.connectorCalls.begin(grant.app ?? "API token", tool));
    try {
      return await transport.handleRequest(c.req.raw);
    } finally {
      void server.close();
    }
  });

  return routes;
}
