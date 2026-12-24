import type { EbookLocator, EbookRecord } from "@think/shared";
import type { TocItem } from "./reader-types";
import { t } from "../i18n";

/** where an EPUB opens: at a passage asked for, else where it was left; undefined: at the start of its text */
export function startCfi(book: Pick<EbookRecord, "progress">, passage?: EbookLocator): string | undefined {
  if (passage?.kind === "epub") return passage.cfi;
  const left = book.progress?.locator;
  return left?.kind === "epub" ? left.cfi : undefined;
}

interface EpubTocEntry { label?: string; href?: string; subitems?: EpubTocEntry[] | null }

/** the book's own table of contents; an entry's target is its href in the book */
export function epubToc(items: EpubTocEntry[]): TocItem[] {
  return items.map((i) => ({
    label: (i.label ?? "").replace(/\s+/g, " ").trim() || t("books.noTitle"),
    target: i.href ?? null,
    children: epubToc(i.subitems ?? []),
  }));
}

/** which third of the page a tap is in: the sides turn the page, the middle shows or hides the bar */
export function tapSide(x: number, left: number, width: number): "left" | "middle" | "right" {
  const at = (x - left) / width;
  return at < 1 / 3 ? "left" : at > 2 / 3 ? "right" : "middle";
}

/** a wheel's (or trackpad's) move: when it last made an event, and whether it has turned a page yet */
export interface WheelState { at: number; turned: boolean }
/** a pause this long between events ends a move */
const WHEEL_PAUSE_MS = 250;
/** a move turns the page once it has gone this far in one event */
const WHEEL_MIN = 20;

/**
 * One wheel event. A trackpad's swipe makes many events (and keeps making them as it coasts): one move turns one page,
 * down or up to the next or previous, sideways to that side.
 */
export function wheelTurn(state: WheelState, dx: number, dy: number, at: number): { turn: "next" | "prev" | "left" | "right" | null; state: WheelState } {
  const turned = at - state.at > WHEEL_PAUSE_MS ? false : state.turned;
  const sideways = Math.abs(dx) > Math.abs(dy);
  const d = sideways ? dx : dy;
  if (turned || Math.abs(d) < WHEEL_MIN) return { turn: null, state: { at, turned } };
  const turn = sideways ? (d > 0 ? "right" : "left") : d > 0 ? "next" : "prev";
  return { turn, state: { at, turned: true } };
}

/** the first match at or after where the reader is (-1 when all are before it); with nowhere, the first */
export function firstMatchFrom(matches: string[], at: string | undefined, compare: (a: string, b: string) => number): number {
  if (at === undefined) return matches.length ? 0 : -1;
  return matches.findIndex((m) => compare(m, at) >= 0);
}

/** the next (or previous) match, round from the last to the first; -1 when there are none */
export function stepMatch(current: number, total: number, previous: boolean): number {
  if (total === 0) return -1;
  if (current < 0) return previous ? total - 1 : 0;
  return (current + (previous ? total - 1 : 1)) % total;
}

const IS_CFI = /^epubcfi\(.+\)$/;

/**
 * Whether a page (its visible range's CFI) shows where a passage (a CFI, of a range or a point) starts. foliate-js's
 * compare and collapse come in, so that this file stays without it.
 */
export function pageShows(
  page: string,
  cfi: string,
  cfis: { compare(a: string, b: string): number; collapse(cfi: string, toEnd?: boolean): string },
): boolean {
  if (!IS_CFI.test(page) || !IS_CFI.test(cfi)) return false;
  try {
    const start = cfis.collapse(cfi);
    return cfis.compare(cfis.collapse(page), start) <= 0 && cfis.compare(start, cfis.collapse(page, true)) <= 0;
  } catch {
    return false;
  }
}

/**
 * The page of the chapter in view, of how many, from foliate-js's paginator: its pages are screens (two columns on a
 * wide one), with a blank one before the chapter's text and one after. Undefined while the chapter is not laid out.
 * It changes with the text's size and the screen, as the pages do.
 */
export function chapterPage(page: number, pages: number): { current: number; total: number } | undefined {
  const total = pages - 2;
  if (!Number.isFinite(page) || !Number.isFinite(total) || total < 1) return undefined;
  return { current: Math.min(Math.max(Math.floor(page), 1), total), total };
}

/** the page the bar shows: the chapter's ("本章 3／12"); undefined while it is not laid out */
export function pageLabel(page: number, pages: number): string | undefined {
  const here = chapterPage(page, pages);
  return here ? t("books.chapterPage", { current: here.current, total: here.total }) : undefined;
}
