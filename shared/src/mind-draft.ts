import { DraftError } from "./draft-error";
import { ItemDraft } from "./item-draft";
import { newElementId } from "./elements";
import { buildMindNode, MIND_TEXT_MAX, mindNodesOf, mindTree, orderBetween, type MindColor, type MindNodeData, type MindTree } from "./mind-map";
import { isUnder, keysAt, moveBranch, removeBranches, setColor, setFolded, setLayout, setText, unfold, type MindChange } from "./mind-ops";
import { isFolderColor, type ElementInput, type ElementRecord, type SaveBatch } from "./model";

/** how many nodes one add takes at most (AI 生成's add_nodes, the Claude connector's add_to_mindmap) */
export const MIND_ADD_MAX = 500;
/** how many nodes one change changes at most (update_nodes, update_mindmap) */
export const MIND_CHANGE_MAX = 200;

/** a branch to add: a node's words, a name for it within this change (`ref`), and the nodes under it */
export interface MindDraftNode { text: string; ref?: string; children?: MindDraftNode[] }

/**
 * A change to one node. `parent`: the node it is moved under; `after`: the sibling it goes after (null: first; absent:
 * last when it moves to another parent, where it is otherwise); `color`: a main branch's (null: none); `layout`: the
 * centre's ("balanced": branches on both sides, "radial": all around it)
 */
export interface MindNodeChange {
  text?: string; parent?: string; after?: string | null; color?: MindColor | null; folded?: boolean; layout?: "right" | "radial" | "balanced";
}

type Node = ElementInput & { data: MindNodeData };

/**
 * One change to a mind map made without its page (AI 生成, the Claude connector), as SpaceDraft is for a free board:
 * nodes added, changed, moved and deleted on the map as read, sent in one atomic save (`batch`) with each node's base
 * version, so nobody's newer edit is overwritten. What cannot be done is a DraftError, in words for whoever asked, and
 * leaves the draft as it was.
 */
export class MindDraft extends ItemDraft<Node, { id: string; ref?: string }> {
  constructor(records: readonly Pick<ElementRecord, "id" | "kind" | "text" | "data" | "version">[]) {
    super();
    this.load(mindNodesOf(records).map((r) => ({ item: { id: r.id, kind: "node" as const, text: r.text, data: r.data }, version: r.version })));
  }

  /** the map as drawn now */
  tree(): MindTree<Node> {
    const tree = mindTree([...this.items.values()]);
    if (!tree) throw new DraftError("這張心智圖沒有中心主題");
    return tree;
  }

  /** a node by its id, or by the ref it was added with in this draft */
  private find(idOrRef: string): string {
    const id = this.refs.get(idOrRef) ?? idOrRef;
    if (!this.items.has(id)) throw new DraftError(`這張心智圖裡沒有節點 ${idOrRef}`);
    return id;
  }

  private words(text: string): string {
    if (text.trim() === "") throw new DraftError("節點的字不能是空的");
    if (text.length > MIND_TEXT_MAX) throw new DraftError(`節點的字最多 ${MIND_TEXT_MAX} 字（長的內容拆成子節點，或寫成文章）`);
    return text;
  }

  /** where among `parent`'s children (without `id`) a node goes after `after` (null: first; undefined: last) */
  private placeAt(tree: MindTree<Node>, parent: string, after: string | null | undefined, id?: string): number {
    const kids = (tree.childrenOf.get(parent) ?? []).filter((k) => k.id !== id);
    if (after === undefined) return kids.length;
    if (after === null) return 0;
    const afterId = this.refs.get(after) ?? after;
    const i = kids.findIndex((k) => k.id === afterId);
    if (i < 0) throw new DraftError(`${after} 不是 ${parent} 底下的節點`);
    return i + 1;
  }

