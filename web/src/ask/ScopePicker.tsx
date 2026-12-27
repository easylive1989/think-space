import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import type { AskWithin, EbookRecord, FolderRecord, SpaceListItem } from "@think/shared";
import { t } from "../i18n";
import { compareNames } from "../i18n/format";
import { kindState, toggleKind, withinOf, type KindState, type ScopeKind } from "./scope";
import { useLeaving } from "../ui/leaving";

/** what the scope is picked from: the folders, whiteboards and books there are */
export interface ScopeSources { folders: FolderRecord[]; spaces: SpaceListItem[]; books: EbookRecord[] }

/** the top folders, in the tree's order (its own order, then by name) */
export function topFolders(folders: readonly FolderRecord[]): FolderRecord[] {
  return folders.filter((f) => !f.parentId)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || compareNames(a.name, b.name));
}

/** a folder's top folder (itself at the top) */
function topOfFolder(folders: readonly FolderRecord[]): (id: string) => string | undefined {
  const byId = new Map(folders.map((f) => [f.id, f]));
  return (id) => {
    let at = byId.get(id);
    for (let n = 0; at?.parentId && n < 100; n++) at = byId.get(at.parentId);
    return at?.id;
  };
}

/** a folder's path from the top, joined with " / " */
export function folderPathOf(folders: readonly FolderRecord[], id: string): string {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const names: string[] = [];
  for (let at = byId.get(id), n = 0; at && n < 100; at = at.parentId ? byId.get(at.parentId) : undefined, n++) names.unshift(at.name);
  return names.join(" / ");
}

function Tick({ label, state, onChange }: { label: string; state: KindState; onChange(): void }) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (box.current) box.current.indeterminate = state === "some"; }, [state]);
  return (
    <label className="ask-tick">
      <input ref={box} type="checkbox" checked={state === "on"} onChange={onChange} />
      <span title={label}>{label}</span>
    </label>
  );
}

/**
 * The scope ticked in the left column: 全部, each top folder (and 未分類), 白板, 書與畫線; 「選資料夾、白板或書…」 picks
 * folders under them, some whiteboards or some books. The inbox is never in it.
 */
export function ScopeTicks({ within, sources, onChange, onMore }: {
  within: AskWithin | undefined;
  sources: ScopeSources | null;
  onChange(within: AskWithin | undefined): void;
  onMore(): void;
}) {
  const tops = useMemo(() => topFolders(sources?.folders ?? []), [sources]);
  const topOf = useMemo(() => topOfFolder(sources?.folders ?? []), [sources]);
  const ids = tops.map((f) => f.id);
  const tick = (kind: ScopeKind) => onChange(toggleKind(within, kind, ids, topOf));
  return (
    <fieldset className="ask-scope">
      <legend>{t("ask.scope")}</legend>
      <Tick label={t("ask.scopeAll")} state={within ? "off" : "on"} onChange={() => onChange(within ? undefined : { folders: [] })} />
      {tops.map((f) => <Tick key={f.id} label={f.name} state={kindState(within, { folder: f.id }, topOf)} onChange={() => tick({ folder: f.id })} />)}
      <Tick label={t("ask.uncategorized")} state={kindState(within, { folder: null })} onChange={() => tick({ folder: null })} />
      <Tick label={t("ask.scopeSpaces")} state={kindState(within, "spaces")} onChange={() => tick("spaces")} />
      <Tick label={t("ask.scopeBooks")} state={kindState(within, "books")} onChange={() => tick("books")} />
      <button type="button" className="sm ghost ask-scope-more" onClick={onMore}>{t("ask.scopeMore")}</button>
    </fieldset>
  );
}

/** a list of ids, or all of them */
type Pick = "all" | Set<string>;
const pickOf = (list: "all" | string[] | undefined): Pick => (list === "all" ? "all" : new Set(list ?? []));

/**
 * 「選資料夾、白板或書…」: every folder (with the ones under it), every whiteboard, every book with a file, to tick one by
 * one. A native modal dialog: Escape, a press outside or the platform's back closes it (closedby="any").
 */
