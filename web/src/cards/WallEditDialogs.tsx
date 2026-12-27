import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { stickyColorName } from "../i18n/names";
import { CARD_TITLE_MAX, cleanCardTitle, PLAIN_NOTE_COLOR, type HighlightItem, type WallCard } from "@think/shared";
import { api, ApiError } from "../api/client";
import { STICKY_COLORS } from "../canvas/new-card";
import { failure } from "../highlights/HighlightDialog";
import { changeOf, HighlightForm, type HighlightDraft } from "../highlights/HighlightForm";
import { StickyEditor } from "./StickyEditor";
import { t } from "../i18n";
import { leaving } from "../ui/leaving";

/** a card of a space on the wall (not a highlight in none) */
export type PlacedCard = Extract<WallCard, { kind: "sticky" | "quote" }>;

/**
 * A dialog over the page: a <dialog> shown open (not in the top layer: the sticky editor's mention menu and colour bar
 * are drawn on <body>, above it, and must stay usable), over the site's backdrop. Escape (one no editor menu took) or
 * a press on the backdrop closes it; focus goes back where it was.
 */
function WallDialog({ title, labelId, onClose, children, className }: {
  title: string; labelId: string; onClose(): void; children: ReactNode; className?: string;
}) {
  const box = useRef<HTMLDialogElement>(null);
  // read while it first renders: an autoFocus inside it (取消 in 刪除) has focus by the time an effect runs
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    // focus comes in: the first field, else the dialog itself (not left on the ⋯ behind it)
    const el = box.current;
    if (el && !el.contains(document.activeElement)) (el.querySelector<HTMLElement>(FIELDS) ?? el).focus();
    return () => { if (before?.isConnected) before.focus(); };
  }, [before]);
  const onKey = (e: KeyboardEvent<HTMLDialogElement>) => {
    // before the editor: ProseMirror marks every Escape as handled; only the mention menu's own Escape is not ours
    if (e.key === "Escape" && !document.querySelector(".mention-menu")) { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.key !== "Tab" || !box.current) return;
    // Tab goes round the dialog, never to the page behind it
    const all = [...box.current.querySelectorAll<HTMLElement>(TABBABLE)].filter((x) => !x.matches(":disabled") && x.getClientRects().length > 0);
    if (all.length === 0) return;
    const [first, last] = [all[0]!, all[all.length - 1]!];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  return (
    <div ref={leaving} className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <dialog open ref={box} tabIndex={-1} aria-modal="true" className={`modal wall-dialog ${className ?? ""}`} aria-labelledby={labelId}
        onKeyDownCapture={onKey}>
        <h2 id={labelId}>{title}</h2>
        {children}
      </dialog>
    </div>
  );
}

const FIELDS = "[contenteditable='true'], input:not([type='hidden']), textarea, select";
const TABBABLE = "a[href], button, input, select, textarea, [contenteditable='true'], [tabindex]:not([tabindex='-1'])";

const CONFLICT = t("cards.changedRetry");

/** what went wrong with a write from the wall, as a sentence; the card as it is now when it changed meanwhile */
function refusal(err: unknown): { message: string; now?: WallCard | null } {
  if (err instanceof ApiError && err.code === "conflict") return { message: CONFLICT, now: (err.body as { card?: WallCard | null } | null)?.card ?? null };
  if (err instanceof ApiError && err.status === 404) return { message: t("cards.deleted"), now: null };
  return { message: t("cards.saveFailed") };
}

/** the boards a card is in, said in a few words */
export const boardsOf = (card: PlacedCard) => card.placements.map((p) => t("cards.quotedBoard", { name: p.spaceName })).join(t("ui.listSep"));

function SharedNote({ card }: { card: PlacedCard }) {
  const n = card.placements.length;
  if (n === 0) return null;
  return (
    <p className="modal-note">
      {n > 1 ? t("cards.sharedEdit", { n, boards: boardsOf(card) }) : t("cards.editChanges", { boards: boardsOf(card) })}
    </p>
  );
}

/**
 * A sticky's text (with the canvas's own editor: mentions, coloured words) and colour. Every copy of it changes; a
 * change made elsewhere since is not written over: the card as it is now comes back into the form.
 */
