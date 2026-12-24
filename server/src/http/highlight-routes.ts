import { Hono, type Context } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { DomainError } from "../domain/errors";
import { bookTextRefusal } from "./ebook-routes";
import { createHighlightBody, editHighlightBody, parseBody, placeHighlightBody, smallBodyLimit } from "./validation";

const notFound = { error: "not_found" } as const;
/** how many highlights a list without a book or article gives: the newest */
const RECENT = 50;

/** a refused highlight rule as an answer; anything else is rethrown */
function refusal(c: Context<AppEnv>, err: unknown) {
  if (!(err instanceof DomainError)) return bookTextRefusal(c, err);
  switch (err.code) {
    case "invalid_highlight": case "locator_mismatch": return c.json({ error: "invalid_body" }, 400);
    case "highlight_locked": return c.json({ error: "locked" }, 400);
    case "doc_not_found": return c.json({ error: "doc_not_found" }, 404);
    case "highlight_not_found": return c.json({ error: "highlight_not_found" }, 404);
    case "space_not_found": return c.json(notFound, 404);
    case "already_in_space": return c.json({ error: "already_in_space" }, 409);
    case "wrong_board_kind": return c.json({ error: "wrong_board_kind" }, 409);
    case "quote_not_found": case "quote_spans_chapters": return c.json({ error: err.code }, 422);
    case "article_in_inbox": case "html_article": case "pdf_article": return c.json({ error: err.code }, 409);
    case "article_not_found": return c.json(notFound, 404);
    case "too_long": return c.json({ error: "too_long" }, 413);
    default: return bookTextRefusal(c, err);
  }
}

/** highlights (畫線), the owner's alone: everyone else gets the same 401 whatever exists */
export function highlightRoutes({ services: { highlights, bookReading }, search }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  // ?doc=: a book's or article's, the first made first; ?q=: those whose words, book or article, where or source
  // match, best first (as search finds them); else the newest
  routes.get("/", (c) => {
    const doc = c.req.query("doc");
    if (doc !== undefined) return c.json(highlights.list(doc));
    const q = c.req.query("q")?.trim();
    if (q) return c.json(highlights.items(search.highlightIds(q, RECENT)));
    return c.json(highlights.recent(RECENT));
  });

  routes.get("/:id", (c) => {
    const item = highlights.get(c.req.param("id"));
    return item ? c.json(item) : c.json(notFound, 404);
  });

  routes.post("/", smallBodyLimit, async (c) => {
    const body = await parseBody(c, createHighlightBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    const { locate, near, ...input } = body;
    try {
      if (!locate) return c.json(highlights.create(input), 201);
      return c.json(highlights.create(await bookReading.locate({ quote: input.quote, color: input.color, doc: input.doc!, near })), 201);
    } catch (err) {
      return refusal(c, err);
    }
  });

  routes.patch("/:id", smallBodyLimit, async (c) => {
    const body = await parseBody(c, editHighlightBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      const result = highlights.edit(c.req.param("id"), body);
      if (!result) return c.json(notFound, 404);
      return result.ok ? c.json(result.item) : c.json({ error: "conflict", highlight: result.conflict }, 409);
    } catch (err) {
      return refusal(c, err);
    }
  });

  // its cards in spaces go with it
  routes.delete("/:id", (c) => {
    const removed = highlights.remove(c.req.param("id"));
    return removed ? c.json(removed) : c.json(notFound, 404);
  });

  return routes;
}

/** a highlight into a space, as a card there: owner only */
export function spaceHighlightRoutes({ services: { highlights } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.post("/:id/highlights", requireOwner, smallBodyLimit, async (c) => {
    const body = await parseBody(c, placeHighlightBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(highlights.place(c.req.param("id"), body.highlightId, body.center));
    } catch (err) {
      return refusal(c, err);
    }
  });
  return routes;
}

/** 送到文章: a highlight put at the end of an article in 文件 (the owner's alone, as all of these) */
export function articleHighlightRoutes({ services: { highlights } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.post("/:id/highlights", requireOwner, smallBodyLimit, async (c) => {
    const body = await parseBody(c, placeHighlightBody.pick({ highlightId: true }));
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(highlights.putInArticle(c.req.param("id"), body.highlightId));
    } catch (err) {
      return refusal(c, err);
    }
  });
  return routes;
}