export function ScopeDialog({ within, sources, onDone, onClose }: {
  within: AskWithin | undefined;
  sources: ScopeSources;
  onDone(within: AskWithin | undefined): void;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogLeaves = useLeaving(dialog);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const before = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    return () => { if (el.open) el.close(); before?.focus?.(); };
  }, []);
  const tops = topFolders(sources.folders).map((f) => f.id);
  const [folders, setFolders] = useState(() => new Set<string | null>(within ? within.folders ?? [] : [...tops, null]));
  const [spaces, setSpaces] = useState<Pick>(() => (within ? pickOf(within.spaces) : "all"));
  const [books, setBooks] = useState<Pick>(() => (within ? pickOf(within.books) : "all"));
  const allFolders = useMemo(() => sources.folders.map((f) => ({ id: f.id, path: folderPathOf(sources.folders, f.id) }))
    .sort((a, b) => compareNames(a.path, b.path)), [sources]);
  const flip = <T,>(set: Set<T>, id: T) => { const next = new Set(set); if (next.has(id)) next.delete(id); else next.add(id); return next; };
  const flipIn = (pick: Pick, id: string, every: readonly string[]): Pick => flip(pick === "all" ? new Set(every) : pick, id);
  const done = () => {
    const list = (pick: Pick, every: readonly string[]) => (pick === "all" || (every.length > 0 && every.every((id) => pick.has(id))) ? "all" as const : [...pick]);
    onDone(withinOf({ folders: [...folders], spaces: list(spaces, sources.spaces.map((s) => s.id)), books: list(books, sources.books.map((b) => b.id)) }, tops));
    dialog.current?.close();
  };
  const outside = (e: MouseEvent) => { if (e.target === e.currentTarget) dialog.current?.close(); };
  const parentOf = new Map(sources.folders.map((f) => [f.id, f.parentId ?? null]));
  const inTicked = (id: string) => {
    for (let at = parentOf.get(id) ?? null, n = 0; at && n < 100; at = parentOf.get(at) ?? null, n++) if (folders.has(at)) return true;
    return false;
  };
  const spaceIds = sources.spaces.map((s) => s.id);
  const bookIds = sources.books.map((b) => b.id);
  return (
    <dialog ref={dialogLeaves} className="modal ask-scope-dialog" aria-labelledby="ask-scope-title" {...{ closedby: "any" }} onClose={onClose} onClick={outside}>
      <form method="dialog" onSubmit={(e) => { e.preventDefault(); done(); }}>
        <h2 id="ask-scope-title">{t("ask.scopeDialog")}</h2>
        <div className="ask-scope-lists">
          <fieldset>
            <legend>{t("ask.scopeFolders")}</legend>
            <label className="ask-tick"><input type="checkbox" checked={folders.has(null)} onChange={() => setFolders((f) => flip(f, null))} /><span>{t("ask.uncategorized")}</span></label>
            {allFolders.map((f) => {
              // a ticked folder takes its subfolders with it: they show ticked, and can't be unticked on their own
              const withParent = inTicked(f.id);
              return (
                <label key={f.id} className="ask-tick" title={withParent ? t("ask.scopeWithParent") : f.path}>
                  <input type="checkbox" checked={withParent || folders.has(f.id)} disabled={withParent} onChange={() => setFolders((s) => flip(s, f.id))} />
                  <span>{f.path}</span>
                </label>
              );
            })}
          </fieldset>
          <fieldset>
            <legend>{t("ask.scopeSpaces")}</legend>
            <label className="ask-tick"><input type="checkbox" checked={spaces === "all"} onChange={() => setSpaces((s) => (s === "all" ? new Set() : "all"))} /><span>{t("ask.scopeEvery")}</span></label>
            {sources.spaces.map((s) => (
              <label key={s.id} className="ask-tick"><input type="checkbox" checked={spaces === "all" || spaces.has(s.id)} onChange={() => setSpaces((p) => flipIn(p, s.id, spaceIds))} /><span title={s.name}>{s.name}</span></label>
            ))}
          </fieldset>
          <fieldset>
            <legend>{t("ask.scopeBooks")}</legend>
            <label className="ask-tick"><input type="checkbox" checked={books === "all"} onChange={() => setBooks((b) => (b === "all" ? new Set() : "all"))} /><span>{t("ask.scopeEvery")}</span></label>
            {sources.books.map((b) => (
              <label key={b.id} className="ask-tick"><input type="checkbox" checked={books === "all" || books.has(b.id)} onChange={() => setBooks((p) => flipIn(p, b.id, bookIds))} /><span title={b.title}>{b.title}</span></label>
            ))}
          </fieldset>
        </div>
        <p className="empty-note">{t("ask.scopeInboxNote")}</p>
        <div className="modal-actions">
          <button type="button" onClick={() => dialog.current?.close()}>{t("ui.cancel")}</button>
          <button type="submit" className="primary">{t("ask.scopeApply")}</button>
        </div>
      </form>
    </dialog>
  );
}
