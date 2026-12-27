import { useRef, type MouseEvent, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { areaOf, type Area } from "./areas";
import { BooksIcon, CardsIcon, InboxIcon, DocsIcon, SpacesIcon } from "./icons";
import { useUnread } from "./unread";
import { useTabsShrink } from "./tabs-shrink";
import { useSlidingMark } from "../ui/sliding-mark";
import { t } from "../i18n";

/**
 * The owner's areas along the bottom of a phone, where the ribbon is hidden (styles.css), in the order they are used:
 * 收件匣 with what waits there, 文件 (what the owner writes and keeps; no count), 書庫, 白板, 卡片 (every card). A
 * capsule floating over the page (2026-12-12): only the area open shows its name, the others their icon (the name is
 * still read out); 問 AI's button sits at its right (AskLauncher), and 搜尋 is in the header (SiteHeader). Not on a
 * canvas or in an open book, which keep the whole screen (shellOf). Scrolling down shrinks it to the area open,
 * scrolling up (or a tap on it) makes it whole again (tabs-shrink).
 */
export function AppTabBar() {
  const [path] = useLocation();
  const area = areaOf(path);
  const unread = useUnread();
  const [shrunk, setShrunk] = useTabsShrink(path);
  // only a page in one of the areas has something to shrink to
  const box = useRef<HTMLElement>(null);
  useSlidingMark(box, '.tab-item[aria-current="page"]');
  const small = shrunk && area !== null;
  // shrunk, the area open makes the bar whole again rather than leading where it already is
  const grow = (e: MouseEvent) => { if (small) { e.preventDefault(); setShrunk(false); } };
  const tab = (to: Area, href: string, label: string, icon: ReactNode, badge?: number | null) => (
    <Link href={href} className="tab-item" aria-current={area === to ? "page" : undefined}
      aria-label={badge ? t("nav.unread", { label, n: badge }) : undefined} onClick={area === to ? grow : undefined}>
      {icon}<span className="tab-label">{label}</span>
      {!!badge && <span className="ribbon-badge" aria-hidden="true">{badge > 99 ? "99+" : badge}</span>}
    </Link>
  );
  return (
    <nav ref={box} className={`app-tabs${small ? " small" : ""}`} aria-label={t("nav.tabBar")}>
      {tab("inbox", "/inbox", t("nav.inbox"), <InboxIcon />, unread)}
      {tab("read", "/read", t("nav.docs"), <DocsIcon />)}
      {tab("books", "/books", t("nav.books"), <BooksIcon />)}
      {tab("spaces", "/spaces", t("nav.spaces"), <SpacesIcon />)}
      {tab("cards", "/cards", t("nav.cards"), <CardsIcon />)}
    </nav>
  );
}
