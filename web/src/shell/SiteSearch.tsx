import { useEffect, useRef, useSyncExternalStore } from "react";
import { useLocation } from "wouter";
import { SearchDialog } from "../search/SearchDialog";
import { followTarget } from "../search/SearchResults";
import { closeSiteSearch, onSiteSearch, openSearch, siteSearchOpen } from "./search-event";

/** pages that keep ⌘K: a canvas leaves it to Excalidraw's link editor, an open book has its own, 問 AI its box */
const ownsKeys = (path: string) =>
  path.startsWith("/s/") || (path.startsWith("/books/") && !path.startsWith("/books/listed/")) || path === "/ask" || path.startsWith("/ask/");

/**
 * The owner's search box, floating over whatever page is open (2026-12-03, Paul: 搜尋 is this box, no page of its
 * own): the ribbon's and the tab bar's 搜尋 and Ctrl/⌘ K open it, unless the page has a box of its own (openSearch).
 */
export function SiteSearch() {
  const open = useSyncExternalStore(onSiteSearch, siteSearchOpen);
  const [path, navigate] = useLocation();
  const pathRef = useRef(path);
  pathRef.current = path;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "k" || e.defaultPrevented) return;
      if (ownsKeys(pathRef.current)) return;
      // a space beside what is read has its own (Excalidraw's link editor, its search)
      if ((e.target as Element | null)?.closest?.(".space-panel-wrap")) return;
      e.preventDefault();
      openSearch();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return open ? <SearchDialog onClose={closeSiteSearch} onOpen={(target) => followTarget(target, navigate)} /> : null;
}
