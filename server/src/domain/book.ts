import type { BookEdit, BookRecord } from "@think/shared";

/**
 * A book on the shelf without a file (部落格搬家 Task 4): read on paper or elsewhere, shown on the blog's 書架. Every
 * change names the version it was based on.
 */
export type Book = BookRecord;

export interface NewBook { title: string; author?: string; category?: string }

const TITLE_MAX = 200;
const FIELD_MAX = 200;
const UNTITLED = "未命名";

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const cut = (s: string, max: number) => Array.from(s).slice(0, max).join("");
const field = (s: string | null | undefined, max = FIELD_MAX) => {
  const v = s == null ? "" : cut(oneLine(s), max);
  return v || undefined;
};

/** YYYY-MM, a real month */
export const isMonth = (s: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

export function newBook(id: string, input: NewBook, now: number): Book {
  const author = field(input.author);
  const category = field(input.category);
  return {
    id, title: field(input.title, TITLE_MAX) ?? UNTITLED, ...(author ? { author } : {}), ...(category ? { category } : {}),
    percent: 0, version: 1, createdAt: now, updatedAt: now,
  };
}

export type BookSaveResult = { ok: true; book: Book } | { ok: false; conflict: { version: number } };

/** the caller checks finishedMonth (isMonth) and that the notes article is there */
export function editBook(current: Book, edit: BookEdit, base: number, now: number): BookSaveResult {
  if (base !== current.version) return { ok: false, conflict: { version: current.version } };
  const next: Book = { ...current };
  const put = <K extends keyof Book>(key: K, value: Book[K] | undefined) => {
    if (value === undefined) delete next[key];
    else next[key] = value;
  };
  if (edit.title !== undefined) put("title", field(edit.title, TITLE_MAX) ?? current.title);
  if (edit.author !== undefined) put("author", field(edit.author));
  if (edit.category !== undefined) put("category", field(edit.category));
  if (edit.percent !== undefined) put("percent", Math.max(0, Math.min(100, Math.round(edit.percent))));
  if (edit.finishedMonth !== undefined) put("finishedMonth", edit.finishedMonth ?? undefined);
  if (edit.notesArticleId !== undefined) put("notesArticleId", edit.notesArticleId ?? undefined);
  return { ok: true, book: { ...next, version: current.version + 1, updatedAt: now } };
}

/** a cover image, or none; not an edit (its version stays), though it was changed */
export function setBookCover(current: Book, coverFileId: string | undefined, now: number): Book {
  const { coverFileId: _, ...rest } = current;
  return { ...rest, ...(coverFileId ? { coverFileId } : {}), updatedAt: now };
}

/** its file is that e-book's (undefined: none); not an edit, like its cover */
export function attachEbook(current: Book, bookId: string | undefined, now: number): Book {
  const { bookId: _, ...rest } = current;
  return { ...rest, ...(bookId ? { bookId } : {}), updatedAt: now };
}
