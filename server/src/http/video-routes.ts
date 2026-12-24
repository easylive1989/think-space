import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { withinQuota } from "./quota";
import { parseRange } from "./range";
import { VIDEO_MAX_BYTES, videoType } from "../domain/video";
import { VideoError } from "../application/video-service";

/**
 * Videos in articles. The owner uploads them (the file as the body) and plays them with Range requests. To a visitor
 * every video answers exactly like one that does not exist.
 */
export function videoRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();
  const notFound = { error: "not_found" };

  routes.post(
    "/",
    requireOwner,
    withinQuota(deps),
    bodyLimit({ maxSize: VIDEO_MAX_BYTES, onError: (c) => c.json({ error: "too_large" }, 413) }),
    async (c) => {
      try {
        const { video, existing } = await deps.services.videos.upload(new Uint8Array(await c.req.arrayBuffer()));
        return c.json({ id: video.id, bytes: video.bytes, existing }, existing ? 200 : 201);
      } catch (err) {
        if (err instanceof VideoError) return c.json({ error: err.code }, err.code === "too_large" ? 413 : 415);
        throw err;
      }
    },
  );

  routes.get("/:id", async (c) => {
    const { videos } = deps.services;
    const id = c.req.param("id");
    const video = videos.get(id);
    if (!video || !c.get("owner")) return c.json(notFound, 404);
    let size = await videos.fileSize(video);
    const { recoverVideoFile } = deps;
    if (size === undefined && recoverVideoFile && (await recoverVideoFile(video.id))) size = await videos.fileSize(video);
    if (size === undefined) return c.json(notFound, 404);

    const etag = `"${video.sha256}"`;
    const headers: Record<string, string> = {
      "Cache-Control": "private, max-age=3600",
      ETag: etag,
      "Accept-Ranges": "bytes",
      "Content-Type": videoType(video.format),
      "X-Content-Type-Options": "nosniff",
    };
    if (c.req.header("if-none-match") === etag) return c.body(null, 304, headers);
    const ifRange = c.req.header("if-range");
    const range = !ifRange || ifRange === etag ? parseRange(c.req.header("range"), size) : undefined;
    if (range === "unsatisfiable") return c.body(null, 416, { ...headers, "Content-Range": `bytes */${size}` });
    const body = videos.readFile(video, range);
    if (!range) return c.body(body, 200, { ...headers, "Content-Length": String(size) });
    return c.body(body, 206, {
      ...headers, "Content-Length": String(range.end - range.start + 1), "Content-Range": `bytes ${range.start}-${range.end}/${size}`,
    });
  });

  return routes;
}
