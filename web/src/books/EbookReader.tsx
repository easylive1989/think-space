import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { readTo, useSeen } from "../shell/seen";
import { Link, useLocation, useSearch } from "wouter";
import type { EbookLocator, EbookRecord, ElementSummary, HighlightColor } from "@think/shared";
import { api, ApiError } from "../api/client";
import { useAuth } from "../auth/auth";
import { lazyWithReload } from "../lazy-with-reload";
import { LoadErrorBoundary } from "../LoadErrorBoundary";
import { SiteHeader } from "../pages/SiteHeader";
import { SearchDialog } from "../search/SearchDialog";
import { summaryTarget, followTarget } from "../search/SearchResults";
import { SearchIcon } from "../shell/icons";
import { onSearchRequest } from "../shell/search-event";
import { readingOrder } from "../highlights/order";
import { clipQuote, useDocHighlights } from "../highlights/use-doc-highlights";
import { PanelSlot } from "../space-panel/PanelSlot";
import { useSpacePanel } from "../space-panel/use-space-panel";
import { HighlightActions, useHighlightActions } from "../reading/HighlightActions";
import { PageBox, ReaderFindBar, useReaderFind, ZoomButtons } from "../reading/bar";
import { useReadingPlace } from "../reading/reading-place";
import { useMedia } from "../ui/use-media";
import { EbookSide, EbookToc, type EbookBacklinks, type EbookSideTab } from "./EbookSide";
import { readBookColumns, rememberBookColumns } from "./book-columns";
import { Menu, type MenuItem } from "../ui/Menu";
import { BoardIcon, MoreIcon, SideIcon, TreeIcon } from "../reader/icons";
import { readLook, type EpubLook } from "./epub-look";
import { createProgressSaver } from "./progress";
import type { ReaderControl, ReaderEvents, ReaderSelection, TocItem } from "./reader-types";
import { deviceStorage } from "../ui/device-storage";
import { Loading } from "../ui/Loading";
import { BACK, backTo } from "../shell/places";
import { t } from "../i18n";
import { useTitle } from "../ui/title";
import { change } from "../shell/transition";
import { aheadOf, takeAheadOf } from "../shell/ahead";
import { bookPageHref } from "./shelf";
import { leaving } from "../ui/leaving";

// pdf.js comes with it, and only to read a PDF; foliate-js only to read an EPUB
const PdfReader = lazyWithReload(() => import("./PdfReader"));
const EpubReader = lazyWithReload(() => import("./EpubReader"));

/** where the ribbon is hidden (styles.css): the book has the whole screen, the bar comes and goes with a tap */
const BOOK_PHONE = "(max-width: 799.98px), (max-height: 479.98px)";

/** a book being read (lazy): only the owner's, like the 書庫 */
export function EbookReaderPage({ params }: { params: { bookId: string } }) {
  const { owner, loading } = useAuth();
  if (loading) return <Loading />;
  if (!owner) {
    return (
      <>
        <SiteHeader title={t("books.books")} />
        <main className="page"><p>{t("books.ownerOnly")}<Link href="/login" className="button-link sm">{t("ui.login")}</Link></p></main>
      </>
    );
  }
  const bookId = decodeURIComponent(params.bookId);
  return <EbookReader key={bookId} bookId={bookId} />;
}

type Load = { state: "loading" } | { state: "missing" } | { state: "error" } | { state: "ready"; book: EbookRecord };
/**
 * a highlight the book opens at (?at=, from a highlight card's mention): its place and words, once read; none when it
 * is gone, of another book, or typed in by hand
 */
type Mark = { at: string | null; part?: number; mark?: { id: string; locator: EbookLocator; quote: string } };

/**
 * The highlight asked for by ?at=, read before the book opens (it opens there). The address then loses ?at=, so that
 * coming back to the book (a reload, Back) opens it where it was left; the highlight stays until another is asked for.
 */
