import { useCallback, useEffect, useRef, useState } from "react";
import { aiModelName, estimateTranslationCost, keysForChoice, TRANSLATE_CONFIRM_CHARS, type TranslationProgress } from "@think/shared";
import { api, ApiError, loadBrowserKeys } from "../api/client";
import { t } from "../i18n";
import { confirmFirst } from "../ui/confirm";

/** how often a run in progress is asked about */
const TRANSLATION_POLL_MS = 1000;

/** site_updated: deployed again since this tab opened, so it must be reloaded first (api/site-updated.ts) */
export type StartResult = "started" | "no_api_key" | "too_long" | "site_updated" | "error";

/**
 * Before a long article is translated (TRANSLATE_CONFIRM_CHARS): whether this browser has the key AI 翻譯 needs, and
 * whether the owner will pay what it costs (asked). "go" for a short one, or once asked; "cancelled" when they will not
 */
export async function beforeTranslating(chars: number): Promise<"go" | "cancelled" | "no_api_key" | "site_updated"> {
  if (chars <= TRANSLATE_CONFIRM_CHARS) return "go";
  const settings = await api.aiSettings().catch(() => null);
  if (!settings) return "go";
  // no key in this browser for that provider: say so before asking about the cost
  // a tab from before a deploy cannot load the key helpers: it says to reload, not that nothing happened
  const missing = await loadBrowserKeys().then((k) => k.missingKeys(keysForChoice(settings))).catch(() => null);
  if (missing === null) return "site_updated";
  if (missing.length > 0) return "no_api_key";
  const cost = estimateTranslationCost(chars, settings.model);
  const price = cost === null ? t("reader.noPrice") : t("reader.priceAbout", { price: cost < 0.01 ? t("reader.priceBelow") : cost.toFixed(2) });
  return (await confirmFirst(t("reader.translateConfirm", { chars: Math.round(chars / 1000), model: aiModelName(settings.model), price }), t("reader.translate"), { danger: false })) ? "go" : "cancelled";
}

/**
 * The open article's translation in progress: asked about as it opens (one may be running, started elsewhere), then
 * every second while it runs. onFinished: a run ended well, so the article (now the translation) is read again.
 */
export function useArticleTranslation(articleId: string | undefined, onFinished: () => void) {
  const [progress, setProgress] = useState<TranslationProgress | null>(null);
  const open = useRef(articleId);
  open.current = articleId;
  const finished = useRef(onFinished);
  finished.current = onFinished;

  useEffect(() => {
    setProgress(null);
    if (!articleId) return;
    let alive = true;
    api.translationProgress(articleId).then((p) => { if (alive) setProgress(p); }, () => {});
    return () => { alive = false; };
  }, [articleId]);

  const running = progress?.state === "running" || progress?.state === "queued";
  useEffect(() => {
    if (!running || !articleId) return;
    let alive = true;
    const timer = setInterval(() => {
      api.translationProgress(articleId).then((p) => {
        if (!alive || open.current !== articleId) return;
        setProgress(p);
        if (p.state === "idle") finished.current();
      }, () => {});
    }, TRANSLATION_POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [running, articleId]);

  const start = useCallback(async (): Promise<StartResult> => {
    if (!articleId) return "error";
    try {
      const p = await api.translateArticle(articleId);
      if (open.current === articleId) setProgress(p);
      return "started";
    } catch (err) {
      if (err instanceof ApiError && (err.code === "no_api_key" || err.code === "too_long" || err.code === "site_updated")) return err.code;
      return "error";
    }
  }, [articleId]);

  const cancel = useCallback(async () => {
    if (!articleId) return;
    try {
      const p = await api.cancelTranslation(articleId);
      if (open.current === articleId) setProgress(p);
    } catch { /* it ends anyway, or is still shown as running */ }
  }, [articleId]);

  return { progress, start, cancel };
}
