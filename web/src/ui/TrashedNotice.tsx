import { useState } from "react";
import { trashDaysLeft, type TrashedNotice as Notice } from "@think/shared";
import { api } from "../api/client";
import { t } from "../i18n";

/** what the owner opening an article or board that is in the trash gets: when it goes for good, and 還原 */
export function trashNoticeOf(err: unknown): Notice | undefined {
  const body = (err as { status?: number; body?: unknown } | undefined);
  const trash = body?.status === 404 ? (body.body as { trash?: Notice } | undefined)?.trash : undefined;
  return trash && typeof trash.expiresAt === "number" ? trash : undefined;
}

export function TrashedNotice({ id, notice, onRestored }: { id: string; notice: Notice; onRestored(): void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const days = Math.max(1, trashDaysLeft(notice.expiresAt, Date.now()));
  const restore = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await api.restoreFromTrash(id);
      onRestored();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <div className="notice warn trashed-notice" role="status">
      <span>{notice.kind === "article" ? t("trash.articleNotice", { n: days }) : t("trash.boardNotice", { n: days })}
        {failed && <> {t("trash.failed")}</>}</span>
      <button type="button" className="sm" disabled={busy} onClick={() => void restore()}>{t("trash.restore")}</button>
    </div>
  );
}
