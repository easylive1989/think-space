import { Suspense, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { pdfHasWords, type ArticleRecord, type EbookLocator, type HighlightColor, type HighlightItem, type PdfPlace } from "@think/shared";
import { api, pdfFileUrl } from "../api/client";
import { readTo } from "../shell/seen";
import { findText } from "../books/find-text";
import { createProgressSaver } from "../books/progress";
import type { FindResult, ReaderControl, ReaderEvents, ReaderSelection, TocItem } from "../books/reader-types";
import { HighlightMenu } from "../highlights/HighlightMenu";
import { clipQuote, highlightFailure, type DocHighlights } from "../highlights/use-doc-highlights";
import { lazyWithReload } from "../lazy-with-reload";
import { LoadErrorBoundary } from "../LoadErrorBoundary";
import type { SpacePanelHandle } from "../space-panel/use-space-panel";
import { SearchIcon } from "../shell/icons";
import { Loading } from "../ui/Loading";
import { useMedia } from "../ui/use-media";
import { formatTime } from "../i18n/format";
import { t } from "../i18n";
import type { ArticleControl } from "./ArticleView";
import type { Heading } from "./outline";
import { SendQuoteDialog } from "./SendQuoteDialog";
import { isImeKey } from "../ui/ime";

// pdf.js comes with it, and only as a PDF article opens
const PdfReader = lazyWithReload(() => import("../books/PdfReader"));

/** a phone's screen: the PDF fits its width, edge to edge */
const PHONE = "(max-width: 799.98px)";

type Mark = { at: string | null; mark?: { id: string; locator: EbookLocator; quote: string } };

const dateTime = (at: number) => formatTime(at, { year: "numeric", month: "numeric", day: "numeric" });

/** a PDF's outline as the side column's: one line an entry, indented by how deep it is */
function headingsOf(toc: TocItem[]): { headings: Heading[]; items: TocItem[] } {
  const headings: Heading[] = [];
  const items: TocItem[] = [];
  const walk = (list: TocItem[], level: number) => {
    for (const item of list) {
      headings.push({ level: Math.min(level, 6), text: item.label, index: items.length });
      items.push(item);
      walk(item.children, level + 1);
    }
  };
  walk(toc, 1);
  return { headings, items };
}

/**
 * 文件裡上傳的 PDF (2026-12-05): the file read in pdf.js's viewer. The whole page is its reader (2026-12-20, Paul's ask):
 * no title over it (its name is in the article's bar), the PDF as wide and as tall as the article's column. Its own bar:
 * the page, the zoom, when it was updated and how often mentioned, 摘要 (shown once asked for), a search in it
 * (Ctrl/⌘+F) and 下載 PDF. Where it was left is kept on the server (every device opens it there);
 * its words are highlighted and sent to a space as an e-book's are. Only read: its words are the file's.
 */
export function PdfArticleView({ article, highlights, at = null, control, lead, mentionedBy, onShowBacklinks, onShown, onQuoted, onOutline, toPanel }: {
  article: ArticleRecord;
  /** none: only read (the panel beside another article): its highlights are neither drawn nor made */
  highlights?: DocHighlights;
  /** a highlight to open at (?at=, a highlight card's mention) */
  at?: string | null;
  control?: { current: ArticleControl | null };
  lead?: ReactNode;
  mentionedBy?: number;
  onShowBacklinks?(): void;
  /** the highlight asked for was gone to (the address may lose ?at=) */
  onShown?(): void;
  onQuoted?(): void;
  /** its outline, once the file is open */
  onOutline?(headings: Heading[]): void;
  toPanel?: Pick<SpacePanelHandle, "sendToPanel" | "panelTakes">;
}) {
  const phone = useMedia(PHONE);
  const reader = useRef<ReaderControl | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pages, setPages] = useState<number | undefined>();
  const [page, setPage] = useState<number | undefined>();
  const [pageDraft, setPageDraft] = useState<string | null>(null);
  const [scale, setScale] = useState<number | undefined>();
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<FindResult | null>(null);
  const findBox = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState<ReaderSelection | null>(null);
  const [tapped, setTapped] = useState<{ id: string; at: { top: number; left: number } } | null>(null);
  const [quoting, setQuoting] = useState<{ quote: string; highlight: HighlightItem | ((color: HighlightColor) => Promise<HighlightItem>) } | null>(null);
  const toc = useRef<TocItem[]>([]);
  const outlined = useRef(onOutline);
  outlined.current = onOutline;
  const shown = useRef(onShown);
  shown.current = onShown;

  // the highlight asked for, read before the file opens (it opens there)
  const [mark, setMark] = useState<Mark | null>(at ? null : { at: null });
  useEffect(() => {
    if (!at) return;
    let alive = true;
    const opened = (found?: Mark["mark"]) => {
      if (!alive) return;
      setMark({ at, ...(found ? { mark: found } : {}) });
      shown.current?.();
    };
    api.getHighlight(at).then(({ highlight: h }) => {
      const here = h.doc?.kind === "article" && h.doc.id === article.id && h.locator?.kind === "pdf";
      opened(here ? { id: h.id, locator: h.locator as EbookLocator, quote: h.quote } : undefined);
    }, () => opened());
    return () => { alive = false; };
  }, [at, article.id]);

  // where it is read: a few seconds after a move, and at once as the page goes away
  const saver = useMemo(() => createProgressSaver<PdfPlace>((place, keepalive) => api.recordPdfPlace(article.id, place, { keepalive })), [article.id]);
  useEffect(() => {
    const away = () => saver.flush(true);
    const hidden = () => { if (document.visibilityState === "hidden") saver.flush(true); };
    window.addEventListener("pagehide", away);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", away);
      document.removeEventListener("visibilitychange", hidden);
      saver.flush(true);
    };
  }, [saver]);
  // opened at a highlight: a look at it, kept as where it was read only once the reader moves on from its page
  const movedOn = useRef(false);
  useEffect(() => { movedOn.current = false; }, [mark?.at]);

  const items = highlights && Array.isArray(highlights.items) ? highlights.items : null;
  const drawn = useMemo(() => (items ?? []).map((i) => i.highlight).filter((h) => h.doc?.id === article.id && h.locator?.kind === "pdf"), [items, article.id]);
  const tappedItem = tapped && items?.find((i) => i.highlight.id === tapped.id);

  useEffect(() => {
    if (!control) return;
    control.current = {
      show(id) {
        const h = drawn.find((x) => x.id === id);
        if (!h || !reader.current?.show) return false;
        reader.current.show(h);
        return true;
      },
      heading(index) {
        const item = toc.current[index];
        if (item) reader.current?.goTo(item);
      },
    };
    return () => { control.current = null; };
  });

  const openFind = () => {
    setFinding(true);
    setFound(null);
    requestAnimationFrame(() => findBox.current?.select());
  };
  const closeFind = () => {
    setFinding(false);
    setFound(null);
    reader.current?.closeFind();
  };
  const find = (q: string, again = false, previous = false) => {
    if (q.trim()) reader.current?.find(q, { again, previous });
    else { reader.current?.closeFind(); setFound(null); }
  };
  // the browser's own find cannot see pages not drawn yet
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "f") return;
      if ((e.target as Element | null)?.closest?.(".space-panel-wrap, .agent-panel, dialog")) return;
      e.preventDefault();
      openFind();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const events: ReaderEvents = {
    onReady(info) {
      setPages(info.pages);
      setReady(true);
      const { headings, items: flat } = headingsOf(info.toc);
      toc.current = flat;
      outlined.current?.(headings);
    },
    onLocation(location) {
      setTapped(null);
      readTo(article.id, location.fraction);
      if (!location.atHighlight) movedOn.current = true;
      if (movedOn.current && location.locator.kind === "pdf") {
        const { page: p, offset } = location.locator;
        saver.record({ page: p, ...(offset ? { offset } : {}) });
      }
      if (location.page !== undefined) setPage(location.page);
    },
    onFind: setFound,
    onScale: setScale,
    onSelect(selected) {
      if (!highlights) return;
      setSelection(selected);
      if (selected) setTapped(null);
    },
    onTap() {},
    onHighlight(id, where) { setTapped({ id, at: where }); },
    onFailed() { setFailed(true); },
  };

  const unselect = () => {
    reader.current?.unselect?.();
    setSelection(null);
  };
  const highlightOf = (s: ReaderSelection, color: HighlightColor) => ({
    quote: clipQuote(s.quote), color, doc: { kind: "article" as const, id: article.id }, locator: s.locator, where: s.where,
  });
  /** 送到…: the dialog asks where */
  const send = (q: NonNullable<typeof quoting>) => setQuoting(q);
  /** 放進白板 or 放進文章: into the board or article beside it, when what is there can take it */
  const takes = toPanel?.panelTakes() ?? null;
  const put = (q: NonNullable<typeof quoting>) => {
    const sending = toPanel?.sendToPanel(q.highlight) ?? null;
    if (!sending) { setQuoting(q); return; }
    if (typeof q.highlight === "function") unselect();
    sending.then(
      (item) => { if (item) { highlights?.refresh(item.highlight.id); onQuoted?.(); } },
      (err) => highlights?.say(highlightFailure(err, t(takes === "article" ? "reader.notPutInArticle" : "reader.notSent"))),
    );
  };

  const goToPage = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const n = Number(pageDraft);
    if (Number.isInteger(n) && n >= 1) reader.current?.goToPage?.(n);
    setPageDraft(null);
    e.currentTarget.querySelector("input")?.blur();
  };
  const onFindKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isImeKey(e)) return;
    if (e.key === "Enter") { e.preventDefault(); find(query, true, e.shiftKey); }
    if (e.key === "Escape") { e.preventDefault(); closeFind(); }
  };

  const book = useMemo(() => ({
    id: article.id,
    fileUrl: pdfFileUrl(article.pdfId ?? ""),
    ...(article.pdfPlace ? { progress: { locator: { kind: "pdf" as const, ...article.pdfPlace }, fraction: 0 } } : {}),
  }), [article.id, article.pdfId]);
  const scanned = !pdfHasWords(article.body);
  const hasSummary = !!(lead && (article.summary || article.briefSections));
  const [summaryOpen, setSummaryOpen] = useState(false);

  return (
    <article className="article-read pdf-article">
      <div className="pdf-article-frame">
        <div className="pdf-article-bar" role="toolbar" aria-label={t("reader.pdfTools")}>
          {pages !== undefined && (
            <form className="book-page" onSubmit={goToPage}>
              <input aria-label={t("books.page")} inputMode="numeric" enterKeyHint="go" autoComplete="off"
                value={pageDraft ?? String(page ?? 1)} onChange={(e) => setPageDraft(e.target.value)}
                onFocus={(e) => { setPageDraft(e.target.value); e.target.select(); }} onBlur={() => setPageDraft(null)} />
              <span className="book-pages">/ {pages}</span>
            </form>
          )}
          {scale !== undefined && (
            <div className="book-zoom" role="group" aria-label={t("diagram.zoom")}>
              <button type="button" className="sm" aria-label={t("diagram.zoomOut")} onClick={() => reader.current?.zoom?.(-1)}>−</button>
              <span className="book-zoom-value">{scale}%</span>
              <button type="button" className="sm" aria-label={t("diagram.zoomIn")} onClick={() => reader.current?.zoom?.(1)}>+</button>
            </div>
          )}
          <span className="pdf-article-gap" />
          <span className="pdf-article-meta muted">
            <span>{t("reader.updatedAt", { time: dateTime(article.updatedAt) })}</span>
            {mentionedBy === 0 && <span>{t("reader.notMentioned")}</span>}
            {!!mentionedBy && onShowBacklinks && <button type="button" className="link" onClick={onShowBacklinks}>{t("reader.mentionedByN", { n: mentionedBy })}</button>}
          </span>
          {hasSummary && (
            <button type="button" className="sm" aria-expanded={summaryOpen} onClick={() => setSummaryOpen((o) => !o)}>{t("reader.summary")}</button>
          )}
          <button type="button" className="sm book-tool icon-only" aria-label={t("reader.pdfFind")} aria-pressed={finding}
            onClick={() => (finding ? closeFind() : openFind())}><SearchIcon size={16} /></button>
          {article.pdfId && (
            <a className="button-link sm" href={pdfFileUrl(article.pdfId, article.title)} download>{t("reader.pdfDownload")}</a>
          )}
        </div>
        {hasSummary && summaryOpen && <div className="pdf-article-summary">{lead}</div>}
        {scanned && <p className="notice warn pdf-article-scan">{t("reader.pdfNoWords")}</p>}
        {finding && (
          <div className="book-find" role="search">
            <input ref={findBox} type="search" aria-label={t("reader.pdfFind")} placeholder={t("reader.pdfFind")} value={query} autoFocus
              onChange={(e) => { setQuery(e.target.value); find(e.target.value); }} onKeyDown={onFindKey} />
            <span className="book-find-count" role="status">{findText(found, query)}</span>
            <button type="button" aria-label={t("books.prev")} disabled={!found?.total} onClick={() => find(query, true, true)}>↑</button>
            <button type="button" aria-label={t("books.next")} disabled={!found?.total} onClick={() => find(query, true, false)}>↓</button>
            <button type="button" className="ghost" aria-label={t("books.closeSearch")} onClick={closeFind}>×</button>
          </div>
        )}
        <div className="pdf-article-view">
          {failed ? <p className="book-message error">{t("reader.pdfCantOpen")}</p> : mark && (
            <LoadErrorBoundary>
              <Suspense fallback={null}>
                <PdfReader key={mark.at ?? ""} book={book} mark={mark.mark} highlights={drawn} phone={phone} control={reader} events={events} />
              </Suspense>
            </LoadErrorBoundary>
          )}
          {!ready && !failed && <Loading className="book-message" />}
        </div>
      </div>
      {highlights && selection && !quoting && (
        <HighlightMenu at={selection.button}
          onColor={(color) => { highlights.add(highlightOf(selection, color)); unselect(); }}
          onSend={() => send({ quote: selection.quote, highlight: (color) => highlights.create(highlightOf(selection, color)) })}
          {...(takes ? { put: takes, onPut: () => put({ quote: selection.quote, highlight: (color) => highlights.create(highlightOf(selection, color)) }) } : {})} />
      )}
      {highlights && tapped && tappedItem && !selection && !quoting && (
        <HighlightMenu at={tapped.at} color={tappedItem.highlight.color} onClose={() => setTapped(null)}
          onColor={(color) => { highlights.recolor(tappedItem, color); setTapped(null); }}
          onSend={() => { send({ quote: tappedItem.highlight.quote, highlight: tappedItem }); setTapped(null); }}
          {...(takes ? { put: takes, onPut: () => { put({ quote: tappedItem.highlight.quote, highlight: tappedItem }); setTapped(null); } } : {})}
          onDelete={() => { highlights.remove(tappedItem); setTapped(null); }} />
      )}
      {highlights && quoting && (
        <SendQuoteDialog quote={quoting.quote} highlight={quoting.highlight} onClose={() => setQuoting(null)}
          onSent={(item) => {
            if (typeof quoting.highlight === "function") unselect();
            highlights.refresh(item.highlight.id);
            onQuoted?.();
          }} />
      )}
    </article>
  );
}
