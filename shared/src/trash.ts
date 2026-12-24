/** The trash (垃圾桶, docs/superpowers/specs/2026-12-03-trash-design.md): deleted articles and spaces, kept 30 days */
import type { SpaceKind } from "./model";

/** how long something deleted stays in the trash before it is gone for good */
export const TRASH_DAYS = 30;
const DAY = 24 * 3600_000;

/** when something deleted at `deletedAt` is gone for good */
export const trashExpiresAt = (deletedAt: number) => deletedAt + TRASH_DAYS * DAY;

/** whole days left before it is gone (1 on its last day, 0 once due) */
export const trashDaysLeft = (expiresAt: number, now: number) => Math.max(0, Math.ceil((expiresAt - now) / DAY));

export interface TrashItem {
  /** image, video: one nothing uses (docs/superpowers/specs/2026-12-19-unused-images-design.md), never restored */
  kind: "article" | "space" | "image" | "video";
  id: string;
  /** an image's or video's is empty: the page names it */
  title: string;
  /** a space's kind (its absence: 自由白板) */
  boardKind?: SpaceKind;
  /** where it was: the article's folder path, the space's group; absent: 未分類 / no group */
  place?: string;
  /** the folder or group it was in is deleted too: restored, it goes to 未分類 / no group */
  placeGone?: true;
  /** for an image or video, when it was found unused */
  deletedAt: number;
  expiresAt: number;
  /** an image's or video's size on disk */
  bytes?: number;
  /** an image's */
  width?: number;
  height?: number;
  /** a video's: mp4, webm */
  format?: string;
}

/** GET /api/trash: newest deleted first; bytes: about how much it holds (its words, and the files only it uses) */
export interface TrashView {
  items: TrashItem[];
  bytes: number;
  days: number;
}

/** what the owner gets for an article or space in the trash where it would open it (a 404 with this) */
export interface TrashedNotice {
  kind: "article" | "space";
  deletedAt: number;
  expiresAt: number;
}
