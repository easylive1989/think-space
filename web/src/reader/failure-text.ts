import type { BriefFailure, SpeechProvider, TranscriptionFailure, TranslationFailure } from "@think/shared";
import { t } from "../i18n";

/** why a translation failed, in the reader's language (the server's message is Chinese, for the CLI) */
export function translationFailureText(reason: TranslationFailure): string {
  switch (reason) {
    case "invalid_key": return t("reader.translateFailInvalidKey");
    case "rate_limited": return t("reader.translateFailRateLimited");
    case "refused": return t("reader.translateFailRefused");
    case "too_long": return t("reader.translateFailTooLong");
    case "edited": return t("reader.translateFailEdited");
    case "bad_result": return t("reader.translateFailBadResult");
    case "error": return t("reader.translateFailError");
  }
  return t("reader.translateFailError"); // a reason a newer server knows
}

/** why making a transcript failed; OpenAI's key is the AI section's, and it is paid for, not a free quota */
export function transcriptionFailureText(reason: TranscriptionFailure, provider: SpeechProvider): string {
  if (provider === "openai") {
    if (reason === "invalid_key") return t("reader.transcribeFailOpenaiKey");
    if (reason === "rate_limited") return t("reader.transcribeFailOpenaiBusy");
    if (reason === "no_quota") return t("reader.transcribeFailOpenaiQuota");
  }
  switch (reason) {
    case "invalid_key": return t("reader.transcribeFailInvalidKey");
    case "rate_limited": return t("reader.transcribeFailRateLimited");
    case "no_quota": return t("reader.transcribeFailNoQuota");
    case "audio_unavailable": return t("reader.transcribeFailAudio");
    case "unsupported_audio": return t("reader.transcribeFailUnsupported");
    case "audio_unreadable": return t("reader.transcribeFailUnreadable");
    case "too_long": return t("reader.transcribeFailTooLong");
    case "error": return t("reader.transcribeFailError");
  }
  return t("reader.transcribeFailError"); // a reason a newer server knows
}

/** why AI 簡介 wrote no brief */
export function briefFailureText(reason: BriefFailure): string {
  switch (reason) {
    case "invalid_key": return t("brief.failInvalidKey");
    case "rate_limited": return t("brief.failRateLimited");
    case "refused": return t("brief.failRefused");
    case "empty": return t("brief.failEmpty");
    case "error": return t("brief.failError");
  }
  return t("brief.failError"); // a reason a newer server knows
}
