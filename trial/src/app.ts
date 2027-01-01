/**
 * The trial's app: the server's own routes, services and repositories for what the trial has (boards, cards, the
 * reading area's notes, mentions, search, the card wall, highlights in notes, the library, the trash), over the
 * visitor's database in their browser. Everything else answers as a path the site does not have: the same 404.
 * The trial is made once and kept (docs/superpowers/specs/2026-11-19-trial-design.md): this is its own wiring, not
 * the server's createApp, which brings Node, accounts and logins.
 */
import { Hono } from "hono";
import type Database from "better-sqlite3";
import type { AppDeps, AppEnv } from "../../server/src/http/app";
import { sameOriginWrites } from "../../server/src/http/same-origin";
import { spaceRoutes } from "../../server/src/http/space-routes";
import { elementRoutes } from "../../server/src/http/element-routes";
import { groupRoutes } from "../../server/src/http/group-routes";
import { articleRoutes, folderRoutes } from "../../server/src/http/reading-routes";
import { libraryRoutes } from "../../server/src/http/library-routes";
import { highlightRoutes, spaceHighlightRoutes, articleHighlightRoutes } from "../../server/src/http/highlight-routes";
import { relationRoutes } from "../../server/src/http/relation-routes";
import { searchRoutes } from "../../server/src/http/search-routes";
import { cardRoutes } from "../../server/src/http/card-routes";
import { trashRoutes } from "../../server/src/http/trash-routes";
import { createSqliteTrashRepository } from "../../server/src/infrastructure/sqlite/trash-repository";
import { createTrashService } from "../../server/src/application/trash-service";
import { createExportService } from "../../server/src/application/export-service";
import type { ExportFiles } from "../../server/src/application/export";
import { createSqliteEbookRepository } from "../../server/src/infrastructure/sqlite/ebook-repository";
import { createSqliteBookRepository } from "../../server/src/infrastructure/sqlite/book-repository";
import { MemoryZip } from "./zip";
import { isFileId } from "../../server/src/files/file-id";
import { FILES_LIMIT_BYTES, type TrialFiles } from "./trial-files";
import { UnreadableImage, type ImageMaker } from "./images";
import { bookRoutes } from "../../server/src/http/book-routes";
import { ebookRoutes } from "../../server/src/http/ebook-routes";
import { bookCategoryRoutes } from "../../server/src/http/book-category-routes";
import { createEbookService } from "../../server/src/application/ebook-service";
import { createBookService } from "../../server/src/application/book-service";
import { createBookCategoryService } from "../../server/src/application/book-category-service";
import { createSqliteBookCategoryRepository } from "../../server/src/infrastructure/sqlite/book-category-repository";
import type { CoverImages, EbookFiles } from "../../server/src/application/ebook-files";
import { DomainError } from "../../server/src/domain/errors";
import { feedRoutes, inboxRoutes } from "../../server/src/http/feed-routes";
import { createSqliteFeedRepository } from "../../server/src/infrastructure/sqlite/feed-repository";
import { createSqliteFeedGroupRepository } from "../../server/src/infrastructure/sqlite/feed-group-repository";
import { createSqliteInboxRepository } from "../../server/src/infrastructure/sqlite/inbox-repository";
import { todoRoutes } from "../../server/src/http/todo-routes";
import { createSqliteTodoRepository } from "../../server/src/infrastructure/sqlite/todo-repository";
import { createTodoService } from "../../server/src/application/todo-service";
import { createFeedService } from "../../server/src/application/feed-service";
import { createSqliteUnitOfWork } from "../../server/src/infrastructure/sqlite/unit-of-work";
import { createSqliteSpaceRepository } from "../../server/src/infrastructure/sqlite/space-repository";
import { createSqliteGroupRepository } from "../../server/src/infrastructure/sqlite/group-repository";
import { createSqliteElementRepository } from "../../server/src/infrastructure/sqlite/element-repository";
import { createSqliteFolderRepository } from "../../server/src/infrastructure/sqlite/folder-repository";
import { createSqliteArticleStores } from "../../server/src/infrastructure/sqlite/article-repository";
import { createSqliteLibraryRepository } from "../../server/src/infrastructure/sqlite/library-repository";
import { createSqliteHighlightDocReader, createSqliteHighlightRepository } from "../../server/src/infrastructure/sqlite/highlight-repository";
import { createRelationsReader } from "../../server/src/infrastructure/sqlite/relations";
import { createCardWall } from "../../server/src/infrastructure/sqlite/card-wall";
import { createSearcher } from "../../server/src/search/search";
import { createSpaceService } from "../../server/src/application/space-service";
import { createCanvasService } from "../../server/src/application/canvas-service";
import { createGroupService } from "../../server/src/application/group-service";
import { createReadingService } from "../../server/src/application/reading-service";
import { createLibraryService } from "../../server/src/application/library-service";
import { createHighlightNaming, createHighlightService } from "../../server/src/application/highlight-service";
import { trashDueBefore } from "../../server/src/domain/trash";
import type { TrialDatabase } from "./sqlite";
import { TRIAL_FEEDS, type TrialFeeds } from "./feeds";
import { createTrialFeedReader, createTrialPageClipper, readNowAndThen, siteFeeds, trialPageReader } from "./trial-feeds";

