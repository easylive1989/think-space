import { isPublishedOn, SUMMARY_MAX } from "../domain/article";
import { AGENT_MAX_CURSOR, AGENT_MAX_SELECTED, AGENT_MAX_MESSAGE, AGENT_MAX_SELECTION, ASK_WITHIN_MAX, BRIEF_PROMPT_MAX, EPUB_MAX_BYTES, PDF_ARTICLE_MAX_BYTES, TODO_STATES, TODO_TEXT_MAX, isDay } from "@think/shared";
import { z } from "zod";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { attachmentBytes, base64Bytes, WRITE_ATTACH_MAX_BYTES, WRITE_ATTACHMENT_NAME_MAX, WRITE_MAX_ATTACHMENTS, WRITE_PDF_MAX_BYTES, WRITE_TEXT_FILE_MAX, ASSISTANT_IMAGE_TYPES, AI_PROVIDER_IDS, SPEECH_MODELS, keysFromHeaders, type RequestKeys, type SpeechModel, WRITABLE_ELEMENT_KINDS, SPACE_KINDS, mindNodeData, MIND_TEXT_MAX, loopNodeData, loopLinkData, loopChartData, LOOP_TEXT_MAX, HIGHLIGHT_COLORS, FOLDER_COLORS, FOLDER_ICONS, parseEmbedUrl, fitsKind, isHeldType, type EbookLocator, type HighlightLocator } from "@think/shared";
import { isFileId } from "../files/file-id";
import { fitsArticleBody } from "../domain/article";
import { isEbookLocator, isFraction } from "../domain/ebook";
import { isHighlightLocator } from "../domain/highlight";
import { isLibraryItems, LIBRARY_MAX_BYTES } from "../domain/library";
import { WAITING_MAX } from "../domain/review-chat";
import { oneLine } from "../domain/todo";
import { BOOK_READ_MAX } from "../domain/book-text";

export const limitBody = (maxSize: number) =>
  bodyLimit({ maxSize, onError: (c) => c.json({ error: "payload_too_large" }, 413) });

/** Applied per route: a middleware on the shared /api/spaces prefix would also cap element saves. */
export const smallBodyLimit = limitBody(64 * 1024);
export const elementBodyLimit = limitBody(10 * 1024 * 1024);
/** the library's items, with room for the JSON around them; the route checks the items themselves */
export const libraryBodyLimit = limitBody(LIBRARY_MAX_BYTES + 64 * 1024);

const name = z.string().trim().min(1).max(200);

export const createSpaceBody = z.object({ name, kind: z.enum(SPACE_KINDS).optional() });
export const groupBody = z.object({ name });
export const updateSpaceBody = z.object({
  name: name.optional(),
  // null removes the cover; the route also checks the file was uploaded
  coverFileId: z.string().refine(isFileId).nullable().optional(),
  // null takes the space out of its group; the store checks the group exists
  groupId: z.string().min(1).max(64).nullable().optional(),
  // nothing else: a board's kind (kind) is chosen when it is made, for good
}).strict();

const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const articleBody = z.string().refine(fitsArticleBody);
export const articleBodyLimit = limitBody(8 * 1024 * 1024);

export const createFolderBody = z.object({ name, parentId: id.optional() });
export const orderFoldersBody = z.object({ ids: z.array(id).max(10_000) });
export const updateFolderBody = z.object({ name: name.optional(), parentId: id.nullable().optional(), color: z.enum(FOLDER_COLORS).nullable().optional(),
  icon: z.enum(FOLDER_ICONS).nullable().optional() });

