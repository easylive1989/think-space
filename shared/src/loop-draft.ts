import { DraftError } from "./draft-error";
import { ItemDraft } from "./item-draft";
import { newElementId } from "./elements";
import { isDiagramColor, type DiagramColor } from "./diagram-color";
import {
  LOOP_ADD_LINKS_MAX, LOOP_KEY_MAX, LOOP_NAME_MAX, LOOP_NOTES_MAX, LOOP_PASTE_MAX, LOOP_TEXT_MAX, buildLoopLink, buildLoopNode, findLoopLink, isLoopSign,
  loopDiagramOf, loopItemsOf, type LoopDiagram, type LoopItem, type LoopLink, type LoopSign,
} from "./loop-diagram";
import { loopKey, loopsOf } from "./loop-find";
import { parseLoopPaste } from "./loop-mermaid";
import { loopOrdersAfter, loopWords, pasteLoops, removeLoopItems, setLoopNote, type LoopChange } from "./loop-ops";
import type { ElementRecord, SaveBatch } from "./model";

/** how many elements one change changes at most (update_loopdiagram, delete_from_loopdiagram) */
export const LOOP_CHANGE_MAX = 200;

/** a variable to add: its words, a name for it within this change (`ref`), its colour (none unless said) */
export interface LoopDraftVariable { text: string; ref?: string; color?: DiagramColor }
/** a link to add from a cause to its effect (by id, or by a ref added before): + unless said, not delayed unless said */
export interface LoopDraftLink { from: string; to: string; sign?: LoopSign; delay?: boolean }
/** a loop's name ("" or null: none) or its mark hidden, the loop named by the ids of the links it goes along */
export interface LoopDraftNote { links: readonly string[]; name?: string | null; hidden?: boolean }
/**
 * A change to one element: a variable's words and colour (null: none); a link's sign, delay, way round and variables;
 * the chart's loops (their names and hidden marks)
 */
export interface LoopItemChange {
  text?: string; color?: DiagramColor | null;
  sign?: LoopSign; delay?: boolean; reverse?: true; from?: string; to?: string;
  loops?: readonly LoopDraftNote[];
}

type Diagram = LoopDiagram<LoopItem>;
type Kind = LoopItem["kind"];
const KIND_NAMES: Record<Kind, string> = { node: "變數", link: "連線", chart: "系統循環圖的設定" };
const FIELDS: Record<Kind, (keyof LoopItemChange)[]> = {
  node: ["text", "color"],
  link: ["sign", "delay", "reverse", "from", "to"],
  chart: ["loops"],
};
const ALL_FIELDS = Object.values(FIELDS).flat();

/**
 * One change to a causal loop diagram made without its page (AI 生成, the Claude connector), as MindDraft is for a
 * mind map: variables and links added (one by one, or pasted as Mermaid), changed and deleted, and loops named, on
 * the diagram as read, by the page's own rules (shared/src/loop-ops.ts), sent in one atomic save (`batch`) with each
 * element's base version, so nobody's newer edit is overwritten. What cannot be done is a DraftError, in words for
 * whoever asked, and leaves the draft as it was. Unlike the page nothing is cut short or passed over: words too long, a
 * variable as one there, a link to itself or a second the same way are refused.
 */
export class LoopDraft extends ItemDraft<LoopItem, { id: string; kind: "node" | "link"; ref?: string }> {
  constructor(records: readonly Pick<ElementRecord, "id" | "kind" | "text" | "data" | "version">[]) {
    super();
    this.load(loopItemsOf(records).map((r) => ({ item: { id: r.id, kind: r.kind, text: r.text, data: r.data } as LoopItem, version: r.version })));
  }

  /** the diagram as drawn now */
  diagram(): Diagram {
    return loopDiagramOf([...this.items.values()]);
  }

  /** the loops found, kept while only the chart changes (naming many loops finds them once) */
  private found: ReturnType<typeof loopsOf> | null = null;
  private loops(d: Diagram) {
    return (this.found ??= loopsOf(d));
  }

  /** the changes the diagram takes (the page's actions, shared/src/loop-ops.ts): the loops found again unless only
   * the chart changed */
  protected override apply(changes: readonly LoopChange[]) {
    if (changes.some((c) => (c.after ?? c.before)?.kind !== "chart")) this.found = null;
    super.apply(changes);
  }
  protected override rolledBack() {
    this.found = null;
  }

  /** an element of the diagram as drawn, by its id or by the ref it was added with in this draft */
  private find(idOrRef: string, d: Diagram): { id: string; kind: Kind } {
    const id = this.refs.get(idOrRef) ?? idOrRef;
    if (d.byId.has(id)) return { id, kind: "node" };
    if (d.linkById.has(id)) return { id, kind: "link" };
    if (d.chart?.id === id) return { id, kind: "chart" };
    throw new DraftError(`這張系統循環圖裡沒有 ${idOrRef}`);
  }

