import { aiModelName, estimateTranslationCost, keysForChoice, TRANSLATE_CONFIRM_CHARS, type TranslationProgress } from "@think/shared";
import { api, loadBrowserKeys } from "../api/client";
import { t } from "../i18n";
import { confirmFirst } from "../ui/confirm";
import { useArticleJob, type ArticleJob } from "./use-article-job";

/** site_updated: deployed again since this tab opened, so it must be reloaded first (api/site-updated.ts) */
type Refusal = "no_api_key" | "too_long" | "site_updated";
export type StartResult = "started" | "error" | Refusal;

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

const TRANSLATION: ArticleJob<TranslationProgress, Refusal, []> = {
  pollMs: 1000,
  progress: (id) => api.translationProgress(id),
  start: (id) => api.translateArticle(id),
  cancel: (id) => api.cancelTranslation(id),
  codes: ["no_api_key", "too_long", "site_updated"],
  finished: (p) => p.state === "idle",
};

/** The open article's translation in progress: when it ended well, the article (now the translation) is read again (use-article-job.ts) */
export const useArticleTranslation = (articleId: string | undefined, onFinished: () => void) =>
  useArticleJob(TRANSLATION, articleId, onFinished);
