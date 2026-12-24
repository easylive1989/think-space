import { useSyncExternalStore } from "react";
import type { BackupView } from "@think/shared";
import { api } from "../api/client";
import type { SaveQueueState } from "../canvas/save-queue";

/**
 * What the navigation's light shows (SyncLight): each open canvas reports its save state here (the space panel can
 * have one beside the page's), and the server's backup state is read while a light is on the page: every
 * 30 seconds, when the tab is shown again, and soon after a canvas saves.
 */
export interface SyncSnapshot {
  saves: SaveQueueState[];
  backup: BackupView | null;
  reachable: boolean;
}

export const POLL_MS = 30_000;
/** after a save, the server's state is read again this soon (the change is in the backup's next round by then) */
const AFTER_SAVE_MS = 2_000;

const saves = new Map<string, SaveQueueState>();
let snapshot: SyncSnapshot = { saves: [], backup: null, reachable: true };
const listeners = new Set<() => void>();
const emit = (next: Partial<SyncSnapshot>) => {
  snapshot = { ...snapshot, ...next };
  for (const l of listeners) l();
};

let lights = 0;
let timer: ReturnType<typeof setInterval> | undefined;
let soon: ReturnType<typeof setTimeout> | undefined;
let asked = 0;

/** reads the server's state again; a failed read keeps the last one, marked not reachable */
export function refreshSyncState(): Promise<void> {
  const seq = ++asked;
  return api.backupSettings().then((backup) => {
    if (seq === asked) emit({ backup, reachable: true });
  }, () => {
    if (seq === asked) emit({ reachable: false });
  });
}

const onShow = () => { if (document.visibilityState !== "hidden") void refreshSyncState(); };

function start() {
  void refreshSyncState();
  timer = setInterval(() => { if (document.visibilityState !== "hidden") void refreshSyncState(); }, POLL_MS);
  document.addEventListener("visibilitychange", onShow);
}

function stop() {
  clearInterval(timer);
  clearTimeout(soon);
  timer = soon = undefined;
  document.removeEventListener("visibilitychange", onShow);
}

/** a light is on the page: the server's state is read while at least one is */
export function watchSyncState(): () => void {
  if (lights++ === 0) start();
  return () => { if (--lights === 0) stop(); };
}

/** a canvas's save state, or null when the canvas closes */
export function reportSave(key: string, state: SaveQueueState | null) {
  const before = saves.get(key);
  if (state) saves.set(key, state); else saves.delete(key);
  // a save just landed: the server's side changed too
  if (state?.status === "saved" && before && before.status !== "saved" && lights > 0) {
    clearTimeout(soon);
    soon = setTimeout(() => void refreshSyncState(), AFTER_SAVE_MS);
  }
  emit({ saves: [...saves.values()] });
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export function useSyncState(): SyncSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/** for tests: forget everything */
export function resetSyncState() {
  saves.clear();
  stop();
  lights = 0;
  snapshot = { saves: [], backup: null, reachable: true };
}
