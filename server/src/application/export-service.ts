import { excalidrawFile, exportElements, type HighlightRecord } from "@think/shared";
import type {
  ArticleRepository, BookRepository, EbookRepository, ElementRepository, FeedGroupRepository, FeedRepository, FolderRepository,
  HighlightDocReader, HighlightRepository, InboxRepository, LibraryRepository, SpaceGroupRepository, SpaceRepository, TodoRepository,
} from "../domain/repositories";
import { DomainError } from "../domain/errors";
import { withExportedFiles, articleMarkdown, relativePath, exportFileName, feedsOpml, highlightsMarkdown, todosMarkdown, looseCardsMarkdown, mindMapMarkdown, loopDiagramMarkdown, PathBook, readme } from "../domain/export";
import type { Chunks, ExportFiles, ZipSink } from "./export";

/**
 * 匯出所有資料 (docs/superpowers/specs/2026-11-18-data-export-design.md): everything the account holds, written into a
 * zip as files other tools open, and data.json with all of it. Deleted things, logins, tokens, keys, 白板 AI's
 * conversations and settings are left out. One export at a time; reading is the repositories', packing the sink's.
 */
/** base64 with what browsers have too (the trial runs this in its Service Worker, which has no Buffer) */
function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export interface ExportService {
  /** the zip's file name, for an export asked for at `at` */
  fileName(at: number): string;
  busy(): boolean;
  /**
   * writes everything into the sink, then finishes it; DomainError("export_busy") while another one runs. at: when it
   * was asked for (the zip's name and folder); site: the address it was asked on (the Excalidraw files' source)
   */
  write(sink: ZipSink, files: ExportFiles, o: { at: number; site: string }): Promise<void>;
}

