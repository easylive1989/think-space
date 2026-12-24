import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { DomainError } from "../domain/errors";

/** the sync page's 立即備份 (owner only; visitors get the same 401); the state is read at GET /api/settings/backup */
export function backupRoutes({ services: { backup } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  routes.post("/now", async (c) => {
    try {
      return c.json(await backup.now());
    } catch (err) {
      if (err instanceof DomainError && (err.code === "backup_off" || err.code === "backup_busy")) return c.json({ error: err.code }, 409);
      throw err;
    }
  });

  return routes;
}
