import { SPACE_KIND_NAMES, safeMentionLabel, shiftDay, taipeiDayOf, type SpaceKind } from "@think/shared";
import { literalSpeech } from "./transcript";

/**
 * 每日回顧 (2026-12-11, Paul): every morning an article in the inbox lists what the owner opened the day before (Taipei
 * days), with the highlights made and the notes written that day. Only what this module says is in it.
 */

/** the inbox name the reviews come in under */
export const REVIEW_SOURCE = "每日回顧";
/** the hour (Taipei) yesterday's review is made from */
const REVIEW_HOUR = 5;
/** highlights listed in one review; the rest are counted */
const REVIEW_HIGHLIGHTS_MAX = 50;
/** days of opened things kept, after which they are forgotten */
export const VIEWS_KEPT_DAYS = 60;
/** an inbox article's key: one review a day, replaced (not doubled) while it is still in the inbox */
export const reviewKey = (day: string) => `daily-review:${day}`;

/** what can be opened and so remembered */
export type ViewKind = "article" | "book" | "space";

type ArticlePlace =
  | { kind: "inbox"; skipped: boolean; daysLeft: number }
  /** kept: it was in the inbox when it was opened, and is in 文件 now. folderPath "": 未分類 */
  | { kind: "docs"; folderPath: string; kept: boolean }
  /** read in the inbox, and deleted since: an hour after it was skipped, or after its thirty days. url: its page's */
  | { kind: "gone"; skipped: boolean; url?: string };

export interface DayActivity {
  day: string;
  /** articles opened that day (文件 or the inbox), first opened first; where each is now */
  articles: { id: string; title: string; place: ArticlePlace }[];
  /** e-books opened, how far in now and when first opened that day (whole percents) */
  books: { id: string; title: string; percent?: number; fromPercent?: number }[];
  spaces: { id: string; name: string; kind?: SpaceKind }[];
  /** highlights made that day, as they read in a mention */
  highlights: { id: string; quote: string; label: string }[];
  /** notes (文件's articles with no address) made or changed that day */
  notes: { id: string; title: string; made: boolean }[];
}

export const emptyActivity = (day: string): DayActivity => ({ day, articles: [], books: [], spaces: [], highlights: [], notes: [] });

export const isEmptyActivity = (a: DayActivity) =>
  a.articles.length + a.books.length + a.spaces.length + a.highlights.length + a.notes.length === 0;

/** whether reviews are made, and at which whole hour (Taipei) of each day; the owner's choice, on every device */
export interface ReviewSettings {
  enabled: boolean;
  hour: number;
  /** 和 AI 一起回顧 (2026-12-23): opening the site asks whether to review the day with the AI */
  invite: boolean;
}
/** what the day and the hour go by */
export type ReviewTime = Pick<ReviewSettings, "enabled" | "hour">;
export const DEFAULT_REVIEW_SETTINGS: ReviewSettings = { enabled: true, hour: REVIEW_HOUR, invite: true };
/** made at this hour or later, a review is of that same day (up to the hour); before it, of the day before */
export const REVIEW_NOON = 12;
export const isReviewHour = (h: unknown): h is number => Number.isInteger(h) && (h as number) >= 0 && (h as number) <= 23;
/** an evening hour moves where a review's day starts: what was opened after it goes into the next day's review */
const startShiftMs = (s: ReviewTime) => (s.hour >= REVIEW_NOON ? (24 - s.hour) * 3_600_000 : 0);

/** the review day a moment counts for: its Taipei day, or, with an evening hour, the next one once past the hour */
export const reviewDayOf = (at: number, s: ReviewTime = DEFAULT_REVIEW_SETTINGS) => taipeiDayOf(at + startShiftMs(s));

/** a review day as [its first moment, the next one's first moment): Taipei's day, or from the hour of the day before */
export function dayBounds(day: string, s: ReviewTime = DEFAULT_REVIEW_SETTINGS): [number, number] {
  const start = Date.parse(`${day}T00:00:00+08:00`) - startShiftMs(s);
  return [start, start + 86_400_000];
}

/**
 * the day whose review is to be made now, unless it has been: the latest time the hour came round, and of that
 * day (an evening hour) or the day before (a morning one). undefined: none, or reviews are off
 */
export function reviewDue(now: number, made: (day: string) => boolean, s: ReviewTime = DEFAULT_REVIEW_SETTINGS): string | undefined {
  if (!s.enabled) return undefined;
  const hour = new Date(now + 8 * 3600_000).getUTCHours();
  const today = taipeiDayOf(now);
  const ran = hour >= s.hour ? today : shiftDay(today, -1);
  const day = s.hour >= REVIEW_NOON ? ran : shiftDay(ran, -1);
  return made(day) ? undefined : day;
}

