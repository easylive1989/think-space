import { useState } from "react";
import type { HighlightColor, HighlightItem } from "@think/shared";
import { HighlightMenu } from "../highlights/HighlightMenu";
import { highlightFailure, type DocHighlights } from "../highlights/use-doc-highlights";
import { SendQuoteDialog } from "../reader/SendQuoteDialog";
import type { SpacePanelHandle } from "../space-panel/use-space-panel";
import { t } from "../i18n";

/** words being sent to a space: a highlight drawn, or selected text made one as it is sent */
export interface Quoting { quote: string; highlight: HighlightItem | ((color: HighlightColor) => Promise<HighlightItem>) }

/** a drawn highlight tapped, and where its menu goes */
export interface Tapped { id: string; at: { top: number; left: number } }

/** text selected in a reader: where its menu goes, and what is done with it */
export interface SelectedWords {
  at: { top: number; left: number };
  onColor(color: HighlightColor): void;
  /** the words to send; null when they cannot be a highlight any more (the reader has said so) */
  quoting(): Quoting | null;
}

/**
 * What a reader (an article, a PDF, an e-book) does with highlights: a drawn one tapped, words sent to a space from the
 * dialog, or put straight into the board or article beside it. `HighlightActions` draws the menus and the dialog.
 */
export function useHighlightActions({ highlights, panel, unselect, onQuoted }: {
  highlights: DocHighlights;
  /** what is open beside the reader; none: words go nowhere but through the dialog */
  panel?: Pick<SpacePanelHandle, "sendToPanel" | "panelTakes">;
  /** the selection taken away, in the reader and in what it knows of it */
  unselect(): void;
  /** a highlight was put into a space (the space now mentions what is read) */
  onQuoted?(): void;
}) {
  const [quoting, setQuoting] = useState<Quoting | null>(null);
  const [tapped, setTapped] = useState<Tapped | null>(null);
  /** 放進白板 or 放進文章: into the board or article beside the reader, when what is there can take it */
  const takes = panel?.panelTakes() ?? null;
  const put = (q: Quoting) => {
    const sending = panel?.sendToPanel(q.highlight) ?? null;
    if (!sending) { setQuoting(q); return; }
    if (typeof q.highlight === "function") unselect();
    sending.then(
      (item) => { if (item) { highlights.refresh(item.highlight.id); onQuoted?.(); } },
      (err) => highlights.say(highlightFailure(err, t(takes === "article" ? "reader.notPutInArticle" : "reader.notSent"))),
    );
  };
  const sent = (q: Quoting, item: HighlightItem) => {
    if (typeof q.highlight === "function") unselect();
    highlights.refresh(item.highlight.id);
    onQuoted?.();
  };
  return { highlights, quoting, setQuoting, tapped, setTapped, takes, put, sent };
}

/** the menu under selected words or a tapped highlight, and 送到…'s dialog */
export function HighlightActions({ actions, selected }: { actions: ReturnType<typeof useHighlightActions>; selected: SelectedWords | null }) {
  const { highlights, quoting, setQuoting, tapped, setTapped, takes, put, sent } = actions;
  if (quoting) {
    return <SendQuoteDialog quote={quoting.quote} highlight={quoting.highlight} onClose={() => setQuoting(null)} onSent={(item) => sent(quoting, item)} />;
  }
  if (selected) {
    const go = (to: (q: Quoting) => void) => { const q = selected.quoting(); if (q) to(q); };
    return (
      <HighlightMenu at={selected.at} onColor={selected.onColor} onSend={() => go(setQuoting)}
        {...(takes ? { put: takes, onPut: () => go(put) } : {})} />
    );
  }
  const item = tapped && Array.isArray(highlights.items) ? highlights.items.find((i) => i.highlight.id === tapped.id) : undefined;
  if (!tapped || !item) return null;
  const words: Quoting = { quote: item.highlight.quote, highlight: item };
  const close = () => setTapped(null);
  return (
    <HighlightMenu at={tapped.at} color={item.highlight.color} onClose={close}
      onColor={(color) => { highlights.recolor(item, color); close(); }}
      onSend={() => { setQuoting(words); close(); }}
      {...(takes ? { put: takes, onPut: () => { put(words); close(); } } : {})}
      onDelete={() => { highlights.remove(item); close(); }} />
  );
}