export function StickyEditDialog({ card, onClose, onSaved, onGone, onRefreshed }: {
  card: PlacedCard; onClose(): void; onSaved(card: WallCard): void; onGone(): void;
  /** it changed elsewhere meanwhile: the wall shows it as it is now, the dialog stays */
  onRefreshed(card: WallCard): void;
}) {
  const [shown, setShown] = useState(card);
  const [text, setText] = useState(card.text);
  const titleOf = (c: PlacedCard) => cleanCardTitle(c.look.customData?.title);
  const [title, setTitle] = useState(titleOf(card));
  const [color, setColor] = useState(card.look.backgroundColor ?? PLAIN_NOTE_COLOR);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // a new editor for the card as it is now, after a conflict
  const [round, setRound] = useState(0);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const change = {
      ...(text !== shown.text ? { text } : {}),
      ...(cleanCardTitle(title) !== titleOf(shown) ? { title: cleanCardTitle(title) } : {}),
      ...(color !== (shown.look.backgroundColor ?? PLAIN_NOTE_COLOR) ? { color } : {}),
    };
    if (Object.keys(change).length === 0) { onClose(); return; }
    setBusy(true);
    try {
      const { card: saved } = await api.editCard(shown.elementId, { base: shown.version, ...change });
      onSaved(saved);
    } catch (err) {
      const { message, now } = refusal(err);
      if (now === null) { onGone(); return; }
      if (now && now.kind !== "highlight") {
        onRefreshed(now);
        setShown(now as PlacedCard);
        setText(now.text);
        setTitle(titleOf(now as PlacedCard));
        setColor(now.look.backgroundColor ?? PLAIN_NOTE_COLOR);
        setRound((r) => r + 1);
      }
      setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <WallDialog title={t("cards.editStickyTitle")} labelId="wall-edit-title" onClose={onClose} className="wall-edit">
      <form onSubmit={(e) => void save(e)}>
        <label className="modal-field">
          <span>{t("cards.stickyTitleField")}</span>
          <input value={title} maxLength={CARD_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="card sticky wall-edit-face" style={{ background: color }}>
          <StickyEditor key={round} initialText={shown.text} spaceId={shown.placements[0]?.spaceId ?? ""}
            onCommit={(v) => setText(v.text)} onSync={(v) => setText(v.text)} onChange={(v) => setText(v.text)} />
        </div>
        <div className="wall-edit-colors" role="radiogroup" aria-label={t("cards.background")}>
          {[...STICKY_COLORS, PLAIN_NOTE_COLOR].map((c, i) => (
            <button key={c} type="button" role="radio" aria-checked={c === color} className={`swatch${c === PLAIN_NOTE_COLOR ? " plain" : ""}`}
              style={{ background: c }} aria-label={i === STICKY_COLORS.length ? t("cards.white") : t("cards.backgroundOf", { color: stickyColorName(c) })} onClick={() => setColor(c)} />
          ))}
        </div>
        <SharedNote card={shown} />
        {error && <p className="error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>{t("ui.cancel")}</button>
          <button type="submit" className="primary" disabled={busy}>{t("ui.save")}</button>
        </div>
      </form>
    </WallDialog>
  );
}

/**
 * A highlight (its card in spaces, or one in none): one typed in by hand, all of it; one made in a reader, its colour
 * alone. Its cards in every space change with it.
 */
export function HighlightEditDialog({ highlightId, onClose, onSaved, onGone }: {
  highlightId: string; onClose(): void; onSaved(item: HighlightItem): void; onGone(): void;
}) {
  const [item, setItem] = useState<HighlightItem | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    api.getHighlight(highlightId).then(
      (got) => { if (alive) setItem(got); },
      (err) => { if (!alive) return; if (err instanceof ApiError && err.status === 404) onGone(); else setFailed(true); },
    );
    return () => { alive = false; };
  }, [highlightId]);

  const save = async (draft: HighlightDraft) => {
    if (!item) return undefined;
    const change = changeOf(item, draft);
    if (typeof change === "string") return change;
    try {
      onSaved(await api.editHighlight(item.highlight.id, change));
      return undefined;
    } catch (err) {
      const now = err instanceof ApiError && err.code === "conflict" ? (err.body as { highlight?: HighlightItem } | null)?.highlight : undefined;
      if (now) {
        // nothing is written over a change made elsewhere: the form shows the highlight as it is now
        setItem(now);
        return t("cards.highlightChangedRetry");
      }
      if (err instanceof ApiError && err.status === 404) { onGone(); return undefined; }
      return failure(err);
    }
  };

  return (
    <WallDialog title={t("cards.editHighlightTitle")} labelId="wall-edit-title" onClose={onClose} className="hl-dialog">
      {failed ? <p className="error" role="alert">{t("cards.highlightLoadFailed")}</p>
        : item ? (
          <>
            <HighlightForm item={item} submitLabel={t("ui.save")} onSubmit={save} onCancel={onClose} />
            {item.placements.length > 0 && (
              <p className="modal-note">{t("cards.highlightCardsChange", { n: item.placements.length })}</p>
            )}
          </>
        ) : <p className="muted">{t("ui.loadingLabel")}</p>}
    </WallDialog>
  );
}

/** asks before a delete, saying what goes with it */
export function ConfirmDelete({ title, body, onClose, onDelete }: {
  title: string; body: string; onClose(): void; onDelete(): Promise<string | undefined>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    const failed = await onDelete();
    setBusy(false);
    if (failed) setError(failed);
  };
  return (
    <WallDialog title={title} labelId="wall-delete-title" onClose={onClose} className="wall-confirm">
      <p>{body}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" autoFocus onClick={onClose}>{t("ui.cancel")}</button>
        <button type="button" className="danger" disabled={busy} onClick={() => void run()}>{t("ui.delete")}</button>
      </div>
    </WallDialog>
  );
}

/**
 * Puts a card into a free board (2026-12-10: a card made from an article is in none): the boards it is not in yet,
 * one to pick. It goes in as a copy of the same card, centred on what the board holds.
 */
export function PlaceDialog({ card, boards, onClose, onPlaced }: {
  card: PlacedCard; boards: { id: string; name: string }[]; onClose(): void; onPlaced(card: WallCard, board: string): void;
}) {
  const open = boards.filter((b) => !card.placements.some((p) => p.spaceId === b.id));
  const [board, setBoard] = useState(open[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const place = async (e: FormEvent) => {
    e.preventDefault();
    if (!board || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.placeCard(board, card.elementId);
      onPlaced(await api.getCard(card.elementId), open.find((b) => b.id === board)?.name ?? "");
    } catch {
      setError(t("cards.placeFailed"));
      setBusy(false);
    }
  };
  return (
    <WallDialog title={t("cards.placeTitle")} labelId="wall-place-title" onClose={onClose} className="wall-place">
      <form onSubmit={(e) => void place(e)}>
        {open.length === 0 ? <p className="modal-note">{t("cards.placeNoBoards")}</p> : (
          <label className="modal-field">
            <span>{t("cards.board")}</span>
            <select value={board} onChange={(e) => setBoard(e.target.value)}>
              {open.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>{t("ui.cancel")}</button>
          <button type="submit" className="primary" disabled={busy || open.length === 0}>{t("cards.placeAction")}</button>
        </div>
      </form>
    </WallDialog>
  );
}
