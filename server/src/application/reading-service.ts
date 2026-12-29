import type { ArticleImportResult, ArticleListItem, ArticleSaveResult, ArticleVersionCause, ClipNote, FolderColor, FolderIconName, PdfPlace } from "@think/shared";
import { editArticle, holdArticle, inInbox, keepArticle, unskipHeld, type InboxPlace, fitsArticleBody, moveArticle, setArticleAudio, setArticleSource, newArticle, setArticlePublication, type Article, type CleanHtml, type NewArticle } from "../domain/article";
import { DomainError } from "../domain/errors";
import { colorFolder, iconFolder, moveFolder, newFolder, nextTopPosition, orderTopFolders, renameFolder, type Folder } from "../domain/folder";
import type { AnyArticleRepository, ArticleRepository, FolderRepository, InboxArticleRepository, InboxRepository } from "../domain/repositories";
import type { UnitOfWork } from "./unit-of-work";

/** the folder and every folder below it, each before the ones inside it */
function folderAndBelow(id: string, all: Folder[]): string[] {
  const ids = [id];
  for (let i = 0; i < ids.length; i++) for (const f of all) if (f.parentId === ids[i] && !ids.includes(f.id)) ids.push(f.id);
  return ids;
}
import { ImportError, pageAddress, type PageClipper, type PageReader } from "./page-reader";
import type { HtmlCleaner } from "./html-cleaner";

/** a page sent from the browser extension: the tab's address and title, and its HTML (or the part selected) */
/** inbox: it goes into the inbox (not 文件), whatever folder it names */
interface ClipArticleInput { url: string; title?: string; html: string; selection?: boolean; folderId?: string; inbox?: InboxPlace }

/** a podcast episode from a feed: its notes as HTML, and its transcript as markdown when there is one */
interface EpisodeInput { url: string; title: string; notesHtml?: string; audioUrl: string; transcript?: string; folderId?: string; inbox?: InboxPlace }

/** parentId null: to the top */
/** color null: none again */
interface FolderPatch { name?: string; parentId?: string | null; color?: FolderColor | null; icon?: FolderIconName | null }

/** base is required with title or body; folderId alone moves it (null: to 未分類) without a version check */
interface ArticlePatch {
  /** html: an HTML article's new page (cleanHtml); body: a markdown article's */
  base?: number; title?: string; body?: string; html?: CleanHtml; folderId?: string | null; audioUrl?: string | null;
  /** its date and summary on the blog; null: none. Not an edit */
  publishedOn?: string | null; summary?: string | null;
  /** where it came from, without its #; null: none. Another article from the same address: DomainError "already_saved" */
  sourceUrl?: string | null;
  /** who writes its new words (文章的版本歷史 keeps the old ones by it): the owner's editor unless given */
  cause?: ArticleVersionCause;
}

/**
 * Use cases of the reading area: the folder tree and its articles. Only the owner reaches them (the HTTP layer
 * answers everyone else with the same 401).
 * Throws DomainError "folder_not_found" for a missing or deleted folder named as a parent or destination.
 */
