import { useCallback, useSyncExternalStore } from "react";

/** whether the window matches the media query, following it; fallback where there is no matchMedia (tests) */
export function useMedia(query: string, fallback = false): boolean {
  const subscribe = useCallback((changed: () => void) => {
    const list = window.matchMedia?.(query);
    list?.addEventListener?.("change", changed);
    return () => list?.removeEventListener?.("change", changed);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? fallback);
}
