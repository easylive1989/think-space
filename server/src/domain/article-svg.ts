import type { ImageShape } from "@think/shared";

/**
 * AI 生成's SVG pictures (draw_svg): the model writes an SVG, which is cleaned (cleanSvg), sized and kept as a raster
 * picture of the site's. Nothing of the SVG itself reaches an article or a whiteboard.
 */

/** the size each shape is drawn at (its pixels, before the site's images are made at most 2048 on a side) */
const SVG_SIZES: Record<ImageShape, { width: number; height: number }> = {
  wide: { width: 1200, height: 800 }, square: { width: 1000, height: 1000 }, tall: { width: 800, height: 1200 },
};

/** the long side of a picture whose shape the model chose */
const SVG_LONG_SIDE = 1200;

const NUMBER = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/;
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

/** the size a viewBox is drawn at with its long side SVG_LONG_SIDE; undefined when it is not one */
function longSided(viewBox: string): { width: number; height: number } | undefined {
  const [, , w, h] = viewBox.trim().split(/[\s,]+/).map(Number);
  if (!(w! > 0 && h! > 0 && Number.isFinite(w) && Number.isFinite(h))) return undefined;
  const scale = SVG_LONG_SIDE / Math.max(w!, h!);
  return { width: Math.max(1, Math.round(w! * scale)), height: Math.max(1, Math.round(h! * scale)) };
}

/**
 * A cleaned SVG (cleanSvg's: its root's attributes in double quotes) drawn at the shape's size: its width and height
 * are the shape's, and what it drew in keeps its place by its viewBox (made of its own width and height, or the
 * shape's, when it had none). With no shape it keeps its own proportions, its long side SVG_LONG_SIDE (wide's size
 * when it says nothing of its size).
 */
export function sizedSvg(svg: string, shape?: ImageShape): string {
  const open = /^<svg\b[^>]*?(\/?)>/.exec(svg);
  if (!open) return svg;
  const tag = open[0];
  let viewBox = attr(tag, "viewBox");
  if (!viewBox) {
    const w = NUMBER.exec(attr(tag, "width") ?? "")?.[1];
    const h = NUMBER.exec(attr(tag, "height") ?? "")?.[1];
    const fallback = SVG_SIZES[shape ?? "wide"];
    viewBox = w && h ? `0 0 ${w} ${h}` : `0 0 ${fallback.width} ${fallback.height}`;
  }
  const { width, height } = shape ? SVG_SIZES[shape] : longSided(viewBox) ?? SVG_SIZES.wide;
  const rest = tag.slice(4, tag.length - 1 - open[1]!.length).replace(/\s(?:width|height|viewBox)="[^"]*"/g, "");
  return `<svg${rest} viewBox="${viewBox}" width="${width}" height="${height}"${open[1]}>${svg.slice(tag.length)}`;
}
