import { useSyncExternalStore } from "react";
import { api } from "../api/client";
import { totalUnread } from "./areas";

/** how many wait in the inbox (entries and what was sent in), as last read; null before the first read (文件 has no count: 2026-11-24) */
let count: number | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const tell = () => { for (const l of listeners) l(); };
let asked = 0;

/** reads the count again (the inbox calls this after reading, keeping or skipping); a failed read keeps the last one */
export function refreshUnread() {
  const seq = ++asked;
  // the subscriptions' entries and what was sent in (存網址, or under a name of its own)
  Promise.all([api.listFeeds(), api.inboxSources().catch(() => [])]).then(([list, sources]) => {
    if (seq !== asked) return;
    count = totalUnread(list) + sources.reduce((n, s) => n + s.unread, 0);
    tell();
  }, () => {});
}

export function useUnread(): number | null {
  return useSyncExternalStore(subscribe, () => count);
}
