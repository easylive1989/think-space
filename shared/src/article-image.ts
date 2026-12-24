import type { KeyOwner } from "./ai-providers";

/**
 * 生圖: the models AI 生成's generate_image draws with (the picture is kept as one of the site's images). OpenAI and
 * Cloudflare Workers AI draw (Claude does not; Gemini was taken out 2026-11-25; Cloudflare added 2026-11-30); the
 * models are fixed here, checked against each provider's docs.
 */

export type ImageShape = "wide" | "square" | "tall";

/** the description, at most */
export const IMAGE_PROMPT_MAX = 4_000;

export type ImageProvider = Extract<KeyOwner, "openai" | "cloudflare">;
export interface ImageModelInfo {
  id: string;
  label: string;
  provider: ImageProvider;
  /** false where the model draws from words alone (no picture to draw from) */
  fromImages: boolean;
}

export const IMAGE_MODELS: readonly ImageModelInfo[] = [
  // 2026-11-20, OpenAI's image generation guide: GPT Image 2.6 Flare for everyday pictures, Sunburst for finer ones
  { id: "gpt-image-2.6-flare", label: "GPT Image 2.6 Flare（建議、較快）", provider: "openai", fromImages: true },
  { id: "gpt-image-2.6-sunburst", label: "GPT Image 2.6 Sunburst（較精細、較慢）", provider: "openai", fromImages: true },
  // 2026-11-30, Cloudflare Workers AI's model pages: text-to-image, within the daily free Neurons
  { id: "@cf/black-forest-labs/flux-1-schnell", label: "FLUX.1 Schnell（建議、較快）", provider: "cloudflare", fromImages: false },
  { id: "@cf/stabilityai/stable-diffusion-xl-base-1.0", label: "Stable Diffusion XL", provider: "cloudflare", fromImages: false },
];
/** each provider's model before the owner chose one */
export const DEFAULT_IMAGE_MODELS: Record<ImageProvider, string> = {
  openai: "gpt-image-2.6-flare", cloudflare: "@cf/black-forest-labs/flux-1-schnell",
};
/** in this order when none is chosen: the first with a key draws */
export const IMAGE_PROVIDERS: readonly ImageProvider[] = ["openai", "cloudflare"];
export const isImageProvider = (v: unknown): v is ImageProvider => IMAGE_PROVIDERS.includes(v as ImageProvider);

export const imageModel = (id: unknown): ImageModelInfo | undefined => IMAGE_MODELS.find((m) => m.id === id);

/** the choice on 設定 › AI: null until the owner picks one */
export interface ImageChoiceView { model: string | null }

/**
 * which model draws, with the keys at hand: the chosen one (when its provider's key is there), or, with none chosen,
 * the default of the first provider whose key is there; undefined when there is no key for it
 */
export function imageModelFor(chosen: string | null, has: (p: ImageProvider) => boolean): ImageModelInfo | undefined {
  const model = imageModel(chosen);
  if (model) return has(model.provider) ? model : undefined;
  const provider = IMAGE_PROVIDERS.find(has);
  return provider ? imageModel(DEFAULT_IMAGE_MODELS[provider]) : undefined;
}

/** the keys a picture may need: the chosen model's provider's, or, with none chosen, every provider that draws */
export const keysForImage = (choice: ImageChoiceView): ImageProvider[] => {
  const model = imageModel(choice.model);
  return model ? [model.provider] : [...IMAGE_PROVIDERS];
};
