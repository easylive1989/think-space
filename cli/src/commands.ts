import { readFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import {
  AI_PROVIDERS, HIGHLIGHT_COLORS, type HighlightColor, type HighlightItem,
  describeElements, describeLibraryItem, findLibraryItem, libraryItemMatches, libraryItemsOf, MENTION_RE, placementRow, PREVIEW, round, spaceBounds, type ArticleListItem, type FeedListItem, type FolderRecord, type InboxItem, type LibraryItem, type SpaceGroupRecord, type SpaceRecord,
} from "@think/shared";
import type { Api } from "./api";
import { AI_KEY_ENV, aiKeyFrom, configPath, insecureUrl, saveSettings, type Settings } from "./config";
import { Draft } from "./edit";
import { CliError, printJson, type Io } from "./io";

type OptionSpec = { type: "string" | "boolean"; describe: string };
interface Ctx {
  io: Io;
  api: Api;
  settings: Settings;
  positionals: string[];
  values: Record<string, string | boolean | undefined>;
}
export interface Command {
  /** one or two words, e.g. "spaces" or "add card" */
  name: string;
  summary: string;
  usage: string;
  options: Record<string, OptionSpec>;
  examples: string[];
  run(ctx: Ctx): Promise<void>;
}

/* ---------- shared pieces ---------- */

/** what `think search --kind` takes, and the list of the search result each one is */
const SEARCH_KEYS = { space: "spaces", card: "elements", article: "articles", book: "books", highlight: "highlights" } as const;
type SearchKind = keyof typeof SEARCH_KEYS;
const SEARCH_KINDS = Object.keys(SEARCH_KEYS) as SearchKind[];
function searchKinds(v: string | undefined): Set<SearchKind> | undefined {
  if (v === undefined) return undefined;
  const asked = v.split(",").map((k) => k.trim()).filter(Boolean);
  const unknown = asked.filter((k) => !(SEARCH_KINDS as string[]).includes(k));
  if (asked.length === 0 || unknown.length > 0) {
    throw new CliError(`--kind 只能是 ${SEARCH_KINDS.join("、")}（可以用逗號分開幾種），收到「${v}」`);
  }
  return new Set(asked as SearchKind[]);
}

const POSITION: Record<string, OptionSpec> = {
  x: { type: "string", describe: "左上角的 x 座標（畫布座標）" },
  y: { type: "string", describe: "左上角的 y 座標" },
  width: { type: "string", describe: "寬度" },
  height: { type: "string", describe: "高度" },
};

function num(ctx: Ctx, name: string, required = false): number | undefined {
  const v = ctx.values[name];
  if (v === undefined) {
    if (required) throw new CliError(`缺少 --${name}`);
    return undefined;
  }
  const n = Number(v);
  if (typeof v !== "string" || !Number.isFinite(n)) throw new CliError(`--${name} 要是數字，收到「${String(v)}」`);
  return n;
}
const str = (ctx: Ctx, name: string): string | undefined => {
  const v = ctx.values[name];
  return typeof v === "string" ? v : undefined;
};
function arg(ctx: Ctx, i: number, what: string): string {
  const v = ctx.positionals[i];
  if (!v) throw new CliError(`缺少${what}`);
  return v;
}

/** a space given by id or by its exact name; an ambiguous name lists the candidates */
async function resolveSpace(api: Api, ref: string): Promise<SpaceRecord> {
  const spaces = await api.listSpaces();
  const byId = spaces.find((s) => s.id === ref);
  if (byId) return byId;
  const named = spaces.filter((s) => s.name === ref);
  if (named.length === 1) return named[0]!;
  if (named.length > 1) {
    throw new CliError(`有 ${named.length} 個 space 都叫「${ref}」，請改用 id：\n${named.map((s) => `  ${s.id}  ${s.name}`).join("\n")}`);
  }
  throw new CliError(`找不到 space「${ref}」（用 think spaces 列出所有 space）`);
}

/** a group given by id or by its exact name, like resolveSpace */
async function resolveGroup(api: Api, ref: string): Promise<SpaceGroupRecord> {
  const groups = await api.listGroups();
  const byId = groups.find((g) => g.id === ref);
  if (byId) return byId;
  const named = groups.filter((g) => g.name === ref);
  if (named.length === 1) return named[0]!;
  if (named.length > 1) {
    throw new CliError(`有 ${named.length} 個 group 都叫「${ref}」，請改用 id：\n${named.map((g) => `  ${g.id}  ${g.name}`).join("\n")}`);
  }
  throw new CliError(`找不到 group「${ref}」（用 think groups 列出所有 group）`);
}

/** a folder's names from the top, joined with "/" */
function pathOf(f: FolderRecord, folders: FolderRecord[]): string {
  const byId = new Map(folders.map((x) => [x.id, x]));
  const names: string[] = [];
  const seen = new Set<string>();
  for (let cur: FolderRecord | undefined = f; cur && !seen.has(cur.id); cur = cur.parentId ? byId.get(cur.parentId) : undefined) {
    seen.add(cur.id);
    names.unshift(cur.name);
  }
  return names.join("/");
}

/** a folder given by id, by its path from the top ("讀書/心理學"), or by a name only one folder has */
async function resolveFolder(api: Api, ref: string): Promise<{ folder: FolderRecord; folders: FolderRecord[] }> {
  const folders = await api.listFolders();
  const found = folders.find((f) => f.id === ref) ?? folders.find((f) => pathOf(f, folders) === ref.replace(/^\/+|\/+$/g, ""));
  if (found) return { folder: found, folders };
  const named = folders.filter((f) => f.name === ref);
  if (named.length === 1) return { folder: named[0]!, folders };
  if (named.length > 1) {
    throw new CliError(`有 ${named.length} 個資料夾都叫「${ref}」，請改用路徑或 id：\n${named.map((f) => `  ${f.id}  ${pathOf(f, folders)}`).join("\n")}`);
  }
  throw new CliError(`找不到資料夾「${ref}」（用 think folders 列出所有資料夾）`);
}

/** an article given by id or by a title only one article has; `inbox`: one still in the inbox (not kept in 文件) */
async function resolveArticle(api: Api, ref: string): Promise<ArticleListItem>;
async function resolveArticle(api: Api, ref: string, opts: { inbox: true }): Promise<{ id: string; title: string; inbox?: true }>;
async function resolveArticle(api: Api, ref: string, opts: { inbox?: boolean } = {}): Promise<{ id: string; title: string; inbox?: true }> {
  const [docs, inbox] = await Promise.all([api.listArticles(), opts.inbox ? api.inbox() : Promise.resolve([])]);
  const held = inbox.flatMap((i) => (i.article ? [{ id: i.article.id, title: i.title, inbox: true as const }] : []));
  const articles: { id: string; title: string; inbox?: true }[] = [...docs, ...held];
  const byId = articles.find((a) => a.id === ref);
  if (byId) return byId;
  const named = articles.filter((a) => a.title === ref);
  if (named.length === 1) return named[0]!;
  if (named.length > 1) {
    throw new CliError(`有 ${named.length} 篇文章都叫「${ref}」，請改用 id：\n${named.map((a) => `  ${a.id}  ${a.title}`).join("\n")}`);
  }
  throw new CliError(`找不到文章「${ref}」（用 think articles 列出所有文章）`);
}

const articleUrl = (api: Api, id: string) => `${api.url}/read/${id}`;
/** where an article still in the inbox is read */
const inboxUrl = (api: Api, id: string) => `${api.url}/inbox/read/${id}`;
/** an article as found by resolveArticle, read from 文件 or from the inbox */
const readArticle = (api: Api, a: { id: string; inbox?: true }) => (a.inbox ? api.inboxArticle(a.id) : api.getArticle(a.id));
const urlOf = (api: Api, a: { id: string; inboxSince?: number }) => (a.inboxSince !== undefined ? inboxUrl(api, a.id) : articleUrl(api, a.id));


/** a subscription given by id, by its address, or by a name only one subscription has */
async function resolveFeed(api: Api, ref: string): Promise<FeedListItem> {
  const feeds = await api.listFeeds();
  const found = feeds.find((f) => f.id === ref) ?? feeds.find((f) => f.url === ref);
  if (found) return found;
  const named = feeds.filter((f) => f.title === ref);
  if (named.length === 1) return named[0]!;
  if (named.length > 1) {
    throw new CliError(`有 ${named.length} 個訂閱都叫「${ref}」，請改用網址或 id：\n${named.map((f) => `  ${f.id}  ${f.url}`).join("\n")}`);
  }
  throw new CliError(`找不到訂閱「${ref}」（用 think feeds 列出所有訂閱）`);
}

/** an entry still waiting in the inbox */
async function resolveInboxItem(api: Api, id: string): Promise<InboxItem> {
  const item = (await api.inbox()).find((i) => i.id === id);
  if (!item) throw new CliError(`收件匣裡沒有「${id}」（已經存過、略過、超過 30 天，或不存在；用 think inbox 列出）`);
  return item;
}

const DAY = 86_400_000;
const inboxRow = (api: Api, now: number) => (i: InboxItem) => ({
  id: i.id, title: i.title, origin: i.origin, feed: i.origin === "feed" ? i.feedTitle : i.source ?? "存網址", feedId: i.origin === "feed" ? i.feedId : null,
  url: i.url, summary: i.summary,
  publishedAt: i.publishedAt ?? null, fetchedAt: i.fetchedAt,
  // the full text fetched (or sent in): its article, translated or not; it leaves thirty days after it came in
  article: i.article ? { id: i.article.id, translated: i.article.translatedAt !== undefined, format: i.article.format ?? "markdown" } : null,
  daysLeft: Math.max(0, Math.ceil(((i.article?.inboxSince ?? i.fetchedAt) + 30 * DAY - now) / DAY)),
  read: i.article ? inboxUrl(api, i.article.id) : null,
});

/** text from --text, --file or (for cards) --stdin */
async function textFrom(ctx: Ctx, allowStdin: boolean): Promise<string | undefined> {
  const t = str(ctx, "text");
  const f = str(ctx, "file");
  const given = [t !== undefined, f !== undefined, allowStdin && ctx.values.stdin === true].filter(Boolean).length;
  if (given > 1) throw new CliError("--text、--file、--stdin 只能擇一");
  if (t !== undefined) return t;
  if (f !== undefined) {
    try { return readFileSync(f, "utf8"); } catch { throw new CliError(`讀不到檔案 ${f}`); }
  }
  if (allowStdin && ctx.values.stdin === true) return ctx.io.readStdin();
  return undefined;
}

const spaceUrl = (api: Api, id: string) => `${api.url}/s/${id}`;

function report(ctx: Ctx, draft: Draft, out: Record<string, unknown>) {
  for (const w of draft.warnings) ctx.io.stderr(`警告：${w}\n`);
  printJson(ctx.io, { ...out, url: spaceUrl(ctx.api, draft.space.id) });
}

/* ---------- reading ---------- */

/* ---------- images ---------- */

const IMAGE_TYPES: Record<string, string> = {
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
};
const MAX_EDGE = 800;

/** uploads the file and works out its size on the canvas: as given, or its own size with the longest edge at most 800 */
async function uploadImage(api: Api, file: string, width?: number, height?: number) {
  const meta = await uploadFile(api, file);
  const ratio = meta.height / meta.width;
  if (width !== undefined && height !== undefined) return { fileId: meta.id, width, height };
  if (width !== undefined) return { fileId: meta.id, width, height: Math.round(width * ratio) };
  if (height !== undefined) return { fileId: meta.id, width: Math.round(height / ratio), height };
  const scale = Math.min(1, MAX_EDGE / Math.max(meta.width, meta.height));
  return { fileId: meta.id, width: Math.round(meta.width * scale), height: Math.round(meta.height * scale) };
}

/** reads an image file and uploads it: its file id and size */
async function uploadFile(api: Api, file: string) {
  const type = IMAGE_TYPES[extname(file).toLowerCase()];
  if (!type) throw new CliError(`不支援的圖片格式 ${extname(file) || file}（支援 ${Object.keys(IMAGE_TYPES).join(" ")}）`);
  let bytes: Buffer;
  try { bytes = readFileSync(file); } catch { throw new CliError(`讀不到圖片 ${file}`); }
  return api.upload(new Uint8Array(bytes), type);
}

/** a 互動頁 at most this big (server/src/domain/html-page.ts) */
const PAGE_MAX_BYTES = 5_000_000;
const isPageFile = (file: string) => /\.html?$/i.test(file);

/** reads a self-contained HTML page here and uploads it as a 互動頁 */
async function uploadPageFile(api: Api, file: string, title?: string) {
  let bytes: Buffer;
  try { bytes = readFileSync(file); } catch { throw new CliError(`讀不到檔案 ${file}`); }
  if (bytes.length > PAGE_MAX_BYTES) throw new CliError(`${file} 太大了：互動頁最多 5 MB`);
  return api.uploadPage(new Uint8Array(bytes), title);
}

/** `![alt](src "title")`: a markdown image (a title in "", '' or (); a path may hold one pair of brackets) */
const MARKDOWN_IMAGE = /!\[([^\]\n]*)\]\(\s*(<[^>\n]+>|(?:[^()\s]|\([^()\s]*\))+)((?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*)\)/g;
/** an address, not a file here: http(s), data:, mailto: and the like, and the site's own /api/… */
const isAddress = (src: string) => /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("/api/") || src.startsWith("#") || src.startsWith("//");
const unbracket = (raw: string) => raw.replace(/^<|>$/g, "");

/** where a line's code spans (`…`) are, as [start, end) */
function codeSpans(line: string): [number, number][] {
  const spans: [number, number][] = [];
  const open = /`+/g;
  let m: RegExpExecArray | null;
  while ((m = open.exec(line))) {
    const close = line.indexOf(m[0], m.index + m[0].length);
    if (close < 0) break;
    spans.push([m.index, close + m[0].length]);
    open.lastIndex = close + m[0].length;
  }
  return spans;
}

/** the images of a line that show a file here (not in code, not escaped), each with where it is */
function localImages(line: string) {
  const spans = codeSpans(line);
  return [...line.matchAll(MARKDOWN_IMAGE)].filter((m) => {
    const at = m.index!;
    if (spans.some(([a, b]) => at >= a && at < b)) return false;
    if (line[at - 1] === "\\") return false;
    return !isAddress(unbracket(m[2]!));
  });
}

/**
 * A note's markdown with every image it shows from a file here (and every .html page, as a 互動頁) (a path relative to `dir`, or absolute) uploaded and
 * pointing at the upload; addresses and code (fenced, indented, `spans`) are left as they are. Any image that cannot
 * be read stops it all, so nothing is written.
 */
export async function withUploadedImages(api: Api, markdown: string, dir: string): Promise<string> {
  const lines = markdown.split("\n");
  let fence: { char: string; length: number } | null = null;
  let indented = false;
  const found = new Map<string, string>();
  const touched = new Set<number>();
  for (const [i, line] of lines.entries()) {
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (f && f[1]![0] === fence.char && f[1]!.length >= fence.length && f[2]!.trim() === "") fence = null;
      continue;
    }
    if (f) { fence = { char: f[1]![0]!, length: f[1]!.length }; continue; }
    // an indented code block starts after a blank line (or goes on after another indented line)
    const blankBefore = i === 0 || lines[i - 1]!.trim() === "";
    indented = /^( {4}|\t)/.test(line) && line.trim() !== "" ? indented || blankBefore : line.trim() === "" ? indented : false;
    if (indented && line.trim() !== "") continue;
    for (const m of localImages(line)) { found.set(unbracket(m[2]!), ""); touched.add(i); }
  }
  if (found.size === 0) return markdown;
  for (const src of found.keys()) {
    let path: string;
    try { path = decodeURI(src); } catch { path = src; }
    const file = resolve(dir, path);
    // a page (an .html made by a skill: a chart, a figure) is a 互動頁, framed in the article
    found.set(src, isPageFile(path) ? `/api/pages/${(await uploadPageFile(api, file)).id}` : `/api/files/${(await uploadFile(api, file)).id}/display`);
  }
  return lines.map((line, i) => {
    if (!touched.has(i)) return line;
    const local = new Set(localImages(line).map((m) => m.index));
    return line.replace(MARKDOWN_IMAGE, (whole, alt: string, raw: string, title: string, at: number) => {
      const to = local.has(at) ? found.get(unbracket(raw)) : undefined;
      return to ? `![${alt}](${to}${title.trimEnd()})` : whole;
    });
  }).join("\n");
}

/** an article's markdown from --text, --file or --stdin, its local images uploaded (paths are from the file's folder) */
async function articleBody(ctx: Ctx, html: boolean): Promise<string | undefined> {
  const body = await textFrom(ctx, true);
  if (body === undefined || html) return body;
  const file = str(ctx, "file");
  return withUploadedImages(ctx.api, body, file !== undefined ? dirname(resolve(file)) : process.cwd());
}

/* ---------- apply ---------- */

interface Op { op: string; type?: string; ref?: string; id?: string; [k: string]: unknown }

const APPLY_HELP = `檔案（或 - 代表標準輸入）是 JSON 陣列，依序執行，最後一次寫入。
畫圖優先用 Excalidraw 的原生元件（shape、text、line、arrow）與素材庫的素材（library，先 think library 找）；
sticky 等卡片只在那個概念非常重要時才用（核心想法、要被搜尋到或被提及的重點）。
  {"op":"add","type":"frame","ref":"f1","name":"分類","x":0,"y":0,"width":900,"height":600}
  {"op":"add","type":"sticky","ref":"a","title":"重點","text":"短重點","x":20,"y":40,"frame":"f1","color":"#caffbf"}   （title：便利貼的標題，可以不給）
  {"op":"add","type":"sticky","ref":"b","file":"note.txt","x":300,"y":40,"frame":"f1"}   （text 或 file）
  {"op":"add","type":"image","ref":"c","file":"flow.svg","title":"流程圖","x":0,"y":700}
  {"op":"add","type":"embed","url":"https://youtu.be/…","title":"作者訪談","x":700,"y":700}
  {"op":"add","type":"image","image":"<file id>","x":0,"y":700,"width":400,"height":300}   （think file upload 給的 id；要給 width、height）
  {"op":"add","type":"page","file":"chart.html","coverFile":"chart.png","x":0,"y":1300}   （互動頁：自己包好的 HTML，不能連外網；或 "page":"<think page upload 給的 id>"；"title" 預設是頁面的 <title>；"cover"：圖片的 file id；預設 640×420）
  {"op":"add","type":"library","ref":"d","item":"資料庫","x":300,"y":700,"frame":"f1"}   （素材庫的素材，item 是 think library 的 id 或完整名稱；x、y 是左上角）
  {"op":"add","type":"highlight","highlight":"<畫線 id>","x":0,"y":1400}   （畫線卡：think highlights 列出的 id，一條畫線在一個白板只放一張；只限自由白板）
  {"op":"add","type":"shape","ref":"s","shape":"rectangle","x":0,"y":900,"width":160,"height":100,"label":"開始","stroke":"blue","fill":"yellow"}   （rectangle、diamond、ellipse）
  {"op":"add","type":"text","text":"注意","x":0,"y":1050,"fontSize":28,"color":"red"}
  {"op":"add","type":"line","points":[[0,1100],[200,1150]],"arrowhead":"end","stroke":"gray"}   （白板座標的點；arrowhead：none、end、both）
  {"op":"add","type":"draw","points":[[0,1200],[10,1210],[20,1205]],"stroke":"purple"}   （手繪線）
  {"op":"add","type":"arrow","from":"a","to":"b","label":"因為","stroke":"red"}
  {"op":"update","id":"a","x":40,"text":"新文字"}       （欄位同 think update 的參數；"label" 改圖形裡的字；"frame":null 移出框）
顏色用名稱：stroke／color 是 black、gray、red、orange、green、blue、purple；fill 是 yellow、orange、green、blue、pink、white、gray（沒給是透明）。
  {"op":"delete","id":"<元素 id>"}
ref 是自己取的暫時名稱，後面的 frame、from、to、id 可以用 ref 或既有元素的 id（素材的 ref 只能用在箭頭的 from、to，接在它最大的形狀上）。`;

async function runApply(ctx: Ctx, draft: Draft, ops: Op[]) {
  const refs = new Map<string, string>();
  const id = (v: unknown) => (typeof v === "string" ? refs.get(v) ?? v : undefined);
  const n = (v: unknown, name: string, required = false) => {
    if (v === undefined) { if (required) throw new CliError(`缺少 ${name}`); return undefined; }
    if (typeof v !== "number" || !Number.isFinite(v)) throw new CliError(`${name} 要是數字`);
    return v;
  };
  const text = (o: Op) => {
    if (typeof o.text === "string") return o.text;
    if (typeof o.file === "string") {
      try { return readFileSync(o.file, "utf8"); } catch { throw new CliError(`讀不到檔案 ${o.file}`); }
    }
    return undefined;
  };
  const opt = (v: unknown, name: string) => {
    if (v === undefined) return undefined;
    if (typeof v !== "string") throw new CliError(`${name} 要是文字`);
    return v;
  };
  let library: LibraryItem[] | undefined;
  const noAnchor = new Set<string>();
  /** refs of library items: from and to only (they stand for the item's largest shape) */
  const libraryRefs = new Set<string>();
  for (const [i, o] of ops.entries()) {
    const where = `第 ${i + 1} 個操作`;
    if (o.op === "add") {
      let created: string;
      if (o.type === "card") throw new CliError(`${where}：文字卡已經拿掉了，改用 sticky，或用 think article create 寫成筆記`);
      if (o.type === "sticky") {
        const t = text(o);
        if (t === undefined) throw new CliError(`${where}：缺少 text 或 file`);
        created = draft.addCard("sticky", {
          text: t, x: n(o.x, "x", true)!, y: n(o.y, "y", true)!, width: n(o.width, "width"), height: n(o.height, "height"),
          color: typeof o.color === "string" ? o.color : undefined, frame: id(o.frame) ?? null,
          title: typeof o.title === "string" ? o.title : undefined,
        });
      } else if (o.type === "frame") {
        if (typeof o.name !== "string") throw new CliError(`${where}：缺少 name`);
        created = draft.addFrame({ name: o.name, x: n(o.x, "x", true)!, y: n(o.y, "y", true)!, width: n(o.width, "width", true)!, height: n(o.height, "height", true)! });
      } else if (o.type === "image" && typeof o.image === "string") {
        created = draft.addImage({
          fileId: o.image, title: typeof o.title === "string" ? o.title : "", x: n(o.x, "x", true)!, y: n(o.y, "y", true)!,
          width: n(o.width, "width", true)!, height: n(o.height, "height", true)!, frame: id(o.frame) ?? null,
        });
      } else if (o.type === "image") {
        if (typeof o.file !== "string") throw new CliError(`${where}：缺少 file（或 image：think file upload 給的 id）`);
        const img = await uploadImage(ctx.api, o.file, n(o.width, "width"), n(o.height, "height"));
        created = draft.addImage({ ...img, title: typeof o.title === "string" ? o.title : "", x: n(o.x, "x", true)!, y: n(o.y, "y", true)!, frame: id(o.frame) ?? null });
      } else if (o.type === "embed") {
        if (typeof o.url !== "string") throw new CliError(`${where}：缺少 url`);
        created = draft.addEmbed({
          url: o.url, title: typeof o.title === "string" ? o.title : "", x: n(o.x, "x", true)!, y: n(o.y, "y", true)!,
          width: n(o.width, "width"), height: n(o.height, "height"), frame: id(o.frame) ?? null,
        });
      } else if (o.type === "page") {
        let page: { id: string; title: string };
        if (typeof o.page === "string") {
          try { page = await ctx.api.pageInfo(o.page); } catch { throw new CliError(`${where}：找不到互動頁 ${o.page}`); }
        } else if (typeof o.file === "string") {
          page = await uploadPageFile(ctx.api, o.file, opt(o.title, "title"));
        } else {
          throw new CliError(`${where}：缺少 file（HTML 檔）或 page（think page upload 給的 id）`);
        }
        const cover = typeof o.coverFile === "string" ? (await uploadFile(ctx.api, o.coverFile)).id : opt(o.cover, "cover");
        if (cover !== undefined && !/^[A-Za-z0-9_-]{22}$/.test(cover)) throw new CliError(`${where}：cover 要是圖片的 id（think file upload 給的），不是「${cover}」`);
        created = draft.addPage({
          pageId: page.id, title: opt(o.title, "title") ?? page.title, ...(cover ? { cover } : {}),
          x: n(o.x, "x", true)!, y: n(o.y, "y", true)!, width: n(o.width, "width"), height: n(o.height, "height"), frame: id(o.frame) ?? null,
        });
      } else if (o.type === "library") {
        if (typeof o.item !== "string") throw new CliError(`${where}：缺少 item（think library 列出的 id 或完整名稱）`);
        library ??= libraryItemsOf((await ctx.api.library()).items);
        const found = findLibraryItem(library, o.item);
        if (!found.item) throw new CliError(`${where}：${found.error}`);
        const placed = draft.addLibraryItem(found.item, { x: n(o.x, "x", true)!, y: n(o.y, "y", true)!, frame: id(o.frame) ?? null });
        // an arrow to the item binds to its largest shape; a figure of lines only has none
        if (typeof o.ref === "string") libraryRefs.add(o.ref);
        if (!placed.anchor) {
          if (typeof o.ref === "string") { noAnchor.add(o.ref); refs.delete(o.ref); }
          continue;
        }
        created = placed.anchor;
      } else if (o.type === "highlight") {
        if (typeof o.highlight !== "string") throw new CliError(`${where}：缺少 highlight（think highlights 列出的畫線 id）`);
        created = await placeHighlight(ctx.api, draft, o.highlight, { x: n(o.x, "x", true)!, y: n(o.y, "y", true)!, frame: id(o.frame) ?? null });
      } else if (o.type === "shape") {
        const shape = draft.addShape({
          shape: String(o.shape) as "rectangle", x: n(o.x, "x", true)!, y: n(o.y, "y", true)!, width: n(o.width, "width"), height: n(o.height, "height"),
          stroke: opt(o.stroke, "stroke"), fill: opt(o.fill, "fill"), label: opt(o.label, "label"), frame: id(o.frame) ?? null,
        });
        created = shape.id;
      } else if (o.type === "text") {
        const t = text(o);
        if (t === undefined) throw new CliError(`${where}：缺少 text 或 file`);
        created = draft.addText({ text: t, x: n(o.x, "x", true)!, y: n(o.y, "y", true)!, fontSize: n(o.fontSize, "fontSize"), color: opt(o.color, "color"), frame: id(o.frame) ?? null });
      } else if (o.type === "line" || o.type === "draw") {
        if (!Array.isArray(o.points)) throw new CliError(`${where}：缺少 points（[[x, y], …]）`);
        const points = o.points as [number, number][];
        created = o.type === "line"
          ? draft.addLine({ points, arrowhead: opt(o.arrowhead, "arrowhead") as "end" | undefined, stroke: opt(o.stroke, "stroke"), frame: id(o.frame) ?? null })
          : draft.addDraw({ points, stroke: opt(o.stroke, "stroke"), frame: id(o.frame) ?? null });
      } else if (o.type === "arrow") {
        for (const end of [o.from, o.to]) {
          if (typeof end === "string" && noAnchor.has(end)) throw new CliError(`${where}：素材「${end}」只有線條，沒有箭頭可以接的形狀`);
        }
        for (const end of [id(o.from), id(o.to)]) {
          const d = end ? draft.get(end).data as { type?: string; containerId?: string | null } : {};
          if (end && (draft.get(end).kind === "frame" || d.type === "arrow" || d.type === "line" || d.type === "freedraw" || (d.type === "text" && d.containerId))) {
            throw new CliError(`${where}：箭頭不能接在框、線、箭頭或圖形裡的字上`);
          }
        }
        created = draft.addArrow(id(o.from) ?? "", id(o.to) ?? "", { label: opt(o.label, "label"), stroke: opt(o.stroke, "stroke") });
      } else {
        throw new CliError(`${where}：不認得的 type「${String(o.type)}」（sticky、frame、image、embed、page、library、highlight、shape、text、line、draw、arrow）`);
      }
      if (typeof o.ref === "string") {
        refs.set(o.ref, created);
        if (o.type !== "library") { noAnchor.delete(o.ref); libraryRefs.delete(o.ref); }
      }
    } else if ((o.op === "update" || o.op === "delete") && typeof o.id === "string" && libraryRefs.has(o.id)) {
      // the ref is one shape of the item: changing it alone would leave the rest (and a label) behind
      throw new CliError(`${where}：「${o.id}」是素材，不能用 ref 改或刪，請改給 x、y 重新放`);
    } else if (o.op === "update") {
      draft.update(id(o.id) ?? "", {
        text: text(o), x: n(o.x, "x"), y: n(o.y, "y"), width: n(o.width, "width"), height: n(o.height, "height"),
        color: typeof o.color === "string" ? o.color : undefined, title: typeof o.title === "string" ? o.title : undefined,
        name: typeof o.name === "string" ? o.name : undefined, frame: o.frame === null ? null : id(o.frame),
        label: opt(o.label, "label"),
      });
    } else if (o.op === "delete") {
      draft.delete(id(o.id) ?? "");
    } else {
      throw new CliError(`${where}：不認得的 op「${String(o.op)}」（add、update、delete）`);
    }
  }
}

/* ---------- books and highlights ---------- */

/** an e-book to read or highlight in: by its e-book id, its book's id, or the exact title */
async function resolveEbook(api: Api, ref: string): Promise<string> {
  const [ebooks, listed] = await Promise.all([api.listEbooks(), api.listBooks()]);
  if (ebooks.some((e) => e.id === ref)) return ref;
  const byId = listed.find((b) => b.id === ref);
  const title = ref.trim();
  const named = byId ? [byId] : listed.filter((b) => b.title === title);
  const ids = new Set([...named.flatMap((b) => (b.bookId ? [b.bookId] : [])), ...ebooks.filter((e) => e.title === title).map((e) => e.id)]);
  if (ids.size === 1) return [...ids][0]!;
  if (ids.size > 1) throw new CliError(`有 ${ids.size} 本書都叫「${ref}」，請改用 id（think books 列出）：${[...ids].join("、")}`);
  if (named.length > 0) throw new CliError(`《${named[0]!.title}》沒有電子書檔（是紙本書），讀不到內容；要畫線請用 --source 手打出處，例如「${named[0]!.title} p.32」`);
  throw new CliError(`找不到書「${ref}」（用 think books 列出書庫）`);
}

function color(ctx: Ctx): HighlightColor | undefined {
  const c = str(ctx, "color");
  if (c === undefined) return undefined;
  if (!(HIGHLIGHT_COLORS as readonly string[]).includes(c)) throw new CliError(`--color 只能是 ${HIGHLIGHT_COLORS.join("、")}，收到「${c}」`);
  return c as HighlightColor;
}

/** a highlight as the CLI prints it; mention is what a board's words write to mention it */
const highlightRow = (api: Api) => (h: HighlightItem) => ({
  id: h.highlight.id, quote: h.highlight.quote, color: h.highlight.color, source: h.label,
  ...(h.highlight.where ? { where: h.highlight.where } : {}),
  doc: h.doc ? { kind: h.doc.kind, id: h.doc.id, title: h.doc.title, ...(h.doc.deleted ? { deleted: true } : {}) } : null,
  inSpaces: h.placements.map((p) => ({ spaceId: p.spaceId, space: p.spaceName })),
  url: h.doc ? `${api.url}/${h.doc.kind === "book" ? "books" : "read"}/${h.doc.id}?at=${h.highlight.id}` : `${api.url}/cards`,
  mention: `[[${h.highlight.id}|${Array.from(h.highlight.quote.replace(/\s+/g, " ").replace(/[[\]|{}]/g, "")).slice(0, 30).join("")}]]`,
});

/** a highlight's card into the draft (a free board's only); the label is the source it shows */
async function placeHighlight(api: Api, draft: Draft, highlightId: string, at: { x: number; y: number; frame?: string | null }) {
  let item: HighlightItem;
  try { item = await api.getHighlight(highlightId); } catch { throw new CliError(`找不到畫線「${highlightId}」（用 think highlights 列出）`); }
  if (draft.space.kind) throw new CliError(BOARD_KIND_REFUSAL);
  return draft.addHighlight(item.highlight, item.label, at);
}
const BOARD_KIND_REFUSAL = "畫線卡只能放在自由白板；心智圖等請在節點的字裡寫 [[畫線 id|短的引文]] 提及它";

/* ---------- the commands ---------- */

const spaceArg = "<space>";

export const COMMANDS: Command[] = [
  {
    name: "login", summary: "設定網址與 API token（存在只有你能讀的設定檔）",
    usage: "think login --url <網址> (--token-stdin | --token <token>)",
    options: {
      url: { type: "string", describe: "Think Space 網址" },
      "token-stdin": { type: "boolean", describe: "從標準輸入讀 token（建議：不會留在 shell 歷史紀錄）" },
      token: { type: "string", describe: "API token（THINK_API_TOKEN 的值；會留在 shell 歷史紀錄）" },
    },
    examples: [
      "think login --url https://think.example.com --token-stdin    （貼上 token 後按 Ctrl-D）",
      "pbpaste | think login --url https://think.example.com --token-stdin",
    ],
    async run(ctx) {
      const url = str(ctx, "url");
      if (ctx.values["token-stdin"] === true && ctx.values.token !== undefined) throw new CliError("--token 與 --token-stdin 只能擇一");
      const token = ctx.values["token-stdin"] === true ? (await ctx.io.readStdin()).trim() : str(ctx, "token");
      if (!url || !token) throw new CliError("需要 --url，以及 --token-stdin（建議）或 --token");
      const insecure = insecureUrl(url);
      if (insecure) throw new CliError(insecure);
      const settings = { url: url.replace(/\/+$/, ""), token };
      const { createApi } = await import("./api");
      await createApi(ctx.io, settings).ownerCheck();
      const path = configPath(ctx.io.env);
      saveSettings(path, settings);
      printJson(ctx.io, { url: settings.url, owner: true, saved: path });
    },
  },
  {
    name: "whoami", summary: "確認目前的網址與 token 可以用",
    usage: "think whoami", options: {}, examples: ["think whoami"],
    async run(ctx) {
      if (!ctx.settings.token) throw new CliError("還沒有設定 token：用 `think login --url <網址> --token <token>`，或設環境變數 THINK_TOKEN");
      await ctx.api.ownerCheck();
      printJson(ctx.io, { url: ctx.settings.url, owner: true });
    },
  },
  {
    name: "spaces", summary: "列出所有 space",
    usage: "think spaces", options: {}, examples: ["think spaces"],
    async run(ctx) {
      const [spaces, groups] = await Promise.all([ctx.api.listSpaces(), ctx.api.listGroups()]);
      const groupName = new Map(groups.map((g) => [g.id, g.name]));
      printJson(ctx.io, spaces.map((s) => ({
        id: s.id, name: s.name,
        groupId: s.groupId ?? null, group: (s.groupId && groupName.get(s.groupId)) ?? null, url: spaceUrl(ctx.api, s.id),
      })));
    },
  },
  {
    name: "space create", summary: "建立 space",
    usage: "think space create <名稱>",
    options: {},
    examples: ["think space create \"快思慢想\""],
    async run(ctx) {
      const space = await ctx.api.createSpace(arg(ctx, 0, " space 名稱"));
      printJson(ctx.io, { space, url: spaceUrl(ctx.api, space.id) });
    },
  },
  {
    name: "space rename", summary: "改 space 名稱",
    usage: `think space rename ${spaceArg} <新名稱>`, options: {}, examples: ["think space rename \"快思慢想\" \"快思慢想（重讀）\""],
    async run(ctx) {
      const space = await resolveSpace(ctx.api, arg(ctx, 0, " space"));
      printJson(ctx.io, { space: await ctx.api.patchSpace(space.id, { name: arg(ctx, 1, "新名稱") }), url: spaceUrl(ctx.api, space.id) });
    },
  },
  {
    name: "space group", summary: "把 space 放進 group（首頁上的分區），或用 --none 移出",
    usage: `think space group ${spaceArg} (<group> | --none)`,
    options: { none: { type: "boolean", describe: "移出目前的 group（變成未分組）" } },
    examples: ["think space group \"快思慢想\" \"心理學\"", "think space group \"快思慢想\" --none"],
    async run(ctx) {
      const space = await resolveSpace(ctx.api, arg(ctx, 0, " space"));
      const ref = ctx.positionals[1];
      if (ctx.values.none === true && ref) throw new CliError("<group> 與 --none 只能擇一");
      if (ctx.values.none !== true && !ref) throw new CliError("缺少 group（或用 --none 移出 group）");
      const groupId = ref ? (await resolveGroup(ctx.api, ref)).id : null;
      printJson(ctx.io, { space: await ctx.api.patchSpace(space.id, { groupId }), url: spaceUrl(ctx.api, space.id) });
    },
  },
  {
    name: "groups", summary: "列出所有 group（首頁上的分區）與各有幾個 space",
    usage: "think groups", options: {}, examples: ["think groups"],
    async run(ctx) {
      const [groups, spaces] = await Promise.all([ctx.api.listGroups(), ctx.api.listSpaces()]);
      printJson(ctx.io, groups.map((g) => ({ id: g.id, name: g.name, spaces: spaces.filter((s) => s.groupId === g.id).length })));
    },
  },
  {
    name: "group create", summary: "建立 group",
    usage: "think group create <名稱>", options: {}, examples: ["think group create \"心理學\""],
    async run(ctx) {
      printJson(ctx.io, { group: await ctx.api.createGroup(arg(ctx, 0, " group 名稱")) });
    },
  },
  {
    name: "group rename", summary: "改 group 名稱",
    usage: "think group rename <group> <新名稱>", options: {}, examples: ["think group rename \"心理學\" \"認知心理學\""],
    async run(ctx) {
      const group = await resolveGroup(ctx.api, arg(ctx, 0, " group"));
      printJson(ctx.io, { group: await ctx.api.patchGroup(group.id, { name: arg(ctx, 1, "新名稱") }) });
    },
  },
  {
    name: "group delete", summary: "刪除 group（裡面的 space 不會刪，只會變成未分組）",
    usage: "think group delete <group>", options: {}, examples: ["think group delete \"心理學\""],
    async run(ctx) {
      const group = await resolveGroup(ctx.api, arg(ctx, 0, " group"));
      await ctx.api.deleteGroup(group.id);
      printJson(ctx.io, { deleted: group.id, name: group.name });
    },
  },
  {
    name: "space delete", summary: "刪除 space（軟刪除）",
    usage: `think space delete ${spaceArg}`, options: {}, examples: ["think space delete <space id>"],
    async run(ctx) {
      const space = await resolveSpace(ctx.api, arg(ctx, 0, " space"));
      await ctx.api.deleteSpace(space.id);
      printJson(ctx.io, { deleted: space.id, name: space.name });
    },
  },
  {
    name: "read", summary: "讀整個 space：每個元素的種類、位置、大小、文字、所在的框、箭頭兩端、提及；圖形帶 label、stroke、fill，線帶 points",
    usage: `think read ${spaceArg} [--full]`,
    options: { full: { type: "boolean", describe: `給全文（預設文字只給前 ${PREVIEW} 字）` } },
    examples: ["think read \"快思慢想\"", "think read <space id> --full"],
    async run(ctx) {
      const space = await resolveSpace(ctx.api, arg(ctx, 0, " space"));
      const { elements, revision, sharedCards, proposed } = await ctx.api.elements(space.id);
      printJson(ctx.io, {
        space: { id: space.id, name: space.name }, url: spaceUrl(ctx.api, space.id), revision, ...(proposed ? { proposed: true } : {}),
        bounds: spaceBounds(elements), elements: describeElements(elements, ctx.values.full === true, sharedCards),
      });
    },
  },
  {
    name: "folders", summary: "列出文件的所有資料夾（路徑、上層、文章數）",
    usage: "think folders", options: {}, examples: ["think folders"],
    async run(ctx) {
      const [folders, articles] = await Promise.all([ctx.api.listFolders(), ctx.api.listArticles()]);
      printJson(ctx.io, folders.map((f) => ({
        id: f.id, name: f.name, path: pathOf(f, folders), parentId: f.parentId ?? null,
        articles: articles.filter((a) => a.folderId === f.id).length,
      })).sort((a, b) => a.path.localeCompare(b.path, "zh-Hant")));
    },
  },
  {
    name: "folder create", summary: "建立資料夾（預設在最上層）",
    usage: "think folder create <名稱> [--parent <資料夾>]",
    options: { parent: { type: "string", describe: "放在哪個資料夾裡（id 或路徑，例如 讀書/心理學）" } },
    examples: ["think folder create \"讀書\"", "think folder create \"心理學\" --parent \"讀書\""],
    async run(ctx) {
      const parentRef = str(ctx, "parent");
      const parentId = parentRef ? (await resolveFolder(ctx.api, parentRef)).folder.id : undefined;
      printJson(ctx.io, { folder: await ctx.api.createFolder(arg(ctx, 0, "資料夾名稱"), parentId) });
    },
  },
  {
    name: "folder rename", summary: "改資料夾名稱",
    usage: "think folder rename <資料夾> <新名稱>", options: {}, examples: ["think folder rename \"讀書/心理學\" \"認知心理學\""],
    async run(ctx) {
      const { folder } = await resolveFolder(ctx.api, arg(ctx, 0, "資料夾"));
      printJson(ctx.io, { folder: await ctx.api.patchFolder(folder.id, { name: arg(ctx, 1, "新名稱") }) });
    },
  },
  {
    name: "folder move", summary: "把資料夾移到另一個資料夾裡，或用 --root 移到最上層",
    usage: "think folder move <資料夾> (<上層資料夾> | --root)",
    options: { root: { type: "boolean", describe: "移到最上層" } },
    examples: ["think folder move \"心理學\" \"讀書\"", "think folder move \"讀書/心理學\" --root"],
    async run(ctx) {
      const { folder } = await resolveFolder(ctx.api, arg(ctx, 0, "資料夾"));
      const ref = ctx.positionals[1];
      if (ctx.values.root === true && ref) throw new CliError("<上層資料夾> 與 --root 只能擇一");
      if (ctx.values.root !== true && !ref) throw new CliError("缺少上層資料夾（或用 --root 移到最上層）");
      const parentId = ref ? (await resolveFolder(ctx.api, ref)).folder.id : null;
      printJson(ctx.io, { folder: await ctx.api.patchFolder(folder.id, { parentId }) });
    },
  },
  {
    name: "folder delete", summary: "刪除資料夾（要先清空：裡面不能有資料夾或文章）",
    usage: "think folder delete <資料夾>", options: {}, examples: ["think folder delete \"讀書/舊的\""],
    async run(ctx) {
      const { folder, folders } = await resolveFolder(ctx.api, arg(ctx, 0, "資料夾"));
      await ctx.api.deleteFolder(folder.id);
      printJson(ctx.io, { deleted: folder.id, path: pathOf(folder, folders) });
    },
  },
  {
    name: "articles", summary: "列出文件的文章與筆記（不含內文）",
    usage: "think articles [--folder <資料夾> | --unfiled]",
    options: {
      folder: { type: "string", describe: "只列這個資料夾裡的（不含子資料夾）" },
      unfiled: { type: "boolean", describe: "只列未分類的" },
    },
    examples: ["think articles", "think articles --folder \"讀書/心理學\"", "think articles --unfiled"],
    async run(ctx) {
      const ref = str(ctx, "folder");
      if (ref && ctx.values.unfiled === true) throw new CliError("--folder 與 --unfiled 只能擇一");
      const folders = await ctx.api.listFolders();
      const folderId = ref ? (await resolveFolder(ctx.api, ref)).folder.id : ctx.values.unfiled === true ? null : undefined;
      const byId = new Map(folders.map((f) => [f.id, f]));
      printJson(ctx.io, (await ctx.api.listArticles(folderId)).map((a) => {
        const f = a.folderId ? byId.get(a.folderId) : undefined;
        return {
          id: a.id, title: a.title, folder: f ? pathOf(f, folders) : null, sourceUrl: a.sourceUrl ?? null,
          version: a.version, updatedAt: a.updatedAt, url: articleUrl(ctx.api, a.id),
        };
      }));
    },
  },
  {
    name: "article read", summary: "讀一篇文章（文件裡的，或收件匣裡抓了全文的：inbox 是 true）：標題、資料夾、markdown 全文、version、提及",
    usage: "think article read <文章>", options: {}, examples: ["think article read <文章 id>", "think article read \"快思慢想\""],
    async run(ctx) {
      const found = await resolveArticle(ctx.api, arg(ctx, 0, "文章"), { inbox: true });
      const [article, folders] = await Promise.all([readArticle(ctx.api, found), ctx.api.listFolders()]);
      const f = article.folderId ? folders.find((x) => x.id === article.folderId) : undefined;
      printJson(ctx.io, {
        article, folder: f ? pathOf(f, folders) : null, inbox: found.inbox === true, url: urlOf(ctx.api, article),
        mentions: [...new Set([...article.body.matchAll(MENTION_RE)].map((m) => m[1]!))],
      });
    },
  },
  {
    name: "article create", summary: "新增筆記（markdown，可含表格、變色、提及與圖片：指到本機圖檔的 ![說明](路徑) 會先上傳，本機的 .html 先上傳成互動頁）；加 --html 是 HTML 文章（只能看，伺服器先拿掉 script 等會執行的東西）",
    usage: "think article create <標題> [--folder <資料夾>] [--text <內文> | --file <檔案.md> | --stdin] [--html]",
    options: {
      folder: { type: "string", describe: "放在哪個資料夾（id 或路徑）；不給就是未分類" },
      text: { type: "string", describe: "內文" },
      file: { type: "string", describe: "從 markdown 檔（--html 時是 HTML 檔）讀內文" },
      stdin: { type: "boolean", describe: "從標準輸入讀內文" },
      html: { type: "boolean", describe: "內文是 HTML（一整頁，可以有 <style>）；不給標題時用 HTML 的 <title> 或第一個 <h1>" },
    },
    examples: [
      "think article create \"快思慢想\" --folder \"讀書\" --file notes.md", "cat notes.md | think article create \"心得\" --stdin",
      "think article create --html --file today.html --folder 新聞",
    ],
    async run(ctx) {
      const ref = str(ctx, "folder");
      const html = ctx.values.html === true;
      const folderId = ref ? (await resolveFolder(ctx.api, ref)).folder.id : undefined;
      const body = (await articleBody(ctx, html)) ?? "";
      if (html && !body.trim()) throw new CliError("HTML 文章要給內文（--file、--text 或 --stdin）");
      const title = html ? ctx.positionals[0] : arg(ctx, 0, "標題");
      const article = await ctx.api.createArticle({
        ...(title ? { title } : {}), body, ...(folderId ? { folderId } : {}), ...(html ? { format: "html" as const } : {}),
      });
      printJson(ctx.io, { article, url: articleUrl(ctx.api, article.id) });
    },
  },
  {
    name: "article save", summary: "貼網址存網頁文章：伺服器抓網頁、擷取正文轉成 markdown（同一個網址只存一次）。不給 --folder 就放進收件匣（「存網址」，30 天內沒放到文件就刪掉）；給了就放進文件的那個資料夾",
    usage: "think article save <網址> [--folder <資料夾>]",
    options: { folder: { type: "string", describe: "放進文件的哪個資料夾（id 或路徑）；不給就放進收件匣" } },
    examples: ["think article save https://example.com/post", "think article save https://example.com/post --folder \"讀書\""],
    async run(ctx) {
      const ref = str(ctx, "folder");
      const resolved = ref ? await resolveFolder(ctx.api, ref) : undefined;
      const { existing, article } = await ctx.api.importArticle(arg(ctx, 0, "網址"), resolved?.folder.id);
      const folders = resolved?.folders ?? (article.folderId ? await ctx.api.listFolders() : []);
      const f = article.folderId ? folders.find((x) => x.id === article.folderId) : undefined;
      printJson(ctx.io, {
        existing, article, inbox: article.inboxSince !== undefined, folder: f ? pathOf(f, folders) : null, url: urlOf(ctx.api, article),
      });
    },
  },
  {
    name: "article update", summary: "修改文章的標題、內文、資料夾、來源網址或音檔（改標題或內文要帶 --base，不會蓋掉別人的修改）",
    usage: "think article update <文章> [--base <version>] [--title <標題>] [--text … | --file … | --stdin] [--folder <資料夾> | --unfiled] [--source <網址> | --no-source] [--audio <網址> | --no-audio] [--published <YYYY-MM-DD> | --no-published] [--summary <摘要> | --no-summary]",
    options: {
      base: { type: "string", describe: "你讀到的 version（think article read 的 article.version）；改標題或內文時必填" },
      title: { type: "string", describe: "新標題" },
      text: { type: "string", describe: "新內文（整篇取代）" },
      file: { type: "string", describe: "從 markdown 檔讀新內文（HTML 文章給 HTML 檔）" },
      stdin: { type: "boolean", describe: "從標準輸入讀新內文" },
      folder: { type: "string", describe: "移到這個資料夾" },
      unfiled: { type: "boolean", describe: "移到未分類" },
      source: { type: "string", describe: "來源網址（http 或 https）：從別處搬來的文章補上原網址，之後存同一個網址會找到這篇" },
      "no-source": { type: "boolean", describe: "拿掉來源網址（變成筆記）" },
      audio: { type: "string", describe: "podcast 的音檔網址（http 或 https）：閱讀頁會有播放器，逐字稿的時間可以點" },
      "no-audio": { type: "boolean", describe: "拿掉音檔" },
      published: { type: "string", describe: "部落格上的發佈日期（YYYY-MM-DD）" },
      "no-published": { type: "boolean", describe: "拿掉發佈日期" },
      summary: { type: "string", describe: "部落格上的摘要（純文字，最多 1000 字）" },
      "no-summary": { type: "boolean", describe: "拿掉摘要" },
    },
    examples: [
      "think article update <id> --base 3 --file notes.md",
      "think article update \"快思慢想\" --base 3 --title \"快思慢想（重讀）\"",
      "think article update <id> --folder \"讀書/心理學\"",
      "think article update <id> --source https://example.com/post",
      "think article update <id> --audio https://example.com/episode.mp3",
      "think article update <id> --published 2017-03-05 --summary \"用一段話介紹這篇\"",
    ],
    async run(ctx) {
      const current = await resolveArticle(ctx.api, arg(ctx, 0, "文章"));
      const ref = str(ctx, "folder");
      if (ref && ctx.values.unfiled === true) throw new CliError("--folder 與 --unfiled 只能擇一");
      const audio = str(ctx, "audio");
      if (audio !== undefined && ctx.values["no-audio"] === true) throw new CliError("--audio 與 --no-audio 只能擇一");
      const audioUrl = audio ?? (ctx.values["no-audio"] === true ? null : undefined);
      const source = str(ctx, "source");
      if (source !== undefined && ctx.values["no-source"] === true) throw new CliError("--source 與 --no-source 只能擇一");
      const sourceUrl = source ?? (ctx.values["no-source"] === true ? null : undefined);
      const published = str(ctx, "published");
      if (published !== undefined && ctx.values["no-published"] === true) throw new CliError("--published 與 --no-published 只能擇一");
      const publishedOn = published ?? (ctx.values["no-published"] === true ? null : undefined);
      const summaryText = str(ctx, "summary");
      if (summaryText !== undefined && ctx.values["no-summary"] === true) throw new CliError("--summary 與 --no-summary 只能擇一");
      const summary = summaryText ?? (ctx.values["no-summary"] === true ? null : undefined);
      const body = await articleBody(ctx, current.format === "html");
      const title = str(ctx, "title");
      const folderId = ref ? (await resolveFolder(ctx.api, ref)).folder.id : ctx.values.unfiled === true ? null : undefined;
      if (body === undefined && title === undefined && folderId === undefined && audioUrl === undefined && sourceUrl === undefined
        && publishedOn === undefined && summary === undefined) {
        throw new CliError("沒有要改的東西：給 --title、內文、--folder／--unfiled、--source／--no-source、--audio／--no-audio、--published 或 --summary");
      }
      const edits = body !== undefined || title !== undefined;
      // the version this change was based on, as read: never the server's current one, which would overwrite anything
      // written since the reading
      if (edits && str(ctx, "base") === undefined) {
        throw new CliError(`改標題或內文要帶 --base <你讀到的 version>（先 think article read ${current.id}；目前是 ${current.version}）`);
      }
      const base = edits ? num(ctx, "base") : undefined;
      const article = await ctx.api.patchArticle(current.id, {
        ...(base !== undefined ? { base } : {}), ...(title !== undefined ? { title } : {}), ...(body !== undefined ? { body } : {}),
        ...(folderId !== undefined ? { folderId } : {}), ...(audioUrl !== undefined ? { audioUrl } : {}),
        ...(sourceUrl !== undefined ? { sourceUrl } : {}),
        ...(publishedOn !== undefined ? { publishedOn } : {}), ...(summary !== undefined ? { summary } : {}),
      });
      printJson(ctx.io, { article, url: articleUrl(ctx.api, article.id) });
    },
  },
  {
    name: "article translate",
    summary: "用網站「設定 › AI」選的模型把文章翻成繁體中文，譯文取代原文（原文不保留），等翻完再印出文章。AI key 不存在伺服器，"
      + "從環境變數讀：THINK_ANTHROPIC_KEY（Claude）、THINK_OPENAI_KEY（OpenAI），只送選的那家的那把",
    usage: "THINK_ANTHROPIC_KEY=<key> think article translate <文章>",
    options: {},
    examples: ["THINK_ANTHROPIC_KEY=sk-ant-… think article translate <文章 id>", "THINK_OPENAI_KEY=sk-… think article translate <文章 id>"],
    async run(ctx) {
      const found = await resolveArticle(ctx.api, arg(ctx, 0, "文章"), { inbox: true });
      const { id } = found;
      const wait = Number(ctx.io.env.THINK_POLL_MS ?? 2000);
      const before = (await readArticle(ctx.api, found)).version;
      // the server keeps no AI key: the one AI 翻譯's provider needs comes from the environment, and only that one goes
      const { provider } = await ctx.api.aiSettings();
      const key = aiKeyFrom(ctx.io.env, provider);
      if (!key) {
        const name = AI_PROVIDERS.find((x) => x.id === provider)!.label;
        throw new CliError(`翻譯用的是 ${name}，要把它的 API key 放在環境變數 ${AI_KEY_ENV[provider]}（伺服器不存 key，這把 key 只在這次翻譯時送過去）。`
          + "也可以在本機翻好，再用 think article translation set 上傳。", 1, { error: "no_api_key", env: AI_KEY_ENV[provider] });
      }
      let p = await ctx.api.translateArticle(id, { [provider]: key });
      let said = "";
      while (p.state === "running" || p.state === "queued") {
        const line = p.state === "queued" ? "排隊中，等前面的翻完…" : `翻譯中 ${p.done}/${p.total}…`;
        if (line !== said) { ctx.io.stderr(`${line}\n`); said = line; }
        await new Promise((r) => setTimeout(r, wait));
        p = await ctx.api.translationProgress(id);
      }
      if (p.state === "failed") {
        const local = p.reason === "rate_limited" || p.reason === "invalid_key"
          ? "\n可以改在本機翻譯：think article read 取得原文與 version，翻好後用 think article translation set 上傳。" : "";
        throw new CliError(`${p.message}${local}`, 1, { error: p.reason, message: p.message });
      }
      // kept in 文件 while it was translated: read from there
      const article = await ctx.api.inboxArticle(id).catch(() => ctx.api.getArticle(id));
      // ended with the article as it was: it was cancelled (from the web) while this waited
      if (article.version === before) throw new CliError("翻譯被取消了，文章沒有改。", 1, { error: "cancelled" });
      printJson(ctx.io, { article, url: urlOf(ctx.api, article) });
    },
  },
  {
    name: "article translation set", summary: "上傳在別處（例如本機的 AI 模型）翻好的繁體中文譯文，取代文章的原文（原文不保留）",
    usage: "think article translation set <文章> --base <version> [--title <中文標題>] [--text … | --file <譯文.md> | --stdin] [--force]",
    options: {
      base: { type: "string", describe: "翻譯時讀到的原文 version（think article read 的 article.version）；文章之後被改過就是衝突、什麼都不寫" },
      title: { type: "string", describe: "中文標題；不給就沿用原文標題" },
      text: { type: "string", describe: "譯文（markdown）" },
      file: { type: "string", describe: "從 markdown 檔讀譯文" },
      stdin: { type: "boolean", describe: "從標準輸入讀譯文" },
      force: { type: "boolean", describe: "譯文少了原文的提及 [[…]] 也照樣上傳" },
    },
    examples: [
      "think article translation set <文章 id> --base 3 --title \"思考的藝術\" --file zh.md",
      "cat zh.md | think article translation set <文章 id> --base 3 --stdin",
    ],
    async run(ctx) {
      const { id } = await resolveArticle(ctx.api, arg(ctx, 0, "文章"), { inbox: true });
      const body = await textFrom(ctx, true);
      if (body === undefined || body.trim() === "") throw new CliError("沒有譯文：用 --text、--file 或 --stdin 給");
      if (str(ctx, "base") === undefined) throw new CliError(`要帶 --base <翻譯時讀到的 version>（think article read ${id} 的 article.version）`);
      const title = str(ctx, "title");
      const article = await ctx.api.uploadTranslation(id, {
        body, base: num(ctx, "base", true)!, ...(title !== undefined ? { title } : {}),
        ...(ctx.values.force === true ? { force: true } : {}),
      });
      printJson(ctx.io, { article, url: urlOf(ctx.api, article) });
    },
  },
  {
    name: "article delete", summary: "刪除文章（軟刪除）",
    usage: "think article delete <文章>", options: {}, examples: ["think article delete <文章 id>"],
    async run(ctx) {
      const a = await resolveArticle(ctx.api, arg(ctx, 0, "文章"));
      await ctx.api.deleteArticle(a.id);
      printJson(ctx.io, { deleted: a.id, title: a.title });
    },
  },
  {
    name: "file upload", summary: "上傳圖片（SVG、PNG、JPEG、WebP、GIF），印出 id 與 markdown：markdown 寫進文章就是圖片，id 給 apply 的 image 放上白板",
    usage: "think file upload <圖檔> [--title <說明>]",
    options: { title: { type: "string", describe: "圖片說明（markdown 的 alt 文字）" } },
    examples: ["think file upload chart.png --title \"成長曲線\""],
    async run(ctx) {
      const meta = await uploadFile(ctx.api, arg(ctx, 0, "圖檔"));
      const alt = (str(ctx, "title") ?? "").replace(/[[\]\n]/g, " ").trim();
      printJson(ctx.io, { id: meta.id, width: meta.width, height: meta.height, markdown: `![${alt}](/api/files/${meta.id}/display)` });
    },
  },
  {
    name: "page upload", summary: "上傳互動頁（自己包好的 HTML，例如 skill 畫的圖表或互動圖），印出 id 與 markdown：markdown 寫進文章就是互動頁，id 給 apply 的 page 放上白板",
    usage: "think page upload <HTML 檔> [--title <名稱>]",
    options: { title: { type: "string", describe: "名稱（沒給就用頁面的 <title>）" } },
    examples: ["think page upload engine.html", "think page upload chart.html --title \"每月支出\""],
    async run(ctx) {
      const file = arg(ctx, 0, "HTML 檔");
      const page = await uploadPageFile(ctx.api, file, str(ctx, "title"));
      const alt = page.title.replace(/[[\]\n]/g, " ").replace(/\s+/g, " ").trim();
      printJson(ctx.io, { id: page.id, title: page.title, bytes: page.bytes, existing: page.existing, markdown: `![${alt}](/api/pages/${page.id})` });
    },
  },
  {
    name: "library", summary: "列出素材庫（白板的 Excalidraw 素材庫）：每個素材的 id、名稱、大小、由哪些圖形組成、裡面的字、能不能放",
    usage: "think library [--query <字>]",
    options: { query: { type: "string", describe: "只列名稱或裡面的字有這段的（不分大小寫）" } },
    examples: ["think library", "think library --query k8s"],
    async run(ctx) {
      const query = str(ctx, "query") ?? "";
      printJson(ctx.io, libraryItemsOf((await ctx.api.library()).items).filter((i) => libraryItemMatches(i, query)).map(describeLibraryItem));
    },
  },
  {
    name: "feeds", summary: "列出 RSS 訂閱（收件匣裡等著的篇數、上次更新、上次的錯誤）",
    usage: "think feeds", options: {}, examples: ["think feeds"],
    async run(ctx) {
      printJson(ctx.io, (await ctx.api.listFeeds()).map((f) => ({
        id: f.id, title: f.title, url: f.url, siteUrl: f.siteUrl ?? null, unread: f.unread,
        fetchedAt: f.fetchedAt ?? null, lastError: f.lastError ?? null,
      })));
    },
  },
  {
    name: "feed add", summary: "訂閱 RSS／Atom：給網站或 feed 的網址都可以（網站會自動找它的 feed），新文章進收件匣",
    usage: "think feed add <網址>", options: {},
    examples: ["think feed add https://example.com", "think feed add https://example.com/feed.xml"],
    async run(ctx) {
      printJson(ctx.io, await ctx.api.subscribeFeed(arg(ctx, 0, "網址")));
    },
  },
  {
    name: "feed rename", summary: "改訂閱的名稱",
    usage: "think feed rename <訂閱> <新名稱>", options: {}, examples: ["think feed rename \"某某部落格\" \"某某\""],
    async run(ctx) {
      const f = await resolveFeed(ctx.api, arg(ctx, 0, "訂閱"));
      printJson(ctx.io, { feed: await ctx.api.renameFeed(f.id, arg(ctx, 1, "新名稱")) });
    },
  },
  {
    name: "feed remove", summary: "取消訂閱（收件匣裡它還沒處理的文章一起拿掉；已存的文章不受影響）",
    usage: "think feed remove <訂閱>", options: {}, examples: ["think feed remove \"某某部落格\""],
    async run(ctx) {
      const f = await resolveFeed(ctx.api, arg(ctx, 0, "訂閱"));
      await ctx.api.unsubscribeFeed(f.id);
      printJson(ctx.io, { removed: f.id, title: f.title });
    },
  },
  {
    name: "feed refresh", summary: "立刻抓新文章（不給訂閱就全部抓；伺服器本來就每 30 分鐘抓一次）",
    usage: "think feed refresh [<訂閱>]", options: {}, examples: ["think feed refresh", "think feed refresh \"某某部落格\""],
    async run(ctx) {
      const ref = ctx.positionals[0];
      printJson(ctx.io, ref ? await ctx.api.refreshFeed((await resolveFeed(ctx.api, ref)).id) : await ctx.api.refreshFeeds());
    },
  },
  {
    name: "feed import", summary: "從 OPML 檔匯入訂閱（其他 RSS 閱讀器匯出的）",
    usage: "think feed import <檔案.opml>", options: {}, examples: ["think feed import subscriptions.opml"],
    async run(ctx) {
      const path = arg(ctx, 0, "OPML 檔案");
      let opml: string;
      try { opml = readFileSync(path, "utf8"); } catch { throw new CliError(`讀不到檔案 ${path}`); }
      printJson(ctx.io, await ctx.api.importOpml(opml));
    },
  },
  {
    name: "inbox", summary: "列出收件匣（30 天內、還沒放到文件也沒略過的）：訂閱帶來的條目與送進來的文章（存網址、think inbox add），"
      + "抓了全文的帶 article（translated：翻譯過）、還剩幾天（daysLeft）",
    usage: "think inbox [--feed <訂閱>]",
    options: { feed: { type: "string", describe: "只列這個訂閱的（id、網址或名稱）" } },
    examples: ["think inbox", "think inbox --feed \"某某部落格\""],
    async run(ctx) {
      const ref = str(ctx, "feed");
      const feedId = ref ? (await resolveFeed(ctx.api, ref)).id : undefined;
      printJson(ctx.io, (await ctx.api.inbox(feedId)).map(inboxRow(ctx.api, Date.now())));
    },
  },
  {
    name: "inbox add", summary: "把任何格式的內容送進收件匣（markdown，或 --html 的一整頁 HTML，伺服器先拿掉會執行的東西）："
      + "列在 --source 的名稱下（不給是「存網址」），30 天內沒放到文件就刪掉。同一個 --key 還在收件匣時整篇取代它（例如每天的新聞）",
    usage: "think inbox add [<標題>] [--text <內文> | --file <檔案> | --stdin] [--html] [--source <名稱>] [--key <key>] [--url <來源網址>]",
    options: {
      text: { type: "string", describe: "內文" },
      file: { type: "string", describe: "從檔案讀內文（markdown，--html 時是 HTML）" },
      stdin: { type: "boolean", describe: "從標準輸入讀內文" },
      html: { type: "boolean", describe: "內文是 HTML（一整頁，可以有 <style>）；不給標題時用 HTML 的 <title> 或第一個 <h1>" },
      source: { type: "string", describe: "在收件匣側欄列在哪個名稱下（最多 60 字，例如「每日新聞」）；不給是「存網址」" },
      key: { type: "string", describe: "同一個 key 的那篇還在收件匣時取代它（例如 news:2026-11-24）；已經放到文件的不動，另外新增一篇" },
      url: { type: "string", describe: "來源網址（http 或 https）；同一個網址只存一篇" },
    },
    examples: [
      "think inbox add \"2026-11-24 日報\" --html --file news.html --source 每日新聞 --key news:2026-11-24",
      "cat notes.md | think inbox add \"讀到一半的想法\" --stdin",
    ],
    async run(ctx) {
      const html = ctx.values.html === true;
      const body = (await articleBody(ctx, html)) ?? "";
      if (!body.trim()) throw new CliError("要給內文（--text、--file 或 --stdin）");
      const title = ctx.positionals[0];
      const source = str(ctx, "source");
      const key = str(ctx, "key");
      const sourceUrl = str(ctx, "url");
      const { replaced, article } = await ctx.api.sendToInbox({
        ...(title ? { title } : {}), body, ...(html ? { format: "html" as const } : {}), ...(source ? { source } : {}),
        ...(key ? { key } : {}), ...(sourceUrl ? { sourceUrl } : {}),
      });
      printJson(ctx.io, { replaced, article, url: inboxUrl(ctx.api, article.id) });
    },
  },
  {
    name: "inbox save", summary: "抓收件匣一篇的全文（伺服器抓原文、轉成 markdown），它留在收件匣；給 --folder 就同時放到文件的那個資料夾",
    usage: "think inbox save <id> [--folder <資料夾>]",
    options: { folder: { type: "string", describe: "放到文件的哪個資料夾（id 或路徑）；不給就留在收件匣" } },
    examples: ["think inbox save <id>", "think inbox save <id> --folder \"讀書\""],
    async run(ctx) {
      const item = await resolveInboxItem(ctx.api, arg(ctx, 0, "收件匣的 id"));
      const ref = str(ctx, "folder");
      if (ref) {
        const { folder, folders } = await resolveFolder(ctx.api, ref);
        const { existing, article } = await ctx.api.keepInboxItem(item.id, folder.id);
        const f = article.folderId ? folders.find((x) => x.id === article.folderId) : undefined;
        printJson(ctx.io, { existing, article, inbox: false, folder: f ? pathOf(f, folders) : null, url: articleUrl(ctx.api, article.id) });
        return;
      }
      const read = await ctx.api.readInboxItem(item.id);
      const article = read.inDocs ? await ctx.api.getArticle(read.article.id) : await ctx.api.inboxArticle(read.article.id);
      printJson(ctx.io, { existing: read.inDocs, article, inbox: !read.inDocs, folder: null, url: urlOf(ctx.api, article) });
    },
  },
  {
    name: "inbox keep", summary: "把收件匣的一篇放到文件（資料夾，不給是未分類）：之後就能編輯、提及、畫線，不會被 30 天刪掉",
    usage: "think inbox keep <id> [--folder <資料夾>]",
    options: { folder: { type: "string", describe: "放在文件的哪個資料夾（id 或路徑）；不給就是未分類" } },
    examples: ["think inbox keep <id> --folder \"讀書\""],
    async run(ctx) {
      const id = arg(ctx, 0, "收件匣的 id");
      const ref = str(ctx, "folder");
      const resolved = ref ? await resolveFolder(ctx.api, ref) : undefined;
      const { existing, article } = await ctx.api.keepInboxItem(id, resolved?.folder.id);
      const folders = resolved?.folders ?? (article.folderId ? await ctx.api.listFolders() : []);
      const f = article.folderId ? folders.find((x) => x.id === article.folderId) : undefined;
      printJson(ctx.io, { existing, article, folder: f ? pathOf(f, folders) : null, url: articleUrl(ctx.api, article.id) });
    },
  },
  {
    name: "inbox skip", summary: "略過收件匣的一篇，或用 --feed 略過一個訂閱的全部（不存，之後也不會再出現）",
    usage: "think inbox skip (<id> | --feed <訂閱>)",
    options: { feed: { type: "string", describe: "略過這個訂閱在收件匣裡的全部（id、網址或名稱）" } },
    examples: ["think inbox skip <id>", "think inbox skip --feed \"某某部落格\""],
    async run(ctx) {
      const ref = str(ctx, "feed");
      if (ref) {
        const f = await resolveFeed(ctx.api, ref);
        printJson(ctx.io, { feed: f.title, skipped: (await ctx.api.skipFeed(f.id)).skipped });
        return;
      }
      if (!ctx.positionals[0]) throw new CliError("要給收件匣的 id，或用 --feed <訂閱> 略過一個訂閱的全部");
      const item = await resolveInboxItem(ctx.api, arg(ctx, 0, "收件匣的 id"));
      await ctx.api.skipInboxItem(item.id);
      printJson(ctx.io, { skipped: item.id, title: item.title });
    },
  },
  {
    name: "inbox unskip", summary: "把剛略過的一篇放回收件匣（略過一小時後內容已刪除，就拿不回來）",
    usage: "think inbox unskip <id>",
    options: {},
    examples: ["think inbox unskip <id>"],
    async run(ctx) {
      const id = arg(ctx, 0, "略過時用的 id");
      await ctx.api.unskipInboxItem(id);
      printJson(ctx.io, { unskipped: id });
    },
  },
  {
    name: "search", summary: "全域搜尋所有 space、卡片、文章、書與畫線（書只比對書名與作者；同網站上的搜尋）",
    usage: "think search <關鍵字> [--kind space,card,article,book,highlight] [--limit <1–100>]",
    options: {
      kind: { type: "string", describe: `只留這幾種結果，用逗號分開：${SEARCH_KINDS.join("、")}（其他種類是空陣列）` },
      limit: { type: "string", describe: "卡片、文章、書、畫線每一種最多幾筆（1–100，預設 30；space 全部列出）" },
    },
    examples: ["think search \"認知偏誤\"", "think search \"錨定效應\" --kind article,highlight --limit 50"],
    async run(ctx) {
      const q = ctx.positionals.join(" ") || arg(ctx, 0, "關鍵字");
      const kinds = searchKinds(str(ctx, "kind"));
      const limit = num(ctx, "limit");
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
        throw new CliError(`--limit 要是 1 到 100 的整數，收到「${String(ctx.values.limit)}」`);
      }
      const result = await ctx.api.search(q, limit);
      if (kinds) for (const k of SEARCH_KINDS) if (!kinds.has(k)) result[SEARCH_KEYS[k]] = [];
      printJson(ctx.io, result);
    },
  },
  {
    name: "add sticky", summary: "新增便利貼",
    usage: `think add sticky ${spaceArg} (--text <文字> | --file <檔案>) --x <x> --y <y> [--title --width --height --color --frame <框 id>]`,
    options: {
      title: { type: "string", describe: "標題（一行，粗體顯示在內文上面；提及時只顯示標題）" },
      text: { type: "string", describe: "內容" }, file: { type: "string", describe: "從檔案讀內容" },
      ...POSITION, color: { type: "string", describe: "背景色，例如 #fff3a3 #ffd6a5 #caffbf #a0c4ff #ffc6ff（框卡預設 transparent）" },
      frame: { type: "string", describe: "放進這個框（框的 id）" },
    },
    examples: ["think add sticky \"快思慢想\" --text \"系統一：快、直覺\" --x 0 --y 0"],
    async run(ctx) {
      const draft = await Draft.load(ctx.api, (await resolveSpace(ctx.api, arg(ctx, 0, " space"))).id);
      const text = await textFrom(ctx, false);
      if (text === undefined) throw new CliError("需要 --text 或 --file");
      draft.addCard("sticky", { text, title: str(ctx, "title"), x: num(ctx, "x", true)!, y: num(ctx, "y", true)!, width: num(ctx, "width"), height: num(ctx, "height"), color: str(ctx, "color"), frame: str(ctx, "frame") ?? null });
      const { revision } = await draft.save(ctx.api);
      report(ctx, draft, { ids: draft.created, revision });
    },
  },
  {
    name: "add frame", summary: "新增框（有名字的區塊，用來分類）",
    usage: `think add frame ${spaceArg} --name <名稱> --x <x> --y <y> --width <寬> --height <高>`,
    options: { name: { type: "string", describe: "框的名稱" }, ...POSITION },
    examples: ["think add frame \"快思慢想\" --name \"第一部\" --x 0 --y 0 --width 1200 --height 800"],
    async run(ctx) {
      const draft = await Draft.load(ctx.api, (await resolveSpace(ctx.api, arg(ctx, 0, " space"))).id);
      const name = str(ctx, "name");
      if (!name) throw new CliError("需要 --name");
      draft.addFrame({ name, x: num(ctx, "x", true)!, y: num(ctx, "y", true)!, width: num(ctx, "width", true)!, height: num(ctx, "height", true)! });
      const { revision } = await draft.save(ctx.api);
      report(ctx, draft, { ids: draft.created, revision });
    },
  },
  {
    name: "add image", summary: "上傳圖片（SVG、PNG、JPEG、WebP、GIF）並放進 space",
    usage: `think add image ${spaceArg} --file <圖檔> [--title <標題>] --x <x> --y <y> [--width --height --frame <框 id>]`,
    options: {
      file: { type: "string", describe: "圖片檔" }, title: { type: "string", describe: "標題（可被搜尋、提及）" },
      ...POSITION, frame: { type: "string", describe: "放進這個框（框的 id）" },
    },
    examples: ["think add image \"快思慢想\" --file diagram.svg --title \"兩個系統\" --x 0 --y 900"],
    async run(ctx) {
      const draft = await Draft.load(ctx.api, (await resolveSpace(ctx.api, arg(ctx, 0, " space"))).id);
      const file = str(ctx, "file");
      if (!file) throw new CliError("需要 --file");
      const img = await uploadImage(ctx.api, file, num(ctx, "width"), num(ctx, "height"));
      draft.addImage({ ...img, title: str(ctx, "title") ?? "", x: num(ctx, "x", true)!, y: num(ctx, "y", true)!, frame: str(ctx, "frame") ?? null });
      const { revision } = await draft.save(ctx.api);
      report(ctx, draft, { ids: draft.created, revision });
    },
  },
  {
    name: "add embed", summary: "嵌入網頁或 YouTube 影片（影片按播放才載入，網頁是可展開的連結卡）",
    usage: `think add embed ${spaceArg} --url <網址> [--title <標題>] --x <x> --y <y> [--width --height --frame <框 id>]`,
    options: {
      url: { type: "string", describe: "http(s) 網址；YouTube 影片網址會顯示成影片" },
      title: { type: "string", describe: "標題（可被搜尋、提及；沒填就顯示網域）" },
      ...POSITION, frame: { type: "string", describe: "放進這個框（框的 id）" },
    },
    examples: ["think add embed \"快思慢想\" --url https://www.youtube.com/watch?v=… --title \"作者訪談\" --x 0 --y 1200"],
    async run(ctx) {
      const draft = await Draft.load(ctx.api, (await resolveSpace(ctx.api, arg(ctx, 0, " space"))).id);
      const url = str(ctx, "url");
      if (!url) throw new CliError("需要 --url");
      draft.addEmbed({ url, title: str(ctx, "title") ?? "", x: num(ctx, "x", true)!, y: num(ctx, "y", true)!, width: num(ctx, "width"), height: num(ctx, "height"), frame: str(ctx, "frame") ?? null });
      const { revision } = await draft.save(ctx.api);
      report(ctx, draft, { ids: draft.created, revision });
    },
  },
  {
    name: "add arrow", summary: "新增箭頭，綁定在兩個元素上（元素移動時箭頭跟著走）",
    usage: `think add arrow ${spaceArg} --from <元素 id> --to <元素 id>`,
    options: { from: { type: "string", describe: "起點元素" }, to: { type: "string", describe: "終點元素" } },
    examples: ["think add arrow \"快思慢想\" --from <id> --to <id>"],
    async run(ctx) {
      const draft = await Draft.load(ctx.api, (await resolveSpace(ctx.api, arg(ctx, 0, " space"))).id);
      draft.addArrow(str(ctx, "from") ?? "", str(ctx, "to") ?? "");
      const { revision } = await draft.save(ctx.api);
      report(ctx, draft, { ids: draft.created, revision });
    },
  },
  {
    name: "update", summary: "修改元素：文字、圖形裡的字、位置、大小、顏色、便利貼、圖片或嵌入的標題、框名稱、所屬的框",
    usage: `think update ${spaceArg} <元素 id> [--text <文字> | --file <檔案>] [--label <字>] [--x --y --width --height] [--color] [--title] [--name] [--frame <框 id> | --no-frame]`,
    options: {
      text: { type: "string", describe: "便利貼或獨立文字的新內容" }, file: { type: "string", describe: "從檔案讀新內容" },
      label: { type: "string", describe: "矩形、菱形、橢圓或箭頭上的字（空字串拿掉）" },
      ...POSITION, color: { type: "string", describe: "便利貼背景色" }, title: { type: "string", describe: "便利貼、圖片或嵌入的標題（便利貼給空字串拿掉）" },
      name: { type: "string", describe: "框的名稱" }, frame: { type: "string", describe: "移進這個框" },
      "no-frame": { type: "boolean", describe: "移出所在的框" },
    },
    examples: ["think update \"快思慢想\" <id> --x 300 --y 0", "think update <space id> <id> --file revised.txt"],
    async run(ctx) {
      const draft = await Draft.load(ctx.api, (await resolveSpace(ctx.api, arg(ctx, 0, " space"))).id);
      const id = arg(ctx, 1, "元素 id");
      if (ctx.values["no-frame"] === true && ctx.values.frame !== undefined) throw new CliError("--frame 與 --no-frame 只能擇一");
      draft.update(id, {
        text: await textFrom(ctx, false), x: num(ctx, "x"), y: num(ctx, "y"), width: num(ctx, "width"), height: num(ctx, "height"),
        color: str(ctx, "color"), title: str(ctx, "title"), name: str(ctx, "name"),
        frame: ctx.values["no-frame"] === true ? null : str(ctx, "frame"), label: str(ctx, "label"),
      });
      const { revision } = await draft.save(ctx.api);
      report(ctx, draft, { ids: [id], revision });
    },
  },
  {
    name: "delete", summary: "刪除元素（軟刪除；連在上面的箭頭一起刪）",
    usage: `think delete ${spaceArg} <元素 id> [<元素 id>...]`, options: {},
    examples: ["think delete \"快思慢想\" <id> <id>"],
    async run(ctx) {
      const draft = await Draft.load(ctx.api, (await resolveSpace(ctx.api, arg(ctx, 0, " space"))).id);
      const ids = ctx.positionals.slice(1);
      if (ids.length === 0) throw new CliError("缺少要刪除的元素 id");
      for (const id of ids) draft.delete(id);
      const { revision, written } = await draft.save(ctx.api);
      report(ctx, draft, { ids, revision, written });
    },
  },
  {
    name: "card place", summary: "把既有的卡片也放進另一個 space：同一張卡，在任何一個 space 改文字或外觀，其他地方都跟著變",
    usage: "think card place <卡片 id> --space <space>",
    options: { space: { type: "string", describe: "放進這個 space（id 或完整名稱）；卡片放在現有元素的右邊，和最上面對齊" } },
    examples: ["think card place <卡片 id> --space \"原子習慣\"", "think card place <卡片 id> --space <space id>"],
    async run(ctx) {
      const from = arg(ctx, 0, "卡片 id");
      const ref = str(ctx, "space");
      if (!ref) throw new CliError("缺少 --space（要放進哪個 space）");
      const target = await resolveSpace(ctx.api, ref);
      const { element, revision } = await ctx.api.placeCard(target.id, from);
      const [found] = await ctx.api.lookup([element.id]);
      const placements = found?.status === "ok" && "placements" in found ? found.placements ?? [] : [];
      const d = element.data as { x: number; y: number; width: number; height: number };
      printJson(ctx.io, {
        id: element.id, cardId: element.cardId, space: { id: target.id, name: target.name },
        x: round(d.x), y: round(d.y), width: round(d.width), height: round(d.height), revision,
        alsoIn: placements.filter((p) => p.id !== element.id).map(placementRow), url: spaceUrl(ctx.api, target.id),
      });
    },
  },
  {
    name: "card unshare", summary: "解除共用：這個 space 的這張卡變回自己的（文字不變，之後和其他 space 各改各的）",
    usage: "think card unshare <元素 id>", options: {},
    examples: ["think card unshare <元素 id>"],
    async run(ctx) {
      const id = arg(ctx, 0, "元素 id");
      const [found] = await ctx.api.lookup([id]);
      // a deleted copy's lookup answers with a live copy standing in for it
      if (found?.status !== "ok" || found.kind === "space" || found.kind === "article" || found.kind === "book" || found.kind === "highlight" || (found.placements && !found.placements.some((p) => p.id === id))) {
        throw new CliError(`找不到元素「${id}」（不存在或已刪除；用 think read <space> 查 id）`);
      }
      if (found.kind === "quote") throw new CliError("畫線卡不能解除共用：每一張都是同一段畫線；這裡不要了就用 think delete 刪掉這張");
      if (!found.placements) throw new CliError("這張卡沒有和其他 space 共用，不用解除");
      await ctx.api.unshareCard(found.spaceId, id);
      printJson(ctx.io, { unshared: id, space: { id: found.spaceId, name: found.spaceName }, url: spaceUrl(ctx.api, found.spaceId) });
    },
  },
  {
    name: "books", summary: "列出書庫：每本書的 id、書名、作者、類型、閱讀進度，有電子書檔的帶 ebook（id、格式、讀到幾 %）",
    usage: "think books", options: {}, examples: ["think books"],
    async run(ctx) {
      const [listed, ebooks] = await Promise.all([ctx.api.listBooks(), ctx.api.listEbooks()]);
      const files = new Map(ebooks.map((e) => [e.id, e]));
      printJson(ctx.io, listed.map((b) => {
        const e = b.bookId ? files.get(b.bookId) : undefined;
        return {
          id: b.id, title: b.title, author: b.author ?? null, category: b.category ?? null, percent: b.percent, finishedMonth: b.finishedMonth ?? null,
          ebook: e ? { id: e.id, format: e.format, readTo: e.progress ? Math.round(e.progress.fraction * 100) : null, url: `${ctx.api.url}/books/${e.id}` } : null,
          url: `${ctx.api.url}/books/listed/${b.id}`,
        };
      }));
    },
  },
  {
    name: "book read", summary: "讀一本書（有電子書檔的）的內容：PDF 一頁一頁、EPUB 一章一章（帶章名）；印出 total、目錄 toc、parts 與 next（下次從哪裡讀，null 是讀完了）。給 --find 就在整本書裡找字",
    usage: "think book read <書> [--from <頁或章>] [--at <字>] [--max <字數>] [--find <字>]",
    options: {
      from: { type: "string", describe: "從第幾頁（PDF）或第幾章（EPUB）開始，預設 1" },
      at: { type: "string", describe: "從那頁或那章的第幾個字開始（接著上次的 next.at），預設 0" },
      max: { type: "string", describe: "最多幾個字（1000–60000），預設 20000" },
      find: { type: "string", describe: "在整本書裡找這段字（空白不算），只列出在第幾頁或第幾章與前後的字" },
    },
    examples: ["think book read \"原子習慣\"", "think book read <書 id> --from 3", "think book read \"原子習慣\" --find \"複利\""],
    async run(ctx) {
      const ebookId = await resolveEbook(ctx.api, arg(ctx, 0, "書（id 或完整書名）"));
      const find = str(ctx, "find");
      const answer = await ctx.api.bookText(ebookId, find !== undefined
        ? { find }
        : { from: num(ctx, "from"), at: num(ctx, "at"), max: num(ctx, "max") });
      printJson(ctx.io, { ...answer, url: `${ctx.api.url}/books/${ebookId}` });
    },
  },
  {
    name: "highlights", summary: "列出畫線：引文、顏色、出處、位置、在哪些白板、提及它的寫法（mention）；給 --book 或 --article 只列那本／篇的，不給是最近的 50 條",
    usage: "think highlights [--book <書> | --article <文章 id>]",
    options: {
      book: { type: "string", describe: "書的 id（think books 的 id 或 ebook.id）或完整書名" },
      article: { type: "string", describe: "文章的 id" },
    },
    examples: ["think highlights --book \"原子習慣\"", "think highlights"],
    async run(ctx) {
      const book = str(ctx, "book");
      const article = str(ctx, "article");
      if (book !== undefined && article !== undefined) throw new CliError("--book、--article 只能擇一");
      const doc = book !== undefined ? await resolveEbook(ctx.api, book) : article;
      printJson(ctx.io, (await ctx.api.highlights(doc)).map(highlightRow(ctx.api)));
    },
  },
  {
    name: "highlight add", summary: "畫線：在書（有電子書檔的）或文件裡的文章劃下一段字。引文要照 think book read／think article read 讀到的原文（空白不算），"
      + "伺服器找到它，畫線就畫在那個位置；找不到就不建（exit 1）。紙本書用 --source 手打出處。新增的，直接建立",
    usage: "think highlight add (--book <書> | --article <文章 id> | --source <出處>) \"<引文>\" [--color yellow|green|blue|pink] [--near <頁或章>]",
    options: {
      book: { type: "string", describe: "書的 id（think books 的 id 或 ebook.id）或完整書名" },
      article: { type: "string", describe: "文件裡的文章 id（收件匣的要先 think inbox keep）" },
      source: { type: "string", describe: "紙本書：手打的出處，例如「原子習慣 p.32」" },
      color: { type: "string", describe: "yellow（預設）、green、blue、pink" },
      near: { type: "string", describe: "同一段字出現好幾次時：第幾頁（PDF）或第幾章（EPUB）的那個" },
    },
    examples: ["think highlight add --book \"原子習慣\" \"習慣是自我提升的複利\"", "think highlight add --source \"原子習慣 p.32\" \"習慣是複利\" --color green"],
    async run(ctx) {
      const quote = arg(ctx, 0, "引文").trim();
      if (!quote) throw new CliError("引文不能是空的");
      const book = str(ctx, "book");
      const article = str(ctx, "article");
      const source = str(ctx, "source");
      if ([book, article, source].filter((x) => x !== undefined).length !== 1) throw new CliError("--book、--article、--source 要剛好給一個");
      const near = num(ctx, "near");
      if (near !== undefined && source !== undefined) throw new CliError("--near 只能和 --book、--article 一起用");
      const c = color(ctx);
      const item = source !== undefined
        ? await ctx.api.createHighlight({ quote, source, ...(c ? { color: c } : {}) })
        : await ctx.api.createHighlight({
          quote, locate: true, ...(c ? { color: c } : {}), ...(near !== undefined ? { near } : {}),
          doc: book !== undefined ? { kind: "book", id: await resolveEbook(ctx.api, book) } : { kind: "article", id: article! },
        });
      printJson(ctx.io, highlightRow(ctx.api)(item));
    },
  },
  {
    name: "highlight place", summary: "把畫線的卡放上自由白板（一條畫線在一個白板只放一張；心智圖等用提及）。改既有的白板：預設是提議，加 --yes 直接寫入",
    usage: "think highlight place <畫線 id> --space <space> [--x <x> --y <y>]",
    options: {
      space: { type: "string", describe: "放進這個白板（id 或完整名稱）" },
      x: { type: "string", describe: "左上角的 x（不給就放在現有元素的右邊）" },
      y: { type: "string", describe: "左上角的 y" },
    },
    examples: ["think highlight place <畫線 id> --space \"原子習慣\"", "think highlight place <畫線 id> --space <space id> --x 0 --y 400 --yes"],
    async run(ctx) {
      const highlightId = arg(ctx, 0, "畫線 id");
      const ref = str(ctx, "space");
      if (!ref) throw new CliError("缺少 --space（要放進哪個白板）");
      const target = await resolveSpace(ctx.api, ref);
      const draft = await Draft.load(ctx.api, target.id);
      let x = num(ctx, "x");
      let y = num(ctx, "y");
      if (x === undefined || y === undefined) {
        const bounds = spaceBounds((await ctx.api.elements(target.id)).elements) as { x: number; y: number; width: number } | null;
        x ??= bounds ? bounds.x + bounds.width + 80 : 0;
        y ??= bounds ? bounds.y : 0;
      }
      const id = await placeHighlight(ctx.api, draft, highlightId, { x: x!, y: y! });
      const { revision, written } = await draft.save(ctx.api);
      report(ctx, draft, { ids: [id], revision, written });
    },
  },
  {
    name: "apply", summary: "一次執行多個新增、修改、刪除（同一次寫入）",
    usage: `think apply ${spaceArg} <檔案.json | ->\n\n${APPLY_HELP}`, options: {},
    examples: ["think apply \"快思慢想\" plan.json", "echo '[{\"op\":\"add\",\"type\":\"sticky\",\"text\":\"甲\",\"x\":0,\"y\":0}]' | think apply <space id> -"],
    async run(ctx) {
      const draft = await Draft.load(ctx.api, (await resolveSpace(ctx.api, arg(ctx, 0, " space"))).id);
      const source = arg(ctx, 1, "操作檔（或 - 代表標準輸入）");
      let raw: string;
      try { raw = source === "-" ? await ctx.io.readStdin() : readFileSync(source, "utf8"); } catch { throw new CliError(`讀不到 ${source}`); }
      let ops: unknown;
      try { ops = JSON.parse(raw); } catch { throw new CliError("操作檔不是合法的 JSON"); }
      if (!Array.isArray(ops)) throw new CliError("操作檔要是 JSON 陣列");
      await runApply(ctx, draft, ops as Op[]);
      const { revision, written } = await draft.save(ctx.api);
      report(ctx, draft, { ids: draft.created, revision, written });
    },
  },
];
