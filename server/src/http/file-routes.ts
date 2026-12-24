import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { withinQuota } from "./quota";
import { processImage, UnsupportedImageError } from "../files/process";
import type { Variant } from "../files/file-store";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const VARIANTS = new Set<Variant>(["display", "thumb"]);

export function fileRoutes(deps: AppDeps) {
  const { files } = deps;
  const routes = new Hono<AppEnv>();
  const notFound = { error: "not_found" };

  routes.post(
    "/",
    requireOwner,
    withinQuota(deps),
    bodyLimit({ maxSize: MAX_UPLOAD_BYTES, onError: (c) => c.json({ error: "payload_too_large" }, 413) }),
    async (c) => {
      if (!(c.req.header("content-type") ?? "").startsWith("image/")) return c.json({ error: "unsupported_image" }, 415);
      try {
        const processed = await processImage(Buffer.from(await c.req.arrayBuffer()));
        return c.json(await files.save(processed), 201);
      } catch (err) {
        if (err instanceof UnsupportedImageError) return c.json({ error: "unsupported_image" }, 415);
        throw err;
      }
    },
  );

  routes.get("/:id/:variant", async (c) => {
    const id = c.req.param("id");
    const variant = c.req.param("variant") as Variant;
    const meta = files.meta(id);
    // to a visitor every file answers exactly like one that does not exist
    if (!VARIANTS.has(variant) || !meta || !c.get("owner")) return c.json(notFound, 404);

    let data = await files.read(id, variant);
    const { recoverFile } = deps;
    if (!data && recoverFile && (await recoverFile(id))) data = await files.read(id, variant);
    if (!data) return c.json(notFound, 404);

    const etag = `"${meta.sha256}-${variant}"`;
    const headers = {
      "Cache-Control": "private, max-age=3600",
      ETag: etag,
      "X-Content-Type-Options": "nosniff",
    };
    if (c.req.header("if-none-match") === etag) return c.body(null, 304, headers);
    return c.body(new Uint8Array(data), 200, { ...headers, "Content-Type": "image/webp" });
  });

  return routes;
}
