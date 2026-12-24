import { ASSISTANT_IMAGE_EDGE, type AssistantImage } from "@think/shared";
import { t } from "../i18n";

/** an image sent with a message: made small here, so the request stays light */
export interface Attachment { image: AssistantImage; blob: Blob; width: number; height: number; preview: string; name: string }

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("could not draw"))), type, quality));
}

/** whether any pixel is see-through (then it stays a PNG) */
function seeThrough(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < data.length; i += 4 * 7) if (data[i]! < 250) return true;
  return false;
}

/** a picture the owner added, with its long edge at most ASSISTANT_IMAGE_EDGE: a JPEG, or a PNG when it is see-through */
export async function shrinkImage(file: Blob, name = t("ai.image")): Promise<Attachment> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, ASSISTANT_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const png = seeThrough(ctx, width, height);
  const blob = await toBlob(canvas, png ? "image/png" : "image/jpeg", png ? undefined : 0.85);
  return {
    image: { mediaType: png ? "image/png" : "image/jpeg", base64: await blobToBase64(blob) },
    blob, width, height, preview: URL.createObjectURL(blob), name,
  };
}
