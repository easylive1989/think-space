import { useCallback, useEffect, useRef, useState } from "react";
import type { BriefProgress } from "@think/shared";
import { api, ApiError } from "../api/client";

/** how often a brief being written is asked about (what is written so far shows as it comes) */
const BRIEF_POLL_MS = 1000;

/** site_updated: deployed again since this tab opened (api/site-updated.ts) */
export type BriefStartResult = "started" | "no_api_key" | "site_updated" | "error";

/**
 * AI 簡介 of the open inbox article (docs/superpowers/specs/2026-12-03-inbox-ai-brief-design.md): asked about as it
 * opens (one may be running, started before the page was left), then every second while it runs. onFinished: it
 * ended well, so the article (its summary now the brief) is read again.
 */
export function useArticleBrief(articleId: string | undefined, onFinished: () => void) {
  const [progress, setProgress] = useState<BriefProgress | null>(null);
  const open = useRef(articleId);
  open.current = articleId;
  const finished = useRef(onFinished);
  finished.current = onFinished;

  useEffect(() => {
    setProgress(null);
    if (!articleId) return;
    let alive = true;
    api.briefProgress(articleId).then((p) => { if (alive) setProgress(p); }, () => {});
    return () => { alive = false; };
  }, [articleId]);

  const running = progress?.state === "running" || progress?.state === "queued";
  useEffect(() => {
    if (!running || !articleId) return;
    let alive = true;
    const timer = setInterval(() => {
      api.briefProgress(articleId).then((p) => {
        if (!alive || open.current !== articleId) return;
        setProgress(p);
        // done, or done but for 逐段大意: the brief is kept either way
        if (p.state === "idle" || (p.state === "failed" && p.sections)) finished.current();
      }, () => {});
    }, BRIEF_POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [running, articleId]);

  /** sections: only 逐段大意 again, its brief left as it is */
  const start = useCallback(async (opts: { sections?: boolean } = {}): Promise<BriefStartResult> => {
    if (!articleId) return "error";
    try {
      const p = await api.startBrief(articleId, opts);
      if (open.current === articleId) setProgress(p);
      return "started";
    } catch (err) {
      if (err instanceof ApiError && (err.code === "no_api_key" || err.code === "site_updated")) return err.code;
      return "error";
    }
  }, [articleId]);

  const cancel = useCallback(async () => {
    if (!articleId) return;
    try {
      const p = await api.cancelBrief(articleId);
      if (open.current === articleId) setProgress(p);
    } catch { /* it ends anyway */ }
  }, [articleId]);

  return { progress, running, start, cancel };
}
