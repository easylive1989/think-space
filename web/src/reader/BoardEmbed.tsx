import { useEffect, useRef } from "react";
import type { ElementSummary } from "@think/shared";
import { useLocation } from "wouter";
import { BoardArt } from "../pages/BoardArt";
import { coverUrl } from "../pages/book-cover";
import { BoardIcon, KIND_ICONS } from "../ui/board-icons";
import { spaceKindName } from "../i18n/names";
import { t } from "../i18n";
import { embedPath, isOpenMessage } from "../embed/embed-messages";

/**
 * A board embedded in an article (2026-11-27, `> [!BOARD] [[id|]]`): its picture (its cover, else a picture of its
 * kind), name and kind, looked up as the article is drawn. 展開 shows the board itself, read-only (pan and zoom), in a
 * frame of the site's own (`/embed/<id>`, embed/EmbedBoard.tsx): nothing of any board's editor is downloaded until
 * then, and only that kind's. A deleted board reads 已刪除的白板; one not found
 * reads exactly as one that never was, and opens nothing.
 */
export function BoardEmbed({ spaceId, summary, expanded, onExpand, onOpen }: {
  spaceId: string;
  /** its summary; undefined while it is looked up */
  summary: ElementSummary | undefined;
  expanded: boolean;
  onExpand(on: boolean): void;
  /** 打開白板: the board, where the reader opens what an article mentions */
  onOpen(spaceId: string): void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [, navigate] = useLocation();
  // what is opened inside the frame (a mention on the board) opens here, the article's page
  useEffect(() => {
    if (!expanded) return;
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.origin !== location.origin || !isOpenMessage(e.data)) return;
      navigate(e.data.to);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [expanded, navigate]);

  if (summary?.status !== "ok" || summary.kind !== "space") {
    const gone = summary?.status === "deleted" ? t("canvas.boardDeleted") : summary ? t("canvas.boardMissing") : "…";
    return (
      <div className="board-embed-card board-embed-missing">
        <div className="board-embed-bar"><span className="board-embed-kind"><BoardIcon />{t("canvas.board")}</span><span className="board-embed-name">{gone}</span></div>
      </div>
    );
  }
  const name = summary.label;
  const KindIcon = summary.boardKind ? KIND_ICONS[summary.boardKind] : BoardIcon;
  const fullscreen = typeof document !== "undefined" && document.fullscreenEnabled;
  return (
    <figure className={`board-embed-card${expanded ? " expanded" : ""}`} aria-label={t("boardEmbed.figure", { label: name })}>
      {expanded
        ? <iframe ref={frame} className="board-embed-frame" src={embedPath(spaceId)} title={t("boardEmbed.frameTitle", { label: name })} allow="fullscreen" />
        : (
          <button type="button" className="board-embed-preview board-thumb" aria-label={t("boardEmbed.expandLabel", { label: name })} onClick={() => onExpand(true)}>
            {summary.coverFileId
              ? <img className="cover-image" src={coverUrl(summary.coverFileId)} alt="" loading="lazy" decoding="async" />
              : <BoardArt id={summary.spaceId} kind={summary.boardKind} />}
          </button>
        )}
      <figcaption className="board-embed-bar">
        <span className="board-embed-kind"><KindIcon />{summary.boardKind ? spaceKindName(summary.boardKind) : t("canvas.board")}</span>
        <span className="board-embed-name">{name}</span>
        <span className="board-embed-tools">
          {expanded && fullscreen && (
            <button type="button" className="sm ghost" onClick={() => void frame.current?.requestFullscreen?.().catch(() => {})}>{t("boardEmbed.fullscreen")}</button>
          )}
          <button type="button" className="sm ghost" aria-expanded={expanded} onClick={() => onExpand(!expanded)}>
            {expanded ? t("boardEmbed.collapse") : t("boardEmbed.expand")}
          </button>
          <button type="button" className="sm" onClick={() => onOpen(spaceId)}>{t("boardEmbed.open")}</button>
        </span>
      </figcaption>
    </figure>
  );
}
