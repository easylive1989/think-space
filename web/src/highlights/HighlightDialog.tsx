import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { HighlightItem } from "@think/shared";
import { api, ApiError } from "../api/client";
import { Link } from "wouter";
import { HighlightForm, inputOf, type HighlightDraft } from "./HighlightForm";
import { Loading } from "../ui/Loading";
import { t } from "../i18n";
import { useModalFocus } from "../ui/modal-focus";
import { Segmented } from "../ui/Segmented";
import { leaving } from "../ui/leaving";

type Tab = "find" | "new";

/** what a listed highlight is from, said in a few words */
function sourceOf(item: HighlightItem): string {
  if (item.doc?.deleted) return t("highlight.sourceDeleted");
  if (!item.doc && !item.highlight.source) return t("highlight.noSource");
  return item.label;
}

/** a request's failure as a sentence for the form */
export function failure(err: unknown): string {
  if (err instanceof ApiError && err.code === "doc_not_found") return t("highlight.docMissing");
  if (err instanceof ApiError && err.status === 404) return t("highlight.deleted");
  return t("highlight.saveFailed");
}

/**
 * The space's 畫線: find a highlight (made in a reader or typed in by hand) and put it into the space, or type a new
 * one in (from a paper book, say) and put it in. Changing and deleting a highlight is on the card wall (/cards) alone
 * (2026-11-24, Paul's ask).
 */
export function HighlightDialog({ spaceId, onClose, onPlace }: {
  spaceId: string;
  onClose(): void;
  /** puts it into this space, as a new card in the middle of the screen; the dialog has closed */
  onPlace(item: HighlightItem): void;
}) {
  const modalRef = useModalFocus<HTMLDivElement>();
  const [tab, setTab] = useState<Tab>("find");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<HighlightItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // focus goes back to what had it (the 畫線 button, the card's settings) when the dialog closes
    const before = document.activeElement as HTMLElement | null;
    return () => before?.focus?.();
  }, []);

  useEffect(() => {
    if (tab !== "find") return;
    let alive = true;
    setFailed(false);
    const timer = window.setTimeout(() => {
      api.findHighlights(q).then((found) => { if (alive) setItems(found); }, () => { if (alive) setFailed(true); });
    }, q.trim() ? 200 : 0);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [q, tab]);

  const onKeyDown = (e: KeyboardEvent) => {
    // Excalidraw must not take typed letters as tool shortcuts
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };

  const place = (item: HighlightItem) => { onClose(); onPlace(item); };

  const create = async (draft: HighlightDraft) => {
    const input = inputOf(draft);
    if (typeof input === "string") return input;
    let item: HighlightItem;
    try {
      item = await api.createHighlight(input);
    } catch (err) {
      return failure(err);
    }
    place(item);
    return undefined;
  };

  return (
    <div ref={leaving} className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={modalRef} className="modal hl-dialog" role="dialog" aria-modal="true" aria-labelledby="hl-dialog-title" onKeyDown={onKeyDown}>
        <h2 id="hl-dialog-title">{t("highlight.title")}</h2>
        <>
            <Segmented className="hl-tabs" role="tablist" aria-label={t("highlight.title")}>
              <button role="tab" aria-selected={tab === "find"} onClick={() => setTab("find")}>{t("highlight.find")}</button>
              <button role="tab" aria-selected={tab === "new"} onClick={() => setTab("new")}>{t("highlight.new")}</button>
            </Segmented>
            {tab === "new" ? (
              <HighlightForm submitLabel={t("highlight.createPlace")} onSubmit={create} onCancel={onClose} />
            ) : (
              <div className="hl-find" role="tabpanel">
                <input ref={searchRef} type="search" autoFocus aria-label={t("highlight.search")} placeholder={t("highlight.searchPlaceholder")}
                  value={q} onChange={(e) => setQ(e.target.value)} />
                {failed ? <p className="error" role="alert">{t("highlight.loadFailed")}</p>
                  : items === null ? <Loading size="sm" />
                  : items.length === 0 ? <p className="muted">{q.trim() ? t("highlight.noMatch") : t("highlight.empty")}</p>
                  : (
                    <ul className="hl-list" aria-label={t("highlight.title")}>
                      {items.map((item) => {
                        const here = item.placements.some((p) => p.spaceId === spaceId);
                        const n = item.placements.length;
                        return (
                          <li key={item.highlight.id} className="hl-item">
                            <span className={`hl-dot hl-${item.highlight.color}`} aria-hidden="true" />
                            <div className="hl-item-body">
                              <p className="hl-item-quote">{item.highlight.quote}</p>
                              <p className="hl-item-meta">{sourceOf(item)}{n > 0 ? t("highlight.inBoards", { n }) : ""}</p>
                            </div>
                            {here ? <span className="hl-item-here">{t("highlight.inBoard")}</span>
                              : <button className="primary hl-item-place" onClick={() => place(item)}>{t("highlight.place")}</button>}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                <p className="muted hl-elsewhere">{t("highlight.editAt")}<Link href="/cards" onClick={onClose}>{t("highlight.cardsLink")}</Link>{t("highlight.editAtEnd")}</p>
                <div className="modal-actions">
                  <button type="button" onClick={onClose}>{t("ui.close")}</button>
                </div>
              </div>
            )}
        </>
      </div>
    </div>
  );
}
