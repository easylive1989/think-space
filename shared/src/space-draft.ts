import {
  withCardTitle,
  buildArrow, buildArticleCard, buildCard, buildHighlightCard, buildEmbed, buildFrame, buildImage, buildPageCard, indicesAfter, pageCardContent, pageCardOf, routeArrow,
  type CardKind,
} from "./elements";
import { embedText, parseEmbedUrl } from "./embeds";
import { libraryElements, type LibraryItem } from "./library-items";
import { MENTION_RE } from "./links";
import {
  buildDraw, buildLine, buildShape, buildText, labelFor, placeLabel, retext, strokeHex,
  type Arrowhead, type ContainerShape, type Point,
} from "./native-elements";
import type { ElementInput, ElementRecord, SaveBatch, SpaceRecord } from "./model";

type Data = Record<string, any>;
/** the most one save takes (http/validation.ts) */
const MAX_WRITE = 2000;
const dataOf = (el: ElementInput) => el.data as Data;

import { DraftError } from "./draft-error";

export { DraftError };

/**
 * One change to a space made without a canvas (think CLI, the Claude connector): everything added, updated and
 * deleted goes out in a single save (`batch`), each element with the server version it was based on, so nobody's
 * newer edit is overwritten (the server reports a conflict, and being atomic, writes nothing).
 */
export class SpaceDraft {
  private current = new Map<string, ElementInput>();
  private versions = new Map<string, number>();
  private upserts = new Map<string, ElementInput>();
  private deletes = new Set<string>();
  private lastIndex: string | null;
  /** the highlights shown here (their cards' card ids), and those this draft puts here */
  private highlightsHere = new Set<string>();
  readonly warnings: string[] = [];
  /** ids of the elements this draft adds, in order (refs in `think apply` resolve to these) */
  readonly created: string[] = [];

  /**
   * `after`: the highest z-order index the space ever held, its deleted elements' too (the server's
   * ElementRepository.topIndex): what is added goes above it, since an open canvas still holding a deleted element
   * would renumber one that shares its index, and save that back as its own change.
   */
  constructor(readonly space: SpaceRecord, records: ElementRecord[], readonly revision: number, after: string | null = null) {
    for (const r of records) {
      this.current.set(r.id, { id: r.id, kind: r.kind, text: r.text, data: r.data });
      this.versions.set(r.id, r.version);
      if (r.kind === "quote" && r.cardId) this.highlightsHere.add(r.cardId);
    }
    const indices = records.map((r) => (r.data as Data).index).filter((i): i is string => typeof i === "string");
    if (after !== null) indices.push(after);
    this.lastIndex = indices.sort().at(-1) ?? null;
  }

  private nextIndex(): string {
    const [index] = indicesAfter(this.lastIndex, 1);
    this.lastIndex = index!;
    return index!;
  }

  get(id: string): ElementInput {
    const el = this.current.get(id);
    if (!el || this.deletes.has(id)) throw new DraftError(`這個白板裡沒有元素 ${id}`);
    return el;
  }

  private put(el: ElementInput) {
    this.current.set(el.id, el);
    this.upserts.set(el.id, el);
  }

  private frame(frameId: string | null | undefined): string | null {
    if (!frameId) return null;
    if (this.get(frameId).kind !== "frame") throw new DraftError(`${frameId} 不是框`);
    return frameId;
  }

  addCard(kind: CardKind, o: { text: string; title?: string; x: number; y: number; width?: number; height?: number; color?: string; frame?: string | null }): string {
    const card = buildCard({ kind, text: o.text, title: o.title, x: o.x, y: o.y, width: o.width, height: o.height, color: o.color, frameId: this.frame(o.frame), index: this.nextIndex() });
    this.put(card);
    this.created.push(card.id);
    return card.id;
  }

  /** a 文章卡: only the article's id; its title and a line of it are looked up when drawn */
  addArticleCard(o: { articleId: string; x: number; y: number; frame?: string | null }): string {
    return this.added(buildArticleCard({ articleId: o.articleId, x: o.x, y: o.y, frameId: this.frame(o.frame), index: this.nextIndex() }));
  }