  private variableOf(idOrRef: string, d: Diagram): string {
    const found = this.find(idOrRef, d);
    if (found.kind !== "node") throw new DraftError(`${idOrRef} 是${KIND_NAMES[found.kind]}，不是變數`);
    return found.id;
  }

  private wordsOf(d: Diagram, id: string) {
    const n = d.byId.get(id);
    return n ? loopWords(n.text) || id : id;
  }

  /** a variable's words as typed: not empty, at most LOOP_TEXT_MAX, not another variable's (`self`: the one it is) */
  private text(typed: string, d: Diagram, self?: string): string {
    if (typeof typed !== "string" || loopWords(typed) === "") throw new DraftError("變數的字不能是空的");
    if (typed.length > LOOP_TEXT_MAX) {
      throw new DraftError(`變數的字最多 ${LOOP_TEXT_MAX.toLocaleString("en-US")} 字（變數是一個量的名稱，例如「閱讀量」；長的說明寫成文章，再提及它）`);
    }
    const words = loopWords(typed);
    const other = d.nodes.find((n) => n.id !== self && loopWords(n.text) === words);
    if (other) {
      throw new DraftError(`已經有一個「${words}」的變數（${other.id}）：要連到它用它的 id，要改它用 update，不要再加一個一樣的`);
    }
    return typed;
  }

  private color(color: DiagramColor | null | undefined): DiagramColor | undefined {
    if (color !== undefined && color !== null && !isDiagramColor(color)) throw new DraftError(`沒有「${String(color)}」這個顏色`);
    return color ?? undefined;
  }

  private sign(sign: LoopSign | undefined): LoopSign {
    if (sign !== undefined && !isLoopSign(sign)) throw new DraftError(`沒有「${String(sign)}」這種記號（只有 "+" 與 "-"）`);
    return sign ?? "+";
  }

  private delay(delay: boolean | undefined): boolean | undefined {
    if (delay !== undefined && typeof delay !== "boolean") throw new DraftError("delay 只能是 true 或 false");
    return delay;
  }

  /** refused: a link to itself, or a second from the same cause to the same effect (`self`: the link it is) */
  private linkOk(d: Diagram, from: string, to: string, self?: string, asked = `${from} 到 ${to}`) {
    if (from === to) throw new DraftError(`${asked}：連線不能從一個變數連到它自己`);
    const there = findLoopLink(d, from, to);
    if (there && there.id !== self) {
      throw new DraftError(`已經有一條「${this.wordsOf(d, from)}」到「${this.wordsOf(d, to)}」的連線（${there.id}）：要改它的記號或延遲用 update`);
    }
  }

  private named(ref: string | undefined, id: string, kind: "node" | "link") {
    if (ref !== undefined) {
      if (this.refs.has(ref)) throw new DraftError(`ref「${ref}」用了兩次`);
      this.refs.set(ref, id);
    }
    this.created.push({ id, kind, ...(ref !== undefined ? { ref } : {}) });
  }

  /**
   * Variables and links, one by one: the variables (after every one there, in the order given), then the links between
   * them and the variables there. Words as a variable's there already are refused (link to that one by its id). The ids
   * added.
   */
  add(o: { variables?: readonly LoopDraftVariable[]; links?: readonly LoopDraftLink[] }): { variables: string[]; links: string[] } {
    return this.attempt(() => {
      const variables = o.variables ?? [];
      const links = o.links ?? [];
      if (variables.length > LOOP_PASTE_MAX) throw new DraftError(`一次最多加 ${LOOP_PASTE_MAX} 個變數；請分幾次加`);
      if (links.length > LOOP_ADD_LINKS_MAX) throw new DraftError(`一次最多加 ${LOOP_ADD_LINKS_MAX.toLocaleString("en-US")} 條連線；請分幾次加`);
      const orders = loopOrdersAfter(this.diagram(), variables.length + links.length);
      let at = 0;

      const variableIds = variables.map((v) => {
        const node = buildLoopNode({ id: newElementId(), text: this.text(v.text, this.diagram()), color: this.color(v.color), order: orders[at++]! });
        this.named(v.ref, node.id, "node");
        this.apply([{ id: node.id, before: null, after: node }]);
        return node.id;
      });

      const linkIds = links.map((l) => {
        const d = this.diagram();
        const from = this.variableOf(l.from, d);
        const to = this.variableOf(l.to, d);
        this.linkOk(d, from, to, undefined, `${l.from} 到 ${l.to}`);
        const link = buildLoopLink({ id: newElementId(), from, to, order: orders[at++]!, sign: this.sign(l.sign), delay: this.delay(l.delay) });
        this.named(undefined, link.id, "link");
        this.apply([{ id: link.id, before: null, after: link }]);
        return link.id;
      });
      return { variables: variableIds, links: linkIds };
    });
  }

