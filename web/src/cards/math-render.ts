import temml from "temml";
import DOMPurify from "dompurify";
import type { MathRenderer } from "./markdown";

/**
 * Draws a formula's LaTeX (文章裡的數學公式) as MathML, which browsers lay out themselves (MathML Core): no fonts or
 * style sheets of ours. Loaded only for an article that has a formula (cards/math-loader.ts). Temml's `trust` stays
 * off (no \href, \htmlClass, \style…), and what it writes is sanitized again: a formula is the owner's text, but an
 * article may have come from anywhere (a clipped page, an AI).
 */
export const renderMath: MathRenderer = (tex, display) => {
  try {
    const html = temml.renderToString(tex, { displayMode: display, throwOnError: true, annotate: false, trust: false });
    return { html: DOMPurify.sanitize(html, { FORBID_ATTR: ["style", "id", "name", "href"] }) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
};
