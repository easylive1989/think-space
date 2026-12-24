/** the backgrounds part of a text may have (文字底色); names, not hex, so the look can change without touching stored text */
export const BACKGROUND_COLORS = ["yellow", "green", "blue", "pink", "purple", "gray"] as const;
export type BackgroundColor = (typeof BACKGROUND_COLORS)[number];

/**
 * `=={<color>}<text>==` gives part of an article's or a sticky note's text a background; one line. Close to the
 * `==highlight==` of other markdown apps, which keep the words when they read it. A colored span may sit inside
 * it (`=={yellow}{{red|…}}==`) or around it (`{{red|=={yellow}…==}}`): neither marker can end the other.
 * Unknown color names are not markers, so `==` in ordinary text is left alone.
 */
export const BACKGROUND_RE = new RegExp(`==\\{(${BACKGROUND_COLORS.join("|")})\\}((?:(?!==)[^\\n])+)==`, "g");

/** text with each span with a background read as its words */
export const backgroundsAsText = (text: string) => text.replace(BACKGROUND_RE, (_, _color: string, inner: string) => inner);

/** `==` in text with a background, made full width so it cannot close the span */
export const safeEquals = (text: string) => text.replace(/==/g, "＝＝");
/** span contents that cannot end the span early: `==`, and a `=` right before the closing `==`, become full-width */
export const safeBackgroundText = (inner: string) => safeEquals(inner).replace(/=$/, "＝");
