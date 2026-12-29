import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client";

interface JobProgress { state: string; }

/** how one kind of work on an article (翻譯, 逐字稿, AI 簡介) is asked about, started and stopped */
export interface ArticleJob<P extends JobProgress, Code extends string, Args extends unknown[]> {
  /** how often work waiting or running is asked about */
  pollMs: number;
  progress(articleId: string): Promise<P>;
  start(articleId: string, ...args: Args): Promise<P>;
  cancel(articleId: string): Promise<P>;
  /** the refusals the page has words for; any other is "error" */
  codes: readonly Code[];
  /** whether it ended with something new to read */
  finished(progress: P): boolean;
}

const isGoing = (p: JobProgress | null) => p?.state === "running" || p?.state === "queued";

/**
 * The open article's work in progress: asked about as it opens (some may be going, started elsewhere), then again
 * and again while it waits or runs. onFinished: it ended well, so the article is read again. `job` never changes.
 */
export function useArticleJob<P extends JobProgress, Code extends string, Args extends unknown[]>(
  job: ArticleJob<P, Code, Args>, articleId: string | undefined, onFinished: () => void,
) {
  const [progress, setProgress] = useState<P | null>(null);
  const open = useRef(articleId);
  open.current = articleId;
  const finished = useRef(onFinished);
  finished.current = onFinished;
  /** bumped by a start: what was asked before it is out of date, so an "idle" that comes late never hides the run */
  const starts = useRef(0);

  useEffect(() => {
    setProgress(null);
    if (!articleId) return;
    let alive = true;
    const at = starts.current;
    job.progress(articleId).then((p) => { if (alive && starts.current === at) setProgress(p); }, () => {});
    return () => { alive = false; };
  }, [job, articleId]);

  const running = isGoing(progress);
  useEffect(() => {
    if (!running || !articleId) return;
    let alive = true;
    const timer = setInterval(() => {
      const at = starts.current;
      job.progress(articleId).then((p) => {
        if (!alive || starts.current !== at) return;
        setProgress(p);
        if (job.finished(p)) finished.current();
      }, () => {});
    }, job.pollMs);
    return () => { alive = false; clearInterval(timer); };
  }, [job, running, articleId]);

  const start = useCallback(async (...args: Args): Promise<"started" | "error" | Code> => {
    if (!articleId) return "error";
    starts.current++;
    try {
      const p = await job.start(articleId, ...args);
      if (open.current === articleId) setProgress(p);
      return "started";
    } catch (err) {
      return err instanceof ApiError ? job.codes.find((c) => c === err.code) ?? "error" : "error";
    }
  }, [job, articleId]);

  const cancel = useCallback(async () => {
    if (!articleId) return;
    try {
      const p = await job.cancel(articleId);
      if (open.current === articleId) setProgress(p);
    } catch { /* it ends anyway, or is still shown as going */ }
  }, [job, articleId]);

  return { progress, running, start, cancel };
}
