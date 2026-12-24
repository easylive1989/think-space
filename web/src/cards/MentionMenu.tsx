import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { createPortal } from "react-dom";
import type { ElementSummary } from "@think/shared";
import { api } from "../api/client";
import { summaryPlace } from "../search/SearchResults";
import { t } from "../i18n";

type Target = Extract<ElementSummary, { status: "ok" }>;

export interface MentionMenuProps {
  /** where the menu is put: the page's body, or a modal dialog it opens in (問 AI), whose top layer covers the body */
  container?: Element | null;
  query: string;
  spaceId: string;
  /** viewport coordinates: its top, or (over a box at the bottom of the page) its bottom */
  position: { left: number; top: number } | { left: number; bottom: number };
  onPick(target: { id: string; label: string }): void;
  /** a board embedded instead of mentioned (an article's editor): each board's 嵌入, or Shift+Enter */
  onEmbed?(target: { id: string; label: string }): void;
  /** a new card from what was typed (an article's editor): a last row 建立卡片「…」 */
  onCreate?(query: string): void;
  onClose(): void;
}

export interface MentionMenuHandle {
  /** ArrowUp/ArrowDown/Enter/Escape (Shift+Enter: embed a board); true when the menu handled the key */
  onKeyDown(key: string, shift?: boolean): boolean;
}

const SEARCH_DELAY_MS = 150;

export const MentionMenu = forwardRef<MentionMenuHandle, MentionMenuProps>(function MentionMenu(props, ref) {
  const [items, setItems] = useState<Target[] | null>(null);
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      api.searchMentionTargets(props.query, props.spaceId).then(
        (found) => { if (alive) { setItems(found); setSelected(0); } },
        () => { if (alive) setItems([]); },
      );
    }, SEARCH_DELAY_MS);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [props.query, props.spaceId]);

  const pick = (target: Target) => props.onPick({ id: target.id, label: target.label });
  const embeddable = (target: Target) => !!props.onEmbed && target.kind === "space";
  const embed = (target: Target) => props.onEmbed?.({ id: target.id, label: target.label });
  const creating = !!props.onCreate && props.query.trim() !== "" && items !== null;
  const count = (items?.length ?? 0) + (creating ? 1 : 0);
  const create = () => props.onCreate?.(props.query.trim());

  useImperativeHandle(ref, () => ({
    onKeyDown(key, shift) {
      if (key === "Escape") { props.onClose(); return true; }
      if (!items || count === 0) return false;
      if (key === "ArrowDown") { setSelected((i) => (i + 1) % count); return true; }
      if (key === "ArrowUp") { setSelected((i) => (i - 1 + count) % count); return true; }
      if (key === "Enter") {
        if (selected >= items.length) { create(); return true; }
        const target = items[selected]!;
        if (shift && embeddable(target)) embed(target);
        else pick(target);
        return true;
      }
      return false;
    },
  }), [items, selected, props, count]);

  return createPortal(
    <div className="mention-menu" role="listbox" style={props.position}>
      {items === null ? <div className="mention-menu-note">{t("cards.searching")}</div>
        : items.length === 0 && !creating ? <div className="mention-menu-note">{t("cards.mentionNone")}</div>
        : items.map((target, i) => (
          <div key={target.id} role="option" aria-selected={i === selected}
            className={`mention-menu-item${i === selected ? " selected" : ""}`}
            // keep focus in the editor so picking does not close it
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(target)}>
            {target.kind === "highlight" ? (
              // a highlight: its colour, what it is from, and the start of its words (when it is not named by them)
              <span className="mention-menu-highlight">
                <span className={`hl-dot hl-${target.color}`} aria-hidden="true" />
                <span className="mention-menu-label">{target.label}</span>
                {!target.quote.startsWith(target.label.replace(/…$/, "")) && <span className="mention-menu-quote">{target.quote}</span>}
              </span>
            ) : "excerpt" in target && target.excerpt ? (
              // a sticky note with a title: the title, and the start of its text under it
              <span className="mention-menu-titled">
                <span className="mention-menu-label">{target.label}</span>
                <span className="mention-menu-quote">{target.excerpt}</span>
              </span>
            ) : <span className="mention-menu-label">{target.label}</span>}
            <span className="mention-menu-space">{summaryPlace(target)}</span>
            {embeddable(target) && (
              <button type="button" className="sm mention-menu-embed" aria-label={t("boardEmbed.embedLabel", { label: target.label })}
                onClick={(e) => { e.stopPropagation(); embed(target); }}>{t("boardEmbed.embed")}</button>
            )}
          </div>
        ))}
      {creating && (
        <div role="option" aria-selected={selected === items!.length}
          className={`mention-menu-item mention-menu-create${selected === items!.length ? " selected" : ""}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={create}>
          <span className="mention-menu-label">{t("cards.createFrom", { query: props.query.trim() })}</span>
        </div>
      )}
      {items?.some(embeddable) && <div className="mention-menu-foot" aria-hidden="true">{t("boardEmbed.embedHint")}</div>}
    </div>,
    props.container ?? document.body,
  );
});
