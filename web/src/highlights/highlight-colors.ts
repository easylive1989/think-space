import type { HighlightColor } from "@think/shared";
import { t } from "../i18n";

/** what each colour is called; the colours themselves are styles.css's --hl-<colour> */
export const HIGHLIGHT_COLOR_LABEL: Record<HighlightColor, string> = { yellow: t("highlight.colorYellow"), green: t("highlight.colorGreen"), blue: t("highlight.colorBlue"), pink: t("highlight.colorPink") };
