import type { DiagramColor, LoopKind, SpaceKind } from "@think/shared";
import { t, type MessageKey } from "./index";

/** the keys without parameters */
type NameKey = Exclude<Extract<MessageKey, `names.${string}`>, "names.modelWithHint">;

/**
 * The names of what @think/shared defines (board kinds, colours, loop kinds, model hints) in the page's language. The shared `*_NAMES` stay Chinese for the server, the CLI and the
 * export; the web says them through these.
 */
const SPACE_KIND: Record<SpaceKind | "free", NameKey> = {
  free: "names.kindFree", mindmap: "names.kindMindmap", loops: "names.kindLoops",
};
const DIAGRAM_COLOR: Record<DiagramColor | "white", NameKey> = {
  white: "names.colorWhite", yellow: "names.colorYellow", orange: "names.colorOrange", green: "names.colorGreen", blue: "names.colorBlue", pink: "names.colorPink",
};
const LOOP_KIND: Record<LoopKind, NameKey> = { R: "names.loopR", B: "names.loopB" };
/** the hints in the models' labels (`Claude Sonnet 5.5（建議）`), as @think/shared writes them */
const MODEL_HINTS: Record<string, NameKey> = {
  "最便宜、最快": "names.hintCheapest", "建議": "names.hintRecommended", "更好": "names.hintBetter", "最好、最貴": "names.hintBest",
  "建議，較準": "names.hintAccurate", "較便宜、較快": "names.hintCheaper", "建議、較快": "names.hintFaster", "較精細、較慢": "names.hintFiner",
};

export const spaceKindName = (kind: SpaceKind | "free"): string => t(SPACE_KIND[kind]);
export const diagramColorName = (color: DiagramColor | "white"): string => t(DIAGRAM_COLOR[color]);
export const loopKindName = (kind: LoopKind): string => t(LOOP_KIND[kind]);

/** a model's label with its hint in the page's language; a hint not listed stays as it is */
export function modelLabel(label: string): string {
  const m = /^(.*)（(.*)）$/.exec(label);
  const key = m ? MODEL_HINTS[m[2]!] : undefined;
  return m && key ? t("names.modelWithHint", { name: m[1]!, hint: t(key) }) : label;
}

/** a sticky note's background, by its colour's name rather than its hex code (what a screen reader says) */
const STICKY_HEX: Record<string, DiagramColor> = { "#fff3a3": "yellow", "#ffd6a5": "orange", "#caffbf": "green", "#a0c4ff": "blue", "#ffc6ff": "pink" };
export const stickyColorName = (hex: string): string => (STICKY_HEX[hex.toLowerCase()] ? diagramColorName(STICKY_HEX[hex.toLowerCase()]!) : hex);
