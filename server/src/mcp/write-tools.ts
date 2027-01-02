import { AsyncLocalStorage } from "node:async_hooks";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DraftError, HIGHLIGHT_COLORS, LoopDraft, MindDraft, parseEmbedUrl, SpaceDraft, type HighlightColor, type HighlightDoc, type HighlightInput, type MindDraftNode, type SaveBatch, type SaveResult, SPACE_KINDS, type SpaceKind, TODO_TEXT_MAX } from "@think/shared";
import { fitsArticleBody } from "../domain/article";
import { DomainError } from "../domain/errors";
import { oneLine } from "../domain/todo";
import { ImportError, type ImportErrorCode } from "../application/page-reader";
import type { Services } from "../services";
import { answer, bookFailure, findEbook, findFolder, findSpace, pathOf, refusal, todoRow, todosUrl } from "./common";
import { addItems, cardTitleInput, color, coordinate, ITEM, nativeText, size, text, updateElement, type Item } from "../application/space-editing";
import { changeNodes, emptyChange, MIND_ADD, MIND_CHANGES, type MindChangeInput } from "../application/mind-editing";
import {
  addToLoops, changeLoops, emptyLoopChange, LOOP_ADD, LOOP_CHANGES, loopAddFormError, loopChangedRows, loopCreatedRows, loopsAfter,
  type LoopAddInput, type LoopChangeInput,
} from "../application/loop-editing";

/** adds or changes, never deletes; nothing outside Think Space is touched, except a page save_url reads */
const ADDS = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
/** writes over what was there (an article's text, a card's): only from the version Claude read */
const CHANGES = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

const READ_ONLY_CONNECTION = "這個連線只能讀，不能修改。要讓 Claude 新增與修改，請使用者在 Claude 的 connector 設定中斷 Think Space 後重新連線，"
  + "並在 Think Space 的授權頁勾「也允許修改」。什麼都沒有改。";

/** why a page could not be saved, as the site says it (web/src/reader/read-failure.ts) */
const IMPORT_FAILURE: Record<ImportErrorCode, string> = {
  invalid_url: "要是 http:// 或 https:// 開頭的完整網址。",
  blocked_address: "這個網址指向內部網路，不能存。",
  fetch_failed: "抓不到這個網頁，網站可能沒有回應或拒絕了。",
  timeout: "網站回應太慢（超過 10 秒），請稍後再試。",
  too_large: "這個網頁太大了，存不下。",
  not_html: "這個網址不是網頁（例如 PDF 或圖片），目前不能存。",
  no_content: "找不到可以閱讀的正文。",
  no_feed: "抓不到這個網頁。",
  busy: "伺服器正在處理很多網頁，請稍後再試。",
};
const YOUTUBE = "YouTube 影片要在 Think Space 網站上存（伺服器自己只拿得到「YouTube」幾個字，影片與逐字稿要靠瀏覽器的剪輯擴充功能）。";
const isYouTube = (url: string) => parseEmbedUrl(url)?.kind === "youtube";

type Reply = ReturnType<typeof answer> | ReturnType<typeof refusal>;

/** images Claude adds: stored as the site's uploads are (files, WebP), within the account's quota */
export interface ImageUploads {
  save(bytes: Buffer): Promise<{ id: string; width: number; height: number } | "quota_exceeded" | "uploads_busy" | "unsupported_image">;
  /** an image off the internet, guarded as save_url's pages are; throws ImportError */
  fetch(url: string): Promise<Buffer>;
  /** an uploaded image's size; undefined when there is none */
  meta(id: string): { width: number; height: number } | undefined;
}
/** 互動頁 Claude adds (self-contained HTML a skill made), within the account's quota */
export interface PageUploads {
  save(html: Uint8Array, title?: string): Promise<{ id: string; title: string; bytes: number; existing: boolean } | "quota_exceeded" | "uploads_busy" | "not_html" | "too_large">;
  /** an uploaded page's name; undefined when there is none */
  info(id: string): { title: string } | undefined;
}
/** an SVG as text, and an image as base64 (decoded) */
const MAX_SVG = 200 * 1024;
export const MAX_IMAGE_DATA = 10 * 1024 * 1024;

/** each kind of board has its own tools: what to use instead, for a tool that is not for this one */
const BOARD_TOOLS: Record<SpaceKind | "free", string> = {
  free: "這個白板是自由白板：用 add_to_space 加東西、update_card 改（read_space 讀）。什麼都沒有改。",
  mindmap: "這個白板是心智圖：用 add_to_mindmap 加節點、update_mindmap 改節點（read_space 讀整棵樹）。什麼都沒有改。",
  loops: "這個白板是系統循環圖：用 add_to_loopdiagram 加變數與連線、update_loopdiagram 改（read_space 讀變數、連線與迴路）。什麼都沒有改。",
};
const kindRefusal = (kind: SpaceKind | undefined) => BOARD_TOOLS[kind ?? "free"];

const failure = (err: unknown): Reply => {
  if (err instanceof ImportError) return refusal(`沒有存：${IMPORT_FAILURE[err.code] ?? err.code}`);
  if (err instanceof DraftError) return refusal(`沒有寫入：${err.message}`);
  if (err instanceof DomainError) {
    if (err.code === "folder_not_found") return refusal("找不到資料夾（用 list_folders 列出），什麼都沒有改。");
    if (err.code === "ai_busy") return refusal("Think Space 的 AI 生成正在改這裡，等它結束再試。什麼都沒有改。");
    if (err.code === "proposal_waiting") return refusal("這裡已經有另一份等使用者同意的提議（不是這個連線提的）。要等使用者在 Think Space 決定之後才能再改；請告訴使用者。什麼都沒有改。");
    if (err.code === "wrong_board_kind") return refusal("這種白板不收這種東西（每種白板有自己的工具，用 read_space 看它是哪一種）。什麼都沒有改。");
    return refusal(`沒有寫入（${err.code}）。`);
  }
  throw err;
};



