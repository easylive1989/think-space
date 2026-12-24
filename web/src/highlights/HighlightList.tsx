import type { HighlightItem } from "@think/shared";
import { Loading } from "../ui/Loading";
import { t } from "../i18n";

/** where a highlight is, as listed: its place, or why it cannot be gone to */
function placeOf(item: HighlightItem, lost: boolean): string {
  const h = item.highlight;
  if (!h.locator) return h.where ? t("highlight.manualAt", { where: h.where }) : t("highlight.manual");
  if (lost) return t("highlight.changed");
  return h.where;
}

/**
 * A book's or article's highlights (in the side column), as they are read: each with its colour, its words, where it
 * is and the spaces that have its card. One made in the reader is gone to; one typed in by hand, or whose words an
 * article no longer has, is only listed.
 */
export function HighlightList({ items, lost, onGo }: {
  /** in reading order; null while read, "error" when they cannot be */
  items: readonly HighlightItem[] | null | "error";
  /** an article's highlights whose words it no longer has */
  lost?: ReadonlySet<string>;
  onGo(item: HighlightItem): void;
}) {
  if (items === null) return <Loading size="sm" />;
  if (items === "error") return <p className="error">{t("highlight.listLoadFailed")}</p>;
  if (items.length === 0) return <p className="muted">{t("highlight.emptyReader")}</p>;
  return (
    <ul className="hl-side-list">
      {items.map((item) => {
        const h = item.highlight;
        const gone = !!lost?.has(h.id);
        const meta = [placeOf(item, gone), item.placements.map((p) => p.spaceName).join(t("ui.listSep"))].filter(Boolean).join(" · ");
        return (
          <li key={h.id} className="hl-side-row">
            <span className={`hl-dot hl-${h.color}`} aria-hidden="true" />
            <div className="hl-side-body">
              {h.locator && !gone
                ? <button type="button" className="link hl-side-quote" onClick={() => onGo(item)}>{h.quote}</button>
                : <span className="hl-side-quote">{h.quote}</span>}
              {meta && <span className="hl-side-meta muted">{meta}</span>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
