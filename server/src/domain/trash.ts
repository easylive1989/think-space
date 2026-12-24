/**
 * The trash (垃圾桶, docs/superpowers/specs/2026-12-03-trash-design.md): a deleted article or space stays 30 days, then
 * goes for good with the files only it used.
 */
import { TRASH_DAYS } from "@think/shared";

const DAY = 24 * 3600_000;

/** deleted before this, it is due to go for good */
export const trashDueBefore = (now: number) => now - TRASH_DAYS * DAY;

/** a stored file's id: an image's (16 random bytes, base64url), or a video's or 互動頁's (a UUID) */
const TOKEN = /[A-Za-z0-9_-]+/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FILE_ID = /^[A-Za-z0-9_-]{22}$/;

/**
 * whatever in this text could be a stored file's id: what is there is checked against the files after. Ids are random,
 * so a word that happens to be one is not to be feared
 */
export function fileIdsIn(text: string): Set<string> {
  const ids = new Set<string>();
  for (const [token] of text.matchAll(TOKEN)) {
    if (FILE_ID.test(token)) ids.add(token);
    // a UUID is one token with its dashes; a longer token may hold one at its start or end (an id then .webm)
    else if (token.length >= 36) {
      for (const part of [token.slice(0, 36), token.slice(-36)]) if (UUID.test(part)) ids.add(part);
    }
  }
  return ids;
}