const title = z.string().max(200);
const sourceUrl = z.string().max(2000).url().refine((u) => /^https?:\/\//i.test(u));
/** format "html": body is an HTML page, cleaned before it is kept */
export const createArticleBody = z.object({
  title: title.optional(), body: articleBody.default(""), folderId: id.optional(), sourceUrl: sourceUrl.optional(),
  format: z.literal("html").optional(),
});
// a week of seconds is more than any episode or video
/** 文章的版本歷史: the article's version the owner saw when restoring one */
export const restoreVersionBody = z.object({ base: z.number().int().min(0) });
/** 和 AI 一起回顧: what was opened, and the day gone over */
export const viewBody = z.object({
  kind: z.enum(["article", "book", "space"]), id,
  /** in front of the owner since last said, how far in (0 to 1), a board changed; a page from before them says none */
  seconds: z.number().finite().min(0).max(120).optional(), reach: z.number().finite().min(0).max(1).optional(),
  /** where it was opened at; how long its video or audio is, when that is what is played */
  from: z.number().finite().min(0).max(1).optional(), length: z.number().finite().positive().optional(), edited: z.boolean().optional(),
});
/** 待辦's words: what is typed becomes one line */
const todoWords = z.string().max(4000).transform(oneLine);
export const reviewTodosBody = z.object({
  offer: z.string().min(1).max(64),
  todos: z.array(z.object({ n: z.number().int().min(0).max(WAITING_MAX - 1), text: todoWords.pipe(z.string().min(1).max(TODO_TEXT_MAX)) }).strict())
    .max(WAITING_MAX).refine((list) => new Set(list.map((t) => t.n)).size === list.length),
}).strict();
export const reviewAskBody = z.object({ todo: z.string().min(1).max(64), base: z.number().int(), state: z.enum(TODO_STATES) }).strict();
export const reviewDayBody = z.object({ day: z.string().refine(isDay) });
/** whether opening the site asks to go over a day */
export const reviewSettingsBody = z.object({ invite: z.boolean() });
export const playedBody = z.object({ seconds: z.number().finite().min(0).max(7 * 24 * 3600) });
/** 文章的書籤: the address to read */
export const bookmarkPreviewBody = z.object({ url: z.string().min(1).max(4000) });
/**
 * content of any format sent to the inbox (think inbox add, add_to_inbox): `source` is the name it lists under (cut to
 * 60 characters; absent: 存網址), `key` replaces what was sent with it while that is still in the inbox
 */
export const inboxArticleBody = z.object({
  title: title.optional(), body: articleBody, format: z.literal("html").optional(), sourceUrl: sourceUrl.optional(),
  source: z.string().max(500).optional(), key: z.string().min(1).max(200).optional(),
});
export const importArticleBody = z.object({ url: z.string().min(1).max(4000), folderId: id.optional() });
export const clipArticleBody = z.object({
  url: z.string().min(1).max(4000), title: z.string().max(500).optional(), html: z.string().min(1), selection: z.boolean().optional(),
});
/** a page as the browser drew it: big pages run to a few megabytes of HTML */
export const clipBodyLimit = limitBody(5 * 1024 * 1024);
export const subscribeFeedBody = z.object({ url: z.string().min(1).max(4000) });
/** a new title and/or a group (null: out of its group) */
/** url: read it from another address (checked by the service, like subscribing) */
export const updateFeedBody = z.object({
  title: name.optional(), groupId: z.string().min(1).max(64).nullable().optional(), url: z.string().min(1).max(2000).optional(),
}).refine((b) => b.title !== undefined || b.groupId !== undefined || b.url !== undefined);
export const opmlBody = z.object({ opml: z.string().max(1024 * 1024) });
export const saveInboxItemBody = z.object({ folderId: id.optional() });
/** an inbox article kept in 文件: in a folder, or (null or absent) in 未分類 */
export const keepInboxBody = z.object({ folderId: id.nullable().optional() });
/** an inbox entry's page as the clipper extension drew it (its address is the entry's own) */
export const clipInboxItemBody = z.object({ title: z.string().max(500).optional(), html: z.string().min(1), folderId: id.optional() });
export const opmlBodyLimit = limitBody(2 * 1024 * 1024);
export const updateArticleBody = z
  .object({
    base: z.number().int().min(0).optional(), title: title.optional(), body: articleBody.optional(), folderId: id.nullable().optional(),
    audioUrl: sourceUrl.nullable().optional(), sourceUrl: sourceUrl.nullable().optional(),
    publishedOn: z.string().refine(isPublishedOn).nullable().optional(), summary: z.string().max(SUMMARY_MAX).nullable().optional(),
  })
  // an edit names the version it was based on; a move alone does not
  .refine((b) => (b.title === undefined && b.body === undefined) || b.base !== undefined)
  .refine((b) => b.title !== undefined || b.body !== undefined || b.folderId !== undefined || b.audioUrl !== undefined || b.sourceUrl !== undefined
    || b.publishedOn !== undefined || b.summary !== undefined);

// --- AI translation ---
/** a feature's provider, model and effort (AI 翻譯, 白板 AI); the use case checks the model is the provider's */
export const aiChoiceBody = z.object({
  provider: z.enum(AI_PROVIDER_IDS),
  model: z.string().min(1).max(100),
  effort: z.string().min(1).max(40),
});
/** AI 簡介's model and prompt (an empty prompt is refused by the service: invalid_prompt) */
export const briefSettingsBody = aiChoiceBody.extend({ prompt: z.string().max(BRIEF_PROMPT_MAX), sections: z.boolean().optional() });
export const aiKeyBody = z.object({ apiKey: z.string().trim().min(10).max(500) });
/** whose key the settings page tries: an AI provider's, or Cloudflare's (生圖) */
export const aiProviderParam = z.enum([...AI_PROVIDER_IDS, "cloudflare"]);
export const speechSettingsBody = z.object({
  model: z.enum(SPEECH_MODELS.map((m) => m.id) as [SpeechModel, ...SpeechModel[]]),
});
export const uploadTranslationBody = z.object({
  title: title.optional(), body: articleBody.refine((b) => b.trim() !== ""), base: z.number().int().min(1),
  force: z.boolean().optional(),
});

// --- the 書庫 ---
/** a book's file (a PDF at most 5MB, an EPUB 50MB, checked by the use case) with its title, author and cover: the form, with room */
export const bookUploadLimit = limitBody(EPUB_MAX_BYTES + 7 * 1024 * 1024);
/** 文件裡上傳 PDF: the file, and its words (an article's at most) */
export const pdfUploadLimit = limitBody(PDF_ARTICLE_MAX_BYTES + 5 * 1024 * 1024);
/** what the browser read in a PDF: its name, its words (form feeds between pages), and the folder it goes into */
export const pdfUploadFields = z.object({ title: z.string().max(2000).optional(), words: z.string().max(4_000_000).default(""), folderId: id.optional() });
/** where the owner left a PDF article */
export const pdfPlaceBody = z.object({ page: z.number().int().min(1).max(100_000), offset: z.number().min(0).max(1).optional() });
/** a cover the browser drew */
export const coverBodyLimit = limitBody(5 * 1024 * 1024);
/** what the browser read in the file; the book cuts them to length */
export const bookUploadFields = z.object({ title: z.string().max(2000).optional(), author: z.string().max(2000).optional(), listedBookId: z.string().min(1).max(100) });
/** a rename and/or a category (null takes it off) */
export const editEbookBody = z.object({
  base: z.number().int().min(0), title: name.optional(), category: z.string().max(2000).nullable().optional(),
}).refine((b) => b.title !== undefined || b.category !== undefined);
const bookLocator = z.custom<EbookLocator>(isEbookLocator);
/** a read of a book's words: from a page or chapter, so far into it, so many characters; or words to find */
export const bookTextQuery = z.object({
  from: z.coerce.number().int().min(1).max(100_000).optional(), at: z.coerce.number().int().min(0).max(100_000_000).optional(),
  max: z.coerce.number().int().min(1).max(BOOK_READ_MAX).optional(), find: z.string().trim().min(1).max(200).optional(),
});
export const ebookProgressBody = z.object({ locator: bookLocator, fraction: z.custom<number>(isFraction) });

// --- highlights ---
const highlightDoc = z.object({ kind: z.enum(["book", "article"]), id });
const highlightColor = z.enum(HIGHLIGHT_COLORS);
// the highlight keeps 2000 characters of a quote (a selection can run longer) and 200 of where and source
const quoteText = z.string().max(20_000);
const highlightField = z.string().max(500);
export const createHighlightBody = z.object({
  quote: quoteText, color: highlightColor.optional(), doc: highlightDoc.optional(),
  locator: z.custom<HighlightLocator>(isHighlightLocator).optional(), where: highlightField.optional(), source: highlightField.optional(),
  // the CLI's: the server finds the quote in the book or article and places it as the reader would (its doc is needed;
  // near: the page or chapter to take it from, where it is more than once)
  locate: z.literal(true).optional(), near: z.number().int().min(1).max(100_000).optional(),
}).refine((b) => !b.locate || (b.doc && !b.locator && !b.where && !b.source)).refine((b) => b.near === undefined || b.locate);
export const editHighlightBody = z.object({
  base: z.number().int().min(0), color: highlightColor.optional(), quote: quoteText.optional(), doc: highlightDoc.nullable().optional(),
  where: highlightField.optional(), source: highlightField.nullable().optional(),
});

/** Parses the JSON body against a schema; undefined means the caller should answer 400 invalid_body. */
/**
 * the AI keys a request brought in its X-Think-Key-* headers (the owner's browser keeps them; the server only uses
 * them for the job this request starts): undefined when one is longer than a key may be. Never logged, never kept
 */
export const requestKeys = (c: Context): RequestKeys | undefined => keysFromHeaders((name) => c.req.header(name)) ?? undefined;

export async function parseBody<T>(c: Context, schema: z.ZodType<T>): Promise<T | undefined> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return undefined;
  }
  const result = schema.safeParse(raw);
  return result.success ? result.data : undefined;
}

