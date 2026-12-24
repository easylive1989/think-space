import { memo, useMemo } from "react";
import { marked } from "marked";
import type { CardData } from "./fixture";
import { CardEditor } from "./CardEditor";

const MENTION_RE = /\[\[([A-Za-z0-9_-]+)\|([^\]]*)\]\]/g;

function withMentions(src: string) {
  return src.replace(MENTION_RE, (_, id, label) => `<a class="mention" data-mention="${id}">${label}</a>`);
}

export function cardHtml(data: CardData & { html?: string }) {
  if (data.html) return data.html;
  if (data.kind === "sticky") return `<p>${withMentions(data.text)}</p>`;
  return marked.parse(withMentions(data.markdown), { async: false });
}

interface Props {
  id: string;
  data: CardData & { html?: string };
  editing: boolean;
  onStartEdit: (id: string) => void;
  onCommit: (id: string, html: string) => void;
  onMention: (targetId: string) => void;
}

// memoized: Excalidraw calls renderEmbeddable for every initialized embeddable on every render
export const CardView = memo(function CardView({ id, data, editing, onStartEdit, onCommit, onMention }: Props) {
  const html = useMemo(() => cardHtml(data), [data]);

  if (editing) {
    return (
      <div className={`card ${data.kind} editing`} onWheel={stopIfScrollable}>
        <CardEditor initialHtml={html} onCommit={(h) => onCommit(id, h)} />
      </div>
    );
  }

  return (
    <div
      className={`card ${data.kind}`}
      onWheel={stopIfScrollable}
      onDoubleClick={() => onStartEdit(id)}
      onClick={(e) => {
        const target = (e.target as HTMLElement).closest("a.mention") as HTMLElement | null;
        if (target?.dataset.mention) onMention(target.dataset.mention);
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

function stopIfScrollable(e: React.WheelEvent<HTMLDivElement>) {
  const el = e.currentTarget;
  if (el.scrollHeight > el.clientHeight) e.stopPropagation();
}
