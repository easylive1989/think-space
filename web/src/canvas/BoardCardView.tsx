import { memo } from "react";
import { mentionResolver, useMentionSummaries, type MentionResolver } from "../cards/mention-resolver";
import { coverFor, coverUrl } from "../pages/book-cover";
import { t } from "../i18n";
import { spaceKindName } from "../i18n/names";
import { BoardIcon, KIND_ICONS } from "../ui/board-icons";


/**
 * A 白板卡 (board card): another space, by its name and cover, looked up as it is drawn (with mentions, in one
 * lookup), so a rename or a new cover shows without rewriting the card. Its name opens the space; anywhere else it
 * drags like any card. A deleted space reads 已刪除的白板 to the owner; one a visitor cannot see reads exactly like
 * one that never was.
 */
function BoardCardViewInner({ spaceId, onOpen, resolver = mentionResolver }: {
  spaceId: string; onOpen: (spaceId: string) => void; resolver?: MentionResolver;
}) {
  const summary = useMentionSummaries([spaceId], resolver).get(spaceId);
  if (summary?.status === "ok" && summary.kind === "space") {
    const cover = coverFor(summary.spaceId);
    const KindIcon = summary.boardKind ? KIND_ICONS[summary.boardKind] : BoardIcon;
    return (
      <div className="board-card" data-grows={`/s/${encodeURIComponent(summary.spaceId)}`}>
        <div className={`board-cover${summary.coverFileId ? " has-image" : ""}`} style={summary.coverFileId ? undefined : cover}>
          {summary.coverFileId && <img src={coverUrl(summary.coverFileId)} alt="" loading="lazy" decoding="async" />}
        </div>
        <div className="board-bar">
          <button type="button" className="board-open" data-grows-part="" title={t("canvas.openBoard", { label: summary.label })} aria-label={t("canvas.openBoard", { label: summary.label })}
            onClick={(e) => { e.stopPropagation(); onOpen(spaceId); }}>{summary.label}</button>
          {summary.boardKind
            ? <span className="board-kind"><KindIcon />{spaceKindName(summary.boardKind)}</span>
            : <span className="board-kind"><BoardIcon />{t("canvas.board")}</span>}
        </div>
      </div>
    );
  }
  const gone = summary?.status === "deleted" ? t("canvas.boardDeleted") : summary ? t("canvas.boardMissing") : "…";
  return (
    <div className="board-card board-missing">
      <div className="board-cover" />
      <div className="board-bar"><span className="board-name">{gone}</span><span className="board-kind"><BoardIcon />{t("canvas.board")}</span></div>
    </div>
  );
}

export const BoardCardView = memo(BoardCardViewInner);
