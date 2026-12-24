import type { BackgroundColor, TextColor } from "@think/shared";
import { t } from "../i18n";

/** the shade of each text color; must match the `.tc-*` rules in styles.css */
export const TEXT_COLOR_HEX: Record<TextColor, string> = {
  red: "#c81e1e",
  orange: "#b3400c",
  yellow: "#8a5a00",
  green: "#166534",
  teal: "#0f766e",
  blue: "#0369a1",
  indigo: "#4338ca",
  purple: "#7e22ce",
  pink: "#be185d",
  brown: "#7c4a1e",
  gray: "#4b5563",
};

/** what the pickers call each color */
export const TEXT_COLOR_NAMES: Record<TextColor, string> = {
  red: t("cards.colorRed"), orange: t("cards.colorOrange"), yellow: t("cards.colorYellow"), green: t("cards.colorGreen"), teal: t("cards.colorTeal"), blue: t("cards.colorBlue"), indigo: t("cards.colorIndigo"), purple: t("cards.colorPurple"), pink: t("cards.colorPink"), brown: t("cards.colorBrown"), gray: t("cards.colorGray"),
};

/** what the pickers call each background (文字底色); the shades are the --tb-* tokens in styles.css */
export const BACKGROUND_NAMES: Record<BackgroundColor, string> = {
  yellow: t("cards.colorYellow"), green: t("cards.colorGreen"), blue: t("cards.colorBlue"), pink: t("cards.colorPink"), purple: t("cards.colorPurple"), gray: t("cards.colorGray"),
};
