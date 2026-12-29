import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { DEFAULT_HIGHLIGHT_COLOR, type ArticleListItem, type HighlightColor, type HighlightItem, type SpaceRecord } from "@think/shared";
import { api, ApiError } from "../api/client";
import { HighlightColors } from "../highlights/HighlightColors";
import { highlightFailure } from "../highlights/use-doc-highlights";
import { choiceWords, markedParts, matchesWords } from "./folder-tree";
import { t } from "../i18n";
import { Segmented } from "../ui/Segmented";
import { useLeaving } from "../ui/leaving";
import { isImeKey } from "../ui/ime";

/** where it goes: a free board (as a highlight's card) or an article of 文件 (as a blockquote at its end) */
type To = "board" | "article";
const LAST_TO = "think.quoteTo";
const LAST_SPACE = "think.quoteSpace";
const LAST_ARTICLE = "think.quoteArticle";
const recall = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };

/** the last choice in the article list: a new note holding only this quote */
const NEW_NOTE = "";

const Marked = ({ text, words }: { text: string; words: string[] }) => (
  <>{markedParts(text, words).map((p, i) => p.marked ? <mark key={i}>{p.text}</mark> : p.text)}</>
);

/**
 * 送到…: words of an article or book sent to a board (a highlight's card there, to the right of what it holds) or to an
 * article (a blockquote at its end whose source opens the highlight; or a new note of it). 白板｜文章 at its top, the last
 * one used first. Selected text is made a highlight on the first send, in the colour chosen here, and only once: a
 * retry, or another place, is the same highlight. A highlight already drawn goes as it is.
 * A modal <dialog>: Escape (once the search is empty), a press outside or 取消 closes it, but not while it sends.
 */