function useMark(bookId: string): Mark | null {
  const query = new URLSearchParams(useSearch());
  const at = query.get("at");
  // a page or chapter to open at (?part=, 1-based: a citation of 問 AI), lost from the address as ?at= is
  const part = ((n) => (Number.isInteger(n) && n >= 1 ? n : undefined))(Number(query.get("part") ?? ""));
  const [mark, setMark] = useState<Mark | null>(null);
  const dropped = useRef<string | null>(null);
  useEffect(() => {
    if (!at && part) {
      dropped.current = `part:${part}`;
      setMark({ at: null, part });
      history.replaceState(history.state, "", window.location.pathname);
      return;
    }
    if (!at) {
      if (!dropped.current) setMark({ at: null });
      return;
    }
    let alive = true;
    const opened = (found?: Mark["mark"]) => {
      if (!alive) return;
      dropped.current = at;
      setMark({ at, ...(found ? { mark: found } : {}) });
      history.replaceState(history.state, "", window.location.pathname);
    };
    api.getHighlight(at).then(({ highlight: h }) => {
      const here = h.doc?.kind === "book" && h.doc.id === bookId && h.locator && h.locator.kind !== "article";
      opened(here ? { id: h.id, locator: h.locator as EbookLocator, quote: h.quote } : undefined);
    }, () => opened());
    return () => { alive = false; };
  }, [at, part, bookId]);
  return mark;
}

const BackLink = () => (
  <Link href={backTo("/books")} state={BACK} className="book-back" aria-label={t("books.backToBooksShort")}><span aria-hidden="true">←</span><span className="book-back-label">{t("books.books")}</span></Link>
);

/**
 * The reader's frame, whatever the format: the bar (← 書庫, the title, the page and zoom of a PDF or how far an EPUB is
 * read, search in the book, 目錄, 被提到), the book, and its side column (a drawer on a phone, where the book has the whole screen and a tap in the
 * middle shows or hides the bar). Where the book is read is kept a few seconds after each move, and as the page goes.
 */
