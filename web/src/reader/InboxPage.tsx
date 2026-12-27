import { useEffect, type ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useAuth } from "../auth/auth";
import { SiteHeader } from "../pages/SiteHeader";
import { articleHref } from "../search/SearchResults";
import { usePageSide } from "../shell/side";
import { SideDivider } from "../shell/SideDivider";
import { refreshUnread } from "../shell/unread";
import { openedFrom } from "./inbox-back";
import { inboxArticleHref, inboxHref, InboxView, inboxShowOf, sourceHref } from "./InboxView";
import { Loading } from "../ui/Loading";
import { t } from "../i18n";
import { TrialBanner } from "../trial/TrialPages";

/** the inbox, an area of its own (/inbox, one subscription at /inbox/<id>, what was sent in at /inbox/saved[/<name>], what was skipped or kept at ?show=); the owner's alone, like the reading area */
export function InboxPage({ params, source, reading }: { params?: { feedId?: string }; source?: string | null; reading?: ReactNode }) {
  const { owner, loading } = useAuth();
  if (loading) return <Loading />;
  if (!owner) {
    return (
      <>
        <SiteHeader title={t("reader.inbox")} />
        <main className="page"><p>{t("reader.inboxOwnerOnly")}<Link href="/login" className="button-link sm">{t("ui.login")}</Link></p></main>
      </>
    );
  }
  return <Inbox feedId={params?.feedId} {...(source !== undefined ? { source } : {})} reading={reading} />;
}

function Inbox({ feedId, source, reading }: { feedId?: string; source?: string | null; reading?: ReactNode }) {
  const [, navigate] = useLocation();
  const show = inboxShowOf(useSearch());
  useEffect(() => {
    document.title = t("reader.inboxPageTitle");
    return () => { document.title = "Think Space"; };
  }, []);

  // the subscriptions are the side column beside the ribbon
  const side = usePageSide();
  // picked over the page: the column closes and the keyboard goes on from the subscription's heading
  const picked = () => {
    if (!side.open) return;
    side.close();
    document.querySelector<HTMLElement>(".inbox-head h1")?.focus();
  };
  // the list shown: an article read from it leads back to it
  const list = source !== undefined ? sourceHref(source, show) : inboxHref(feedId, show);
  const view = (
    <InboxView feedId={feedId} {...(source !== undefined ? { source } : {})} {...(show ? { show } : {})} onPicked={picked}
      side={{ open: side.open, toggle: side.toggle, dismiss: side.dismiss }}
      onOpenArticle={(id) => navigate(articleHref(id))} onRead={(id) => navigate(inboxArticleHref(id), { state: openedFrom(list) })}
      onChanged={refreshUnread} {...(reading ? { reading } : {})} />
  );
  // an article read in the inbox: beside the same side column, scrolling inside itself as the reading area does. One
  // structure for both, so that the side column and the lists stay as an article opens and closes
  return (
    <div className={`inbox-page${reading ? " inbox-reading" : ""} ${side.className}`}>
      {!reading && <SiteHeader title={t("reader.inbox")} />}
      {side.open && <div className="side-backdrop" aria-hidden="true" onClick={side.dismiss} />}
      <SideDivider label={t("reader.resizeFeeds")} />
      {/* the article read has a <main> of its own */}
      <div className={reading ? "inbox-read" : "page-main"} role={reading ? undefined : "main"}>
        {/* the trial starts here (the home page is the inbox): what the trial is, as above the boards */}
        {__TRIAL__ && !reading && <TrialBanner />}
        {!reading && (
          <div className="inbox-toggle-row">
            <button type="button" className="side-toggle" aria-expanded={side.open} onClick={side.toggle}>{t("reader.allFeeds")}</button>
          </div>
        )}
        {view}
      </div>
    </div>
  );
}
