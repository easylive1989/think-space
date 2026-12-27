import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { useLocation } from "wouter";
import { Logo } from "../pages/Logo";
import { areaOf, type Area } from "./areas";
import { BooksIcon, CardsIcon, InboxIcon, DocsIcon, ProposalsIcon, SearchIcon, SpacesIcon } from "./icons";
import { mayLeave } from "./leave-guard";
import { openSearch } from "./search-event";
import { togglePageSide, useSideShown } from "./side";
import { refreshUnread, useUnread } from "./unread";
import { PROPOSALS_EVERY_MS, refreshProposals, useProposals } from "./proposals";
import { SyncLight } from "./SyncLight";
import { useSlidingMark } from "../ui/sliding-mark";
import { t } from "../i18n";

/** after the page has been drawn and the browser is idle, so the count never holds up a canvas opening */
function whenIdle(run: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(run, { timeout: 2000 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(run, 300);
  return () => clearTimeout(id);
}

/**
 * The owner's column of the site's areas, down the left of every page on a wide screen (styles.css hides it on
 * narrower ones): 收件匣 with what waits there, 文件 (what the owner writes and keeps; no count), 書庫, Space, 搜尋; at the foot 設定 (with 帳號 and 同步與備份 in it; the gear carries the sync light) (each page adds its own
 * things: 新增 space on the shelf, the tree's ＋ 新增, the inbox's 管理訂閱). Leaving the page
 * asks it first (a canvas with changes not saved; see leave-guard); the item of the area open shows or hides the
 * page's side column (see side).
 */
export function AppRibbon() {
  const [path, navigate] = useLocation();
  const area = areaOf(path);
  const unread = useUnread();
  const proposals = useProposals()?.length ?? 0;
  const sideShown = useSideShown();

  useEffect(() => whenIdle(() => { refreshUnread(); refreshProposals(); }), []);
  useEffect(() => {
    const onShow = () => { if (document.visibilityState !== "hidden") { refreshUnread(); refreshProposals(); } };
    document.addEventListener("visibilitychange", onShow);
    // what the connector or the CLI proposed meanwhile
    const timer = window.setInterval(() => { if (document.visibilityState !== "hidden") refreshProposals(); }, PROPOSALS_EVERY_MS);
    return () => { document.removeEventListener("visibilitychange", onShow); window.clearInterval(timer); };
  }, []);

  const box = useRef<HTMLElement>(null);
  useSlidingMark(box, '.ribbon-item[aria-current="page"]');

  const go = async (href: string) => { if (await mayLeave()) navigate(href); };
  /**
   * A plain click goes through the page's guard; a click for a new tab or window is the browser's. On the area
   * already open it shows or hides the page's side column, when the page has one.
   */
  const follow = (href: string, to?: Area) => (e: MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (to && to === area && togglePageSide()) return;
    void go(href);
  };
  // `shown`: a shorter name for the narrow column (English's "Docs"); the link is still called by its whole name
  const place = (to: Area, href: string, label: string, icon: ReactNode, badge?: number | null, shown = label, counted: "nav.unread" | "nav.waiting" = "nav.unread") => (
    <a href={href} className="ribbon-item" data-area={to} aria-current={area === to ? "page" : undefined}
      aria-label={badge ? t(counted, { label, n: badge }) : shown !== label ? label : undefined} onClick={follow(href, to)}
      // on the area open, it shows or hides the page's side column
      aria-expanded={area === to && sideShown !== null ? sideShown : undefined}
      title={area === to && sideShown !== null ? (sideShown ? t("nav.hideSide") : t("nav.showSide")) : undefined}>
      {icon}<span className="ribbon-label">{shown}</span>
      {!!badge && <span className="ribbon-badge" aria-hidden="true">{badge > 99 ? "99+" : badge}</span>}
    </a>
  );

  return (
    <nav ref={box} className="app-ribbon" aria-label={t("nav.ribbon")}>
      {/* the home page is the inbox; the areas are the items below */}
      <a href="/inbox" className="ribbon-logo" aria-label={t("nav.homeLabel")} title={t("nav.home")}
        onClick={follow("/inbox")}><Logo size={32} /></a>
      {__TRIAL__ && <span className="ribbon-trial" title={t("nav.trialHint")}>{t("nav.trial")}</span>}
      {/* in the order of a phone's tab bar (AppTabBar) */}
      {place("inbox", "/inbox", t("nav.inbox"), <InboxIcon />, unread)}
      {place("read", "/read", t("nav.docs"), <DocsIcon />, null, t("nav.docsShort"))}
      {place("books", "/books", t("nav.books"), <BooksIcon />)}
      {place("spaces", "/spaces", t("nav.spaces"), <SpacesIcon />)}
      {place("cards", "/cards", t("nav.cards"), <CardsIcon />)}
      {/* the search box, over this page (a canvas's own, which can add to it) */}
      <button type="button" className="ribbon-item" data-area="search" aria-haspopup="dialog" onClick={() => openSearch()}>
        <SearchIcon /><span className="ribbon-label">{t("nav.search")}</span>
      </button>
      {/* what waits for the owner's yes: there only while something does (or its page is open) */}
      {(proposals > 0 || area === "proposals") && place("proposals", "/proposals", t("nav.proposals"), <ProposalsIcon />, proposals, t("nav.proposals"), "nav.waiting")}
      <div className="ribbon-end">
        {/* 設定, with the dot of where the changes are; 帳號 and 同步與備份 are in it */}
        <SyncLight placement="ribbon" />
      </div>
    </nav>
  );
}
