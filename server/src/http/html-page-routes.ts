import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { withinQuota } from "./quota";
import { HTML_PAGE_MAX_BYTES } from "../domain/html-page";
import { HtmlPageError } from "../application/html-page-service";
import { HTML_PAGE_CSP } from "@think/shared";

/**
 * 互動頁 (docs/superpowers/specs/2026-11-21-interactive-pages-design.md). The owner uploads them (the HTML as the
 * body) and sees them. Every page goes out under HTML_PAGE_CSP: sandboxed into an opaque origin, its scripts reach
 * neither the site nor the network. To a visitor every page answers exactly like one that does not exist.
 */
export function htmlPageRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();
  const notFound = { error: "not_found" };

  routes.post(
    "/",
    requireOwner,
    withinQuota(deps),
    bodyLimit({ maxSize: HTML_PAGE_MAX_BYTES, onError: (c) => c.json({ error: "too_large" }, 413) }),
    async (c) => {
      try {
        const title = c.req.query("title");
        const { page, existing } = await deps.services.htmlPages.upload(new Uint8Array(await c.req.arrayBuffer()), title);
        return c.json({ id: page.id, title: page.title, bytes: page.bytes, existing }, existing ? 200 : 201);
      } catch (err) {
        if (err instanceof HtmlPageError) return c.json({ error: err.code }, err.code === "too_large" ? 413 : 415);
        throw err;
      }
    },
  );

  // what the CLI and the Claude connector need to place a page: its name, and that it is there
  routes.get("/:id/info", requireOwner, (c) => {
    const page = deps.services.htmlPages.get(c.req.param("id"));
    if (!page) return c.json(notFound, 404);
    c.header("Cache-Control", "no-store");
    return c.json({ id: page.id, title: page.title, bytes: page.bytes });
  });

  routes.get("/:id", async (c) => {
    const { htmlPages } = deps.services;
    const id = c.req.param("id");
    const page = htmlPages.get(id);
    if (!page || !c.get("owner")) return c.json(notFound, 404);
    let data = await htmlPages.readFile(page);
    const { recoverPageFile } = deps;
    if (data === undefined && recoverPageFile && (await recoverPageFile(page.id))) data = await htmlPages.readFile(page);
    if (data === undefined) return c.json(notFound, 404);

    const etag = `"${page.sha256}"`;
    const headers: Record<string, string> = {
      "Cache-Control": "private, max-age=3600",
      ETag: etag,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": HTML_PAGE_CSP,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    };
    if (c.req.header("if-none-match") === etag) return c.body(null, 304, headers);
    return c.body(data as Uint8Array<ArrayBuffer>, 200, headers);
  });

  return routes;
}
