import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useSeen } from "../shell/seen";
import { readByScrolling } from "./article-video";
import { takeKeyboardOpen } from "./keyboard-open";
import { Link, useLocation } from "wouter";
import { hasTranscript, INBOX_DAYS, type ArticleRecord, type ElementSummary } from "@think/shared";
import { api, ApiError } from "../api/client";
import { useAuth } from "../auth/auth";
import { openMention } from "../cards/mention-resolver";
import { summaryTarget, followTarget } from "../search/SearchResults";
import { refreshUnread } from "../shell/unread";
import { articleLeft } from "./inbox-left";
import { takeAhead } from "./read-ahead";
import { InboxArticleLoading } from "./InboxArticleLoading";
import { deviceStorage } from "../ui/device-storage";
import { Loading } from "../ui/Loading";
import { useTitle } from "../ui/title";
import { readArticleSize } from "./article-look";
import { ArticleBrief } from "./ArticleBrief";
import { ArticleView } from "./ArticleView";
import { KeptInstead } from "../offline/KeptInstead";
import { HtmlArticleView } from "./HtmlArticleView";
import { ExternalIcon, SkipIcon, TranscriptIcon, TranslateIcon } from "./icons";
import { BACK } from "../shell/places";
import { useInboxBack } from "./inbox-back";
import { KeepMenu } from "./KeepMenu";
import { useShortcuts } from "../shell/shortcuts";
import { readFailure } from "./read-failure";
import { TranscriptionBar } from "./TranscriptionBar";
import { TranslationBar } from "./TranslationBar";
import { offersTranslation, waitsForTranscript } from "./translation-offer";
import { beforeTranslating, useArticleTranslation, type StartResult } from "./use-translation";
import { useArticleTranscription, type TranscribeStartResult } from "./use-transcription";
import { useArticleBrief, type BriefStartResult } from "./use-brief";
import { SparkleIcon } from "../ai/SparkleIcon";
import { t } from "../i18n";
import { showSiteOnly } from "../trial/site-only";

/**
 * Keeps the top bar's height on the page (`--inbox-top-h`), so that a YouTube video that stays at the top as its
 * transcript is read stays just under the bar rather than under it (the bar wraps on a narrow page).
 */
function measureTop(bar: HTMLDivElement | null) {
  const page = bar?.closest<HTMLElement>(".reader-main");
  if (!bar || !page || typeof ResizeObserver === "undefined") return;
  const watch = new ResizeObserver(() => page.style.setProperty("--inbox-top-h", `${bar.offsetHeight}px`));
  watch.observe(bar);
  return () => { watch.disconnect(); page.style.removeProperty("--inbox-top-h"); };
}

type Load = { state: "loading" } | { state: "missing" } | { state: "error"; offline: boolean } | { state: "ready"; article: ArticleRecord };

const DAY_MS = 86_400_000;
/** whole days until it leaves the inbox, unless it is kept in 文件 */
const articleDaysLeft = (since: number, now: number) => Math.max(0, Math.ceil((since + INBOX_DAYS * DAY_MS - now) / DAY_MS));

/**
 * An article still in the inbox, read there (/inbox/read/<id>): the article alone, its video or audio playable, a
 * podcast's transcript made when asked. Nothing else of 文件 (editing, highlights, the side column,
 * a space beside it) until it is put in 文件 (放到文件); 略過 lets it go. Once kept, its address leads to 文件.
 */
export function InboxArticle({ articleId }: { articleId: string }) {
  const { owner, loading } = useAuth();
  if (loading) return <Loading />;
  if (!owner) {
    return <main className="page"><p>{t("reader.inboxOwnerOnly")}<Link href="/login" className="button-link sm">{t("ui.login")}</Link></p></main>;
  }
  return <HeldArticle key={articleId} articleId={articleId} />;
}

