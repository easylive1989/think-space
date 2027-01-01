import { createVideoService, type VideoFiles, type VideoService } from "./application/video-service";
import { createSqliteVideoStore } from "./infrastructure/sqlite/video-store";
import { createHtmlPageService, type HtmlPageFiles, type HtmlPageService } from "./application/html-page-service";
import { createSqliteHtmlPageStore } from "./infrastructure/sqlite/html-page-store";
import { createPdfService, type PdfFiles, type PdfService } from "./application/pdf-service";
import { createSqlitePdfFileStore } from "./infrastructure/sqlite/pdf-file-store";
import { AI_PROVIDERS, type AiProvider, type ImageProvider } from "@think/shared";
import { setTimeout as sleep } from "node:timers/promises";
import type { DatabaseCopies, LocalFiles, ObjectStore } from "./application/backup";
import { createBackupService, type BackupService } from "./application/backup-service";
import { createSqliteBackupStore } from "./infrastructure/sqlite/backup-store";
import type Database from "better-sqlite3";
import { createSpaceService, type SpaceService } from "./application/space-service";
import { createCanvasService, type CanvasService } from "./application/canvas-service";
import { createGroupService, type GroupService } from "./application/group-service";
import { createRelationsReader } from "./infrastructure/sqlite/relations";
import { createSqliteUnitOfWork } from "./infrastructure/sqlite/unit-of-work";
import { createSqliteTrashRepository } from "./infrastructure/sqlite/trash-repository";
import { createTrashService, type TrashService } from "./application/trash-service";
import { createSqliteUnusedFileRepository } from "./infrastructure/sqlite/unused-file-repository";
import { createUnusedFilesService, type UnusedFilesService } from "./application/unused-files-service";
import { createDayViewsService, type DayViewsService } from "./application/day-views-service";
import { createSqliteDayActivityStore, createSqliteReviewChatStore } from "./infrastructure/sqlite/day-activity-store";
import { createConnectorCallService, type ConnectorCallService } from "./application/connector-call-service";
import { createSqliteConnectorCallRepository } from "./infrastructure/sqlite/connector-call-repository";
import { createReviewChatService, type ReviewChatService } from "./application/review-chat-service";
import { createReviewAgentHost } from "./application/agent-tools/review-agent";
import { reviewChatName } from "./domain/review-chat";
import { createSqliteSpaceRepository } from "./infrastructure/sqlite/space-repository";
import { createSqliteGroupRepository } from "./infrastructure/sqlite/group-repository";
import { createSqliteElementRepository } from "./infrastructure/sqlite/element-repository";
import { createReadingService, type ReadingService } from "./application/reading-service";
import { createArticleHistoryService, type ArticleHistoryService } from "./application/article-history-service";
import { createSqliteFolderRepository } from "./infrastructure/sqlite/folder-repository";
import { createSqliteArticleStores } from "./infrastructure/sqlite/article-repository";
import type { PageClipper, PageReader } from "./application/page-reader";
import type { FeedReader } from "./application/feed-reader";
import { createFeedService, type FeedService } from "./application/feed-service";
import { createTodoService, type TodoService } from "./application/todo-service";
import { createSqliteTodoRepository } from "./infrastructure/sqlite/todo-repository";
import { createFeedGroupService, type FeedGroupService } from "./application/feed-group-service";
import { createSqliteFeedGroupRepository } from "./infrastructure/sqlite/feed-group-repository";
import { createWebFeedReader } from "./infrastructure/web/feed-reader";
import { createSqliteFeedRepository } from "./infrastructure/sqlite/feed-repository";
import { createSqliteInboxRepository } from "./infrastructure/sqlite/inbox-repository";
import { createWebBookmarkReader, createWebPageClipper, createWebPageReader } from "./infrastructure/web/page-reader";
import { createBookmarkService, type BookmarkReader, type BookmarkService } from "./application/bookmark-service";
import { workerHtmlCleaner } from "./infrastructure/web/parse-worker";
import type { HtmlCleaner } from "./application/html-cleaner";
import { createEbookService, type EbookService } from "./application/ebook-service";
import type { EbookFiles, CoverImages } from "./application/ebook-files";
import { createBookReading, type BookReading } from "./application/book-reading";
import type { BookTexts } from "./application/book-texts";
import { createSqliteEbookRepository } from "./infrastructure/sqlite/ebook-repository";
import { createBookService, type BookService } from "./application/book-service";
import { createBookCategoryService, type BookCategoryService } from "./application/book-category-service";
import { createSqliteBookCategoryRepository } from "./infrastructure/sqlite/book-category-repository";
import { createSqliteBookRepository } from "./infrastructure/sqlite/book-repository";
import { createHighlightNaming, createHighlightService, type HighlightService } from "./application/highlight-service";
import { createAiChoiceService, type AiChoiceService, type AiSettingsService } from "./application/ai-settings";
import { storedKeysRemovedAt } from "./db/stored-keys";
import { createAiKeysService, type AiKeysService } from "./application/ai-keys";
import { createTranslationService, type TranslationService } from "./application/translation-service";
import { createBriefService, createBriefSettingsService, type BriefService, type BriefSettingsService } from "./application/brief-service";
import type { BriefWriter } from "./application/brief-writer";
import type { Translator } from "./application/translator";
import { createAgentJobService, type AgentJobService } from "./application/agent-job-service";
import type { AgentAttachments } from "./application/agent-attachments";
import type { AgentModel } from "./application/agent-model";
import { createOutsideWrites, type OutsideWrites } from "./application/outside-writes";
import { createArticleAgentHost } from "./application/agent-tools/article-agent";
import { createSpaceAgentHost } from "./application/agent-tools/space-agent";
import { createAgentMedia } from "./application/agent-tools/media-tools";
import { createAgentSiteTools } from "./application/agent-tools/site-tools";
import { createAskAgentHost } from "./application/agent-tools/ask-agent";
import { createAskReading } from "./application/agent-tools/ask-reading";
import { createSearcher } from "./search/search";
import { createSqliteAgentRepository } from "./infrastructure/sqlite/agent-repository";
import { createImageSettingsService, type ImageSettingsService } from "./application/image-settings";
import type { ImageMaker } from "./application/image-maker";
import { createSqliteImageChoiceStore } from "./infrastructure/sqlite/image-choice-store";
import { createOpenAiImageMaker } from "./infrastructure/ai/openai-image";
import { createSqliteAiChoiceStore, createSqliteBriefPromptStore } from "./infrastructure/sqlite/ai-choice-store";
import { createSpeechSettingsService, type SpeechSettingsService } from "./application/speech-settings";
import { SpeechError, type SpeechToText } from "./application/speech-to-text";
import { createSqliteSpeechSettingsStore } from "./infrastructure/sqlite/speech-settings-store";
import { AudioError, type AudioSource } from "./application/audio-source";
import type { TranscriptOrganizer } from "./application/transcript-organizer";
import { createTranscriptionService, type TranscriptionLine, type TranscriptionService } from "./application/transcription-service";
import { createClaudeTranslator } from "./infrastructure/ai/claude-translator";
import type { AiImages, Reserve } from "./application/ai-images";
import { cleanSvg } from "./infrastructure/web/svg-clean";
import { createLibraryService, type LibraryService } from "./application/library-service";
import { createSqliteLibraryRepository } from "./infrastructure/sqlite/library-repository";
import { createOAuthService, type OAuthService } from "./application/oauth-service";
import { createApiTokenService, type ApiTokenService } from "./application/api-token-service";
import { createSqliteApiTokenRepository } from "./infrastructure/sqlite/api-token-repository";
import { createSqliteOAuthRepository } from "./infrastructure/sqlite/oauth-repository";
import { createSessionEpochs } from "./infrastructure/sqlite/session-epoch";
import type { SessionEpochs } from "./auth/session";
import { createSqliteHighlightDocReader, createSqliteHighlightRepository } from "./infrastructure/sqlite/highlight-repository";
import { createExportService, type ExportService } from "./application/export-service";

