import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { withinQuota } from "./quota";
import { DomainError } from "../domain/errors";
import { EbookError } from "../application/ebook-files";
import { coverBodyLimit, createBookBody, linkEbookBody, parseBody, smallBodyLimit, updateBookBody } from "./validation";

/** books on the shelf without a file: the owner's alone, so everyone else gets the same 401 whatever exists */
export function bookRoutes(deps: AppDeps) {
  const { services: { listedBooks } } = deps;
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  routes.get("/", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(listedBooks.list());
  });

  routes.get("/:id", (c) => {
    const book = listedBooks.get(c.req.param("id"));
    c.header("Cache-Control", "no-store");
    if (!book) return c.json({ error: "not_found" }, 404);
    return c.json(book);
  });

  routes.post("/", smallBodyLimit, async (c) => {
    const body = await parseBody(c, createBookBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    return c.json(listedBooks.create(body), 201);
  });

  routes.patch("/:id", smallBodyLimit, async (c) => {
    const body = await parseBody(c, updateBookBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    const id = c.req.param("id");
    const { base, ...edit } = body;
    try {
      const result = listedBooks.edit(id, edit, base);
      if (!result) return c.json({ error: "not_found" }, 404);
      if (!result.ok) return c.json({ error: "conflict", current: listedBooks.get(id) }, 409);
      return c.json(result.book);
    } catch (err) {
      if (err instanceof DomainError && ["invalid_month", "no_such_article"].includes(err.code)) {
        return c.json({ error: err.code }, 400);
      }
      throw err;
    }
  });

  // the image itself, like an e-book's cover
  routes.put("/:id/cover", withinQuota(deps), coverBodyLimit, async (c) => {
    if (!(c.req.header("content-type") ?? "").startsWith("image/")) return c.json({ error: "unsupported_image" }, 415);
    try {
      const book = await listedBooks.setCover(c.req.param("id"), new Uint8Array(await c.req.arrayBuffer()));
      return book ? c.json(book) : c.json({ error: "not_found" }, 404);
    } catch (err) {
      if (err instanceof EbookError) return c.json({ error: err.code }, 415);
      throw err;
    }
  });

  // its file: an e-book already on the shelf (uploaded first, like any other)
  routes.put("/:id/book", smallBodyLimit, async (c) => {
    const body = await parseBody(c, linkEbookBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      const book = listedBooks.linkEbook(c.req.param("id"), body.bookId);
      return book ? c.json(book) : c.json({ error: "not_found" }, 404);
    } catch (err) {
      if (err instanceof DomainError && err.code === "no_such_book") return c.json({ error: err.code }, 400);
      if (err instanceof DomainError && err.code === "book_linked") return c.json({ error: err.code }, 409);
      throw err;
    }
  });

  routes.delete("/:id/book", (c) => {
    const book = listedBooks.unlinkEbook(c.req.param("id"));
    return book ? c.json(book) : c.json({ error: "not_found" }, 404);
  });

  routes.delete("/:id", (c) => (listedBooks.delete(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "not_found" }, 404)));

  return routes;
}