  /**
   * A paste as the page takes it (shared/src/loop-mermaid.ts): a Mermaid flowchart whose links say + or − (and 延遲),
   * or a variable a line. A variable whose words are those of one there is that one, and a link there already (the same
   * way) is not made again. Unlike the page's paste nothing is passed over: a line not understood, too much, words too
   * long or a link to itself are refused. Each variable's ref is its Mermaid id. The variables added, and the ones there
   * it was joined to (`matched`).
   */
  paste(text: string): { variables: string[]; matched: { ref: string; id: string }[] } {
    return this.attempt(() => {
      const read = parseLoopPaste(text);
      if (!read || read.paste.nodes.length === 0) throw new DraftError("這段 Mermaid 裡沒有變數");
      if (read.skipped) {
        throw new DraftError(
          `Mermaid 有 ${read.skipped} 行看不懂（只收 flowchart 的變數與連線，線上寫 + 或 −，延遲的加「延遲」，例如 flowchart LR 換行 A[閱讀量] -->|"+"| B[想法] 換行 B -->|"− 延遲"| C[時間]）`,
        );
      }
      if (read.truncated) {
        throw new DraftError(`一次最多加 ${LOOP_PASTE_MAX} 個變數、${LOOP_ADD_LINKS_MAX.toLocaleString("en-US")} 條連線；請分幾次加`);
      }
      for (const n of read.paste.nodes) {
        if (loopWords(n.text) === "") throw new DraftError(`有變數沒有字（${n.key}）`);
        if (n.text.length > LOOP_TEXT_MAX) throw new DraftError(`變數的字最多 ${LOOP_TEXT_MAX.toLocaleString("en-US")} 字（${n.key}）`);
      }
      const d = this.diagram();
      const { changes, byKey } = pasteLoops(d, read.paste, newElementId);
      for (const l of read.paste.links) {
        if (l.from === l.to) throw new DraftError(`${l.from} 到 ${l.to}：連線不能從一個變數連到它自己`);
        if (byKey.get(l.from) === byKey.get(l.to)) {
          throw new DraftError(`${l.from} 到 ${l.to}：${l.from} 和 ${l.to} 的字一樣，是同一個變數，連線不能連到它自己`);
        }
      }
      const matched: { ref: string; id: string }[] = [];
      const added: string[] = [];
      for (const n of read.paste.nodes) {
        const id = byKey.get(n.key)!;
        if (d.byId.has(id)) {
          matched.push({ ref: n.key, id });
          if (this.refs.has(n.key) && this.refs.get(n.key) !== id) throw new DraftError(`ref「${n.key}」用了兩次`);
          this.refs.set(n.key, id);
        } else if (!added.includes(id)) {
          added.push(id);
          this.named(n.key, id, "node");
        } else {
          if (this.refs.has(n.key)) throw new DraftError(`ref「${n.key}」用了兩次`);
          this.refs.set(n.key, id);
        }
      }
      for (const c of changes) if (c.before === null && c.after?.kind === "link") this.named(undefined, c.id, "link");
      this.apply(changes);
      return { variables: added, matched };
    });
  }

  /** changes one element; `version`: the one it was read at (one changed since is a conflict, and nothing is written) */
  update(id: string, version: number, c: LoopItemChange): void {
    this.attempt(() => {
      const found = this.find(id, this.diagram());
      if (this.versions.has(found.id)) this.versions.set(found.id, version);
      const wrong = ALL_FIELDS.filter((k) => c[k] !== undefined && !FIELDS[found.kind].includes(k));
      if (wrong.length) {
        throw new DraftError(`${id} 是${KIND_NAMES[found.kind]}，沒有 ${wrong.join("、")}（可以改的是 ${FIELDS[found.kind].join("、")}）`);
      }
      if (found.kind === "node") this.updateVariable(found.id, c);
      else if (found.kind === "link") this.updateLink(id, found.id, c);
      else if (c.loops !== undefined) this.updateLoops(c.loops);
    });
  }

  private updateVariable(id: string, c: LoopItemChange) {
    const d = this.diagram();
    const n = d.byId.get(id)!;
    const text = c.text === undefined ? n.text : this.text(c.text, d, id);
    const color = c.color === undefined ? n.data.color : this.color(c.color);
    const data: Record<string, unknown> = { ...n.data, color };
    if (data.color === undefined) delete data.color;
    if (text !== n.text || JSON.stringify(data) !== JSON.stringify(n.data)) {
      this.apply([{ id, before: n, after: { ...n, text, data } as unknown as LoopItem }]);
    }
  }

