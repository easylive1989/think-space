import { t } from "../i18n";
import { PICTURE_CSS } from "./epub-picture";
/** an EPUB's page: light (the book's own colours), sepia or dark */
export type EpubTheme = "light" | "sepia" | "dark";
/** how EPUBs are shown on this device: the text's size (percent of the book's own) and the page's colours */
export interface EpubLook { fontSize: number; theme: EpubTheme }

export const DEFAULT_LOOK: EpubLook = { fontSize: 100, theme: "light" };
export const FONT_SIZES = [80, 90, 100, 110, 120, 135, 150, 175, 200];

/** what each theme paints: the page around the text, the text, and links (light keeps the book's own) */
export const THEMES: Record<EpubTheme, { label: string; background: string; color?: string; link?: string }> = {
  light: { label: t("books.themeLight"), background: "#ffffff" },
  sepia: { label: t("books.themeSepia"), background: "#f4ecd8", color: "#4b3a28", link: "#8a4b0f" },
  dark: { label: t("books.themeDark"), background: "#1c1c1e", color: "#d4d4d4", link: "#8ab4f8" },
};

const KEY = "think.epubLook";
type Store = Pick<Storage, "getItem" | "setItem">;

const isTheme = (v: unknown): v is EpubTheme => typeof v === "string" && Object.hasOwn(THEMES, v);

/** the look kept on this device; what it cannot use is forgotten */
export function readLook(storage: Pick<Storage, "getItem"> | null): EpubLook {
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? "null") as Partial<EpubLook> | null;
    if (!saved || typeof saved !== "object") return DEFAULT_LOOK;
    return {
      fontSize: FONT_SIZES.includes(saved.fontSize as number) ? saved.fontSize! : DEFAULT_LOOK.fontSize,
      theme: isTheme(saved.theme) ? saved.theme : DEFAULT_LOOK.theme,
    };
  } catch {
    return DEFAULT_LOOK;
  }
}

export function saveLook(storage: Store | null, look: EpubLook): void {
  try {
    storage?.setItem(KEY, JSON.stringify(look));
  } catch {
    // a private window: kept for this visit only
  }
}

/** the next size up or down; the ends stay */
export function fontStep(size: number, steps: 1 | -1): number {
  if (steps > 0) return FONT_SIZES.find((s) => s > size) ?? FONT_SIZES.at(-1)!;
  return FONT_SIZES.findLast((s) => s < size) ?? FONT_SIZES[0]!;
}

/**
 * The style the book's pages get, after the book's own: the size of its text, and for sepia and dark, its colours
 * (every element's, so that no dark text is left on a dark page; pictures keep theirs). The page is painted in the
 * theme's colour, and so is the space around it (foliate-js paints that with --theme-bg-color). Over a picture the
 * pointer is a magnifier: a click opens it large.
 */
export function lookCss(look: EpubLook): string {
  const theme = THEMES[look.theme];
  const base = `html { --theme-bg-color: ${theme.background}; font-size: ${look.fontSize}% !important; }`;
  if (!theme.color) return `html { color-scheme: light; }\n${base}\n${PICTURE_CSS}`;
  return [
    PICTURE_CSS,
    `html { color-scheme: ${look.theme === "dark" ? "dark" : "light"}; background: ${theme.background} !important; }`,
    base,
    `html, body { color: ${theme.color} !important; }`,
    "body { background: transparent !important; }",
    "body *:not(img, svg, svg *, video, canvas) { color: inherit !important; background-color: transparent !important; border-color: currentColor !important; }",
    `a:any-link, a:any-link * { color: ${theme.link} !important; }`,
  ].join("\n");
}
