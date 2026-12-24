import type {
  ArticleImportResult, ArticleListItem, BookRecord, EbookRecord, HighlightColor, HighlightDoc, HighlightItem, ArticleRecord, CardPlacement, ElementRecord, ElementSummary, FeedListItem, FeedRecord, FeedRefreshResult, FeedSubscribeResult,
  FolderRecord, InboxItem, OpmlImportRow, SaveBatch, SaveResult, SearchResult, SpaceGroupRecord, SpaceRecord, TranslationProgress, AiChoiceView, RequestKeys,
} from "@think/shared";
import { KEY_OWNERS, keyHeaders } from "@think/shared";
import { AI_KEY_ENV, insecureUrl, type Settings } from "./config";
import { CliError, type Io } from "./io";

export interface FileMeta { id: string; width: number; height: number }

/** why `think article save` (or a subscription) could not read a page, by the server's error code */
const IMPORT_FAILURE: Record<string, string> = {
  invalid_url: "網址要是 http:// 或 https:// 開頭的完整網址",
  blocked_address: "這個網址指向內部網路，不能存",
  fetch_failed: "抓不到這個網頁：網站沒有回應、找不到，或拒絕了",
  timeout: "網站回應太慢（超過 10 秒），請稍後再試",
  too_large: "這個網頁太大了，存不下",
  not_html: "這個網址不是網頁（例如 PDF 或圖片），目前不能存",
  no_content: "這個網頁找不到可以閱讀的正文",
  no_feed: "這個網址找不到 RSS 或 Atom 訂閱（網站沒有提供，或網址不對）",
  busy: "伺服器正在處理很多網頁，請稍後再試",
};

/** why `think card place` or `think card unshare` was refused, by the server's error code */
const CARD_FAILURE: Record<string, string> = {
  card_not_found: "找不到這張卡（不存在、已刪除，或不是便利貼：只有便利貼能放進多個 space，嵌入在每個白板各自一份；畫線卡要在網站上用「畫線」放進 space）",
  already_in_space: "這張卡已經在這個 space 了",
};

/** why a book could not be read, or a highlight made, by the server's error code */
const BOOK_FAILURE: Record<string, string> = {
  quote_not_found: "在原文裡找不到這段字：引文要照 think book read／think article read 讀到的原文（標點也一樣，空白不算），不能改寫或摘要。什麼都沒有建",
  quote_spans_chapters: "這段字跨了兩章：EPUB 的畫線要在同一章裡，請分成兩條。什麼都沒有建",
  article_in_inbox: "這篇文章在收件匣裡，收件匣的文章不能畫線：先用 think inbox keep 放到文件",
  doc_not_found: "找不到這本書或這篇文章（用 think books、think articles 找）",
  no_book_file: "這本書的電子書檔不在伺服器上，讀不到",
  no_text: "這本書讀不到文字（可能是掃描的 PDF，只有圖片）",
  book_unreadable: "這本書的檔案打不開（可能損壞或加密）",
  wrong_board_kind: "這個白板不是自由白板：畫線卡只能放在自由白板；心智圖等請在節點的字裡寫 [[畫線 id|短的引文]] 提及它",
};

const explain = (status: number, code: string | undefined): string => {
  if (code && BOOK_FAILURE[code]) return BOOK_FAILURE[code]!;
  if (code && IMPORT_FAILURE[code]) return IMPORT_FAILURE[code]!;
  if (code && CARD_FAILURE[code]) return CARD_FAILURE[code]!;
  if (status === 401) return "token 錯誤或未設定：用 `think login --url <網址> --token <token>` 設定，或設環境變數 THINK_TOKEN";
  if (status === 429) return "錯誤的 token 嘗試太多次，請一分鐘後再試";
  if (status === 404) return "找不到（不存在、已刪除，或 token 不是擁有者的）";
  if (status === 413) return "內容太大";
  if (status === 415) return "不支援的圖片格式（支援 SVG、PNG、JPEG、WebP、GIF）";
  return `伺服器回應 ${status}${code ? `（${code}）` : ""}`;
};

