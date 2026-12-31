import { Suspense, useEffect, useLayoutEffect, useState } from "react";
import { Redirect, Route, Router, Switch, useLocation } from "wouter";
import { AuthProvider, useAuth } from "./auth/auth";
import { LoginPage } from "./pages/LoginPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { OfflinePage } from "./pages/OfflinePage";
import { SpacesPage } from "./pages/SpacesPage";
import { SpaceRoute } from "./pages/SpaceRoute";
import { VisitorLanding } from "./pages/VisitorLanding";
import "./styles.css";
import { lazyWithReload } from "./lazy-with-reload";
import { LoadErrorBoundary } from "./LoadErrorBoundary";
import { AppRibbon } from "./shell/AppRibbon";
import { AppTabBar } from "./shell/AppTabBar";
import { SiteSearch } from "./shell/SiteSearch";
import { openSearch } from "./shell/search-event";
import { onPaper, shellOf } from "./shell/areas";
import { Loading } from "./ui/Loading";
import { TrialDataOld, TrialNotStarted } from "./trial/TrialPages";
import { TrialUpdate } from "./trial/update";
import { EmbedBoard } from "./embed/EmbedBoard";
import { EMBED_PREFIX } from "./embed/embed-messages";
import { AskLauncher } from "./shell/AskLauncher";
import { preloadWhenIdle } from "./shell/preload";
import { Places } from "./shell/places";
import { setPrepare, useSiteLocation } from "./shell/site-location";
import { preparePage } from "./shell/prepare";
import { InboxArticleLoading } from "./reader/InboxArticleLoading";
import { Shortcuts } from "./shell/ShortcutListener";
import { openAsk } from "./shell/ask-launch";
import { ConfirmHost } from "./ui/confirm";
import { SiteOnlyDialog } from "./trial/TrialPages";

