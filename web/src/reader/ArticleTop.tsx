import { useEffect, useRef, type ReactNode } from "react";
import { Menu, type MenuItem } from "../ui/Menu";
import { useMedia } from "../ui/use-media";
import { BoardIcon, MoreIcon, SideIcon, TreeIcon } from "./icons";
import { t } from "../i18n";
import { showSiteOnly } from "../trial/site-only";

/** the reading area's phone layout (styles.css): the tree and the side column are drawers, and the article one bar */
export const READER_PHONE = "(max-width: 760px)";

/**
 * Keeps the bar's height on the article's scrolling page (`--article-top-h`) while it is read, so that what else stays at
 * the top (a YouTube video as its transcript is read) stays just under the bar, and a heading scrolled to is not under it.
 */
function measureTop(bar: HTMLDivElement | null) {
  const page = bar?.closest<HTMLElement>(".reader-main");
  if (!bar || !page || typeof ResizeObserver === "undefined") return;
  const watch = new ResizeObserver(() => page.style.setProperty("--article-top-h", `${bar.offsetHeight}px`));
  watch.observe(bar);
  return () => { watch.disconnect(); page.style.removeProperty("--article-top-h"); };
}

/**
 * Above an article being read, one bar: 目錄 at the left (while the tree is not beside the article), the folders it is
 * in, 編輯 and the rest under ⋯ (on a phone 編輯 is under ⋯ too), then at the right the columns' toggles: AI 生成,
 * 被提到、畫線與大綱 and 白板 (AI 生成 and 被提到 take turns: one opened closes the other). Each column's toggle is on its side of the bar, as the column is on its side of the article.
 * While the article is read the bar stays at the top of the page as it scrolls (styles.css, 2026-12-02, Paul's ask).
 */
export function ArticleTop({ done, onHistory, path, title, readOnly = false, onEdit, onRename, onMove, onPlace, onSource, onPublication, onCopyLink, onDelete, onDevice, onTree, treeOpen, onSide, sideOpen, onTranscribe, onSpacePanel, spacePanelOpen }: {
  /** the names of its folder and the folder's ancestors, from the top; empty for 未分類, null while not known */
  path: string[] | null;
  /**
   * a PDF article, whose page is its reader and has no title over it (2026-12-20, Paul's ask): its name at the end of
   * the folders (on a phone, alone)
   */
  title?: string;
  /**
   * an HTML article (one a script posted): only read, from nowhere; so no 編輯, no 來源網址 nor 發佈日期. Moved, its
   * link copied, deleted like any other
   */
  readOnly?: boolean;
  /** an article only read here: a new title (its words are its file's) */
  onRename?(): void;
  onEdit(): void;
  onMove(): void;
  /** 插入白板: puts it on a board, as a card */
  onPlace(): void;
  /** sets or clears where it came from */
  onSource(): void;
  /** 文章的版本歷史: its past versions (none in the trial, nor for an HTML article) */
  onHistory?(): void;
  /** its date and summary on the blog */
  onPublication?(): void;
  onCopyLink(): void;
  /** 留在這台裝置, or taking it off (only where 離線閱讀 is on) */
  onDevice?: { held: boolean; run(): void };
  /** asks before deleting */
  onDelete(): void;
  /** shows the tree (or opens its drawer); absent while the tree is beside the article, where it hides itself */
  onTree?(): void;
  treeOpen?: boolean;
  /** shows or hides 被提到、畫線與大綱 (beside the article, or as a drawer) */
  onSide?(): void;
  /** it is shown */
  sideOpen?: boolean;
  /** a podcast episode without a transcript yet: makes one from its audio */
  onTranscribe?(): void;
  /** while it is edited: how far it is saved and 完成, where 編輯 is (on a phone too) */
  done?: ReactNode;
  /** opens or closes a space beside the article (only where the screen is wide enough) */
  onSpacePanel?(): void;
  spacePanelOpen?: boolean;
}) {
  const phone = useMedia(READER_PHONE);
  const bar = useRef<HTMLDivElement>(null);
  const reading = !done;
  useEffect(() => (reading ? measureTop(bar.current) : undefined), [reading]);
  const more: MenuItem[] = [
    ...(phone && !readOnly && !done ? [{ label: t("reader.edit"), run: onEdit }] : []),
    ...(phone && onTranscribe ? [{ label: t("reader.transcribe"), run: onTranscribe }] : []),
    // the trial has no blog
    ...(onRename ? [{ label: t("reader.renameTitle"), run: onRename }] : []),
    { label: t("reader.moveTo"), run: onMove },
    { label: t("reader.placeOnBoard"), run: onPlace },
    ...(readOnly ? [] : [{ label: t("reader.sourceUrl"), run: onSource }]),
    ...(onHistory && !readOnly && !done ? [{ label: t("history.open"), run: onHistory, ...(__TRIAL__ ? { badge: t("siteOnly.badge") } : {}) }] : []),
    ...(onPublication && !readOnly && !__TRIAL__ ? [{ label: t("reader.publication"), run: onPublication }] : []),
    // the trial's links open nowhere else: shown as the site's (2026-12-19)
    __TRIAL__ ? { label: t("reader.copyLink"), run: () => showSiteOnly("copyLink"), badge: t("siteOnly.badge") } : { label: t("reader.copyLink"), run: onCopyLink },
    ...(onDevice ? [{ label: onDevice.held ? t("offline.letGo") : t("offline.hold"), run: onDevice.run }] : []),
    { label: t("ui.delete"), danger: true, run: onDelete },
  ];
  return (
    <div ref={bar} className={done ? "article-top editing" : "article-top"}>
      {onTree && (
        <button type="button" className="article-tree layout-toggle" aria-label={t("reader.toc")} title={t("reader.toc")} aria-expanded={!!treeOpen} onClick={onTree}>
          <TreeIcon />
        </button>
      )}
      <span className="article-path muted">
        {title !== undefined && phone ? null : path && (path.length > 0 ? path.join(" › ") : t("reader.uncategorized"))}
        {title !== undefined && <>{phone ? null : " › "}<span className="article-path-title">{title}</span></>}
      </span>
      {onTranscribe && !phone && <button type="button" onClick={onTranscribe}>{t("reader.transcribe")}</button>}
      {done ?? (!phone && !readOnly && <button type="button" onClick={onEdit}>{t("reader.edit")}</button>)}
      <Menu className="article-more" floating label={t("reader.moreActions")} items={more}><MoreIcon /></Menu>
      {(onSide || onSpacePanel) && <span className="article-top-divider" aria-hidden="true" />}
      {onSide && (
        <button type="button" className="article-side layout-toggle" aria-label={t("reader.sideToggle")} title={t("reader.sideToggle")}
          aria-expanded={!!sideOpen} onClick={onSide}><SideIcon /></button>
      )}
      {onSpacePanel && (
        <button type="button" className="article-space layout-toggle" aria-label={t("reader.sideOpen")} title={t("reader.sideOpen")} aria-pressed={!!spacePanelOpen}
          onClick={onSpacePanel}><BoardIcon /></button>
      )}
    </div>
  );
}
