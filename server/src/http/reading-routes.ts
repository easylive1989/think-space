import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { DomainError } from "../domain/errors";
import { ImportError, type ImportErrorCode } from "../application/page-reader";

/** why a page or feed could not be read, as HTTP: the owner's request, the page, or the site answering */
export const IMPORT_STATUS: Record<ImportErrorCode, 400 | 413 | 415 | 422 | 502 | 503 | 504> = {
  invalid_url: 400, blocked_address: 400, fetch_failed: 502, timeout: 504, too_large: 413, not_html: 415, no_content: 422, no_feed: 422,
  busy: 503,
};
import {
  articleBodyLimit, clipArticleBody, uploadTranslationBody, clipBodyLimit, createArticleBody, createFolderBody, importArticleBody, orderFoldersBody, parseBody, pdfPlaceBody, playedBody, requestKeys, smallBodyLimit, updateArticleBody, updateFolderBody, asksToPropose, PROPOSING_CLIENT, restoreVersionBody,
} from "./validation";

/** a refused rule as HTTP; anything else is rethrown */
export function refusal(err: unknown) {
  if (!(err instanceof DomainError)) throw err;
  if (err.code === "folder_not_found") return { body: { error: "invalid_body" }, status: 400 as const };
  if (err.code === "folder_cycle") return { body: { error: "folder_cycle" }, status: 400 as const };
  if (err.code === "folder_not_empty") return { body: { error: "folder_not_empty" }, status: 409 as const };
  if (err.code === "folder_order_changed") return { body: { error: "folder_order_changed" }, status: 409 as const };
  // an HTML article is only read and never public; a markdown one takes no HTML
  if (err.code === "html_article" || err.code === "pdf_article" || err.code === "not_html") return { body: { error: err.code }, status: 409 as const };
  throw err;
}

/** a translation's refused rule as HTTP */
function translationRefusal(err: unknown) {
  if (!(err instanceof DomainError)) throw err;
  if (err.code === "article_not_found") return { body: { error: "not_found" }, status: 404 as const };
  if (err.code === "no_api_key") return { body: { error: "no_api_key" }, status: 409 as const };
  if (err.code === "too_long") return { body: { error: "too_long" }, status: 413 as const };
  if (err.code === "mentions_changed") return { body: { error: "mentions_changed", missing: err.elementId }, status: 409 as const };
  if (err.code === "html_article" || err.code === "pdf_article") return { body: { error: err.code }, status: 409 as const };
  // 文件 has no translation (2026-11-24): only an article still in the inbox is translated
  if (err.code === "not_in_inbox") return { body: { error: "not_in_inbox" }, status: 409 as const };
  throw err;
}

function transcriptionRefusal(err: unknown) {
  if (!(err instanceof DomainError)) throw err;
  if (err.code === "article_not_found") return { body: { error: "not_found" }, status: 404 as const };
  if (err.code === "no_groq_key" || err.code === "no_openai_key" || err.code === "no_audio" || err.code === "has_transcript") return { body: { error: err.code }, status: 409 as const };
  throw err;
}