const elementId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

const elementInput = z.object({
  id: elementId,
  kind: z.enum(WRITABLE_ELEMENT_KINDS),
  text: z.string().max(200_000),
  data: z.unknown().refine((d) => d !== undefined && JSON.stringify(d).length <= 1_000_000),
});

const coordinate = z.number().finite().min(-1e7).max(1e7);
export const placeCardBody = z.object({ from: elementId, center: z.object({ x: coordinate, y: coordinate }).optional() });
export const placeArticleBody = z.object({ articleId: elementId });
export const placeHighlightBody = z.object({ highlightId: elementId, center: z.object({ x: coordinate, y: coordinate }).optional() });

export const saveBatchBody = z
  .object({
    upserts: z.array(elementInput), deletes: z.array(elementId),
    base: z.record(elementId, z.number().int().min(0)).optional(),
    atomic: z.boolean().optional(),
  })
  .refine((b) => b.upserts.length + b.deletes.length <= 2_000)
  .refine((b) => new Set(b.upserts.map((u) => u.id)).size === b.upserts.length)
  // an id in both lists would report a saved version for an element that ends up deleted
  .refine((b) => !b.upserts.some((u) => b.deletes.includes(u.id)))
  // each kind is one of Excalidraw's types it is drawn as: never its frame that loads a web page by itself
  .refine((b) => b.upserts.every((u) => fitsKind(u.kind, u.data)))
  // an image always points at an uploaded file; its id later becomes part of a file path
  .refine((b) => b.upserts.every((u) => u.kind !== "image" || isFileId((u.data as { fileId?: unknown } | null)?.fileId)))
  // an embed is an Excalidraw embeddable whose link the canvas can show; never javascript: or the like
  .refine((b) => b.upserts.every((u) => u.kind !== "embed" || isEmbeddable(u.data)))
  // a board card is an embeddable the canvas draws itself
  .refine((b) => b.upserts.every((u) => u.kind !== "board" || (u.data as { type?: unknown } | null)?.type === "embeddable"))
  // a diagram's element: exactly its data, with words that kind may have
  .refine((b) => b.upserts.every(diagramElementOk));

