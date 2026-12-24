import type { ArticleDraft } from "./article-draft";
import { formatTime } from "../i18n/format";
import { t } from "../i18n";

const draftTime = (at: number) =>
  formatTime(at, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

/** a draft of this article left on this device (typed, never saved with 完成): go on with it or throw it away */
export function DraftOffer(props: { draft: ArticleDraft; newerOnServer: boolean; onEdit(): void; onDrop(): void }) {
  return (
    <div className="article-draft-offer" role="region" aria-label={t("reader.draftLabel")}>
      <div className="article-draft-text">
        <strong>{t("reader.draftTitle")}</strong>
        <span>
          {t("reader.draftNote", { time: draftTime(props.draft.at) })}
          {props.newerOnServer && t("reader.draftNewer")}
        </span>
      </div>
      <div className="article-draft-actions">
        <button type="button" onClick={props.onDrop}>{t("reader.dropDraft")}</button>
        <button type="button" className="primary" onClick={props.onEdit}>{t("reader.continueDraft")}</button>
      </div>
    </div>
  );
}