/** what a tool's answer says after it, when what it wrote is a proposal */
const PROPOSED_NOTE = "還沒有寫入：這是一份提議。使用者在 Think Space 打開 url、看過差異並同意後才會套用。請告訴使用者去看並同意；"
  + "要接著改，先用 read_article／read_space 讀（讀到的是含提議的內容）。";

export function registerWriteTools(server: McpServer, { services, site, canWrite, images, pages, proposes }: {
  services: Services; site: string; canWrite: boolean; images?: ImageUploads; pages?: PageUploads;
  /** who is at the other end: what it writes of what is there is proposed (mcp/tools.ts `proposes`) */
  proposes?: string;
}) {
  const spaceUrl = (id: string) => `${site}/s/${id}`;
  const articleUrl = (id: string) => `${site}/read/${id}`;
  const inboxUrl = (id: string) => `${site}/inbox/read/${id}`;
  const folderPath = (id: string | undefined) => {
    if (!id) return null;
    const all = services.reading.folders();
    const f = all.find((x) => x.id === id);
    return f ? pathOf(f, all) : null;
  };
  /** the proposal a call's write went into (set by `canvas.save` and edit_article): each call its own, a batch runs several at once */
  const call = new AsyncLocalStorage<{ noted?: { places: number; url: string } }>();
  const note = (noted: { places: number; url: string }) => {
    const store = call.getStore();
    if (store) store.noted = noted;
  };
  /** the boards, as the tools below read and save them: with `proposes`, as proposed, and a save is a proposal */
  const canvas = {
    open: (id: string) => (proposes === undefined ? services.canvas.open(id) : services.outside.board(id)),
    topIndex: (id: string) => services.canvas.topIndex(id),
    save(id: string, batch: SaveBatch): Pick<SaveResult, "versions" | "conflicts" | "revision"> {
      if (proposes === undefined) return services.canvas.save(id, batch);
      const r = services.outside.saveBoard(proposes, id, batch);
      if (!r.ok) return { versions: {}, conflicts: r.conflicts, revision: 0 };
      if (r.proposal) note({ places: r.proposal.places, url: spaceUrl(id) });
      return { versions: r.versions, conflicts: [], revision: r.revision };
    },
  };
  /** every writing tool: refused, changing nothing, for a connection the owner let read only */
  const writing = <A,>(run: (args: A) => Reply | Promise<Reply>) => async (args: A): Promise<Reply> => {
    if (!canWrite) return refusal(READ_ONLY_CONNECTION);
    try {
      const store: { noted?: { places: number; url: string } } = {};
      const reply = await call.run(store, async () => run(args));
      const said = store.noted;
      if (!said || "isError" in reply) return reply;
      // not written: said first, so it is not missed
      return answer({ proposed: true, proposal: said, note: PROPOSED_NOTE, ...(JSON.parse(reply.content[0]!.text) as object) });
    } catch (err) {
      return failure(err);
    }
  };
  const folderOf = (ref: string | undefined) => {
    if (ref === undefined) return { id: undefined };
    const found = findFolder(ref, services.reading.folders());
    if (found.length > 1) return { error: `有 ${found.length} 個資料夾都是「${ref}」，請改用 id：${found.map((f) => f.id).join("、")}。什麼都沒有改。` };
    return found[0] ? { id: found[0].id } : { error: `找不到資料夾「${ref}」（用 list_folders 列出），什麼都沒有改。` };
  };
  const saved = (r: { existing: boolean; article: { id: string; title: string; folderId?: string; inboxSince?: number } }) => {
    const inbox = r.article.inboxSince !== undefined;
    return {
      id: r.article.id, title: r.article.title, folder: inbox ? null : folderPath(r.article.folderId), inbox, alreadySaved: r.existing,
      url: inbox ? inboxUrl(r.article.id) : articleUrl(r.article.id),
    };
  };

  /* ---------- the reading area ---------- */

  server.registerTool("create_note", {
    title: "新增筆記",
    description: "在文件新增一篇筆記（markdown）。不給資料夾就放在「未分類」。",
    inputSchema: {
      title: z.string().trim().min(1).max(200), body: z.string().describe("markdown 內文；提及寫成 [[id|顯示文字]]"),
      folder: z.string().min(1).optional().describe("資料夾的 id 或路徑（例如 讀書/心理學）"),
    },
    annotations: ADDS,
  }, writing(({ title, body, folder }: { title: string; body: string; folder?: string }) => {
    const f = folderOf(folder);
    if (f.error) return refusal(f.error);
    if (!fitsArticleBody(body)) return refusal("內文太長了，存不下。");
    const article = services.reading.createArticle({ title, body, ...(f.id ? { folderId: f.id } : {}) });
    return answer({ id: article.id, title: article.title, folder: folderPath(article.folderId), version: article.version, url: articleUrl(article.id) });
  }));

  server.registerTool("edit_article", {
    title: "改文章",
    description: "改一篇文章或筆記的標題或整份內文（給的就換掉）。version 是 read_article 讀到的：之後有人改過就不寫入，請重讀再改。",
    inputSchema: {
      article: z.string().min(1).describe("文章的 id"), version: z.number().int().min(0).describe("read_article 給的 version"),
      title: z.string().trim().min(1).max(200).optional(), body: z.string().optional().describe("新的整份 markdown 內文"),
    },
    annotations: CHANGES,
  }, writing(({ article: id, version, title, body }: { article: string; version: number; title?: string; body?: string }) => {
    if (title === undefined && body === undefined) return refusal("要給 title 或 body。");
    if (body !== undefined && !fitsArticleBody(body)) return refusal("內文太長了，存不下。");
    if (body !== undefined && services.reading.getArticle(id)?.format === "html") return refusal("這是 HTML 文章，只能看，不能用這個工具改內文；什麼都沒有改。");
    if (body !== undefined && services.reading.getArticle(id)?.format === "pdf") return refusal("這是 PDF 文章，內文是 PDF 裡的字，只能改標題；什麼都沒有改。");
    // (an HTML article is never proposed for: its title is written as before)
    const proposed = proposes === undefined ? "direct" : services.outside.editArticle(proposes, id, { base: version, title, body });
    const r = proposed === "direct" ? services.reading.updateArticle(id, { base: version, title, body, cause: "other" }) : proposed;
    if (!r) return refusal(`找不到文章「${id}」。`);
    const waits = proposed !== "direct" && proposed?.ok ? proposed.proposal : undefined;
    if (waits) note({ places: waits.places, url: articleUrl(id) });
    if (!r.ok) return refusal(`這篇文章在你讀了之後被改過（現在是第 ${r.conflict.version} 版），沒有寫入。請先用 read_article 讀最新的內容再改。`);
    return answer({ id: r.article.id, title: r.article.title, version: r.article.version, url: articleUrl(r.article.id) });
  }));

  server.registerTool("move_article", {
    title: "搬文章",
    description: "把文章或筆記搬到另一個資料夾，或搬回「未分類」。",
    inputSchema: {
      article: z.string().min(1).describe("文章的 id"),
      folder: z.string().min(1).optional().describe("資料夾的 id 或路徑"), unfiled: z.boolean().optional().describe("搬回未分類"),
    },
    annotations: ADDS,
  }, writing(({ article: id, folder, unfiled }: { article: string; folder?: string; unfiled?: boolean }) => {
    if ((folder === undefined) === (unfiled !== true)) return refusal("folder 與 unfiled 要給一個（只能一個）。");
    const f = folderOf(folder);
    if (f.error) return refusal(f.error);
    const r = services.reading.updateArticle(id, { folderId: f.id ?? null });
    if (!r?.ok) return refusal(`找不到文章「${id}」。`);
    return answer({ id: r.article.id, title: r.article.title, folder: folderPath(r.article.folderId), url: articleUrl(r.article.id) });
  }));

  server.registerTool("create_folder", {
    title: "新增資料夾",
    description: "在文件新增資料夾，可以放在另一個資料夾裡。",
    inputSchema: { name: z.string().trim().min(1).max(200), parent: z.string().min(1).optional().describe("上層資料夾的 id 或路徑") },
    annotations: ADDS,
  }, writing(({ name, parent }: { name: string; parent?: string }) => {
    const f = folderOf(parent);
    if (f.error) return refusal(f.error);
    const folder = services.reading.createFolder(name, f.id);
    return answer({ id: folder.id, path: folderPath(folder.id) });
  }));

  server.registerTool("save_url", {
    title: "存網址",
    description: "讓 Think Space 抓一個網頁、存成文章。不給資料夾就放進收件匣（「存網址」，inbox 是 true；30 天內沒放到文件就刪掉），"
      + "給了就放進文件的那個資料夾（已經在收件匣的同一個網址也放過去）。同一個網址只存一次：存過的回那篇（alreadySaved）。YouTube 影片不能這樣存。",
    inputSchema: { url: z.string().min(1).max(2000), folder: z.string().min(1).optional().describe("放進文件的哪個資料夾（id 或路徑）；不給就放進收件匣") },
    annotations: { ...ADDS, openWorldHint: true },
  }, writing(async ({ url, folder }: { url: string; folder?: string }) => {
    if (isYouTube(url)) return refusal(YOUTUBE);
    const f = folderOf(folder);
    if (f.error) return refusal(f.error);
    if (!f.id) return answer(saved(await services.reading.importArticle(url, undefined, {})));
    const r = await services.reading.importArticle(url, f.id);
    if (r.existing && r.article.inboxSince !== undefined) {
      const kept = await services.feeds.keep(r.article.id, f.id);
      if (kept) return answer(saved({ existing: true, article: kept.article }));
    }
    return answer(saved(r));
  }));

  server.registerTool("add_to_inbox", {
    title: "送進收件匣",
    description: "把任何格式的內容送進收件匣（markdown，或 format html 的一整頁 HTML，伺服器先拿掉會執行的東西），例如每天的新聞："
      + "列在 source 的名稱下（不給是「存網址」），使用者讀過再決定放到文件或略過，30 天內沒放到文件就刪掉。"
      + "同一個 key 的那篇還在收件匣時整篇取代它（replaced）；已經放到文件的不動，另外新增一篇。",
    inputSchema: {
      title: z.string().trim().max(200).optional().describe("標題；不給就用內文第一行（HTML 用 <title> 或第一個 <h1>）"),
      body: z.string().min(1).describe("內文：markdown，或 format html 時的一整頁 HTML"),
      format: z.enum(["markdown", "html"]).optional().describe("預設 markdown"),
      source: z.string().trim().min(1).max(60).optional().describe("在收件匣側欄列在哪個名稱下（例如「每日新聞」）"),
      key: z.string().min(1).max(200).optional().describe("同一個 key 的還在收件匣就取代它（例如 news:2026-11-24）"),
      url: z.string().url().max(2000).optional().describe("來源網址；同一個網址只存一篇"),
    },
    annotations: ADDS,
  }, writing(async (a: { title?: string; body: string; format?: "markdown" | "html"; source?: string; key?: string; url?: string }) => {
    if (!fitsArticleBody(a.body)) return refusal("內文太長了，存不下。");
    const html = a.format === "html" ? await services.reading.cleanHtml(a.body) : undefined;
    const { replaced, article } = services.reading.sendToInbox({
      body: a.body, ...(a.title ? { title: a.title } : {}), ...(html ? { html } : {}), ...(a.source ? { source: a.source } : {}),
      ...(a.key ? { key: a.key } : {}), ...(a.url ? { sourceUrl: a.url } : {}),
    });
    return answer({ id: article.id, title: article.title, replaced, url: inboxUrl(article.id) });
  }));

  server.registerTool("add_todo", {
    title: "新增待辦",
    description: "在使用者的待辦加一件想做的事，直接加進清單。一件就是一句話，沒有期限、優先順序或標籤；換行會併成一行。"
      + "好幾件就呼叫好幾次。不會檢查重複：不確定有沒有時先用 list_todos 看。",
    inputSchema: { text: z.string().describe(`要做的事，一句話，最多 ${TODO_TEXT_MAX} 字`) },
    annotations: ADDS,
  }, writing(({ text: given }: { text: string }) => {
    const words = oneLine(given);
    if (!words) return refusal("待辦要有內容。什麼都沒有新增。");
    if (words.length > TODO_TEXT_MAX) return refusal(`待辦最多 ${TODO_TEXT_MAX} 字，這件有 ${words.length} 字。什麼都沒有新增。`);
    return answer({ ...todoRow(services.todos.add(words)), url: todosUrl(site) });
  }));

  server.registerTool("keep_article", {
    title: "放到文件",
    description: "把收件匣的一篇（list_inbox 的 id，或它的 article.id）放到文件的資料夾（不給是「未分類」）：之後就能編輯、提及、畫線，"
      + "不會被 30 天刪掉。只有摘要的條目伺服器先抓全文。YouTube 影片要在網站上存。",
    inputSchema: {
      id: z.string().min(1).describe("list_inbox 給的 id"),
      folder: z.string().min(1).optional().describe("資料夾的 id 或路徑；不給是未分類"),
    },
    annotations: { ...ADDS, openWorldHint: true },
  }, writing(async ({ id, folder }: { id: string; folder?: string }) => {
    const f = folderOf(folder);
    if (f.error) return refusal(f.error);
    const item = waiting(id);
    if (item && !item.article && isYouTube(item.url)) return refusal(YOUTUBE);
    const r = await services.feeds.keep(id, f.id ?? null);
    if (!r) return refusal(`收件匣裡沒有「${id}」（用 list_inbox 列出）。`);
    return answer(saved(r));
  }));

  /** an entry still waiting in the inbox */
  const waiting = (id: string) => services.feeds.inbox().find((i) => i.id === id);

  server.registerTool("save_inbox_item", {
    title: "抓收件匣文章的全文",
    description: "抓收件匣一則的全文（伺服器抓原文、轉成 markdown），它留在收件匣，之後 read_article 讀得到；要放到文件用 keep_article。"
      + "YouTube 影片要在網站上存。",
    inputSchema: { id: z.string().min(1).describe("list_inbox 給的 id") },
    annotations: { ...ADDS, openWorldHint: true },
  }, writing(async ({ id }: { id: string }) => {
    const item = waiting(id);
    if (!item) return refusal(`收件匣裡沒有「${id}」（用 list_inbox 列出）。`);
    if (!item.article && isYouTube(item.url)) return refusal(YOUTUBE);
    const read = await services.feeds.readItem(id);
    if (!read) return refusal(`收件匣裡沒有「${id}」。`);
    const article = read.inDocs ? services.reading.getArticle(read.article.id) : services.reading.getInboxArticle(read.article.id);
    if (!article) return refusal(`收件匣裡沒有「${id}」。`);
    return answer(saved({ existing: read.inDocs, article }));
  }));

  server.registerTool("skip_inbox_item", {
    title: "略過收件匣的文章",
    description: "略過收件匣的一則：它離開收件匣。抓過的全文、譯文或送進來的內容一小時後永久刪除；在那之前可以用 unskip_inbox_item 拿回來。",
    inputSchema: { id: z.string().min(1).describe("list_inbox 給的 id") },
    annotations: ADDS,
  }, writing(({ id }: { id: string }) => {
    if (!waiting(id) || !services.feeds.skip(id)) return refusal(`收件匣裡沒有「${id}」（用 list_inbox 列出）。`);
    return answer({ skipped: true, id });
  }));

  server.registerTool("unskip_inbox_item", {
    title: "復原略過的收件匣文章",
    description: "把剛用 skip_inbox_item 略過的一則放回收件匣，和略過前一樣（略過一小時後內容已刪除，就拿不回來）。",
    inputSchema: { id: z.string().min(1).describe("略過時用的 id") },
    annotations: ADDS,
  }, writing(({ id }: { id: string }) => {
    if (!services.feeds.unskip(id)) return refusal(`沒有略過中的「${id}」。`);
    return answer({ unskipped: true, id });
  }));

  /* ---------- whiteboards ---------- */

  server.registerTool("create_space", {
    title: "新增白板",
    description: "新增一個白板（隱藏的，只有使用者看得到）：自由白板（之後用 add_to_space 放東西）、心智圖（kind: \"mindmap\"，中心主題是白板名稱，之後用 add_to_mindmap 加節點），"
      + "或系統循環圖（kind: \"loops\"，是空的，之後用 add_to_loopdiagram 加變數與連線）。",
    inputSchema: {
      name: z.string().trim().min(1).max(200),
      kind: z.enum(SPACE_KINDS).optional().describe("mindmap：心智圖；loops：系統循環圖；沒給是自由白板"),
    },
    annotations: ADDS,
  }, writing(({ name, kind }: { name: string; kind?: SpaceKind }) => {
    const space = services.spaces.create(name, kind);
    return answer({ id: space.id, name: space.name, ...(space.kind ? { kind: space.kind } : {}), url: spaceUrl(space.id) });
  }));

  /** the space as it is now, ready to change; or why not */
  const draftOf = (spaceRef: string) => {
    const found = findSpace(services, spaceRef);
    if (!found.space) return { error: found.error! };
    const opened = canvas.open(found.space.id);
    if (!opened) return { error: `找不到白板「${spaceRef}」` };
    // a mind map or a loop diagram is not drawn on: each has its own tools
    if (opened.space.kind) return { error: kindRefusal(opened.space.kind) };
    return { draft: new SpaceDraft(opened.space, opened.elements, opened.revision, canvas.topIndex(found.space.id)), elements: opened.elements };
  };
  const saveDraft = (draft: SpaceDraft, conflictMessage: string) => {
    const result = canvas.save(draft.space.id, draft.batch());
    return result.conflicts.length > 0 ? { error: conflictMessage } : { error: undefined, result };
  };

  server.registerTool("add_to_space", {
    title: "在白板上加東西",
    description: "在白板上一次加好幾樣：便利貼、框、嵌入（網頁、YouTube）、素材庫的素材（list_library 列出）、箭頭，"
      + "以及 Excalidraw 的原生元件：矩形、菱形、橢圓（可以有置中的字）、獨立文字、線、手繪線、圖片（先用 upload_image）。顏色用名稱。"
      + "優先用原生元件與素材庫的素材來畫（圖形、文字、線、箭頭；素材先用 list_library 找）；便利貼等卡片只在那個概念非常重要時才用（核心想法、要被搜尋到或被提及的重點），不要整張圖都是便利貼。"
      + "位置用 read_space 的座標（bounds 是現有內容的範圍）；沒給 x、y 的依序排在現有內容的右邊。全部一起寫入，有一樣不行就都不寫。",
    inputSchema: {
      space: z.string().min(1).describe("白板的 id 或完整名稱"),
      items: z.array(ITEM).min(1).max(100),
    },
    annotations: ADDS,
  }, writing(({ space: spaceRef, items }: { space: string; items: Item[] }) => {
    const opened = draftOf(spaceRef);
    if (!opened.draft) return refusal(opened.error);
    const { draft } = opened;
    const added = addItems(draft, opened.elements, items, {
      libraryItems: () => services.library.get().items,
      imageMeta: (id) => images?.meta(id), pageInfo: (id) => pages?.info(id),
      highlight: (id) => {
        const item = services.highlights.get(id);
        return item && { highlight: item.highlight, label: item.label };
      },
    });
    if ("error" in added) return refusal(added.error);
    const { created } = added;
    const saving = saveDraft(draft, "白板在這段時間被改過，什麼都沒有寫入。請再試一次。");
    if (saving.error !== undefined) return refusal(saving.error);
    return answer({ created, revision: saving.result.revision, url: spaceUrl(draft.space.id) });
  }));

  server.registerTool("update_card", {
    title: "改白板上的卡片",
    description: "改白板上一個元素：便利貼的文字、標題與底色、獨立文字的字、矩形／菱形／橢圓的 label，任何元素的位置與大小（接著的箭頭、圖形裡的字跟著走）。"
      + "version 是 read_space 讀到的：之後有人改過就不寫入，請重讀再改。畫線卡的文字要在網站上改。",
    inputSchema: {
      space: z.string().min(1).describe("白板的 id 或完整名稱"), id: z.string().min(1).describe("元素的 id"),
      version: z.number().int().min(0).describe("read_space 給的 version"),
      text: text.optional().describe("新的整段文字（便利貼與獨立文字；便利貼是 markdown；不改文字就不要給，read_space 沒給 full 時長的文字是截斷的）"),
      title: cardTitleInput.optional(),
      label: nativeText.optional().describe("矩形、菱形、橢圓裡的字（空字串拿掉）"),
      color, x: coordinate.optional(), y: coordinate.optional(), ...size,
    },
    annotations: CHANGES,
  }, writing((c: { space: string; id: string; version: number; text?: string; title?: string; label?: string; color?: string; x?: number; y?: number; width?: number; height?: number }) => {
    const changes = { text: c.text, title: c.title, label: c.label, color: c.color, x: c.x, y: c.y, width: c.width, height: c.height };
    if (Object.values(changes).every((v) => v === undefined)) return refusal("沒有要改的：給 text、title、label、color、x、y、width 或 height。");
    const opened = draftOf(c.space);
    if (!opened.draft) return refusal(opened.error);
    const { draft } = opened;
    const why = updateElement(draft, opened.elements, c.id, c.version, changes);
    if (why) return refusal(why);
    const saving = saveDraft(draft, "這個元素（或接著它的箭頭）在你讀了之後被改過，沒有寫入。請先用 read_space 讀最新的內容再改。");
    if (saving.error !== undefined) return refusal(saving.error);
    return answer({ id: c.id, version: saving.result.versions[c.id], revision: saving.result.revision, url: `${spaceUrl(draft.space.id)}?focus=${c.id}` });
  }));

  /* ---------- mind maps ---------- */

  /** the mind map as it is now, ready to change; or why not */
  const mindOf = (spaceRef: string) => {
    const found = findSpace(services, spaceRef);
    if (!found.space) return { error: found.error! };
    const opened = canvas.open(found.space.id);
    if (!opened) return { error: `找不到白板「${spaceRef}」` };
    if (opened.space.kind !== "mindmap") return { error: kindRefusal(opened.space.kind) };
    return { draft: new MindDraft(opened.elements), spaceId: opened.space.id };
  };
  const saveMind = (spaceId: string, draft: MindDraft, conflictMessage: string) => {
    const result = canvas.save(spaceId, draft.batch());
    return result.conflicts.length > 0 ? { error: conflictMessage } : { error: undefined, result };
  };

  server.registerTool("add_to_mindmap", {
    title: "在心智圖加節點",
    description: "在心智圖的一個節點底下加一棵或幾棵分支（children 可以一次加好幾層，節點的字要短：一個概念一個節點）。"
      + "parent 是 read_space 讀到的節點 id（root 是中心主題）。全部一起寫入，有一個不行就都不寫；父節點收合著會打開。"
      + "回傳每個新節點的 id（照給的順序，每個節點後面接著它的子節點；ref 對到 id）。",
    inputSchema: { space: z.string().min(1).describe("心智圖的 id 或完整名稱"), ...MIND_ADD },
    annotations: ADDS,
  }, writing(({ space: spaceRef, parent, after, nodes }: { space: string; parent: string; after?: string | null; nodes: MindDraftNode[] }) => {
    const opened = mindOf(spaceRef);
    if (!opened.draft) return refusal(opened.error);
    const { draft, spaceId } = opened;
    draft.add(parent, nodes, after === undefined ? {} : { after });
    const texts = new Map(draft.batch().upserts.map((u) => [u.id, u.text]));
    const saving = saveMind(spaceId, draft, "心智圖在這段時間被改過，什麼都沒有寫入。請再試一次。");
    if (saving.error !== undefined) return refusal(saving.error);
    const { versions, revision } = saving.result;
    return answer({
      created: draft.created.map((c) => ({ id: c.id, ...(c.ref !== undefined ? { ref: c.ref } : {}), text: texts.get(c.id), version: versions[c.id] })),
      revision, url: spaceUrl(spaceId),
    });
  }));

  server.registerTool("update_mindmap", {
    title: "改心智圖的節點",
    description: "改心智圖的節點，一次好幾個（全部一起寫入，有一個不行就都不改）：字、搬到別的節點底下或換順序（parent、after；連底下的分支一起）、"
      + "主分支的顏色、收合、中心的 layout。version 是 read_space 讀到的：之後有人改過就不寫入，請重讀再改。中心主題不能搬；不能刪節點。",
    inputSchema: { space: z.string().min(1).describe("心智圖的 id 或完整名稱"), changes: MIND_CHANGES },
    annotations: CHANGES,
  }, writing(({ space: spaceRef, changes }: { space: string; changes: MindChangeInput[] }) => {
    const empty = emptyChange(changes);
    if (empty) return refusal(empty);
    const opened = mindOf(spaceRef);
    if (!opened.draft) return refusal(opened.error);
    const { draft, spaceId } = opened;
    changeNodes(draft, changes);
    const saving = saveMind(spaceId, draft, "有節點在你讀了之後被改過，什麼都沒有寫入。請先用 read_space 讀最新的內容再改。");
    if (saving.error !== undefined) return refusal(saving.error);
    const { versions, revision } = saving.result;
    return answer({ updated: changes.map((c) => ({ id: c.id, version: versions[c.id] })), revision, url: spaceUrl(spaceId) });
  }));

  /** the loop diagram as it is now, ready to change; or why not */
  const loopsOf = (spaceRef: string) => {
    const found = findSpace(services, spaceRef);
    if (!found.space) return { error: found.error! };
    const opened = canvas.open(found.space.id);
    if (!opened) return { error: `找不到白板「${spaceRef}」` };
    if (opened.space.kind !== "loops") return { error: kindRefusal(opened.space.kind) };
    return { draft: new LoopDraft(opened.elements), spaceId: opened.space.id };
  };
  const saveLoops = (spaceId: string, draft: LoopDraft, conflictMessage: string) => {
    const result = canvas.save(spaceId, draft.batch());
    return result.conflicts.length > 0 ? { error: conflictMessage } : { error: undefined, result };
  };

  server.registerTool("add_to_loopdiagram", {
    title: "在系統循環圖加變數與連線",
    description: "在系統循環圖（causal loop diagram）加變數與連線，一次好幾個（全部一起寫入，有一個不行就都不寫）。排版是自動的：不用給位置；迴路與它們的 R（增強）、B（調節）是從連線算出來的。"
      + "變數是會變多變少的量，用中性的名詞（「閱讀量」「壓力」），不是動作或事件；連線從原因（from）到結果（to），+ 同向（原因變多結果跟著變多）、- 反向（原因變多結果變少），效果要過一段時間才出現的標 delay。"
      + "兩種寫法擇一：variables 與 links（新變數給 ref，links 用 ref 或 read_space 讀到的 id 連；字和已有的變數一樣是錯誤，要連到它用它的 id），"
      + "或 mermaid（一段 Mermaid flowchart，線上寫 + 或 −，延遲的加「延遲」；字一樣的接到已有的變數，已經有的連線不再加）。"
      + "回傳每個新變數與連線的 id（照順序；ref 對到 id，mermaid 的變數 id 也是 ref）、mermaid 接到的已有變數（matched）的 version，以及寫入後的迴路（loops）。",
    inputSchema: { space: z.string().min(1).describe("系統循環圖的 id 或完整名稱"), ...LOOP_ADD },
    annotations: ADDS,
  }, writing(({ space: spaceRef, ...add }: { space: string } & LoopAddInput) => {
    const form = loopAddFormError(add);
    if (form) return refusal(form);
    const opened = loopsOf(spaceRef);
    if (!opened.draft) return refusal(opened.error);
    const { draft, spaceId } = opened;
    const matched = addToLoops(draft, add);
    const saving = saveLoops(spaceId, draft, "系統循環圖在這段時間被改過，什麼都沒有寫入。請再試一次。");
    if (saving.error !== undefined) return refusal(saving.error);
    const { versions, revision } = saving.result;
    return answer({ created: loopCreatedRows(draft, versions), ...loopChangedRows(draft, matched, versions), ...loopsAfter(draft), revision, url: spaceUrl(spaceId) });
  }));

  server.registerTool("update_loopdiagram", {
    title: "改系統循環圖",
    description: "改系統循環圖，一次好幾個（全部一起寫入，有一個不行就都不改）：變數的字（text）與底色（color）；"
      + "連線的記號（sign：+ 或 -）、延遲（delay）、反過來（reverse）、改接到別的變數（from、to）；"
      + "迴路的名稱與標記（read_space 的 chart：loops 給 [{ links, name?, hidden? }]，links 是那個迴路經過的每一條連線的 id，read_space 的 loops 列出）。"
      + "version 是 read_space 讀到的：之後有人改過就不寫入，請重讀再改。不能刪變數或連線。回傳寫入後的迴路（loops）。",
    inputSchema: { space: z.string().min(1).describe("系統循環圖的 id 或完整名稱"), changes: LOOP_CHANGES },
    annotations: CHANGES,
  }, writing(({ space: spaceRef, changes }: { space: string; changes: LoopChangeInput[] }) => {
    const empty = emptyLoopChange(changes);
    if (empty) return refusal(empty);
    const opened = loopsOf(spaceRef);
    if (!opened.draft) return refusal(opened.error);
    const { draft, spaceId } = opened;
    changeLoops(draft, changes);
    const saving = saveLoops(spaceId, draft, "有變數、連線或迴路的名稱在你讀了之後被改過，什麼都沒有寫入。請先用 read_space 讀最新的內容再改。");
    if (saving.error !== undefined) return refusal(saving.error);
    const { versions, revision } = saving.result;
    return answer({ updated: changes.map((c) => ({ id: c.id, version: versions[c.id] })), ...loopsAfter(draft), revision, url: spaceUrl(spaceId) });
  }));

  /* ---------- images ---------- */

  server.registerTool("add_highlights", {
    title: "畫線",
    description: "在書（有電子書檔的）或文件裡的文章劃下句子（畫線），一次最多 50 條，全部一起建立，有一條不行就都不建。"
      + "引文要照 read_book／read_article 讀到的原文（空白不算），伺服器在原文裡找到它，畫線就畫在書或文章的那個位置（閱讀器裡看得到），之後只有顏色能改；"
      + "找不到就拒絕：不要改寫、摘要或拼接不相鄰的句子。同一段字出現好幾次時用 near（第幾頁或第幾章）指定。EPUB 的一條畫線要在同一章裡。"
      + "紙本書（沒有電子書檔）用 source 手打出處（例如「原子習慣 p.32」）。收件匣的文章要先 keep_article 放到文件。"
      + "畫線是新增的，直接建立（不是提議）。之後可以在心智圖等白板的字裡寫 [[畫線 id|短的引文]] 提及它，或用 add_to_space 的 {type: \"highlight\"} 把畫線卡放上自由白板。",
    inputSchema: {
      highlights: z.array(z.object({
        quote: z.string().trim().min(1).max(2000).describe("引文，照原文"),
        book: z.string().min(1).optional().describe("書的 id（list_books）或完整書名"),
        article: z.string().min(1).optional().describe("文件裡的文章 id"),
        near: z.number().int().min(1).optional().describe("同一段字出現好幾次時：第幾頁（PDF）或第幾章（EPUB）的那個"),
        source: z.string().trim().min(1).max(200).optional().describe("紙本書：手打的出處（和 book、article 擇一）"),
        color: z.enum(HIGHLIGHT_COLORS).optional().describe("yellow（預設）、green、blue、pink"),
      })).min(1).max(50),
    },
    annotations: ADDS,
  }, writing(async ({ highlights: wanted }: { highlights: { quote: string; book?: string; article?: string; near?: number; source?: string; color?: HighlightColor }[] }) => {
    const inputs: HighlightInput[] = [];
    for (const [i, h] of wanted.entries()) {
      const which = `第 ${i + 1} 條（${h.quote.slice(0, 20)}${h.quote.length > 20 ? "…" : ""}）`;
      if ([h.book, h.article, h.source].filter((x) => x !== undefined).length !== 1) return refusal(`${which}：book、article、source 要剛好給一個。什麼都沒有建。`);
      if (h.source !== undefined) {
        if (h.near !== undefined) return refusal(`${which}：near 只能和 book 一起用。什麼都沒有建。`);
        inputs.push({ quote: h.quote, source: h.source, ...(h.color ? { color: h.color } : {}) });
        continue;
      }
      let doc: HighlightDoc;
      if (h.book !== undefined) {
        const found = findEbook(services, h.book);
        if (found.error !== undefined) return refusal(`${which}：${found.error}什麼都沒有建。`);
        doc = { kind: "book", id: found.ebookId };
      } else doc = { kind: "article", id: h.article! };
      try {
        inputs.push(await services.bookReading.locate({ quote: h.quote, doc, ...(h.color ? { color: h.color } : {}), ...(h.near ? { near: h.near } : {}) }));
      } catch (err) {
        const failed = bookFailure(err);
        return refusal(`${which}：${failed.content[0]!.text.replace(/什麼都沒有改。$/, "")}一條都沒有建。`);
      }
    }
    const made = services.highlights.createMany(inputs);
    return answer(made.map((item) => ({
      id: item.highlight.id, quote: item.highlight.quote, color: item.highlight.color, source: item.label,
      ...(item.highlight.where ? { where: item.highlight.where } : {}),
      url: item.doc ? `${site}/${item.doc.kind === "book" ? "books" : "read"}/${item.doc.id}?at=${item.highlight.id}` : `${site}/cards`,
      mention: `[[${item.highlight.id}|${Array.from(item.highlight.quote.replace(/\s+/g, " ").replace(/[[\]|{}]/g, "")).slice(0, 30).join("")}]]`,
    })));
  }));

  server.registerTool("upload_image", {
    title: "上傳圖片",
    description: "上傳一張圖片（網址、SVG 文字，或 base64 的圖檔，三選一），存成 Think Space 的圖片（WebP；SVG 畫成點陣圖）。"
      + "回傳的 id 給 add_to_space 的 image 項目放上白板；markdown 直接寫進 create_note、edit_article 的內文就是文章裡的圖。"
      + "圖片只有使用者自己看得到。",
    inputSchema: {
      url: z.string().min(1).max(2000).optional().describe("http(s) 的圖片網址，伺服器自己抓（10 秒內、不能是內部網路）"),
      svg: z.string().min(1).optional().describe("SVG 文件（最多 200 KB，不會執行任何 script）"),
      data: z.string().min(1).optional().describe("base64 的圖檔（解開後最多 10 MB）"),
      mediaType: z.string().regex(/^image\/[a-z0-9.+-]+$/).optional().describe("data 的類型，例如 image/png"),
      title: z.string().max(200).optional().describe("圖片說明（markdown 的 alt 文字）"),
    },
    annotations: { ...ADDS, openWorldHint: true },
  }, writing(async (a: { url?: string; svg?: string; data?: string; mediaType?: string; title?: string }) => {
    if (!images) return refusal("這裡不能上傳圖片。");
    const given = [a.url, a.svg, a.data].filter((v) => v !== undefined).length;
    if (given !== 1) return refusal("url、svg、data 要剛好給一個。什麼都沒有上傳。");
    let bytes: Buffer;
    if (a.svg !== undefined) {
      if (Buffer.byteLength(a.svg) > MAX_SVG) return refusal("SVG 最多 200 KB。什麼都沒有上傳。");
      bytes = Buffer.from(a.svg);
    } else if (a.data !== undefined) {
      if (!a.mediaType) return refusal("data 要配 mediaType（例如 image/png）。什麼都沒有上傳。");
      if (!/^[A-Za-z0-9+/=\s]+$/.test(a.data)) return refusal("data 要是 base64。什麼都沒有上傳。");
      bytes = Buffer.from(a.data, "base64");
      if (bytes.length > MAX_IMAGE_DATA) return refusal("圖檔最多 10 MB。什麼都沒有上傳。");
    } else {
      try {
        bytes = await images.fetch(a.url!);
      } catch (err) {
        if (err instanceof ImportError) {
          const why = err.code === "not_html" ? "這個網址不是圖片。" : err.code === "too_large" ? "這張圖片太大了（最多 10 MB）。" : IMPORT_FAILURE[err.code] ?? err.code;
          return refusal(`沒有上傳：${why}`);
        }
        throw err;
      }
    }
    const saved = await images.save(bytes);
    if (saved === "quota_exceeded") return refusal("帳號的空間已滿，沒有上傳。");
    if (saved === "uploads_busy") return refusal("正在上傳的東西太多了，請稍後再試；沒有上傳。");
    if (saved === "unsupported_image") return refusal("這不是看得懂的圖片（SVG、PNG、JPEG、WebP、GIF 等），沒有上傳。");
    const alt = (a.title ?? "").replace(/[\[\]\n]/g, " ").trim();
    return answer({ id: saved.id, width: saved.width, height: saved.height, markdown: `![${alt}](/api/files/${saved.id}/display)` });
  }));

  /* ---------- 互動頁 ---------- */

  server.registerTool("upload_page", {
    title: "上傳互動頁",
    description: "上傳一個自己包好所有東西的 HTML 頁面（例如 skill 畫的互動圖表、會動的示意圖），存成 Think Space 的互動頁。"
      + "頁面裡的 script 會跑，但在 sandbox 裡：碰不到 Think Space，也不能連外網（外部的字型、圖片、CDN、API 都載不到，要先內嵌進頁面）。"
      + "同一份檔案只存一次（existing: true，名稱不改）。回傳的 id 給 add_to_space 的 page 項目放上白板；markdown 直接寫進 create_note、edit_article 的內文就是文章裡的互動頁。"
      + "最多 5 MB；大的檔案用 think CLI 的 think page upload 比較好（不用把整份 HTML 寫進參數）。互動頁只有使用者自己看得到。",
    inputSchema: {
      html: z.string().min(1).describe("整份 HTML（UTF-8，以標籤開頭）"),
      title: z.string().max(200).optional().describe("名稱（沒給就用頁面的 <title>）"),
    },
    annotations: ADDS,
  }, writing(async (a: { html: string; title?: string }) => {
    if (!pages) return refusal("這裡不能上傳互動頁。");
    const saved = await pages.save(new TextEncoder().encode(a.html), a.title);
    if (saved === "quota_exceeded") return refusal("帳號的空間已滿，沒有上傳。");
    if (saved === "uploads_busy") return refusal("正在上傳的東西太多了，請稍後再試；沒有上傳。");
    if (saved === "too_large") return refusal("互動頁最多 5 MB，沒有上傳。");
    if (saved === "not_html") return refusal("這不是 HTML（要是以標籤開頭的 HTML 文件），沒有上傳。");
    const alt = saved.title.replace(/[\[\]\n]/g, " ").replace(/\s+/g, " ").trim();
    return answer({ id: saved.id, title: saved.title, bytes: saved.bytes, existing: saved.existing, markdown: `![${alt}](/api/pages/${saved.id})` });
  }));
}

