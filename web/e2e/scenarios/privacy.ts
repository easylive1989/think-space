import { mkdtempSync, writeFileSync } from "node:fs";
import Database from "better-sqlite3";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { Page, Response } from "playwright-core";
import sharp from "sharp";
import type { Harness } from "../harness";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { FAKE_AGENT_DONE } from "../fake-agent";
import { FAKE_OPENAI_KEY } from "../fake-openai";
import { FAKE_CLOUDFLARE_KEY } from "../fake-cloudflare";
import { equal, eventually, visible } from "../assert";
import {
  card, CHATGPT_CALLBACK, CLAUDE_CALLBACK, connectClaude, createSpace, ownerCookie, embed, fakeThirdParties, frame, imageElement, PKCE_CHALLENGE,
  keepAiKeys, PKCE_VERIFIER, putElements, shapeElement, textElement, uploadEbook, uploadImage, uploadPdfArticle,
} from "../fixtures";
import { makePdf } from "../book-fixtures";
import { buildArticleCard, buildBoardCard, buildPageCard } from "@think/shared";

// every piece of the owner's content carries one of these; no visitor response may contain any of them
const MARKERS = ["ZQX", "機密"];
const MISSING = "00000000-0000-4000-8000-000000000000";
const MISSING_FILE = "AAAAAAAAAAAAAAAAAAAAAA";

interface Seen { url: string; status: number; body: string }

/** records every response a visitor page receives */
function record(page: Page, seen: Seen[]) {
  page.on("response", async (res: Response) => {
    // the build (its chunks, and their names in a page) is made before any content exists, yet a chunk's hash can
    // spell a marker (SiteHeader-BPPZQX-F.js): only what the server sends at run time is looked at
    try {
      const built = new URL(res.url()).pathname.startsWith("/assets/");
      const body = built ? "" : (await res.body()).toString("utf8").replace(/assets\/[\w.-]+/g, "");
      seen.push({ url: res.url(), status: res.status(), body });
    } catch { /* redirects, aborted */ }
  });
}

