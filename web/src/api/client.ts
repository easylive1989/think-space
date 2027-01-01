import { articleRead, dropArticle, forgetShelf, stillInDocs } from "../offline/shelf";
import { forgetKept } from "../ui/kept";
import type {
  ArticleListItem, ArticleRecord, EbookProgress, EbookRecord, EbookSummary, EbookUploadResult,
  BookEdit, BookRecord,
  CardPlacement, CardWallKind, CardWallPage, WallCard, FeedGroupRecord, FeedListItem, FeedRecord, FeedRefreshResult, FeedSubscribeResult, HandledInboxState, InboxItem, InboxReadResult, InboxSourceCount, TodoRecord, TodoState, OpmlImportRow, ArticleSummary,
  ElementRecord, ElementSummary, FolderColor, FolderIconName, FolderRecord, HighlightChange, HighlightInput, HighlightItem, RelationsResult, SaveBatch,
  ApiTokenCreated, ApiTokenRecord,
  SaveResult, SearchResult, SpaceGroupRecord, SpaceListItem, SpaceRecord, AiChoiceInput, AiChoiceView, AiProvider, KeyOwner,  TranslationProgress, SpeechSettingsInput, SpeechSettingsView, TranscriptionProgress, BackupView,
  SpaceKind,
} from "@think/shared";
import type { ArticleVersion, ArticleVersionItem, PdfPlace, TrashView, WaitingProposal } from "@think/shared";
import type { BriefProgress, BriefSettingsInput, BriefSettingsView } from "@think/shared";
import type { AgentJob, AgentPick, AgentPlaceThread, AgentScope, AgentStart, AgentThread, AgentThreadView, AgentWaiting, ArticleProposal, BoardProposalView, BookCategoryRecord, ReviewInvite, ReviewThreads } from "@think/shared";
import { keyHeaders, keysForChoice, keysForImage, keysForTranscribing, type ImageChoiceView, type Bookmark } from "@think/shared";
import { noteSearch, noteSpaces, noteSummaries } from "../pages/board-kinds";

/**
 * an answer passed on as it is, after noting what it says about boards' kinds (pages/board-kinds.ts); a hint only, so
 * an answer it cannot read is passed on all the same
 */
const heard = <T>(note: (value: T) => void) => (value: T): T => {
  try {
    note(value);
  } catch {
    // not a hint
  }
  return value;
};

/** an article's links, for the reader's side panel */
/** 和 AI 一起回顧's settings, the same on every device */
export interface ReviewSettings {
  /** opening the site asks whether to go over the day; off, what is opened is not remembered either */
  invite: boolean;
}

export interface ArticleRelations { article: ArticleSummary; mentions: ElementSummary[]; mentionedBy: ElementSummary[] }

/** a book's backlinks (of the book, or of any passage of it), for the reader's side panel */
export interface EbookRelations { book: EbookSummary; mentionedBy: ElementSummary[] }

/** what the browser read in a book before uploading it */
/** an e-book as the browser read it, for a book's info (an e-book is never on the shelf alone) */
export interface EbookUpload { file: Blob; fileName: string; listedBookId: string; title?: string; author?: string; cover?: Blob }

/** one Claude app the owner allowed into Think Space (帳號頁) */
/** canWrite: the owner ticked 也允許修改 when allowing it */
export interface OAuthConnectionView { id: string; clientName: string; createdAt: number; usedAt: number; canWrite: boolean }

export class ApiError extends Error {
  constructor(public status: number, public code: string, public body: unknown) {
    super(`${status} ${code}`);
  }
}

/** the server said no. No session (it ran out, or another device signed every device out): nothing read before is shown again, nor stays on this device */
function refused(status: number, code: string, body: unknown): ApiError {
  if (status === 401) { forgetKept(); void forgetShelf(); }
  return new ApiError(status, code, body);
}

