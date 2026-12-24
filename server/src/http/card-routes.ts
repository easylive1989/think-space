import { Hono, type Context } from "hono";
import { z } from "zod";
import { CARD_SEARCH_MAX, CARD_WALL_KINDS } from "@think/shared";
import type { AppDeps, AppEnv } from "./app";
import { DomainError } from "../domain/errors";
import { requireOwner } from "./space-routes";
import { limitBody, parseBody } from "./validation";

const query = z.object({
  kind: z.enum(CARD_WALL_KINDS).default("all"),
  space: z.string().min(1).max(64).optional(),
  q: z.string().max(CARD_SEARCH_MAX).optional(),
  before: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(60),
});

/** a sticky's text, title and colour, from the card wall */
const editBody = z.object({
  base: z.number().int().min(0),
  text: z.string().max(200_000).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  title: z.string().max(2000).optional(),
}).strict().refine((b) => [b.text, b.color, b.title].some((v) => v !== undefined));
/** a sticky note in no board, from an article's [[ */
const newBody = z.object({ title: z.string().max(2000).optional(), text: z.string().max(200_000) }).strict();
const baseQuery = z.object({ base: z.coerce.number().int().min(0) });
/** a sticky's text can be long */
const editLimit = limitBody(512 * 1024);

/** the card wall (/cards): the owner's alone, like the list of spaces */
export function cardRoutes({ cards, services: { canvas } }: AppDeps) {
  const routes = new Hono<AppEnv>();

  const refused = (c: Context<AppEnv>, err: unknown) => {
    if (!(err instanceof DomainError)) throw err;
    if (err.code === "card_not_found") return c.json({ error: "not_found" }, 404);
    if (err.code === "not_editable" || err.code === "invalid_change") return c.json({ error: err.code }, 400);
    throw err;
  };
  /** what the wall shows of the card now: the answer to a write, or to one that came too late */
  const answer = (c: Context<AppEnv>, written: { cardId: string; conflict: boolean }, done: (c: Context<AppEnv>) => Response) =>
    written.conflict ? c.json({ error: "conflict", card: cards.get(written.cardId) ?? null }, 409) : done(c);

  routes.get("/", requireOwner, (c) => {
    const parsed = query.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(cards.list(parsed.data));
    } catch (err) {
      if (err instanceof Error && err.message === "invalid_cursor") return c.json({ error: "invalid_cursor" }, 400);
      throw err;
    }
  });

  routes.post("/", requireOwner, editLimit, async (c) => {
    const body = await parseBody(c, newBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      const made = canvas.createCard(body);
      return c.json({ card: cards.get(made.cardId) ?? null }, 201);
    } catch (err) {
      if (err instanceof DomainError && err.code === "empty_card") return c.json({ error: "empty_card" }, 400);
      throw err;
    }
  });

  // one card as the wall shows it (a highlight's card by the highlight's id), after it changed elsewhere
  routes.get("/:id", requireOwner, (c) => {
    const card = cards.get(c.req.param("id"));
    return card ? c.json(card) : c.json({ error: "not_found" }, 404);
  });

  routes.patch("/:id", requireOwner, editLimit, async (c) => {
    const body = await parseBody(c, editBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    const { base, ...change } = body;
    try {
      const written = canvas.editCard(c.req.param("id"), base, change);
      return answer(c, written, (c) => c.json({ card: cards.get(written.cardId) ?? null }));
    } catch (err) {
      return refused(c, err);
    }
  });

  routes.delete("/:id", requireOwner, (c) => {
    const parsed = baseQuery.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
    try {
      const written = canvas.removeCard(c.req.param("id"), parsed.data.base);
      return answer(c, written, (c) => c.body(null, 204));
    } catch (err) {
      return refused(c, err);
    }
  });
  return routes;
}