/** a 互動頁 as the CLI sees it */
export interface HtmlPageInfo { id: string; title: string; bytes: number }

export function createApi(io: Io, settings: Settings) {
  /** the proposal this command's writes went into, when they were not written (the last one) */
  let proposed: { places: number; url: string } | undefined;
  async function request<T>(method: string, path: string, body?: unknown, contentType = "application/json", more: Record<string, string> = {}): Promise<T> {
    if (!settings.url) throw new CliError("還沒有設定 Think Space 的網址：用 `think login --url <網址> --token-stdin`，或設環境變數 THINK_URL");
    // an AI key sent along is as secret as the token
    const insecure = (settings.token || Object.keys(more).length > 0) && insecureUrl(settings.url);
    if (insecure) throw new CliError(insecure);
    // without --yes: a change of what is there is proposed, and what waits is read as proposed
    const headers: Record<string, string> = { ...(settings.yes ? {} : { "x-think-propose": "yes" }), ...more };
    if (settings.token) headers.authorization = `Bearer ${settings.token}`;
    if (body !== undefined) headers["content-type"] = contentType;
    let res: Response;
    try {
      res = await io.fetch(`${settings.url}${path}`, {
        method, headers,
        body: body === undefined ? undefined : contentType === "application/json" ? JSON.stringify(body) : (body as BodyInit),
      });
    } catch (err) {
      throw new CliError(`連不上 ${settings.url}：${err instanceof Error ? err.message : String(err)}`);
    }
    if (res.status === 204) return undefined as T;
    if (res.status === 409 && (await res.clone().json().catch(() => null))?.error === "proposal_waiting") {
      throw new CliError("這裡已經有另一份等你同意的提議（不是 CLI 提的）。先到網站決定它，或加 --yes 直接寫入。什麼都沒有改。", 1, { error: "proposal_waiting" });
    }
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (res.status === 409 && json?.error === "conflict") {
      throw new CliError("這篇文章在你讀取之後被改過，沒有寫入。請先 `think article read <id>` 取得最新內容與 version 再改。",
        3, { error: "conflict", version: json.version });
    }
    if (json?.error === "no_api_key") {
      throw new CliError(`翻譯要帶 AI key（伺服器不存 key）：把網站「設定 › AI」選的那家的 key 放在環境變數 ${Object.values(AI_KEY_ENV).join("、")} 裡對應的那個。`
        + "也可以在本機翻好，再用 think article translation set 上傳。", 1, { error: "no_api_key" });
    }
    if (json?.error === "mentions_changed") {
      throw new CliError(`譯文少了原文的提及 [[${json.missing}|…]]：提及要原樣保留（[[id|顯示文字]] 整段照抄）。確定要上傳就加 --force。`,
        1, { error: "mentions_changed", missing: json.missing });
    }
    if (res.status === 409 && json?.error === "already_saved") {
      throw new CliError(`已經有文章用這個網址：${json.article?.title ?? ""}（${json.article?.id ?? ""}），同一個網址只存一篇`,
        1, { error: "already_saved", article: json.article });
    }
    if (json?.error === "not_in_inbox") {
      throw new CliError("只有收件匣裡的文章能翻譯（文件裡的文章不翻譯）。可以在本機翻好，再用 think article translation set 上傳。",
        1, { error: "not_in_inbox" });
    }
    if (json?.error === "html_article" && path === "/api/highlights") throw new CliError("HTML 文章不能畫線", 1, { error: "html_article" });
    if (json?.error === "html_article") {
      throw new CliError("這是 HTML 文章：只能換整份 HTML（--file），不能翻譯或改成 markdown", 1, { error: "html_article" });
    }
    if (json?.error === "pdf_article") {
      throw new CliError("這是 PDF 文章：內文是 PDF 裡的字，只能改標題，不能改內文或翻譯", 1, { error: "pdf_article" });
    }
    if (res.status === 415 && json?.error === "not_html") {
      throw new CliError("這不是 HTML 檔：互動頁要是一個 UTF-8、以標籤開頭的 HTML 檔", 1, { error: "not_html" });
    }
    if (json?.error === "not_html") throw new CliError("這篇是 markdown 文章，不是 HTML", 1, { error: "not_html" });
    if (json?.error === "too_long") throw new CliError("這篇太長，原文加譯文放不下", 1, { error: "too_long" });
    if (json?.error === "folder_not_empty") throw new CliError("資料夾裡還有資料夾或文章，清空後才能刪除");
    if (json?.error === "folder_cycle") throw new CliError("不能把資料夾移到它自己或它底下的資料夾裡");
    if (json?.error === "ai_busy") throw new CliError("網站上的 AI 生成正在改這裡，等它結束再試。什麼都沒有改。", 1, { error: "ai_busy" });
    if (!res.ok) throw new CliError(explain(res.status, json?.error), 1, json?.error && BOOK_FAILURE[json.error] ? { error: json.error } : undefined);
    // 202 with `proposed`: not written, kept as a proposal for the owner to apply on the site
    if (res.status === 202 && json?.proposed && typeof json.proposed.places === "number") {
      const at = /^\/api\/(spaces|articles)\/([^/?]+)/.exec(path);
      proposed = { places: json.proposed.places, url: at ? `${settings.url}/${at[1] === "spaces" ? "s" : "read"}/${at[2]}` : settings.url };
    }
    return json as T;
  }
  const space = (id: string) => `/api/spaces/${encodeURIComponent(id)}`;
  const group = (id: string) => `/api/groups/${encodeURIComponent(id)}`;
  const folder = (id: string) => `/api/folders/${encodeURIComponent(id)}`;
  const article = (id: string) => `/api/articles/${encodeURIComponent(id)}`;
  const feed = (id: string) => `/api/feeds/${encodeURIComponent(id)}`;
  const inboxItem = (id: string) => `/api/inbox/${encodeURIComponent(id)}`;

  return {
    url: settings.url,
    proposed: () => proposed,
    listSpaces: () => request<SpaceRecord[]>("GET", "/api/spaces"),
    createSpace: (name: string) => request<SpaceRecord>("POST", "/api/spaces", { name }),
    /** groupId: null takes the space out of its group */
    patchSpace: (id: string, patch: { name?: string; groupId?: string | null }) => request<SpaceRecord>("PATCH", space(id), patch),
    deleteSpace: (id: string) => request<void>("DELETE", space(id)),
    listGroups: () => request<SpaceGroupRecord[]>("GET", "/api/groups"),
    createGroup: (name: string) => request<SpaceGroupRecord>("POST", "/api/groups", { name }),
    patchGroup: (id: string, patch: { name: string }) => request<SpaceGroupRecord>("PATCH", group(id), patch),
    deleteGroup: (id: string) => request<void>("DELETE", group(id)),
    /** sharedCards: for each shared card here (by element id), its copies in the other spaces */
    elements: (id: string) => request<{
      space: SpaceRecord; elements: ElementRecord[]; revision: number; sharedCards: Record<string, CardPlacement[]>;
      /** with a proposal that waits for the owner in it (not read so with --yes) */
      proposed?: true;
    }>("GET", `${space(id)}/elements`),
    save: (id: string, batch: SaveBatch) => request<SaveResult>("PUT", `${space(id)}/elements`, batch),
    /** shows a card of another space here too, as a copy kept in step with it, to the right of what is there */
    placeCard: (spaceId: string, from: string) =>
      request<{ element: ElementRecord; revision: number }>("POST", `${space(spaceId)}/cards`, { from }),
    /** makes this space's copy of a shared card its own again */
    unshareCard: (spaceId: string, elementId: string) =>
      request<{ ok: true }>("POST", `${space(spaceId)}/elements/${encodeURIComponent(elementId)}/unshare`),
    /** what each id is (an element, a space or an article) and where; a shared card's copies are its placements */
    lookup: (ids: string[]) => request<ElementSummary[]>("GET", `/api/elements/lookup?ids=${ids.map(encodeURIComponent).join(",")}`),
    upload: (bytes: Uint8Array, contentType: string) => request<FileMeta>("POST", "/api/files", bytes, contentType),
    /** a 互動頁 (a self-contained HTML page); the same file uploaded before comes back as that page (existing) */
    uploadPage: (bytes: Uint8Array, title?: string) => request<HtmlPageInfo & { existing: boolean }>(
      "POST", `/api/pages${title ? `?title=${encodeURIComponent(title)}` : ""}`, bytes, "text/html; charset=utf-8"),
    pageInfo: (id: string) => request<HtmlPageInfo>("GET", `/api/pages/${encodeURIComponent(id)}/info`),
    listFolders: () => request<FolderRecord[]>("GET", "/api/folders"),
    createFolder: (name: string, parentId?: string) => request<FolderRecord>("POST", "/api/folders", { name, parentId }),
    /** parentId null: to the top */
    patchFolder: (id: string, patch: { name?: string; parentId?: string | null }) => request<FolderRecord>("PATCH", folder(id), patch),
    deleteFolder: (id: string) => request<void>("DELETE", folder(id)),
    /** folderId null: 未分類 only */
    listArticles: (folderId?: string | null) =>
      request<ArticleListItem[]>("GET", `/api/articles${folderId === undefined ? "" : `?folder=${folderId === null ? "none" : encodeURIComponent(folderId)}`}`),
    getArticle: (id: string) => request<ArticleRecord>("GET", article(id)),
    /** the server fetches the page; an address saved before returns that article (existing: true) */
    importArticle: (url: string, folderId?: string) =>
      request<ArticleImportResult>("POST", "/api/articles/import", { url, ...(folderId ? { folderId } : {}) }),
    createArticle: (input: { title?: string; body: string; folderId?: string; format?: "html" }) => request<ArticleRecord>("POST", "/api/articles", input),
    /** a conflict (someone changed it after `base`) throws with exit code 3 */
    patchArticle: (id: string, patch: { base?: number; title?: string; body?: string; folderId?: string | null; audioUrl?: string | null; sourceUrl?: string | null; publishedOn?: string | null; summary?: string | null }) =>
      request<ArticleRecord>("PATCH", article(id), patch),
    deleteArticle: (id: string) => request<void>("DELETE", article(id)),
    /** which provider and model AI 翻譯 uses (the key is not the server's: it comes with translateArticle) */
    aiSettings: () => request<AiChoiceView>("GET", "/api/settings/ai"),
    /**
     * starts translating it into Traditional Chinese (a run already going is returned). The server keeps no key
     * (2026-11-18): `keys` go in the X-Think-Key-* headers of this one request, and the server holds the one it uses
     * until the translation ends
     */
    translateArticle: (id: string, keys: RequestKeys) =>
      request<TranslationProgress>("POST", `${article(id)}/translate`, undefined, "application/json", keyHeaders(keys, KEY_OWNERS)),
    translationProgress: (id: string) => request<TranslationProgress>("GET", `${article(id)}/translation`),
    /** a translation made elsewhere, in place of the article; base: the article's version it was made from (else a conflict) */
    uploadTranslation: (id: string, t: { title?: string; body: string; base: number; force?: boolean }) =>
      request<ArticleRecord>("PUT", `${article(id)}/translation`, t),
    /** the books on the shelf (書的資訊; an e-book file is bookId) */
    listBooks: () => request<BookRecord[]>("GET", "/api/listed-books"),
    /** the e-book files */
    listEbooks: () => request<EbookRecord[]>("GET", "/api/books"),
    /** an e-book's words, by pages (PDF) or chapters (EPUB); with find: where some words are in it */
    bookText: (ebookId: string, q: { from?: number; at?: number; max?: number; find?: string }) => {
      const query = Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
      return request<any>("GET", `/api/books/${encodeURIComponent(ebookId)}/text${query ? `?${query}` : ""}`);
    },
    /** a book's or article's highlights (doc), or the newest */
    highlights: (doc?: string) => request<HighlightItem[]>("GET", `/api/highlights${doc ? `?doc=${encodeURIComponent(doc)}` : ""}`),
    /** locate: the server finds the quote in the book or article and puts the highlight there */
    createHighlight: (input: { quote: string; color?: HighlightColor; doc?: HighlightDoc; source?: string; locate?: true; near?: number }) =>
      request<HighlightItem>("POST", "/api/highlights", input),
    getHighlight: (id: string) => request<HighlightItem>("GET", `/api/highlights/${encodeURIComponent(id)}`),
    listFeeds: () => request<FeedListItem[]>("GET", "/api/feeds"),
    /** the owner's Excalidraw library (素材庫), as the canvas keeps it */
    library: () => request<{ items: unknown[]; version: number }>("GET", "/api/library"),
    /** a site's address finds its feed; an address subscribed before returns that subscription (existing: true) */
    subscribeFeed: (url: string) => request<FeedSubscribeResult>("POST", "/api/feeds", { url }),
    renameFeed: (id: string, title: string) => request<FeedRecord>("PATCH", feed(id), { title }),
    unsubscribeFeed: (id: string) => request<void>("DELETE", feed(id)),
    refreshFeed: (id: string) => request<FeedRefreshResult>("POST", `${feed(id)}/refresh`),
    refreshFeeds: () => request<FeedRefreshResult[]>("POST", "/api/feeds/refresh"),
    importOpml: (opml: string) => request<OpmlImportRow[]>("POST", "/api/feeds/opml", { opml }),
    inbox: (feedId?: string) => request<InboxItem[]>("GET", `/api/inbox${feedId ? `?feed=${encodeURIComponent(feedId)}` : ""}`),
    saveInboxItem: (id: string, folderId?: string) =>
      request<{ item: InboxItem; article: ArticleImportResult }>("POST", `${inboxItem(id)}/save`, folderId ? { folderId } : {}),
    /** an inbox entry (or article) read: its full text fetched, still in the inbox; inDocs: it was kept in 文件 before */
    readInboxItem: (id: string) => request<{ article: { id: string; title: string }; inDocs: boolean }>("POST", `${inboxItem(id)}/read`),
    /** kept in 文件, in a folder (none: 未分類); fetched first when it has only its summary */
    keepInboxItem: (id: string, folderId?: string) =>
      request<ArticleImportResult>("POST", `${inboxItem(id)}/keep`, folderId ? { folderId } : {}),
    /** an article still in the inbox, as it is read there */
    inboxArticle: (id: string) => request<ArticleRecord>("GET", inboxItem(id)),
    /** content of any format into the inbox; the same key replaces what is still there */
    sendToInbox: (input: { title?: string; body: string; format?: "html"; sourceUrl?: string; source?: string; key?: string }) =>
      request<{ replaced: boolean; article: ArticleRecord }>("POST", "/api/inbox/articles", input),
    skipFeed: (id: string) => request<{ skipped: number }>("POST", `${feed(id)}/skip-all`),
    skipInboxItem: (id: string) => request<void>("POST", `${inboxItem(id)}/skip`),
    unskipInboxItem: (id: string) => request<void>("POST", `${inboxItem(id)}/unskip`),
    /** limit: at most this many cards, articles, books and highlights each (the server's default is 30) */
    search: (q: string, limit?: number) =>
      request<SearchResult>("GET", `/api/search?q=${encodeURIComponent(q)}${limit === undefined ? "" : `&limit=${limit}`}`),
    /** tells whether the token works: the server answers everyone, and only the owner's token is owner: true */
    async ownerCheck() {
      // null: a 200 that is not JSON (not a Think Space server)
      const me = await request<{ owner?: boolean } | null>("GET", "/api/auth/me");
      if (me?.owner !== true) throw new CliError(explain(401, undefined));
    },
  };
}

export type Api = ReturnType<typeof createApi>;