async function request<T>(method: string, path: string, body?: unknown, opts: { keepalive?: boolean; headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      keepalive: opts.keepalive,
      signal: opts.signal,
      headers: body === undefined ? opts.headers : { "content-type": "application/json", ...opts.headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "network", null);
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw refused(res.status, data?.error ?? `http_${res.status}`, data ?? null);
  return data as T;
}

const read = heard((article: ArticleRecord) => articleRead(article.id));
/** the article is gone, not only moved between the inbox and 文件: nor is it kept on this device (offline/shelf.ts) */
const offDevice = (id: string) => (err: unknown): never => {
  const moved = err instanceof ApiError && (err.body as { inbox?: boolean; inDocs?: boolean } | null);
  if (err instanceof ApiError && err.status === 404 && !(moved && (moved.inbox || moved.inDocs))) void dropArticle(id);
  throw err;
};

/**
 * The vault's helpers, loaded only when they are needed. A tab opened before a deploy asks for the chunk by its old
 * name, which the new build no longer has: that is ApiError "site_updated" (site-updated.ts), so the page can say to
 * reload instead of a vague failure.
 */
export async function loadBrowserKeys(): Promise<typeof import("../settings/browser-keys")> {
  try {
    return await import("../settings/browser-keys");
  } catch {
    throw new ApiError(0, "site_updated", null);
  }
}

/**
 * The AI keys a job needs, as the headers that carry them (docs/superpowers/specs/2026-11-18-browser-ai-keys-design.md):
 * they live in this browser's vault alone, and go only with the three requests that start a job, only the ones that
 * job uses (the server says which provider and model are chosen). The vault is loaded here, when a job is sent. A
 * key this browser does not have is simply not sent: the server answers no_api_key (no_groq_key, no_openai_key).
 */
/** where a scope's AI is: an article's, a whiteboard's, 問 AI's (the account's one, /api/ask/ai), or a day's review's */
const agentPath = (scope: AgentScope, id: string) =>
  scope === "ask" ? "/api/ask" : scope === "review" ? `/api/review/${encodeURIComponent(id)}`
    : scope === "article" ? `/api/articles/${encodeURIComponent(id)}` : `/api/spaces/${encodeURIComponent(id)}`;

async function keysFor(needed: () => Promise<KeyOwner[]>): Promise<Record<string, string>> {
  const [{ browserKeys }, owners] = await Promise.all([loadBrowserKeys(), needed()]);
  return keyHeaders(await browserKeys(), owners);
}

const spacePath = (id: string) => `/api/spaces/${encodeURIComponent(id)}`;
const groupPath = (id: string) => `/api/groups/${encodeURIComponent(id)}`;
const folderPath = (id: string) => `/api/folders/${encodeURIComponent(id)}`;
const articlePath = (id: string) => `/api/articles/${encodeURIComponent(id)}`;
const bookPath = (id: string) => `/api/listed-books/${encodeURIComponent(id)}`;
const ebookPath = (id: string) => `/api/books/${encodeURIComponent(id)}`;
const highlightPath = (id: string) => `/api/highlights/${encodeURIComponent(id)}`;

/** where a book's file is read from (pdf.js asks for ranges of it) */
export const ebookFileUrl = (id: string) => `${ebookPath(id)}/file`;
/** a PDF article's file (pdf.js asks for ranges of it); with a name, downloaded as that */
export const pdfFileUrl = (pdfId: string, name?: string) =>
  `/api/pdfs/${encodeURIComponent(pdfId)}${name ? `?name=${encodeURIComponent(name)}` : ""}`;

/** a PDF uploaded to 文件: the file, and what the browser read in it (its name, its words with form feeds between pages) */
export interface PdfUpload { file: Blob; fileName: string; title?: string; words: string; folderId?: string }
/** the article made of it; `existing` when the same file was already in 文件 (that one) */
export interface PdfUploadResult { article: ArticleRecord; existing: boolean }

/** sent as a form with XMLHttpRequest (up to 50MB): `onProgress` hears the share sent, 0 to 1 */
function uploadPdf(input: PdfUpload, onProgress?: (sent: number) => void): Promise<PdfUploadResult> {
  const form = new FormData();
  form.set("file", input.file, input.fileName);
  if (input.title) form.set("title", input.title);
  form.set("words", input.words);
  if (input.folderId) form.set("folderId", input.folderId);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/pdfs");
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
    xhr.onerror = () => reject(new ApiError(0, "network", null));
    xhr.onload = () => {
      let data: unknown = null;
      try { data = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { /* not JSON: a proxy's page */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as PdfUploadResult);
      else reject(refused(xhr.status, (data as { error?: string } | null)?.error ?? `http_${xhr.status}`, data));
    };
    xhr.send(form);
  });
}

/**
 * the upload as a form, sent with XMLHttpRequest: fetch cannot say how much of a body has gone out, and a book is
 * up to 50MB. `onProgress` hears the share sent, 0 to 1
 */
/** an image as the body of a PUT (a book's cover) */
async function putImage<T>(path: string, image: Blob): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method: "PUT", credentials: "same-origin", headers: { "content-type": image.type || "image/png" }, body: image });
  } catch {
    throw new ApiError(0, "network", null);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw refused(res.status, data?.error ?? `http_${res.status}`, data);
  return data;
}

function uploadEbook(input: EbookUpload, onProgress?: (sent: number) => void): Promise<EbookUploadResult> {
  const form = new FormData();
  form.set("file", input.file, input.fileName);
  form.set("listedBookId", input.listedBookId);
  if (input.title) form.set("title", input.title);
  if (input.author) form.set("author", input.author);
  if (input.cover) form.set("cover", input.cover, "cover");
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/books");
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
    xhr.onerror = () => reject(new ApiError(0, "network", null));
    xhr.onload = () => {
      let data: unknown = null;
      try { data = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { /* not JSON: a proxy's page */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as EbookUploadResult);
      else reject(refused(xhr.status, (data as { error?: string } | null)?.error ?? `http_${xhr.status}`, data));
    };
    xhr.send(form);
  });
}

