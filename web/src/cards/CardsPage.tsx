import { useEffect, useMemo, useRef, useState, type Ref } from "react";
import { PageHead } from "../ui/PageHead";
import { Link, useLocation, useSearch } from "wouter";
import {
  CARD_SEARCH_MAX, CARD_WALL_KINDS, cardSearchWords, cleanCardTitle, cardTextAlign, cardVerticalAlign, defaultCardAlign, highlightColor, highlightTarget,
  type CardWallKind, type SpaceListItem, type WallCard,
} from "@think/shared";
import { api } from "../api/client";
import type { HighlightItem } from "@think/shared";
import { useAuth } from "../auth/auth";
import { SiteHeader } from "../pages/SiteHeader";
import { targetHref } from "../search/SearchResults";
import { renderSticky } from "./markdown";
import { renderQuoteCard } from "./quote-card";
import { Loading } from "../ui/Loading";
import { keptOf, useKeep } from "../ui/kept";
import { Menu } from "../ui/Menu";
import { ApiError } from "../api/client";
import {
  boardsOf, ConfirmDelete, HighlightEditDialog, StickyEditDialog, PlaceDialog,
} from "./WallEditDialogs";
import { t } from "../i18n";
import { MakeRoom } from "../ui/MakeRoom";

const PAGE = 60;
/** how long typing rests before the wall asks for what it is for */
const SEARCH_WAIT_MS = 250;
const KIND_NAMES: Record<CardWallKind, string> = {
  all: t("cards.all"), sticky: t("cards.sticky"), quote: t("cards.quoteCard"),
};
/** a 純文字 card with no colour of its own still needs a face to sit on */
const PLAIN_FACE = "#f4f5f7";
const VERTICAL = { top: "flex-start", middle: "center", bottom: "flex-end" } as const;

/** the card wall (lazy, like the reader): only the owner's; a visitor is told so, and nothing is asked of the server */
export function CardsPage() {
  const { owner, loading } = useAuth();
  if (loading) return <Loading />;
  if (!owner) {
    return (
      <>
        <SiteHeader title={t("cards.title")} />
        <main className="page"><p>{t("cards.ownerOnly")}<Link href="/login" className="button-link sm">{t("ui.login")}</Link></p></main>
      </>
    );
  }
  return <Wall />;
}

/** the wall's kind and space, and its search (?q=, as typed) */
interface Filter { kind: CardWallKind; space?: string; q?: string }

function filterOf(search: string): Filter {
  const q = new URLSearchParams(search);
  const kind = q.get("kind");
  return {
    kind: (CARD_WALL_KINDS as readonly string[]).includes(kind ?? "") ? (kind as CardWallKind) : "all",
    ...(q.get("space") ? { space: q.get("space")! } : {}),
    ...(q.get("q") ? { q: q.get("q")! } : {}),
  };
}

function hrefOf(f: Filter): string {
  const q = new URLSearchParams();
  if (f.kind !== "all") q.set("kind", f.kind);
  if (f.space) q.set("space", f.space);
  if (f.q) q.set("q", f.q);
  const s = q.toString();
  return `/cards${s ? `?${s}` : ""}`;
}

/** where a card opens: the copy last edited, or the place in its book or article of a highlight in no space */
function cardHref(card: WallCard): string | undefined {
  if (card.kind === "highlight") {
    const target = highlightTarget(card.summary);
    return target ? targetHref(target) : undefined;
  }
  const first = card.placements[0];
  return first ? targetHref({ spaceId: first.spaceId, elementId: first.id }) : undefined;
}

interface WallShown { key: string; cards: WallCard[]; next: string | null }

/** the card a mention opened (/cards?card=<element or card id>): shown first and marked */
const focusOf = (search: string) => new URLSearchParams(search).get("card");

