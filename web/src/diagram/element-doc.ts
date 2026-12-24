/**
 * A diagram as this tab has it (a mind map, a causal loop diagram): its
 * elements (deleted ones too, for the save queue), each with this tab's version of it (`v`: a new number for every
 * change), and what 復原 and 重做 undo and redo. Every action is a list of changes, each an element before and after
 * (null: not there). Changes made elsewhere come in through `replace`, which nobody can undo here; they clear the
 * history, whose changes would no longer fit.
 */

/** an element of a diagram as its editor keeps it: never its version, place or anything Excalidraw has */
export interface DiagramItem {
  id: string;
  /** absent where a diagram has one kind of element (a mind map's nodes) */
  kind?: string;
  text: string;
  data: unknown;
}

export interface ItemChange<T> { id: string; before: T | null; after: T | null }

export type Local<T> = T & { v: number; deleted?: true };

export interface ElementDoc<T extends DiagramItem, S> {
  /** what is drawn, made from the live elements (cached until the next change) */
  structure(): S;
  get(id: string): Local<T> | undefined;
  /** every element this tab knows, deleted ones too: what the save queue reads */
  all(): readonly Local<T>[];
  /** `history: false`: not undoable on its own (an edit in progress, recorded once it ends) */
  apply(changes: readonly ItemChange<T>[], o?: { history?: boolean }): void;
  /** makes changes already applied one step of 復原 */
  record(changes: readonly ItemChange<T>[]): void;
  /** the changes it made, or null when there is nothing to undo */
  undo(): ItemChange<T>[] | null;
  redo(): ItemChange<T>[] | null;
  canUndo(): boolean;
  canRedo(): boolean;
  /** changes made elsewhere, as the server has them: not undoable, and the history ends here */
  replace(changes: readonly ItemChange<T>[]): void;
  /** moves on with every change, for useSyncExternalStore */
  version(): number;
  subscribe(fn: () => void): () => void;
}

const HISTORY_MAX = 200;

/** an element as saved: without this tab's version and deletion mark */
export const plainItem = <T extends DiagramItem>(e: T): T => {
  const { id, kind, text, data } = e;
  return (kind === undefined ? { id, text, data } : { id, kind, text, data }) as T;
};

type Same<T> = (a: T | null, b: T | null) => boolean;

export function sameItem(a: DiagramItem | null, b: DiagramItem | null): boolean {
  if (a === null || b === null) return a === b;
  return a.id === b.id && a.kind === b.kind && a.text === b.text && JSON.stringify(a.data) === JSON.stringify(b.data);
}

/**
 * One change per element: from how it was before the first to how it is after the last; nothing for one left as it
 * was (`same`: how two copies are compared).
 */
export function compose<T extends DiagramItem>(changes: readonly ItemChange<T>[], same: Same<T> = sameItem): ItemChange<T>[] {
  const out = new Map<string, ItemChange<T>>();
  for (const c of changes) {
    const was = out.get(c.id);
    out.set(c.id, { id: c.id, before: was ? was.before : c.before, after: c.after });
  }
  return [...out.values()].filter((c) => !same(c.before, c.after));
}

/** what undoes `changes` */
export const invertChanges = <T>(changes: readonly ItemChange<T>[]): ItemChange<T>[] =>
  [...changes].reverse().map((c) => ({ id: c.id, before: c.after, after: c.before }));

/**
 * `derive`: what is drawn, from the live elements; `plain`: an element as kept (default: its id, kind, text and data);
 * `same`: whether two copies are the same (default: those four).
 */
export function createElementDoc<T extends DiagramItem, S>(
  initial: readonly T[], derive: (live: Local<T>[]) => S, o: { plain?: (e: T) => T; same?: Same<T> } = {},
): ElementDoc<T, S> {
  const plain = o.plain ?? plainItem;
  const same: Same<T> = o.same ?? sameItem;
  const items = new Map<string, Local<T>>(initial.map((e) => [e.id, { ...plain(e), v: 1 }]));
  let seq = 1;
  let rev = 0;
  let cachedAll: Local<T>[] | null = null;
  let cached: { s: S } | null = null;
  const done: ItemChange<T>[][] = [];
  const undone: ItemChange<T>[][] = [];
  const listeners = new Set<() => void>();

  const write = (changes: readonly ItemChange<T>[]) => {
    if (changes.length === 0) return false;
    for (const c of changes) {
      if (c.after) items.set(c.id, { ...plain(c.after), v: ++seq });
      else {
        const was = items.get(c.id);
        if (was && !was.deleted) items.set(c.id, { ...was, v: ++seq, deleted: true });
      }
    }
    return true;
  };
  const changed = () => {
    rev++;
    cachedAll = null;
    cached = null;
    for (const fn of listeners) fn();
  };
  const push = (changes: readonly ItemChange<T>[]) => {
    if (changes.length === 0) return;
    done.push([...changes]);
    if (done.length > HISTORY_MAX) done.shift();
    undone.length = 0;
  };

  return {
    structure() {
      cached ??= { s: derive([...items.values()].filter((e) => !e.deleted)) };
      return cached.s;
    },
    get: (id) => items.get(id),
    all() {
      cachedAll ??= [...items.values()];
      return cachedAll;
    },
    apply(changes, o = {}) {
      if (!write(changes)) return;
      if (o.history !== false) push(changes);
      changed();
    },
    record(changes) {
      const before = done.length;
      push(compose(changes, same));
      // the buttons' state may change
      if (done.length !== before) changed();
    },
    undo() {
      const step = done.pop();
      if (!step) return null;
      const back = invertChanges(step);
      write(back);
      undone.push(step);
      changed();
      return back;
    },
    redo() {
      const step = undone.pop();
      if (!step) return null;
      write(step);
      done.push(step);
      changed();
      return step;
    },
    canUndo: () => done.length > 0,
    canRedo: () => undone.length > 0,
    replace(changes) {
      done.length = 0;
      undone.length = 0;
      write(changes);
      changed();
    },
    version: () => rev,
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}
