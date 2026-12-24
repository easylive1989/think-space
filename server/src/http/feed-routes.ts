import { Hono, type Context } from "hono";
import { HANDLED_INBOX_STATES, type HandledInboxState } from "@think/shared";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { ImportError } from "../application/page-reader";
import { DomainError } from "../domain/errors";
import { IMPORT_STATUS, refusal } from "./reading-routes";
import { articleBodyLimit, clipBodyLimit, clipInboxItemBody, inboxArticleBody, opmlBody, opmlBodyLimit, parseBody, groupBody, saveInboxItemBody, keepInboxBody, updateFeedBody, smallBodyLimit, subscribeFeedBody } from "./validation";

/** a page or feed that could not be read, or a refused rule, as HTTP */
function failed(c: Context<AppEnv>, err: unknown) {
  if (err instanceof ImportError) return c.json({ error: err.code }, IMPORT_STATUS[err.code]);
  const r = refusal(err);
  return c.json(r.body, r.status);
}

/** RSS and Atom subscriptions: the owner's alone, so everyone else gets the same 401 whatever exists */
export function feedRoutes({ services: { feeds } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  routes.get("/", (c) => c.json(feeds.list()));

  routes.post("/", smallBodyLimit, async (c) => {
    const body = await parseBody(c, subscribeFeedBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      const result = await feeds.subscribe(body.url);
      return c.json(result, result.existing ? 200 : 201);
    } catch (err) {
      return failed(c, err);
    }
  });

  routes.post("/refresh", async (c) => c.json(await feeds.refreshAll()));

  routes.post("/opml", opmlBodyLimit, async (c) => {
    const body = await parseBody(c, opmlBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(await feeds.importOpml(body.opml));
    } catch (err) {
      return failed(c, err);
    }
  });

  routes.patch("/:id", smallBodyLimit, async (c) => {
    const body = await parseBody(c, updateFeedBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    const id = c.req.param("id");
    const { url, ...rest } = body;
    try {
      // the address first: when it cannot be read, nothing else is changed either
      let feed = url === undefined ? undefined : await feeds.changeUrl(id, url);
      if (url !== undefined && !feed) return c.json({ error: "not_found" }, 404);
      if (rest.title !== undefined || rest.groupId !== undefined) feed = feeds.update(id, rest);
      return feed ? c.json(feed) : c.json({ error: "not_found" }, 404);
    } catch (err) {
      if (err instanceof ImportError) return c.json({ error: err.code }, IMPORT_STATUS[err.code]);
      if (err instanceof DomainError && err.code === "group_not_found") return c.json({ error: "invalid_body" }, 400);
      if (err instanceof DomainError && err.code === "already_subscribed") return c.json({ error: "already_subscribed" }, 409);
      throw err;
    }
  });

  routes.delete("/:id", (c) => (feeds.unsubscribe(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "not_found" }, 404)));

  routes.post("/:id/skip-all", (c) => {
    const skipped = feeds.skipFeed(c.req.param("id"));
    return skipped === undefined ? c.json({ error: "not_found" }, 404) : c.json({ skipped });
  });

  routes.post("/:id/refresh", async (c) => {
    const result = await feeds.refresh(c.req.param("id"));
    return result ? c.json(result) : c.json({ error: "not_found" }, 404);
  });

  return routes;
}

/** the groups of the subscriptions (sections of the inbox's side column): the owner's alone, the same 401 for everyone else */
export function feedGroupRoutes({ services: { feedGroups } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  routes.get("/", (c) => c.json(feedGroups.list()));

  routes.post("/", smallBodyLimit, async (c) => {
    const body = await parseBody(c, groupBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    return c.json(feedGroups.create(body.name), 201);
  });

  routes.patch("/:id", smallBodyLimit, async (c) => {
    const body = await parseBody(c, groupBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    const group = feedGroups.rename(c.req.param("id"), body.name);
    return group ? c.json(group) : c.json({ error: "not_found" }, 404);
  });

  routes.delete("/:id", (c) => (feedGroups.delete(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "not_found" }, 404)));

  return routes;
}

/**
 * the inbox: what the subscriptions brought in and what was sent in, waiting to be read, kept in 文件 or skipped. An
 * id is an entry's, or an article's sent in (its entry's id stands for an article fetched from one)
 */
export function inboxRoutes({ services: { feeds, reading } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  // ?state=skipped|saved: the entries dealt with instead of those waiting; ?feed=: one subscription's; ?source=: the
  // articles sent in under that name (empty: 存網址's)
  routes.get("/", (c) => {
    const feedId = c.req.query("feed") || undefined;
    const source = c.req.query("source");
    const state = c.req.query("state");
    if (state === undefined || state === "" || state === "new") {
      return c.json(feeds.inbox({ ...(feedId ? { feedId } : {}), ...(source !== undefined ? { source: source || null } : {}) }));
    }
    if (!(HANDLED_INBOX_STATES as readonly string[]).includes(state)) return c.json({ error: "invalid_state" }, 400);
    return c.json(feeds.handled(state as HandledInboxState, { ...(feedId ? { feedId } : {}), ...(source !== undefined ? { source: source || null } : {}) }));
  });

  routes.get("/sources", (c) => c.json(feeds.sources()));

  // content of any format sent in (think inbox add, add_to_inbox): the same key replaces what is still in the inbox
  routes.post("/articles", articleBodyLimit, async (c) => {
    const body = await parseBody(c, inboxArticleBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      const { format, ...input } = body;
      const html = format === "html" ? await reading.cleanHtml(input.body) : undefined;
      const { replaced, article } = reading.sendToInbox({ ...input, ...(html ? { html } : {}) });
      const { inboxKey: _k, ...shown } = article;
      return c.json({ replaced, article: shown }, replaced ? 200 : 201);
    } catch (err) {
      if (err instanceof ImportError) return c.json({ error: err.code }, IMPORT_STATUS[err.code]);
      if (err instanceof DomainError && err.code === "invalid_source_url") return c.json({ error: "invalid_body" }, 400);
      if (err instanceof DomainError && err.code === "already_saved") {
        const known = reading.getArticle(err.elementId!) ?? reading.getInboxArticle(err.elementId!);
        return c.json({ error: "already_saved", article: { id: err.elementId, title: known?.title ?? "" } }, 409);
      }
      const r = refusal(err);
      return c.json(r.body, r.status);
    }
  });

  // an article still in the inbox, as it is read there; one kept in 文件 meanwhile says so (the page goes there)
  routes.get("/:id", (c) => {
    const id = c.req.param("id");
    const article = feeds.article(id);
    if (article) {
      const { inboxKey: _k, inboxSkippedAt: _s, ...shown } = article;
      return c.json(shown);
    }
    return reading.getArticle(id) ? c.json({ error: "not_found", inDocs: true }, 404) : c.json({ error: "not_found" }, 404);
  });

  // 閱讀: its full text fetched, kept in the inbox
  routes.post("/:id/read", async (c) => {
    try {
      const read = await feeds.readItem(c.req.param("id"));
      return read ? c.json(read) : c.json({ error: "not_found" }, 404);
    } catch (err) {
      return failed(c, err);
    }
  });

  routes.post("/:id/clip", clipBodyLimit, async (c) => {
    const body = await parseBody(c, clipInboxItemBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      const read = await feeds.clipItem(c.req.param("id"), { title: body.title, html: body.html });
      return read ? c.json(read) : c.json({ error: "not_found" }, 404);
    } catch (err) {
      return failed(c, err);
    }
  });

  // kept in 文件 (a folder, else 未分類): fetched first when it has only its summary
  routes.post("/:id/keep", smallBodyLimit, async (c) => {
    const body = await parseBody(c, keepInboxBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      const kept = await feeds.keep(c.req.param("id"), body.folderId ?? null);
      return kept ? c.json(kept) : c.json({ error: "not_found" }, 404);
    } catch (err) {
      return failed(c, err);
    }
  });

  // what the CLI and the connector of before called saving: kept in 文件 (a folder, else 未分類)
  routes.post("/:id/save", smallBodyLimit, async (c) => {
    const body = await parseBody(c, saveInboxItemBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      const kept = await feeds.keep(c.req.param("id"), body.folderId ?? null);
      return kept ? c.json({ article: kept }) : c.json({ error: "not_found" }, 404);
    } catch (err) {
      return failed(c, err);
    }
  });

  routes.post("/:id/skip", (c) => (feeds.skip(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "not_found" }, 404)));

  // a skip undone (復原), before the expiry ran
  routes.post("/:id/unskip", (c) => (feeds.unskip(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "not_found" }, 404)));

  routes.post("/:id/restore", (c) => {
    const result = feeds.restoreItem(c.req.param("id"));
    if (!result) return c.json({ error: "not_found" }, 404);
    return result === "restored" ? c.body(null, 204) : c.json({ error: "not_skipped" }, 409);
  });

  return routes;
}
