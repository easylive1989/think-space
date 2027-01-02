import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { describeElements, describeLoopDiagram, describeLibraryItem, describeMindMap, articleWords, libraryItemMatches, libraryItemsOf, MENTION_RE, spaceBounds } from "@think/shared";
import type { Services } from "../services";
import type { Searcher } from "../search/search";
import type { RelationsReader } from "../infrastructure/sqlite/relations";
import { answer, bookFailure, findEbook, findFolder, findSpace as findSpaceIn, pathOf, refusal, todoRow, todosUrl } from "./common";
import { findInBook, readBook } from "../application/book-reading";
import { BOOK_FIND_MAX, BOOK_READ_DEFAULT, BOOK_READ_MAX } from "../domain/book-text";
import { registerWriteTools, type ImageUploads, type PageUploads } from "./write-tools";

/** what the tools read: the use cases and the readers the site's own pages use, as the owner */
export interface McpReaders {
  services: Services;
  search: Searcher;
  relations: RelationsReader;
  /** the site's address, for links Claude can hand on */
  site: string;
  /**
   * whether this caller may add and change things: a connection the owner allowed to (也允許修改), or the site's API
   * token. The writing tools are listed for everyone; they refuse anyone else, saying how to be allowed
   */
  canWrite: boolean;
  /** how upload_image stores images (absent: it cannot) */
  images?: ImageUploads;
  /** how upload_page stores 互動頁 (absent: it cannot) */
  pages?: PageUploads;
  /**
   * who is at the other end ("Claude", "ChatGPT"…): what it writes of an article or a board that is there is proposed,
   * for the owner to apply on the site. Absent: it writes at once (an API token that said so)
   */
  proposes?: string;
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/**
 * The Claude connector's tools. Each reads what the owner sees on the site, through the same use cases; the writing
 * ones (mcp/write-tools.ts) add and change, never delete. 介面上 space 叫「白板」, which the descriptions say so Claude matches the owner's words.
 */
export function createMcpServer({ services, search, relations, site, canWrite, images, pages, proposes }: McpReaders): McpServer {
  const server = new McpServer(
    { name: "think-space", title: "Think Space", version: "1.0.0" },
    { instructions:
      "Think Space 是使用者的閱讀與思考工作區：白板（程式裡叫 space，裡面有便利貼、框、箭頭、嵌入、畫線卡）、文件（資料夾與文章、筆記）、"
      + "收件匣（RSS 訂閱、存的網址與送進來的內容：30 天內沒放到文件就刪掉；放到文件後才能編輯、提及、畫線）、書庫與畫線。文字裡的 [[id|顯示文字]] 是提及，用 lookup 查它指到什麼。回答時附上網址讓使用者點。"
      + "可以新增筆記與資料夾、改文章、存網址、把內容送進收件匣（add_to_inbox）、處理收件匣（放到文件、略過）、新增待辦（add_todo；list_todos 列出）、建白板（自由白板；心智圖：用 add_to_mindmap、update_mindmap 加與改節點；系統循環圖：用 add_to_loopdiagram、update_loopdiagram 加與改變數、連線和迴路的名稱）、在白板上加卡片、箭頭與 Excalidraw 的圖形、文字、線、手繪、放素材庫的元件（list_library 列出）、上傳圖片（upload_image：放上白板或寫進文章）、改卡片（使用者授權時允許修改才行）；不能刪除任何東西。"
      + "書庫：read_book 讀有電子書檔的書（PDF 一頁一頁、EPUB 一章一章，find 找字），add_highlights 照原文劃下句子（直接建立，畫在書的那個位置）；"
      + "把一本書的畫線整理成心智圖時，節點的字寫 [[畫線 id|短的引文]] 提及畫線，自由白板可以用 add_to_space 的 {type: \"highlight\"} 放畫線卡。"
      + "在白板上畫東西時，優先用 Excalidraw 的原生元件（矩形、菱形、橢圓與裡面的字、獨立文字、線、箭頭）與素材庫的元件（先用 list_library 看有沒有合適的，例如人物、伺服器、資料庫）；卡片（便利貼）只在那個概念非常重要時才用，例如整張圖的核心想法、要被搜尋到或被提及的重點。"
      + "改文章或卡片要帶讀到的 version：別人先改過就是衝突、什麼都不寫，重讀再改。"
      + (proposes === undefined ? "" : "改既有的文章、在既有的白板上加或改東西，都不會直接寫入：會變成一份提議（工具的回答帶 proposed: true），"
        + "使用者在 Think Space 打開那篇文章或那個白板、看過差異並同意後才套用。之後 read_article、read_space 讀到的是含提議的內容（proposed: true），可以接著改同一份。"
        + "提議之後要告訴使用者：還沒有寫入，請到回答裡的網址看並同意。新增的東西（新筆記、新白板、收件匣、待辦、上傳的圖片）照舊直接建立。") },
  );
  const spaceUrl = (id: string) => `${site}/s/${id}`;
  const articleUrl = (id: string) => `${site}/read/${id}`;
  const inboxUrl = (id: string) => `${site}/inbox/read/${id}`;

  const findSpace = (ref: string) => findSpaceIn(services, ref);

  server.registerTool("search", {
    title: "搜尋",
    description: "全域搜尋所有白板、卡片、文章與筆記、書（只比對書名與作者）與畫線，和網站上的搜尋一樣。",
    inputSchema: { query: z.string().trim().min(1).max(200).describe("要找的字"), limit: z.number().int().min(1).max(100).optional().describe("每一類最多幾筆，預設 30") },
    annotations: READ_ONLY,
  }, ({ query, limit }) => {
    const r = search.search(query, { limit: limit ?? 30 });
    // the site's answer, without what only its page draws (highlighted spans, relations)
    return answer({
      spaces: r.spaces.map((s) => ({ id: s.id, name: s.name, url: spaceUrl(s.id) })),
      cards: r.elements.map((h) => ({
        id: h.element.id, kind: h.element.kind, text: h.snippet.text, spaceId: h.element.spaceId, space: h.element.spaceName,
        url: `${spaceUrl(h.element.spaceId)}?focus=${h.element.id}`,
      })),
      articles: r.articles.map((h) => ({
        id: h.article.id, title: h.article.label, folder: h.article.folderPath || null, text: h.snippet.text, url: articleUrl(h.article.id),
      })),
      books: r.books.map((h) => ({ id: h.book.bookId, title: h.book.label, author: h.author ?? null, format: h.book.format, url: `${site}/books/${h.book.bookId}` })),
      highlights: r.highlights.map((h) => ({ id: h.highlight.id, quote: h.snippet.text, source: h.highlight.label, color: h.highlight.color })),
    });
  });

  server.registerTool("list_spaces", {
    title: "列出白板",
    description: "列出所有白板（space）：id、名稱、所在的分區（group）、最後修改時間，最近改的在前。",
    annotations: READ_ONLY,
  }, () => {
    const groups = new Map(services.groups.list().map((g) => [g.id, g.name]));
    return answer(services.spaces.list()
      .sort((a, b) => b.editedAt - a.editedAt)
      .map((s) => ({
        id: s.id, name: s.name, ...(s.kind ? { kind: s.kind } : {}), group: s.groupId ? groups.get(s.groupId) ?? null : null,
        editedAt: new Date(s.editedAt).toISOString(), url: spaceUrl(s.id),
      })));
  });

  server.registerTool("read_space", {
    title: "讀白板",
    description: "讀整個白板：每個元素的 id、version（update_card 要用）、種類（sticky 便利貼、frame 框、arrow 箭頭、embed 嵌入、quote 畫線卡、board 白板卡、reading 文章卡（article 是文章 id）、image 圖片、shape 圖形）、位置、大小、文字、所在的框、箭頭兩端、提及；圖形帶 shapeType、label（裡面的字）、stroke、fill，線帶 points。心智圖（space.kind 是 mindmap）不列元素，給 root：一棵巢狀的樹（root 是中心主題），每個節點有 id、version（update_mindmap 要用）、text、children（子節點，照順序）、mentions，主分支可能有 color，收合的有 folded（子節點照樣列出），中心可能有 layout；用 add_to_mindmap、update_mindmap 改。系統循環圖（space.kind 是 loops）也不列元素，給 chart（id、version：替迴路取名字時用）、variables（變數，照做出來的順序：id、version、text，可能有 color、mentions）、links（連線：id、version、from 是原因、to 是結果，sign 是 + 同方向或 - 反方向，可能有 delay）與 loops（從連線找到的迴路：label 如 R1、B1，kind 是 R 增強或 B 調節，可能有 name、hidden，variables 與 links 是它依序經過的變數與連線；太多時有 more）；用 add_to_loopdiagram、update_loopdiagram 改。",
    inputSchema: {
      space: z.string().min(1).describe("白板的 id 或完整名稱"),
      full: z.boolean().optional().describe("給全文；預設長的文字只給前 200 字"),
    },
    annotations: READ_ONLY,
  }, ({ space: ref, full }) => {
    const found = findSpace(ref);
    if (!found.space) return refusal(found.error!);
    // (with what waits for the owner's yes: the next write goes on from it)
    const opened = proposes === undefined ? services.canvas.open(found.space.id) : services.outside.board(found.space.id);
    if (!opened) return refusal(`找不到白板「${ref}」`);
    const { space, elements, revision, sharedCards } = opened;
    const waits = "proposed" in opened && opened.proposed ? { proposed: true } : {};
    const versions = new Map(elements.map((e) => [e.id, e.version]));
    const about = { id: space.id, name: space.name, ...(space.kind ? { kind: space.kind } : {}) };
    // a mind map: its tree, each node with what update_mindmap needs
    if (space.kind === "mindmap") return answer({ space: about, url: spaceUrl(space.id), revision, ...waits, root: describeMindMap(elements, { full: full === true })?.root ?? null });
    // a loop diagram: its variables and links in the order made, and the loops found in them
    if (space.kind === "loops") return answer({ space: about, url: spaceUrl(space.id), revision, ...waits, ...describeLoopDiagram(elements, { full: full === true }) });
    return answer({
      space: about, url: spaceUrl(space.id), revision, ...waits,
      bounds: spaceBounds(elements),
      // version: what update_card is based on
      elements: describeElements(elements, full === true, sharedCards).map((row) => ({ ...row, version: versions.get(row.id) })),
    });
  });

  server.registerTool("list_folders", {
    title: "列出資料夾",
    description: "列出文件的所有資料夾：id、路徑（例如 讀書/心理學）、裡面有幾篇文章。",
    annotations: READ_ONLY,
  }, () => {
    const folders = services.reading.folders();
    const articles = services.reading.listArticles();
    return answer(folders.map((f) => ({
      id: f.id, path: pathOf(f, folders), articles: articles.filter((a) => a.folderId === f.id).length,
    })).sort((a, b) => a.path.localeCompare(b.path, "zh-Hant")));
  });

  server.registerTool("list_articles", {
    title: "列出文章",
    description: "列出文件的文章與筆記（不含內文），最近改的在前。可以只看一個資料夾，或只看「未分類」。",
    inputSchema: {
      folder: z.string().optional().describe("資料夾的 id 或路徑（例如 讀書/心理學），只列這個資料夾裡的（不含子資料夾）"),
      unfiled: z.boolean().optional().describe("只列未分類的"),
    },
    annotations: READ_ONLY,
  }, ({ folder, unfiled }) => {
    if (folder && unfiled) return refusal("folder 與 unfiled 只能擇一");
    const folders = services.reading.folders();
    let folderId: string | null | undefined = unfiled ? null : undefined;
    if (folder) {
      const found = findFolder(folder, folders);
      if (found.length > 1) return refusal(`有 ${found.length} 個資料夾都是「${folder}」，請改用 id：${found.map((x) => x.id).join("、")}`);
      const f = found[0];
      if (!f) return refusal(`找不到資料夾「${folder}」（用 list_folders 列出）`);
      folderId = f.id;
    }
    const byId = new Map(folders.map((f) => [f.id, f]));
    return answer(services.reading.listArticles(folderId)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((a) => {
        const f = a.folderId ? byId.get(a.folderId) : undefined;
        return {
          id: a.id, title: a.title, folder: f ? pathOf(f, folders) : null, sourceUrl: a.sourceUrl ?? null,
          updatedAt: new Date(a.updatedAt).toISOString(), url: articleUrl(a.id),
        };
      }));
  });

  server.registerTool("read_article", {
    title: "讀文章",
    description: "讀一篇文章或筆記：version（edit_article 要用）、標題、資料夾、來源網址、markdown 全文、提到的 id。HTML 文章（format 是 html，例如每天的新聞）給的是畫面上的文字。"
      + "收件匣裡抓了全文的文章也讀得到（inbox 是 true；它只能讀，要先 keep_article 放到文件才能改）。",
    inputSchema: {
      article: z.string().min(1).describe("文章的 id"),
    },
    annotations: READ_ONLY,
  }, ({ article: id }) => {
    const stored = services.reading.readArticle(id) ?? services.feeds.article(id);
    if (!stored) return refusal(`找不到文章「${id}」（用 search、list_articles 或 list_inbox 找 id）`);
    const inbox = stored.inboxSince !== undefined;
    // (an article in 文件 with what waits for the owner's yes: the next edit goes on from it)
    const article: typeof stored & { proposed?: true } = proposes === undefined || inbox || stored.format === "html" || stored.format === "pdf" ? stored : services.outside.article(stored);
    const folders = services.reading.folders();
    const f = article.folderId ? folders.find((x) => x.id === article.folderId) : undefined;
    const { title } = article;
    // an HTML page is read as the words it shows, and mentions nothing
    const html = article.format === "html";
    const pdf = article.format === "pdf";
    // a PDF article as its PDF's words, a blank line between pages
    const body = html || pdf ? articleWords({ body: article.body, format: article.format }) : article.body;
    return answer({
      id: article.id, title, folder: f ? pathOf(f, folders) : null, sourceUrl: article.sourceUrl ?? null,
      version: article.version, updatedAt: new Date(article.updatedAt).toISOString(),
      url: inbox ? inboxUrl(article.id) : articleUrl(article.id), ...(inbox ? { inbox: true } : {}),
      ...(html || pdf ? { format: article.format } : {}), ...(article.proposed ? { proposed: true } : {}),
      mentions: html || pdf ? [] : [...new Set([...body.matchAll(MENTION_RE)].map((m) => m[1]!))], body,
    });
  });

  server.registerTool("lookup", {
    title: "查提及",
    description: "查 [[id|…]] 提及指到什麼：白板、卡片、文章、書或畫線的摘要（種類、名稱或文字、所在的白板）。",
    inputSchema: { ids: z.array(z.string().min(1).max(100)).min(1).max(100).describe("要查的 id") },
    annotations: READ_ONLY,
  }, ({ ids }) => answer(relations.lookup(ids)));

  server.registerTool("list_inbox", {
    title: "看收件匣",
    description: "列出收件匣（30 天內、還沒放到文件也沒略過的），新的在前：RSS 訂閱帶來的條目（origin feed）與送進來的文章（origin saved："
      + "存的網址、add_to_inbox）。抓了全文的帶 article（read_article 讀得到；translated：翻譯過），daysLeft 是還剩幾天。",
    annotations: READ_ONLY,
  }, () => {
    const now = Date.now();
    return answer(services.feeds.inbox().map((i) => ({
      id: i.id, title: i.title, origin: i.origin, feed: i.origin === "feed" ? i.feedTitle : i.source ?? "存網址", url: i.url, summary: i.summary,
      publishedAt: i.publishedAt ? new Date(i.publishedAt).toISOString() : null,
      ...(i.audio ? { podcastMinutes: i.audio.durationSec ? Math.round(i.audio.durationSec / 60) : null } : {}),
      article: i.article ? { id: i.article.id, translated: i.article.translatedAt !== undefined, url: inboxUrl(i.article.id) } : null,
      daysLeft: Math.max(0, Math.ceil(((i.article?.inboxSince ?? i.fetchedAt) + 30 * 86_400_000 - now) / 86_400_000)),
    })));
  });

  server.registerTool("list_todos", {
    title: "列出待辦",
    description: "列出使用者的待辦（想做的事，一件一句話），新的在前。預設是要做的；state ended 是已結束的（最近 200 件）：done 做完了（可能有 result，一句結果）、dropped 不做了。",
    inputSchema: { state: z.enum(["open", "ended"]).optional().describe("open 要做的（預設）、ended 已結束的") },
    annotations: READ_ONLY,
  }, ({ state }) => answer({ url: todosUrl(site), todos: (state === "ended" ? services.todos.ended() : services.todos.open()).map(todoRow) }));

  server.registerTool("list_books", {
    title: "列出書庫",
    description: "列出書庫裡的書：書名、作者、類型、閱讀進度、讀完的月份、有沒有電子書檔（PDF、EPUB）與讀到哪。",
    annotations: READ_ONLY,
  }, () => {
    const ebooks = new Map(services.books.list().map((e) => [e.id, e]));
    return answer(services.listedBooks.list().map((b) => {
      const e = b.bookId ? ebooks.get(b.bookId) : undefined;
      return {
        id: b.id, title: b.title, author: b.author ?? null, category: b.category ?? null, percent: b.percent,
        finishedMonth: b.finishedMonth ?? null,
        ebook: e ? { id: e.id, format: e.format, readTo: e.progress ? Math.round(e.progress.fraction * 100) : null, url: `${site}/books/${e.id}` } : null,
        url: `${site}/books/listed/${b.id}`,
      };
    }));
  });

  server.registerTool("read_book", {
    title: "讀書",
    description: "讀書庫裡一本書（有電子書檔的）的內容：PDF 一頁一頁（unit 是 page）、EPUB 一章一章（unit 是 chapter，帶章名）。"
      + "回答有 total（總頁數或章數）、toc（目錄：標題與第幾頁或第幾章）、parts（每頁或每章的 n 與文字）與 next（下次從哪裡讀，null 是讀完了）。"
      + "一次最多 max 個字，一頁或一章放不下時從中間切開，next 的 at 是從那頁或那章的第幾個字接著讀。"
      + "給 find 就在整本書裡找字（空白不算），回答 matches：在第幾頁或第幾章與前後的字。要畫線時用 add_highlights，引文照這裡讀到的原文。",
    inputSchema: {
      book: z.string().min(1).describe("書的 id（list_books 的 id 或 ebook.id）或完整書名"),
      from: z.number().int().min(1).optional().describe("從第幾頁（PDF）或第幾章（EPUB）開始，預設 1"),
      at: z.number().int().min(0).optional().describe("從那頁或那章的第幾個字開始（接著上次的 next.at），預設 0"),
      max: z.number().int().min(1000).max(BOOK_READ_MAX).optional().describe(`最多幾個字，預設 ${BOOK_READ_DEFAULT}`),
      find: z.string().trim().min(1).max(200).optional().describe("在整本書裡找這段字（給了就不讀內容，只列出在哪裡）"),
    },
    annotations: READ_ONLY,
  }, async ({ book: ref, from, at, max, find }) => {
    const found = findEbook(services, ref);
    if (found.error !== undefined) return refusal(found.error);
    try {
      const { book, text } = await services.bookReading.text(found.ebookId);
      const url = `${site}/books/${book.id}`;
      if (find !== undefined) return answer({ ...findInBook(book, text, find, BOOK_FIND_MAX), url });
      return answer({ ...readBook(book, text, { from, at, max: max ?? BOOK_READ_DEFAULT }), url });
    } catch (err) {
      return bookFailure(err);
    }
  });

  server.registerTool("list_library", {
    title: "列出素材庫",
    description: "列出使用者的 Excalidraw 素材庫（白板上的素材庫面板，例如火柴人、伺服器、資料庫的圖示）：每個素材的 id、名稱（很多沒有）、"
      + "大小、由哪些圖形組成、裡面的字、能不能放。用 add_to_space 的 {type: \"library\", item: id} 放到白板上。"
      + "在白板上畫圖前先看這裡有沒有合適的元件：素材與原生圖形優先，卡片（便利貼）只給非常重要的概念。",
    inputSchema: {
      query: z.string().max(200).optional().describe("只列名稱或裡面的字有這段的（不分大小寫）"),
      limit: z.number().int().min(1).max(500).optional().describe("最多列幾個，預設 100"),
    },
    annotations: READ_ONLY,
  }, ({ query, limit }) => {
    const items = libraryItemsOf(services.library.get().items).filter((i) => libraryItemMatches(i, query ?? ""));
    return answer({ total: items.length, items: items.slice(0, limit ?? 100).map(describeLibraryItem) });
  });

  server.registerTool("list_highlights", {
    title: "列出畫線",
    description: "列出畫線（書或文章裡劃起來的句子，或在白板上手打的引文）：引文、顏色、出處、位置（where）。給書（id 或完整書名）或文章的 id 就只列那一本／篇的；不給就是最近的 100 條。"
      + "在心智圖等白板的字裡寫 [[畫線 id|短的引文]] 就是提及它，點了打開書的那個位置。",
    inputSchema: { doc: z.string().min(1).optional().describe("書（list_books 的 id、ebook.id 或完整書名）或文章的 id") },
    annotations: READ_ONLY,
  }, ({ doc }) => {
    const book = doc === undefined ? undefined : findEbook(services, doc);
    const docId = book && book.error === undefined ? book.ebookId : doc;
    return answer((docId ? services.highlights.list(docId) : services.highlights.recent(100)).map((h) => ({
    id: h.highlight.id, quote: h.highlight.quote, color: h.highlight.color, source: h.label, ...(h.highlight.where ? { where: h.highlight.where } : {}),
    doc: h.doc ? { kind: h.doc.kind, id: h.doc.id, title: h.doc.title, ...(h.doc.deleted ? { deleted: true } : {}) } : null,
    inSpaces: h.placements.map((p) => ({ spaceId: p.spaceId, space: p.spaceName })),
  })));
  });

  registerWriteTools(server, { services, site, canWrite, images, pages, proposes });
  return server;
}