const WEEKDAYS = "日一二三四五六";

/** 12/10（四）的回顧 */
export function reviewTitle(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WEEKDAYS[d.getUTCDay()]}）的回顧`;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const mention = (id: string, label: string) => `[[${id}|${safeMentionLabel(oneLine(label))}]]`;
/** a title as a link's words: markdown's own characters as themselves */
const linkWords = (s: string) => literalSpeech(oneLine(s));
/** a line of a quote as itself: what would start a heading, a list or a quote at the line's start escaped too */
const quoteLine = (line: string) => literalSpeech(line).replace(/^(\s*)([#>+-]|\d+\.)/, "$1\\$2");

/** a web page's address as a link's target, or undefined for what is not one; markdown's parentheses encoded */
function pageLink(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
    return u.href.replace(/\(/g, "%28").replace(/\)/g, "%29");
  } catch {
    return undefined;
  }
}

/** an article read in the inbox: open there while it still is, else at its page (if it has one) */
function inboxLine({ id, title, place }: DayActivity["articles"][number]): string {
  if (place.kind === "inbox") {
    const state = place.skipped ? "{{gray|已略過}}" : `{{orange|還在收件匣，還剩 ${place.daysLeft} 天}}`;
    return `- [${linkWords(title)}](/inbox/read/${encodeURIComponent(id)}) · ${state}`;
  }
  if (place.kind !== "gone") throw new Error("not read in the inbox");
  const link = pageLink(place.url);
  const words = link ? `[${linkWords(title)}](${link})` : linkWords(title);
  return `- ${words} · ${place.skipped ? "{{gray|已略過}}" : "{{gray|已離開收件匣}}"}`;
}

function articleLine({ id, title, place }: DayActivity["articles"][number]): string {
  if (place.kind !== "docs") throw new Error("not in 文件");
  const where = `文件 › ${place.folderPath || "未分類"}`;
  return `- ${mention(id, title)} · ${where}${place.kept ? " {{green|已放到文件}}" : ""}`;
}

function bookLine({ id, title, percent, fromPercent }: DayActivity["books"][number]): string {
  if (percent === undefined) return `- ${mention(id, title)}`;
  const from = fromPercent !== undefined && fromPercent !== percent ? `（這天從 ${fromPercent}% 開始）` : "";
  return `- ${mention(id, title)} · 讀到 ${percent}%${from}`;
}

/** the opening line: 讀了 4 篇文章、1 本書，開了 2 個白板，畫了 5 條線，寫了 1 篇筆記。 */
function summaryOf(a: DayActivity): string {
  const read = [
    a.articles.length ? `${a.articles.length} 篇文章` : "",
    a.books.length ? `${a.books.length} 本書` : "",
  ].filter(Boolean);
  const parts = [
    read.length ? `讀了 ${read.join("、")}` : "",
    a.spaces.length ? `開了 ${a.spaces.length} 個白板` : "",
    a.highlights.length ? `畫了 ${a.highlights.length} 條線` : "",
    a.notes.length ? `寫了 ${a.notes.length} 篇筆記` : "",
  ].filter(Boolean);
  return `${parts.join("，")}。`;
}

/** the review's body (markdown). Each part only when the day had some */
export function reviewMarkdown(a: DayActivity): string {
  const parts = [summaryOf(a)];
  const section = (name: string, count: number, lines: string[]) => {
    if (count > 0) parts.push(`## ${name}（${count}）\n\n${lines.join("\n")}`);
  };
  const inDocs = a.articles.filter((x) => x.place.kind === "docs");
  const inInbox = a.articles.filter((x) => x.place.kind !== "docs");
  section("讀過的文章", inDocs.length, inDocs.map(articleLine));
  section("收件匣讀過的", inInbox.length, inInbox.map(inboxLine));
  section("書", a.books.length, a.books.map(bookLine));
  section("白板", a.spaces.length, a.spaces.map((s) => `- ${mention(s.id, s.name)} · ${SPACE_KIND_NAMES[s.kind ?? "free"]}`));
  const shown = a.highlights.slice(0, REVIEW_HIGHLIGHTS_MAX);
  const more = a.highlights.length - shown.length;
  section("畫線", a.highlights.length, [
    shown.map((h) => {
      const lines = h.quote.trim().split(/\n+/).map((l) => `> ${quoteLine(l.trim())}`);
      return `${lines.join("\n")}\n\n— ${mention(h.id, h.label)}`;
    }).join("\n\n"),
    ...(more > 0 ? [`\n…還有 ${more} 條`] : []),
  ]);
  section("寫過的筆記", a.notes.length, a.notes.map((n) => `- ${mention(n.id, n.title)} · ${n.made ? "新增" : "修改"}`));
  return `${parts.join("\n\n")}\n`;
}
