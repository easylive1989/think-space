import { useCallback, useEffect, useRef, useState } from "react";
import type { ElementSummary } from "@think/shared";
import { mentionResolver } from "../cards/mention-resolver";
import { summaryTarget, type SearchTarget } from "../search/SearchResults";
import { t } from "../i18n";

/** What the board pages (the free whiteboard, mind map and loop diagram) do alike. */

/** a notice under the page's head, gone after 6 s (`ok`: good news) */
export function useNotice() {
  const [notice, setNotice] = useState<{ text: string; ok?: boolean } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const showNotice = useCallback((text: string, ok = false) => {
    setNotice({ text, ok });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(null), 6000);
  }, []);
  return { notice, showNotice };
}

/** code the page will need (its editor), loaded while nothing else is going on: only when `when`, and not yet `loaded` */
export function useIdleLoad(when: boolean, loaded: boolean, load: () => void) {
  useEffect(() => {
    if (!when || loaded) return;
    const idle = (window as { requestIdleCallback?: (fn: () => void) => number }).requestIdleCallback;
    const handle = idle ? idle(load) : window.setTimeout(load, 1500);
    return () => { if (!idle) window.clearTimeout(handle); };
  }, [when]);
}

/** the board's own address copied, for the owner to open it elsewhere */
export async function copyBoardLink(spaceId: string, showNotice: (text: string, ok?: boolean) => void) {
  const url = `${window.location.origin}/s/${spaceId}`;
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    showNotice(t("diagram.copyFailed", { url }));
    return;
  }
  showNotice(t("diagram.copied"), true);
}

/**
 * Where a mention and a search result go: something on this board is brought into view (`focus`), anything else is
 * opened after what is pending is saved (`go`). `onMention` keeps its identity, so what it is handed to is not drawn
 * again.
 */
export function useBoardOpen(spaceId: string, focus: (id: string) => unknown, go: (target: SearchTarget) => Promise<unknown>) {
  const openTarget = async (target: SearchTarget) => {
    if ("spaceId" in target && target.spaceId === spaceId) {
      if (target.elementId) focus(target.elementId);
      return;
    }
    await go(target);
  };
  const openSummary = async (summary: ElementSummary | undefined, id: string) => {
    if (summary?.status === "ok") await openTarget(summaryTarget(summary, spaceId));
    else if (!summary) focus(id);
  };
  const openRef = useRef(openSummary);
  openRef.current = openSummary;
  const onMention = useCallback((id: string) => { void openRef.current(mentionResolver.get(id), id); }, []);
  return { onMention, openSummary, openSearchResult: openTarget };
}