/**
 * A diagram's node, link or chart (shared/src/mind-map.ts, loop-diagram.ts): a mind map's node hanging from another
 * node; a causal loop diagram's variable, and its link with no words; a chart with no words. Any other kind is not one.
 */
function diagramElementOk(u: { kind: string; id: string; text: string; data: unknown }): boolean {
  if (u.kind === "node") {
    if (loopNodeData(u.data)) return u.text.length <= LOOP_TEXT_MAX;
    const mind = mindNodeData(u.data);
    return mind !== undefined && mind.parent !== u.id && u.text.length <= MIND_TEXT_MAX;
  }
  if (u.kind === "link") return loopLinkData(u.data) !== undefined && u.text === "";
  if (u.kind === "chart") return loopChartData(u.data) !== undefined && u.text === "";
  return true;
}

function isEmbeddable(data: unknown): boolean {
  const d = data as { type?: unknown; link?: unknown } | null;
  return d?.type === "embeddable" && typeof d.link === "string" && parseEmbedUrl(d.link) !== null;
}

/** the whole Excalidraw library, and the version it was read at */
export const libraryBody = z.object({
  items: z.array(z.unknown()).refine(isLibraryItems)
    // nor does an item put on a canvas bring one
    .refine((items) => isLibraryItems(items) && items.every((item) => (item as { elements: { type?: unknown }[] }).elements.every((el) => isHeldType(el.type)))),
  base: z.number().int().min(0),
});


const nullableText = (max: number) => z.string().max(max).nullable().optional();

/** a book listed without a file */
export const createBookBody = z.object({
  title: z.string().max(500), author: z.string().max(500).optional(), category: z.string().max(500).optional(),
}).strict();

export const linkEbookBody = z.object({ bookId: id });
export const newTodoBody = z.object({ text: todoWords.pipe(z.string().min(1).max(TODO_TEXT_MAX)) }).strict();
export const changeTodoBody = z.object({
  base: z.number().int(), state: z.enum(TODO_STATES).optional(), result: todoWords.pipe(z.string().max(TODO_TEXT_MAX)).optional(),
}).strict().refine((b) => b.state !== undefined || b.result !== undefined);

export const todoNoteBody = z.object({ article: z.string().min(1).max(100) }).strict();

