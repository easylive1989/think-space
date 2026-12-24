/**
 * When an inbox article offers 翻譯 (2026-11-30, Paul's ask). A translation replaces the article and is offered once, so
 * a podcast episode translated before its transcript was made kept an English transcript for good. Now:
 * - an episode (it has audio) without its transcript does not offer it: 產生逐字稿 first, then the description and the
 *   transcript are translated together; unless making the transcript failed, when the description alone can be
 * - translated already: offered again only when its text changed since (a transcript came in after it was translated),
 *   or when the last run failed
 */
export interface TranslationOffer {
  audio: boolean;
  transcript: boolean;
  translatedAt?: number | undefined;
  /** when its text last changed */
  updatedAt?: number | undefined;
  /** the last translation failed */
  failed?: boolean;
  /** making its transcript failed */
  transcriptFailed?: boolean;
}

export function offersTranslation(a: TranslationOffer): boolean {
  if (a.audio && !a.transcript && !a.transcriptFailed) return false;
  if (a.failed || a.translatedAt === undefined) return true;
  return a.updatedAt !== undefined && a.updatedAt > a.translatedAt;
}

/** an episode waiting for its transcript before it is translated: the reader says why there is no 翻譯 */
export const waitsForTranscript = (a: TranslationOffer) => a.audio && !a.transcript && !a.transcriptFailed;
