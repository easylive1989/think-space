import type { ElementInput, SaveBatch } from "./model";

/**
 * What the drafts of the boards laid out by the program (MindDraft, LoopDraft) keep alike: the
 * elements as drawn now, the version each was read at, what was changed, deleted and added (each added one with the
 * ref it was given), one change at a time that leaves the draft as it was when it fails, and the atomic save.
 */
export abstract class ItemDraft<Item extends ElementInput, Created extends { id: string; ref?: string }> {
  protected items = new Map<string, Item>();
  /** the version each element read was based on (one added here has none: 0) */
  protected versions = new Map<string, number>();
  protected touched = new Set<string>();
  protected deletes = new Set<string>();
  protected refs = new Map<string, string>();
  /** every element this draft adds, in order, with its ref */
  readonly created: Created[] = [];

  /** the elements as read, each with its version */
  protected load(records: Iterable<{ item: Item; version: number }>) {
    for (const { item, version } of records) {
      this.items.set(item.id, item);
      this.versions.set(item.id, version);
    }
  }

  /** the changes the board takes (the page's actions, shared/src/*-ops.ts: each element as it is after, null: deleted) */
  protected apply(changes: readonly { id: string; before?: unknown; after: object | null }[]) {
    for (const c of changes) {
      if (c.after) {
        this.items.set(c.id, c.after as Item);
        this.touched.add(c.id);
        continue;
      }
      this.items.delete(c.id);
      this.touched.delete(c.id);
      if (this.versions.has(c.id)) this.deletes.add(c.id);
      const at = this.created.findIndex((n) => n.id === c.id);
      if (at >= 0) {
        const ref = this.created[at]!.ref;
        if (ref !== undefined) this.refs.delete(ref);
        this.created.splice(at, 1);
      }
    }
  }

  /** what a draft keeps besides, thrown away when a change fails */
  protected rolledBack() {}

  /** runs one change; when it fails, the draft is as it was */
  protected attempt<T>(change: () => T): T {
    const saved = {
      items: new Map(this.items), versions: new Map(this.versions), touched: new Set(this.touched),
      deletes: new Set(this.deletes), refs: new Map(this.refs), created: [...this.created],
    };
    try {
      return change();
    } catch (err) {
      this.items = saved.items;
      this.versions = saved.versions;
      this.touched = saved.touched;
      this.deletes = saved.deletes;
      this.refs = saved.refs;
      this.created.splice(0, this.created.length, ...saved.created);
      this.rolledBack();
      throw err;
    }
  }

  /** the version an element is based on (0: added here) */
  versionOf(idOrRef: string): number {
    return this.versions.get(this.refs.get(idOrRef) ?? idOrRef) ?? 0;
  }

  /** the version an element was read at, by whoever asked for the change (not as loaded here) */
  expect(id: string, version: number) {
    const found = this.refs.get(id) ?? id;
    if (this.versions.has(found)) this.versions.set(found, version);
  }

  /** the save: atomic, each element with the version it was read at (0: added) */
  batch(): SaveBatch {
    const upserts = [...this.touched].map((id) => this.items.get(id)!);
    const deletes = [...this.deletes];
    const ids = [...this.touched, ...deletes];
    return { upserts, deletes, base: Object.fromEntries(ids.map((id) => [id, this.versions.get(id) ?? 0])), atomic: true };
  }
}
