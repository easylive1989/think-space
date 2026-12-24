import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { libraryBody, libraryBodyLimit, parseBody } from "./validation";
import { LIBRARY_MAX_BYTES } from "../domain/library";

/** the owner's Excalidraw library; visitors get the same 401 as everywhere else that is the owner's alone */
export function libraryRoutes({ services: { library } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  routes.get("/", (c) => {
    const { items, version } = library.get();
    return c.json({ items, version });
  });

  routes.put("/", libraryBodyLimit, async (c) => {
    const body = await parseBody(c, libraryBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    if (Buffer.byteLength(JSON.stringify(body.items)) > LIBRARY_MAX_BYTES) return c.json({ error: "payload_too_large" }, 413);
    const result = library.save(body.items, body.base);
    if (!result.ok) return c.json({ error: "conflict", version: result.current.version }, 409);
    return c.json({ items: result.library.items, version: result.library.version });
  });

  return routes;
}