export async function run(h: Harness) {
  // nothing is public (2026-11-27): whatever the owner has, a visitor gets nothing of it, from any page or API
  const H = await createSpace(h, "機密書-ZQX");
  const sticky = card("sticky", "機密便利貼-ZQX1", { x: 0, y: 0 });
  const md = card("sticky", "機密標題-ZQX2\n內文", { x: 300, y: 0 });
  const fileId = await uploadImage(h, await sharp({ create: { width: 64, height: 48, channels: 3, background: "#c33" } }).jpeg().toBuffer());
  const image = { ...imageElement(fileId, 0, 400, 320, 240), text: "機密圖片-ZQX3" };
  (image.data as any).customData = { title: "機密圖片-ZQX3" };
  const fr = frame("機密框-ZQX4", -50, -50, 900, 800);
  const txt = textElement("機密文字-ZQX5", 0, 700);
  // an embed's link is as private as its title
  const SECRET_HOST = "zqx-secret.example";
  const video = embed(`https://${SECRET_HOST}/watch-ZQX6`, "機密影片-ZQX7", { x: 600, y: 400 });
  const hidden = [sticky, md, image, fr, txt, video];
  await putElements(h, H, hidden);
  const coverId = await uploadImage(h, await sharp({ create: { width: 30, height: 40, channels: 3, background: "#33c" } }).png().toBuffer(), "image/png");
  await h.api(`/api/spaces/${H}`, { method: "PATCH", body: JSON.stringify({ coverFileId: coverId }) });
  await h.api("/api/library", {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify({ items: [{ id: "lib1", status: "published", created: 1, name: "機密素材-ZQX9", elements: [{ ...(txt.data as object), id: "lib1-e" }] }], base: 0 }),
  });
  const group = (await (await h.api("/api/groups", { method: "POST", body: JSON.stringify({ name: "機密分組-ZQX9" }) })).json()).id as string;
  await h.api(`/api/spaces/${H}`, { method: "PATCH", body: JSON.stringify({ groupId: group }) });

  // a second board: a card shared with the first, a board card, an article card and a 互動頁 card
  const H2 = await createSpace(h, "機密第二本-ZQX");
  const sharedCard = card("sticky", "機密共用卡-ZQXS", { x: 0, y: 600 });
  await putElements(h, H, [sharedCard]);
  const sharedCopy = (await (await h.api(`/api/spaces/${H2}/cards`, { method: "POST", body: JSON.stringify({ from: sharedCard.id }) })).json()).element.id as string;
  const folderId = (await (await h.api("/api/folders", { method: "POST", body: JSON.stringify({ name: "機密資料夾-ZQXA" }) })).json()).id as string;
  // the owner's Claude API key is in the owner's browser alone
  const keyHolder = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, keyHolder, { claude: FAKE_CLAUDE_KEY });
  await keyHolder.context().close();
  await wrongKeyStaysOut(h, H);
  await cloudflareKeyOnlyForPictures(h);
  const newArticle = async (body: object) =>
    (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify(body) })).json()).id as string;
  const noteId = await newArticle({ title: "機密筆記-ZQXB", body: `機密內文-ZQXC [[${H}|機密書-ZQX]]`, folderId });
  equal((await h.api(`/api/articles/${noteId}/played`, { method: "PUT", body: JSON.stringify({ seconds: 42 }) })).status, 204, "the owner played the note");
  // the blog's folder: read by the blog's build with a read-only token, never by a visitor
  const blogFolder = (await (await h.api("/api/folders", { method: "POST", body: JSON.stringify({ name: "部落格-ZQXG" }) })).json()).id as string;
  const blogPost = await newArticle({ title: "部落格文章-ZQXH", folderId: blogFolder, body: "部落格內文-ZQXH" });
  equal((await h.api(`/api/articles/${blogPost}`, { method: "PATCH", body: JSON.stringify({ publishedOn: "2026-11-27", summary: "摘要-ZQXH" }) })).status, 200,
    "a blog post's date and summary");
  // an image uploaded with think file upload, used in an article
  const secretPng = join(mkdtempSync(join(tmpdir(), "e2e-privacy-")), "secret.png");
  writeFileSync(secretPng, await sharp({ create: { width: 30, height: 20, channels: 3, background: "#123456" } }).png().toBuffer());
  const cliImage = await h.think(["file", "upload", secretPng]);
  equal(cliImage.code, 0, "think file upload");
  const articleImage = cliImage.json.id as string;
  // 互動頁: on a board, in an article, used nowhere
  const uploadPage = async (name: string) => {
    const res = await h.api(`/api/pages?title=${encodeURIComponent(name)}`, { method: "POST", body: `<!doctype html><title>${name}</title><p>${name}</p>` });
    equal(res.status, 201, `uploaded the page ${name}`);
    return (await res.json()).id as string;
  };
  const pages = { onBoard: await uploadPage("機密白板的頁-ZQXP"), inArticle: await uploadPage("機密文章的頁-ZQXP"), unused: await uploadPage("沒用到的頁-ZQXP") };
  // 文件裡上傳的 PDF (2026-12-05): its article and its file are the owner's alone
  const secretPdf = (await uploadPdfArticle(h, makePdf({ pages: 1, title: "機密講義-ZQXD", salt: "privacy" }), { title: "機密講義-ZQXD", words: "機密講義內文-ZQXD" })).article;
  // a video in an article (only kept and sent back: the EBML magic is all the server looks at)
  const videoRes = await h.api("/api/videos", {
    method: "POST", headers: { "content-type": "video/webm" }, body: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...Buffer.from("機密影片-ZQXV")]),
  });
  equal(videoRes.status, 201, "the owner uploads a video");
  const videoId = (await videoRes.json()).id as string;
  equal((await h.api(`/api/videos/${videoId}`)).status, 200, "the owner plays the video");
  const pageCover = await uploadImage(h, await sharp({ create: { width: 40, height: 30, channels: 3, background: "#4a4" } }).png().toBuffer(), "image/png");
  await newArticle({ title: "機密圖文-ZQXI", body: `機密圖文內文-ZQXI\n\n${cliImage.json.markdown}\n\n![機密頁](/api/pages/${pages.inArticle})` });
  await putElements(h, H2, [
    card("sticky", `機密提到-ZQX8 [[${H}|機密書-ZQX]] [[${noteId}|機密筆記-ZQXB]]`, { x: 0, y: 0 }),
    buildBoardCard({ spaceId: H, x: 0, y: -300, index: null }),
    buildArticleCard({ articleId: noteId, x: 300, y: -600, index: null }),
    buildPageCard({ pageId: pages.onBoard, title: "機密白板的頁-ZQXP", cover: pageCover, x: 0, y: 1400, index: null }),
  ]);
  // AI 生成's picture, put in an article
  const drawn = await (async () => {
    const res = await h.api(`/api/articles/${noteId}/ai`, {
      method: "POST", headers: { "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY, "X-Think-Key-OpenAI": FAKE_OPENAI_KEY },
      body: JSON.stringify({ text: `畫 工具：${JSON.stringify([{ name: "generate_image", input: { prompt: "機密的圖" } }])}`, files: [] }),
    });
    equal(res.status, 202, "AI 生成 is asked for a picture");
    const job = await res.json();
    let ended: { status: string; reply: string } | undefined;
    await eventually(async () => {
      const view = await (await h.api(`/api/articles/${noteId}/ai/threads/${job.threadId}`)).json();
      ended = view.jobs.find((x: { id: string }) => x.id === job.id);
      return ended?.status;
    }, "done", "AI 生成 drew a picture");
    return JSON.parse(ended!.reply.slice(FAKE_AGENT_DONE.length)).fileId as string;
  })();
  await newArticle({ title: "機密 AI 圖-ZQXJ", body: `![機密的圖](/api/files/${drawn}/display)` });
  // what AI 生成 proposed and the owner has not applied (2026-12-02): kept on the server, the owner's alone
  const proposed = await (async () => {
    const res = await h.api(`/api/articles/${noteId}/ai`, {
      method: "POST", headers: { "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY },
      body: JSON.stringify({ text: `改 工具：${JSON.stringify([{ name: "insert_in_article", input: { text: "機密的提議-ZQXQ" } }])}`, files: [] }),
    });
    equal(res.status, 202, "AI 生成 is asked to edit");
    const job = await res.json();
    let ended: { status: string; proposal?: { id: string; status: string } } | undefined;
    await eventually(async () => {
      const view = await (await h.api(`/api/articles/${noteId}/ai/threads/${job.threadId}`)).json();
      ended = view.jobs.find((x: { id: string }) => x.id === job.id);
      return ended?.status;
    }, "done", "AI 生成 proposed an edit");
    equal(ended!.proposal?.status, "pending", "the proposal waits");
    equal((await (await h.api(`/api/articles/${noteId}/ai/proposals/${ended!.proposal!.id}`)).json()).after.body.includes("機密的提議-ZQXQ"), true, "the owner reads the proposal");
    return ended!.proposal!.id;
  })();

  // subscriptions and what they bring in
  const site = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
    res.end(`<rss version="2.0"><channel><title>機密訂閱-ZQXD</title>
      <item><title>機密條目-ZQXE</title><link>https://example.com/zqx</link><guid>1</guid></item></channel></rss>`);
  });
  site.listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  const subscribed = await h.api("/api/feeds", { method: "POST", body: JSON.stringify({ url: `http://127.0.0.1:${(site.address() as AddressInfo).port}/rss` }) });
  site.close();
  equal(subscribed.status, 201, "the owner subscribes");
  const feedId = (await subscribed.json()).feed.id as string;
  const inboxId = (await (await h.api("/api/inbox")).json())[0].id as string;
  // an HTML article, and an article in the inbox
  const htmlRes = await h.api("/api/articles", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ format: "html", body: "<title>機密日報-ZQX</title><h1>機密新聞-ZQX</h1><p>只有擁有者看得到</p>" }),
  });
  equal(htmlRes.status, 201, "the owner posts an HTML article");
  const htmlId = (await htmlRes.json()).id as string;
  const held = await h.api("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title: "收件匣機密-ZQXI", body: "機密的收件匣內文-ZQXI", source: "機密來源-ZQXI" }) });
  equal(held.status, 201, "the owner sends an article into the inbox");
  const heldId = (await held.json()).article.id as string;

  // the 書庫: a book with a cover and its e-book, a category, highlights (one put on a board)
  const listedBook = (await (await h.api("/api/listed-books", { method: "POST", body: JSON.stringify({ title: "機密紙本書-ZQXF" }) })).json()) as { id: string };
  const bookCategory = (await (await h.api("/api/book-categories", { method: "POST", body: JSON.stringify({ name: "機密的類型-ZQXH" }) })).json()) as { id: string };
  const listedCover = ((await (await h.api(`/api/listed-books/${listedBook.id}/cover`, {
    method: "PUT", headers: { "content-type": "image/png" },
    body: new Uint8Array(await sharp({ create: { width: 30, height: 40, channels: 3, background: "#c33" } }).png().toBuffer()),
  })).json()) as { coverFileId: string }).coverFileId;
  const book = await uploadEbook(h, makePdf({ pages: 2, title: "機密書籍-ZQXF" }), {
    title: "機密書籍-ZQXF", author: "機密作者-ZQXG", cover: await sharp({ create: { width: 30, height: 40, channels: 3, background: "#3c3" } }).png().toBuffer(),
    listedBookId: listedBook.id,
  });
  const bookCover = book.coverFileId!;
  const todo = await (await h.api("/api/todos", { method: "POST", body: JSON.stringify({ text: "機密待辦-ZQXTODO" }) })).json() as { id: string };
  const newHighlight = async (body: object) =>
    (await (await h.api("/api/highlights", { method: "POST", body: JSON.stringify(body) })).json()).highlight.id as string;
  const highlightId = await newHighlight({ quote: "機密畫線引文-ZQXQ", doc: { kind: "book", id: book.id }, locator: { kind: "pdf", page: 1, offset: 0 }, where: "p.1" });
  const typedHighlight = await newHighlight({ quote: "機密畫線-ZQXK", color: "pink", source: "機密出處-ZQXJ" });
  equal((await h.api(`/api/spaces/${H2}/highlights`, { method: "POST", body: JSON.stringify({ highlightId }) })).status, 200, "a highlight put into a board");

  // the kinds of diagram
  const newBoard = async (name: string, kind: string) =>
    (await (await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name, kind }) })).json()).id as string;
  const diagrams = [await newBoard("機密心智圖-ZQXM", "mindmap"), await newBoard("機密循環圖-ZQXO", "loops")];
  await putElements(h, diagrams[1]!, [{ id: "loopHiddenNode01", kind: "node", text: "機密變數-ZQXV", data: { type: "loop", order: "a1" } } as never]);

  // the Claude connector: access tokens of the owner's, and the owner's cookie, which /mcp must not take
  const claudeToken = (await connectClaude(h)).tokens.access_token;
  const chatgptToken = (await connectClaude(h, { name: "ChatGPT", callback: CHATGPT_CALLBACK })).tokens.access_token;
  const cookieOfOwner = await ownerCookie(h);

  const boards = [H, H2, ...diagrams];
  const articles = [noteId, blogPost, htmlId];

  // asked straight of the API: every owner's path one refusal whatever exists, every file like one that never was
  const straightToTheApi = async (page: Page, seen: Seen[]) => {
    const call = async (method: string, path: string, data?: unknown) => {
      const res = await page.request.fetch(`${h.baseUrl}${path}`, { method, ...(data === undefined ? {} : { data }) });
      const r = { url: path, status: res.status(), body: await res.text() };
      seen.push(r);
      return r;
    };
    const refused = async (method: string, path: string, data: unknown = {}) => {
      const r = await call(method, path, method === "GET" ? undefined : data);
      equal(`${r.status} ${r.body}`, '401 {"error":"unauthorized"}', `${method} ${path} is the owner's alone`);
    };
    const same = async (path: string, missingPath: string) => {
      const a = await call("GET", path);
      const b = await call("GET", missingPath);
      equal(`${a.status} ${a.body}`, `${b.status} ${b.body}`, `${path} answers like ${missingPath}`);
    };
    const reads = [
      "/api/spaces", "/api/groups", `/api/search?q=ZQX`, "/api/cards", `/api/cards?space=${H}`, `/api/cards/${sticky.id}`,
      ...[...boards, MISSING].flatMap((id) => [`/api/spaces/${id}/elements`, `/api/spaces/${id}/elements?shared=1`, `/api/spaces/${id}/revision`,
        `/api/spaces/${id}/mentioned-by`, `/api/spaces/${id}/ai/threads`, `/api/spaces/${id}/ai/proposals/${proposed}`]),
      ...[...hidden.map((e) => e.id), sharedCard.id, sharedCopy, MISSING].map((id) => `/api/elements/${id}/relations`),
      `/api/elements/lookup?ids=${[...hidden.map((e) => e.id), H, MISSING, noteId, blogPost, heldId, book.id, highlightId].join(",")}`,
      `/api/elements/search?q=ZQX&spaceId=${H}`,
      "/api/folders", "/api/articles", `/api/articles?folder=${blogFolder}`, `/api/articles?folder=${folderId}`,
      ...[...articles, heldId, MISSING].flatMap((id) => [`/api/articles/${id}`, `/api/articles/${id}/relations`, `/api/articles/${id}/translation`,
        `/api/articles/${id}/transcription`, `/api/articles/${id}/brief`, `/api/articles/${id}/ai/threads`, `/api/articles/${id}/ai/proposals/${proposed}`,
        `/api/articles/${id}/versions`, `/api/articles/${id}/versions/${MISSING}`]),
      "/api/article-history/size",
      "/api/feeds", "/api/feed-groups", "/api/inbox", `/api/inbox?feed=${feedId}`, "/api/inbox?state=skipped", "/api/inbox?state=skipped&source=", "/api/inbox?state=saved&source=", "/api/inbox/sources",
      `/api/inbox/${inboxId}`, `/api/inbox/${heldId}`, "/api/library",
      "/api/books", `/api/books/${book.id}`, `/api/books/${book.id}/file`, `/api/books/${book.id}/relations`, `/api/books/${MISSING}`,
      `/api/books/${book.id}/text`, `/api/books/${book.id}/text?find=ZQXF`, `/api/books/${MISSING}/text`,
      "/api/listed-books", `/api/listed-books/${listedBook.id}`, `/api/listed-books/${MISSING}`, "/api/book-categories",
      "/api/highlights", `/api/highlights/${highlightId}`, `/api/highlights/${typedHighlight}`, `/api/highlights?doc=${book.id}`,
      `/api/pages/${pages.onBoard}/info`, `/api/pages/${MISSING}/info`,
      "/api/settings/ai", "/api/settings/agent", "/api/settings/brief", "/api/settings/image", "/api/settings/groq", "/api/settings/backup", "/api/settings/ai-keys/removed",
      "/api/tokens", "/api/auth/google", "/api/export", "/api/export/status", "/api/oauth/connections", "/api/oauth/authorize?client_id=x",
      "/api/account/disk", "/api/proposals", "/api/ask/ai/threads", `/api/ask/ai/threads/${MISSING}`, "/api/ai/threads",
      // 待辦 (2026-12-30)
      "/api/todos", "/api/todos?state=ended",
      // 和 AI 一起回顧 (2026-12-23)
      "/api/review/invite", "/api/review/2026-12-10/ai/threads", `/api/review/2026-12-10/ai/threads/${MISSING}`,
      // an uploaded image itself: whether it is used (版本歷史's 永久刪除, 2026-12-19)
      `/api/media/${fileId}`, `/api/media/${articleImage}`, `/api/media/${MISSING_FILE}`, "/api/trash",
    ];
    for (const path of reads) await refused("GET", path);
    for (const [method, path] of [
      ["POST", "/api/spaces"], ["PATCH", `/api/spaces/${H}`], ["DELETE", `/api/spaces/${H}`], ["PUT", `/api/spaces/${H}/elements`],
      ["POST", `/api/spaces/${H}/cards`], ["POST", `/api/spaces/${H}/highlights`], ["POST", `/api/spaces/${H}/articles`], ["POST", `/api/spaces/${MISSING}/articles`], ["POST", `/api/spaces/${H}/ai`],
      ["POST", `/api/articles/${noteId}/highlights`], ["POST", `/api/articles/${MISSING}/highlights`],
      ["POST", "/api/cards"], ["PATCH", `/api/cards/${sticky.id}`], ["DELETE", `/api/cards/${sticky.id}?base=1`],
      ["POST", "/api/articles"], ["PATCH", `/api/articles/${noteId}`], ["DELETE", `/api/articles/${noteId}`], ["PUT", `/api/articles/${noteId}/played`],
      ["POST", `/api/articles/${noteId}/translate`], ["POST", `/api/articles/${noteId}/transcribe`],
      ["POST", `/api/articles/${noteId}/versions/${MISSING}/restore`], ["POST", `/api/articles/${MISSING}/versions/${MISSING}/restore`],
      ["POST", `/api/articles/${heldId}/brief`], ["POST", `/api/articles/${heldId}/brief?sections=1`], ["POST", `/api/articles/${heldId}/brief/cancel`], ["PUT", "/api/settings/brief"], ["POST", `/api/articles/${noteId}/ai`],
      ["POST", `/api/articles/${noteId}/ai/proposals/${proposed}/apply`], ["POST", `/api/articles/${noteId}/ai/proposals/${proposed}/reject`],
      ["POST", `/api/articles/${MISSING}/ai/proposals/${proposed}/apply`], ["POST", `/api/articles/${MISSING}/ai/proposals/${proposed}/reject`],
      ["POST", `/api/spaces/${H}/ai/proposals/${proposed}/apply`], ["POST", `/api/spaces/${H}/ai/proposals/${proposed}/reject`],
      ["POST", `/api/spaces/${MISSING}/ai/proposals/${proposed}/apply`], ["POST", `/api/spaces/${MISSING}/ai/proposals/${proposed}/reject`],
      ["POST", "/api/articles/clip"], ["POST", "/api/articles/import"], ["PATCH", `/api/folders/${folderId}`], ["DELETE", `/api/folders/${folderId}?withContents=1`], ["PUT", "/api/folders/order"],
      ["POST", "/api/inbox/articles"], ["POST", `/api/inbox/${inboxId}/keep`], ["POST", `/api/inbox/${heldId}/skip`], ["POST", `/api/inbox/${heldId}/restore`], ["PATCH", `/api/feeds/${feedId}`],
      ["PUT", "/api/library"], ["POST", "/api/files"], ["POST", "/api/videos"], ["POST", "/api/pages"], ["POST", "/api/pdfs"], ["PUT", `/api/articles/${secretPdf.id}/place`],
      ["POST", "/api/books"], ["PATCH", `/api/books/${book.id}`], ["PUT", `/api/books/${book.id}/progress`],
      ["POST", "/api/listed-books"], ["PATCH", `/api/listed-books/${listedBook.id}`], ["PUT", `/api/listed-books/${listedBook.id}/cover`],
      ["PATCH", `/api/book-categories/${bookCategory.id}`], ["DELETE", `/api/book-categories/${bookCategory.id}`],
      ["POST", "/api/highlights"], ["PATCH", `/api/highlights/${highlightId}`], ["DELETE", `/api/highlights/${highlightId}`],
      ["POST", "/api/bookmarks/preview"], ["PUT", "/api/settings/ai"], ["POST", "/api/settings/ai-keys/anthropic/check"], ["POST", "/api/settings/ai-keys/cloudflare/check"], ["POST", "/api/settings/groq/check"],
      ["POST", "/api/backup/now"], ["POST", "/api/tokens"], ["DELETE", "/api/tokens/x"], ["POST", "/api/auth/google/link"], ["DELETE", "/api/auth/google"],
      ["DELETE", `/api/oauth/connections/${MISSING}`], ["POST", "/api/oauth/authorize"],
      ["POST", "/api/ask/ai"], ["DELETE", `/api/ask/ai/threads/${MISSING}`], ["POST", `/api/ask/ai/jobs/${MISSING}/stop`],
      ["POST", "/api/views"], ["GET", "/api/settings/review"], ["PUT", "/api/settings/review"],
      ["POST", "/api/todos"], ["PATCH", `/api/todos/${todo.id}`], ["PATCH", `/api/todos/${MISSING}`],
      ["GET", "/api/todos?thread=x"], ["POST", `/api/todos/${todo.id}/notes`], ["POST", `/api/todos/${MISSING}/notes`],
      ["POST", "/api/review/invite/dismiss"], ["POST", "/api/review/2026-12-10/todos"], ["POST", "/api/review/2026-12-10/asks"], ["POST", "/api/review/2026-12-10/ai"], ["POST", `/api/review/2026-12-10/ai/jobs/${MISSING}/stop`],
      ["DELETE", `/api/media/${fileId}`], ["DELETE", `/api/media/${MISSING_FILE}`], ["DELETE", `/api/trash/${fileId}`],
    ] as const) await refused(method, path, { name: "訪客的", base: 1, body: "x", isPublic: true, highlightId, from: sticky.id });
    equal((await (await h.api(`/api/articles/${noteId}/ai/proposals/${proposed}`)).json()).status, "pending", "a visitor decides nothing about AI's proposal");
    // a book's text (2026-12-05): a read-only token reads it, but makes no highlight
    {
      const reader = (await (await h.api("/api/tokens", { method: "POST", body: JSON.stringify({ name: "唯讀的書", readOnly: true }) })).json()).token as string;
      const auth = { authorization: `Bearer ${reader}` };
      const text = await fetch(`${h.apiUrl}/api/books/${book.id}/text`, { headers: auth });
      equal([text.status, JSON.stringify(await text.json()).includes("ZQXF")], [200, true], "a read-only token reads a book's text");
      const made = await fetch(`${h.apiUrl}/api/highlights`, { method: "POST", headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ doc: { kind: "book", id: book.id }, quote: "機密", locate: true }) });
      equal([made.status, (await made.json()).error], [403, "read_only_token"], "…and makes no highlight");
      // nor says what was opened
      for (const [path, body] of [["/api/views", { kind: "article", id: noteId, seconds: 30, reach: 1 }],
        // 和 AI 一起回顧 (2026-12-23): nor turns a day down, nor begins going over it
        ["/api/review/invite/dismiss", { day: "2026-12-10" }], ["/api/review/2026-12-10/ai", { files: [], text: "開始回顧" }]] as const) {
        const res = await fetch(`${h.apiUrl}${path}`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body) });
        equal([res.status, (await res.json()).error], [403, "read_only_token"], `a read-only token on ${path}`);
      }
      // 待辦 (2026-12-30): read, never added to nor changed
      const todos = await fetch(`${h.apiUrl}/api/todos`, { headers: auth });
      equal([todos.status, JSON.stringify(await todos.json()).includes("ZQXTODO")], [200, true], "a read-only token reads the todos");
      for (const [method, path, body] of [["POST", "/api/todos", { text: "多的" }], ["POST", "/api/review/2026-12-10/todos", { offer: "x", todos: [] }], ["POST", "/api/review/2026-12-10/asks", { todo: todo.id, base: 1, state: "done" }], ["PATCH", `/api/todos/${todo.id}`, { base: 1, state: "done" }], ["POST", `/api/todos/${todo.id}/notes`, { article: noteId }]] as const) {
        const res = await fetch(`${h.apiUrl}${path}`, { method, headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body) });
        equal([res.status, (await res.json()).error], [403, "read_only_token"], `a read-only token's ${method} ${path}`);
      }
      const putReview = await fetch(`${h.apiUrl}/api/settings/review`, { method: "PUT", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ invite: false }) });
      equal([putReview.status, (await putReview.json()).error], [403, "read_only_token"], "a read-only token changes no review settings");
    }
    // the blog's old lists are gone: like any address the API does not have
    for (const path of ["/api/public/articles", "/api/public/books"]) await same(path, "/api/public/nothing-here");
    // images, covers, videos and 互動頁: like ones that never were, wherever they are used
    for (const id of [fileId, coverId, articleImage, pageCover, drawn, bookCover, listedCover]) {
      await same(`/api/files/${id}/display`, `/api/files/${MISSING_FILE}/display`);
      await same(`/api/files/${id}/thumb`, `/api/files/${MISSING_FILE}/thumb`);
    }
    equal((await call("GET", `/api/files/${MISSING_FILE}/display`)).status, 404, "a file that never was is 404");
    await same(`/api/videos/${videoId}`, `/api/videos/${MISSING}`);
    equal((await call("GET", `/api/videos/${videoId}`)).status, 404, "a video is 404 to a visitor");
    for (const id of Object.values(pages)) await same(`/api/pages/${id}`, "/api/pages/nopagewiththisid");
    await same(`/api/pdfs/${secretPdf.pdfId}`, "/api/pdfs/nopdfwiththisid");
    await refused("GET", `/api/articles/${secretPdf.id}`);
    // the Claude connector: /mcp takes a bearer token alone; nothing, the owner's cookie and a made-up token: one 401
    for (const headers of [{}, { cookie: cookieOfOwner }, { authorization: "Bearer tsa_madeup" }] as Record<string, string>[]) {
      for (const [name, args] of [["search", { query: "ZQX" }], ["create_note", { title: "訪客寫的", body: "x" }],
        ["list_todos", {}], ["add_todo", { text: "訪客寫的" }]] as const) {
        const res = await page.request.fetch(`${h.baseUrl}/mcp`, {
          method: "POST", headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream" },
          data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
        });
        const r = { url: "/mcp", status: res.status(), body: await res.text() };
        seen.push(r);
        equal(`${r.status} ${r.body}`, '401 {"error":"unauthorized"}', `/mcp ${name} with ${Object.keys(headers)[0] ?? "nothing"}`);
      }
    }
    // (a read-only connection's writing tools are refused in the connector scenario, #7)
    // a connector's access token is good on /mcp alone, never on the site's API
    for (const [who, token] of [["Claude", claudeToken], ["ChatGPT", chatgptToken]] as const) {
      for (const path of ["/api/spaces", "/api/search?q=ZQX", `/api/spaces/${H}/elements`, `/api/articles/${blogPost}`, "/api/oauth/connections"]) {
        const res = await page.request.fetch(`${h.baseUrl}${path}`, { headers: { authorization: `Bearer ${token}` } });
        const r = { url: path, status: res.status(), body: await res.text() };
        seen.push(r);
        equal(`${r.status} ${r.body}`, '401 {"error":"unauthorized"}', `${who}'s connector token on ${path}`);
      }
    }
  };

  for (const device of ["desktop", "phone"] as const) {
    const seen: Seen[] = [];
    const page = await h.newPage({ device });
    await fakeThirdParties(page);
    record(page, seen);
    // AI keys are the owner's browser's: a visitor's never downloads the vault, and never sends a key header
    const keyTraffic: string[] = [];
    page.on("request", (req) => {
      if (/ai-key-vault/.test(req.url()) || Object.keys(req.headers()).some((k) => k.startsWith("x-think-key-"))) keyTraffic.push(req.url());
    });
    // a visitor's browser must never even ask for an embed's link
    const asked: string[] = [];
    page.on("request", (req) => { if (req.url().includes(SECRET_HOST)) asked.push(req.url()); });
    const apiAsked: string[] = [];
    page.on("request", (req) => { const p = new URL(req.url()).pathname; if (p.startsWith("/api/")) apiAsked.push(p); });

    // every page with content is the landing, a board's or an article's by its link too, whatever exists
    for (const path of ["/", `/search?q=ZQX`, "/settings", "/sync", "/ask", `/ask/${MISSING}`, "/read", ...[...articles, heldId, MISSING].map((id) => `/read/${id}`),
      ...[...boards, MISSING].map((id) => `/s/${id}`)]) {
      await page.goto(`${h.baseUrl}${path}`);
      await visible(page.getByText("這裡的內容只有擁有者看得到"));
      equal(await page.getByRole("button", { name: "AI 生成" }).count(), 0, `${device}: no AI 生成 on ${path}`);
      equal(await page.getByRole("button", { name: "問 AI" }).count(), 0, `${device}: no 問 AI on ${path}`);
      equal(await page.locator(".app-ribbon, .app-tabs, .sync-light").count(), 0, `${device}: no ribbon, tabs or sync light on ${path}`);
      // the landing fits the screen, a phone's too
      equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${device}: no sideways scrolling on ${path}`);
    }
    // 全站快捷鍵 are the owner's: a visitor's keys open nothing, go nowhere and ask nothing
    for (const path of ["/", `/read/${articles[0]}`, `/s/${boards[0]}`]) {
      await page.goto(`${h.baseUrl}${path}`);
      await visible(page.getByText("這裡的內容只有擁有者看得到"));
      // (Ctrl/⌘ K is the owner's search box over these pages)
      for (const key of ["Control+k", "Shift+Slash", "/", "g", "d", "s", "e"]) await page.keyboard.press(key);
      await page.waitForTimeout(1000);
      equal(new URL(page.url()).pathname, path === "/" ? "/" : path, `${device}: keys on ${path} go nowhere`);
      equal(await page.getByRole("dialog").count(), 0, `${device}: keys on ${path} open nothing`);
      equal(await page.locator(".key-hint").count(), 0, `${device}: no g hint on ${path}`);
    }
    // the frame a board embedded in an article opens: one that never was, for a board and for nothing alike
    const embedText = async (id: string) => {
      await page.goto(`${h.baseUrl}/embed/${id}`);
      await visible(page.getByText("找不到這個白板"));
      return page.locator("body").innerText();
    };
    equal(await embedText(H), await embedText(MISSING), `${device}: a board's frame reads as one that never was`);
    // the owner's other areas: they ask only who is looking, and offer to sign in
    for (const path of ["/books", `/books/${book.id}`, `/books/listed/${listedBook.id}`, "/cards", "/inbox", "/inbox/saved", `/inbox/read/${heldId}`, "/spaces", "/proposals", "/settings/backup"]) {
      await page.goto(`${h.baseUrl}${path}`);
      await visible(page.getByRole("link", { name: "登入" }));
      equal(await page.locator(".app-ribbon, .app-tabs, .sync-light").count(), 0, `${device}: no ribbon, tabs or sync light on ${path}`);
    }
    await page.waitForTimeout(500);
    equal([...new Set(apiAsked)], ["/api/auth/me"], `${device}: a visitor's pages ask only who is looking`);
    // 登入 and back again: going back to an address of the owner's reads nothing ahead for it
    if (device === "desktop") {
      const moving = await h.newPage({ motion: true });
      const ahead: string[] = [];
      moving.on("request", (req) => { const p = new URL(req.url()).pathname; if (p.startsWith("/api/")) ahead.push(p); });
      for (const path of ["/inbox", "/spaces", `/s/${boards[0]}`, `/books/${book.id}`]) {
        await moving.goto(`${h.baseUrl}${path}`);
        await moving.getByRole("link", { name: "登入" }).first().click();
        await moving.waitForURL(/\/login/);
        await moving.goBack();
        await visible(moving.getByRole("link", { name: "登入" }).first());
      }
      await moving.waitForTimeout(500);
      equal(ahead.filter((p) => !p.startsWith("/api/auth/")), [], "a visitor going back asks for nothing of the owner's");
      await moving.context().close();
    }
    if (device === "desktop") await straightToTheApi(page, seen);

    const leaks = seen.filter((r) => [...MARKERS, group, folderId, blogFolder, feedId, inboxId, bookCover, listedCover, sharedCopy, FAKE_CLAUDE_KEY, WRONG_KEY]
      .some((m) => r.body.includes(m)));
    // no way in to the AI keys: 設定 is the landing, and this browser has no vault
    await page.goto(`${h.baseUrl}/settings`);
    await visible(page.getByText("這裡的內容只有擁有者看得到"));
    equal(await page.getByLabel(/API key/).count(), 0, `${device}: a visitor's 設定 has no key field`);
    equal(await page.evaluate("indexedDB.databases().then((all) => all.some((d) => d.name === 'think-ai-keys'))"), false,
      `${device}: a visitor's browser has no key vault`);
    // nor are articles kept on it to be read offline, also where the owner once turned that on
    equal(await page.evaluate("indexedDB.databases().then((all) => all.some((d) => d.name === 'think-offline'))"), false,
      `${device}: a visitor's browser keeps no article`);
    await page.evaluate(() => localStorage.setItem("think.offline", "on"));
    for (const path of [`/read/${folderId}`, "/inbox", "/settings/reading"]) await page.goto(`${h.baseUrl}${path}`);
    await visible(page.getByText("這裡的內容只有擁有者看得到"));
    equal(await page.evaluate(`(async () => {
      if (!(await indexedDB.databases()).some((d) => d.name === "think-offline")) return 0;
      const db = await new Promise((ok) => { const r = indexedDB.open("think-offline"); r.onsuccess = () => ok(r.result); });
      const n = await new Promise((ok) => { const r = db.transaction("articles").objectStore("articles").count(); r.onsuccess = () => ok(r.result); });
      db.close();
      return n;
    })()`), 0, `${device}: none with it turned on either`);
    await page.evaluate(() => localStorage.removeItem("think.offline"));
    equal(keyTraffic, [], `${device}: a visitor's browser asks for nothing of the AI keys`);
    equal(asked, [], `${device}: requests for an embed's link`);
    if (leaks.length) throw new Error(`${device}: the owner's content reached a visitor:\n${leaks.map((r) => `${r.status} ${r.url}`).join("\n")}`);
    console.log(`privacy: ${device} checked ${seen.length} responses`);
  }

  await noOtherAccounts(h);
}