  /**
   * a card of a highlight (畫線卡), showing it as it is: marked with the highlight's id (QuoteCardData.highlight), which the
   * server takes to make it that highlight's card (domain/highlight-card). A space shows a highlight once.
   */
  addHighlight(h: Parameters<typeof buildHighlightCard>[0], label: string, o: { x: number; y: number; frame?: string | null }): string {
    if (this.highlightsHere.has(h.id)) throw new DraftError(`這個白板已經有畫線 ${h.id} 的卡了（一條畫線在一個白板只放一張）`);
    const card = buildHighlightCard(h, label, { existing: [], center: { x: 0, y: 0 } });
    const d = dataOf(card);
    Object.assign(d, { x: o.x, y: o.y, index: this.nextIndex(), frameId: this.frame(o.frame), customData: { ...d.customData, highlight: h.id } });
    this.highlightsHere.add(h.id);
    return this.added(card);
  }

  addFrame(o: { name: string; x: number; y: number; width: number; height: number }): string {
    const frame = buildFrame({ ...o, index: this.nextIndex() });
    this.put(frame);
    this.created.push(frame.id);
    return frame.id;
  }

  addImage(o: { fileId: string; title: string; x: number; y: number; width: number; height: number; frame?: string | null }): string {
    const img = buildImage({ ...o, frameId: this.frame(o.frame), index: this.nextIndex() });
    this.put(img);
    this.created.push(img.id);
    return img.id;
  }

  addEmbed(o: { url: string; title: string; x: number; y: number; width?: number; height?: number; frame?: string | null }): string {
    if (!parseEmbedUrl(o.url)) throw new DraftError(`無法嵌入「${o.url}」：要是 http:// 或 https:// 開頭的網址`);
    const embed = buildEmbed({ ...o, frameId: this.frame(o.frame), index: this.nextIndex() });
    this.put(embed);
    this.created.push(embed.id);
    return embed.id;
  }

  /** a 互動頁卡 (page card): an uploaded HTML page, shown by `title`, maybe with an image (a file id) until started */
  addPage(o: { pageId: string; title: string; cover?: string; x: number; y: number; width?: number; height?: number; frame?: string | null }): string {
    const card = buildPageCard({ ...o, frameId: this.frame(o.frame), index: this.nextIndex() });
    this.put(card);
    this.created.push(card.id);
    return card.id;
  }

  /**
   * an item of the Excalidraw library (素材庫), its top-left at (x, y), as Excalidraw places one: native elements
   * grouped as one. `anchor`: the element an arrow to the item binds to, or null when it has none
   */
  addLibraryItem(item: LibraryItem, o: { x: number; y: number; frame?: string | null }): { ids: string[]; anchor: string | null } {
    const { elements, anchor } = libraryElements(item, { x: o.x, y: o.y, frame: this.frame(o.frame) });
    if (this.upserts.size + elements.length > MAX_WRITE) {
      throw new DraftError(`一次最多寫入 ${MAX_WRITE} 個元素，這個素材有 ${elements.length} 個；請分幾次放`);
    }
    for (const el of elements) {
      this.put({ ...el, data: { ...dataOf(el), index: this.nextIndex() } });
      this.created.push(el.id);
    }
    return { ids: elements.map((e) => e.id), anchor };
  }

  /** a rectangle, diamond or ellipse, its label in it; `ids`: the shape, then its label */
  addShape(o: { shape: ContainerShape; x: number; y: number; width?: number; height?: number; stroke?: string; fill?: string; label?: string; frame?: string | null }): { id: string; ids: string[] } {
    const frameId = this.frame(o.frame);
    const els = buildShape({ ...o, frameId, index: this.nextIndex(), labelIndex: o.label?.trim() ? this.nextIndex() : null });
    for (const el of els) this.added(el);
    return { id: els[0]!.id, ids: els.map((e) => e.id) };
  }

