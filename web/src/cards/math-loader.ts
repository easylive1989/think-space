import type { MathRenderer } from "./markdown";

/** what draws formulas (Temml), loaded the first time a formula is shown: never for a page without one */
let renderer: MathRenderer | undefined;
let loading: Promise<MathRenderer> | undefined;

/** the formula renderer, once it has come */
export const loadedMath = () => renderer;

export const loadMath = () => (loading ??= import("./math-render").then((m) => (renderer = m.renderMath)));
