import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "../auth/auth";
import { SyncLight } from "../shell/SyncLight";
import { ProposalsIcon, SearchIcon } from "../shell/icons";
import { openSearch } from "../shell/search-event";
import { useProposals } from "../shell/proposals";
import { Logo } from "./Logo";
import { t } from "../i18n";

/** the way home: the landing for a visitor, the inbox for the owner */
export function Brand() {
  return <Link href="/" className="brand"><Logo /><span>Think Space</span></Link>;
}

/**
 * The top of a page where the ribbon is hidden (a phone; on a wide screen the owner has the ribbon and this is hidden):
 * for the owner one line, the page's name (the brand on the home page), what waits for a yes, 搜尋 and 設定 (the tab bar
 * leads to the areas); for a visitor the brand and 登入. (The search box is the site's: shell/SiteSearch.)
 */
export function SiteHeader({ title, children }: {
  /** the page's name, beside the logo; absent on the home page, which has the brand */
  title?: string;
  /** (unused since the search box is the site's, 2026-12-03) */
  search?: boolean; children?: ReactNode;
}) {
  const { owner } = useAuth();
  const [path] = useLocation();
  const proposals = useProposals()?.length ?? 0;
  return (
    <header className="site-header">
      {owner && title ? (
        <div className="header-name">
          <Link href="/inbox" className="header-home" aria-label={t("nav.homeLabel")}><Logo /></Link>
          <span className="header-title">{title}</span>
        </div>
      ) : <Brand />}
      <div className="header-end">
        {children}
        {owner
          ? <>
              {/* where the ribbon is hidden: what waits for the owner's yes, there only while something does */}
              {proposals > 0 && (
                <Link href="/proposals" className="header-icon header-proposals" aria-current={path === "/proposals" ? "page" : undefined}
                  aria-label={t("nav.waiting", { label: t("nav.proposals"), n: proposals })}>
                  <ProposalsIcon /><span className="ribbon-badge" aria-hidden="true">{proposals > 99 ? "99+" : proposals}</span>
                </Link>
              )}
              {/* 搜尋: the site's search box, over the page (on a phone's tab bar until 2026-12-12) */}
              <button type="button" className="header-icon header-search" aria-label={t("nav.search")} title={t("nav.search")}
                aria-haspopup="dialog" onClick={() => openSearch()}><SearchIcon /></button>
              {/* 設定 (帳號 and 同步與備份 are in it), with the dot of where the changes are */}
              <SyncLight placement="header" />
            </>
          : <Link href="/login">{t("ui.login")}</Link>}
      </div>
    </header>
  );
}