function HeldArticle({ articleId }: { articleId: string }) {
  const [, navigate] = useLocation();
  const back = useInboxBack();
  const [load, setLoad] = useState<Load>(() => {
    const article = takeAhead(articleId);
    return article ? { state: "ready", article } : { state: "loading" };
  });
  const came = useRef(load.state === "ready");
  // opened from the keyboard (the inbox's o): focus starts at the article's title, not on the page's <body>
  const ready = load.state === "ready";
  useEffect(() => {
    if (!ready || !takeKeyboardOpen()) return;
    document.querySelector<HTMLElement>(".inbox-article .article-title")?.focus({ preventScroll: true });
  }, [ready]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  const fetchArticle = useCallback((quietly: boolean) => {
    if (!quietly) setLoad({ state: "loading" });
    api.inboxArticle(articleId).then(
      (article) => { if (live.current) setLoad({ state: "ready", article }); },
      (err) => {
        if (!live.current) return;
        // kept in 文件 meanwhile (another tab, the CLI): read it there
        if (err instanceof ApiError && err.status === 404 && (err.body as { inDocs?: boolean } | undefined)?.inDocs) {
          navigate(`/read/${encodeURIComponent(articleId)}`, { replace: true });
          return;
        }
        if (!quietly) setLoad(err instanceof ApiError && err.status === 404 ? { state: "missing" } : { state: "error", offline: err instanceof ApiError && err.code === "network" });
      },
    );
  }, [articleId]);
  // (read already as it was pressed in the list)
  useEffect(() => { if (!came.current) fetchArticle(false); }, [fetchArticle]);

  const article = load.state === "ready" ? load.article : undefined;
  useSeen("article", article?.id, !article || readByScrolling(article));
  const [textSize] = useState(() => readArticleSize(deviceStorage()));
  useTitle(article ? t("reader.inboxTitle", { title: article.title }) : t("reader.inboxPageTitle"));

  // a podcast episode's transcript, made from its audio when asked
  const transcription = useArticleTranscription(article?.audioUrl && !__TRIAL__ ? article.id : undefined, () => fetchArticle(true));
  const [transcribeProblem, setTranscribeProblem] = useState<Exclude<TranscribeStartResult, "started"> | null>(null);
  const transcribing = transcription.progress?.state === "running" || transcription.progress?.state === "queued";
  const canTranscribe = !!article?.audioUrl && !hasTranscript(article.body) && !transcribing;
  const transcribe = async () => {
    // the trial shows the site's AI buttons, which say they are the site's (2026-12-19)
    if (__TRIAL__) return showSiteOnly("transcribe");
    setTranscribeProblem(null);
    const result = await transcription.start();
    if (result !== "started") setTranscribeProblem(result);
  };

  // its Chinese, which replaces it once done (and gives it thirty days again); the trial has no AI, an HTML article is only read
  const html = article?.format === "html";
  const translation = useArticleTranslation(__TRIAL__ || html ? undefined : article?.id, () => fetchArticle(true));
  const [translateProblem, setTranslateProblem] = useState<Exclude<StartResult, "started"> | null>(null);
  const translatingNow = translation.progress?.state === "running" || translation.progress?.state === "queued";
  // an episode is translated once its transcript is in (with it); translated already: again only once its text changed
  const offer = article && {
    audio: !!article.audioUrl, transcript: hasTranscript(article.body), translatedAt: article.translatedAt, updatedAt: article.updatedAt,
    failed: translation.progress?.state === "failed", transcriptFailed: transcription.progress?.state === "failed",
  };
  const canTranslate = !!offer && !html && !translatingNow && offersTranslation(offer);
  const transcribeFirst = !!offer && !html && !translatingNow && waitsForTranscript(offer);
  const translate = async () => {
    if (__TRIAL__) return showSiteOnly("translate");
    if (!article) return;
    setTranslateProblem(null);
    const asked = await beforeTranslating(article.body.length);
    if (asked === "cancelled") return;
    if (asked !== "go") { setTranslateProblem(asked); return; }
    const result = await translation.start();
    if (result !== "started") setTranslateProblem(result);
  };

  // AI 簡介: a brief to decide whether to read it, kept as its summary (and with it once kept in 文件); the trial's button says it is the site's
  const brief = useArticleBrief(__TRIAL__ ? undefined : article?.id, () => fetchArticle(true));
  const [briefProblem, setBriefProblem] = useState<Exclude<BriefStartResult, "started"> | null>(null);
  const canBrief = !!article && !brief.running && !(article.summary && article.brief);
  const writeBrief = async (opts: { sections?: boolean } = {}) => {
    if (__TRIAL__) return showSiteOnly("brief");
    setBriefProblem(null);
    const result = await brief.start(opts);
    if (result !== "started") setBriefProblem(result);
  };

  async function act(run: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await run();
    } catch (err) {
      if (live.current) setError(readFailure(err));
    } finally {
      if (live.current) setBusy(false);
    }
  }
  const keep = (folderId: string | null) => act(async () => {
    const kept = await api.keepInboxItem(articleId, folderId);
    articleLeft(articleId, "kept");
    refreshUnread();
    navigate(`/read/${encodeURIComponent(kept.article.id)}`, { replace: true });
  });
  const skip = () => act(async () => {
    await api.skipInboxItem(articleId);
    articleLeft(articleId, "skipped");
    refreshUnread();
    navigate(back, { state: BACK });
  });

  // 全站快捷鍵: what the buttons above the article do (the ones shown: a phone's are at the foot)
  const shownButton = (sel: string) => [...document.querySelectorAll<HTMLButtonElement>(`.inbox-article-actions ${sel}`)]
    .find((b) => b.getClientRects().length > 0 && !b.disabled);
  useShortcuts("help.inbox", [
    { key: "e", label: "help.inboxKeep", when: !!article, run: () => shownButton(".keep-menu .menu-button")?.click() },
    { key: "s", label: "help.inboxSkip", when: !!article, run: () => { if (!busy) void skip(); } },
    { key: "t", label: "help.inboxTranslate", when: canTranslate, run: () => void translate() },
  ]);

  if (load.state === "loading") return <InboxArticleLoading />;
  if (load.state === "missing") {
    return (
      <main className="page inbox-article-gone">
        <p>{t("reader.inboxGone", { days: INBOX_DAYS })}</p>
        <Link href={back} state={BACK} className="button-link">{t("reader.backToInbox")}</Link>
      </main>
    );
  }
  if (load.state === "error" || !article) {
    return (
      <KeptInstead id={articleId} offline={load.state === "error" && load.offline} onBack={() => fetchArticle(false)} page={(kept) => (
        <InboxPaper textSize={textSize}>
          <div className="inbox-article-top"><Link href={back} state={BACK} className="inbox-article-back" aria-label={t("reader.backToInbox")}>{t("reader.inboxBack")}</Link></div>
          {kept}
        </InboxPaper>
      )}><p className="page error">{t("reader.loadFailed")}</p></KeptInstead>
    );
  }

  const openSummary = (s: ElementSummary | undefined) => {
    if (s?.status === "ok") followTarget(summaryTarget(s), navigate);
  };
  const lead = __TRIAL__ ? null : (
    <ArticleBrief article={article} progress={brief.progress} problem={briefProblem} onStart={() => void writeBrief()}
      onStartSections={() => void writeBrief({ sections: true })}
      onCancel={() => void brief.cancel()} onDismiss={() => setBriefProblem(null)} />
  );
  const left = article.inboxSince !== undefined ? articleDaysLeft(article.inboxSince, Date.now()) : INBOX_DAYS;
  const actions = (where: string) => (
    <div className={`inbox-article-actions ${where}`}>
      {where === "top" && canBrief && (
        <button type="button" className="brief-button bar-tool" onClick={() => void writeBrief()}><SparkleIcon /><span>{t("brief.button")}</span></button>
      )}
      {where === "top" && canTranslate && (
        <button type="button" className="bar-tool" onClick={() => void translate()}><TranslateIcon /><span>{t("reader.translate")}</span></button>
      )}
      {where === "top" && canTranscribe && transcription.progress?.state !== "failed" && (
        <button type="button" className="bar-tool" {...(transcribeFirst ? { title: t("reader.transcribeBeforeTranslating") } : {})}
          onClick={() => void transcribe()}><TranscriptIcon /><span>{t("reader.transcribe")}</span></button>
      )}
      {/* a phone's bar: the two quiet ones (icon over a word) left of the one main button, which takes the rest */}
      {where === "top" && (
        <button type="button" className="bar-tool skip-tool" disabled={busy} onClick={() => void skip()}><SkipIcon /><span>{t("reader.skip")}</span></button>
      )}
      <KeepMenu disabled={busy} onKeep={(folderId) => void keep(folderId)} />
      {where === "end" && <button type="button" disabled={busy} onClick={() => void skip()}>{t("reader.skip")}</button>}
    </div>
  );
  return (
    <InboxPaper textSize={textSize}>
      <div className="inbox-article-top" ref={measureTop}>
        <Link href={back} state={BACK} className="inbox-article-back" aria-label={t("reader.backToInbox")}>{t("reader.inboxBack")}</Link>
        {article.inboxSource && <span className="inbox-article-from muted">{article.inboxSource}</span>}
        {actions("top")}
        {article.sourceUrl && (
          <a className="inbox-original" href={article.sourceUrl} target="_blank" rel="noreferrer noopener" title={t("reader.openOriginalTab")}
            aria-label={t("reader.openOriginalTab")}><ExternalIcon /></a>
        )}
      </div>
      <p className={left <= 3 ? "inbox-article-note soon" : "inbox-article-note"} role="note">
        {t("reader.inboxLeft", { days: left })}
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      <TranslationBar progress={translation.progress} problem={translateProblem}
        {...(canTranslate ? { onTranslate: () => void translate() } : {})} onCancel={() => void translation.cancel()}
        onDismiss={() => setTranslateProblem(null)} />
      {article.audioUrl && (
        <TranscriptionBar progress={transcription.progress} problem={transcribeProblem}
          onTranscribe={() => void transcribe()} onCancel={() => void transcription.cancel()}
          onDismiss={() => setTranscribeProblem(null)} />
      )}
      {article.format === "html" ? <>{lead}<HtmlArticleView key={article.id} article={article} keepAs="inbox" /></> : (
        <ArticleView key={article.id} article={article} inbox keepAs="inbox" lead={lead} onMention={(id) => openMention(id, openSummary)} />
      )}
      <div className="inbox-article-end">
        <p className="muted">{t("reader.doneReading")}</p>
        {actions("end")}
      </div>
    </InboxPaper>
  );
}

function InboxPaper({ textSize, children }: { textSize: number; children: ReactNode }) {
  return (
    <div className="reader-page inbox-article">
      <div className="reader-paper">
        <main className="reader-main" style={{ "--article-scale": String(textSize / 100) } as CSSProperties}>{children}</main>
      </div>
    </div>
  );
}
