import { useEffect, useState } from "react";
import { hasMath } from "@think/shared";
import type { MathRenderer } from "./markdown";
import { loadedMath, loadMath } from "./math-loader";

/**
 * draws the formulas in `markdown` (文章裡的數學公式, an AI answer), once Temml has come: loaded only for text that has
 * one, undefined until then (the formula shows as written meanwhile)
 */
export function useMathRenderer(markdown: string): MathRenderer | undefined {
  const wanted = hasMath(markdown);
  const [loaded, setLoaded] = useState<MathRenderer | undefined>(() => loadedMath());
  useEffect(() => {
    if (!wanted || loaded) return;
    let live = true;
    loadMath().then((m) => { if (live) setLoaded(() => m); }, () => {});
    return () => { live = false; };
  }, [wanted, loaded]);
  return wanted ? loaded : undefined;
}