function EbookReader({ bookId }: { bookId: string }) {
  const [, navigate] = useLocation();
  const phone = useMedia(BOOK_PHONE);
  const [load, setLoad] = useState<Load>(() => {
    const book = aheadOf<EbookRecord>(bookPageHref(bookId));
    return book ? { state: "ready", book } : { state: "loading" };
  });
  const [backlinks, setBacklinks] = useState<EbookBacklinks>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [toc, setToc] = useState<TocItem[] | null>(null);
  const [pages, setPages] = useState<number | undefined>();
  const [page, setPage] = useState<number | undefined>();
  const [scale, setScale] = useState<number | undefined>();
  // its table of contents at the left, 被提到 or 畫線 at the right; on a wide screen as left on this device
  const [columns] = useState(() => readBookColumns(deviceStorage()));
  const [tocOpen, setTocOpen] = useState(() => !window.matchMedia?.(BOOK_PHONE).matches && columns.toc);
  const [side, setSide] = useState<EbookSideTab | null>(() => (window.matchMedia?.(BOOK_PHONE).matches ? null : columns.side));
  // a space beside the book (never on a phone): its 目錄, 畫線 and 被提到 open over it
  const panel = useSpacePanel();
  const [barHidden, setBarHidden] = useState(false);
  const [searching, setSearching] = useState(false);
  const [selection, setSelection] = useState<ReaderSelection | null>(null);
  // how far an EPUB is read, in whole percent (as shown): a PDF scrolling within a percent draws nothing again
  const [percent, setPercent] = useState<number | undefined>();
  // an EPUB's page in view, as the page of its chapter ("本章 3／12")
  const [pageLabel, setPageLabel] = useState<string | undefined>();
  const [chapter, setChapter] = useState<string | undefined>();
  // an EPUB's text size and page colours, chosen on 設定 and kept on this device
  const [look] = useState<EpubLook>(() => readLook(deviceStorage()));
  const mark = useMark(bookId);
  const control = useRef<ReaderControl | null>(null);
  const view = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    (takeAheadOf<EbookRecord>(bookPageHref(bookId)) ?? api.getEbook(bookId)).then(
      (book) => { if (alive) setLoad({ state: "ready", book }); },
      (err) => { if (alive) setLoad(err instanceof ApiError && err.status === 404 ? { state: "missing" } : { state: "error" }); },
    );
    return () => { alive = false; };
  }, [bookId]);
  useSeen("book", load.state === "ready" ? load.book.id : undefined);
  // read again once a highlight of the book is put into a space, or its cards leave spaces
  const [quotedAt, setQuotedAt] = useState(0);
  const highlights = useDocHighlights(bookId, () => setQuotedAt(Date.now()));
  useEffect(() => {
    let alive = true;
    api.ebookRelations(bookId).then((rel) => { if (alive) setBacklinks(rel); }, () => { if (alive) setBacklinks("error"); });
    return () => { alive = false; };
  }, [bookId, quotedAt]);

  const book = load.state === "ready" ? load.book : undefined;
  const listed = useMemo(() => (Array.isArray(highlights.items) ? readingOrder(highlights.items) : highlights.items), [highlights.items]);
  // those made in the book are drawn in it
  const drawn = useMemo(() => (Array.isArray(highlights.items) && book
    ? highlights.items.map((i) => i.highlight).filter((h) => h.doc?.id === book.id && h.locator?.kind === book.format)
    : []), [highlights.items, book?.id, book?.format]);
  useTitle(book ? `${book.title} · Think Space` : t("books.booksPageTitle"));

  // where the book is read: a few seconds after a move, and at once as the page goes away (or is hidden, on a phone)
  const saver = useMemo(() => createProgressSaver((progress, keepalive) => api.recordProgress(bookId, progress, { keepalive })), [bookId]);
  const place = useReadingPlace(saver, mark?.at);

  // the bar coming or going on a phone leaves the page where it was on the screen
  const barMoved = useRef<number | null>(null);
  const toggleBar = () => {
    barMoved.current = view.current?.getBoundingClientRect().top ?? null;
    setBarHidden((h) => !h);
  };
  useLayoutEffect(() => {
    const before = barMoved.current;
    barMoved.current = null;
    if (before !== null && view.current) control.current?.scrollBy?.(view.current.getBoundingClientRect().top - before);
  }, [barHidden]);
  const barShown = !phone || !barHidden;

  const search = useReaderFind(control, () => { if (phone && barHidden) toggleBar(); });

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      // a space beside the book has its own (Excalidraw's link editor, its search)
      if ((e.target as Element | null)?.closest?.(".space-panel-wrap")) return;
      const key = e.key.toLowerCase();
      // the browser's own find cannot see pages not drawn yet
      if (key === "f") { e.preventDefault(); search.open(); }
      if (key === "k") { e.preventDefault(); setSearching(true); }
    };
    window.addEventListener("keydown", onKey);
    // the ribbon's 搜尋
    const stop = onSearchRequest(() => setSearching(true));
    return () => { window.removeEventListener("keydown", onKey); stop(); };
  });

  // over the book on a phone they slide; beside it they are there at once, as the book is laid out anew
  const moveColumns = (update: () => void) => change(phone ? "drawer" : "none", update);
  // a drawer closes with Escape (a dialog over it first)
  const drawer = phone && (side !== null || tocOpen);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) moveColumns(() => { setSide(null); setTocOpen(false); }); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer]);
  // what is open beside the book is kept on this device (a phone's drawers are not)
  useEffect(() => { if (!phone) rememberBookColumns(deviceStorage(), { toc: tocOpen, side }); }, [phone, tocOpen, side]);
  // the space beside the book and 被提到、畫線 take turns: one shown, the other closed (2026-12-08, Paul's ask)
  const panelWas = useRef(panel.open);
  useEffect(() => {
    if (panel.open && !panelWas.current) { setSide(null); setTocOpen(false); }
    panelWas.current = panel.open;
  }, [panel.open]);

  const unselect = () => {
    control.current?.unselect?.();
    setSelection(null);
  };
  const actions = useHighlightActions({ highlights, panel, unselect, onQuoted: () => setQuotedAt(Date.now()) });

  const events: ReaderEvents = {
    onReady(info) {
      setToc(info.toc);
      setPages(info.pages);
      setReady(true);
    },
    onLocation(location) {
      // a highlight's menu sits where it was on the screen
      actions.setTapped(null);
      readTo(bookId, location.fraction);
      if (place.keeps(location.atHighlight)) saver.record({ locator: location.locator, fraction: location.fraction });
      if (location.page !== undefined) setPage(location.page);
      setPercent(Math.floor(location.fraction * 100));
      setPageLabel(location.pageLabel);
      setChapter(location.chapter);
    },
    onFind: search.setFound,
    onScale: setScale,
    onSelect(selected) {
      setSelection(selected);
      if (selected) actions.setTapped(null);
    },
    onTap() { if (phone) toggleBar(); },
    onHighlight(id, at) { actions.setTapped({ id, at }); },
    onFailed() { setFailed(true); },
  };

  /** 被提到與畫線 opened (at a tab, or where it was) or closed; opened, it takes the place of a space beside the book */
  const openSide = (tab?: EbookSideTab) => {
    if (phone || narrow()) setTocOpen(false);
    if (!phone && panel.open) panel.close();
    setSide((open) => tab ?? open ?? columns.side ?? "backlinks");
  };
  const toggleSide = () => moveColumns(() => (side ? setSide(null) : openSide(lastSide.current)));
  const toggleToc = () => {
    moveColumns(() => {
      if (tocOpen) { setTocOpen(false); return; }
      if (phone || narrow()) setSide(null);
      setTocOpen(true);
    });
  };
  const lastSide = useRef<EbookSideTab>(columns.side ?? "backlinks");
  if (side) lastSide.current = side;
  const copyLink = async () => {
    const url = new URL(`/books/${encodeURIComponent(bookId)}`, window.location.origin).href;
    // the clipboard is missing outside https, and may be refused
    try {
      await navigator.clipboard.writeText(url);
      highlights.say(t("reader.copied"));
    } catch {
      highlights.say(t("diagram.copyFailed", { url }));
    }
  };
  /** 書的資訊: the book on the shelf this file belongs to */
  const openInfo = async () => {
    try {
      const listed = (await api.listBooks()).find((b) => b.bookId === bookId);
      if (listed) navigate(`/books/listed/${encodeURIComponent(listed.id)}`);
      else highlights.say(t("books.loadFailed"));
    } catch {
      highlights.say(t("books.loadFailed"));
    }
  };
  /** selected text as a highlight of this book */
  const highlightOf = (s: ReaderSelection, color: HighlightColor) => ({
    quote: clipQuote(s.quote), color, doc: { kind: "book" as const, id: bookId }, locator: s.locator, where: s.where,
  });
  const openSummary = (s: ElementSummary) => { if (s.status === "ok") followTarget(summaryTarget(s), navigate); };

  if (!book) {
    return (
      <div className="book-reader">
        <div className="book-body">
          <div className="book-main">
            <div className="book-top"><div className="book-bar"><BackLink /></div></div>
            <div className="book-view">
              {load.state === "loading" && <Loading className="book-message" />}
              {load.state === "missing" && <p className="book-message muted">{t("books.ebookMissing")}</p>}
              {load.state === "error" && <p className="book-message error">{t("books.loadFailed")}</p>}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const mentions = backlinks && backlinks !== "error" ? backlinks.mentionedBy.length : null;
  const more: MenuItem[] = [
    { label: t("books.bookInfo"), run: () => void openInfo() },
    { label: t("reader.copyLink"), run: () => void copyLink() },
  ];
  return (
    <div className={`book-reader ${book.format}${phone ? " phone" : ""}${panel.open ? " with-panel" : ""}`}>
      <div className="book-body">
        {tocOpen && (
          <EbookToc percent={percent} chapter={chapter} toc={toc} onClose={() => moveColumns(() => setTocOpen(false))}
            onGo={(item) => { control.current?.goTo(item); if (phone) setTocOpen(false); }} />
        )}
        {/* the book is a card with its bar at its top; what opens beside it (目錄, 被提到與畫線, a board or an article) stands
            beside it from the top, as beside an article (2026-12-15, Paul's ask) */}
        <div className="book-main">
          {barShown && (
            <div className="book-top">
              <header className="book-bar">
                <button type="button" className="book-toc-open layout-toggle" aria-label={t("reader.toc")} title={t("reader.toc")}
                  aria-expanded={tocOpen} onClick={toggleToc}><TreeIcon /></button>
                <BackLink />
                <div className="book-bar-name">
                  <h1 className="book-bar-title" data-grown="" title={book.title}>{book.title}</h1>
                  {mentions !== null && (
                    <button type="button" className="book-mentioned link" onClick={() => openSide("backlinks")}>
                      {mentions > 0 ? t("reader.mentionedByN", { n: mentions }) : t("reader.notMentioned")}
                    </button>
                  )}
                </div>
                {pages !== undefined && <PageBox page={page} pages={pages} onGo={(n) => control.current?.goToPage?.(n)} />}
                {scale !== undefined && <ZoomButtons scale={scale} onZoom={(step) => control.current?.zoom?.(step)} />}
                {book.format === "epub" && pageLabel !== undefined && (
                  <span className="book-page-label" aria-label={t("books.page")}>{pageLabel}</span>
                )}
                {book.format === "epub" && percent !== undefined && (
                  <span className="book-percent" aria-label={t("books.readAt")}>{percent}%</span>
                )}
                <button type="button" className="book-tool" aria-label={t("books.findInBook")} aria-pressed={search.finding}
                  onClick={search.toggle}><SearchIcon size={18} /></button>
                <Menu className="book-more" label={t("reader.moreActions")} items={more}><MoreIcon /></Menu>
                <span className="article-top-divider" aria-hidden="true" />
                <button type="button" className="book-side-open layout-toggle" aria-label={t("books.sideLabel")} title={t("books.sideLabel")}
                  aria-expanded={side !== null} onClick={toggleSide}><SideIcon /></button>
                {panel.available && !phone && (
                  <button type="button" className="book-space layout-toggle" aria-label={t("reader.sideOpen")} title={t("reader.sideOpen")}
                    aria-pressed={panel.open} onClick={() => { if (!panel.open) setSide(null); panel.toggle(); }}><BoardIcon /></button>
                )}
              </header>
              {search.finding && <ReaderFindBar search={search} label={t("books.searchInBook")} />}
            </div>
          )}
          <div className="book-view" ref={view}>
            {failed ? <p className="book-message error">{t("books.cantOpen")}</p> : mark && (
              <LoadErrorBoundary>
                <Suspense fallback={null}>
                  {/* another passage asked for opens the book again, there */}
                  {book.format === "epub"
                    ? <EpubReader key={mark.at ?? `part:${mark.part ?? ""}`} book={book} mark={mark.mark} part={mark.part} highlights={drawn} phone={phone} look={look} control={control} events={events} />
                    : <PdfReader key={mark.at ?? `part:${mark.part ?? ""}`} book={book} mark={mark.mark} part={mark.part} highlights={drawn} phone={phone} control={control} events={events} />}
                </Suspense>
              </LoadErrorBoundary>
            )}
            {!ready && !failed && <Loading className="book-message" />}
          </div>
        </div>
        {drawer && <div className="book-backdrop" aria-hidden="true" onClick={() => moveColumns(() => { setSide(null); setTocOpen(false); })} />}
        {side && (
          <EbookSide tab={side} onTab={setSide} highlights={listed} backlinks={backlinks} onOpen={openSummary} onClose={() => moveColumns(() => setSide(null))}
            onHighlight={(item) => { control.current?.show?.(item.highlight); if (phone) setSide(null); }} />
        )}
        {!phone && <PanelSlot panel={panel} />}
      </div>
      <HighlightActions actions={actions} selected={selection && {
        at: selection.button,
        onColor(color) { highlights.add(highlightOf(selection, color)); unselect(); },
        quoting: () => ({ quote: selection.quote, highlight: (color) => highlights.create(highlightOf(selection, color)) }),
      }} />
      {highlights.notice && (
        <div ref={leaving} className="hl-toast" role="alert">
          {highlights.notice} <button type="button" className="link" onClick={highlights.dismiss}>{t("ui.close")}</button>
        </div>
      )}
      {searching && <SearchDialog onClose={() => setSearching(false)} onOpen={(target) => followTarget(target, navigate)} />}
    </div>
  );
}

/** a screen too narrow for the book between both columns (目錄 and 被提到與畫線): one at a time (2026-12-10, the UI review:
    at 1024px the book got a third of the width and a PDF fitted at 39%) */
const narrow = () => !!window.matchMedia?.("(max-width: 1279.98px)").matches;
