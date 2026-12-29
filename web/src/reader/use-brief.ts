import type { BriefProgress } from "@think/shared";
import { api } from "../api/client";
import { useArticleJob, type ArticleJob } from "./use-article-job";

/** site_updated: deployed again since this tab opened (api/site-updated.ts) */
type Refusal = "no_api_key" | "site_updated";
export type BriefStartResult = "started" | "error" | Refusal;

/** sections: only 逐段大意 again, its brief left as it is */
const BRIEF: ArticleJob<BriefProgress, Refusal, [opts?: { sections?: boolean }]> = {
  // what is written so far shows as it comes
  pollMs: 1000,
  progress: (id) => api.briefProgress(id),
  start: (id, opts = {}) => api.startBrief(id, opts),
  cancel: (id) => api.cancelBrief(id),
  codes: ["no_api_key", "site_updated"],
  // done, or done but for 逐段大意: the brief is kept either way
  finished: (p) => p.state === "idle" || (p.state === "failed" && !!p.sections),
};

/**
 * AI 簡介 of the open inbox article (docs/superpowers/specs/2026-12-03-inbox-ai-brief-design.md): when it ended well,
 * the article (its summary now the brief) is read again (use-article-job.ts)
 */
export const useArticleBrief = (articleId: string | undefined, onFinished: () => void) => useArticleJob(BRIEF, articleId, onFinished);