  addText(o: { text: string; x: number; y: number; fontSize?: number; color?: string; frame?: string | null }): string {
    return this.added(buildText({ ...o, frameId: this.frame(o.frame), index: this.nextIndex() }));
  }

  /** a line (an arrow with an arrowhead) through points on the space, joined to nothing */
  addLine(o: { points: Point[]; arrowhead?: Arrowhead; stroke?: string; frame?: string | null }): string {
    return this.added(buildLine({ ...o, frameId: this.frame(o.frame), index: this.nextIndex() }));
  }

  addDraw(o: { points: Point[]; stroke?: string; frame?: string | null }): string {
    return this.added(buildDraw({ ...o, frameId: this.frame(o.frame), index: this.nextIndex() }));
  }

  private added(el: ElementInput): string {
    this.put(el);
    this.created.push(el.id);
    return el.id;
  }

  /** the words bound in an element (a shape's, an arrow's), or undefined */
  private labelOf(id: string): ElementInput | undefined {
    for (const b of (dataOf(this.get(id)).boundElements ?? []) as { id: string; type: string }[]) {
      if (b.type === "text" && this.current.has(b.id) && !this.deletes.has(b.id)) return this.get(b.id);
    }
    return undefined;
  }

  /** a shape's or an arrow's words: changed, added, or (to "") taken away */
  private setLabel(id: string, text: string) {
    const el = this.get(id);
    const old = this.labelOf(id);
    if (text.trim() === "") {
      if (!old) return;
      this.dropLabel(id, old.id);
      return;
    }
    const { container, label } = labelFor(el, text, { index: old ? null : this.nextIndex(), label: old });
    this.put(container);
    if (old) {
      const d = dataOf(old);
      this.put({ ...label, data: { ...dataOf(label), version: (d.version ?? 1) + 1, updated: Date.now() } });
    } else {
      this.put(label);
      this.created.push(label.id);
    }
  }

  private dropLabel(containerId: string, labelId: string) {
    const c = this.get(containerId);
    const bound = ((dataOf(c).boundElements ?? []) as { id: string }[]).filter((b) => b.id !== labelId);
    this.put({ ...c, data: { ...dataOf(c), boundElements: bound.length ? bound : null } });
    this.delete(labelId);
  }

  /** an element's label back in its middle, after it moved or changed size */
  private replaceLabel(id: string) {
    const label = this.labelOf(id);
    if (label) this.put(placeLabel(this.get(id), label));
  }

  /**
   * several elements moved by the same amount, as one (an item from the library): shifted as they are, arrows among
   * them included (their bends kept); only arrows from outside are redrawn to follow
   */
  move(ids: string[], dx: number, dy: number) {
    if (dx === 0 && dy === 0) return;
    const unit = new Set(ids);
    for (const id of ids) {
      const el = this.get(id);
      const d = dataOf(el);
      this.put({ ...el, data: { ...d, x: d.x + dx, y: d.y + dy, version: (d.version ?? 1) + 1, updated: Date.now() } });
    }
    for (const id of ids) this.rerouteArrowsOf(id, unit);
  }

  addArrow(fromId: string, toId: string, o: { label?: string; stroke?: string } = {}): string {
    if (fromId === toId) throw new DraftError("箭頭的兩端不能是同一個元素");
    const stroke = o.stroke === undefined ? undefined : strokeHex(o.stroke);
    const { arrow, from, to } = buildArrow({ from: this.get(fromId), to: this.get(toId), index: this.nextIndex() });
    this.put(stroke ? { ...arrow, data: { ...dataOf(arrow), strokeColor: stroke } } : arrow);
    this.put(from);
    this.put(to);
    this.created.push(arrow.id);
    if (o.label !== undefined && o.label.trim() !== "") this.setLabel(arrow.id, o.label);
    return arrow.id;
  }

