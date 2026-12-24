/** a diagram node's colours (a causal loop diagram's variables), the same as a sticky note's; none is white */
export const DIAGRAM_COLORS = ["yellow", "orange", "green", "blue", "pink"] as const;
export type DiagramColor = (typeof DIAGRAM_COLORS)[number];
export const isDiagramColor = (v: unknown): v is DiagramColor => DIAGRAM_COLORS.includes(v as DiagramColor);
