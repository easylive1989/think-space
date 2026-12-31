import { briefBlocks } from "@think/shared";

/** a brief's text: its lines, and its "- " lines as a list (plain text: nothing else is read) */
export function BriefText({ text }: { text: string }) {
  return (
    <div className="brief-text">
      {briefBlocks(text).map((b, i) => b.kind === "list"
        ? <ul key={i}>{b.items.map((item, j) => <li key={j}>{item}</li>)}</ul>
        : <p key={i}>{b.text}</p>)}
    </div>
  );
}
