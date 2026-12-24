/**
 * 沒用到的圖片與影片 (docs/superpowers/specs/2026-12-19-unused-images-design.md): an image or video nothing names (an
 * article, also its old versions and translation; a board; a cover; the library; an AI thread or proposal; the trash)
 * is marked once a day, and goes for good after the trash's 30 days. What is named again loses its mark.
 */
import { trashDueBefore } from "./trash";

const DAY = 24 * 3600_000;

/** uploaded less than this ago, it may be in an editor's draft not saved yet: not looked at */
export const UNUSED_GRACE_MS = DAY;

/** how often the whole account is read for the files it names */
export const UNUSED_CHECK_EVERY_MS = DAY;

/** marked before this, it goes for good */
export const unusedDueBefore = trashDueBefore;

/** the check is due: never made, or made a day ago */
export const unusedCheckDue = (checkedAt: number | null, now: number) => checkedAt === null || now - checkedAt >= UNUSED_CHECK_EVERY_MS;
