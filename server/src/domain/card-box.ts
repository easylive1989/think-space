/**
 * The card box (2026-12-10): the cards in no board (made from an article) live in one space of the account's that no
 * one ever sees. It is a space so its cards are elements like every other card: a board takes one in as a copy of a
 * shared card (domain/shared-card), and the box keeps its own copy, so the card stays when every board lets it go.
 *
 * Stored as spaces.kind = 'cards'; SpaceRepository's list and get never read it, so every API that takes a space id
 * treats it as missing. Only the card wall's writes (application/canvas-service) and the reads of cards (the wall,
 * mentions, search) reach its elements.
 */
export const CARD_BOX_KIND = "cards";
/** its name, never shown */
export const CARD_BOX_NAME = "卡片";
/** the SQL that leaves the box out of the spaces read */
export const NOT_CARD_BOX = `kind IS NOT '${CARD_BOX_KIND}'`;
