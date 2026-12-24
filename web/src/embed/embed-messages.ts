/**
 * A board embedded in an article is shown in a frame of the site's own (`/embed/<id>`). What is opened inside it (a
 * mention on the board) is not opened in the frame: the frame asks the article's page to open it, by a message to
 * its own origin alone, which the page takes only from that frame (reader/BoardEmbed.tsx).
 */

export const EMBED_PREFIX = "/embed/";

/** the frame's address for a board */
export const embedPath = (spaceId: string) => `${EMBED_PREFIX}${encodeURIComponent(spaceId)}`;

export interface OpenMessage { type: "think:open"; to: string }

/** a place on the site: a path of its own, never another site's (`//host`) or a script */
export const isSitePath = (to: unknown): to is string => typeof to === "string" && to.startsWith("/") && !to.startsWith("//") && !to.includes("\\");

export const isOpenMessage = (data: unknown): data is OpenMessage =>
  typeof data === "object" && data !== null && (data as OpenMessage).type === "think:open" && isSitePath((data as OpenMessage).to);