/** the application services, the use cases the HTTP layer calls */
export interface Services {
  spaces: SpaceService;
  canvas: CanvasService;
  groups: GroupService;
  /** the reading area: folders and articles (owner only) */
  reading: ReadingService;
  /** 文章的版本歷史 (owner only) */
  articleHistory: ArticleHistoryService;
  /** 文章的書籤: what a bookmark shows of a page (owner only) */
  bookmarks: BookmarkService;
  /** RSS and Atom subscriptions and their inbox (owner only) */
  feeds: FeedService;
  feedGroups: FeedGroupService;
  todos: TodoService;
  /** the owner's Excalidraw library, shared by every space (owner only) */
  library: LibraryService;
  /** the 書庫: e-books (owner only) */
  books: EbookService;
  /** books on the shelf without a file: what the blog's 書架 lists (owner only) */
  listedBooks: BookService;
  /** the shelf's categories (類型), in the owner's order (owner only) */
  bookCategories: BookCategoryService;
  /** videos in articles (the owner's alone) */
  videos: VideoService;
  /** 互動頁 (the owner's alone) */
  htmlPages: HtmlPageService;
  /** PDF articles' files (文件裡上傳 PDF; the owner's alone) */
  pdfs: PdfService;
  /** highlights (畫線) of books and articles, or typed in by hand, and their cards in spaces (owner only) */
  highlights: HighlightService;
  /** books' words and words found in books and articles to highlight, for the CLI and the connector (owner only) */
  bookReading: BookReading;
  /** trying an AI provider's key before the owner's browser keeps it (owner only; the server keeps none) */
  aiKeys: AiKeysService;
  /** AI 翻譯's provider, model and effort (owner only) */
  aiSettings: AiSettingsService;
  /** AI 生成: the agent's provider, model and effort, on articles and whiteboards (owner only) */
  agentSettings: AiChoiceService;
  agents: AgentJobService;
  /** the Claude connector's and the CLI's writes of what is there, as proposals */
  outside: OutsideWrites;
  /** translating articles into Traditional Chinese (owner only) */
  translations: TranslationService;
  /** AI 簡介: a brief of an inbox article, written when asked */
  briefs: BriefService;
  briefSettings: BriefSettingsService;
  /** 生圖: the model AI 生成 draws pictures with (owner only) */
  imageSettings: ImageSettingsService;
  /** the speech model (Groq's or OpenAI's) for podcast transcripts, and trying a Groq key (owner only; the server keeps no key) */
  speechSettings: SpeechSettingsService;
  /** podcast episodes' transcripts made from their audio (owner only) */
  transcriptions: TranscriptionService;
  /** the backup to R2 beside Litestream: files, daily snapshot and check (owner only; off without R2) */
  backup: BackupService;
  /** the Claude connector's authorization server: clients, codes and tokens (owner only) */
  oauth: OAuthService;
  /** who called which of the connector's tools, kept ninety days */
  connectorCalls: ConnectorCallService;
  /** the account's own API tokens (多帳號 Task 3; owner only) */
  apiTokens: ApiTokenService;
  /** 匯出所有資料: everything as one zip (the owner, signed in in a browser) */
  exports: ExportService;
  /** the trash: deleted articles and spaces, restored or removed for good (owner only) */
  trash: TrashService;
  /** images and videos nothing uses: marked once a day, removed for good 30 days on (owner only) */
  unusedFiles: UnusedFilesService;
  /** what the owner opened each day, which 和 AI 一起回顧 goes over (owner only) */
  dayViews: DayViewsService;
  /** 和 AI 一起回顧: whether to ask the owner to go over a day (the conversation is an AI thread, scope review) */
  reviewChats: ReviewChatService;
}

