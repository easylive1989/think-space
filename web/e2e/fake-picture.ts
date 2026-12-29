import { randomBytes } from "node:crypto";
import sharp from "sharp";

/** a description that the fakes refuse, as a provider's moderation does */
export const FAKE_REFUSED_PICTURE = "違規";

/** the size the fakes draw each shape (small, so tests are quick) */
const SIZES: Record<string, [number, number]> = { wide: [300, 200], square: [200, 200], tall: [200, 300] };
const COLOURS: [string, string][] = [["紅", "#e03131"], ["藍", "#1971c2"], ["綠", "#2f9e44"]];

type Shape = "wide" | "square" | "tall";

/**
 * What the fake image models draw: a plain PNG of the shape asked, red, blue or green when the description says so
 * (grey otherwise), so a test can tell its pictures apart. With no shape asked the fake "chooses" as a model would,
 * from the description: 直式 is tall, 正方 square, anything else wide. With a picture to draw from (OpenAI's edits,
 * Gemini's inline data) it is that picture's colour, unless the description names one.
 */
export async function fakePicture(prompt: string, shape: Shape | undefined, reference?: Buffer): Promise<string> {
  const [width, height] = SIZES[shape ?? shapeOfWords(prompt)] ?? SIZES.wide!;
  let colour = COLOURS.find(([word]) => prompt.includes(word))?.[1];
  if (!colour && reference) {
    const stats = await sharp(reference).stats().catch(() => null);
    if (stats) colour = `#${[stats.dominant.r, stats.dominant.g, stats.dominant.b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  }
  const png = await sharp({ create: { width, height, channels: 3, background: colour ?? "#868e96" } }).png().toBuffer();
  return png.toString("base64");
}

const shapeOfWords = (prompt: string): Shape => (prompt.includes("直式") ? "tall" : prompt.includes("正方") ? "square" : "wide");
/** the shape a size asks for; undefined for "auto" (the model chooses) */
export const shapeOfSize = (size: string): Shape | undefined => ({ "1536x1024": "wide", "1024x1024": "square", "1024x1536": "tall" } as const)[size as "1024x1024"];

/** a photo as large as a phone takes, of its own for each seed */
export const photo = (seed: number) =>
  sharp(randomBytes(3000 * 2000 * 3), { raw: { width: 3000, height: 2000, channels: 3 } })
    .blur(2).modulate({ hue: seed * 37 }).jpeg({ quality: 90 }).toBuffer();
