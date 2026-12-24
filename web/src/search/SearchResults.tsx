import { useEffect, useState, type MouseEvent } from "react";
import {
  ebookHref, canShare, highlightTarget, openTarget, type EbookHit, type ElementSummary, type HighlightHit, type HighlightSummary,
  type SearchResult, type SpaceTargetSummary, type TargetKind,
} from "@think/shared";
import { api } from "../api/client";
import { followHref } from "../shell/search-event";
import { Snippet } from "./Snippet";
import { t } from "../i18n";
import { spaceKindName } from "../i18n/names";

const KIND_LABEL: Record<TargetKind, string> = {
  sticky: t("search.kindSticky"), markdown: t("search.kindTextCard"), frame: t("search.kindFrame"), image: t("search.kindImage"), shape: t("search.kindShape"), embed: t("search.kindEmbed"), space: t("search.kindBoard"), article: t("search.kindArticle"),
  book: t("search.kindBook"), quote: t("search.kindQuoteCard"), highlight: t("search.kindHighlight"), board: t("search.kindBoardCard"), page: t("search.kindPage"), reading: t("search.kindArticleCard"), node: t("search.kindNode"), link: t("search.kindLink"), chart: t("search.kindLoopName"),
};
/** what an element of a causal loop diagram is called (its nodes are variables) */
const LOOP_KIND_LABEL: Partial<Record<TargetKind, string>> = { node: t("search.kindVariable"), link: t("search.kindLink"), chart: t("search.kindLoopName") };
/** an element's kind as a search result says it: a node or a link is what its board calls it */
const elementKindLabel = (e: SpaceTargetSummary) =>
  (e.boardKind === "loops" ? LOOP_KIND_LABEL[e.kind as TargetKind] : undefined)
  ?? KIND_LABEL[e.kind];
const SEARCH_DELAY_MS = 250;

export type SearchState = { status: "idle" } | { status: "loading" } | { status: "error" } | { status: "done"; result: SearchResult };

/**
 * where a result leads: a whole space, one element in it, an article in the reading area or a book in the 書庫 (at
 * a highlight of it: `at` is the highlight's id), or a search (a highlight with nowhere else to open)
 */
export type SearchTarget =
  | { spaceId: string; elementId?: string } | { cardId: string } | { articleId: string; at?: string } | { bookId: string; at?: string } | { query: string };

/** a card on the card page, shown first and marked (2026-12-10: a card opens there, not on a board) */
const cardsHref = (id: string) => `/cards?card=${encodeURIComponent(id)}`;

export const articleHref = (id: string, at?: string) => `/read/${encodeURIComponent(id)}${at ? `?at=${encodeURIComponent(at)}` : ""}`;

export const targetHref = (target: SearchTarget) => {
  if ("query" in target) return `/search?q=${encodeURIComponent(target.query)}`;
  if ("articleId" in target) return articleHref(target.articleId, target.at);
  if ("bookId" in target) return ebookHref({ bookId: target.bookId, id: target.at ?? target.bookId });
  if ("cardId" in target) return cardsHref(target.cardId);
  const { spaceId, elementId } = target;
  return `/s/${encodeURIComponent(spaceId)}${elementId ? `?focus=${encodeURIComponent(elementId)}` : ""}`;
};

/** opens what a result leads to: a page, or (a search) the search box over this one */
export const followTarget = (target: SearchTarget, navigate: (to: string) => void) => followHref(targetHref(target), navigate);

/**
 * where a mention or relation leads: a mentioned space opens itself, a card (a sticky note) the card page, at it
 * (2026-12-10, wherever it is mentioned: boards are opened from the card); any other element opens inside its space,
 * in `here` (the space the reader is in) when it is there
 */
export const summaryTarget = (s: Extract<ElementSummary, { status: "ok" }>, here?: string): SearchTarget =>
  s.kind === "article" ? { articleId: s.id }
    : s.kind === "book" ? { bookId: s.bookId, ...(s.id === s.bookId ? {} : { at: s.id }) }
      // (a highlight with nowhere to open is looked for by its words: a long one's are cut short, with a …)
      : s.kind === "highlight" ? highlightTarget(s, here) ?? { query: s.quote.replace(/…$/, "") }
          // a sticky note opens on the card page, wherever it is mentioned (2026-12-10)
          : s.kind === "sticky" ? { cardId: s.id }
            : openTarget(s, here);

/**
 * a search result or a related card in a board's 資訊 panel: as a mention, but a sticky note looked for inside a
 * board it is on is its copy there
 */
