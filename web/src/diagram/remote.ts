import { sameItem, type DiagramItem, type ItemChange, type Local } from "./element-doc";

export interface RemoteMerge<T> {
  /** what to put in this tab's diagram: the server's copy of each element changed elsewhere (null: deleted there) */
  changes: ItemChange<T>[];
  /** the server's version of each element taken (or left as it is, the same here already): saved, and based on it */
  adopt: { id: string; serverVersion: number }[];
  /** the element being typed in, when it changed elsewhere: left as it is here for now */
  behind?: string;
  /** elements changed here and elsewhere both: this tab's change gave way to the server's */
  conflicts: number;
}

/**
 * Brings this tab's diagram up to the server's (another tab, AI 生成, the think CLI wrote it), without a reload: every
 * element the server has a newer version of than this tab knows is taken as the server has it, and one the server
 * had and has no more is gone. An element changed here too gives way (the server's copy is what was saved; this tab
 * would otherwise never save its own, which the server refuses as a conflict), and is counted so the page can say so.
 * The element being typed in is left alone: its save will meet the server's copy then. `server`: this diagram's
 * elements as the server has them; `plain`: one as this tab keeps it; `same`: whether two copies are the same.
 */
export function mergeRemote<T extends DiagramItem>(o: {
  local: readonly Local<T>[];
  server: readonly (T & { version: number })[];
  knownVersion: (id: string) => number | undefined;
  isUnsaved: (id: string) => boolean;
  /** the server had it when this tab last heard (absent: it had every one known here) */
  holds?: (id: string) => boolean;
  editing?: string | null;
  plain: (e: T) => T;
  same?: (a: T | null, b: T | null) => boolean;
}): RemoteMerge<T> {
  const same = o.same ?? sameItem;
  const out: RemoteMerge<T> = { changes: [], adopt: [], conflicts: 0 };
  const local = new Map(o.local.map((n) => [n.id, n]));
  const onServer = new Set<string>();
  for (const s of o.server) {
    onServer.add(s.id);
    const known = o.knownVersion(s.id);
    if (known !== undefined && s.version <= known) continue;
    if (s.id === o.editing) { out.behind = s.id; continue; }
    const here = local.get(s.id);
    const mine = here && !here.deleted ? o.plain(here) : null;
    const theirs = o.plain(s);
    if (!same(mine, theirs)) {
      // changed (or deleted) here and not yet saved, or kept out as a conflict: this tab's change gives way (an element
      // deleted elsewhere, taken in, and put back there is no change of this tab's)
      if (here && o.isUnsaved(s.id)) out.conflicts++;
      out.changes.push({ id: s.id, before: mine, after: theirs });
    }
    out.adopt.push({ id: s.id, serverVersion: s.version });
  }
  for (const here of o.local) {
    const known = o.knownVersion(here.id);
    // one this tab added and has not saved yet is not the server's to remove
    if (onServer.has(here.id) || known === undefined) continue;
    // nor is one put back here after its delete was saved
    if (!here.deleted && o.holds?.(here.id) === false) continue;
    if (here.id === o.editing) { out.behind = here.id; continue; }
    if (!here.deleted) {
      if (o.isUnsaved(here.id)) out.conflicts++;
      out.changes.push({ id: here.id, before: o.plain(here), after: null });
      out.adopt.push({ id: here.id, serverVersion: known + 1 });
    } else if (o.isUnsaved(here.id)) {
      // deleted here and there: a delete held back as a conflict is let go (one saved already is left as it is)
      out.adopt.push({ id: here.id, serverVersion: known + 1 });
    }
  }
  return out;
}
