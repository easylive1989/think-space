import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

/**
 * The lists the owner's pages last showed (docs/superpowers/specs/2026-12-27-transitions-design.md 3): a page opened
 * again draws them at once and reads them anew, instead of starting from nothing. In this tab's memory alone, never on
 * the device; gone as the owner signs out and as the server says there is no session (auth/auth.tsx, api/client.ts).
 * Only for showing: a write still says the version it changes.
 */
const kept = new Map<string, unknown>();

export const keptOf = <T,>(key: string): T | undefined => kept.get(key) as T | undefined;
/** keeps what is still being read, unless it was all forgotten meanwhile */
export function keepLater(): (key: string, value: unknown) => void {
  const from = round;
  return (key, value) => { if (from === round) kept.set(key, value); };
}
/** keeps it now, for what is not a page's own state */
export const keepNow = (key: string, value: unknown): void => { kept.set(key, value); };
export const forgetKept = (): void => { kept.clear(); round++; };
/** one more each time it is all forgotten */
let round = 0;

/** keeps for the page that asks; one opened before it was all forgotten (still drawn as its session ended) keeps no more */
export function useKeep(): (key: string, value: unknown) => void {
  const [opened] = useState(() => round);
  return useCallback((key, value) => { if (opened === round) kept.set(key, value); }, [opened]);
}

/** useState whose value is there again when the page is opened again; `first` (and null) are not kept */
export function useKept<T>(key: string, first: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, set] = useState<T>(() => keptOf<T>(key) ?? first);
  const keep = useKeep();
  // what it began with is kept already, or is nothing to keep
  const was = useRef(value);
  useEffect(() => {
    if (value === was.current) return;
    was.current = value;
    if (value !== null) keep(key, value);
  }, [key, value, keep]);
  return [value, set];
}