export const resultTarget = (s: Extract<ElementSummary, { status: "ok" }>, here?: string): SearchTarget =>
  s.kind === "sticky" && here && (s.spaceId === here || s.placements?.some((p) => p.spaceId === here))
    ? openTarget(s, here) : summaryTarget(s, here);

/** where a highlight is: the spaces it is in */
const highlightPlace = (s: HighlightSummary) =>
  s.placements.length > 0 ? t("search.highlightOf", { source: s.placements.map((p) => p.spaceName).join(t("ui.listSep")) }) : t("search.kindHighlight");

/**
 * where a summary sits, shown next to its name: its space (a shared card's spaces), "space" for a space, the folder
 * path of an article, "書" for a book
 */
export const summaryPlace = (s: Extract<ElementSummary, { status: "ok" }>) =>
  s.kind === "article" ? (s.folderPath ? t("search.articleIn", { folder: s.folderPath }) : t("search.kindArticle"))
    : s.kind === "book" ? t("search.kindBook")
      : s.kind === "highlight" ? highlightPlace(s)
        : s.kind === "space" ? (s.boardKind ? spaceKindName(s.boardKind) : t("search.kindBoard"))
          : s.placements ? (s.placements.length ? s.placements.map((p) => p.spaceName).join(t("ui.listSep")) : t("search.inNoBoard"))
            : s.spaceName;

/** searches all spaces as the query settles; `onSettled` hears each query that was actually sent */
export function useSearch(q: string, onSettled?: (query: string) => void): SearchState {
  const [state, setState] = useState<SearchState>({ status: "idle" });
  useEffect(() => {
    const query = q.trim();
    if (!query) { setState({ status: "idle" }); return; }
    let alive = true;
    setState({ status: "loading" });
    const timer = window.setTimeout(() => {
      onSettled?.(query);
      api.search(query, 30).then(
        (result) => { if (alive) setState({ status: "done", result }); },
        () => { if (alive) setState({ status: "error" }); },
      );
    }, SEARCH_DELAY_MS);
    return () => { alive = false; window.clearTimeout(timer); };
    // only a new query searches again, not a new callback
  }, [q]);
  return state;
}

/**
 * the results' main targets in display order: spaces, articles, books, highlights, then cards (what arrow keys step
 * through)
 */
export function primaryTargets(state: SearchState, here?: string): SearchTarget[] {
  if (state.status !== "done") return [];
  return [
    ...state.result.spaces.map((s) => ({ spaceId: s.id })),
    ...(state.result.articles ?? []).map(({ article }) => ({ articleId: article.id })),
    ...(state.result.books ?? []).map(({ book }) => ({ bookId: book.bookId })),
    ...(state.result.highlights ?? []).map(({ highlight }) => summaryTarget(highlight, here)),
    ...state.result.elements.map(({ element }) => resultTarget(element, here)),
  ];
}

const PLUS = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;
const CHECK = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>;

/** the action at a result's right: "加到這個 space", or "已在此 space" (a disabled button) when it is here already */
function AddButton({ inHere, onAdd }: { inHere: boolean; onAdd(): void }) {
  return inHere
    ? <button type="button" className="hit-add in-here" disabled title={t("search.inBoard")}>{CHECK}<span className="hit-add-label">{t("search.inBoard")}</span></button>
    : <button type="button" className="hit-add" onClick={onAdd} title={t("search.addToBoard")}>{PLUS}<span className="hit-add-label">{t("search.addToBoard")}</span></button>;
}

/** "加到這個 space" for a card found in other spaces; "已在此 space" when this space shows it already */
function AddHere({ element, here, onAdd }: { element: SpaceTargetSummary; here: string; onAdd(e: SpaceTargetSummary): void }) {
  if (element.kind === "space" || !canShare(element.kind)) return null;
  const inHere = element.placements ? element.placements.some((p) => p.spaceId === here) : element.spaceId === here;
  return <AddButton inHere={inHere} onAdd={() => onAdd(element)} />;
}

/** "加到這個 space" for a highlight: a card of it in this space; "已在此 space" when the space has one */
function AddHighlightHere({ highlight, here, onAdd }: { highlight: HighlightSummary; here: string; onAdd(h: HighlightSummary): void }) {
  return <AddButton inHere={highlight.placements.some((p) => p.spaceId === here)} onAdd={() => onAdd(highlight)} />;
}