export interface ReadingService {
  folders(): Folder[];
  createFolder(name: string, parentId?: string): Folder;
  /** the top folders' new order: exactly the top folders now, each once (else DomainError folder_order_changed) */
  orderFolders(ids: string[]): void;
  /** undefined for a missing folder; throws DomainError("folder_cycle") for a move into itself or below it */
  updateFolder(id: string, patch: FolderPatch): Folder | undefined;
  /**
   * false when missing or already deleted. Without withContents, throws DomainError("folder_not_empty") while anything
   * is in it; with it, its folders go too and every article in them goes to the trash, all at once
   */
  deleteFolder(id: string, withContents?: boolean): boolean;
  /** folderId null: 未分類 only; undefined: every article */
  listArticles(folderId?: string | null): ArticleListItem[];
  getArticle(id: string): Article | undefined;
  /** the owner's article of 文件, with where it was last played; undefined for one missing, deleted or in the inbox */
  readArticle(id: string): Article | undefined;
  /** with html (cleanHtml), an HTML article: only read */
  createArticle(input: NewArticle): Article;
  /**
   * an HTML page as an HTML article keeps it: cleaned in a worker. Throws ImportError("too_large") for one that takes
   * too long to clean or is still too long once cleaned
   */
  cleanHtml(html: string): Promise<CleanHtml>;
  /**
   * fetches a web page and saves its readable text as an article in a folder (undefined: 未分類). An address saved
   * before (also as where a redirect ended) returns that article instead. Throws ImportError, or DomainError
   * "folder_not_found" before anything is fetched. With `inbox`, the article goes into the inbox instead (the folder is
   * not looked at). An address found skipped in the inbox comes back to it, its thirty days from now. A page that
   * names itself nothing is named `title` (an entry's, say), else its address
   */
  importArticle(url: string, folderId?: string, inbox?: InboxPlace, title?: string): Promise<ArticleImportResult>;
  /**
   * saves a page the browser has drawn (the web clipper) as an article in 未分類, named by the page, else the tab,
   * else its address. An address saved before, by either way, returns that article instead. Throws ImportError.
   */
  clipArticle(input: ClipArticleInput): Promise<ArticleImportResult>;
  /**
   * saves a podcast episode as an article: its notes (as the web clipper keeps a selection) and its transcript, with
   * its audio. An address saved before returns that article instead. Throws ImportError.
   */
  saveEpisode(input: EpisodeInput): Promise<ArticleImportResult>;
  /** undefined for a missing article; a conflict writes nothing, not even the move */
  updateArticle(id: string, patch: ArticlePatch): ArticleSaveResult | undefined;
  /** false when missing or already deleted */
  deleteArticle(id: string): boolean;
  /**
   * a new article held in the inbox (not in 文件): nothing but the inbox finds it until it is kept. Its folder, if
   * given, is not its own there
   */
  addToInbox(input: NewArticle & InboxPlace): Article;
  /**
   * content sent to the inbox (think inbox add, add_to_inbox): a new article held there, or, sent with the key of one
   * still in the inbox, that one's content replaced (an edit: its version bumped, a translation of it then fails) and
   * its thirty days from now. DomainError "already_saved" (elementId: that article) for an address another article
   * was saved from, "invalid_source_url"
   */
  sendToInbox(input: NewArticle & InboxPlace): { replaced: boolean; article: Article };
  /** an article still in the inbox (also a skipped one); undefined for any other */
  getInboxArticle(id: string): Article | undefined;
  /**
   * an inbox article kept in 文件, in a folder (null: 未分類); from then on it is searched, mentions and is read like
   * any article. Not an edit (its version stays). Undefined when no article in the inbox has the id; DomainError
   * "folder_not_found"
   */
  keepArticle(id: string, folderId: string | null): Article | undefined;
  /**
   * remembers where its video or audio was stopped (0: from the start), for any device; no version check, the last
   * one sent wins. False for a missing or deleted article
   */
  recordPlayed(id: string, seconds: number): boolean;
  /** where the owner left a PDF article, for any device; the last one sent wins. False for any other article */
  recordPdfPlace(id: string, place: PdfPlace): boolean;
  /**
   * what clipping its page noticed (ArticleRecord.clipNote) is put away, for an article in 文件 or the inbox alike. Not
   * an edit; false when it had none, or is gone
   */
  dismissClipNote(id: string): boolean;
}