/** the reading area's folders: the owner's alone, so everyone else gets the same 401 whatever exists */
export function folderRoutes({ services: { reading } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  routes.get("/", (c) => c.json(reading.folders()));

  routes.post("/", smallBodyLimit, async (c) => {
    const body = await parseBody(c, createFolderBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(reading.createFolder(body.name, body.parentId), 201);
    } catch (err) {
      const r = refusal(err);
      return c.json(r.body, r.status);
    }
  });

  // the top folders' order, as the owner set it: all of them, first to last
  routes.put("/order", smallBodyLimit, async (c) => {
    const body = await parseBody(c, orderFoldersBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      reading.orderFolders(body.ids);
      return c.body(null, 204);
    } catch (err) {
      const r = refusal(err);
      return c.json(r.body, r.status);
    }
  });

  routes.patch("/:id", smallBodyLimit, async (c) => {
    const body = await parseBody(c, updateFolderBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      const updated = reading.updateFolder(c.req.param("id"), body);
      return updated ? c.json(updated) : c.json({ error: "not_found" }, 404);
    } catch (err) {
      const r = refusal(err);
      return c.json(r.body, r.status);
    }
  });

  routes.delete("/:id", (c) => {
    try {
      // ?withContents=1: its folders and articles go too (the articles to the trash)
      return reading.deleteFolder(c.req.param("id"), c.req.query("withContents") === "1") ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
    } catch (err) {
      const r = refusal(err);
      return c.json(r.body, r.status);
    }
  });

  return routes;
}

/**
 * the reading area's articles (saved pages and notes): the owner's alone, like the folders: everyone else gets the
 * same 401 whatever exists.
 */


export function articleRoutes(deps: AppDeps) {
  const { services: { reading, feeds, translations, transcriptions, outside, trash, articleHistory }, relations } = deps;
  // (the trial has no trash)
  const trashOf = trash && ((id: string) => trash.notice(id));
  /** an article of 文件 or one still in the inbox: translated and transcribed in either */
  const known = (id: string) => !!(reading.getArticle(id) ?? reading.getInboxArticle(id));
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);
  routes.get("/:id", (c) => {
    const id = c.req.param("id");
    const article = reading.readArticle(id);
    if (!article) {
      // an article still in the inbox is read there (the page goes to it)
      if (reading.getInboxArticle(id)) return c.json({ error: "not_found", inbox: true }, 404);
      // an article in the trash: the owner is told so, and can bring it back
      const trash = trashOf?.(id);
      return c.json({ error: "not_found", ...(trash?.kind === "article" ? { trash } : {}) }, 404);
    }
    // (the CLI reads an article with what waits for the owner's yes: its next edit goes on from it)
    return c.json(outside && asksToPropose(c) && article.format !== "html" && article.format !== "pdf" ? outside.article(article) : article);
  });

  // ?folder=<id> one folder, ?folder=none 未分類, no folder: every article
  routes.get("/", (c) => {
    const folder = c.req.query("folder");
    return c.json(reading.listArticles(folder === undefined ? undefined : folder === "none" ? null : folder));
  });

  routes.post("/", articleBodyLimit, async (c) => {
    const body = await parseBody(c, createArticleBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      const { format, ...input } = body;
      // an HTML page is cleaned first (in a worker): what is kept has nothing in it that runs
      const html = format === "html" ? await reading.cleanHtml(input.body) : undefined;
      return c.json(reading.createArticle({ ...input, ...(html ? { html } : {}) }), 201);
    } catch (err) {
      if (err instanceof ImportError) return c.json({ error: err.code }, IMPORT_STATUS[err.code]);
      const r = refusal(err);
      return c.json(r.body, r.status);
    }
  });

  // from the browser extension (extension/): the page as the owner's browser drew it, put in the inbox (存網址)
  routes.post("/clip", clipBodyLimit, async (c) => {
    const body = await parseBody(c, clipArticleBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      const saved = await reading.clipArticle({ ...body, inbox: {} });
      return c.json(saved, saved.existing ? 200 : 201);
    } catch (err) {
      if (err instanceof ImportError) return c.json({ error: err.code }, IMPORT_STATUS[err.code]);
      throw err;
    }
  });

  routes.post("/import", smallBodyLimit, async (c) => {
    const body = await parseBody(c, importArticleBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      // no folder: into the inbox (存網址); a folder: into 文件, and one found in the inbox is kept there
      if (!body.folderId) {
        const saved = await reading.importArticle(body.url, undefined, {});
        return c.json(saved, saved.existing ? 200 : 201);
      }
      const saved = await reading.importArticle(body.url, body.folderId);
      if (saved.existing && saved.article.inboxSince !== undefined) {
        const kept = await feeds.keep(saved.article.id, body.folderId);
        if (kept) return c.json({ existing: true, article: kept.article }, 200);
      }
      return c.json(saved, saved.existing ? 200 : 201);
    } catch (err) {
      if (err instanceof ImportError) return c.json({ error: err.code }, IMPORT_STATUS[err.code]);
      const r = refusal(err);
      return c.json(r.body, r.status);
    }
  });

  routes.patch("/:id", articleBodyLimit, async (c) => {
    const body = await parseBody(c, updateArticleBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    let result;
    try {
      const id = c.req.param("id");
      // an HTML article's new body is a page, cleaned first like a new one
      const html = body.body !== undefined && reading.getArticle(id)?.format === "html" ? await reading.cleanHtml(body.body) : undefined;
      const { body: _page, ...rest } = body;
      // the CLI's new words for an article in 文件 are proposed, not written (202); what is no edit (its folder, its
      // address…) is written as ever
      const stored = outside && asksToPropose(c) && !html && (body.title !== undefined || body.body !== undefined) ? reading.getArticle(id) : undefined;
      if (stored && stored.format !== "html" && stored.format !== "pdf") {
        if (stored.version !== body.base) return c.json({ error: "conflict", version: stored.version }, 409);
        const { title: _t, body: _b, base: _v, ...others } = body;
        // refused before anything is written: its folder is not moved by an edit that is turned away
        outside.mayEditArticle(PROPOSING_CLIENT, id);
        if (Object.keys(others).length) reading.updateArticle(id, others);
        const words = outside.editArticle(PROPOSING_CLIENT, id, { base: stored.version, title: body.title, body: body.body });
        if (!words || words === "direct") return c.json({ error: "not_found" }, 404);
        if (!words.ok) return c.json({ error: "conflict", version: words.conflict.version }, 409);
        const article = { ...reading.getArticle(id)!, title: words.article.title, body: words.article.body };
        return words.proposal ? c.json({ ...article, proposed: words.proposal }, 202) : c.json(article);
      }
      // the owner's editor (a session) edits; a token's writer (the CLI with --yes, a script) is another writer, whose
      // words always keep what was there (文章的版本歷史)
      const cause = c.get("session") ? undefined : "other" as const;
      result = reading.updateArticle(id, html ? { ...rest, html, cause } : { ...body, cause });
    } catch (err) {
      if (err instanceof ImportError) return c.json({ error: err.code }, IMPORT_STATUS[err.code]);
      if (err instanceof DomainError && err.code === "invalid_source_url") return c.json({ error: "invalid_body" }, 400);
      if (err instanceof DomainError && err.code === "already_saved") {
        const known = reading.getArticle(err.elementId!) ?? reading.getInboxArticle(err.elementId!);
        return c.json({ error: "already_saved", article: { id: err.elementId, title: known?.title ?? "" } }, 409);
      }
      if (err instanceof DomainError && (err.code === "ai_busy" || err.code === "proposal_waiting")) return c.json({ error: err.code }, 409);
      const r = refusal(err);
      return c.json(r.body, r.status);
    }
    if (!result) return c.json({ error: "not_found" }, 404);
    return result.ok ? c.json(result.article) : c.json({ error: "conflict", version: result.conflict.version }, 409);
  });

  // 文章的版本歷史 (docs/superpowers/specs/2026-12-05-article-history-design.md): a markdown article of 文件's past
  // versions, and one written back (the trial has none)
  if (articleHistory) {
    routes.get("/:id/versions", (c) => {
      const versions = articleHistory.list(c.req.param("id"));
      return versions ? c.json({ versions }) : c.json({ error: "not_found" }, 404);
    });
    routes.get("/:id/versions/:vid", (c) => {
      const version = articleHistory.get(c.req.param("id"), c.req.param("vid"));
      return version ? c.json(version) : c.json({ error: "not_found" }, 404);
    });
    routes.post("/:id/versions/:vid/restore", smallBodyLimit, async (c) => {
      const body = await parseBody(c, restoreVersionBody);
      if (!body) return c.json({ error: "invalid_body" }, 400);
      const result = articleHistory.restore(c.req.param("id"), c.req.param("vid"), body.base);
      if (!result) return c.json({ error: "not_found" }, 404);
      return result.ok ? c.json({ article: result.article }) : c.json({ error: "conflict", version: result.conflict.version }, 409);
    });
  }

  routes.delete("/:id", (c) =>
    reading.deleteArticle(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "not_found" }, 404));

  // what clipping its page noticed (X's markup not recognised), put away by the owner: in 文件 or the inbox alike
  routes.delete("/:id/clip-note", (c) =>
    reading.dismissClipNote(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "not_found" }, 404));

  // where its video or audio was last stopped, to go on from there next time
  // where the owner left a PDF article (文件裡上傳 PDF), to open it there next time, on any device
  routes.put("/:id/place", smallBodyLimit, async (c) => {
    const body = await parseBody(c, pdfPlaceBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    return reading.recordPdfPlace(c.req.param("id"), body) ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
  });

  routes.put("/:id/played", smallBodyLimit, async (c) => {
    const body = await parseBody(c, playedBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    return reading.recordPlayed(c.req.param("id"), body.seconds) ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
  });

  // its Traditional Chinese translation, which replaces the article: made in the background with the AI key the
  // request brought (held until the run ends, never kept), or uploaded (the CLI)
  routes.post("/:id/translate", (c) => {
    const keys = requestKeys(c);
    if (!keys) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(translations.start(c.req.param("id"), keys), 202);
    } catch (err) {
      const r = translationRefusal(err);
      return c.json(r.body, r.status);
    }
  });

  routes.post("/:id/translate/cancel", (c) => {
    if (!known(c.req.param("id"))) return c.json({ error: "not_found" }, 404);
    translations.cancel(c.req.param("id"));
    return c.json(translations.progress(c.req.param("id")));
  });

  routes.get("/:id/translation", (c) => {
    if (!known(c.req.param("id"))) return c.json({ error: "not_found" }, 404);
    return c.json(translations.progress(c.req.param("id")));
  });

  routes.put("/:id/translation", articleBodyLimit, async (c) => {
    const body = await parseBody(c, uploadTranslationBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      const result = translations.upload(c.req.param("id"), body);
      return result.ok ? c.json(result.article) : c.json({ error: "conflict", version: result.conflict.version }, 409);
    } catch (err) {
      const r = translationRefusal(err);
      return c.json(r.body, r.status);
    }
  });

  // a podcast episode's transcript, made in the background from its audio with the Groq or OpenAI key the request
  // brought (and AI 翻譯's provider's, to tidy it)
  routes.post("/:id/transcribe", (c) => {
    const keys = requestKeys(c);
    if (!keys) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(transcriptions.start(c.req.param("id"), keys), 202);
    } catch (err) {
      const r = transcriptionRefusal(err);
      return c.json(r.body, r.status);
    }
  });

  routes.post("/:id/transcribe/cancel", (c) => {
    if (!known(c.req.param("id"))) return c.json({ error: "not_found" }, 404);
    transcriptions.cancel(c.req.param("id"));
    return c.json(transcriptions.progress(c.req.param("id")));
  });

  routes.get("/:id/transcription", (c) => {
    if (!known(c.req.param("id"))) return c.json({ error: "not_found" }, 404);
    return c.json(transcriptions.progress(c.req.param("id")));
  });

  routes.get("/:id/relations", (c) => {
    const found = relations.articleRelations(c.req.param("id"));
    return found ? c.json(found) : c.json({ error: "not_found" }, 404);
  });

  return routes;
}

/** 文章的版本歷史's size, for 同步與備份 (owner only; the trial has none) */
export function articleHistoryRoutes({ services: { articleHistory } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);
  routes.get("/size", (c) => c.json({ bytes: articleHistory.bytes() }));
  return routes;
}