export function SendQuoteDialog(props: {
  quote: string;
  /** the highlight drawn, or how to make one of the selected text */
  highlight: HighlightItem | ((color: HighlightColor) => Promise<HighlightItem>);
  /** it is on the board or in the article now (made, when it was not) */
  onSent?(item: HighlightItem): void;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogLeaves = useLeaving(dialog);
  const ids = useId();
  const [to, setTo] = useState<To>(() => (recall(LAST_TO) === "article" ? "article" : "board"));
  const [spaces, setSpaces] = useState<SpaceRecord[] | null>(null);
  const [spaceId, setSpaceId] = useState("");
  const [articles, setArticles] = useState<ArticleListItem[] | null>(null);
  const [query, setQuery] = useState("");
  const [articleId, setArticleId] = useState<string | null>(null);
  const [color, setColor] = useState<HighlightColor>(DEFAULT_HIGHLIGHT_COLOR);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ to: To; id: string; name: string } | null>(null);
  const making = typeof props.highlight === "function";
  const [made, setMade] = useState<HighlightItem | null>(null);
  const highlight = useRef<Promise<HighlightItem> | null>(null);
  // a new note made by a try that then failed: the next try puts the quote into it, not into another
  const newNote = useRef<{ id: string; name: string } | null>(null);
  const list = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  /** the highlight to send: made the first time, the same one after */
  const theHighlight = (): Promise<HighlightItem> => {
    const given = props.highlight;
    if (typeof given !== "function") return Promise.resolve(given);
    highlight.current ??= given(color).then(
      (item) => { setMade(item); return item; },
      (err) => { highlight.current = null; throw err; },
    );
    return highlight.current;
  };

  useEffect(() => {
    api.listSpaces().then((all) => {
      // a highlight's card goes on a free board: no other kind holds cards
      const sorted = all.filter((s) => !s.kind).sort((a, b) => b.updatedAt - a.updatedAt);
      setSpaces(sorted);
      const last = recall(LAST_SPACE);
      setSpaceId(sorted.find((s) => s.id === last)?.id ?? sorted[0]?.id ?? "");
    }, () => setError(t("reader.boardsFailed")));
  }, []);

  // the articles are asked for once 文章 is chosen
  useEffect(() => {
    if (to !== "article" || articles) return;
    let alive = true;
    api.listArticles().then((all) => {
      if (!alive) return;
      // only markdown articles take words: an HTML page or a PDF is only read
      const sorted = all.filter((a) => !a.format).sort((a, b) => b.updatedAt - a.updatedAt);
      const last = recall(LAST_ARTICLE);
      const lastOne = sorted.find((a) => a.id === last);
      setArticles(lastOne ? [lastOne, ...sorted.filter((a) => a !== lastOne)] : sorted);
      setArticleId(lastOne?.id ?? sorted[0]?.id ?? NEW_NOTE);
    }, () => { if (alive) setError(t("reader.articlesFailed")); });
    return () => { alive = false; };
  }, [to, articles]);

  const words = choiceWords(query);
  const found = useMemo(
    () => (articles ?? []).filter((a) => !words.length || matchesWords(a.title, words)),
    [articles, query], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // what is chosen stays chosen while it is listed; else the first found
  const choices = [...found.map((a) => a.id), NEW_NOTE];
  const chosen = articleId !== null && choices.includes(articleId) ? articleId : choices[0]!;
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [chosen, to]);

  const choose = (next: To) => {
    setTo(next);
    setError(null);
  };

  async function sendToBoard(item: HighlightItem) {
    const space = spaces!.find((s) => s.id === spaceId)!;
    try {
      await api.placeHighlight(space.id, item.highlight.id);
    } catch (err) {
      // a space shows a highlight once: one there already (an earlier try that did land) is what was asked
      if (!(err instanceof ApiError && err.code === "already_in_space")) throw err;
    }
    keep(LAST_SPACE, space.id);
    return { to: "board" as const, id: space.id, name: space.name };
  }

  async function sendToArticle(item: HighlightItem) {
    let target = articles?.find((a) => a.id === chosen);
    let where = target ? { id: target.id, name: target.title } : newNote.current;
    if (!where) {
      const name = t("reader.quoteNoteTitle", { name: item.doc?.title ?? item.label });
      const note = await api.createArticle({ title: name });
      where = newNote.current = { id: note.id, name: note.title };
    }
    await api.putHighlightInArticle(where.id, item.highlight.id);
    keep(LAST_ARTICLE, where.id);
    return { to: "article" as const, ...where };
  }

  const ready = to === "board" ? !!spaces?.some((s) => s.id === spaceId) : articles !== null;
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const item = await theHighlight();
      const done = to === "board" ? await sendToBoard(item) : await sendToArticle(item);
      keep(LAST_TO, to);
      setSent(done);
      props.onSent?.(item);
    } catch (err) {
      setError(highlightFailure(err, t("reader.notSentShort")));
    } finally {
      setBusy(false);
    }
  }

  const step = (by: 1 | -1) => {
    const i = choices.indexOf(chosen) + by;
    if (i >= 0 && i < choices.length) setArticleId(choices[i]!);
  };
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); step(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); step(-1); }
    // Enter sends what is chosen, but not while 注音 or another input method is still choosing its words
    else if (e.key === "Enter" && isImeKey(e)) e.preventDefault();
    // Escape clears the search first; with nothing typed it closes the dialog
    else if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); setQuery(""); }
  };
  const close = () => { if (!busy) dialog.current?.close(); };
  // a press on the backdrop is a press on the dialog itself; closedby="any" does this where it is known
  const outside = (e: React.MouseEvent) => { if (e.target === e.currentTarget) close(); };

  const tab = (value: To, label: string) => (
    <button type="button" role="tab" id={`${ids}-${value}-tab`} aria-controls={`${ids}-${value}`} aria-selected={to === value}
      disabled={busy} onClick={() => choose(value)}>{label}</button>
  );
  const option = (id: string, i: number) => {
    const a = id === NEW_NOTE ? null : articles!.find((x) => x.id === id)!;
    return (
      <div key={id || "new"} id={`${ids}-o${i}`} role="option" className={a ? "move-option" : "move-option quote-new-note"}
        aria-selected={id === chosen} onMouseDown={(e) => e.preventDefault()} onClick={() => setArticleId(id)}>
        <span className="move-label">{a ? <Marked text={a.title} words={words} /> : t("reader.newQuoteNote")}</span>
      </div>
    );
  };

  const articlePanel = (
    <div role="tabpanel" id={`${ids}-article`} aria-labelledby={`${ids}-article-tab`} className="modal-field quote-articles">
      <div className="move-search">
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
          <circle cx="9" cy="9" r="5.5" /><path d="m13 13 4 4" />
        </svg>
        <input type="search" role="combobox" aria-label={t("reader.toArticle")} aria-expanded="true" aria-autocomplete="list"
          aria-controls={`${ids}-list`} aria-activedescendant={`${ids}-o${choices.indexOf(chosen)}`} autoFocus
          placeholder={t("reader.findArticle")} value={query} enterKeyHint="send" autoComplete="off" spellCheck={false} disabled={busy}
          onChange={(e) => setQuery(e.target.value)} onKeyDown={onSearchKey} />
      </div>
      {articles && (
        <div ref={list} id={`${ids}-list`} role="listbox" aria-label={t("reader.toArticle")} className="move-list quote-article-list">
          {words.length > 0 && found.length === 0 && <p className="empty-note move-empty">{t("reader.noArticleFound", { query: query.trim() })}</p>}
          {choices.map(option)}
        </div>
      )}
      <p className="hint">{t("reader.putAtEnd")}</p>
    </div>
  );

  return (
    <dialog ref={dialogLeaves} className="modal quote-dialog" aria-labelledby={`${ids}-title`} {...{ closedby: "any" }}
      onClose={props.onClose} onCancel={(e) => { if (busy) e.preventDefault(); }} onClick={outside}>
      <form onSubmit={send}>
        <div className="quote-dialog-head">
          <h2 id={`${ids}-title`}>{t("reader.sendToTitle")}</h2>
          {!sent && (
            <Segmented role="tablist" aria-label={t("reader.sendWhere")}>
              {tab("board", t("reader.board"))}
              {tab("article", t("reader.toArticle"))}
            </Segmented>
          )}
        </div>
        <blockquote className="quote-preview">{props.quote}</blockquote>
        {sent ? (
          <p className="modal-note" role="status">
            {sent.to === "board" ? t("reader.sentTo", { name: sent.name }) : t("reader.putTo", { name: sent.name })}{" "}
            <a href={sent.to === "board" ? `/s/${sent.id}` : `/read/${sent.id}`} className="button-link sm">
              {sent.to === "board" ? t("reader.openBoard") : t("reader.openArticle")}
            </a>
          </p>
        ) : (
          <>
            {to === "board" ? (
              <div role="tabpanel" id={`${ids}-board`} aria-labelledby={`${ids}-board-tab`}>
                <label className="modal-field">
                  <span>{t("reader.board")}</span>
                  <select autoFocus value={spaceId} disabled={busy || !spaces?.length} onChange={(e) => setSpaceId(e.target.value)}>
                    {spaces?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </label>
                {spaces?.length === 0 && <p className="muted">{t("reader.noBoards")}</p>}
              </div>
            ) : articlePanel}
            {making && (
              <div className="modal-field">
                <span>{t("reader.color")}</span>
                <HighlightColors value={made?.highlight.color ?? color} onChange={setColor} disabled={busy || !!made} />
              </div>
            )}
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="modal-actions">
          {sent ? (
            <button type="button" className="primary" onClick={close}>{t("reader.done")}</button>
          ) : (
            <>
              <button type="button" onClick={close} disabled={busy}>{t("ui.cancel")}</button>
              <button type="submit" className="primary" disabled={!ready || busy}>{busy ? t("reader.sending") : t("reader.send")}</button>
            </>
          )}
        </div>
      </form>
    </dialog>
  );
}
