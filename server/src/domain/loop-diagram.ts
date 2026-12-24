import type { SaveBatch } from "@think/shared";
import { checkChartKept } from "./diagram-chart";

/**
 * A causal loop diagram's rules for a save (shared/src/loop-diagram.ts has its elements): it keeps its one chart
 * (domain/diagram-chart). A link whose end is gone, or a second one the same way between two variables, is not
 * refused: it is not drawn (loopDiagramOf). Throws DomainError("invalid_loop_diagram").
 */
export function checkLoopSave(charts: readonly string[], batch: SaveBatch): void {
  checkChartKept(charts, batch, "invalid_loop_diagram");
}