function Wall() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const filter = useMemo(() => filterOf(search), [search]);
  const focusId = useMemo(() => focusOf(search), [search]);
  const [focused, setFocused] = useState<WallCard | null>(null);
  const [focusMissing, setFocusMissing] = useState(false);
  useEffect(() => {
    setFocused(null);
    setFocusMissing(false);
    if (!focusId) return;
    let alive = true;
    api.getCard(focusId).then((c) => { if (alive) setFocused(c); }, () => { if (alive) setFocusMissing(true); });
    return () => { alive = false; };
  }, [focusId]);
  const focusRef = useRef<HTMLLIElement>(null);
  useEffect(() => { if (focused) focusRef.current?.scrollIntoView({ block: "nearest" }); }, [focused]);
  // what is typed shows at once and the address follows it in place; the wall is asked once typing rests
  const [typed, setTyped] = useState(filter.q ?? "");
  useEffect(() => setTyped(filter.q ?? ""), [filter.q]);
  const [searched, setSearched] = useState(filter.q?.trim() ?? "");
  useEffect(() => {
    const q = filter.q?.trim() ?? "";
    if (q === searched) return;
    const timer = setTimeout(() => setSearched(q), q ? SEARCH_WAIT_MS : 0);
    return () => clearTimeout(timer);
  }, [filter.q, searched]);
  const typeSearch = (text: string) => {
    setTyped(text);
    navigate(hrefOf({ ...filter, q: text }), { replace: true });
  };
  /** the wall drawn, and which filter it is of: the one before stays until the next is read */
  const wallKey = `cards:${filter.kind}:${filter.space ?? ""}:${searched}`;
  const [wall, setWall] = useState<WallShown | null>(() => keptOf<WallShown>(wallKey) ?? null);
  const cards = wall?.cards ?? null;
  const next = wall?.next ?? null;
  const setCards = (change: (list: WallCard[]) => WallCard[]) => setWall((w) => w && { ...w, cards: change(w.cards) });
  // (a search is typed anew: only the walls of the filters are kept)
  const keep = useKeep();
  useEffect(() => { if (wall?.key.endsWith(":")) keep(wall.key, wall); }, [wall, keep]);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // a second ask while one is out (a click and the observer, two quick clicks) waits for it
  const inFlight = useRef(false);
  const [spaces, setSpaces] = useState<SpaceListItem[]>([]);
  // a slow answer for an earlier filter must not land on this one
  const asked = useRef(0);

  // only free boards hold cards (a mind map's nodes are not cards)
  useEffect(() => { api.listSpaces().then((list) => setSpaces(list.filter((s) => !s.kind)), () => {}); }, []);

  useEffect(() => {
    const n = ++asked.current;
    // the wall still drawn is another filter's: its next page is not this one's
    inFlight.current = true;
    setFailed(false);
    setWall((w) => (w?.key === wallKey ? w : keptOf<WallShown>(wallKey) ?? w));
    // opened again, the wall is as long as it was: where it was scrolled to is there
    const long = keptOf<WallShown>(wallKey)?.cards.length ?? 0;
    const read = async () => {
      const page = (before?: string) => api.listCards({ kind: filter.kind, space: filter.space, q: searched || undefined, limit: PAGE, ...(before ? { before } : {}) });
      const all = await page();
      while (all.next && all.cards.length < long && n === asked.current) {
        const p = await page(all.next);
        all.cards = [...all.cards, ...p.cards];
        all.next = p.next;
      }
      return all;
    };
    read().then(
      (p) => {
        if (n !== asked.current) return;
        inFlight.current = false;
        setWall({ key: wallKey, cards: p.cards, next: p.next });
      },
      () => { if (n === asked.current) { inFlight.current = false; setFailed(true); } },
    );
  }, [filter.kind, filter.space, searched]);

  const more = () => {
    if (!next || inFlight.current) return;
    const n = asked.current;
    inFlight.current = true;
    setLoadingMore(true);
    api.listCards({ kind: filter.kind, space: filter.space, q: searched || undefined, limit: PAGE, before: next }).then(
      (p) => {
        if (n !== asked.current) return;
        setWall((w) => w && { ...w, cards: [...w.cards, ...p.cards], next: p.next });
      },
      () => {},
    ).finally(() => { if (n === asked.current) inFlight.current = false; setLoadingMore(false); });
  };

  // the next page comes as the end of the wall nears
  const end = useRef<HTMLDivElement>(null);
  const moreRef = useRef(more);
  moreRef.current = more;
  useEffect(() => {
    if (!next || !end.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) moreRef.current();
    }, { rootMargin: "600px 0px" });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [next, cards]);

  /** the card being edited or asked about deleting, from its ⋯ */
  const [acting, setActing] = useState<{ card: WallCard; what: "edit" | "delete" | "place" } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const same = (a: WallCard, b: WallCard) => a.id === b.id && (a.kind === "highlight") === (b.kind === "highlight");
  const replace = (card: WallCard) => {
    setCards((list) => list.map((c) => (same(c, card) ? card : c)));
    setFocused((f) => (f && same(f, card) ? card : f));
  };
  const drop = (card: WallCard) => {
    setCards((list) => list.filter((c) => !(c.id === card.id && c.kind === card.kind)));
    setFocused((f) => (f && f.id === card.id && f.kind === card.kind ? null : f));
  };
  const gone = (card: WallCard) => { drop(card); setActing(null); setNotice(t("cards.deleted")); };
  /** a highlight changed: its card (in spaces) as the wall shows it now, or (in none) its summary */
  const highlightSaved = async (card: WallCard, item: HighlightItem) => {
    setActing(null);
    if (card.kind === "highlight") {
      replace({ ...card, editedAt: item.highlight.updatedAt, summary: { ...card.summary, quote: item.highlight.quote, color: item.highlight.color, label: item.label } });
      return;
    }
    try { replace(await api.getCard(card.id)); } catch { /* the wall shows it at the next load */ }
  };
  const remove = async (card: WallCard): Promise<string | undefined> => {
    try {
      if (card.kind === "highlight" || card.kind === "quote") await api.deleteHighlight(card.id);
      else await api.deleteCard(card.elementId, card.version);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) { gone(card); return undefined; }
      if (err instanceof ApiError && err.code === "conflict") {
        const now = (err.body as { card?: WallCard | null } | null)?.card;
        if (now) { replace(now); setActing({ card: now, what: "delete" }); }
        return t("cards.changedRetryDelete");
      }
      return t("cards.deleteFailed");
    }
    drop(card);
    setActing(null);
    setNotice(t("cards.deletedDone"));
    return undefined;
  };

  const go = (f: Filter) => navigate(hrefOf(f));
  const filtered = filter.kind !== "all" || filter.space !== undefined;
  const searching = cardSearchWords(searched).length > 0;

  return (
    <>
      <SiteHeader title={t("cards.title")} />
      <main className="page-main cards-page">
        <PageHead title={t("cards.title")}>
          <input type="search" className="cards-search" aria-label={t("cards.search")} placeholder={t("cards.search")} value={typed}
            maxLength={CARD_SEARCH_MAX} onChange={(e) => typeSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape" && typed) { e.preventDefault(); typeSearch(""); } }} />
        </PageHead>
        <div className="cards-filters">
          <div role="radiogroup" aria-label={t("cards.kind")} className="cards-kinds">
            {CARD_WALL_KINDS.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={filter.kind === k} className="chip"
                onClick={() => go({ ...filter, kind: k })}>{KIND_NAMES[k]}</button>
            ))}
          </div>
          <label className="cards-space">
            <span className="visually-hidden">{t("cards.board")}</span>
            <select className="sm" aria-label={t("cards.board")} value={filter.space ?? ""}
              onChange={(e) => go({ kind: filter.kind, ...(e.target.value ? { space: e.target.value } : {}), ...(filter.q ? { q: filter.q } : {}) })}>
              <option value="">{t("cards.allBoards")}</option>
              {spaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </div>
        {notice && <p className="cards-notice" role="status">{notice}</p>}
        {focusMissing && <p className="cards-notice" role="status">{t("cards.focusGone")}</p>}
        {failed ? <p className="muted" role="alert">{t("cards.loadFailedReload")}</p>
          : cards === null ? <Loading />
            : (
              <>
                <MakeRoom items=".wall-card" of={cards.map((c) => c.id).join()} still={searched !== ""} />
                {cards.length === 0 && !next && !focused
                  ? <p className="muted cards-empty">{searching ? t("cards.noMatch", { q: searched }) : filtered ? t("cards.noMatchAny") : t("cards.empty")}</p>
                  : (
                    <ul className="card-wall" aria-label={t("cards.title")} aria-busy={wall?.key !== wallKey || undefined}>
                      {[...(focused ? [focused] : []), ...cards.filter((c) => !(focused && same(c, focused)))].map((c) => (
                        <WallItem key={`${c.kind}:${c.id}`} card={c} onOpen={navigate}
                          {...(focused && same(c, focused) ? { focused: true, itemRef: focusRef } : {})}
                          onEdit={() => { setNotice(null); setActing({ card: c, what: "edit" }); }}
                          onPlace={() => { setNotice(null); setActing({ card: c, what: "place" }); }}
                          onDelete={() => { setNotice(null); setActing({ card: c, what: "delete" }); }} />
                      ))}
                    </ul>
                  )}
                {/* a page can come back with nothing to show and still have more after it */}
                <div ref={end} />
                {next && (
                  <button type="button" className="cards-more" onClick={more} disabled={loadingMore}>
                    {loadingMore ? t("ui.loadingLabel") : t("cards.loadMore")}
                  </button>
                )}
              </>
            )}
      </main>
      {acting?.what === "edit" && (acting.card.kind === "highlight" || acting.card.kind === "quote") && (
        <HighlightEditDialog highlightId={acting.card.id} onClose={() => setActing(null)} onGone={() => gone(acting.card)}
          onSaved={(item) => void highlightSaved(acting.card, item)} />
      )}
      {acting?.what === "edit" && acting.card.kind === "sticky" && (
        <StickyEditDialog card={acting.card} onClose={() => setActing(null)} onGone={() => gone(acting.card)}
          onSaved={(c) => { replace(c); setActing(null); }} onRefreshed={replace} />
      )}
      {acting?.what === "place" && acting.card.kind === "sticky" && (
        <PlaceDialog card={acting.card} boards={spaces} onClose={() => setActing(null)}
          onPlaced={(c, name) => { replace(c); setActing(null); setNotice(t("cards.placedOn", { name })); }} />
      )}
      {acting?.what === "delete" && (
        <ConfirmDelete {...deleteWording(acting.card)} onClose={() => setActing(null)} onDelete={() => remove(acting.card)} />
      )}
    </>
  );
}

