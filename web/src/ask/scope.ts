import type { AskWithin } from "@think/shared";

/**
 * 問 AI's scope as the left column picks it (docs/superpowers/specs/2026-12-01-ask-ai-design.md 1): undefined is
 * everything (文件, 白板, 書與畫線); a top folder (null: 未分類), all whiteboards or all books are ticked or not, and the
 * dialog picks folders under them, some whiteboards or books.
 */
export type ScopeKind = { folder: string | null } | "spaces" | "books";
export type KindState = "on" | "some" | "off";

/** whether a kind is in; parentOf (a folder's top folder) tells a folder under a top one */
export function kindState(within: AskWithin | undefined, kind: ScopeKind, topOf: (id: string) => string | undefined = () => undefined): KindState {
  if (!within) return "on";
  if (kind === "spaces" || kind === "books") {
    const list = within[kind];
    return list === "all" ? "on" : list?.length ? "some" : "off";
  }
  const folders = within.folders ?? [];
  if (folders.includes(kind.folder)) return "on";
  return kind.folder !== null && folders.some((f) => f !== null && topOf(f) === kind.folder) ? "some" : "off";
}

/** everything when every kind is in; else as it is, the kinds with nothing left out */
export function withinOf(within: AskWithin, topFolders: readonly string[]): AskWithin | undefined {
  const folders = within.folders ?? [];
  const every = within.spaces === "all" && within.books === "all"
    && [...topFolders, null].every((f) => folders.includes(f));
  if (every) return undefined;
  return {
    ...(folders.length ? { folders } : {}),
    ...(within.spaces === "all" || within.spaces?.length ? { spaces: within.spaces } : {}),
    ...(within.books === "all" || within.books?.length ? { books: within.books } : {}),
  };
}

/** a tick on a kind: all of it in (when it was out, or only partly in), or out */
export function toggleKind(within: AskWithin | undefined, kind: ScopeKind, topFolders: readonly string[], topOf?: (id: string) => string | undefined): AskWithin | undefined {
  const now: AskWithin = within ?? { folders: [...topFolders, null], spaces: "all", books: "all" };
  const turnOn = kindState(within, kind, topOf) !== "on";
  if (kind === "spaces" || kind === "books") {
    const { [kind]: _drop, ...rest } = now;
    return withinOf(turnOn ? { ...rest, [kind]: "all" } : rest, topFolders);
  }
  // the folders under it go with it either way: it is all of it, or none
  const others = (now.folders ?? []).filter((f) => f !== kind.folder && (f === null || kind.folder === null || topOf?.(f) !== kind.folder));
  return withinOf({ ...now, folders: turnOn ? [...others, kind.folder] : others }, topFolders);
}

export type ScopePart = { kind: "folders"; names: string[] } | { kind: "spaces" | "books"; count: number | "all" };

/** the scope in parts, for the line over the box (範圍：讀書、未分類 · 2 個白板 · 書與畫線) */
export function scopeSummary(within: AskWithin | undefined, names: { folder(id: string): string; uncategorized: string }): { all: boolean; parts: ScopePart[] } {
  if (!within) return { all: true, parts: [] };
  const parts: ScopePart[] = [];
  if (within.folders?.length) parts.push({ kind: "folders", names: within.folders.map((f) => (f === null ? names.uncategorized : names.folder(f))) });
  for (const kind of ["spaces", "books"] as const) {
    const list = within[kind];
    if (list === "all" || list?.length) parts.push({ kind, count: list === "all" ? "all" : list.length });
  }
  return { all: false, parts };
}