export function createReadingService(deps: {
  uow: UnitOfWork;
  folders: FolderRepository;
  articles: ArticleRepository;
  /** the articles still in the inbox */
  inbox: InboxArticleRepository;
  /** the feed entries an article came from: skipped ones come back with it */
  entries: Pick<InboxRepository, "entriesOf" | "setState">;
  pageReader: PageReader;
  pageClipper: PageClipper;
  now: () => number;
  newId: () => string;
  htmlCleaner: HtmlCleaner;
  /** any article, in 文件 or the inbox: what clipping noticed is put away there */
  anyArticles: Pick<AnyArticleRepository, "dismissClipNote">;
}): ReadingService {
  const { uow, folders, articles, pageReader, pageClipper } = deps;
  /** saves the page as a new article, unless the address was saved meanwhile (or before, by a redirect) */
  const savePage = (page: { url: string; title: string; markdown: string; audioUrl?: string; note?: ClipNote }, folderId?: string, inbox?: InboxPlace): ArticleImportResult => {
    if (!fitsArticleBody(page.markdown)) throw new ImportError("too_large");
    return uow.run(() => {
      const known = savedFrom(page.url);
      if (known) return { existing: true, article: known };
      if (!inbox) requireFolder(folderId);
      const now = deps.now();
      const article = {
        ...newArticle(deps.newId(), {
          title: page.title, body: page.markdown, sourceUrl: page.url, ...(folderId ? { folderId } : {}),
          ...(page.audioUrl ? { audioUrl: page.audioUrl } : {}),
        }, now),
        ...(page.note ? { clipNote: page.note } : {}),
      };
      if (!inbox) {
        articles.add(article);
        return { existing: false, article };
      }
      const held = holdArticle(article, inbox, now);
      deps.inbox.add(held);
      return { existing: false, article: held };
    });
  };
  /**
   * the article already saved from this address, in 文件 or in the inbox: an address is saved once. One skipped in
   * the inbox (not yet deleted) is brought back, its thirty days from now
   */
  const savedFrom = (url: string) => {
    const known = articles.findBySourceUrl(url);
    if (!known || !inInbox(known) || known.inboxSkippedAt === undefined) return known;
    const now = deps.now();
    const back = unskipHeld(known, now);
    deps.inbox.save(back);
    for (const entry of deps.entries.entriesOf(known.id)) if (entry.state === "skipped") deps.entries.setState(entry.id, "new", now);
    return back;
  };
  const requireFolder = (id: string | null | undefined) => {
    if (id && !folders.get(id)) throw new DomainError("folder_not_found");
  };

  return {
    folders: () => folders.list(),

    createFolder(name, parentId) {
      const id = deps.newId();
      const now = deps.now();
      return uow.run(() => {
        requireFolder(parentId);
        const folder = newFolder(id, name, parentId, now, parentId ? undefined : nextTopPosition(folders.list()));
        folders.add(folder);
        return folder;
      });
    },

    orderFolders(ids) {
      uow.run(() => {
        for (const f of orderTopFolders(folders.list().filter((f) => !f.parentId), ids)) folders.save(f);
      });
    },

    updateFolder(id, patch) {
      const now = deps.now();
      return uow.run(() => {
        let folder = folders.get(id);
        if (!folder) return undefined;
        if (patch.name !== undefined) folder = renameFolder(folder, patch.name, now);
        if (patch.color !== undefined) folder = colorFolder(folder, patch.color, now);
        if (patch.icon !== undefined) folder = iconFolder(folder, patch.icon, now);
        if (patch.parentId !== undefined) {
          requireFolder(patch.parentId);
          const all = folders.list();
          folder = moveFolder(folder, patch.parentId, new Map(all.map((f) => [f.id, f])), now, nextTopPosition(all));
        }
        folders.save(folder);
        return folder;
      });
    },

    deleteFolder(id, withContents = false) {
      const now = deps.now();
      return uow.run(() => {
        if (!folders.get(id)) return false;
        if (!withContents) {
          if (folders.hasContents(id)) throw new DomainError("folder_not_empty");
          return folders.remove(id, now);
        }
        const going = folderAndBelow(id, folders.list());
        for (const folderId of going) for (const a of articles.list({ folderId })) articles.remove(a.id, now);
        // the deepest first, so no live folder is ever left inside a deleted one
        for (const folderId of [...going].reverse()) folders.remove(folderId, now);
        return true;
      });
    },

    listArticles: (folderId) => articles.list({ folderId }),
    getArticle: (id) => articles.get(id),

    readArticle: (id) => articles.get(id),

    createArticle(input) {
      const article = newArticle(deps.newId(), input, deps.now());
      return uow.run(() => {
        requireFolder(input.folderId);
        articles.add(article);
        return article;
      });
    },

    async cleanHtml(html) {
      const clean = await deps.htmlCleaner.clean(html);
      if (!fitsArticleBody(clean.html)) throw new ImportError("too_large");
      return clean;
    },

    async importArticle(url, folderId, inbox, title) {
      const address = pageAddress(url);
      if (!address || address.length > 2000) throw new ImportError("invalid_url");
      if (!inbox) requireFolder(folderId);
      const saved = uow.run(() => savedFrom(address));
      if (saved) return { existing: true, article: saved };
      // the page may have moved to an address saved before; the folder may have gone while it was fetched
      const page = await pageReader.read(address);
      return savePage({ ...page, title: page.title.trim() || title?.trim() || page.url }, folderId, inbox);
    },

    async clipArticle(input) {
      const address = pageAddress(input.url);
      if (!address || address.length > 2000) throw new ImportError("invalid_url");
      if (!input.inbox) requireFolder(input.folderId);
      const saved = uow.run(() => savedFrom(address));
      if (saved) return { existing: true, article: saved };
      const selection = input.selection ?? false;
      const page = await pageClipper.clip({ url: address, html: input.html, selection });
      const title = page.title.trim() || input.title?.trim() || address;
      return savePage({ url: address, title, markdown: page.markdown, ...(page.note ? { note: page.note } : {}) }, input.folderId, input.inbox);
    },

    async saveEpisode(input) {
      const address = pageAddress(input.url);
      if (!address || address.length > 2000) throw new ImportError("invalid_url");
      if (!input.inbox) requireFolder(input.folderId);
      const saved = uow.run(() => savedFrom(address));
      if (saved) return { existing: true, article: saved };
      let notes = "";
      if (input.notesHtml?.trim()) {
        try {
          notes = (await pageClipper.clip({ url: address, html: input.notesHtml, selection: true })).markdown.trim();
        } catch (err) {
          if (!(err instanceof ImportError && err.code === "no_content")) throw err;
        }
      }
      let markdown = [notes, input.transcript?.trim() ?? ""].filter(Boolean).join("\n\n");
      // a transcript too long to keep: the episode is saved without it, and can be transcribed later
      if (!fitsArticleBody(`${markdown}\n`)) markdown = notes;
      return savePage({ url: address, title: input.title.trim() || address, markdown: markdown && `${markdown}\n`, audioUrl: input.audioUrl }, input.folderId, input.inbox);
    },

    updateArticle(id, patch) {
      const now = deps.now();
      const sourceUrl = patch.sourceUrl === undefined || patch.sourceUrl === null ? patch.sourceUrl : pageAddress(patch.sourceUrl);
      if (sourceUrl === undefined && patch.sourceUrl !== undefined) throw new DomainError("invalid_source_url");
      return uow.run(() => {
        const current = articles.get(id);
        if (!current) return undefined;
        if (sourceUrl) {
          // an address is saved once: importing or clipping it again finds this article
          const known = articles.findBySourceUrl(sourceUrl);
          if (known && known.id !== id) throw new DomainError("already_saved", known.id);
        }
        let result: ArticleSaveResult = { ok: true, article: current };
        if (patch.title !== undefined || patch.body !== undefined || patch.html !== undefined) {
          result = editArticle(current, { title: patch.title, body: patch.body, html: patch.html }, patch.base ?? -1, now);
          if (!result.ok) return result;
        }
        let article = result.article;
        if (patch.folderId !== undefined) {
          requireFolder(patch.folderId);
          article = moveArticle(article, patch.folderId);
        }
        if (patch.audioUrl !== undefined) article = setArticleAudio(article, patch.audioUrl);
        if (patch.publishedOn !== undefined || patch.summary !== undefined) {
          article = setArticlePublication(article, { publishedOn: patch.publishedOn, summary: patch.summary });
        }
        if (sourceUrl !== undefined) article = setArticleSource(article, sourceUrl);
        articles.save(article, patch.cause);
        return { ok: true, article };
      });
    },

    recordPlayed(id, seconds) {
      return uow.run(() => {
        // played in 文件 or in the inbox alike
        if (!articles.get(id) && !deps.inbox.get(id)) return false;
        articles.savePlayed(id, seconds, deps.now());
        return true;
      });
    },

    recordPdfPlace(id, place) {
      return uow.run(() => {
        if (articles.get(id)?.format !== "pdf") return false;
        articles.savePdfPlace(id, place, deps.now());
        return true;
      });
    },
    dismissClipNote: (id) => uow.run(() => deps.anyArticles.dismissClipNote(id)),

    deleteArticle(id) {
      const now = deps.now();
      return uow.run(() => articles.remove(id, now));
    },

    addToInbox(input) {
      const now = deps.now();
      const { source, key, ...rest } = input;
      const article = holdArticle(newArticle(deps.newId(), rest, now), { source, key }, now);
      uow.run(() => deps.inbox.add(article));
      return article;
    },

    sendToInbox(input) {
      const now = deps.now();
      const { source, key, ...rest } = input;
      const sourceUrl = rest.sourceUrl === undefined ? undefined : pageAddress(rest.sourceUrl);
      if (rest.sourceUrl !== undefined && !sourceUrl) throw new DomainError("invalid_source_url");
      if (sourceUrl && !fitsArticleBody(rest.html?.html ?? rest.body)) throw new ImportError("too_large");
      return uow.run(() => {
        const old = key ? deps.inbox.byKey(key) : undefined;
        if (sourceUrl) {
          const known = articles.findBySourceUrl(sourceUrl);
          if (known && known.id !== old?.id) throw new DomainError("already_saved", known.id);
        }
        const fresh = holdArticle(newArticle(deps.newId(), { ...rest, ...(sourceUrl ? { sourceUrl } : {}) }, now), { source, key }, now);
        if (!old) {
          deps.inbox.add(fresh);
          return { replaced: false, article: fresh };
        }
        const article = { ...fresh, id: old.id, createdAt: old.createdAt, version: old.version + 1 };
        deps.inbox.save(article);
        return { replaced: true, article };
      });
    },

    getInboxArticle: (id) => deps.inbox.get(id),

    keepArticle(id, folderId) {
      return uow.run(() => {
        const held = deps.inbox.get(id);
        if (!held) return undefined;
        requireFolder(folderId);
        const kept = keepArticle(held, folderId);
        deps.inbox.keep(kept, deps.now());
        return articles.get(id);
      });
    },
  };
}
