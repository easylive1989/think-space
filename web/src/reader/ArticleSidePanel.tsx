import { useEffect, useMemo, useState } from "react";
import type { ElementSummary, HighlightItem } from "@think/shared";
import { api, type ArticleRelations } from "../api/client";
import { HighlightList } from "../highlights/HighlightList";
import { summaryPlace } from "../search/SearchResults";
import { FoldIcon } from "./icons";
import { outlineOf, type Heading } from "./outline";
import { Loading } from "../ui/Loading";
import { t } from "../i18n";
import { Segmented } from "../ui/Segmented";

export type SideTab = "backlinks" | "links" | "highlights" | "outline";
/** what links to it and what it links to: null until read, "error" when they cannot be */
export type Relations = ArticleRelations | "error" | null;

/**
 * the article's links, read again whenever refreshKey changes; while another article's are being read, null rather
 * than the last one's
 */
export function useArticleRelations(articleId: string | undefined, refreshKey: unknown): Relations {
  const [read, setRead] = useState<{ id: string; rel: ArticleRelations | "error" } | null>(null);
  useEffect(() => {
    if (!articleId) return;
    let alive = true;
    api.articleRelations(articleId).then(
      (rel) => { if (alive) setRead({ id: articleId, rel }); },
      () => { if (alive) setRead({ id: articleId, rel: "error" }); },
    );
    return () => { alive = false; };
  }, [articleId, refreshKey]);
  return articleId && read?.id === articleId ? read.rel : null;
}

/** links to and from a document, each with where it is; a deleted or private one says so */
export function SideLinkList({ items, empty, onOpen }: { items: ElementSummary[]; empty: string; onOpen(s: ElementSummary): void }) {
  if (items.length === 0) return <p className="muted">{empty}</p>;
  return (
    <ul className="side-links">
      {items.map((s) => (
        <li key={s.id}>
          {s.status === "ok"
            ? <><button type="button" className="link" onClick={() => onOpen(s)}>{s.label}</button>
              <span className="muted">{summaryPlace(s)}</span></>
            : <span className="muted">{s.status === "deleted" ? t("reader.deletedContent") : t("reader.privateContent")}</span>}
        </li>
      ))}
    </ul>
  );
}

/**
 * the right column of the reader: what links here, what it links to, its highlights and its headings; each list's tab
 * with how many
 */
export function ArticleSidePanel(props: {
  rel: Relations;
  body: string;
  /** in reading order */
  highlights: readonly HighlightItem[] | null | "error";
  /** highlights whose words the article no longer has */
  lost: ReadonlySet<string>;
  tab: SideTab;
  onTab(tab: SideTab): void;
  onOpen(s: ElementSummary): void;
  onHighlight(item: HighlightItem): void;
  onHeading(index: number): void;
  /** its outline when it is not its body's headings (a PDF's own) */
  outline?: Heading[];
  /** folds the column away (on a wide screen) or closes its drawer */
  onClose?(): void;
}) {
  const { rel, tab } = props;
  const bodyOutline = useMemo(() => outlineOf(props.body), [props.body]);
  const outline = props.outline ?? bodyOutline;
  const count = (items: (r: ArticleRelations) => unknown[]) => (rel && rel !== "error" ? ` ${items(rel).length}` : "");
  const tabs: { id: SideTab; label: string }[] = [
    { id: "backlinks", label: t("reader.tabMentionedBy", { count: count((r) => r.mentionedBy) }) },
    { id: "links", label: t("reader.tabMentions", { count: count((r) => r.mentions) }) },
    { id: "highlights", label: t("reader.tabHighlights", { count: Array.isArray(props.highlights) ? ` ${props.highlights.length}` : "" }) },
    { id: "outline", label: t("reader.outline") },
  ];

  return (
    <aside className="reader-side" aria-label={t("reader.sideLabel")}>
      <div className="side-head">
        <Segmented className="side-tabs" role="tablist">
          {tabs.map((each) => (
            <button key={each.id} type="button" role="tab" aria-selected={tab === each.id}
              className={tab === each.id ? "active" : undefined} onClick={() => props.onTab(each.id)}>{each.label}</button>
          ))}
        </Segmented>
        {props.onClose && (
          <button type="button" className="side-fold" aria-label={t("reader.foldSide")} title={t("reader.foldSide")} onClick={props.onClose}>
            <FoldIcon />
          </button>
        )}
      </div>
      <div className="side-body" role="tabpanel">
        {tab === "highlights" ? <HighlightList items={props.highlights} lost={props.lost} onGo={props.onHighlight} />
        : tab === "outline" ? (
          outline.length === 0 ? <p className="muted">{t("reader.noTitle")}</p> : (
            <ul className="side-outline">
              {outline.map((h) => (
                <li key={h.index} style={{ paddingLeft: (h.level - 1) * 12 }}>
                  <button type="button" className="link" onClick={() => props.onHeading(h.index)}>{h.text}</button>
                </li>
              ))}
            </ul>
          )
        ) : rel === null ? <Loading size="sm" />
          : rel === "error" ? <p className="error">{t("reader.loadFailed")}</p>
          : tab === "backlinks"
            ? <SideLinkList items={rel.mentionedBy} empty={t("reader.noMentionedBy")} onOpen={props.onOpen} />
            : <SideLinkList items={rel.mentions} empty={t("reader.noMentions")} onOpen={props.onOpen} />}
      </div>
    </aside>
  );
}
