import { DEFAULT_SPEECH_MODEL, speechProviderOf, type RequestKeys, type SpeechModel, type SpeechSettingsInput, type SpeechSettingsView } from "@think/shared";
import { DomainError } from "../domain/errors";
import type { SpeechSettings, SpeechToText } from "./speech-to-text";

/** where the chosen speech-to-text model (Groq's or OpenAI's) is kept: on the server. The keys are not: they are in the owner's browser */
export interface SpeechSettingsStore {
  read(): { model: SpeechModel };
  write(settings: { model: SpeechModel }): void;
}

export const defaultSpeechSettings = (): { model: SpeechModel } => ({ model: DEFAULT_SPEECH_MODEL });

/** the settings page's speech-to-text section (owner only) */
export interface SpeechSettingsService {
  view(): SpeechSettingsView;
  update(input: SpeechSettingsInput): SpeechSettingsView;
  /** resolves when Groq takes the key; DomainError("invalid_key") when it does not, whatever went wrong. Keeps nothing */
  check(apiKey: string): Promise<void>;
  /**
   * what a transcription runs with: the model and its provider's key, of the keys a request brought; throws
   * DomainError("no_groq_key") or ("no_openai_key") when that key is not among them
   */
  forTranscribing(keys: RequestKeys): SpeechSettings;
}

export function createSpeechSettingsService(deps: { store: SpeechSettingsStore; speech: SpeechToText }): SpeechSettingsService {
  const { store, speech } = deps;
  const view = (): SpeechSettingsView => ({ model: store.read().model });
  return {
    view,
    update(input) {
      store.write({ model: input.model });
      return view();
    },
    async check(apiKey) {
      const model = store.read().model;
      try {
        // the key is always Groq's: tried with a Groq model, whichever is chosen
        await speech.check({ apiKey: apiKey.trim(), model: speechProviderOf(model) === "groq" ? model : DEFAULT_SPEECH_MODEL });
      } catch {
        // never the provider's own error: it may hold the key
        throw new DomainError("invalid_key");
      }
    },
    forTranscribing(keys) {
      const { model } = store.read();
      const provider = speechProviderOf(model);
      const apiKey = keys[provider];
      if (!apiKey) throw new DomainError(provider === "openai" ? "no_openai_key" : "no_groq_key");
      return { apiKey, model };
    },
  };
}
