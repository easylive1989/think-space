import { imageModel, imageModelFor, type ImageChoiceView, type ImageProvider, type RequestKeys } from "@think/shared";
import { DomainError } from "../domain/errors";

/** the model chosen for 文章 AI's pictures (meta image.model); null until the owner picks one */
export interface ImageChoiceStore {
  read(): string | null;
  write(model: string): void;
}

/** which model draws 文章 AI's pictures (owner only); the keys are in the owner's browser, and come with a request */
export interface ImageSettingsService {
  view(): ImageChoiceView;
  /** throws DomainError("invalid_model") for a model not offered */
  update(model: string): ImageChoiceView;
  /** who draws, with which key of the request's: throws DomainError("no_api_key") when there is none for it */
  forRunning(keys: RequestKeys): { provider: ImageProvider; model: string; apiKey: string };
}

export function createImageSettingsService(store: ImageChoiceStore): ImageSettingsService {
  // a model no longer offered reads as none chosen
  const view = (): ImageChoiceView => {
    const model = store.read();
    return { model: imageModel(model) ? model : null };
  };
  return {
    view,
    update(model) {
      if (!imageModel(model)) throw new DomainError("invalid_model");
      store.write(model);
      return view();
    },
    forRunning(keys) {
      const model = imageModelFor(view().model, (p) => !!keys[p]);
      if (!model) throw new DomainError("no_api_key");
      return { provider: model.provider, model: model.id, apiKey: keys[model.provider]! };
    },
  };
}