  update(id: string, c: {
    text?: string; x?: number; y?: number; width?: number; height?: number;
    color?: string; title?: string; name?: string; frame?: string | null; label?: string;
    /** an embed's link: one parseEmbedUrl takes */
    url?: string;
  }) {
    const el = this.get(id);
    const data = { ...dataOf(el) };
    let text = el.text;
    // a highlight's card says what its highlight says: the server keeps it so, whatever is sent
    if (el.kind === "quote" && [c.text, c.color, c.title, c.name, c.url].some((v) => v !== undefined)) {
      throw new DraftError(`${id} 是畫線卡：畫線卡請在網站上改（文字、出處、顏色）；這裡只能移動、改大小、放進框`);
    }
    const freeText = el.kind === "shape" && data.type === "text" && !data.containerId;
    const labelled = el.kind === "shape" && ["rectangle", "diamond", "ellipse", "arrow"].includes(data.type);
    if (c.label !== undefined && !labelled) throw new DraftError(`${id} 不是矩形、菱形、橢圓或箭頭，不能改 label`);
    for (const k of ["x", "y", "width", "height"] as const) if (c[k] !== undefined) data[k] = c[k];
    if (c.text !== undefined) {
      if (freeText) {
        const changed = retext({ ...el, data }, c.text);
        text = changed.text;
        Object.assign(data, changed.data);
      } else if (el.kind !== "sticky") {
        throw new DraftError(`${id} 不是便利貼或文字，不能改文字（圖形與箭頭改 label，框改名稱，圖片、嵌入與互動頁改標題）`);
      } else {
        text = c.text;
      }
    }
    if (c.color !== undefined) {
      if (el.kind !== "sticky") throw new DraftError(`只有便利貼可以改顏色`);
      data.backgroundColor = c.color;
    }
    if (c.url !== undefined) {
      if (el.kind !== "embed") throw new DraftError(`${id} 不是嵌入，不能改網址`);
      const target = parseEmbedUrl(c.url);
      if (!target) throw new DraftError(`無法嵌入這個網址：${c.url}`);
      data.link = target.url;
      const title = typeof data.customData?.title === "string" ? data.customData.title : "";
      text = embedText(title, target.url);
    }
    if (c.title !== undefined && el.kind === "sticky") {
      // a sticky note's title is its own plain line, apart from its text; "" takes it off
      data.customData = withCardTitle({ ...(data.customData ?? {}) }, c.title);
    } else if (c.title !== undefined) {
      if (el.kind !== "image" && el.kind !== "embed" && el.kind !== "page") throw new DraftError(`${id} 不是便利貼、圖片、嵌入或互動頁，不能改標題`);
      const card = el.kind === "page" ? pageCardOf(data) : undefined;
      if (card) {
        // a page card's text is its name, as the server writes it
        const content = pageCardContent({ ...card, title: c.title });
        text = content.text;
        data.customData = content.customData;
      } else {
        // an embed's text is its title and link, like the canvas saves it
        text = el.kind === "embed" ? embedText(c.title, parseEmbedUrl(String(data.link))?.url ?? String(data.link)) : c.title;
        data.customData = { ...data.customData, title: el.kind === "embed" ? c.title.trim() : c.title };
      }
    }
    if (c.name !== undefined) {
      if (el.kind !== "frame") throw new DraftError(`${id} 不是框，不能改名稱`);
      text = c.name;
      data.name = c.name;
    }
    if (c.frame !== undefined) data.frameId = this.frame(c.frame);
    data.version = (data.version ?? 1) + 1;
    data.updated = Date.now();
    this.put({ ...el, text, data });
    const label = this.labelOf(id);
    if (c.label !== undefined) this.setLabel(id, c.label);
    // a label in a resized shape is wrapped again (the shape may grow), and one in a shape put in another frame goes along
    else if (label && (c.width !== undefined || c.height !== undefined || c.frame !== undefined)) {
      const t = dataOf(label);
      this.setLabel(id, typeof t.originalText === "string" ? t.originalText : label.text);
    }
    const grew = dataOf(this.get(id)).height !== data.height;
    if (grew || ["x", "y", "width", "height"].some((k) => c[k as keyof typeof c] !== undefined)) {
      this.replaceLabel(id);
      this.rerouteArrowsOf(id);
    }
  }