/** what a server that downloads no audio (a test with no use for it) answers */
/** without them (tests), nothing reaches Groq or Claude: boot.ts gives the real ones */
const notConfigured = {
  speech: {
    check: async () => { throw new SpeechError("error", "speech to text is not configured"); },
    transcribe: async () => { throw new SpeechError("error", "speech to text is not configured"); },
  } satisfies SpeechToText,
  organizer: {
    provider: "anthropic",
    organize: async () => { throw new Error("the organizer is not configured"); },
  } satisfies TranscriptOrganizer,
};
const noAudio: AudioSource = { open: async () => { throw new AudioError("audio_unavailable", "audio is not configured"); } };

/** what a server without book storage (a test that has no use for it) answers when a book is touched */
const noEbookStorage: { files: EbookFiles; covers: CoverImages } = (() => {
  const fail = () => { throw new Error("book storage is not configured"); };
  return { files: { save: fail, size: fail, read: fail, bytes: fail }, covers: { save: fail } };
})();

/** a server that does not read books' words (a test with no use for it) */
const noBookTexts: BookTexts = { text: async () => undefined, epubCfi: async () => undefined };

const noHtmlPageStorage: HtmlPageFiles = (() => {
  const fail = () => { throw new Error("page storage is not configured"); };
  return { save: fail, read: fail };
})();

