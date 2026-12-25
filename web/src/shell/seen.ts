import { useEffect } from "react";
import { api } from "../api/client";
import { useAuth } from "../auth/auth";

export type SeenKind = "article" | "book" | "space";

/** shown this long before it counts: passing through on the way elsewhere is not having seen it */
const SEEN_AFTER_MS = 1500;

/**
 * 和 AI 一起回顧: tells the server the owner opened this (once each time the page shows it for a moment), so it is
 * among what that day had. Not a visitor, not a board embedded in an article (ViewOnly), not the trial; undefined while it is
 * not shown yet. Sent once the page has settled, out of the way of what it loads; a failure is let be
 */
export function useSeen(kind: SeenKind, id: string | undefined): void {
  const { owner } = useAuth();
  useEffect(() => {
    if (!owner || !id || __TRIAL__) return;
    const timer = window.setTimeout(() => { api.recordView(kind, id).catch(() => {}); }, SEEN_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [owner, kind, id]);
}
