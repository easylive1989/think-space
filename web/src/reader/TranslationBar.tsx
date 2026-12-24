import { Link } from "wouter";
import type { TranslationProgress } from "@think/shared";
import type { StartResult } from "./use-translation";
import { reloadPage, SITE_UPDATED } from "../api/site-updated";
import { translationFailureText } from "./failure-text";
import { t } from "../i18n";

/**
 * Over an article, how its translation stands: being made (how far, 取消; once done it replaces the article), failed
 * (why, 再試一次); and why one could not be started. Nothing once it is done: the article is the translation.
 */
export function TranslationBar({ progress, problem, onTranslate, onCancel, onDismiss }: {
  progress: TranslationProgress | null;
  /** why the last 翻譯 did not start */
  problem: Exclude<StartResult, "started"> | null;
  /** translates it again; absent where it may not be translated */
  onTranslate?(): void;
  onCancel(): void;
  onDismiss(): void;
}) {
  if (problem) {
    return (
      <div className="translation-bar warn" role="alert">
        {problem === "no_api_key"
          ? <span>{t("reader.noTranslateKey")}<Link href="/settings/ai" className="button-link sm">{t("reader.toSettings")}</Link></span>
          : problem === "too_long" ? <span>{t("reader.tooLong")}</span>
          : problem === "site_updated" ? <span>{SITE_UPDATED}<button type="button" className="sm" onClick={reloadPage}>{t("reader.refresh")}</button></span>
          : <span>{t("reader.translateFailed")}</span>}
        <button type="button" className="link" onClick={onDismiss}>{t("ui.close")}</button>
      </div>
    );
  }
  if (progress?.state === "queued") {
    return (
      <div className="translation-bar" role="status">
        <span>{t("reader.translateQueued")}</span>
        <button type="button" className="link" onClick={onCancel}>{t("ui.cancel")}</button>
      </div>
    );
  }
  if (progress?.state === "running") {
    return (
      <div className="translation-bar" role="status">
        <span>{t("reader.translatingReplace", { done: progress.done, total: progress.total })}</span>
        <button type="button" className="link" onClick={onCancel}>{t("ui.cancel")}</button>
      </div>
    );
  }
  if (progress?.state === "failed") {
    return (
      <div className="translation-bar warn" role="alert">
        <span>{translationFailureText(progress.reason)}</span>
        {progress.reason === "invalid_key" && <Link href="/settings/ai" className="button-link sm">{t("reader.toSettings")}</Link>}
        {onTranslate && <button type="button" className="link" onClick={onTranslate}>{t("reader.retry")}</button>}
      </div>
    );
  }
  return null;
}