/** an edit, with the version it was based on */
export const updateBookBody = z.object({
  base: z.number().int(),
  title: z.string().max(500).optional(),
  author: nullableText(500), category: nullableText(500),
  percent: z.number().finite().optional(),
  finishedMonth: nullableText(7),
  notesArticleId: nullableText(100),
}).strict();

export const imageChoiceBody = z.object({ model: z.string().max(100) });
const base64 = /^[A-Za-z0-9+/]+=*$/;
const attachmentName = z.string().min(1).max(WRITE_ATTACHMENT_NAME_MAX);
/** a file attached to an AI 生成 message: only sent along, so only its size and kind are checked */
const writeAttachment = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("image"), name: attachmentName, mediaType: z.enum(ASSISTANT_IMAGE_TYPES), base64: z.string().min(1).max(3_000_000).regex(base64) }),
  z.object({ kind: z.literal("pdf"), name: attachmentName, base64: z.string().min(1).regex(base64).refine((s) => base64Bytes(s) <= WRITE_PDF_MAX_BYTES) }),
  z.object({ kind: z.literal("text"), name: attachmentName, text: z.string().max(WRITE_TEXT_FILE_MAX) }),
]);
const writeAttachments = z.array(writeAttachment).max(WRITE_MAX_ATTACHMENTS).default([])
  .refine((files) => files.reduce((n, f) => n + attachmentBytes(f), 0) <= WRITE_ATTACH_MAX_BYTES);
/** AI 生成's body: room for the attachments as base64 (a third more than their bytes) */
export const writeBodyLimit = limitBody(30 * 1024 * 1024);

// --- AI 生成 ---
const finiteNumber = z.number().refine(Number.isFinite);
/** the owner's new message to the agent on an article: its files ride along (base64), as 文章 AI's did */
const askIds = z.array(z.string().min(1).max(100)).max(ASK_WITHIN_MAX);
/** 問 AI's scope: the kinds it names (none of them: nothing; none given at all: everything) */
const askWithinBody = z.object({
  folders: z.array(z.string().min(1).max(100).nullable()).max(ASK_WITHIN_MAX).optional(),
  spaces: z.union([z.literal("all"), askIds]).optional(),
  books: z.union([z.literal("all"), askIds]).optional(),
}).strict();

export const agentStartBody = z.object({
  threadId: z.string().min(1).max(100).optional(),
  text: z.string().max(AGENT_MAX_MESSAGE).refine((t) => t.trim() !== ""),
  files: writeAttachments,
  selection: z.string().max(AGENT_MAX_SELECTION).optional(),
  cursor: z.object({ before: z.string().max(AGENT_MAX_CURSOR), after: z.string().max(AGENT_MAX_CURSOR) }).optional(),
  selected: z.array(z.string().min(1).max(100)).max(AGENT_MAX_SELECTED).optional(),
  view: z.object({ x: finiteNumber, y: finiteNumber, width: finiteNumber.refine((n) => n > 0), height: finiteNumber.refine((n) => n > 0) }).optional(),
  within: askWithinBody.optional(),
  webSearch: z.boolean().optional(),
  todo: z.string().min(1).max(64).optional(),
}).strict().refine((b) => b.todo === undefined || b.threadId === undefined);

/** which places of a proposal to write, picked on the proposal as it was read (`seen`: its updatedAt) */
export const agentPickBody = z.object({
  only: z.object({ title: z.boolean().optional(), hunks: z.array(z.number().int().min(0).max(100_000)).max(10_000).optional(), declined: z.array(z.string().min(1).max(100)).max(5000).optional() }).strict().optional(),
  seen: z.number().int().optional(),
  // places are counted on the proposal as it was read: a pick says which one that was
}).strict().refine((b) => b.only === undefined || b.seen !== undefined);

/** a category (類型) of the shelf: its name (one line, made so by the domain) */
export const bookCategoryBody = z.object({ name: z.string().max(500) }).strict();
/** the categories' order: every one of them, first to last */
export const orderBookCategoriesBody = z.object({ ids: z.array(z.string().max(100)).max(1000) }).strict();

/**
 * Whether a request asks for its writes of what is there (an article's words, a board's elements) to be proposed, for
 * the owner to apply on the site, and to read what waits as proposed: the CLI says so unless it is told `--yes`
 * (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 7). The site's own pages never do.
 */
export const asksToPropose = (c: { req: { header(name: string): string | undefined } }): boolean => c.req.header("x-think-propose") === "yes";
/** who such a request's proposals are said to be from */
export const PROPOSING_CLIENT = "CLI";