/** what deleting a card takes with it, as the question before it */
function deleteWording(card: WallCard): { title: string; body: string } {
  if (card.kind === "highlight") return { title: t("cards.deleteHighlight"), body: t("cards.highlightUnplaced") };
  const n = card.placements.length;
  if (card.kind === "quote") {
    return { title: t("cards.deleteHighlight"), body: t("cards.highlightPlaced", { n, boards: boardsOf(card) }) };
  }
  const what = t("cards.thisSticky");
  if (n === 0) return { title: t("cards.deleteWhat", { what }), body: t("cards.deleteUnplaced") };
  const where = n > 1 ? t("cards.sharedRemove", { what, n, boards: boardsOf(card) }) : t("cards.removeFrom", { boards: boardsOf(card), what });
  return { title: t("cards.deleteWhat", { what }), body: t("cards.onlyOneBoard", { where }) };
}

function Face({ card }: { card: WallCard }) {
  if (card.kind === "highlight") {
    const s = card.summary;
    return (
      <div className={`card quote hl-${s.color}`}>
        <div className="quote-text">{s.quote}</div>
      </div>
    );
  }
  const custom = card.look.customData ?? {};
  if (card.kind === "quote") {
    const html = renderQuoteCard(card.text, custom.sourced === true, (_, label) => ({ label, className: "mention" }));
    return <div className={`card quote hl-${highlightColor(custom.color)}`} dangerouslySetInnerHTML={{ __html: html }} />;
  }
  const color = card.look.backgroundColor ?? PLAIN_FACE;
  const defaults = defaultCardAlign();
  const style = {
    background: color,
    textAlign: cardTextAlign(custom.textAlign) ?? defaults.textAlign,
    display: "flex", flexDirection: "column" as const,
    justifyContent: VERTICAL[cardVerticalAlign(custom.verticalAlign) ?? defaults.verticalAlign],
    ...(typeof custom.fontSize === "number" ? { fontSize: Math.min(custom.fontSize, 24) } : {}),
  };
  return (
    <div className="card sticky" style={style}>
      <div dangerouslySetInnerHTML={{ __html: renderSticky(card.text, undefined, cleanCardTitle(custom.title) || undefined) }} />
    </div>
  );
}

