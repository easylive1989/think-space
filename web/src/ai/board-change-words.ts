import type { BoardChange } from "@think/shared";
import { t } from "../i18n";

/** a board proposal's changes in words: on the panel's card and on the board, where they are looked at one by one */
export const CHANGE_WORDS = { added: t("ai.listAdded"), changed: t("ai.listChanged"), removed: t("ai.listRemoved") };
export const CHANGE_SIGNS = { added: "+", changed: "~", removed: "−" };

/** a change's words for the list: its own, a link's ends, or what kind of thing it is */
export function changeWords(c: BoardChange): string {
  if (c.label) return c.was !== undefined && c.was ? t("ai.listWas", { was: c.was, now: c.label }) : c.label;
  if (c.ends) return c.ends.from || c.ends.to ? t("ai.listLink", { from: c.ends.from || "…", to: c.ends.to || "…" }) : t("ai.listLinkOnly");
  return c.kind === "chart" ? t("ai.listChart") : c.kind === "image" ? t("ai.listImage") : c.kind === "frame" ? t("ai.listFrame") : t("ai.listShape");
}