const WRONG_KEY = "sk-ant-e2e-wrong-key-ZQXK";

/**
 * Cloudflare's key (生圖 only, 2026-11-30) goes with nothing that cannot draw: a translation started in the owner's
 * browser, which has it, sends Claude's key alone
 */
async function cloudflareKeyOnlyForPictures(h: Harness) {
  const page = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY, cloudflare: FAKE_CLOUDFLARE_KEY });
  const sent: Record<string, string>[] = [];
  page.on("request", (req) => { if (req.method() === "POST" && new URL(req.url()).pathname.endsWith("/translate")) sent.push(req.headers()); });
  const article = (await (await h.api("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title: "Cloudy", body: "Hello there." }) })).json()).article.id as string;
  await page.goto(`${h.baseUrl}/inbox/read/${article}`);
  await visible(page.getByRole("heading", { name: "Cloudy", level: 1 }));
  await page.getByRole("button", { name: "翻譯", exact: true }).click();
  await eventually(async () => sent.length, 1, "the translation asked for");
  equal(Object.keys(sent[0]!).filter((k) => k.startsWith("x-think-key-")), ["x-think-key-anthropic"], "a translation carries Claude's key alone");
  await visible(page.getByRole("heading", { name: "譯：Cloudy", level: 1 }));
  await page.context().close();
}

/**
 * AI key 只存在瀏覽器 (e2e 8): a wrong key is in no answer of the server's, not even the owner's: trying it, a
 * translation and an AI 生成 message that fail on it (the provider's own words name the key)
 */
async function wrongKeyStaysOut(h: Harness, spaceId: string) {
  const withKey = { "x-think-key-anthropic": WRONG_KEY };
  const bodies: string[] = [];
  const answer = async (res: globalThis.Response) => { const body = await res.text(); bodies.push(body); return { status: res.status, body }; };
  equal(await answer(await h.api("/api/settings/ai-keys/anthropic/check", { method: "POST", body: JSON.stringify({ apiKey: WRONG_KEY }) })),
    { status: 400, body: '{"error":"invalid_key"}' }, "trying a wrong key says only that it is wrong");
  const asked = h.claude.requests.length;
  // translated in the inbox only
  const article = (await (await h.api("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title: "Plain", body: "Hello there." }) })).json()).article.id as string;
  equal((await answer(await h.api(`/api/articles/${article}/translate`, { method: "POST", headers: withKey }))).status, 202, "a translation starts with the wrong key");
  await eventually(async () => {
    const progress = await answer(await h.api(`/api/articles/${article}/translation`));
    return JSON.parse(progress.body)?.state === "failed";
  }, true, "the translation fails on the wrong key");
  const started = await answer(await h.api(`/api/spaces/${spaceId}/ai`, {
    method: "POST", headers: withKey, body: JSON.stringify({ text: "加一張便利貼", files: [], selected: [], view: { x: 0, y: 0, width: 800, height: 600 } }),
  }));
  equal(started.status, 202, "an AI 生成 message starts with the wrong key");
  const { threadId } = JSON.parse(started.body);
  await eventually(async () => {
    const talk = await answer(await h.api(`/api/spaces/${spaceId}/ai/threads/${threadId}`));
    return talk.body.includes('"failed"');
  }, true, "the AI 生成 message fails on the wrong key");
  // AI 簡介 (2026-12-03): fails on it too, saying nothing of it
  const briefed = (await (await h.api("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title: "Brief me", body: "Hello there." }) })).json()).article.id as string;
  equal((await answer(await h.api(`/api/articles/${briefed}/brief`, { method: "POST", headers: withKey }))).status, 202, "a brief starts with the wrong key");
  await eventually(async () => JSON.parse((await answer(await h.api(`/api/articles/${briefed}/brief`))).body)?.state === "failed", true, "the brief fails on the wrong key");
  equal(h.claude.requests.length, asked, "the fake Claude took none of them");
  // a read-only token (the blog's) cannot have one written
  const readOnly = (await (await h.api("/api/tokens", { method: "POST", body: JSON.stringify({ name: "唯讀", readOnly: true }) })).json()).token as string;
  const byReader = await fetch(`${h.apiUrl}/api/articles/${briefed}/brief`, { method: "POST", headers: { authorization: `Bearer ${readOnly}`, ...withKey } });
  equal([byReader.status, (await byReader.json()).error], [403, "read_only_token"], "a read-only token writes no brief");
  // nor uploads a PDF to 文件 (it reads one: the blog's build may)
  const pdfForm = new FormData();
  pdfForm.set("file", new Blob([new Uint8Array(makePdf({ pages: 1, title: "唯讀上傳" }))], { type: "application/pdf" }), "唯讀.pdf");
  const pdfByReader = await fetch(`${h.apiUrl}/api/pdfs`, { method: "POST", headers: { authorization: `Bearer ${readOnly}` }, body: pdfForm });
  equal([pdfByReader.status, (await pdfByReader.json()).error], [403, "read_only_token"], "a read-only token uploads no PDF");
  equal(bodies.filter((b) => b.includes(WRONG_KEY) || b.includes("ZQXK")), [], "the wrong key is in no answer");
  equal((await h.api(`/api/inbox/${article}/skip`, { method: "POST" })).status < 300, true, "the article is put away");
  equal((await h.api(`/api/spaces/${spaceId}/ai/threads/${threadId}`, { method: "DELETE" })).status < 300, true, "the conversation is cleared");
}

/**
 * 一人一個容器 (2026-12-09): the site has one owner and nothing about anyone else. There is no admin page and no
 * invitation: their APIs are not there, for the owner as for a visitor, and a session from another site is nobody.
 */
async function noOtherAccounts(h: Harness) {
  const answer = async (res: globalThis.Response) => ({ status: res.status, body: await res.text() });
  const paulCookie = await ownerCookie(h);
  for (const path of ["/api/admin/accounts", "/api/admin/invites", "/api/auth/invite/tsi_made-up"]) {
    const forOwner = await answer(await fetch(`${h.baseUrl}${path}`, { headers: { cookie: paulCookie } }));
    equal(forOwner.status, 404, `${path} is not there`);
    equal(await answer(await fetch(`${h.baseUrl}${path}`)), forOwner, `${path} for a visitor as for the owner`);
  }
  // what the site says of whoever asks: the owner or not, and nothing else
  equal(await (await fetch(`${h.baseUrl}/api/auth/me`)).json(), { owner: false }, "a visitor");
  // a session signed by another site (another SESSION_SECRET) is nobody here
  const nobody = await answer(await fetch(`${h.baseUrl}/api/spaces`));
  equal(nobody.status, 401, "the list for nobody");
  const foreign = `${Date.now() + 86_400_000}.0.primary.${"A".repeat(43)}`;
  equal(await answer(await fetch(`${h.baseUrl}/api/spaces`, { headers: { cookie: `ts_session=${foreign}` } })), nobody, "another site's session");
  equal(await (await fetch(`${h.baseUrl}/api/auth/me`, { headers: { cookie: `ts_session=${foreign}` } })).json(), { owner: false }, "another site's session is nobody");
  // the pages are gone too: 找不到這個頁面 for the owner, the landing for a visitor
  const owner = await h.newPage({ loggedIn: true });
  for (const path of ["/admin", "/invite/tsi_made-up", "/nope/xyz"]) {
    await owner.goto(`${h.baseUrl}${path}`);
    await visible(owner.getByText("找不到這個頁面"));
  }
  await owner.context().close();

  await noAccountHere(h);
  await nothingLive(h);
  await bookmarks(h);
  await listsKept(h);
}

/**
 * The lists a page keeps in memory to show at once (docs/adr/0113-pages-keep-what-they-had.md) are the owner's: gone once
 * signed out, and once the session is over elsewhere (登出所有裝置, or it ran out) the server's 401 takes them away
 */
async function listsKept(h: Harness) {
  const board = await createSpace(h, "留在記憶體的白板");
  const page = await h.newPage({ loggedIn: true });
  const link = page.locator(`.board-link[href="/s/${board}"]`);
  const ribbon = (area: string) => page.locator(`.app-ribbon [data-area="${area}"]`);
  await page.goto(`${h.baseUrl}/spaces`);
  await visible(link);
  await ribbon("books").click();
  await visible(page.locator(".books-page h1"));
  // the session ends without this page being told
  await page.context().clearCookies();
  await ribbon("spaces").click();
  await visible(page.locator(".spaces-page h1"));
  await eventually(() => link.count(), 0, "the boards kept go as the server says there is no session");
  await ribbon("books").click();
  await visible(page.locator(".books-page h1"));
  await page.route("**/api/spaces", async (r) => { await new Promise((done) => setTimeout(done, 500)); await r.continue().catch(() => {}); });
  await ribbon("spaces").click();
  await visible(page.locator(".spaces-page h1"));
  equal(await link.count(), 0, "nor are they there for a moment when opened again");

  // signed out: a visitor's page, which asks nothing, and none of it when somebody signs in without a reload
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.context().request.post(`${h.baseUrl}/api/auth/login`, { data: { password: h.password } });
  await page.goto(`${h.baseUrl}/spaces`);
  await visible(link);
  await page.locator(".app-ribbon .ribbon-end a").first().click();
  await page.waitForURL((u) => u.pathname.startsWith("/settings"));
  await page.locator('a[href="/settings/account"]').first().click();
  await page.getByRole("button", { name: "登出", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/settings"));
  const asked: string[] = [];
  page.on("request", (r) => { if (new URL(r.url()).pathname.startsWith("/api/")) asked.push(r.url()); });
  await page.goBack();
  await visible(page.getByText("這裡的內容只有擁有者看得到"));
  equal([await link.count(), asked], [0, []], "signed out: back shows a visitor's page");
  await page.context().close();
}

/**
 * 多帳號 (docs/superpowers/specs/2026-11-13-multi-account-design.md): a host no account has is the same 404 as anything
 * that does not exist, whatever is asked there; the server's health check answers on any host, and the account is
 * chosen by Host alone, never by an X-Forwarded-Host a client sent along. (A page of its own: these 404s are not a
 * visitor's view of the owner's site.)
 */
async function noAccountHere(h: Harness) {
  const elsewhere = await h.newPage();
  const webPort = new URL(h.baseUrl).port;
  await elsewhere.goto(`http://nobody.localhost:${webPort}/`);
  const answers = await elsewhere.evaluate(async () => {
    const paths = ["/api/auth/me", "/api/spaces", "/api/public/articles", "/api/search?q=白板", "/.well-known/oauth-authorization-server"];
    return Promise.all(paths.map(async (p) => {
      const res = await fetch(p);
      return [p, res.status, await res.json()];
    }));
  });
  for (const [path, status, body] of answers) {
    equal(status, 404, `${path} on a host no account has`);
    equal(body, { error: "not_found" }, `${path} body`);
  }
  // logging in there is the same 404 too: the password is the primary account's
  const login = await elsewhere.evaluate(async (password) => (await fetch("/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }),
  })).status, h.password);
  equal(login, 404, "logging in on a host no account has");
  await elsewhere.context().close();

  equal(await statusOf(h.apiUrl, "/api/spaces", { host: "nobody.localhost" }), 404, "the server, for a host no account has");
  equal(await statusOf(h.apiUrl, "/api/health", { host: "nobody.localhost" }), 200, "the health check on any host");
  equal(await statusOf(h.apiUrl, "/api/auth/me", { host: "nobody.localhost", "x-forwarded-host": "localhost" }), 404,
    "X-Forwarded-Host does not choose the account");
}

/** a request with the Host header we choose (fetch and Playwright's request set their own) */
function statusOf(base: string, path: string, headers: Record<string, string>): Promise<number> {
  const url = new URL(path, base);
  return new Promise((resolve, reject) => {
    const req = request({ hostname: url.hostname, port: url.port, path: url.pathname, headers }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

/**
 * Nothing kept in a space or an article comes alive in the page of whoever opens it: Excalidraw's frame that loads a
 * web page by itself (no click) is neither saved nor drawn, and an article's style sheet styles nothing.
 */
async function nothingLive(h: Harness) {
  const W = await createSpace(h, "活的白板");
  const box = shapeElement("rectangle", 0, 0, 200, 120);
  await putElements(h, W, [box]);
  const LIVE = "LIVE-FRAME-RAN";
  const live = {
    ...(box.data as object), id: "live-frame", type: "iframe", x: 300, y: 0, width: 400, height: 300,
    customData: { generationData: { status: "done", html: `<p>${LIVE}</p><meta http-equiv="refresh" content="0;url=https://example.com/">` } },
  };
  // 1. not saved: as a shape, nor in an item of the library
  const refused = await h.api(`/api/spaces/${W}/elements`, {
    method: "PUT", body: JSON.stringify({ upserts: [{ id: "live-frame", kind: "shape", text: "", data: live }], deletes: [] }),
  });
  equal(refused.status, 400, "a frame that loads a web page by itself is not saved");
  const library = await (await h.api("/api/library")).json();
  const inLibrary = await h.api("/api/library", {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify({ items: [...library.items, { id: "lib-live", status: "published", created: 1, elements: [live] }], base: library.version }),
  });
  equal(inLibrary.status, 400, "nor kept in the library");
  // 2. one already in the database (written before this was checked) is not drawn
  const db = new Database(join(h.dataDir, "e2e.db"));
  db.prepare("INSERT INTO elements (id, space_id, kind, text, data, version, updated_at) VALUES (?, ?, 'shape', '', ?, 1, ?)")
    .run("live-frame", W, JSON.stringify(live), Date.now());
  db.close();
  {
    const who = "the owner";
    const page = await h.newPage({ loggedIn: true });
    await page.goto(`${h.baseUrl}/s/${W}`);
    await visible(page.locator(".excalidraw canvas").first());
    await page.waitForTimeout(1500);
    equal(await page.locator(".excalidraw iframe").count(), 0, `${who} is shown no frame`);
    equal(page.frames().some((f) => f !== page.mainFrame()), false, `no page inside the page for ${who}`);
    await page.close();
  }

  // 3. an article's style sheet styles nothing: not the page, not the article
  const made = await (await h.api("/api/articles", {
    method: "POST", body: JSON.stringify({
      title: "有樣式的文章",
      body: "看得到的字\n\n<style>body { outline: 7px solid rgb(255, 0, 0) !important } .article-body p { display: none !important }</style>\n\n後面的字",
    }),
  })).json();
  {
    const who = "the owner";
    const page = await h.newPage({ loggedIn: true });
    await page.goto(`${h.baseUrl}/read/${made.id}`);
    await visible(page.getByText("看得到的字"));
    await visible(page.getByText("後面的字"));
    equal(await page.evaluate(() => getComputedStyle(document.body).outlineStyle), "none", `the article does not style the page ${who} reads it on`);
    equal(await page.locator(".article-body style").count(), 0, `no style sheet in the article ${who} reads`);
    await page.close();
  }
}

/**
 * 文章的書籤: the owner's article shows a bookmark's picture and words with nothing fetched from the page's site; the
 * picture is like a missing file to a visitor; reading a page for a bookmark is the owner's alone
 */
async function bookmarks(h: Harness) {
  let siteAsked = 0;
  const pic = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#383" } }).png().toBuffer();
  const site = createServer((req, res) => {
    siteAsked++;
    if (req.url === "/b.png") { res.writeHead(200, { "content-type": "image/png" }); return res.end(pic); }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><head><meta property="og:title" content="書籤的頁"><meta property="og:description" content="書籤的說明">
      <meta property="og:image" content="http://${req.headers.host}/b.png"></head><body></body></html>`);
  });
  site.listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  const page = `http://127.0.0.1:${(site.address() as AddressInfo).port}/page`;
  try {
    // a visitor cannot have the server read a page (nor learn whether one exists): the same 401 as with nothing
    for (const body of [{ url: page }, { url: "not an address" }, {}]) {
      const res = await fetch(`${h.apiUrl}/api/bookmarks/preview`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      equal(`${res.status} ${await res.text()}`, '401 {"error":"unauthorized"}', "a visitor reads no page for a bookmark");
    }
    equal(siteAsked, 0, "the page untouched by a visitor's request");
    const b = await (await h.api("/api/bookmarks/preview", { method: "POST", body: JSON.stringify({ url: page }) })).json();
    equal([b.title, b.description, typeof b.image], ["書籤的頁", "書籤的說明", "string"], "the owner's bookmark of the page");
    const md = `書籤之前\n\n> [!BOOKMARK] ${page}\n> ![](/api/files/${b.image}/display)\n> **書籤的頁**\n> 書籤的說明`;
    const article = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "有書籤的文章", body: md }) })).json()).id as string;
    const asked = siteAsked;

    const owner = await h.newPage({ loggedIn: true });
    const elsewhere: string[] = [];
    owner.on("request", (r) => { if (!r.url().startsWith(h.baseUrl) && !r.url().startsWith("data:")) elsewhere.push(r.url()); });
    await owner.goto(`${h.baseUrl}/read/${article}`);
    const card = owner.locator(".article-read a.bookmark");
    await visible(card.locator(".bookmark-title", { hasText: "書籤的頁" }));
    await visible(card.locator(".bookmark-desc", { hasText: "書籤的說明" }));
    await eventually(async () => card.locator("img").evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), true, "the bookmark's picture");
    await owner.waitForTimeout(500);
    equal([elsewhere, siteAsked], [[], asked], "reading it asks nothing of another site, the bookmarked page included");
    await owner.close();
    // (its picture is a file like any: like one that never was to a visitor, as straightToTheApi checks)
  } finally {
    site.close();
  }
}