function WallItem({ card, onOpen, onEdit, onPlace, onDelete, focused, itemRef }: {
  card: WallCard; onOpen: (href: string) => void; onEdit(): void; onPlace(): void; onDelete(): void;
  /** the card a mention opened: marked */
  focused?: boolean; itemRef?: Ref<HTMLLIElement>;
}) {
  const href = cardHref(card);
  const highlight = card.kind === "highlight" || card.kind === "quote";
  return (
    <li ref={itemRef} className={`wall-card wall-${card.kind}${focused ? " focused" : ""}`} {...(focused ? { "aria-current": "true" as const } : {})}>
      {/* the face opens the card (in no board: its editor); the links below say (and open) each place it is in */}
      <div className="wall-card-face" onClick={(e) => {
        // a link in a sticky note opens its own page
        if ((e.target as HTMLElement).closest("a.card-link")) return;
        if (href) onOpen(href); else if (card.kind === "sticky") onEdit();
      }}>
        <Face card={card} />
      </div>
      <div className="wall-card-foot">
        {card.kind === "highlight"
          ? (href ? <Link href={href}>{card.summary.label}</Link> : <span>{card.summary.label}</span>)
          : card.placements.length === 0 ? <span className="wall-card-nowhere">{t("cards.inNoBoard")}</span>
            : (
              <>
                {card.kind === "sticky" && <span className="wall-card-where">{t("cards.onBoards")}</span>}
                {card.placements.map((p) => (
                  <Link key={p.id} href={targetHref({ spaceId: p.spaceId, elementId: p.id })}>{p.spaceName}</Link>
                ))}
              </>
            )}
        <Menu floating label={t("cards.moreFor", { name: menuName(card) })} className="wall-card-more" items={[
          { label: highlight ? t("cards.editHighlight") : t("cards.editSticky"), run: onEdit },
          ...(card.kind === "sticky" ? [{ label: t("cards.placeOnBoard"), run: onPlace }] : []),
          { label: t("cards.delete"), danger: true, divided: true, run: onDelete },
        ]}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
          </svg>
        </Menu>
      </div>
    </li>
  );
}

/** what a card's ⋯ is named after (a screen reader lists seven 「更多」 otherwise): its first words */
function menuName(card: WallCard): string {
  if (card.kind === "highlight") return card.summary.label;
  const words = card.text
    .replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1").replace(/\{\{[a-z]+\|([^}]*)\}\}/g, "$1")
    .replace(/[#>*_`]+/g, " ").replace(/\s+/g, " ").trim();
  return words.length > 30 ? `${words.slice(0, 30)}…` : words || t("cards.untitled");
}