  /**
   * branches under `parent` (an id, or a ref added before), after its child `after` (null: first; absent: last),
   * with every node under them; a folded parent is opened. The ids of the branches added
   */
  add(parent: string, branches: readonly MindDraftNode[], o: { after?: string | null } = {}): string[] {
    return this.attempt(() => {
      let count = 0;
      const check = (items: readonly MindDraftNode[]) => {
        for (const item of items) {
          if (++count > MIND_ADD_MAX) throw new DraftError(`一次最多加 ${MIND_ADD_MAX} 個節點；請分幾次加`);
          this.words(item.text);
          check(item.children ?? []);
        }
      };
      check(branches);
      if (count === 0) return [];
      const parentId = this.find(parent);
      const tree = this.tree();
      const at = this.placeAt(tree, parentId, o.after);
      const kids = tree.childrenOf.get(parentId) ?? [];
      const { orders, others } = keysAt(kids, at, branches.length);
      const changes: MindChange[] = [...unfold(tree, parentId), ...others];
      const write = (item: MindDraftNode, under: string, order: string): string => {
        const node = buildMindNode({ id: newElementId(), text: item.text, parent: under, order }) as Node;
        if (item.ref !== undefined) {
          if (this.refs.has(item.ref)) throw new DraftError(`ref「${item.ref}」用了兩次`);
          this.refs.set(item.ref, node.id);
        }
        this.created.push({ id: node.id, ...(item.ref !== undefined ? { ref: item.ref } : {}) });
        changes.push({ id: node.id, before: null, after: node });
        let key: string | null = null;
        for (const c of item.children ?? []) write(c, node.id, (key = orderBetween(key, null)));
        return node.id;
      };
      const ids = branches.map((b, i) => write(b, parentId, orders[i]!));
      this.apply(changes);
      return ids;
    });
  }

  /** changes one node; `version`: the one it was read at (a node changed since is a conflict, and nothing is written) */
  update(id: string, version: number, c: MindNodeChange): void {
    this.attempt(() => {
      const nodeId = this.find(id);
      if (this.versions.has(nodeId)) this.versions.set(nodeId, version);
      if (c.text !== undefined) this.apply(setText(this.tree(), nodeId, this.words(c.text)));
      if (c.parent !== undefined || c.after !== undefined) this.move(nodeId, c.parent, c.after);
      if (c.color !== undefined) {
        const tree = this.tree();
        if (c.color !== null && !isFolderColor(c.color)) throw new DraftError(`沒有「${c.color}」這個顏色`);
        if (tree.parentOf.get(nodeId) !== tree.root.id) throw new DraftError(`${id} 不是主分支：只有主分支（中心底下那一層）可以設顏色`);
        this.apply(setColor(tree, nodeId, c.color ?? undefined));
      }
      if (c.folded !== undefined) {
        const tree = this.tree();
        if (c.folded && !(tree.childrenOf.get(nodeId)?.length)) throw new DraftError(`${id} 沒有子節點，不能收合`);
        this.apply(setFolded(tree, nodeId, c.folded));
      }
      if (c.layout !== undefined) {
        const tree = this.tree();
        if (nodeId !== tree.root.id) throw new DraftError("只有中心主題可以設 layout");
        this.apply(setLayout(tree, c.layout === "balanced" ? undefined : c.layout));
      }
    });
  }

  private move(id: string, parent: string | undefined, after: string | null | undefined) {
    const tree = this.tree();
    if (id === tree.root.id) throw new DraftError("中心主題不能搬");
    const now = tree.parentOf.get(id)!;
    const to = parent === undefined ? now : this.find(parent);
    // told its own parent again, without a place: it stays where it is
    if (to === now && after === undefined) return;
    if (isUnder(tree, to, id)) throw new DraftError(`不能把 ${id} 搬到它自己底下`);
    const kids = (tree.childrenOf.get(to) ?? []).filter((k) => k.id !== id);
    const at = this.placeAt(tree, to, to === now && after === undefined ? undefined : after, id);
    const changes = moveBranch(tree, id, to, kids[at]?.id ?? null);
    if (!changes) throw new DraftError(`不能把 ${id} 搬到那裡`);
    this.apply(changes);
  }

  /** deletes nodes with every node under them (never the centre); the ids deleted */
  remove(ids: readonly string[]): string[] {
    return this.attempt(() => {
      const tree = this.tree();
      const found = ids.map((id) => this.find(id));
      if (found.includes(tree.root.id)) throw new DraftError("中心主題不能刪");
      const changes = removeBranches(tree, found);
      this.apply(changes);
      return changes.map((c) => c.id);
    });
  }

  /** the version a node was read at, by whoever asked for the change (not as loaded here): a node not on the map is refused */
  override expect(id: string, version: number) {
    const nodeId = this.find(id);
    if (this.versions.has(nodeId)) this.versions.set(nodeId, version);
  }
}
