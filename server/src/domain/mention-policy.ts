import { MENTION_RE, type ElementSummary } from "@think/shared";
import type { Viewer } from "./viewer";

/**
 * A mention's label is a snapshot of its target's text, so it can carry a hidden space's content. Visitors get
 * mentions of targets they may not see with the label dropped ([[id|]]); everything else stays as written.
 */
export function redactMentions(text: string, viewer: Viewer, canSee: (targetId: string) => boolean): string {
  if (viewer === "owner") return text;
  // keep an escaped separator escaped, so a mention inside a table still leaves the table intact
  return text.replace(MENTION_RE, (whole, id: string) => (canSee(id) ? whole : `[[${id}${whole.includes("\\|") ? "\\|" : "|"}]]`));
}

/** a target the viewer cannot see: to a visitor it is just private (even when deleted); the owner sees it is gone */
export const unseenSummary = (viewer: Viewer, id: string): ElementSummary =>
  viewer === "visitor" ? { status: "private", id } : { status: "deleted", id };
