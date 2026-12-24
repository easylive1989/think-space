import { useState } from "react";
import type { ArticleRecord } from "@think/shared";
import { api } from "../api/client";
import { t } from "../i18n";
import { ExternalIcon } from "./icons";

/**
 * What clipping the page noticed (ArticleRecord.clipNote, 2026-12-08): an X post the server could not pick out of the
 * page (X may have changed its markup), so the article may hold X's buttons, other replies, or miss words. Shown above
 * the article in the inbox and in 文件 until the owner says 知道了 (gone on every device).
 */
export function ClipNoteBar({ article }: { article: Pick<ArticleRecord, "id" | "clipNote" | "sourceUrl"> }) {
  const [gone, setGone] = useState(false);
  const [failed, setFailed] = useState(false);
  if (article.clipNote !== "x_unrecognized" || gone) return null;
  const dismiss = () => {
    setFailed(false);
    setGone(true);
    api.dismissClipNote(article.id).catch(() => { setGone(false); setFailed(true); });
  };
  return (
    <div className="notice warn clip-note" role="status">
      <span>{t("reader.clipNoteX")}</span>
      {article.sourceUrl && <a className="button-link sm" href={article.sourceUrl} target="_blank" rel="noreferrer noopener">{t("reader.clipNoteOriginal")}<ExternalIcon /></a>}
      {failed && <span>{t("reader.clipNoteFailed")}</span>}
      <button type="button" className="sm" onClick={dismiss}>{t("reader.clipNoteDismiss")}</button>
    </div>
  );
}
