import { Link } from "wouter";
import type { TranscriptionProgress } from "@think/shared";
import type { TranscribeStartResult } from "./use-transcription";
import { reloadPage, SITE_UPDATED } from "../api/site-updated";
import { transcriptionFailureText } from "./failure-text";
import { t } from "../i18n";

const STEPS = { download: t("reader.stepDownload"), transcribe: t("reader.stepTranscribe"), organize: t("reader.stepOrganize") } as const;

/**
 * Over a podcast episode, how its transcript being made stands: waiting its turn, how far (取消), failed (why, 再試一次);
 * and why one could not be started.
 */
export function TranscriptionBar({ progress, problem, onTranscribe, onCancel, onDismiss }: {
  progress: TranscriptionProgress | null;
  /** why the last 產生逐字稿 did not start */
  problem: Exclude<TranscribeStartResult, "started"> | null;
  onTranscribe(): void;
  onCancel(): void;
  onDismiss(): void;
}) {
  if (problem) {
    return (
      <div className="translation-bar warn" role="alert">
        {problem === "no_groq_key"
          ? <span>{t("reader.noGroqKey")}<Link href="/settings/speech" className="button-link sm">{t("reader.toSettings")}</Link></span>
          : problem === "no_openai_key"
            ? <span>{t("reader.noOpenaiKey")}<Link href="/settings/ai" className="button-link sm">{t("reader.toSettings")}</Link></span>
          : problem === "has_transcript" ? <span>{t("reader.hasTranscript")}</span>
          : problem === "site_updated" ? <span>{SITE_UPDATED}<button type="button" className="sm" onClick={reloadPage}>{t("reader.refresh")}</button></span>
          : <span>{t("reader.transcribeFailed")}</span>}
        <button type="button" className="link" onClick={onDismiss}>{t("ui.close")}</button>
      </div>
    );
  }
  if (progress?.state === "queued" || progress?.state === "running") {
    return (
      <div className="translation-bar" role="status">
        <span>
          {progress.state === "queued"
            ? t("reader.transcribeQueued")
            : progress.waitingUntil
              ? t("reader.quotaWait", { minutes: Math.max(1, Math.ceil((progress.waitingUntil - Date.now()) / 60_000)), done: progress.done, total: progress.total })
              : `${STEPS[progress.step]}${progress.step === "download" ? "" : ` ${progress.done}/${progress.total}`}…`}
        </span>
        <button type="button" className="link" onClick={onCancel}>{t("ui.cancel")}</button>
      </div>
    );
  }
  if (progress?.state === "failed") {
    return (
      <div className="translation-bar warn" role="alert">
        <span>{transcriptionFailureText(progress.reason, progress.provider)}</span>
        {progress.reason === "invalid_key" && <Link href="/settings/speech" className="button-link sm">{t("reader.toSettings")}</Link>}
        <button type="button" className="link" onClick={onTranscribe}>{t("reader.retry")}</button>
      </div>
    );
  }
  return null;
}
