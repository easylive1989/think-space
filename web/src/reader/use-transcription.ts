import { useCallback, useEffect, useRef, useState } from "react";
import type { TranscriptionProgress } from "@think/shared";
import { api, ApiError } from "../api/client";

/** how often a transcript waiting or being made is asked about */
const TRANSCRIPTION_POLL_MS = 1500;

/** site_updated: deployed again since this tab opened, so it must be reloaded first (api/site-updated.ts) */
export type TranscribeStartResult = "started" | "no_groq_key" | "no_openai_key" | "has_transcript" | "site_updated" | "error";

/**
 * The open episode's transcript being made: asked about as it opens (one may be going, started elsewhere), then while
 * it waits or runs. onFinished: it ended well, so the article (with its transcript) is read again.
 */
export function useArticleTranscription(articleId: string | undefined, onFinished: () => void) {
  const [progress, setProgress] = useState<TranscriptionProgress | null>(null);
  const open = useRef(articleId);
  open.current = articleId;
  const finished = useRef(onFinished);
  finished.current = onFinished;
  /** bumped by 產生逐字稿: what was asked before it is out of date */
  const asked = useRef(0);

  useEffect(() => {
    setProgress(null);
    if (!articleId) return;
    let alive = true;
    const at = asked.current;
    api.transcriptionProgress(articleId).then((p) => { if (alive && asked.current === at) setProgress(p); }, () => {});
    return () => { alive = false; };
  }, [articleId]);

  const going = progress?.state === "running" || progress?.state === "queued";
  useEffect(() => {
    if (!going || !articleId) return;
    let alive = true;
    const timer = setInterval(() => {
      api.transcriptionProgress(articleId).then((p) => {
        if (!alive || open.current !== articleId) return;
        setProgress(p);
        if (p.state === "idle") finished.current();
      }, () => {});
    }, TRANSCRIPTION_POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [going, articleId]);

  const start = useCallback(async (): Promise<TranscribeStartResult> => {
    if (!articleId) return "error";
    asked.current++;
    try {
      const p = await api.transcribeArticle(articleId);
      if (open.current === articleId) setProgress(p);
      return "started";
    } catch (err) {
      if (err instanceof ApiError && (err.code === "no_groq_key" || err.code === "no_openai_key" || err.code === "has_transcript" || err.code === "site_updated")) return err.code;
      return "error";
    }
  }, [articleId]);

  const cancel = useCallback(async () => {
    if (!articleId) return;
    try {
      const p = await api.cancelTranscription(articleId);
      if (open.current === articleId) setProgress(p);
    } catch { /* it ends anyway, or is still shown as going */ }
  }, [articleId]);

  return { progress, start, cancel };
}