export function createExportService(deps: {
  spaces: SpaceRepository; groups: SpaceGroupRepository; elements: ElementRepository;
  folders: FolderRepository; articles: ArticleRepository;
  highlights: HighlightRepository; docs: HighlightDocReader;
  ebooks: EbookRepository; books: BookRepository;
  feeds: FeedRepository; feedGroups: FeedGroupRepository; todos: TodoRepository; inbox: InboxRepository; library: LibraryRepository;
  now: () => number;
}): ExportService {
  let running = false;

  async function write(sink: ZipSink, files: ExportFiles, { at: now, site }: { at: number; site: string }) {
    const root = exportFileName(now).replace(/\.zip$/, "");
    const paths = new PathBook();
    const put = (path: string, text: string | Iterable<string>) => sink.addText(`${root}/${path}`, text);
    /** a file streamed in; one that cannot be read (or only partly) is named in the README */
    const putFile = async (path: string, chunks: Chunks | undefined) => {
      if (!chunks) missing.push(path);
      else if (!(await sink.addFile(`${root}/${path}`, chunks))) missing.push(`${path}（只匯出了一部分）`);
    };

    // where every article and space goes, first: articles link to each other and to spaces
    const folders = deps.folders.list();
    const folderDir = new Map<string, string>();
    const uncategorized = paths.take("文章", "未分類", "");
    const dirOf = (id: string, seen = new Set<string>()): string => {
      const known = folderDir.get(id);
      if (known) return known;
      const folder = folders.find((f) => f.id === id);
      if (!folder || seen.has(id)) return uncategorized;
      seen.add(id);
      const parent = folder.parentId ? dirOf(folder.parentId, seen) : "文章";
      const dir = paths.take(parent, folder.name, "");
      folderDir.set(id, dir);
      return dir;
    };
    // top folders in the owner's order, then the rest by name (FolderRepository.list)
    for (const f of [...folders].sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity))) dirOf(f.id);

    const articleList = deps.articles.list({}).sort((a, b) => a.createdAt - b.createdAt);
    const docPath = new Map<string, string>();
    const missing: string[] = [];
    for (const a of articleList) {
      docPath.set(a.id, paths.take(a.folderId ? dirOf(a.folderId) : uncategorized, a.title, a.format === "html" ? ".html" : a.format === "pdf" ? ".pdf" : ".md"));
    }
    const spaces = deps.spaces.list().reverse();
    // a mind map and a causal loop diagram are markdown files (Mermaid, and an outline or the variables); a free board an Excalidraw drawing
    for (const s of spaces) docPath.set(s.id, paths.take("白板", s.name, s.kind ? ".md" : ".excalidraw"));
    // the images and videos used, each put in 檔案/ once; those that cannot be read are named in the README
    const images = new Set<string>();
    const videos = new Set<string>();
    // 互動頁 used, by id: where each goes in 互動頁/ (by its name)
    const pages = new Map<string, string>();
    const pagePath = (id: string) => {
      const known = pages.get(id);
      if (known) return known;
      const info = files.pageInfo(id);
      if (!info) return undefined;
      const path = paths.take("互動頁", info.title, ".html");
      pages.set(id, path);
      return path;
    };
    const imagePath = (id: string) => `檔案/${id}.webp`;
    const links = {
      files(kind: "image" | "video" | "page", id: string) {
        if (kind === "image") { images.add(id); return imagePath(id); }
        if (kind === "page") return pagePath(id);
        const ext = files.videoExt(id);
        if (!ext) return undefined;
        videos.add(id);
        return `檔案/${id}.${ext}`;
      },
      docs: (id: string) => docPath.get(id),
    };


    const articles = [];
    for (const item of articleList) {
      const article = deps.articles.get(item.id);
      if (!article) continue;
      articles.push(article);
      const path = docPath.get(article.id)!;
      // a PDF article is its PDF (its words are in data.json)
      if (article.format === "pdf") {
        await putFile(path, article.pdfId ? await quietly(() => files.pdf(article.pdfId!)) : undefined);
        continue;
      }
      await put(path, article.format === "html"
        ? `<!doctype html>\n<html lang="zh-Hant"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'"><title>${escapeHtml(article.title)}</title></head><body>\n${withExportedFiles(article.body, path, links)}\n</body></html>\n`
        : articleMarkdown(article, path, links));
    }

    const spaceNames = new Map(spaces.map((s) => [s.id, s.name]));
    const articleTitles = new Map(articleList.map((a) => [a.id, a.title]));
    const elements = [];
    for (const space of spaces) {
      const live = deps.elements.listInSpace(space.id);
      elements.push(...live);
      if (space.kind === "mindmap") {
        if (space.coverFileId) images.add(space.coverFileId);
        const path = docPath.get(space.id)!;
        await put(path, mindMapMarkdown(space.name, live, path, links));
        continue;
      }
      if (space.kind === "loops") {
        if (space.coverFileId) images.add(space.coverFileId);
        const path = docPath.get(space.id)!;
        await put(path, loopDiagramMarkdown(space.name, live, path, links));
        continue;
      }
      // an image is drawn from the file inside the .excalidraw itself, up to EMBED_MAX_BYTES a space (every image
      // is in 檔案/ too)
      const shown = new Map<string, { mimeType: string; dataURL: string }>();
      let embedded = 0;
      for (const el of live) {
        const fileId = el.kind === "image" ? (el.data as { fileId?: unknown }).fileId : undefined;
        if (typeof fileId !== "string" || shown.has(fileId)) continue;
        images.add(fileId);
        const bytes = await files.image(fileId);
        if (!bytes || embedded + bytes.length > EMBED_MAX_BYTES) continue;
        embedded += bytes.length;
        shown.set(fileId, { mimeType: "image/webp", dataURL: `data:image/webp;base64,${base64(bytes)}` });
      }
      if (space.coverFileId) images.add(space.coverFileId);
      const path = docPath.get(space.id)!;
      let text: string;
      try {
        text = excalidrawFile(exportElements(live, {
          boardName: (id) => spaceNames.get(id), image: (id) => shown.get(id),
          page: (id) => (to => to && relativePath(path, to))(links.files("page", id)),
          article: (id) => {
            const title = articleTitles.get(id);
            const to = docPath.get(id);
            return title !== undefined && to ? { title, path: relativePath(path, to) } : undefined;
          },
        }), site);
      } catch (err) {
        console.error(`export: space ${space.id}`, err);
        missing.push(path);
        continue;
      }
      await put(path, text);
    }

    // the cards in no board (made from an article's [[): the box's stickies with no copy in a board
    const box = deps.spaces.cardBox();
    const placed = new Set(elements.flatMap((e) => e.cardId ? [e.cardId] : []));
    const cards = box ? deps.elements.listInSpace(box.id).filter((e) => e.kind === "sticky") : [];
    const loose = cards.filter((e) => !e.cardId || !placed.has(e.cardId));
    if (loose.length) {
      const path = paths.take("卡片", "沒放進白板", ".md");
      await put(path, looseCardsMarkdown(loose, path, links));
    }

    // highlights: one file a book or article, those typed by hand together
    const highlights = deps.highlights.recent(Number.MAX_SAFE_INTEGER).reverse();
    const byDoc = new Map<string, { title: string; list: HighlightRecord[] }>();
    const typed: HighlightRecord[] = [];
    for (const h of highlights) {
      if (!h.doc) { typed.push(h); continue; }
      const entry = byDoc.get(h.doc.id) ?? { title: deps.docs.find(h.doc)?.title ?? "已刪除", list: [] };
      entry.list.push(h);
      byDoc.set(h.doc.id, entry);
    }
    const typedPath = paths.take("畫線", "手動畫線", ".md");
    if (typed.length) await put(typedPath, highlightsMarkdown("手動畫線", typed));
    for (const { title, list } of byDoc.values()) await put(paths.take("畫線", title, ".md"), highlightsMarkdown(title, list));

    const ebooks = deps.ebooks.list();
    const books = deps.books.list();
    const ebookPath = new Map(ebooks.map((e) => [e.id, paths.take("書", e.title, `.${e.format}`)]));
    for (const e of ebooks) if (e.coverFileId) images.add(e.coverFileId);
    for (const b of books) if (b.coverFileId) images.add(b.coverFileId);
    await put("書/books.json", JSON.stringify(books.map((b) => {
      const ebook = b.bookId ? ebooks.find((e) => e.id === b.bookId) : undefined;
      const cover = b.coverFileId ?? ebook?.coverFileId;
      return {
        ...b, ...(cover ? { cover: imagePath(cover) } : {}),
        ...(ebook ? { ebook: { title: ebook.title, author: ebook.author, format: ebook.format, progress: ebook.progress, file: ebookPath.get(ebook.id) } } : {}),
      };
    }), null, 2));

    for (const e of ebooks) await putFile(ebookPath.get(e.id)!, await quietly(() => files.ebook(e.id)));
    for (const [id, path] of pages) {
      const bytes = await quietly(() => files.page(id));
      await putFile(path, bytes && once(bytes));
    }
    for (const id of videos) await putFile(`檔案/${id}.${files.videoExt(id)}`, await quietly(() => files.video(id)));
    for (const id of images) {
      const bytes = await quietly(() => files.image(id));
      await putFile(imagePath(id), bytes && once(bytes));
    }

    const feeds = deps.feeds.list();
    const feedGroups = deps.feedGroups.list();
    await put("訂閱/feeds.opml", feedsOpml(feeds, feedGroups, now));
    const todos = deps.todos.all();
    if (todos.length) await put("待辦.md", todosMarkdown(todos));
    const library = deps.library.get();
    await put("素材庫/library.excalidrawlib", JSON.stringify({ type: "excalidrawlib", version: 2, source: site, libraryItems: library.items }));

    // written a record at a time: a large account's would be too long for one string
    await put("data.json", jsonParts({
      exportedAt: new Date(now).toISOString(), format: 1,
      spaces, groups: deps.groups.list(), elements, cards, folders, articles, highlights,
      // (the conversation of 問 AI one is worked on in is not in the export)
      books, ebooks, feeds, feedGroups, todos: todos.map(({ threadId: _, ...todo }) => todo), inbox: deps.inbox.everything(), library,
      htmlPages: [...pages.keys()].map((id) => ({ id, ...files.pageInfo(id)! })),
    }));
    await put("README.md", readme(now, missing));
    await sink.finish();
  }

  return {
    fileName: (at) => exportFileName(at),
    busy: () => running,
    async write(sink, files, o) {
      if (running) throw new DomainError("export_busy");
      running = true;
      try {
        await write(sink, files, o);
      } finally {
        running = false;
      }
    },
  };
}

/** how many image bytes a space's .excalidraw carries inside it at most (the rest are only in 檔案/) */
const EMBED_MAX_BYTES = 100_000_000;

async function* once(bytes: Uint8Array) {
  yield bytes;
}

/** a file read that failed (a disk error, R2 unreachable) is a file not there: it goes into the README */
async function quietly<T>(read: () => Promise<T | undefined>): Promise<T | undefined> {
  try {
    return await read();
  } catch (err) {
    console.error("export: reading a file", err);
    return undefined;
  }
}

/** an object's JSON, its top-level arrays an item at a time */
function* jsonParts(data: Record<string, unknown>): Generator<string> {
  yield "{";
  let first = true;
  for (const [key, value] of Object.entries(data)) {
    yield `${first ? "" : ","}${JSON.stringify(key)}:`;
    first = false;
    if (!Array.isArray(value)) {
      yield JSON.stringify(value) ?? "null";
      continue;
    }
    yield "[";
    for (let i = 0; i < value.length; i++) yield `${i ? "," : ""}${JSON.stringify(value[i]) ?? "null"}`;
    yield "]";
  }
  yield "}";
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