export const api = {
  login: (password: string) => request<void>("POST", "/api/auth/login", { password }),
  logout: () => request<void>("POST", "/api/auth/logout"),
  /** ends every login, on every device */
  logoutAll: () => request<void>("POST", "/api/auth/logout-all"),
  /** 文章的書籤: what a bookmark shows of a page (its picture kept on the site) */
  bookmarkPreview: (url: string) => request<Bookmark>("POST", "/api/bookmarks/preview", { url }),
  me: () => request<{ owner: boolean; trial?: boolean; dataOld?: boolean }>("GET", "/api/auth/me"),
  /** 帳號頁's 空間: what the account takes and its quota (quotaBytes null: no quota) */
  accountDisk: () => request<{ usedBytes: number | null; quotaBytes: number | null }>("GET", "/api/account/disk"),
  /** how this site's owner signs in (a password when OWNER_PASSWORD is set; Google 登入 when it is set up) */
  authOptions: () => request<{ password: boolean; google: boolean }>("GET", "/api/auth/options"),
  /** 帳號頁: the Google account the owner signs in with */
  googleAccount: () => request<{ linked: boolean; email: string | null; canUnlink: boolean }>("GET", "/api/auth/google"),
  /** where to send the browser to link a Google account (good once, for a few minutes) */
  linkGoogle: () => request<{ url: string }>("POST", "/api/auth/google/link"),
  unlinkGoogle: () => request<void>("DELETE", "/api/auth/google"),
  /** 帳號頁: the account's own API tokens (the CLI and scripts) */
  apiTokens: () => request<ApiTokenRecord[]>("GET", "/api/tokens"),
  createApiToken: (name: string, readOnly = false) => request<ApiTokenCreated>("POST", "/api/tokens", readOnly ? { name, readOnly } : { name }),
  revokeApiToken: (id: string) => request<void>("DELETE", `/api/tokens/${encodeURIComponent(id)}`),
  /** the Claude connector: what an authorization request (its OAuth query) is about to allow */
  oauthRequest: (query: string) => request<{ clientName: string; redirectUri: string }>("GET", `/api/oauth/authorize?${query}`),
  /** the owner's yes or no to it: where to send the browser back to */
  /** allowWrite: 也允許修改 (adding and changing, never deleting) */
  oauthDecide: (params: Record<string, string>, decision: "allow" | "deny", allowWrite = false) =>
    request<{ redirect: string }>("POST", "/api/oauth/authorize", { ...params, decision, allowWrite }),
  /** the Claude apps the owner has let in */
  oauthConnections: () => request<OAuthConnectionView[]>("GET", "/api/oauth/connections"),
  disconnectOAuth: (id: string) => request<void>("DELETE", `/api/oauth/connections/${encodeURIComponent(id)}`),
  listSpaces: () => request<SpaceListItem[]>("GET", "/api/spaces").then(heard<SpaceListItem[]>(noteSpaces)),
  /** kind: a board of that kind (心智圖); absent: a free board */
  createSpace: (name: string, kind?: SpaceKind) =>
    request<SpaceRecord>("POST", "/api/spaces", kind ? { name, kind } : { name }).then(heard<SpaceRecord>((s) => noteSpaces([s]))),
  /** coverFileId: an uploaded file, or null to go back to the coloured cover; groupId: null takes it out of its group */
  updateSpace: (id: string, patch: { name?: string; coverFileId?: string | null; groupId?: string | null }) =>
    request<SpaceRecord>("PATCH", spacePath(id), patch),
  deleteSpace: (id: string) => request<void>("DELETE", spacePath(id)),
  listGroups: () => request<SpaceGroupRecord[]>("GET", "/api/groups"),
  createGroup: (name: string) => request<SpaceGroupRecord>("POST", "/api/groups", { name }),
  updateGroup: (id: string, patch: { name: string }) => request<SpaceGroupRecord>("PATCH", groupPath(id), patch),
  deleteGroup: (id: string) => request<void>("DELETE", groupPath(id)),
  /** sharedCards: for each shared card here (by element id), its copies in other spaces */
  getElements: (spaceId: string) =>
    request<{
      space: SpaceRecord; elements: ElementRecord[]; revision: number; cardRevision: number; sharedCards: Record<string, CardPlacement[]>;
    }>("GET", `${spacePath(spaceId)}/elements`),
  /** only the space's shared cards, as they are now, for a canvas another space rewrote cards of */
  sharedCards: (spaceId: string) =>
    request<{ elements: ElementRecord[]; cardRevision: number; sharedCards: Record<string, CardPlacement[]> }>(
      "GET", `${spacePath(spaceId)}/elements?shared=1`),
  /** these elements as they are now (one asked for and not answered is deleted), for a canvas another writer changed */
  elementsByIds: (spaceId: string, ids: readonly string[]) =>
    request<{ elements: ElementRecord[]; revision: number; cardRevision: number; sharedCards: Record<string, CardPlacement[]> }>(
      "GET", `${spacePath(spaceId)}/elements?ids=${ids.map(encodeURIComponent).join(",")}`),
  /** cardRevision moves when another space rewrote one of this space's shared cards */
  revision: (spaceId: string) => request<{ revision: number; cardRevision: number }>("GET", `${spacePath(spaceId)}/revision`),
  /** shows a card of another space here too, as a copy kept in step with it; centred on `center` */
  placeCard: (spaceId: string, from: string, center?: { x: number; y: number }) =>
    request<{ element: ElementRecord; revision: number }>("POST", `${spacePath(spaceId)}/cards`, { from, ...(center ? { center } : {}) }),
  /** 插入白板: the article as a card (文章卡) to the right of what the space holds; 409 already_in_space */
  placeArticle: (spaceId: string, articleId: string) =>
    request<{ elementId: string; revision: number }>("POST", `${spacePath(spaceId)}/articles`, { articleId }),
  /** makes this space's copy of a shared card its own again */
  unshareCard: (spaceId: string, elementId: string) =>
    request<{ ok: true }>("POST", `${spacePath(spaceId)}/elements/${encodeURIComponent(elementId)}/unshare`),
  saveElements: (spaceId: string, batch: SaveBatch, opts: { keepalive?: boolean } = {}) =>
    request<SaveResult>("PUT", `${spacePath(spaceId)}/elements`, batch, opts),
  lookup: (ids: string[]) =>
    request<ElementSummary[]>("GET", `/api/elements/lookup?ids=${ids.map(encodeURIComponent).join(",")}`).then(heard<ElementSummary[]>(noteSummaries)),
  searchMentionTargets: (q: string, spaceId: string) =>
    request<Extract<ElementSummary, { status: "ok" }>[]>(
      "GET", `/api/elements/search?q=${encodeURIComponent(q)}&spaceId=${encodeURIComponent(spaceId)}&limit=8`),
  /** cards mentioning the whole space */
  mentionedBy: (spaceId: string) => request<ElementSummary[]>("GET", `${spacePath(spaceId)}/mentioned-by`),
  relations: (id: string) => request<RelationsResult>("GET", `/api/elements/${encodeURIComponent(id)}/relations`),
  /** the original file; the server shrinks it, so the canvas never waits on the browser to do it */
  async uploadImage(file: Blob): Promise<{ id: string; width: number; height: number }> {
    let res: Response;
    try {
      res = await fetch("/api/files", {
        method: "POST", credentials: "same-origin",
        headers: { "content-type": file.type || "application/octet-stream" }, body: file,
      });
    } catch {
      throw new ApiError(0, "network", null);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) throw refused(res.status, data?.error ?? `http_${res.status}`, data);
    return data;
  },
  /** an article's video, kept as it is (MP4, QuickTime or WebM, at most 100 MB) */
  async uploadVideo(file: Blob): Promise<{ id: string; bytes: number; existing: boolean }> {
    let res: Response;
    try {
      res = await fetch("/api/videos", {
        method: "POST", credentials: "same-origin",
        headers: { "content-type": file.type || "application/octet-stream" }, body: file,
      });
    } catch {
      throw new ApiError(0, "network", null);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) throw refused(res.status, data?.error ?? `http_${res.status}`, data);
    return data;
  },
  listFolders: () => request<FolderRecord[]>("GET", "/api/folders"),
  createFolder: (name: string, parentId?: string) => request<FolderRecord>("POST", "/api/folders", { name, parentId }),
  /** parentId null: to the top */
  updateFolder: (id: string, patch: { name?: string; parentId?: string | null; color?: FolderColor | null; icon?: FolderIconName | null }) => request<FolderRecord>("PATCH", folderPath(id), patch),
  /** withContents: its folders and articles go too (the articles to the trash) */
  deleteFolder: (id: string, withContents = false) => request<void>("DELETE", withContents ? `${folderPath(id)}?withContents=1` : folderPath(id)),
  /** the top folders' order, first to last: exactly the top folders now (409 folder_order_changed otherwise) */
  orderFolders: (ids: string[]) => request<void>("PUT", "/api/folders/order", { ids }),
  listArticles: () => {
    const askedAt = Date.now();
    return request<ArticleListItem[]>("GET", "/api/articles").then(heard((all) => void stillInDocs(all.map((a) => a.id), askedAt)));
  },
  getArticle: (id: string) => request<ArticleRecord>("GET", articlePath(id)).then(read, offDevice(id)),
  createArticle: (input: { title?: string; body?: string; folderId?: string; format?: "html" }) => request<ArticleRecord>("POST", "/api/articles", input),
  /** an edit names its base version (409 conflict otherwise); folderId alone moves it, null to 未分類 */
  updateArticle: (id: string, patch: { base?: number; title?: string; body?: string; folderId?: string | null; sourceUrl?: string | null; publishedOn?: string | null; summary?: string | null }, opts: { keepalive?: boolean } = {}) =>
    request<ArticleRecord>("PATCH", articlePath(id), patch, opts),
  /** where its video or audio was stopped (0: from the start); keepalive for the last one, sent as the page goes away */
  /** what clipping its page noticed is put away (ArticleRecord.clipNote) */
  dismissClipNote: (id: string) => request<void>("DELETE", `${articlePath(id)}/clip-note`),
  /** 和 AI 一起回顧: the owner opened it (an article, an e-book, a space) */
  recordView: (view: { kind: "article" | "book" | "space"; id: string; seconds: number; reach?: number; from?: number; length?: number; edited?: true }, opts: { keepalive?: boolean } = {}) =>
    request<void>("POST", "/api/views", view, opts),
  reviewSettings: () => request<ReviewSettings>("GET", "/api/settings/review"),
  saveReviewSettings: (settings: ReviewSettings) => request<ReviewSettings>("PUT", "/api/settings/review", settings),
  recordPlayed: (id: string, seconds: number, opts: { keepalive?: boolean } = {}) =>
    request<void>("PUT", `${articlePath(id)}/played`, { seconds }, opts),
  deleteArticle: (id: string) => request<void>("DELETE", articlePath(id)).then(heard(() => void dropArticle(id))),
  uploadPdf,
  /** where a PDF article was left; keepalive for the last one, sent as the page goes away */
  recordPdfPlace: (id: string, place: PdfPlace, opts: { keepalive?: boolean } = {}) =>
    request<void>("PUT", `${articlePath(id)}/place`, place, opts),
  articleRelations: (id: string) => request<ArticleRelations>("GET", `${articlePath(id)}/relations`),
  /** starts translating it into Traditional Chinese on the server (ApiError "no_api_key", "too_long"); a run already going is returned */
  translateArticle: async (id: string) => request<TranslationProgress>("POST", `${articlePath(id)}/translate`, undefined, {
    headers: await keysFor(async () => keysForChoice(await api.aiSettings())),
  }),
  /**
   * AI 簡介: starts writing a brief of an inbox article on the server (kept as its summary once done); ApiError
   * "no_api_key", "not_in_inbox". A run already going is returned
   */
  startBrief: async (id: string, opts: { sections?: boolean } = {}) => request<BriefProgress>("POST", `${articlePath(id)}/brief${opts.sections ? "?sections=1" : ""}`, undefined, {
    headers: await keysFor(async () => keysForChoice(await api.briefSettings())),
  }),
  briefProgress: (id: string) => request<BriefProgress>("GET", `${articlePath(id)}/brief`),
  cancelBrief: (id: string) => request<BriefProgress>("POST", `${articlePath(id)}/brief/cancel`),
  /** AI 簡介's provider, model, effort and prompt; ApiError "invalid_prompt" for an empty prompt */
  briefSettings: () => request<BriefSettingsView>("GET", "/api/settings/brief"),
  saveBriefSettings: (input: BriefSettingsInput) => request<BriefSettingsView>("PUT", "/api/settings/brief", input),
  translationProgress: (id: string) => request<TranslationProgress>("GET", `${articlePath(id)}/translation`),
  cancelTranslation: (id: string) => request<TranslationProgress>("POST", `${articlePath(id)}/translate/cancel`),
  /** the key that hears (Groq's or OpenAI's) goes with it, and AI 翻譯's provider's, which tidies the transcript */
  transcribeArticle: async (id: string) => request<TranscriptionProgress>("POST", `${articlePath(id)}/transcribe`, undefined, {
    headers: await keysFor(async () => {
      const [speech, ai] = await Promise.all([api.speechSettings(), api.aiSettings()]);
      return keysForTranscribing(speech.model, ai.provider);
    }),
  }),
  transcriptionProgress: (id: string) => request<TranscriptionProgress>("GET", `${articlePath(id)}/transcription`),
  cancelTranscription: (id: string) => request<TranscriptionProgress>("POST", `${articlePath(id)}/transcribe/cancel`),
  /**
   * tries a provider's key before this browser keeps it (the server keeps nothing): ApiError "invalid_key" when the
   * provider will not take it. Cloudflare's (生圖 only) is `<account id>:<token>`.
   */
  checkAiKey: (provider: AiProvider | "cloudflare", apiKey: string) => request<{ ok: true }>("POST", `/api/settings/ai-keys/${provider}/check`, { apiKey }),
  /** when the keys the server kept before 2026-11-18 were deleted; null when it kept none */
  aiKeysRemoved: () => request<{ removedAt: number | null }>("GET", "/api/settings/ai-keys/removed"),
  /** AI 翻譯's provider, model and effort */
  aiSettings: () => request<AiChoiceView>("GET", "/api/settings/ai"),
  saveAiSettings: (input: AiChoiceInput) => request<AiChoiceView>("PUT", "/api/settings/ai", input),
  /** 生圖: which model draws AI 生成's pictures (null: none chosen yet) */
  imageSettings: () => request<ImageChoiceView>("GET", "/api/settings/image"),
  saveImageSettings: (model: string) => request<ImageChoiceView>("PUT", "/api/settings/image", { model }),
  /**
   * AI 生成: the owner's message to the agent on an article (or whiteboard); it runs on the server whoever watches.
   * ApiError "ai_busy", "no_api_key", "html_article", 404, network
   */
  startAgent: async (scope: AgentScope, id: string, start: AgentStart) => request<AgentJob>("POST", `${agentPath(scope, id)}/ai`, start, {
    // AI 生成's provider's key, and the one its pictures are drawn with (generate_image)
    headers: await keysFor(async () => {
      // 問 AI draws nothing: only the provider's key goes
      if (scope === "ask" || scope === "review") return keysForChoice(await api.agentSettings());
      const [agent, image] = await Promise.all([api.agentSettings(), api.imageSettings()]);
      return [...new Set([...keysForChoice(agent), ...keysForImage(image)])];
    }),
  }),
  /** an article's or whiteboard's threads, the one used last first */
  /** a thread and its messages; pending: only the newest and what runs */
  agentThread: (scope: AgentScope, id: string, threadId: string, pending = false) =>
    request<AgentThreadView>("GET", `${agentPath(scope, id)}/ai/threads/${encodeURIComponent(threadId)}${pending ? "?pending=1" : ""}`),
  deleteAgentThread: (scope: AgentScope, id: string, threadId: string) =>
    request<void>("DELETE", `${agentPath(scope, id)}/ai/threads/${encodeURIComponent(threadId)}`),
  stopAgent: (scope: AgentScope, id: string, jobId: string) =>
    request<AgentJob>("POST", `${agentPath(scope, id)}/ai/jobs/${encodeURIComponent(jobId)}/stop`),
  /** puts back what a message wrote; ApiError "changed_since" (changed after it: nothing is written), "nothing_to_undo" */
  undoAgent: (scope: AgentScope, id: string, jobId: string) =>
    request<AgentJob>("POST", `${agentPath(scope, id)}/ai/jobs/${encodeURIComponent(jobId)}/undo`),
  /** AI 生成's provider, model and effort, on articles and whiteboards */
  /** what a message proposes, in full (an article's: as it was proposed on, and as it would be) */
  agentProposal: (scope: AgentScope, id: string, proposalId: string) =>
    request<ArticleProposal>("GET", `${agentPath(scope, id)}/ai/proposals/${encodeURIComponent(proposalId)}`),
  /** a board's proposal: each element it touches as the board has it and as it would be */
  boardProposal: (id: string, proposalId: string) =>
    request<BoardProposalView>("GET", `${agentPath("space", id)}/ai/proposals/${encodeURIComponent(proposalId)}`),
  /** writes what a proposal holds: 409 `changed_since` when it was changed after it was proposed (nothing is written) */
  applyAgentProposal: (scope: AgentScope, id: string, proposalId: string, pick?: { only: AgentPick; seen: number }) =>
    request<AgentJob>("POST", `${agentPath(scope, id)}/ai/proposals/${encodeURIComponent(proposalId)}/apply`, pick),
  rejectAgentProposal: (scope: AgentScope, id: string, proposalId: string) =>
    request<AgentJob>("POST", `${agentPath(scope, id)}/ai/proposals/${encodeURIComponent(proposalId)}/reject`),
  /** the threads, and the proposal that waits there (on whichever thread) */
  agentOverview: (scope: AgentScope, id: string) =>
    request<{ threads: AgentThread[]; waiting?: AgentWaiting }>("GET", `${agentPath(scope, id)}/ai/threads`),
  /** every AI conversation (問 AI's, each article's and board's), the one used last first, with the place's name */
  aiThreads: () => request<{ threads: AgentPlaceThread[] }>("GET", "/api/ai/threads").then((r) => r.threads),
  /** 和 AI 一起回顧: the day to ask about now (null: none); read once as the site opens */
  reviewInvite: () => request<{ invite: ReviewInvite | null }>("GET", "/api/review/invite").then((r) => r.invite),
  /** 今天不用: that day is not asked about again, on any device */
  dismissReview: (day: string) => request<void>("POST", "/api/review/invite/dismiss", { day }),
  /** the todos chosen of what a day's review offered (none: 都不用); ApiError "offer_gone" once answered or offered anew */
  answerReviewTodos: (day: string, answer: { offer: string; todos: { n: number; text: string }[] }) =>
    request<{ added: number }>("POST", `/api/review/${encodeURIComponent(day)}/todos`, answer),
  /** what the owner says of a todo the day's review asked about; ApiError "conflict" when it was changed elsewhere since */
  answerReviewAsk: (day: string, answer: { todo: string; base: number; state: TodoState }) =>
    request<TodoRecord>("POST", `/api/review/${encodeURIComponent(day)}/asks`, answer),
  /** a day's review threads, the questions planned, the note saved, and the todos asked about and offered */
  reviewThreads: (day: string) => request<ReviewThreads>("GET", `/api/review/${encodeURIComponent(day)}/ai/threads`),
  /** every proposal that waits for the owner, the newest first */
  waitingProposals: () => request<{ waiting: WaitingProposal[] }>("GET", "/api/proposals").then((r) => r.waiting),
  agentSettings: () => request<AiChoiceView>("GET", "/api/settings/agent"),
  saveAgentSettings: (input: AiChoiceInput) => request<AiChoiceView>("PUT", "/api/settings/agent", input),
  speechSettings: () => request<SpeechSettingsView>("GET", "/api/settings/groq"),
  backupSettings: () => request<BackupView>("GET", "/api/settings/backup"),
  /** the sync page's 立即備份: a snapshot to R2 now and the images and books waiting; ApiError "backup_off", "backup_busy" */
  backupNow: () => request<BackupView>("POST", "/api/backup/now"),
  /** 文章的版本歷史: an article's past versions, newest first */
  articleVersions: (id: string) => request<{ versions: ArticleVersionItem[] }>("GET", `/api/articles/${encodeURIComponent(id)}/versions`).then((r) => r.versions),
  articleVersion: (id: string, versionId: string) => request<ArticleVersion>("GET", `/api/articles/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}`),
  /** the article's words become the version's; ApiError "conflict" when it was changed since `base` */
  restoreArticleVersion: (id: string, versionId: string, base: number) =>
    request<{ article: ArticleRecord }>("POST", `/api/articles/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/restore`, { base }).then((r) => r.article),
  articleHistorySize: () => request<{ bytes: number }>("GET", "/api/article-history/size"),
  /** the trash (垃圾桶): deleted articles and spaces, kept 30 days */
  trash: () => request<TrashView>("GET", "/api/trash"),
  trashSize: () => request<{ count: number; bytes: number }>("GET", "/api/trash/size"),
  restoreFromTrash: (id: string) => request<{ item: { kind: "article" | "space"; id: string } }>("POST", `/api/trash/${encodeURIComponent(id)}/restore`),
  purgeFromTrash: (id: string) => request<{ purged: number }>("DELETE", `/api/trash/${encodeURIComponent(id)}`),
  emptyTrash: () => request<{ purged: number }>("DELETE", "/api/trash"),
  /** an uploaded image or video: whether anything but an article's old versions uses it */
  mediaStatus: (id: string) => request<{ kind: "image" | "video"; inUse: boolean }>("GET", `/api/media/${encodeURIComponent(id)}`),
  /** deletes it for good (版本歷史); 409 file_in_use when anything but old versions uses it */
  removeMedia: (id: string) => request<{ removed: true }>("DELETE", `/api/media/${encodeURIComponent(id)}`),
  /** whether an export (匯出所有資料) is being packed now; the zip itself is a plain download of EXPORT_URL */
  exportStatus: () => request<{ busy: boolean }>("GET", "/api/export/status"),
  saveSpeechSettings: (input: SpeechSettingsInput) => request<SpeechSettingsView>("PUT", "/api/settings/groq", input),
  /** tries a Groq key before this browser keeps it: ApiError "invalid_key" */
  checkSpeechKey: (apiKey: string) => request<{ ok: true }>("POST", "/api/settings/groq/check", { apiKey }),
  listFeeds: () => request<FeedListItem[]>("GET", "/api/feeds"),
  /** the feed at the address, or the one its page announces; an address subscribed to before returns that one */
  subscribeFeed: (url: string) => request<FeedSubscribeResult>("POST", "/api/feeds", { url }),
  renameFeed: (id: string, title: string) => request<FeedRecord>("PATCH", `/api/feeds/${encodeURIComponent(id)}`, { title }),
  /** groupId: null takes it out of its group; url: read it from another address (read first; refused as no_feed, already_subscribed…) */
  updateFeed: (id: string, patch: { title?: string; groupId?: string | null; url?: string }) =>
    request<FeedRecord>("PATCH", `/api/feeds/${encodeURIComponent(id)}`, patch),
  /** the owner's Excalidraw library; a save names the version it was read at (409 conflict otherwise) */
  getLibrary: () => request<{ items: unknown[]; version: number }>("GET", "/api/library"),
  saveLibrary: (items: unknown[], base: number) => request<{ items: unknown[]; version: number }>("PUT", "/api/library", { items, base }),
  /** 待辦: what is to be done; what was done or dropped */
  todos: () => request<TodoRecord[]>("GET", "/api/todos"),
  endedTodos: () => request<TodoRecord[]>("GET", "/api/todos?state=ended"),
  addTodo: (text: string) => request<TodoRecord>("POST", "/api/todos", { text }),
  /** the one worked on in this conversation of 問 AI, if any; a note that came of it, put on it */
  todoOfThread: (threadId: string) => request<TodoRecord[]>("GET", `/api/todos?thread=${encodeURIComponent(threadId)}`).then((l) => l[0] ?? null),
  addTodoNote: (id: string, article: string) => request<TodoRecord>("POST", `/api/todos/${encodeURIComponent(id)}/notes`, { article }),
  /** 409 conflict (with `current`) when it was changed since `base` */
  changeTodo: (id: string, change: { base: number; state?: TodoState; result?: string }) =>
    request<TodoRecord>("PATCH", `/api/todos/${encodeURIComponent(id)}`, change),
  listFeedGroups: () => request<FeedGroupRecord[]>("GET", "/api/feed-groups"),
  createFeedGroup: (name: string) => request<FeedGroupRecord>("POST", "/api/feed-groups", { name }),
  renameFeedGroup: (id: string, name: string) => request<FeedGroupRecord>("PATCH", `/api/feed-groups/${encodeURIComponent(id)}`, { name }),
  deleteFeedGroup: (id: string) => request<void>("DELETE", `/api/feed-groups/${encodeURIComponent(id)}`),
  unsubscribeFeed: (id: string) => request<void>("DELETE", `/api/feeds/${encodeURIComponent(id)}`),
  refreshFeed: (id: string) => request<FeedRefreshResult>("POST", `/api/feeds/${encodeURIComponent(id)}/refresh`),
  refreshFeeds: () => request<FeedRefreshResult[]>("POST", "/api/feeds/refresh"),
  importOpml: (opml: string) => request<OpmlImportRow[]>("POST", "/api/feeds/opml", { opml }),
  /**
   * what waits, newest first: the subscriptions' entries and what was sent in. feedId: one subscription's; source: what
   * was sent in under that name (null: 存網址)
   */
  inbox: (opts: { feedId?: string; source?: string | null } = {}) => {
    const q = opts.feedId ? `?feed=${encodeURIComponent(opts.feedId)}` : opts.source !== undefined ? `?source=${encodeURIComponent(opts.source ?? "")}` : "";
    return request<InboxItem[]>("GET", `/api/inbox${q}`);
  },
  /** 存網址 and each name things were sent in under, with how many wait */
  inboxSources: () => request<InboxSourceCount[]>("GET", "/api/inbox/sources"),
  /** 閱讀: the entry's full text fetched, kept in the inbox (or the article of the same address already in 文件) */
  readInboxItem: (id: string) => request<InboxReadResult>("POST", `/api/inbox/${encodeURIComponent(id)}/read`),
  /** as readInboxItem, from its page as the clipper extension drew it (a YouTube video, transcript and all) */
  clipInboxItem: (id: string, page: { title: string; html: string }) =>
    request<InboxReadResult>("POST", `/api/inbox/${encodeURIComponent(id)}/clip`, page),
  /** kept in 文件 (a folder; null: 未分類); fetched first when it has only its summary */
  keepInboxItem: (id: string, folderId: string | null) =>
    request<{ article: ArticleRecord; existing: boolean }>("POST", `/api/inbox/${encodeURIComponent(id)}/keep`, { folderId }),
  /** an article in the inbox as it is read there; 404 with `inDocs` once it is kept in 文件 */
  inboxArticle: (id: string) => request<ArticleRecord>("GET", `/api/inbox/${encodeURIComponent(id)}`).then(read, offDevice(id)),
  /** every entry the subscription has waiting (not those read) */
  skipFeed: (id: string) => request<{ skipped: number }>("POST", `/api/feeds/${encodeURIComponent(id)}/skip-all`),
  skipInboxItem: (id: string) => request<void>("POST", `/api/inbox/${encodeURIComponent(id)}/skip`).then(heard(() => void dropArticle(id))),
  /** a skip undone (復原) */
  unskipInboxItem: (id: string) => request<void>("POST", `/api/inbox/${encodeURIComponent(id)}/unskip`),
  /** entries already skipped or kept, the latest first; feedId: one subscription's */
  /** feedId: one subscription's; source: what was sent in under that name (null: 存網址) */
  handledInbox: (state: HandledInboxState, of: { feedId?: string; source?: string | null } = {}) =>
    request<InboxItem[]>("GET", `/api/inbox?state=${state}${of.feedId ? `&feed=${encodeURIComponent(of.feedId)}` : ""}${
      of.source !== undefined ? `&source=${encodeURIComponent(of.source ?? "")}` : ""}`),
  /** a skipped entry back in the inbox */
  restoreInboxItem: (id: string) => request<void>("POST", `/api/inbox/${encodeURIComponent(id)}/restore`),
  search: (q: string, limit = 30) =>
    request<SearchResult>("GET", `/api/search?q=${encodeURIComponent(q)}&limit=${limit}`).then(heard<SearchResult>(noteSearch)),
  /** read or added last first */
  listEbooks: () => request<EbookRecord[]>("GET", "/api/books"),
  /** a page of the card wall (/cards), the latest edited first; `before` is the last page's `next` */
  listCards: (q: { kind?: CardWallKind; space?: string; q?: string; before?: string; limit?: number }) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined) params.set(k, String(v));
    return request<CardWallPage>("GET", `/api/cards${params.size ? `?${params}` : ""}`);
  },
  getEbook: (id: string) => request<EbookRecord>("GET", ebookPath(id)),
  /** an e-book's contents (its parts are pages or chapters, as 問 AI's read_book counts them); 404 no file, 422 unreadable */
  ebookContents: (id: string) =>
    request<{ book: { title: string }; unit: "page" | "chapter"; total: number; toc: { title: string; at: number }[] }>("GET", `${ebookPath(id)}/text?max=1`)
      .then((r) => ({ title: r.book.title, unit: r.unit, total: r.total, toc: r.toc })),
  /** books on the shelf without a file (the blog's 書架) */
  listBooks: () => request<BookRecord[]>("GET", "/api/listed-books"),
  getBook: (id: string) => request<BookRecord>("GET", bookPath(id)),
  /** the shelf's categories (類型), in the owner's order */
  listBookCategories: () => request<BookCategoryRecord[]>("GET", "/api/book-categories"),
  /** 409 category_taken, 400 invalid_name */
  createBookCategory: (name: string) => request<BookCategoryRecord>("POST", "/api/book-categories", { name }),
  /** with every book in it; 409 category_taken */
  renameBookCategory: (id: string, name: string) =>
    request<BookCategoryRecord>("PATCH", `/api/book-categories/${encodeURIComponent(id)}`, { name }),
  /** every category, first to last; 409 category_order_changed */
  orderBookCategories: (ids: string[]) => request<BookCategoryRecord[]>("PUT", "/api/book-categories/order", { ids }),
  /** its books go to `moveTo` (another category's id), else have none */
  deleteBookCategory: (id: string, moveTo?: string) =>
    request<void>("DELETE", `/api/book-categories/${encodeURIComponent(id)}${moveTo ? `?moveTo=${encodeURIComponent(moveTo)}` : ""}`),
  createBook: (input: { title: string; author?: string; category?: string }) =>
    request<BookRecord>("POST", "/api/listed-books", input),
  /** 409 conflict when it was changed since `base` */
  editBook: (id: string, base: number, edit: BookEdit, opts: { keepalive?: boolean } = {}) => request<BookRecord>("PATCH", bookPath(id), { base, ...edit }, opts),
  deleteBook: (id: string) => request<void>("DELETE", bookPath(id)),
  /** an image the owner picked as its cover */
  setBookCover: (id: string, image: Blob) => putImage<BookRecord>(`${bookPath(id)}/cover`, image),
  /** its file is that e-book's */
  attachEbook: (id: string, bookId: string) => request<BookRecord>("PUT", `${bookPath(id)}/book`, { bookId }),
  /** takes its file off: the e-book is deleted */
  unlinkEbook: (id: string) => request<BookRecord>("DELETE", `${bookPath(id)}/book`),
  uploadEbook,
  renameEbook: (id: string, base: number, title: string) => request<EbookRecord>("PATCH", ebookPath(id), { base, title }),
  /** null takes it off */
  setEbookCategory: (id: string, base: number, category: string | null) => request<EbookRecord>("PATCH", ebookPath(id), { base, category }),
  deleteEbook: (id: string) => request<void>("DELETE", ebookPath(id)),
  /** where the reader is; keepalive for the last one, sent as the page goes away */
  recordProgress: (id: string, progress: EbookProgress, opts: { keepalive?: boolean } = {}) =>
    request<void>("PUT", `${ebookPath(id)}/progress`, progress, opts),
  /** a cover the reader drew from the first page, for a book that had none */
  setEbookCover: (id: string, image: Blob) => putImage<EbookRecord>(`${ebookPath(id)}/cover`, image),
  ebookRelations: (id: string) => request<EbookRelations>("GET", `${ebookPath(id)}/relations`),
  /** a book's or article's highlights, in the order they were made; without `docId`, the 50 made last */
  listHighlights: (docId?: string) =>
    request<HighlightItem[]>("GET", docId ? `/api/highlights?doc=${encodeURIComponent(docId)}` : "/api/highlights"),
  /** those whose words, book or article, where or source match `q`, best first; the 50 made last when it is blank */
  findHighlights: (q: string) =>
    request<HighlightItem[]>("GET", q.trim() ? `/api/highlights?q=${encodeURIComponent(q.trim())}` : "/api/highlights"),
  /** one card as the card wall shows it (a highlight's card by the highlight's id) */
  getCard: (id: string) => request<WallCard>("GET", `/api/cards/${encodeURIComponent(id)}`),
  /** a new sticky note in no board (an article's [[ 建立卡片): its card as the card wall shows it */
  createCard: (card: { title?: string; text: string }) => request<{ card: WallCard }>("POST", "/api/cards", card),
  /** a sticky's text and colour, an embed's title and link, from the card wall: every copy changes (409 conflict carries the card) */
  editCard: (elementId: string, change: { base: number; text?: string; color?: string }) =>
    request<{ card: WallCard }>("PATCH", `/api/cards/${encodeURIComponent(elementId)}`, change),
  /** a sticky or an embed out of every space it is in (409 conflict carries the card) */
  deleteCard: (elementId: string, base: number) =>
    request<void>("DELETE", `/api/cards/${encodeURIComponent(elementId)}?base=${base}`),
  getHighlight: (id: string) => request<HighlightItem>("GET", highlightPath(id)),
  createHighlight: (input: HighlightInput) => request<HighlightItem>("POST", "/api/highlights", input),
  /** refused when based on an older version: an ApiError "conflict" whose body's `highlight` is the highlight as it is now */
  editHighlight: (id: string, change: HighlightChange) => request<HighlightItem>("PATCH", highlightPath(id), change),
  /** with every card of it: each space it was taken out of, at its new revision */
  deleteHighlight: (id: string) =>
    request<{ removed: { spaceId: string; elementId: string; revision: number }[] }>("DELETE", highlightPath(id)),
  /** shows a highlight in a space as a new card of it, centred on `center` (else right of what the space holds) */
  placeHighlight: (spaceId: string, highlightId: string, center?: { x: number; y: number }) =>
    request<{ element: ElementRecord; revision: number }>(
      "POST", `${spacePath(spaceId)}/highlights`, { highlightId, ...(center ? { center } : {}) }),
  /** 送到文章: a highlight as a blockquote at the end of an article of 文件; the article as it is now */
  putHighlightInArticle: (articleId: string, highlightId: string) =>
    request<ArticleRecord>("POST", `${articlePath(articleId)}/highlights`, { highlightId }),
};