export interface TrialAppOptions {
  now?: () => number;
  newId?: () => string;
  /** trial-feeds.json (by default read off the trial's site) */
  feeds?: () => Promise<TrialFeeds>;
  /** where its pictures are kept, and how an upload is made one (2026-12-19); without them it has no files */
  files?: TrialFiles;
  images?: ImageMaker;
  filesLimitBytes?: number;
}

/** an upload larger than this is refused before it is read (the server's limit) */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const VARIANTS = new Set(["display", "thumb"]);
/** an e-book's file is kept under book/<id>.<format>, a picture's under <id>.<variant> */
const BOOK_KEY = "book/";
/** the files would go past their limit: 413 quota_exceeded, whatever route it came through */
class FilesFull extends Error {}
type FileRow = { id: string; width: number; height: number; bytes: number; sha256: string };

const newFileId = () => {
  const raw = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/**
 * the files whose database row is not there (an upload whose save did not make it, one the trash removed while the
 * bytes could not be), and those of e-books deleted more than 30 days ago: let go, so they never
 * take room. Run before the database answers its first request.
 */
export async function dropStrayFiles(db: TrialDatabase, files: TrialFiles, now = Date.now()): Promise<void> {
  const sql = db as unknown as Database.Database;
  const known = new Set(sql.prepare<[], string>("SELECT id FROM files").pluck().all());
  const books = new Set(sql.prepare<[number], string>("SELECT id FROM books WHERE deleted = 0 OR updated_at >= ?").pluck().all(trashDueBefore(now)));
  const stray = (await files.keys()).filter((key) => (key.startsWith(BOOK_KEY)
    ? !books.has(key.slice(BOOK_KEY.length).split(".")[0]!)
    : !known.has(key.split(".")[0]!)));
  if (stray.length) await files.delete(stray);
}

/** a look at the inbox brings the fixed feeds in, at most this often */
export const FEED_LOOK_MS = 60_000;

/** what the trial does not have, on routes it otherwise mounts: answered as paths that do not exist */
const NOT_IN_TRIAL: [method: string, path: RegExp][] = [
  ["POST", /^\/api\/articles\/(import|clip)$/],
  ["*", /^\/api\/articles\/[^/]+\/(translate|translate\/cancel|translation|transcribe|transcribe\/cancel|transcription)$/],
  // AI 生成: no AI in the trial
  ["*", /^\/api\/articles\/[^/]+\/ai(\/.*)?$/],
  // the subscriptions are fixed: none added, changed, removed, grouped or read from OPML; entries are not clipped
  ["POST", /^\/api\/feeds$/],
  ["POST", /^\/api\/feeds\/(refresh|opml)$/],
  ["PATCH", /^\/api\/feeds\/[^/]+$/],
  ["DELETE", /^\/api\/feeds\/[^/]+$/],
  ["POST", /^\/api\/feeds\/[^/]+\/refresh$/],
  ["POST", /^\/api\/inbox\/[^/]+\/clip$/],
  // nothing is sent into the trial's inbox from elsewhere (think inbox add, add_to_inbox)
  ["POST", /^\/api\/inbox\/articles$/],
];

/** a service the trial does not have: the routes above never reach it, so a call is a bug, never a visitor's doing */
class NotInTrial extends Error {}
const absent = (name: string) => new Proxy({}, { get: () => () => { throw new NotInTrial(`${name} is not in the trial`); } }) as never;


/** the path as the router reads it (it decodes %-escapes), so a spelling cannot slip past the list above */
function decodedPath(url: string): string {
  const path = new URL(url).pathname;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function createTrialApp(trialDb: TrialDatabase, options: TrialAppOptions = {}): Hono<AppEnv> {
  const db = trialDb as unknown as Database.Database;
  const now = options.now ?? Date.now;
  const newId = options.newId ?? (() => crypto.randomUUID());

  const uow = createSqliteUnitOfWork(db);
  const spaces = createSqliteSpaceRepository(db);
  const elements = createSqliteElementRepository(db);
  const groups = createSqliteGroupRepository(db);
  const highlights = createSqliteHighlightRepository(db);
  const naming = createHighlightNaming(createSqliteHighlightDocReader(db));
  const relations = createRelationsReader(db);
  const feedFile = readNowAndThen(options.feeds ?? siteFeeds(), now);
  const articleStores = createSqliteArticleStores(db, { history: false });
  const inboxRepo = createSqliteInboxRepository(db);
  const reading = createReadingService({
    uow, folders: createSqliteFolderRepository(db), articles: articleStores.articles, inbox: articleStores.inbox, entries: inboxRepo,
    pageReader: trialPageReader, pageClipper: createTrialPageClipper(feedFile), htmlCleaner: absent("htmlCleaner"),
    anyArticles: articleStores.any,
    now, newId,
  });
  // the pictures and the e-books (2026-12-19): kept in IndexedDB beside the database, under a limit of their own
  const store = options.files;
  const filesLimit = options.filesLimitBytes ?? FILES_LIMIT_BYTES;
  const addFile = db.prepare(`INSERT INTO files (id, width, height, bytes, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)`);
  const roomFor = async (bytes: number) => { if ((await store!.usedBytes()) + bytes > filesLimit) throw new FilesFull(); };
  /** an upload made a picture (display and thumb) and kept; UnreadableImage when it is not one */
  async function saveImage(upload: Blob): Promise<FileRow> {
    if (!store || !options.images) throw new UnreadableImage("the trial keeps no files here");
    const image = await options.images(upload);
    await roomFor(image.display.byteLength + image.thumb.byteLength);
    const id = newFileId();
    await store.put(`${id}.display`, { bytes: image.display, type: image.type });
    await store.put(`${id}.thumb`, { bytes: image.thumb, type: image.type });
    addFile.run(id, image.width, image.height, image.display.byteLength, image.sha256, now());
    return { id, width: image.width, height: image.height, bytes: image.display.byteLength, sha256: image.sha256 };
  }
  const covers: CoverImages = {
    async save(bytes) {
      try {
        return (await saveImage(new Blob([bytes as BlobPart]))).id;
      } catch (err) {
        if (err instanceof UnreadableImage) return undefined;
        throw err;
      }
    },
  };
  const bookKey = (id: string, format: string) => `${BOOK_KEY}${id}.${format}`;
  const ebookFiles: EbookFiles = {
    async save(id, format, data) {
      if (!store) throw new Error("the trial keeps no files here");
      await roomFor(data.byteLength);
      await store.put(bookKey(id, format), { bytes: data, type: format === "pdf" ? "application/pdf" : "application/epub+zip" });
    },
    size: async (id, format) => (await store?.get(bookKey(id, format)))?.bytes.byteLength,
    read: (id, format, range) => new ReadableStream<Uint8Array>({
      async start(controller) {
        const file = await store?.get(bookKey(id, format));
        if (file) controller.enqueue(range ? file.bytes.subarray(range.start, range.end + 1) : file.bytes);
        controller.close();
      },
    }),
    bytes: async (id, format) => (await store?.get(bookKey(id, format)))?.bytes,
  };
  const ebookRepo = createSqliteEbookRepository(db);
  const bookRepo = createSqliteBookRepository(db);
  const ebooks = createEbookService({ uow, books: ebookRepo, files: ebookFiles, covers, now, newId });
  const feedRepo = createSqliteFeedRepository(db);
  const folderRepo = createSqliteFolderRepository(db);
  const feedGroupRepo = createSqliteFeedGroupRepository(db);
  const todoRepo = createSqliteTodoRepository(db);
  const libraryRepo = createSqliteLibraryRepository(db);
  const docs = createSqliteHighlightDocReader(db);
  // 匯出所有資料 (2026-12-19): the server's export, packed by the trial's own zip (no Node zlib in the Service Worker)
  const exports = createExportService({
    spaces, groups, elements, folders: folderRepo, articles: articleStores.articles, highlights, docs,
    ebooks: ebookRepo, books: bookRepo,
    feeds: feedRepo, feedGroups: feedGroupRepo, todos: todoRepo, inbox: inboxRepo, library: libraryRepo, now,
  });
  const services = {
    spaces: createSpaceService({ uow, spaces, elements, groups, now, newId }),
    canvas: createCanvasService({
      uow, spaces, elements, now, newId, isArticle: (id) => articleStores.articles.get(id) !== undefined,
      quoteSources: (ids) => new Map([...highlights.getMany(ids)].map(([id, h]) => [id, naming.source(h)])),
    }),
    groups: createGroupService({ uow, groups, spaces, now, newId }),
    reading,
    feeds: createFeedService({
      uow, feeds: feedRepo, groups: createSqliteFeedGroupRepository(db), inbox: inboxRepo,
      reader: createTrialFeedReader(feedFile), reading, held: articleStores.inbox, now, newId,
    }),
    todos: createTodoService({ uow, todos: todoRepo, now, newId, isArticle: (id) => reading.readArticle(id) !== undefined }),
    library: createLibraryService({ uow, library: createSqliteLibraryRepository(db), now }),
    highlights: createHighlightService({ uow, highlights, docs: createSqliteHighlightDocReader(db), elements, spaces, articles: articleStores.articles, now, newId }),
    // 垃圾桶 (2026-12-19): with no clock running, what stayed thirty days leaves as the trash is looked at (TrashService
    // drops it first on every read); the trial has no files to sweep
    // the pictures only it used leave with it: their rows go in this request, their bytes once that is saved
    // (dropStrayFiles, trial-db.ts), so a save that fails leaves both
    trash: createTrashService({ uow, trash: createSqliteTrashRepository(db), now, sweep: async () => {
      db.prepare("DELETE FROM file_drops WHERE kind = 'image'").run();
    } }),
    // 書庫 (2026-12-19): the shelf, its kinds, and e-books read in the browser; their words are never read here (that
    // is for the CLI, the connector and 問 AI, none of which the trial has)
    books: ebooks,
    listedBooks: createBookService({
      uow, books: bookRepo, articleExists: (id) => !!articleStores.articles.get(id), covers,
      ebooks: { exists: (id) => !!ebookRepo.get(id), remove: (id, at) => ebookRepo.remove(id, at), upload: (input) => ebooks.upload(input) },
      now, newId,
    }),
    bookCategories: createBookCategoryService({ uow, categories: createSqliteBookCategoryRepository(db), newId }),
    bookReading: { text: async () => { throw new DomainError("no_book_file"); } },
    translations: absent("translations"),
    transcriptions: absent("transcriptions"),
  };
  const fileMeta = db.prepare<[string], FileRow>("SELECT id, width, height, bytes, sha256 FROM files WHERE id = ?");
  const fileFiles = {
    meta: (id: string) => (store && isFileId(id) ? fileMeta.get(id) : undefined),
    read: async (id: string, variant: string) => (store && isFileId(id) ? (await store.get(`${id}.${variant}`))?.bytes : undefined),
    save: async () => { throw new Error("the trial saves its files through POST /api/files"); },
  };
  // the routes take the server's AppDeps; they use only these parts of it for what the trial mounts
  const deps = {
    services, relations, search: createSearcher(db, relations), cards: createCardWall(db, relations), files: fileFiles, now,
    config: {}, sessions: { current: () => 1 },
  } as unknown as AppDeps;

  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    await next();
    try {
      c.res.headers.set("X-Content-Type-Options", "nosniff");
    } catch {
      c.res = new Response(c.res.body, c.res);
      c.res.headers.set("X-Content-Type-Options", "nosniff");
    }
  });
  app.use("/api/*", sameOriginWrites);
  // whoever has the browser owns what is in it: there is no login, and nobody else can reach it
  app.use("*", async (c, next) => {
    c.set("owner", true);
    c.set("session", true);
    await next();
  });
  app.use("/api/*", async (c, next) => {
    const path = decodedPath(c.req.url);
    if (NOT_IN_TRIAL.some(([method, re]) => (method === "*" || method === c.req.method) && re.test(path))) return c.json({ error: "not_found" }, 404);
    // HTML articles (the daily news) are made by the CLI, and need the server's cleaner
    if (c.req.method === "POST" && path === "/api/articles") {
      const body = await c.req.raw.clone().json().catch(() => undefined) as { format?: unknown } | undefined;
      if (body?.format === "html") return c.json({ error: "not_found" }, 404);
    }
    await next();
  });

  // the fixed feeds are subscribed to (again after 清空重來) and brought up to date as the inbox is looked at
  let looked = -Infinity;
  const bringFeedsIn = async () => {
    if (now() - looked < FEED_LOOK_MS) return;
    looked = now();
    const file = await feedFile().catch(() => undefined);
    if (!file) return;
    let behind = false;
    for (const source of TRIAL_FEEDS) {
      const feed = feedRepo.findByUrl(source.url) ?? (await services.feeds.subscribe(source.url).catch(() => undefined))?.feed;
      // a feed the file has, read from an older file (reading the same file again would only write when it was looked at)
      if (feed && file.feeds.some((f) => f.url === source.url && f.fetchedAt) && inboxRepo.fetchState(feed.id).etag !== file.version) behind = true;
    }
    if (behind) await services.feeds.refreshAll();
  };
  app.get("/api/feeds", async (_, next) => { await bringFeedsIn(); await next(); });
  // the trial has no clock of its own running: what stayed thirty days leaves as the inbox is opened
  app.get("/api/inbox", async (_, next) => { await bringFeedsIn(); services.feeds.expireInbox(); await next(); });
  app.get("/api/feed-groups", (c) => c.json([]));

  app.get("/api/auth/me", (c) => c.json({ owner: true, admin: false, trial: true }));
  app.route("/api/elements", relationRoutes(deps));
  app.route("/api/search", searchRoutes(deps));
  app.route("/api/cards", cardRoutes(deps));
  app.route("/api/trash", trashRoutes(deps));
  // what the export packs: the pictures and the e-books (the trial has no videos, pages nor PDF articles)
  const exportFiles: ExportFiles = {
    image: async (id) => fileFiles.read(id, "display"), videoExt: () => undefined, video: async () => undefined, pageInfo: () => undefined,
    page: async () => undefined, pdf: async () => undefined,
    async ebook(id) {
      const book = ebookRepo.get(id);
      const bytes = book && (await ebookFiles.bytes(id, book.format));
      return bytes && (async function* () { yield bytes; })();
    },
  };
  if (store && options.images) {
    app.post("/api/files", async (c) => {
      if (!(c.req.header("content-type") ?? "").startsWith("image/")) return c.json({ error: "unsupported_image" }, 415);
      const upload = await c.req.blob();
      if (upload.size > MAX_UPLOAD_BYTES) return c.json({ error: "payload_too_large" }, 413);
      try {
        return c.json(await saveImage(upload), 201);
      } catch (err) {
        if (err instanceof UnreadableImage) return c.json({ error: "unsupported_image" }, 415);
        throw err;
      }
    });
    app.get("/api/files/:id/:variant", async (c) => {
      const id = c.req.param("id");
      const variant = c.req.param("variant");
      const meta = VARIANTS.has(variant) ? fileFiles.meta(id) : undefined;
      const file = meta && (await store.get(`${id}.${variant}`));
      if (!file) return c.json({ error: "not_found" }, 404);
      return new Response(file.bytes as BodyInit, {
        headers: { "Content-Type": file.type, "Cache-Control": "private, max-age=3600", ETag: `"${meta.sha256}-${variant}"`, "X-Content-Type-Options": "nosniff" },
      });
    });
  }
  app.get("/api/export/status", (c) => { c.header("Cache-Control", "no-store"); return c.json({ busy: exports.busy() }); });
  app.get("/api/export", async (c) => {
    if (exports.busy()) return c.json({ error: "export_busy" }, 409);
    const at = now();
    const zip = new MemoryZip(at);
    await exports.write(zip, exportFiles, { at, site: new URL(c.req.url).origin });
    return new Response(zip.bytes() as BodyInit, {
      headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${exports.fileName(at)}"`, "Cache-Control": "no-store" },
    });
  });
  app.route("/api/spaces", spaceRoutes(deps));
  app.route("/api/groups", groupRoutes(deps));
  app.route("/api/folders", folderRoutes(deps));
  app.route("/api/articles", articleRoutes(deps));
  app.route("/api/library", libraryRoutes(deps));
  app.route("/api/highlights", highlightRoutes(deps));
  app.route("/api/spaces", elementRoutes(deps));
  app.route("/api/spaces", spaceHighlightRoutes(deps));
  app.route("/api/articles", articleHighlightRoutes(deps));
  if (store && options.images) {
    app.route("/api/listed-books", bookRoutes(deps));
    app.route("/api/book-categories", bookCategoryRoutes(deps));
    app.route("/api/books", ebookRoutes(deps));
  }
  app.route("/api/feeds", feedRoutes(deps));
  app.route("/api/inbox", inboxRoutes(deps));
  app.route("/api/todos", todoRoutes(deps));

  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((err, c) => {
    // should a route reach what the trial does not have, it is a path the site does not have
    if (err instanceof NotInTrial) return c.json({ error: "not_found" }, 404);
    if (err instanceof FilesFull) return c.json({ error: "quota_exceeded" }, 413);
    console.error(err);
    return c.json({ error: "internal" }, 500);
  });
  return app;
}
