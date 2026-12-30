import {
  BACKGROUND_RE, COLOR_RE, LOOP_KIND_NAMES, loopDiagramOf, loopItemsOf, loopMermaid,
  cardTitle, loopsOf, MENTION_RE, mentionsAsNames, mindMermaid, signWords,
  mindNodesOf, mindOutline, mindTree, taipeiDayOf,
  type ArticleRecord, type ElementInput, type FeedGroupRecord, type FeedRecord, type HighlightColor, type HighlightRecord, type TodoRecord, type TodoState,
} from "@think/shared";

/**
 * 匯出所有資料 (2026-11-18): what goes into the zip, in files other tools open (markdown, Excalidraw, OPML). Pure
 * rules: where each thing is put, and what it says. The service reads, the zip writer packs.
 */

const NAME_MAX = 80;
/** a file name's bytes on most file systems are at most 255: room left for " (12)" and the extension */
const NAME_MAX_BYTES = 200;
const bytes = (text: string) => new TextEncoder().encode(text).length;
const UNTITLED = "未命名";
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/**
 * a name a file or folder may have on any system: no path separators, no control characters, at most 80 characters
 * and 200 bytes of UTF-8
 */
export function safeName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = name.replace(/[/\\:*?"<>|\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "");
  const chars = [...cleaned].slice(0, NAME_MAX);
  while (chars.length && bytes(chars.join("")) > NAME_MAX_BYTES) chars.pop();
  const cut = chars.join("").replace(/[\s.]+$/, "");
  if (!cut) return UNTITLED;
  return RESERVED.test(cut) ? `${cut}_` : cut;
}

/** the paths taken in the zip so far; a name taken in a folder (any case) gets " (2)", " (3)"… */
export class PathBook {
  private readonly taken = new Set<string>();

  take(dir: string, name: string, ext: string): string {
    const base = safeName(name);
    for (let n = 1; ; n++) {
      const path = `${dir}/${n === 1 ? base : `${base} (${n})`}${ext}`;
      const key = path.toLowerCase();
      if (!this.taken.has(key)) {
        this.taken.add(key);
        return path;
      }
    }
  }
}

/** a link from the file at `from` to the file at `to` (both zip paths), its parts encoded where markdown needs it */
export function relativePath(from: string, to: string): string {
  const fromDir = from.split("/").slice(0, -1);
  const target = to.split("/");
  let same = 0;
  while (same < fromDir.length && same < target.length - 1 && fromDir[same] === target[same]) same++;
  const parts = [...fromDir.slice(same).map(() => ".."), ...target.slice(same)];
  return parts.map((p) => (p === ".." ? p : p.replace(/[ ()<>#%?[\]]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`))).join("/");
}

/** where an article's images, videos and 互動頁, and the articles and spaces it mentions, are in the zip */
export interface ExportLinks {
  /** undefined: not in the zip */
  files(kind: "image" | "video" | "page", id: string): string | undefined;
  /** an article's or space's file; undefined for anything else (a card, a book, a highlight, one deleted) */
  docs(id: string): string | undefined;
}

const yaml = (value: string) => JSON.stringify(value);
const iso = (ms: number) => new Date(ms).toISOString();
/** the site's own file addresses, where an address starts (a link, an image, an HTML attribute); not another site's */
const FILE_SRC = /([("'=\s]|^)\/api\/files\/([A-Za-z0-9_-]+)\/(?:display|thumb)/g;
const VIDEO_SRC = /([("'=\s]|^)\/api\/videos\/([A-Za-z0-9_-]+)/g;
/** a 互動頁 in a markdown article, written as a picture: `![名稱](/api/pages/<id>)`, maybe with a title */
const PAGE_PICTURE = /!\[((?:\\.|[^\]\\])*)\]\(\/api\/pages\/([A-Za-z0-9_-]+)(?:\s+"[^"]*")?\)/g;

/**
 * a markdown article as a file: front matter of what it knows, then its body with images, videos and mentions
 * pointing into the zip; mentions of anything else, and coloured text, keep their words
 */
export function articleMarkdown(article: ArticleRecord, path: string, links: ExportLinks): string {
  const front = [
    `title: ${yaml(article.title)}`,
    `id: ${yaml(article.id)}`,
    article.sourceUrl ? `source: ${yaml(article.sourceUrl)}` : undefined,
    article.audioUrl ? `audio: ${yaml(article.audioUrl)}` : undefined,
    `created: ${yaml(iso(article.createdAt))}`,
    `updated: ${yaml(iso(article.updatedAt))}`,
    article.publishedOn ? `published: ${yaml(article.publishedOn)}` : undefined,
    article.summary ? `summary: ${yaml(article.summary)}` : undefined,
  ].filter((line) => line !== undefined);
  return `---\n${front.join("\n")}\n---\n\n${exportBody(article.body, path, links).replace(/\n*$/, "\n")}`;
}

/** an HTML article's images and videos pointing into the zip; the rest as it is */
export function withExportedFiles(body: string, path: string, links: ExportLinks): string {
  const file = (kind: "image" | "video") => (whole: string, before: string, id: string) => {
    const to = links.files(kind, id);
    return to ? `${before}${relativePath(path, to)}` : whole;
  };
  return body.replace(FILE_SRC, file("image")).replace(VIDEO_SRC, file("video"));
}

/** a file's name without its folders and its extension */
const fileStem = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");

function exportBody(body: string, path: string, links: ExportLinks): string {
  // a page is no picture anywhere else: a link to its file
  const pages = body.replace(PAGE_PICTURE, (whole, label: string, id: string) => {
    const to = links.files("page", id);
    return to ? `[${label}](${relativePath(path, to)})` : whole;
  });
  return withExportedFiles(pages, path, links)
    .replace(MENTION_RE, (_, id: string, label: string) => {
      const to = links.docs(id);
      // a mention with no name of its own (an embedded board's, 白板卡's) is named by its file
      const name = label || (to ? fileStem(to) : "");
      return to ? `[${name.replace(/[[\]]/g, "\\$&")}](${relativePath(path, to)})` : label;
    })
    // a background (文字底色) as the ==highlight== other markdown apps read; colors as their words
    .replace(BACKGROUND_RE, (_, _color: string, inner: string) => `==${inner}==`)
    .replace(COLOR_RE, (_, _color: string, inner: string) => inner)
    .replace(/([[{])​(?=[[{])/g, "$1").replace(/=​(?==\{)/g, "=");
}

/** a zero-width space keeps [[…]], {{…}} and =={…} typed as words from being read as markup (literalText): not in a file */
const asTyped = (text: string) => text.replace(/([[{])\u200b(?=[[{])/g, "$1").replace(/=\u200b(?==\{)/g, "=");

/** a node's words in markdown: what markdown would read as markup escaped, a mention of an article or a space a link into the zip */
function nodeMarkdown(text: string, path: string, links: ExportLinks): string {
  const escape = (words: string) => asTyped(words).replace(/[\\`*_[\]<>#]/g, "\\$&");
  let out = "";
  let at = 0;
  for (const m of text.matchAll(MENTION_RE)) {
    out += escape(text.slice(at, m.index));
    const to = links.docs(m[1]!);
    out += to ? `[${m[2]!.replace(/[[\]]/g, "\\$&")}](${relativePath(path, to)})` : escape(m[2]!);
    at = m.index! + m[0].length;
  }
  return out + escape(text.slice(at));
}

/**
 * A mind map as a file (白板/<名稱>.md): its name, a Mermaid mindmap (GitHub and Obsidian draw it; mentions by their
 * names), then the map as an outline, mentions of articles and spaces leading to them in the zip
 */
export function mindMapMarkdown(name: string, elements: readonly Pick<ElementInput, "id" | "kind" | "text" | "data">[], path: string, links: ExportLinks): string {
  const tree = mindTree(mindNodesOf(elements));
  const title = `# ${name.replace(/\n/g, " ")}\n`;
  if (!tree) return title;
  const mermaid = mindMermaid(tree, { text: (n) => asTyped(mentionsAsNames(n.text)) });
  return `${title}\n\`\`\`mermaid\n${mermaid}\`\`\`\n\n${mindOutline(tree, { text: (n) => nodeMarkdown(n.text, path, links) })}`;
}

/**
 * A causal loop diagram as a file (白板/<名稱>.md): its name, a Mermaid flowchart (each link's + or −, and 延遲;
 * mentions by their names), its loops as found (「R1 增強 成長引擎：閱讀量 → 想法 → 閱讀量」), then its variables in
 * the order made, each with the links out of it (`+ → 想法`); mentions of articles and spaces lead to them in the zip.
 */
export function loopDiagramMarkdown(name: string, elements: readonly Pick<ElementInput, "id" | "kind" | "text" | "data">[], path: string, links: ExportLinks): string {
  const d = loopDiagramOf(loopItemsOf(elements));
  const title = `# ${name.replace(/\n/g, " ")}\n`;
  if (d.nodes.length === 0) return title;
  const mermaid = loopMermaid(d, { text: (n) => asTyped(mentionsAsNames(n.text)) });
  const words = (text: string) => (text.trim() ? nodeMarkdown(text.trim(), path, links) : "（空白）");
  const firstLine = (id: string) => words(d.byId.get(id)!.text.trim().split("\n")[0] ?? "");
  const found = loopsOf(d);
  const notes = d.chart?.data.loops ?? {};
  const loops = found.loops.map((l) => {
    const named = notes[l.key]?.name;
    return `- ${l.label} ${LOOP_KIND_NAMES[l.kind]}${named ? ` ${named.replace(/[\\`*_[\]<>#]/g, "\\$&")}` : ""}：${[...l.nodes, l.nodes[0]!].map(firstLine).join(" → ")}\n`;
  });
  if (found.more) loops.push(`- 還有更多迴路，只列出前 ${found.loops.length} 個\n`);
  const variables = d.nodes.map((n) => {
    const [first = "", ...more] = words(n.text).split("\n");
    const outs = (d.outOf.get(n.id) ?? []).map((l) => `  - ${signWords(l)} → ${firstLine(l.data.to)}\n`);
    return `- ${first}\n${more.map((m) => `  ${m}`.trimEnd() + "\n").join("")}${outs.join("")}`;
  });
  const loopList = loops.length ? `\n## 迴路\n\n${loops.join("")}` : "";
  return `${title}\n\`\`\`mermaid\n${mermaid}\`\`\`\n${loopList}\n## 變數\n\n${variables.join("")}`;
}

const COLOR_NAMES: Record<HighlightColor, string> = { yellow: "黃", green: "綠", blue: "藍", pink: "粉紅" };

/**
 * the cards in no board (made from an article's [[, 2026-12-10) as one file (卡片/沒放進白板.md): each its title as
 * a heading (none: 「卡片」), then its text; mentions of articles and spaces lead to them in the zip
 */
export function looseCardsMarkdown(cards: readonly Pick<ElementInput, "kind" | "text" | "data">[], path: string, links: ExportLinks): string {
  const parts = cards.map((c) => {
    const title = cardTitle(c);
    return `## ${title ? inlineText(title) : "卡片"}\n\n${nodeMarkdown(c.text, path, links)}\n`;
  });
  return `# 沒放進白板的卡片\n\n${parts.join("\n")}`;
}

/** a book's, an article's (or the hand-typed ones') highlights: each a quote, then its colour, where and day */
export function highlightsMarkdown(title: string, highlights: readonly HighlightRecord[]): string {
  const parts = highlights.map((h) => {
    const quote = h.quote.split("\n").map((line) => `> ${line}`).join("\n");
    const facts = [COLOR_NAMES[h.color], h.source, h.where || undefined, taipeiDayOf(h.createdAt)].filter(Boolean).join(" · ");
    return `${quote}\n\n${facts}\n`;
  });
  return `# ${title}\n\n${parts.join("\n")}`;
}

const xml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** words shown as they are in markdown */
const inlineText = (text: string) => text.replace(/[\\`*_[\]<>#]/g, "\\$&");

/** 待辦 as a task list (Obsidian and others tick it): what is to be done, then what was done, then what was dropped */
export function todosMarkdown(todos: readonly TodoRecord[]): string {
  const of = (state: TodoState) => todos.filter((t) => t.state === state);
  const line = (t: TodoRecord) => `- [${t.state === "done" ? "x" : " "}] ${inlineText(t.text)}${t.state === "done" && t.result ? `\n  - ${inlineText(t.result)}` : ""}`;
  // one dropped is no task any more: without a box
  const dropped = of("dropped").map((t) => `- ${inlineText(t.text)}`);
  const parts = [["要做的", of("open").map(line)], ["做完了", of("done").map(line)], ["不做了", dropped]] as const;
  return `# 待辦\n${parts.filter(([, l]) => l.length).map(([head, l]) => `\n## ${head}\n\n${l.join("\n")}\n`).join("")}`;
}

/** the subscriptions as OPML 2.0, which every feed reader imports; a group is an outline holding its feeds */
export function feedsOpml(feeds: readonly FeedRecord[], groups: readonly FeedGroupRecord[], now: number): string {
  const line = (f: FeedRecord, indent: string) =>
    `${indent}<outline type="rss" text="${xml(f.title)}" title="${xml(f.title)}" xmlUrl="${xml(f.url)}"${f.siteUrl ? ` htmlUrl="${xml(f.siteUrl)}"` : ""}/>`;
  const known = new Set(groups.map((g) => g.id));
  const body = [
    ...groups.map((g) => {
      const inside = feeds.filter((f) => f.groupId === g.id).map((f) => line(f, "      "));
      return `    <outline text="${xml(g.name)}" title="${xml(g.name)}">\n${inside.join("\n")}${inside.length ? "\n" : ""}    </outline>`;
    }),
    ...feeds.filter((f) => !f.groupId || !known.has(f.groupId)).map((f) => line(f, "    ")),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>Think Space 的訂閱</title>
    <dateCreated>${new Date(now).toUTCString()}</dateCreated>
  </head>
  <body>
${body.join("\n")}
  </body>
</opml>
`;
}

/** the zip's name: the day it was made, in Taipei */
export const exportFileName = (now: number) => `think-space-${taipeiDayOf(now)}.zip`;

/** what the zip holds, and the files that could not be put in it */
export function readme(now: number, missing: readonly string[]): string {
  const text = `# Think Space 匯出的資料

匯出時間：${new Date(now).toISOString()}

- \`文章/\`：文章與筆記，照閱讀區的資料夾放。markdown 的文章是 \`.md\`（開頭是標題、來源等資料），HTML 文章是 \`.html\`。Obsidian 等工具可以直接打開這個資料夾。
- \`白板/\`：每個白板一個 \`.excalidraw\` 檔，可以在 https://excalidraw.com 或 Obsidian 的 Excalidraw 外掛打開。便利貼、畫線卡、嵌入與白板卡換成了方塊加文字。
- \`畫線/\`：一本書或一篇文章的畫線一個檔案；手動打的畫線在「手動畫線.md」。
- \`書/\`：\`books.json\` 是書庫裡每本書的資訊；電子書檔（PDF、EPUB）也在這裡。
- \`待辦.md\`：待辦清單，做完的打勾。
- \`訂閱/feeds.opml\`：RSS 訂閱，可以匯入任何 RSS 閱讀器。
- \`素材庫/library.excalidrawlib\`：Excalidraw 的素材庫。
- \`檔案/\`：文章與白板用到的圖片、影片，以及封面。
- \`data.json\`：所有資料的原始內容（白板的元素、文章、畫線、書、訂閱、待辦、收件匣），要搬到別的工具時可以用。
`;
  return missing.length ? `${text}\n## 沒有匯出的檔案\n\n${missing.map((m) => `- ${m}`).join("\n")}\n` : text;
}