type IconKind = TargetKind | "space";
const ICON_PATHS: Partial<Record<IconKind, React.ReactNode>> = {
  space: <><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M3 9h18M9 9v12" /></>,
  board: <><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M3 9h18M9 9v12" /></>,
  page: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m10 9-3 3 3 3M14 9l3 3-3 3" /></>,
  article: <><path d="M6 3h9l4 4v14H6z" /><path d="M9 12h7M9 16h7" /></>,
  reading: <><path d="M6 3h9l4 4v14H6z" /><path d="M9 12h7M9 16h7" /></>,
  book: <><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" /><path d="M5 17a3 3 0 0 1 3-3h11" /></>,
  highlight: <><path d="M4 20h16" /><path d="m14 4 5 5-8 8H6v-5z" /></>,
  quote: <><path d="M4 20h16" /><path d="m14 4 5 5-8 8H6v-5z" /></>,
  sticky: <><path d="M4 4h16v11l-5 5H4z" /><path d="M15 20v-5h5" /></>,
  markdown: <><path d="M4 4h16v11l-5 5H4z" /><path d="M15 20v-5h5" /></>,
  embed: <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M3 9h18" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="2" /><path d="m21 17-5-5-9 8" /></>,
  frame: <path d="M7 3v18M17 3v18M3 7h18M3 17h18" />,
  shape: <><rect x="3" y="3" width="10" height="10" rx="1" /><circle cx="16" cy="16" r="5" /></>,
};

/** a result's type, drawn in a small tile at its left (a highlight's in its own color) */
function KindIcon({ kind, color }: { kind: IconKind; color?: string }) {
  return (
    <span className={`hit-icon kind-${kind}${color ? ` hl-${color}` : ""}`} aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {ICON_PATHS[kind] ?? ICON_PATHS.sticky}
      </svg>
    </span>
  );
}

/** under a result's name: what it is, then where it is (each its own span, set apart with a dot) */
function Meta({ kind, place }: { kind: string; place?: string }) {
  return <div className="hit-meta"><span>{kind}</span>{place && <span>{place}</span>}</div>;
}

type Open = (target: SearchTarget) => void;

/** a real link (middle click and copy still work) whose plain click goes through `onOpen` */
function TargetLink({ target, onOpen, className, children }:
  { target: SearchTarget; onOpen: Open; className?: string; children: React.ReactNode }) {
  const onClick = (e: MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onOpen(target);
  };
  return <a href={targetHref(target)} className={className} onClick={onClick}>{children}</a>;
}

function RelationLine({ title, items, onOpen, here }: { title: string; items: ElementSummary[]; onOpen: Open; here?: string }) {
  if (items.length === 0) return null;
  return (
    <div className="hit-relations">
      <span className="muted">{title}</span>
      {items.map((s) => s.status === "ok"
        ? <TargetLink key={s.id} target={summaryTarget(s, here)} onOpen={onOpen}>{s.label}</TargetLink>
        : <span key={s.id} className="muted">{s.status === "deleted" ? t("search.deletedContent") : t("search.privateContent")}</span>)}
    </div>
  );
}

/**
 * status lines and the space and card hits of one search; `active` marks a primaryTargets index. `here`: the space
 * the search was opened in; with `onAddHere`, cards from other spaces can be added to it, and with `onAddHighlight`,
 * highlights
 */