  /** arrows bound to a moved or resized element are redrawn so they still meet it */
  private rerouteArrowsOf(id: string, keep: ReadonlySet<string> = new Set()) {
    for (const b of (dataOf(this.get(id)).boundElements ?? []) as { id: string; type: string }[]) {
      if (b.type !== "arrow" || keep.has(b.id) || !this.current.has(b.id) || this.deletes.has(b.id)) continue;
      const arrow = this.get(b.id);
      const d = dataOf(arrow);
      const from = d.startBinding?.elementId;
      const to = d.endBinding?.elementId;
      if (!from || !to || !this.current.has(from) || !this.current.has(to)) continue;
      this.put(routeArrow(arrow, this.get(from), this.get(to)));
      this.replaceLabel(b.id);
    }
  }

  delete(id: string) {
    const el = this.get(id);
    const data = dataOf(el);
    // added in this draft: never saved, so simply not added
    if (this.versions.has(id)) this.deletes.add(id);
    else {
      this.current.delete(id);
      const at = this.created.indexOf(id);
      if (at >= 0) this.created.splice(at, 1);
    }
    this.upserts.delete(id);
    // a label taken away on its own: its shape no longer holds it
    if (data.type === "text" && typeof data.containerId === "string" && this.current.has(data.containerId) && !this.deletes.has(data.containerId)) {
      const c = this.get(data.containerId);
      const bound = ((dataOf(c).boundElements ?? []) as { id: string }[]).filter((b) => b.id !== id);
      if (bound.length !== (dataOf(c).boundElements ?? []).length) this.put({ ...c, data: { ...dataOf(c), boundElements: bound.length ? bound : null } });
    }
    // a shape's or an arrow's words go with it
    for (const b of (data.boundElements ?? []) as { id: string; type: string }[]) {
      if (b.type === "text" && this.current.has(b.id) && !this.deletes.has(b.id) && dataOf(this.get(b.id)).containerId === id) this.delete(b.id);
    }
    // an arrow to nothing is noise: arrows attached to a deleted element go with it
    for (const b of (data.boundElements ?? []) as { id: string; type: string }[]) {
      if (b.type === "arrow" && this.current.has(b.id) && !this.deletes.has(b.id)) this.delete(b.id);
    }
    // a deleted arrow no longer counts as bound to its ends
    if (data.type === "arrow") {
      for (const end of [data.startBinding?.elementId, data.endBinding?.elementId]) {
        if (!end || !this.current.has(end) || this.deletes.has(end)) continue;
        const other = this.get(end);
        const od = dataOf(other);
        this.put({ ...other, data: { ...od, boundElements: (od.boundElements ?? []).filter((x: { id: string }) => x.id !== id) } });
      }
    }
    // elements inside a deleted frame stay, outside any frame (as on the canvas)
    if (el.kind === "frame") {
      for (const other of this.current.values()) {
        if (!this.deletes.has(other.id) && dataOf(other).frameId === id) this.put({ ...other, data: { ...dataOf(other), frameId: null } });
      }
    }
  }

  /**
   * the version of an element the change was made from, as whoever asked for it read it (not as loaded here): a
   * change to an element someone has changed since is a conflict, and the save writes nothing
   */
  expect(id: string, version: number) {
    this.get(id);
    this.versions.set(id, version);
  }

  /** the save: atomic, so an arrow and its two ends (or a delete and what it unbinds) land together or not at all */
  batch(): SaveBatch {
    const ids = [...this.upserts.keys(), ...this.deletes];
    return {
      upserts: [...this.upserts.values()], deletes: [...this.deletes],
      base: Object.fromEntries(ids.map((id) => [id, this.versions.get(id) ?? 0])), atomic: true,
    };
  }

  mentionsOf(text: string): string[] {
    return [...new Set([...text.matchAll(MENTION_RE)].map((m) => m[1]!))];
  }
}