const noPdfStorage: PdfFiles = (() => {
  const fail = () => { throw new Error("pdf storage is not configured"); };
  return { save: fail, size: fail, read: fail };
})();

const noVideoStorage: VideoFiles = (() => {
  const fail = () => { throw new Error("video storage is not configured"); };
  return { save: fail, size: fail, read: fail };
})();

/**
 * composition root: wires the SQLite repositories into the application services. pageReader, feedReader: how pages
 * and feeds are read (the internet, public addresses only, unless given)
 */
export function createServices(
  db: Database.Database,
  deps: {
    now: () => number; newId: () => string; pageReader?: PageReader; pageClipper?: PageClipper; htmlCleaner?: HtmlCleaner; feedReader?: FeedReader; stopping?: () => boolean;
    /** how bookmarks read pages and their pictures (the internet, public addresses only, unless given) */
    bookmarkReader?: BookmarkReader;
    /** how articles are translated (Claude, unless given) */
    translators?: Translator[];
    /** who writes AI 簡介, one a provider (none, unless given: boot.ts gives Claude's and OpenAI's) */
    briefWriters?: BriefWriter[];
    imageMakers?: ImageMaker[];
    /** AI 生成's models, one per provider (none, unless given: boot.ts gives Claude's and OpenAI's) */
    agentModels?: AgentModel[];
    /** a message of AI 生成 at most this long, and this many steps (tests) */
    agentLimitMs?: number;
    /** what the owner attaches to an AI message, kept for the rest of its thread (without: sent with its message alone) */
    agentAttachments?: AgentAttachments;
    agentMaxSteps?: number;
    /** room on the account's disk for a picture AI 生成 keeps (no quota, unless given) */
    reserve?: Reserve;
    /** an uploaded image's size, for AI 生成 to put it on a whiteboard */
    imageMeta?: (id: string) => { width: number; height: number } | undefined;
    /** where the pictures AI makes or is given are kept (nowhere, unless given) */
    aiImages?: AiImages;
    /** how podcast episodes are transcribed (Groq or OpenAI by the model, boot.ts; nothing, unless given) */
    speech?: SpeechToText;
    /** where episodes' audio is downloaded and cut (nowhere, unless given) */
    audio?: AudioSource;
    /** how transcripts are tidied (Claude, unless given) */
    organizers?: TranscriptOrganizer[];
    /** how a transcript waits out Groq's quota (tests skip it) */
    transcriptionSleep?: (ms: number, signal: AbortSignal) => Promise<void>;
    /** where episodes wait their turn: the site's one line, shared by every account (多帳號 Task 6) */
    transcriptionLine?: TranscriptionLine;
    /** where books' files and their covers are kept */
    books?: { files: EbookFiles; covers: CoverImages; texts?: BookTexts };
    /** where articles' videos are kept */
    videos?: VideoFiles;
    /** where 互動頁 are kept */
    htmlPages?: HtmlPageFiles;
    /** where PDF articles' files are kept */
    pdfs?: PdfFiles;
    /** R2 and what is backed up to it (nothing, unless given) */
    backup?: { objects: ObjectStore; files: LocalFiles; copies: DatabaseCopies };
    /** 多帳號: what the backup's usage is measured against (null: another account's, no free-storage bar) */
    backupUsageLimit?: number | null;
    /** how the backup's check waits for Litestream (tests skip it) */
    backupSleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
    /** removes from disk the images, videos and 互動頁 that left with what left the trash (nothing, unless given) */
    droppedFiles?: { sweep(): Promise<void> };
    /** the logins' epoch, the same the app checks sessions with (登出所有裝置 ends the Claude connector's connections too) */
    sessions?: SessionEpochs;
  },
): Services {
  const ebooks = createSqliteEbookRepository(db);
  const uow = createSqliteUnitOfWork(db);
  const unusedFiles = createSqliteUnusedFileRepository(db);
  const bookService = createEbookService({ uow, books: ebooks, ...(deps.books ?? noEbookStorage), now: deps.now, newId: deps.newId,
    sweep: async () => { await deps.droppedFiles?.sweep(); } });
  const spaces = createSqliteSpaceRepository(db);
  const elements = createSqliteElementRepository(db);
  const groups = createSqliteGroupRepository(db);
  const feeds = createSqliteFeedRepository(db);
  const feedGroups = createSqliteFeedGroupRepository(db);
  const todos = createSqliteTodoRepository(db);
  const highlights = createSqliteHighlightRepository(db);
  const docs = createSqliteHighlightDocReader(db);
  const naming = createHighlightNaming(docs);
  const { articles, inbox: inboxArticles, any: anyArticles, history: articleHistory } = createSqliteArticleStores(db);
  const translators = Object.fromEntries((deps.translators ?? [createClaudeTranslator()]).map((t) => [t.provider, t])) as Partial<Record<AiProvider, Translator>>;
  const imageMakers = Object.fromEntries((deps.imageMakers ?? [createOpenAiImageMaker()]).map((m) => [m.provider, m])) as Partial<Record<ImageProvider, ImageMaker>>;
  const aiKeys = createAiKeysService({
    removedAt: () => storedKeysRemovedAt(db),
    // a key is tried with the provider's default model; Cloudflare's, which only draws, by its image maker
    check: async (provider, apiKey) => {
      if (provider === "cloudflare") {
        const maker = imageMakers.cloudflare;
        if (!maker?.check) throw new Error("no image maker for cloudflare");
        return maker.check(apiKey);
      }
      const translator = translators[provider];
      if (!translator) throw new Error(`no translator for ${provider}`);
      const info = AI_PROVIDERS.find((p) => p.id === provider)!;
      await translator.check({ provider, apiKey, model: info.defaultModel, effort: info.defaultEffort });
    },
  });
  const aiSettings = createAiChoiceService({ store: createSqliteAiChoiceStore(db, "ai") });
  // AI 生成 (2026-11-25): one choice for articles and whiteboards, which carries on 白板 AI's until it is first set
  const agentSettings = createAiChoiceService({ store: createSqliteAiChoiceStore(db, "agent", "assistant") });
  const imageSettings = createImageSettingsService(createSqliteImageChoiceStore(db));
  const agentMedia = createAgentMedia({
    images: deps.aiImages ?? { save: async () => undefined }, imageSettings, makers: imageMakers, cleanSvg,
    reserve: deps.reserve ?? (() => ({ release() {} })),
  });
  const relationsReader = createRelationsReader(db);
  const speech = deps.speech ?? notConfigured.speech;
  const speechSettings = createSpeechSettingsService({ store: createSqliteSpeechSettingsStore(db), speech });
  const reading = createReadingService({
    uow, folders: createSqliteFolderRepository(db), articles, inbox: inboxArticles, entries: createSqliteInboxRepository(db),
    pageReader: deps.pageReader ?? createWebPageReader(), pageClipper: deps.pageClipper ?? createWebPageClipper(), htmlCleaner: deps.htmlCleaner ?? workerHtmlCleaner, now: deps.now, newId: deps.newId,
    anyArticles,
  });
  const translations = createTranslationService({ uow, articles: anyArticles, settings: aiSettings, translators, now: deps.now });
  // AI 簡介 (2026-12-03): its own model, the cheapest and fastest until the owner chooses, and the owner's prompt
  const briefSettings = createBriefSettingsService({
    choice: createAiChoiceService({
      store: createSqliteAiChoiceStore(db, "brief"), defaultEffort: "low",
      defaultModels: { anthropic: "claude-haiku-5-5", openai: "gpt-6-luna" },
    }),
    prompts: createSqliteBriefPromptStore(db),
  });
  const briefs = createBriefService({
    articles: anyArticles, settings: briefSettings, now: deps.now,
    writers: Object.fromEntries((deps.briefWriters ?? []).map((w) => [w.provider, w])),
  });
  const transcriptions = createTranscriptionService({
    uow, articles: anyArticles, speechSettings, aiSettings, speech, audio: deps.audio ?? noAudio,
    organizers: Object.fromEntries((deps.organizers ?? [notConfigured.organizer]).map((o) => [o.provider, o])), now: deps.now,
    ...(deps.transcriptionSleep ? { sleep: deps.transcriptionSleep } : {}),
    line: deps.transcriptionLine,
  });
  const canvas = createCanvasService({
    uow, spaces, elements, now: deps.now, newId: deps.newId, isArticle: (id) => articles.get(id) !== undefined,
    quoteSources: (ids) => new Map([...highlights.getMany(ids)].map(([id, h]) => [id, naming.source(h)])),
  });
  const feedService = createFeedService({
    uow, feeds, groups: feedGroups, inbox: createSqliteInboxRepository(db),
    reader: deps.feedReader ?? createWebFeedReader(), reading, held: inboxArticles, now: deps.now, newId: deps.newId,
    // a skipped article stops what runs on it
    letGo: (id) => { translations.cancel(id); transcriptions.cancel(id); briefs.cancel(id); },
    busy: (id) => ["running", "queued"].includes(translations.progress(id).state)
      || ["running", "queued"].includes(transcriptions.progress(id).state),
    ...(deps.stopping ? { stopping: deps.stopping } : {}),
  });
  const searcher = createSearcher(db, relationsReader);
  const askFolders = createSqliteFolderRepository(db);
  const highlightService = createHighlightService({ uow, highlights, docs, elements, spaces, articles, now: deps.now, newId: deps.newId });
  const bookReading = createBookReading({
    ebooks, texts: deps.books?.texts ?? noBookTexts,
    article: (id) => {
      const a = articles.get(id);
      if (a) return { body: a.body, ...(a.format === "html" ? { format: "html" as const } : {}) };
      return feedService.article(id) ? "inbox" : undefined;
    },
  });
  const listedBooks = createSqliteBookRepository(db);
  // what AI 生成 reads of the rest of the site, as the owner
  const agentSite = createAgentSiteTools({
    search: (q, opts) => searcher.search(q, opts),
    lookup: (ids) => relationsReader.lookup(ids),
    article: (id) => reading.readArticle(id) ?? feedService.article(id),
    docArticle: (id) => reading.readArticle(id),
    highlights: (docId) => highlightService.list(docId),
    ebookOf: (id) => {
      if (ebooks.get(id)) return { ebookId: id };
      const listed = listedBooks.get(id);
      if (!listed) return undefined;
      return listed.bookId ? { ebookId: listed.bookId } : "paper";
    },
    bookText: (id) => bookReading.text(id),
    canvas,
  });
  const library = createLibraryService({ uow, library: createSqliteLibraryRepository(db), now: deps.now });
  const htmlPages = createHtmlPageService({ store: createSqliteHtmlPageStore(db), files: deps.htmlPages ?? noHtmlPageStorage, now: deps.now, newId: deps.newId });
  const pdfs = createPdfService({
    store: createSqlitePdfFileStore(db), files: deps.pdfs ?? noPdfStorage, now: deps.now, newId: deps.newId,
    createArticle: (input) => reading.createArticle(input), getArticle: (id) => reading.getArticle(id),
    folderExists: (id) => !!askFolders.get(id),
  });
  const mentionable = (ids: string[]) => new Set(relationsReader.lookup(ids).filter((s) => s.status === "ok").map((s) => s.id));
  // every AI reads the rest of the site as 問 AI does (docs/superpowers/specs/2026-12-16-one-ai-entry-design.md 3)
  const askReading = createAskReading({
    site: agentSite,
    lookups: {
      articleFolder: (id) => (a => a && (a.folderId ?? null))(articles.get(id)),
      folderParent: (id) => (f => f && (f.parentId ?? null))(askFolders.get(id)),
      elementSpace: (id) => (e => (e && !e.deleted ? e.spaceId : undefined))(elements.find(id)),
    },
    names: {
      folder: (id) => askFolders.get(id)?.name,
      space: (id) => spaces.get(id)?.name,
      book: (id) => ebooks.get(id)?.title,
    },
  });
  const dayActivity = createSqliteDayActivityStore(db);
  const reviewChats = createSqliteReviewChatStore(db);
  const agents: AgentJobService = createAgentJobService({
    repo: createSqliteAgentRepository(db),
    hosts: [
      createArticleAgentHost({ uow, articles, reading, mentionable, media: agentMedia, site: askReading }),
      createAskAgentHost({ reading: askReading, todos }),
      createReviewAgentHost({ uow, reading: askReading, days: dayActivity, chats: reviewChats, articles: reading, todos, mentionable, now: deps.now, newId: deps.newId }),
      createSpaceAgentHost({
        uow, canvas, media: agentMedia, site: askReading,
        sources: {
          libraryItems: () => library.get().items,
          imageMeta: (id) => deps.imageMeta?.(id),
          pageInfo: (id) => (page => page && { title: page.title })(htmlPages.get(id)),
          highlight: (id) => (item => item && { highlight: item.highlight, label: item.label })(highlightService.get(id)),
        },
      }),
    ],
    placeName: (scope, id) => (scope === "article" ? reading.readArticle(id)?.title : scope === "review" ? reviewChatName(id) : spaces.get(id)?.name),
    settings: agentSettings,
    models: Object.fromEntries((deps.agentModels ?? []).map((m) => [m.provider, m])),
    now: deps.now, newId: deps.newId,
    ...(deps.agentLimitMs ? { limitMs: deps.agentLimitMs } : {}),
    ...(deps.agentAttachments ? { attachments: deps.agentAttachments, ...(deps.reserve ? { reserve: deps.reserve } : {}) } : {}),
    ...(deps.agentMaxSteps ? { maxSteps: deps.agentMaxSteps } : {}),
  });
  return {
    spaces: createSpaceService({
      uow, spaces, elements, groups, ...deps,
    }),
    canvas,
    groups: createGroupService({ uow, groups, spaces, ...deps }),
    reading,
    articleHistory: createArticleHistoryService({ articles, history: articleHistory!, reading }),
    bookmarks: createBookmarkService({ reader: deps.bookmarkReader ?? createWebBookmarkReader() }),
    todos: createTodoService({ uow, todos, now: deps.now, newId: deps.newId, isArticle: (id) => reading.readArticle(id) !== undefined }),
    feedGroups: createFeedGroupService({ uow, groups: feedGroups, feeds, ...deps }),
    library,
    feeds: feedService,
    books: bookService,
    bookCategories: createBookCategoryService({ uow, categories: createSqliteBookCategoryRepository(db), newId: deps.newId }),
    listedBooks: createBookService({
      uow, books: listedBooks, articleExists: (id) => !!articles.get(id),
      covers: (deps.books ?? noEbookStorage).covers,
      ebooks: { exists: (id) => !!ebooks.get(id), remove: (id, now) => ebooks.remove(id, now), upload: (input) => bookService.upload(input) },
      now: deps.now, newId: deps.newId,
    }),
    videos: createVideoService({ store: createSqliteVideoStore(db), files: deps.videos ?? noVideoStorage, now: deps.now, newId: deps.newId }),
    htmlPages,
    pdfs,
    highlights: highlightService,
    bookReading,
    aiKeys,
    aiSettings,
    agentSettings,
    agents,
    outside: createOutsideWrites({ uow, canvas, articles, agents: () => agents }),
    translations,
    briefs,
    briefSettings,
      imageSettings,
    speechSettings,
    transcriptions,
    apiTokens: createApiTokenService({ tokens: createSqliteApiTokenRepository(db), now: deps.now, newId: deps.newId }),
    connectorCalls: createConnectorCallService({ calls: createSqliteConnectorCallRepository(db), now: deps.now }),
    oauth: createOAuthService({
      uow, oauth: createSqliteOAuthRepository(db), now: deps.now, newId: deps.newId,
      epoch: () => (deps.sessions ?? (deps.sessions = createSessionEpochs(db))).current(),
    }),
    backup: createBackupService({
      store: createSqliteBackupStore(db), now: deps.now, r2: deps.backup ?? null, usageLimit: deps.backupUsageLimit,
      // Litestream uploads at most once a minute (deploy/litestream/r2.yml): the probe is there after that
      probeWaitMs: 75_000, sleep: deps.backupSleep ?? ((ms, signal) => sleep(ms, undefined, { signal })),
    }),
    trash: createTrashService({ uow, trash: createSqliteTrashRepository(db), files: unusedFiles, now: deps.now, sweep: async () => {
      // the files only it used, and the attachments of its AI threads (dropped by their trigger)
      await deps.droppedFiles?.sweep();
      await deps.agentAttachments?.sweep();
    } }),
    unusedFiles: createUnusedFilesService({
      uow, files: unusedFiles, now: deps.now, sweep: async () => { await deps.droppedFiles?.sweep(); },
    }),
    dayViews: createDayViewsService({ uow, store: dayActivity, now: deps.now }),
    reviewChats: createReviewChatService({ uow, days: dayActivity, chats: reviewChats, todos, now: deps.now, newId: deps.newId }),
    exports: createExportService({
      spaces, groups, elements, folders: createSqliteFolderRepository(db), articles, highlights, docs, ebooks,
      books: createSqliteBookRepository(db), feeds, feedGroups, todos, inbox: createSqliteInboxRepository(db),
      library: createSqliteLibraryRepository(db), now: deps.now,
    }),
  };
}