// Excalidraw is large; the space list should not wait for it
// the reading area has its own editor and panels; nobody opening a space should wait for them
const ReaderPage = lazyWithReload(() => import("./reader/ReaderPage").then((m) => ({ default: m.ReaderPage })));
const InboxPage = lazyWithReload(() => import("./reader/InboxPage").then((m) => ({ default: m.InboxPage })));
// an article still in the inbox, read alone: none of 文件's editor, side column or space panel
const InboxArticle = lazyWithReload(() => import("./reader/InboxArticle").then((m) => ({ default: m.InboxArticle })));
// the 書庫 never makes the rest of the site wait; pdf.js loads later still, only to read a book
// the settings page reads the EPUB look, which the home page, a canvas and a visitor never need
const SettingsPage = lazyWithReload(() => import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const CardsPage = lazyWithReload(() => import("./cards/CardsPage").then((m) => ({ default: m.CardsPage })));
const BooksPage = lazyWithReload(() => import("./books/BooksPage").then((m) => ({ default: m.BooksPage })));
const BookPage = lazyWithReload(() => import("./books/BookPage").then((m) => ({ default: m.BookPage })));
const EbookReaderPage = lazyWithReload(() => import("./books/EbookReader").then((m) => ({ default: m.EbookReaderPage })));
// the Claude connector's authorization page, opened only when Claude is being connected
const AuthorizePage = lazyWithReload(() => import("./pages/AuthorizePage").then((m) => ({ default: m.AuthorizePage })));
// the privacy policy, for Google's consent screen and whoever is about to sign in
const PrivacyPage = lazyWithReload(() => import("./pages/PrivacyPage").then((m) => ({ default: m.PrivacyPage })));
// the licenses of what the site is built from: a long list, downloaded on its page alone
const LicensesPage = lazyWithReload(() => import("./pages/LicensesPage").then((m) => ({ default: m.LicensesPage })));
const ProposalsPage = lazyWithReload(() => import("./pages/ProposalsPage").then((m) => ({ default: m.ProposalsPage })));
/** the page at an address, whose code comes on its own */
const pageAt = (path: string) => (path.startsWith("/inbox/read/") ? InboxArticle : path === "/inbox" || path.startsWith("/inbox/") ? InboxPage
  : path === "/read" || path.startsWith("/read/") ? ReaderPage : path === "/cards" ? CardsPage : path === "/books" ? BooksPage
  : path.startsWith("/books/listed/") ? BookPage : path.startsWith("/books/") ? EbookReaderPage : path.startsWith("/settings") ? SettingsPage
  : path === "/proposals" ? ProposalsPage : path === "/privacy" ? PrivacyPage : path === "/licenses" ? LicensesPage : null);
const loadingPage = <Loading />;

export default function App() {
  return (
    <Router hook={useSiteLocation}>
      <AuthProvider>
        <Shell />
      </AuthProvider>
    </Router>
  );
}

/** the owner's other pages, downloaded ahead one by one (not 問 AI, the boards' editors nor the e-book readers: big, and maybe never opened) */
const AHEAD = [InboxPage, InboxArticle, ReaderPage, BooksPage, CardsPage, SettingsPage];

/** the owner has the ribbon down the left of a wide screen, and the tab bar along the bottom of a phone (shellOf) */
function Shell() {
  const { owner, loading, offline, trial, dataOld } = useAuth();
  const [path] = useLocation();
  // the owner's alone: a visitor's page asks the server for nothing, going back to an address of the owner's included
  useLayoutEffect(() => {
    setPrepare(owner ? (to) => preparePage(to, pageAt(to)) : () => undefined);
    return () => setPrepare(() => undefined);
  }, [owner]);
  // not beside a board or a book: what is being worked on has the network and the processor to itself
  const ahead = owner && !/^\/(s|embed|books)\/./.test(path);
  useEffect(() => (ahead ? preloadWhenIdle(AHEAD) : undefined), [ahead]);
  // the trial is drawn only when its own Service Worker answers: never as somebody else's site
  if (__TRIAL__ && !loading && !trial) return <TrialNotStarted />;
  if (__TRIAL__ && dataOld) return <TrialDataOld />;
  // a board embedded in an article, in its frame: the board alone, read-only
  if (path.startsWith(EMBED_PREFIX)) return <div className="app embed-app"><EmbedBoard spaceId={decodeURIComponent(path.slice(EMBED_PREFIX.length))} /></div>;
  // not the visitor's landing: the owner may well be signed in
  if (offline) return <OfflinePage />;
  const { ribbon, tabs } = shellOf(owner, path);
  return (
    <div className={`app${ribbon ? " with-ribbon" : ""}${tabs ? " with-tabs" : ""}${onPaper(owner, path) ? " on-paper" : ""}`}>
      {ribbon && <AppRibbon />}
      {__TRIAL__ && <TrialUpdate />}
      <Pages />
      <Places />
      {tabs && <AppTabBar />}
      {owner && <SiteSearch />}
      {/* 問 AI: a floating button on every page of the owner's, and its dialog (the trial's says it is the site's) */}
      {ribbon && <AskLauncher />}
      {__TRIAL__ && <SiteOnlyDialog />}
      <ConfirmHost />
      {/* 全站快捷鍵: the owner's, wherever the ribbon is */}
      {ribbon && <Shortcuts />}
    </div>
  );
}

/** the owner starts in the inbox (白板 is /spaces); a visitor has the landing, and asks nothing of the server */
function HomePage() {
  const { owner, loading } = useAuth();
  if (loading) return loadingPage;
  return owner ? <Redirect to="/inbox" replace /> : <VisitorLanding />;
}

/**
 * 搜尋 was a page of its own until 2026-12-03: its address (a link kept, a result that is a search) opens the search
 * box with its words, over the home page. The owner's alone: a visitor has the landing, and asks nothing of the server.
 */
function SearchRoute() {
  const { owner, loading } = useAuth();
  if (loading) return loadingPage;
  return owner ? <SearchBox /> : <VisitorLanding />;
}

function SearchBox() {
  const [q] = useState(() => new URLSearchParams(window.location.search).get("q") ?? undefined);
  useEffect(() => openSearch(q), [q]);
  return <Redirect to="/" replace />;
}

/** the reading area is the owner's alone: a visitor has the landing, and asks nothing of the server */
function ReadPage({ params }: { params: { articleId?: string } }) {
  const { owner, loading } = useAuth();
  if (loading) return loadingPage;
  if (!owner) return <VisitorLanding />;
  return <ReaderPage params={params} />;
}

/**
 * 問 AI was a page until 2026-12-03, and is a dialog over any page now: its old address opens the dialog (at the
 * question it named) over the inbox. A visitor has the landing, and asks nothing of the server.
 */
function AskRoute({ params }: { params: { threadId?: string } }) {
  const { owner, loading } = useAuth();
  useEffect(() => { if (owner) openAsk(params.threadId ? decodeURIComponent(params.threadId) : undefined); }, [owner, params.threadId]);
  if (loading) return loadingPage;
  if (!owner) return <VisitorLanding />;
  return <Redirect to="/inbox" replace />;
}

/** 提議 is the owner's alone: a visitor has the landing, and asks nothing of the server */
function ProposalsRoute() {
  const { owner, loading } = useAuth();
  if (loading) return loadingPage;
  if (!owner) return <VisitorLanding />;
  return <Suspense fallback={loadingPage}><ProposalsPage /></Suspense>;
}

/** a board is the owner's alone: a visitor has the landing, and asks nothing of the server */
function BoardPage({ params }: { params: { spaceId: string } }) {
  const { owner, loading } = useAuth();
  if (loading) return loadingPage;
  if (!owner) return <VisitorLanding />;
  return <SpaceRoute params={params} />;
}

function Pages() {
  return (
    <Switch>
      <Route path="/" component={HomePage} />
      <Route path="/spaces" component={SpacesPage} />
      {/* the trial has nobody to sign in: whoever has the browser owns what is in it */}
      <Route path="/login">{__TRIAL__ ? <Redirect to="/" replace /> : <LoginPage />}</Route>
      <Route path="/oauth/authorize">
        <LoadErrorBoundary>
          <Suspense fallback={loadingPage}><AuthorizePage /></Suspense>
        </LoadErrorBoundary>
      </Route>
      <Route path="/search" component={SearchRoute} />
      <Route path="/settings/:part?">
        {(params) => <LoadErrorBoundary><Suspense fallback={loadingPage}><SettingsPage part={params.part} /></Suspense></LoadErrorBoundary>}
      </Route>
      {/* 帳號 and 同步與備份 were pages of their own until 2026-11-18 */}
      <Route path="/account"><Redirect to={`/settings/account${typeof location === "undefined" ? "" : location.search}`} replace /></Route>
      <Route path="/privacy">
        <LoadErrorBoundary><Suspense fallback={loadingPage}><PrivacyPage /></Suspense></LoadErrorBoundary>
      </Route>
      <Route path="/licenses">
        <LoadErrorBoundary><Suspense fallback={loadingPage}><LicensesPage /></Suspense></LoadErrorBoundary>
      </Route>
      <Route path="/sync"><Redirect to="/settings/backup" replace /></Route>
      {/* the inbox was once in the reading area */}
      <Route path="/read/inbox"><Redirect to="/inbox" replace /></Route>
      <Route path="/inbox/read/:id">
        {(params) => (
          <LoadErrorBoundary>
            {/* read beside the inbox's side column (2026-11-25) */}
            <Suspense fallback={loadingPage}>
              <InboxPage reading={<Suspense fallback={<InboxArticleLoading />}><InboxArticle articleId={decodeURIComponent(params.id)} /></Suspense>} />
            </Suspense>
          </LoadErrorBoundary>
        )}
      </Route>
      {/* what was sent in (存網址: the clipper, the CLI, the connector), or sent in under a name */}
      <Route path="/inbox/saved/:source?">
        {(params) => (
          <LoadErrorBoundary>
            <Suspense fallback={loadingPage}><InboxPage source={params.source ? decodeURIComponent(params.source) : null} /></Suspense>
          </LoadErrorBoundary>
        )}
      </Route>
      <Route path="/inbox/:feedId?">
        {(params) => (
          <LoadErrorBoundary>
            <Suspense fallback={loadingPage}><InboxPage params={params} /></Suspense>
          </LoadErrorBoundary>
        )}
      </Route>
      {/* the trial has no AI */}
      {__TRIAL__ && <Route path="/ask/:rest*"><NotFoundPage /></Route>}
      <Route path="/ask/:threadId?">
        {(params) => <LoadErrorBoundary><AskRoute params={params} /></LoadErrorBoundary>}
      </Route>
      {/* the trial has no AI and no connector */}
      {__TRIAL__ && <Route path="/proposals"><NotFoundPage /></Route>}
      <Route path="/proposals"><LoadErrorBoundary><ProposalsRoute /></LoadErrorBoundary></Route>
      <Route path="/cards">
        <LoadErrorBoundary>
          <Suspense fallback={loadingPage}><CardsPage /></Suspense>
        </LoadErrorBoundary>
      </Route>
      {/* the trial has no 書庫 */}
      <Route path="/books">
        <LoadErrorBoundary>
          <Suspense fallback={loadingPage}><BooksPage /></Suspense>
        </LoadErrorBoundary>
      </Route>
      <Route path="/books/listed/:id">
        {(params) => (
          <LoadErrorBoundary>
            <Suspense fallback={loadingPage}><BookPage params={params} /></Suspense>
          </LoadErrorBoundary>
        )}
      </Route>
      <Route path="/books/:bookId">
        {(params) => (
          <LoadErrorBoundary>
            <Suspense fallback={loadingPage}><EbookReaderPage params={params} /></Suspense>
          </LoadErrorBoundary>
        )}
      </Route>
      <Route path="/read/:articleId?">
        {(params) => (
          <LoadErrorBoundary>
            <Suspense fallback={loadingPage}><ReadPage params={params} /></Suspense>
          </LoadErrorBoundary>
        )}
      </Route>
      <Route path="/s/:spaceId">
        {(params) => (
          <LoadErrorBoundary>
            <BoardPage params={params} />
          </LoadErrorBoundary>
        )}
      </Route>
      <Route><NotFoundPage /></Route>
    </Switch>
  );
}
