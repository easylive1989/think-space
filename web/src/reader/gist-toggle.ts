import { useSyncExternalStore } from "react";
import { deviceStorage } from "../ui/device-storage";

/**
 * Whether AI 逐段大意 (the gists of an article's parts) is shown: one choice on this device (localStorage), for every
 * article; shown until turned off. AI 簡介's box and the article follow it together.
 */
const KEY = "think.reader.gists";
const listeners = new Set<() => void>();
let shown: boolean | undefined;

const read = (): boolean => {
  if (shown !== undefined) return shown;
  try {
    shown = deviceStorage()?.getItem(KEY) !== "off";
  } catch {
    shown = true;
  }
  return shown;
};

export function showGists(on: boolean): void {
  shown = on;
  try {
    if (on) deviceStorage()?.removeItem(KEY);
    else deviceStorage()?.setItem(KEY, "off");
  } catch {
    // a private window: kept for this visit only
  }
  for (const l of listeners) l();
}

export function useGistsShown(): boolean {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, read, () => true);
}
