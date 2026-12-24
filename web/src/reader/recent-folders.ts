import { deviceStorage } from "../ui/device-storage";

/** the folders things were moved into last on this device, newest first (移到資料夾 offers them on top) */
const KEY = "think.reader.recentFolders";
const RECENT_FOLDERS_MAX = 3;

export function recentFolders(): string[] {
  try {
    const list = JSON.parse(deviceStorage()?.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string").slice(0, RECENT_FOLDERS_MAX) : [];
  } catch {
    return [];
  }
}

export function rememberRecentFolder(id: string): void {
  try {
    deviceStorage()?.setItem(KEY, JSON.stringify([id, ...recentFolders().filter((x) => x !== id)].slice(0, RECENT_FOLDERS_MAX)));
  } catch { /* a full or blocked storage only forgets */ }
}