export function SearchResults({ q, state, onOpen, active = -1, here, onAddHere, onAddHighlight, onAddBoard, boardsHere, onAddArticle, articlesHere }: {
  q: string; state: SearchState; onOpen: Open; active?: number; here?: string; onAddHere?: (element: SpaceTargetSummary) => void;
  onAddHighlight?: (highlight: HighlightSummary) => void;
  /** a space found, added here as a board card (白板卡); `boardsHere`: the spaces this one has a board card of */
  onAddBoard?: (spaceId: string) => void; boardsHere?: ReadonlySet<string>;
  /** an article found, added here as an article card (文章卡); `articlesHere`: the articles this space has a card of */
  onAddArticle?: (articleId: string) => void; articlesHere?: ReadonlySet<string>;
}) {
  if (state.status === "idle") return null;
  if (state.status === "loading") return <p className="muted search-status">{t("search.searching")}</p>;
  if (state.status === "error") return <p className="error search-status">{t("search.failed")}</p>;
  const { spaces, elements } = state.result;
  const articles = state.result.articles ?? [];
  const books: EbookHit[] = state.result.books ?? [];
  const highlights: HighlightHit[] = state.result.highlights ?? [];
  if (spaces.length === 0 && articles.length === 0 && books.length === 0 && highlights.length === 0 && elements.length === 0) {
    return <p className="muted search-status">{t("search.noMatch", { q: q.trim() })}</p>;
  }
  const row = (index: number, extra = "") => `hit${extra}${index === active ? " active" : ""}`;
  return (
    <>
      {spaces.length > 0 && (
        <section>
          <h2>{t("search.kindBoard")}</h2>
          <ul className="hit-list space-hits">
            {spaces.map((s, i) => (
              <li key={s.id} className={row(i, " one-line")}>
                <KindIcon kind="space" />
                <div className="hit-body">
                  <div className="hit-head"><TargetLink target={{ spaceId: s.id }} onOpen={onOpen}>{s.name}</TargetLink></div>
                  <Meta kind={s.kind ? spaceKindName(s.kind) : t("search.kindBoard")} />
                </div>
                {here && onAddBoard && s.id !== here && <AddButton inHere={!!boardsHere?.has(s.id)} onAdd={() => onAddBoard(s.id)} />}
              </li>
            ))}
          </ul>
        </section>
      )}
      {articles.length > 0 && (
        <section>
          <h2>{t("search.kindArticle")}</h2>
          <ul className="hit-list article-hits">
            {articles.map(({ article, snippet }, i) => {
              const target = { articleId: article.id };
              return (
                <li key={article.id} className={row(spaces.length + i)}>
                  <KindIcon kind="article" />
                  <div className="hit-body">
                    <div className="hit-head"><TargetLink target={target} onOpen={onOpen}>{article.label}</TargetLink></div>
                    <Meta kind={t("search.kindArticle")} place={article.folderPath || undefined} />
                    <TargetLink className="hit-snippet" target={target} onOpen={onOpen}><Snippet snippet={snippet} /></TargetLink>
                  </div>
                  {here && onAddArticle && <AddButton inHere={!!articlesHere?.has(article.id)} onAdd={() => onAddArticle(article.id)} />}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {books.length > 0 && (
        <section>
          <h2>{t("search.kindBook")}</h2>
          <ul className="hit-list">
            {books.map(({ book, author }, i) => (
              <li key={book.id} className={row(spaces.length + articles.length + i, " one-line")}>
                <KindIcon kind="book" />
                <div className="hit-body">
                  <div className="hit-head"><TargetLink target={{ bookId: book.bookId }} onOpen={onOpen}>{book.label}</TargetLink></div>
                  <Meta kind={book.format === "pdf" ? "PDF" : "EPUB"} place={author} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {highlights.length > 0 && (
        <section>
          <h2>{t("search.kindHighlight")}</h2>
          <ul className="hit-list">
            {highlights.map(({ highlight, snippet }, i) => {
              const target = summaryTarget(highlight, here);
              const spacesIn = highlight.placements.map((p) => p.spaceName).join(t("ui.listSep"));
              return (
                <li key={highlight.id} className={row(spaces.length + articles.length + books.length + i)}>
                  <KindIcon kind="highlight" color={highlight.color} />
                  <div className="hit-body">
                    <div className="hit-head"><TargetLink target={target} onOpen={onOpen}>{highlight.label}</TargetLink></div>
                    <Meta kind={t("search.kindHighlight")} place={spacesIn || undefined} />
                    <TargetLink className="hit-snippet" target={target} onOpen={onOpen}><Snippet snippet={snippet} /></TargetLink>
                  </div>
                  {here && onAddHighlight && <AddHighlightHere highlight={highlight} here={here} onAdd={onAddHighlight} />}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {elements.length > 0 && (
        <section>
          <h2>{t("search.cards")}</h2>
          <ul className="hit-list">
            {elements.map(({ element, snippet, relations }, i) => {
              const target = resultTarget(element, here);
              return (
                <li key={element.id} className={row(spaces.length + articles.length + books.length + highlights.length + i)}>
                  <KindIcon kind={element.kind} />
                  <div className="hit-body">
                    <div className="hit-head"><TargetLink target={target} onOpen={onOpen}>{element.label}</TargetLink></div>
                    <Meta kind={elementKindLabel(element)} place={summaryPlace(element)} />
                    <TargetLink className="hit-snippet" target={target} onOpen={onOpen}><Snippet snippet={snippet} /></TargetLink>
                    <RelationLine title={t("search.mentionsLabel")} items={relations.mentions} onOpen={onOpen} here={here} />
                    <RelationLine title={t("search.mentionedByLabel")} items={relations.mentionedBy} onOpen={onOpen} here={here} />
                    <RelationLine title={t("search.arrowsLabel")} items={relations.arrows} onOpen={onOpen} here={here} />
                  </div>
                  {here && onAddHere && <AddHere element={element} here={here} onAdd={onAddHere} />}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
