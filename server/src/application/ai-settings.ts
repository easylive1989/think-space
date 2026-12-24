import { AI_PROVIDERS, DEFAULT_AI_PROVIDER, isAiEffort, isAiModel, isAiProvider, type AiChoiceInput, type AiChoiceView, type AiProvider, type RequestKeys } from "@think/shared";
import { DomainError } from "../domain/errors";

/** what a model runs with: the provider's key (the request's, held only while the job runs), and the model and effort chosen on the settings page */
export interface AiConfig { provider: AiProvider; apiKey: string; model: string; effort: string }

/** a feature's choice of provider, model and effort (AI 翻譯 and 白板 AI each have one): in meta */
export interface AiChoiceStore {
  read(): Partial<Record<keyof AiChoiceInput, string>>;
  write(choice: AiChoiceInput): void;
}

/** one feature's provider, model and effort (owner only); the keys are in the owner's browser, and come with a request */
export interface AiChoiceService {
  view(): AiChoiceView;
  /** throws DomainError("invalid_model") for a model or effort the provider does not have */
  update(input: AiChoiceInput): AiChoiceView;
  /** who answers, and with what, of the keys a request brought; throws DomainError("no_api_key") when the chosen provider's is not among them */
  forRunning(keys: RequestKeys): AiConfig;
}

/** AI 翻譯's choice (Podcast transcripts are tidied with it too) */
export type AiSettingsService = AiChoiceService;

const defaultAiChoice = (): AiChoiceInput => {
  const p = AI_PROVIDERS.find((x) => x.id === DEFAULT_AI_PROVIDER)!;
  return { provider: p.id, model: p.defaultModel, effort: p.defaultEffort };
};

/** defaultEffort: the effort before the owner chose one, when the provider has it (文章 AI: low, the owner is waiting) */
/** defaultModels: a provider's model before the owner chose one (AI 簡介: the cheapest, fastest) */
export function createAiChoiceService(deps: { store: AiChoiceStore; defaultEffort?: string; defaultModels?: Partial<Record<AiProvider, string>> }): AiChoiceService {
  const { store } = deps;
  // what was kept, made whole again: a model or effort the provider no longer has falls back to its default
  const current = (): AiChoiceInput => {
    const s = store.read();
    const provider = isAiProvider(s.provider) ? s.provider : defaultAiChoice().provider;
    const info = AI_PROVIDERS.find((p) => p.id === provider)!;
    return {
      provider,
      model: isAiModel(provider, s.model) ? s.model!
        : isAiModel(provider, deps.defaultModels?.[provider]) ? deps.defaultModels![provider]! : info.defaultModel,
      effort: isAiEffort(provider, s.effort) ? s.effort!
        : isAiEffort(provider, deps.defaultEffort) ? deps.defaultEffort! : info.defaultEffort,
    };
  };
  const view = (): AiChoiceView => current();
  return {
    view,
    update(input) {
      if (!isAiModel(input.provider, input.model) || !isAiEffort(input.provider, input.effort)) throw new DomainError("invalid_model");
      store.write({ provider: input.provider, model: input.model, effort: input.effort });
      return view();
    },
    forRunning(keys) {
      const s = current();
      const apiKey = keys[s.provider];
      if (!apiKey) throw new DomainError("no_api_key");
      return { ...s, apiKey };
    },
  };
}
