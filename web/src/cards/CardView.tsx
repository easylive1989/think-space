import { memo, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type WheelEvent } from "react";
import { defaultCardAlign } from "@think/shared";
import type { CardData } from "../canvas/element-mapping";
import { editingCard, useEditingCard } from "./card-store";
import { mentionIds, renderSticky } from "./markdown";
import { renderQuoteCard } from "./quote-card";
import { summaryView } from "./mention-view";
import { mentionResolver, useMentionSummaries } from "./mention-resolver";
import { StickyEditor, type StickyValue } from "./StickyEditor";

interface Props {
  id: string;
  /** the space this card is in, to tell same-space mentions from others */
  spaceId: string;
  data: CardData;
  color: string;
  readOnly: boolean;
  /** a sticky note's text, and its title ("" for none) */
  onCommit: (id: string, text: string, title?: string, typing?: boolean) => void;
  onMention: (targetId: string) => void;
}

/** scroll the card's own content when it can scroll, otherwise let the canvas have the wheel */
function stopIfScrollable(e: WheelEvent<HTMLDivElement>) {
  const el = e.currentTarget;
  if (el.scrollHeight > el.clientHeight) e.stopPropagation();
}

/**
 * Excalidraw copies the selected elements as clipboard JSON on any copy outside its own text editor,
 * and cut deletes them; words selected in a card are the reader's to copy or cut, so keep the event from it
 */
function keepTextSelection(e: ClipboardEvent<HTMLDivElement>) {
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed && sel.rangeCount > 0 && e.currentTarget.contains(sel.getRangeAt(0).commonAncestorContainer)) {
    e.stopPropagation();
  }
}

function CardViewInner({ id, spaceId, data, color, readOnly, onCommit, onMention }: Props) {
  const editingId = useEditingCard();
  // a highlight's card says what its highlight says: it is changed from the highlight, never typed into
  /** its words were synced while typing, in the edit still open */
  const synced = useRef(false);
  const editing = !readOnly && editingId === id && data.kind !== "quote";
  const ids = useMemo(() => mentionIds(data.text), [data.text]);
  // cards without mentions subscribe to an empty list, so arriving summaries do not re-render them
  const summaries = useMentionSummaries(ids, mentionResolver);
  const sourced = data.kind === "quote" && data.sourced === true;
  const html = useMemo(() => {
    const view = summaryView(summaries, spaceId);
    if (data.kind === "quote") return renderQuoteCard(data.text, sourced, view);
    return renderSticky(data.text, view, data.title);
  }, [data.kind, data.text, data.title, sourced, summaries, spaceId]);
  // a read-only card whose text overflows takes touches and the wheel itself, so a reader can scroll it;
  // other cards stay transparent so the canvas still pans and zooms through them
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    if (!readOnly || !ref.current) return;
    setOverflows(ref.current.scrollHeight > ref.current.clientHeight);
  }, [readOnly, html]);
  // a highlight's card is painted in its highlight's colour (styles.css)
  const style = data.kind === "quote" ? {} : { background: color, ...(data.fontSize ? { fontSize: data.fontSize } : {}) };
  const defaults = defaultCardAlign();
  const textAlign = data.textAlign ?? defaults.textAlign;
  const verticalAlign = data.verticalAlign ?? defaults.verticalAlign;
  const className = `card ${data.kind}${data.kind === "quote" ? ` hl-${data.color}` : ""} align-${textAlign} valign-${verticalAlign}`
    + `${editing ? " editing" : ""}${readOnly && overflows ? " scrolls" : ""}`;

  if (editing) {
    const title = data.title ?? "";
    const changed = (v: StickyValue) => v.text !== data.text || v.title !== title;
    const commit = (v: StickyValue) => {
      editingCard.set(null);
      // what was synced while typing is one step to undo from here
      if (changed(v) || synced.current) onCommit(id, v.text, v.title);
      synced.current = false;
    };
    const sync = (v: StickyValue) => {
      if (!changed(v)) return;
      synced.current = true;
      onCommit(id, v.text, v.title, true);
    };
    const editor = <StickyEditor initialText={data.text} initialTitle={title} spaceId={spaceId} onCommit={commit} onSync={sync} />;
    return (
      <div className={className} style={style} onWheel={stopIfScrollable} onCopy={keepTextSelection} onCut={keepTextSelection}>
        {editor}
      </div>
    );
  }

  const onClick = (e: React.MouseEvent) => {
    const link = (e.target as HTMLElement).closest("a.mention") as HTMLElement | null;
    if (link?.dataset.mention) onMention(link.dataset.mention);
  };
  // text below the top needs a box of its own to push down; a top-aligned card keeps its plain markup (P1)
  if (verticalAlign !== "top") {
    return (
      <div ref={ref} className={className} style={style} onWheel={stopIfScrollable} onClick={onClick} onCopy={keepTextSelection} onCut={keepTextSelection}>
        <div className="card-text" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    );
  }
  return (
    <div
      ref={ref}
      className={className}
      style={style}
      onWheel={stopIfScrollable}
      onClick={onClick}
      onCopy={keepTextSelection}
      onCut={keepTextSelection}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** Excalidraw re-renders every mounted card on each frame; only these props should cost a render (P1) */
export const CardView = memo(CardViewInner, (a, b) =>
  a.id === b.id && a.spaceId === b.spaceId && a.data.kind === b.data.kind && a.data.text === b.data.text && a.data.title === b.data.title
  && a.data.fontSize === b.data.fontSize && a.color === b.color && a.readOnly === b.readOnly
  && a.data.textAlign === b.data.textAlign && a.data.verticalAlign === b.data.verticalAlign
  && (a.data.kind !== "quote" || b.data.kind !== "quote" || (a.data.color === b.data.color && a.data.sourced === b.data.sourced))
  && a.onCommit === b.onCommit && a.onMention === b.onMention);
