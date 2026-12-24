import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { reserveUpload } from "./quota";
import { parseBody, smallBodyLimit, bookmarkPreviewBody } from "./validation";
import { processImage } from "../files/process";
import { ImportError } from "../application/page-reader";
import type { SavePicture } from "../application/bookmark-service";

/**
 * 文章的書籤 (2026-11-22): what a bookmark shows of a page, read for the owner as it is put in an article. The owner's
 * alone: visitors (and the trial, which has no such route) get the same 401 whatever they send
 */
export function bookmarkRoutes(deps: AppDeps) {
  const { services: { bookmarks }, files } = deps;
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  /** a picture made the site's own file, within the account's quota; none once the disk is full */
  const savePicture: SavePicture = async (bytes) => {
    const reserved = reserveUpload(deps.quota, bytes.length);
    if (typeof reserved === "string") return null;
    try {
      return (await files.save(await processImage(Buffer.from(bytes)))).id;
    } finally {
      reserved.release();
    }
  };

  routes.post("/preview", smallBodyLimit, async (c) => {
    const body = await parseBody(c, bookmarkPreviewBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(await bookmarks.look(body.url, savePicture));
    } catch (err) {
      if (err instanceof ImportError && err.code === "invalid_url") return c.json({ error: "invalid_url" }, 400);
      throw err;
    }
  });
  return routes;
}
