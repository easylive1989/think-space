import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { DomainError } from "../domain/errors";
import { bookCategoryBody, orderBookCategoriesBody, parseBody, smallBodyLimit } from "./validation";

/** what a category's change was refused for, as HTTP */
function refusal(err: unknown) {
  if (!(err instanceof DomainError)) return undefined;
  if (err.code === "invalid_name") return { error: err.code, status: 400 as const };
  if (err.code === "category_not_found") return { error: "no_such_category", status: 400 as const };
  if (err.code === "category_taken" || err.code === "category_order_changed") return { error: err.code, status: 409 as const };
  return undefined;
}

/** the shelf's categories (類型): the owner's alone, so everyone else gets the same 401 whatever exists */
export function bookCategoryRoutes(deps: AppDeps) {
  const { services: { bookCategories } } = deps;
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  routes.get("/", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(bookCategories.list());
  });

  routes.post("/", smallBodyLimit, async (c) => {
    const body = await parseBody(c, bookCategoryBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(bookCategories.create(body.name), 201);
    } catch (err) {
      const r = refusal(err);
      if (r) return c.json({ error: r.error }, r.status);
      throw err;
    }
  });

  routes.put("/order", smallBodyLimit, async (c) => {
    const body = await parseBody(c, orderBookCategoriesBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(bookCategories.reorder(body.ids));
    } catch (err) {
      const r = refusal(err);
      if (r) return c.json({ error: r.error }, r.status);
      throw err;
    }
  });

  routes.patch("/:id", smallBodyLimit, async (c) => {
    const body = await parseBody(c, bookCategoryBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      const category = bookCategories.rename(c.req.param("id"), body.name);
      return category ? c.json(category) : c.json({ error: "not_found" }, 404);
    } catch (err) {
      const r = refusal(err);
      if (r) return c.json({ error: r.error }, r.status);
      throw err;
    }
  });

  // its books go to ?moveTo= (another category), else have none
  routes.delete("/:id", (c) => {
    try {
      const moveTo = c.req.query("moveTo");
      return bookCategories.remove(c.req.param("id"), moveTo || undefined) ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
    } catch (err) {
      const r = refusal(err);
      if (r) return c.json({ error: r.error }, r.status);
      throw err;
    }
  });

  return routes;
}
