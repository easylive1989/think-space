import { t } from "../i18n";
/** a title or a name in an EPUB's metadata (as foliate-js gives it): text, or the same in several languages, the book's own first */
export type LanguageMap = string | Record<string, string>;
/** an author: a name, or who they are ({ name, role, … }) */
export type Contributor = string | { name?: LanguageMap | null; [more: string]: unknown };

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** the text of a title or name; in the book's own language when it is given in several */
export function languageText(value: LanguageMap | null | undefined): string {
  if (!value) return "";
  if (typeof value === "string") return oneLine(value);
  const first = Object.values(value).find((v) => typeof v === "string" && oneLine(v));
  return first ? oneLine(first) : "";
}

/** the names of a book's authors, joined as Chinese lists them */
export function contributorNames(value: Contributor | Contributor[] | null | undefined): string {
  const all = value == null ? [] : Array.isArray(value) ? value : [value];
  const names = all.map((c) => (typeof c === "string" ? languageText(c) : languageText(c?.name)));
  return [...new Set(names.filter(Boolean))].join(t("ui.listSep"));
}

/** how wide a cover is drawn: plenty for the shelf (the server keeps a display and a thumb size), as a PDF's is */
const COVER_WIDTH = 600;
const COVER_MAX_HEIGHT = 1200;

/** the size to draw a cover image at: no wider than 600, no taller than 1200, never larger than it is */
export function coverSize(width: number, height: number): { width: number; height: number } | undefined {
  if (!(width > 0 && height > 0)) return undefined;
  const scale = Math.min(1, COVER_WIDTH / width, COVER_MAX_HEIGHT / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
