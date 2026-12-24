import { useEffect, useSyncExternalStore } from "react";
import type { FolderRecord } from "@think/shared";
import { api } from "../api/client";
import { deviceStorage } from "../ui/device-storage";
import { Menu, type MenuItem } from "../ui/Menu";
import { folderChoices } from "./folder-tree";
import { t } from "../i18n";

/** the folder 放到文件 put something in last, on this device: it comes first next time */
const LAST_KEY = "think.inbox.keepFolder";
function lastKeepFolder(): string | null {
  try { return deviceStorage()?.getItem(LAST_KEY) ?? null; } catch { return null; }
}
function rememberKeepFolder(id: string | null) {
  try {
    const store = deviceStorage();
    if (id) store?.setItem(LAST_KEY, id);
    else store?.removeItem(LAST_KEY);
  } catch { /* only a convenience */ }
}

// the folders, read once for every menu on the page, and again when one opens
let folders: FolderRecord[] | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
let asked = 0;
export function refreshKeepFolders() {
  const seq = ++asked;
  api.listFolders().then((list) => {
    if (seq !== asked) return;
    folders = list;
    for (const l of listeners) l();
  }, () => {});
}

/** where 放到文件 offers to put it: 未分類 first, then the folder used last, then every other folder in tree order */
function keepChoices(list: FolderRecord[], last: string | null): { id: string | null; label: string }[] {
  const all = folderChoices(list);
  const first = all.find((c) => c.id === last);
  return [{ id: null, label: t("reader.uncategorized") }, ...(first ? [first] : []), ...all.filter((c) => c !== first)];
}

/**
 * 放到文件 ▾: a menu of the folders to keep it in (未分類 first, then the one used last); picking one keeps it there
 * and remembers the folder on this device
 */
export function KeepMenu({ onKeep, disabled, className, label = t("reader.keepToDocs"), plain }: {
  onKeep(folderId: string | null, name: string): void;
  disabled?: boolean;
  className?: string;
  label?: string;
  /** an ordinary button, not the page's main one */
  plain?: boolean;
}) {
  const list = useSyncExternalStore(subscribe, () => folders);
  useEffect(() => { if (folders === null) refreshKeepFolders(); }, []);
  const items: MenuItem[] = keepChoices(list ?? [], lastKeepFolder()).map((c, i) => ({
    label: c.label,
    divided: i === 1,
    run: () => { rememberKeepFolder(c.id); onKeep(c.id, c.label); },
  }));
  return (
    <Menu label={label} className={className ? `keep-menu ${className}` : "keep-menu"} items={items} floating disabled={disabled}
      {...(plain ? {} : { buttonClassName: "primary" })}>
      {label} <span aria-hidden="true">▾</span>
    </Menu>
  );
}
