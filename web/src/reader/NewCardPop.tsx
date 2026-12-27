import { useEffect, useRef, useState, type FormEvent } from "react";
import { CARD_TITLE_MAX, cleanCardTitle } from "@think/shared";
import { api } from "../api/client";
import { t } from "../i18n";
import { useLeaving } from "../ui/leaving";

/**
 * A card made from an article's [[ (2026-12-10): its title (what was typed after [[) and its text, in no board. A
 * modal <dialog>: Escape, a press outside it or 取消 makes nothing, and what was typed stays in the article. Made, the
 * card is handed back to be mentioned where [[ was.
 */
export function NewCardPop({ query, onMade, onClose }: {
  query: string; onMade(card: { id: string; label: string }): void; onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogLeaves = useLeaving(dialog);
  const [title, setTitle] = useState(() => cleanCardTitle(query));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closed = useRef(false);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (!el.open) el.showModal();
    return () => { if (el.open) el.close(); };
  }, []);

  const close = () => { if (!closed.current) { closed.current = true; onClose(); } };
  const outside = (e: React.MouseEvent) => { if (e.target === e.currentTarget) dialog.current?.close(); };

  const make = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const name = cleanCardTitle(title);
    if (!name && !text.trim()) { setError(t("cards.newEmpty")); return; }
    setBusy(true);
    setError(null);
    try {
      const { card } = await api.createCard({ title: name, text });
      closed.current = true;
      if (card.kind === "highlight") throw new Error("not a sticky");
      onMade({ id: card.elementId, label: name || text.trim().split("\n")[0]! });
    } catch {
      setError(t("cards.newFailed"));
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialogLeaves} className="modal new-card-dialog" aria-labelledby="new-card-title"
      {...{ closedby: "any" }} onClose={close} onClick={outside}>
      <h2 id="new-card-title">{t("cards.newTitle")}</h2>
      <form onSubmit={(e) => void make(e)}>
        <label className="modal-field">
          <span>{t("cards.newTitleField")}</span>
          <input value={title} maxLength={CARD_TITLE_MAX} autoFocus onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="modal-field">
          <span>{t("cards.newTextField")}</span>
          <textarea value={text} rows={4} onChange={(e) => setText(e.target.value)} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" onClick={() => dialog.current?.close()}>{t("ui.cancel")}</button>
          <button type="submit" className="primary" disabled={busy}>{t("cards.newCreate")}</button>
        </div>
      </form>
    </dialog>
  );
}
