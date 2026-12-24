import { DOMParser } from "linkedom";

/** the SVG elements kept: drawing, text, and the defs they use; anything else goes with all it holds */
const ELEMENTS = new Set([
  "svg", "g", "defs", "title", "desc", "symbol", "use", "rect", "circle", "ellipse", "line", "polyline", "polygon", "path",
  "text", "tspan", "textPath", "linearGradient", "radialGradient", "stop", "clipPath", "mask", "pattern", "marker",
]);
/** the attributes kept: geometry and paint; no handlers, no links outside the picture */
const ATTRIBUTES = new Set([
  "id", "viewBox", "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "dx", "dy", "d",
  "points", "transform", "preserveAspectRatio", "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width",
  "stroke-opacity", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset", "stroke-miterlimit",
  "opacity", "font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline",
  "alignment-baseline", "letter-spacing", "text-decoration", "writing-mode", "offset", "stop-color", "stop-opacity",
  "gradientUnits", "gradientTransform", "spreadMethod", "fx", "fy", "fr", "clip-path", "clip-rule", "clipPathUnits", "mask",
  "maskUnits", "maskContentUnits", "patternUnits", "patternContentUnits", "patternTransform", "markerWidth",
  "markerHeight", "markerUnits", "refX", "refY", "orient", "marker-start", "marker-mid", "marker-end", "visibility",
  "display", "style", "pathLength", "startOffset", "lengthAdjust", "textLength", "rotate", "href", "xlink:href",
]);
/** deeper than this is not a drawing: it is left out (and cannot exhaust the stack) */
const MAX_DEPTH = 64;
/** <use> copies other parts; many of them can multiply into a picture too big to draw */
const MAX_USES = 50;
/** url(…) only to something inside the picture: url(#id) */
const OUTSIDE_URL = /url\(\s*(?!['"]?#)/i;
const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ESCAPES[c]!);

function attributes(el: Element): string {
  let out = "";
  for (const { name, value } of Array.from(el.attributes)) {
    if (!ATTRIBUTES.has(name)) continue;
    // a backslash can spell url( in CSS without the letters: no escapes at all
    if (OUTSIDE_URL.test(value) || /@import|expression\s*\(|javascript:|\\/i.test(value)) continue;
    if (name === "href" || name === "xlink:href") {
      if (!value.startsWith("#")) continue;
      out += ` href="${escape(value)}"`;
      continue;
    }
    out += ` ${name}="${escape(value)}"`;
  }
  return out;
}

function write(node: Node, depth: number, uses: { n: number }): string {
  if (node.nodeType === 3) return escape(node.textContent ?? "");
  if (node.nodeType !== 1 || depth > MAX_DEPTH) return "";
  const el = node as Element;
  const name = el.localName ?? el.tagName;
  if (!ELEMENTS.has(name)) return "";
  if (name === "use" && ++uses.n > MAX_USES) return "";
  const inner = Array.from(el.childNodes).map((c) => write(c, depth + 1, uses)).join("");
  const root = name === "svg" && !el.parentElement;
  const open = `<${name}${root ? ' xmlns="http://www.w3.org/2000/svg"' : ""}${attributes(el)}`;
  return inner ? `${open}>${inner}</${name}>` : `${open}/>`;
}

/**
 * An SVG the model drew, rebuilt from what is known to be plain drawing: scripts, foreign content, style sheets,
 * handlers and anything reaching outside the picture are left out. Null when it is not an SVG document.
 * The browser shows it as an <img> (which runs nothing and fetches nothing) to draw it into a PNG; this is the second
 * guard, so nothing but drawing reaches the page.
 */
export function cleanSvg(svg: string): string | null {
  if (!/<svg[\s>]/i.test(svg)) return null;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(svg.trim().replace(/^<\?xml[^>]*\?>/, ""), "image/svg+xml") as unknown as Document;
  } catch {
    return null;
  }
  const root = doc.documentElement;
  if (!root || (root.localName ?? root.tagName) !== "svg") return null;
  try {
    return write(root, 0, { n: 0 });
  } catch {
    return null;
  }
}
