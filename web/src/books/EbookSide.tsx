import { useEffect, useRef } from "react";
import type { ElementSummary, HighlightItem } from "@think/shared";
import type { EbookRelations } from "../api/client";
import { HighlightList } from "../highlights/HighlightList";
import { SideLinkList } from "../reader/ArticleSidePanel";
import { FoldIcon, FoldLeftIcon } from "../reader/icons";
import type { TocItem } from "./reader-types";
import { Loading } from "../ui/Loading";
import { t } from "../i18n";
import { Segmented } from "../ui/Segmented";

export type EbookSideTab = "highlights" | "backlinks";
/** what mentions the book: null until read, "error" when it cannot be */
export type EbookBacklinks = EbookRelations | "error" | null;

const same = (a: string, b: string | undefined) => !!b && a.replace(/\s+/g, " ").trim() === b;

/** the first entry (in reading order) named like the chapter in view: where the reader is */
function currentOf(items: TocItem[], chapter: string | undefined): TocItem | null {
  for (const item of items) {
    if (same(item.label, chapter)) return item;
    const inside = currentOf(item.children, chapter);
    if (inside) return inside;
  }
  return null;
}

function Toc({ items, current, onGo, depth = 0 }: { items: TocItem[]; current: TocItem | null; onGo(item: TocItem): void; depth?: number }) {
  return (
    <ul className={depth ? "book-toc nested" : "book-toc"}>
      {items.map((item, i) => (
        <li key={i}>
          {item.target
            ? <button type="button" className={`toc-row${item === current ? " current" : ""}`} aria-current={item === current ? "location" : undefined}
              onClick={() => onGo(item)}>
              <span className="toc-label">{item.label}</span>
              {item === current && <span className="toc-here">{t("books.readHere")}</span>}
            </button>
            : <span className="toc-row toc-heading">{item.label}</span>}
          {item.children.length > 0 && <Toc items={item.children} current={current} onGo={onGo} depth={depth + 1} />}
        </li>
      ))}
    </ul>
  );
}

/** how many there are, after a tab's name; nothing until known, and nothing when there are none */
const counted = (items: readonly unknown[] | null | "error") => (Array.isArray(items) && items.length > 0 ? ` ${items.length}` : "");

/**
 * At the left of the book (a drawer on a phone), as the reading area's tree is at the left of an article: how far the
 * book is read, and its table of contents with the chapter being read
 */
export function EbookToc(props: {
  /** how much is read, in percent; unknown until the book opens */
  percent?: number;
  /** the chapter in view (an EPUB's), as the table of contents names it */
  chapter?: string;
  /** null while the book opens */
  toc: TocItem[] | null;
  onGo(item: TocItem): void;
  onClose(): void;
}) {
  const { percent, toc } = props;
  const current = toc ? currentOf(toc, props.chapter) : null;
  const body = useRef<HTMLDivElement>(null);
  // the chapter being read is in view when the contents open, not 20 chapters down
  useEffect(() => {
    body.current?.querySelector(".toc-row.current")?.scrollIntoView({ block: "center" });
  }, [toc]);
  return (
    <aside className="book-col book-toc-col" aria-label={t("reader.toc")}>
      <header className="book-col-head">
        <strong>{t("reader.toc")}</strong>
        <button type="button" className="side-fold" aria-label={t("reader.foldToc")} title={t("reader.foldToc")} onClick={props.onClose}><FoldLeftIcon /></button>
      </header>
      <div className="book-col-body" ref={body}>
        {percent !== undefined && (
          <div className="book-side-progress">
            <div className="book-side-bar" aria-hidden="true"><span style={{ width: `${percent}%` }} /></div>
            <span className="muted">{t("books.readAtChapter", { percent, chapter: props.chapter ? ` · ${props.chapter}` : "" })}</span>
          </div>
        )}
        {toc === null ? <Loading size="sm" />
          : toc.length === 0 ? <p className="muted">{t("books.noToc")}</p>
            : <Toc items={toc} current={current} onGo={props.onGo} />}
      </div>
    </aside>
  );
}

/** at the right of the book (a drawer on a phone), as at the right of an article: what mentions it, and its highlights */
export function EbookSide(props: {
  tab: EbookSideTab;
  onTab(tab: EbookSideTab): void;
  /** in reading order */
  highlights: readonly HighlightItem[] | null | "error";
  backlinks: EbookBacklinks;
  onHighlight(item: HighlightItem): void;
  onOpen(s: ElementSummary): void;
  onClose(): void;
}) {
  const { tab, backlinks } = props;
  const tabs: { id: EbookSideTab; label: string }[] = [
    { id: "backlinks", label: t("reader.tabMentionedBy", { count: counted(backlinks && backlinks !== "error" ? backlinks.mentionedBy : null) }) },
    { id: "highlights", label: t("reader.tabHighlights", { count: counted(props.highlights) }) },
  ];
  return (
    <aside className="book-col book-side reader-side" aria-label={t("books.sideLabel")}>
      <div className="side-head">
        <Segmented className="side-tabs" role="tablist">
          {tabs.map((each) => (
            <button key={each.id} type="button" role="tab" aria-selected={tab === each.id} className={tab === each.id ? "active" : undefined}
              onClick={() => props.onTab(each.id)}>{each.label}</button>
          ))}
        </Segmented>
        <button type="button" className="side-fold" aria-label={t("reader.foldSide")} title={t("reader.foldSide")} onClick={props.onClose}><FoldIcon /></button>
      </div>
      <div className="side-body" role="tabpanel">
        {tab === "highlights" ? <HighlightList items={props.highlights} onGo={props.onHighlight} />
        : backlinks === null ? <Loading size="sm" />
          : backlinks === "error" ? <p className="error">{t("books.loadFailed")}</p>
            : <SideLinkList items={backlinks.mentionedBy} empty={t("books.noMentionedBy")} onOpen={props.onOpen} />}
      </div>
    </aside>
  );
}
