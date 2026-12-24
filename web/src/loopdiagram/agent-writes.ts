import { diagramAgentPick, diagramAgentWrites, diagramAgentWriteText, type DiagramAgentWrites } from "../diagram/agent-writes";
import { t } from "../i18n";

/**
 * what an AI 生成 message wrote on a loop diagram: its variables and links, and its loops' names (the chart:
 * `turned`) (diagram/agent-writes.ts)
 */
export type LoopAgentWrites = DiagramAgentWrites;
export const loopAgentWrites = diagramAgentWrites;
/** what is selected after it: the variables it added, else the links it added, else what it changed */
export const loopAgentPick = diagramAgentPick;
/** the toast's words: AI 加了 3 個變數、4 條連線 */
export const loopAgentWriteText = (w: LoopAgentWrites) =>
  diagramAgentWriteText(w, {
    nodes: (n) => t("loop.nVariables", { n }), links: (n) => t("loop.nLinks", { n }), deleted: (n) => t("loop.deletedN", { n }),
    none: t("loop.wroteNone"), chart: t("loop.savedNames"),
  });
