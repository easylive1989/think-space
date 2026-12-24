import type { Span } from "./proposal-review";

/** the spans of an element's text as ranges over its text nodes */
export function rangesOf(root: Element, spans: readonly Span[]): Range[] {
  if (!spans.length) return [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: { node: Text; at: number }[] = [];
  let at = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    nodes.push({ node: n as Text, at });
    at += (n as Text).data.length;
  }
  const point = (offset: number, end: boolean): [Text, number] | null => {
    for (const { node, at: start } of nodes) {
      const within = offset - start;
      if (within < node.data.length || (end && within === node.data.length)) return within >= 0 ? [node, within] : null;
    }
    return null;
  };
  return spans.flatMap(([from, to]) => {
    const a = point(from, false);
    const b = point(to, true);
    if (!a || !b) return [];
    const range = document.createRange();
    range.setStart(a[0], a[1]);
    range.setEnd(b[0], b[1]);
    return [range];
  });
}