  /**
   * A link changed at once to what it will be: its sign, delay and variables (turned round, or moved), its place kept.
   * Checked as it will be, so the order of the fields does not matter.
   */
  private updateLink(asked: string, id: string, c: LoopItemChange) {
    if (c.reverse !== undefined && c.reverse !== true) throw new DraftError("reverse 只能是 true");
    if (c.reverse && (c.from !== undefined || c.to !== undefined)) throw new DraftError("reverse 和 from、to 不能一起給");
    const d = this.diagram();
    const l = d.linkById.get(id)! as LoopLink;
    const from = c.reverse ? l.data.to : c.from === undefined ? l.data.from : this.variableOf(c.from, d);
    const to = c.reverse ? l.data.from : c.to === undefined ? l.data.to : this.variableOf(c.to, d);
    if (from !== l.data.from || to !== l.data.to) this.linkOk(d, from, to, id, asked);
    const sign = c.sign === undefined ? l.data.sign : this.sign(c.sign);
    const delay = c.delay === undefined ? !!l.data.delay : this.delay(c.delay)!;
    const data: Record<string, unknown> = { ...l.data, from, to, sign, delay: delay ? true : undefined };
    if (data.delay === undefined) delete data.delay;
    if (JSON.stringify(data) !== JSON.stringify(l.data)) this.apply([{ id, before: l, after: { ...l, data } as unknown as LoopItem }]);
  }

  /** loops named or their marks hidden, each named by the links it goes along (in any order) */
  private updateLoops(notes: readonly LoopDraftNote[]) {
    if (!Array.isArray(notes)) throw new DraftError("loops 要是一個清單：[{ links, name?, hidden? }]");
    for (const note of notes) {
      const d = this.diagram();
      if (!Array.isArray(note.links) || note.links.length === 0) throw new DraftError("每個迴路要給 links：它經過的每一條連線的 id");
      if (note.name !== undefined && note.name !== null && typeof note.name !== "string") throw new DraftError("迴路的名稱要是字");
      if (typeof note.name === "string" && note.name.replace(/\s+/g, " ").trim().length > LOOP_NAME_MAX) {
        throw new DraftError(`迴路的名稱最多 ${LOOP_NAME_MAX} 字（短的就好，例如「成長引擎」）`);
      }
      if (note.hidden !== undefined && typeof note.hidden !== "boolean") throw new DraftError("hidden 只能是 true 或 false");
      if (note.name === undefined && note.hidden === undefined) throw new DraftError("每個迴路要給 name 或 hidden");
      const found = this.loops(d);
      const key = loopKey(note.links.map((id: string) => this.refs.get(id) ?? id));
      const loop = found.loops.find((l) => l.key === key);
      if (!loop) {
        throw new DraftError(
          `${note.links.join("、")} 不是一個迴路：links 要剛好是一個迴路經過的每一條連線（read 的 loops 列出每個迴路的 links）${found.more ? `；迴路太多時只認得列出的前 ${found.loops.length} 個` : ""}`,
        );
      }
      if (key.length > LOOP_KEY_MAX) throw new DraftError(`這個迴路經過太多連線（${loop.links.length} 條），不能取名字或藏起標記`);
      const live = new Set(found.loops.map((l) => l.key));
      if (found.more) for (const kept of Object.keys(d.chart?.data.loops ?? {})) live.add(kept);
      const changes = setLoopNote(d, key, { name: note.name === null ? "" : note.name, hidden: note.hidden }, live, newElementId());
      const kept = (changes[0]?.after?.data as { loops?: object } | undefined)?.loops;
      if (kept && Object.keys(kept).length > LOOP_NOTES_MAX) {
        throw new DraftError(`迴路的名稱與藏起的標記最多 ${LOOP_NOTES_MAX} 個；先拿掉一些（name 給 null）再加`);
      }
      this.apply(changes);
    }
  }

  /** deletes variables, with every link they are on, and links; never the chart. The ids deleted */
  remove(ids: readonly string[]): string[] {
    return this.attempt(() => {
      const d = this.diagram();
      const found = ids.map((id) => {
        const f = this.find(id, d);
        if (f.kind === "chart") throw new DraftError(`${id} 是系統循環圖的設定（chart），不能刪`);
        return f.id;
      });
      const changes = removeLoopItems(d, found);
      this.apply(changes);
      return changes.map((c) => c.id);
    });
  }

}
