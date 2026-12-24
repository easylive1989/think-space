/** a book's contents as /api/books/<id>/text gives them: its parts are pages (PDF) or chapters (EPUB) */
export interface BookContents {
  title: string;
  unit: "page" | "chapter";
  total: number;
  toc: { title: string; at: number }[];
}

/** where a citation of a book points: a page or a chapter (1-based, as read_book counts them), and what to call it */
export interface BookPlace { unit: "page" | "chapter"; n: number; label: string }

/** words compared without their spaces and case */
const bare = (s: string) => s.replace(/\s+/g, "").toLowerCase();
/** 「第 3 章」 at the start of a chapter's title: its number, as written */
const CHAPTER_NO = /第([0-9０-９一二三四五六七八九十百零〇]+)[章篇]/;

/**
 * The place a citation of a book names (2026-12-19, Paul's ask): 問 AI cites a book as 「書名 · 章名」 or 「書名 p.12」.
 * A page of a PDF; else the chapter (or a PDF's part) whose title in the contents it names whole, or by its number
 * (「第 3 章」); undefined when it names none, or the book itself.
 */
export function bookPlace(name: string, book: BookContents): BookPlace | undefined {
  let said = bare(name);
  const title = bare(book.title);
  if (said.startsWith(title)) said = said.slice(title.length);
  if (book.unit === "page") {
    const page = /(?:p\.?|第)(\d+)頁?$/.exec(said);
    if (page && /^p|頁$/.test(page[0])) {
      const n = Number(page[1]);
      if (n >= 1 && n <= book.total) return { unit: "page", n, label: `p.${n}` };
      return undefined;
    }
  }
  const entries = book.toc.filter((e) => bare(e.title).length >= 2 && !title.startsWith(bare(e.title)));
  const whole = entries.filter((e) => said.includes(bare(e.title))).sort((a, b) => bare(b.title).length - bare(a.title).length)[0];
  const numbered = whole ? undefined : ((no) => no && entries.find((e) => CHAPTER_NO.exec(bare(e.title))?.[1] === no[1] && bare(e.title).startsWith(no[0])))(CHAPTER_NO.exec(said));
  const found = whole ?? (numbered || undefined);
  if (!found || found.at < 1 || found.at > book.total) return undefined;
  return { unit: book.unit, n: found.at, label: found.title };
}
