import type { Snippet as SnippetData } from "@think/shared";

/** highlighted matches built as React nodes; the text is never parsed as HTML */
export function Snippet({ snippet }: { snippet: SnippetData }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  snippet.highlights.forEach(([start, end], i) => {
    if (start > at) parts.push(snippet.text.slice(at, start));
    parts.push(<mark key={i}>{snippet.text.slice(start, end)}</mark>);
    at = end;
  });
  if (at < snippet.text.length) parts.push(snippet.text.slice(at));
  return <span className="snippet">{parts}</span>;
}
