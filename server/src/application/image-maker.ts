import type { AssistantImage, ImageProvider, ImageShape } from "@think/shared";

/** why a picture was not drawn; detail is the provider's own words (the service hides the request's keys in it) */
export type ImageFailure = "invalid_key" | "rate_limited" | "refused" | "error";
export class ImageError extends Error {
  constructor(public reason: ImageFailure, public detail?: string) {
    super(`image ${reason}`);
  }
}

/** what a picture is drawn from */
export interface ImageAsk { prompt: string; shape?: ImageShape; images?: AssistantImage[] }

/** what draws a picture: one provider's image models (OpenAI's Images API, Cloudflare Workers AI) */
export interface ImageMaker {
  provider: ImageProvider;
  /**
   * resolves when the provider takes this key; throws when it does not. Only for a provider whose key is for pictures
   * alone (Cloudflare): the others' keys are tried by their translators
   */
  check?(apiKey: string): Promise<void>;
  /**
   * the picture's bytes as the provider made them; throws ImageError. With no shape the model chooses; with images it
   * draws from them (OpenAI edits them)
   */
  make(ask: ImageAsk, config: { model: string; apiKey: string }, signal: AbortSignal): Promise<Uint8Array>;
}
