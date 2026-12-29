import { api } from "../api/client";
import { useArticleJob, type ArticleJob } from "./use-article-job";
import type { TranscriptionProgress } from "@think/shared";

/** site_updated: deployed again since this tab opened, so it must be reloaded first (api/site-updated.ts) */
type Refusal = "no_groq_key" | "no_openai_key" | "has_transcript" | "site_updated";
export type TranscribeStartResult = "started" | "error" | Refusal;

const TRANSCRIPTION: ArticleJob<TranscriptionProgress, Refusal, []> = {
  pollMs: 1500,
  progress: (id) => api.transcriptionProgress(id),
  start: (id) => api.transcribeArticle(id),
  cancel: (id) => api.cancelTranscription(id),
  codes: ["no_groq_key", "no_openai_key", "has_transcript", "site_updated"],
  finished: (p) => p.state === "idle",
};

/** The open episode's transcript being made (use-article-job.ts) */
export const useArticleTranscription = (articleId: string | undefined, onFinished: () => void) =>
  useArticleJob(TRANSCRIPTION, articleId, onFinished);
