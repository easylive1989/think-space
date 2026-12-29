import { mentionsAsNames } from "./links";
import { BACKGROUND_RE, backgroundsAsText, type BackgroundColor } from "./text-background";

/** the palette for coloring part of a card's text; names, not hex, so the look can change without touching stored text */
/**
 * every color a marker may name. teal, pink, brown and gray are no longer offered (2026-11-22, Paul: too many
 * colors that look alike) but text already colored with them still shows them
 */
export const TEXT_COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink", "brown", "gray"] as const;
export type TextColor = (typeof TEXT_COLORS)[number];

/** the colors the pickers offer, in their order (紅橙黃綠藍靛紫; 預設 is the black of the text) */
export const PICKER_TEXT_COLORS = ["red", "orange", "yellow", "green", "blue", "indigo", "purple"] as const satisfies readonly TextColor[];

/**
 * `{{<color>|<text>}}` colors part of a sticky or markdown card; one line, not nested.
 * Unknown color names are not markers, so a literal `{{` in ordinary text is left alone.
 * Inside a markdown table cell the separator is written `\|`, as for mentions.
 */
const OPENS = `\\{\\{(?:${TEXT_COLORS.join("|")})\\\\?\\|`;
// (it ends where another begins, so a line full of ones never closed takes linear time)
export const COLOR_RE = new RegExp(`\\{\\{(${TEXT_COLORS.join("|")})\\\\?\\|((?:(?!\\}\\}|${OPENS})[^\\n])+)\\}\\}`, "g");

/** text with each colored span, and each span with a background (文字底色, text-background.ts), read as its words */
export const colorsAsText = (text: string) =>
  backgroundsAsText(backgroundsAsText(text).replace(COLOR_RE, (_, _color: string, inner: string) => inner));

/** text as people read it: no color markers, mentions as their names */
export const plainText = (text: string) => mentionsAsNames(colorsAsText(text));

/** span contents that cannot end the span early: `}}`, and a `}` right before the closing `}}`, become full-width */
/** `}}` in plain text, made full width so it cannot close a color */
export const safeBraces = (text: string) => text.replace(/\}\}/g, "｝｝");
export const safeColoredText = (inner: string) => safeBraces(inner).replace(/\}$/, "｝");

/** a piece of a line of plain text (a sticky note's) with the color and background (文字底色) it is written with */
export interface StyledRun { text: string; color?: TextColor; background?: BackgroundColor }

const firstMatch = (re: RegExp, text: string) => text.matchAll(re).next().value;

/**
 * a line of plain text in pieces, its color and background markers read (either may sit inside the other, once),
 * left to right as markdown reads them
 */
export function styledRuns(line: string, color?: TextColor, background?: BackgroundColor): StyledRun[] {
  const out: StyledRun[] = [];
  const plain = (text: string) => { if (text) out.push({ text, ...(color ? { color } : {}), ...(background ? { background } : {}) }); };
  let rest = line;
  for (;;) {
    const c = color ? undefined : firstMatch(COLOR_RE, rest);
    const b = background ? undefined : firstMatch(BACKGROUND_RE, rest);
    const m = c && (!b || c.index! <= b.index!) ? c : b;
    if (!m) break;
    plain(rest.slice(0, m.index));
    out.push(...(m === c
      ? styledRuns(m[2]!, m[1] as TextColor, background)
      : styledRuns(m[2]!, color, m[1] as BackgroundColor)));
    rest = rest.slice(m.index! + m[0].length);
  }
  plain(rest);
  return out;
}
