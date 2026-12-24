import { useState } from "react";
import { Link } from "wouter";
import { aiModelName, briefBlocks, type ArticleRecord, type BriefFailure, type BriefProgress, type BriefSections } from "@think/shared";
import { reloadPage, SITE_UPDATED } from "../api/site-updated";
import { SparkleIcon } from "../ai/SparkleIcon";
import { formatTime } from "../i18n/format";
import { t } from "../i18n";
import { briefFailureText } from "./failure-text";
import type { BriefStartResult } from "./use-brief";
import { showGists, useGistsShown } from "./gist-toggle";

const whenOf = (at: number) => formatTime(at, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** a brief's text: its lines, and its "- " lines as a list (plain text: nothing else is read) */
function BriefText({ text }: { text: string }) {
  return (
    <div className="brief-text">
      {briefBlocks(text).map((b, i) => b.kind === "list"
        ? <ul key={i}>{b.items.map((item, j) => <li key={j}>{item}</li>)}</ul>
        : <p key={i}>{b.text}</p>)}
    </div>
  );
}

/** goes to the part a gist is of, where the article has it */
function goToGist(i: number) {
  document.querySelector<HTMLElement>(`.article-body [data-gist-start="${i}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
}

/** 逐段大意 shown or not (on this device), beside AI 簡介 or the summary */
function GistToggle() {
  const shown = useGistsShown();
  return (
    <label className="gist-toggle">
      <input type="checkbox" checked={shown} onChange={(e) => showGists(e.target.checked)} />{t("brief.gists")}
    </label>
  );
}

/** the parts' headings (a transcript's with when they start), each going to its part */
function GistList({ sections, open = false }: { sections: BriefSections; open?: boolean }) {
  const shown = useGistsShown();
  if (!shown) return null;
  return (
    <details className="gist-list" open={open}>
      <summary>{t("brief.gistsN", { n: sections.sections.length })}</summary>
      <ol>
        {sections.sections.map((g, i) => (
          <li key={i}>
            <button type="button" className="gist-list-item" onClick={() => goToGist(i)}>
              {g.at && <span className="gist-at">{g.at}</span>}<span>{g.title}</span>
            </button>
          </li>
        ))}
      </ol>
    </details>
  );
}

const gistFailure = (reason: BriefFailure) => reason === "invalid_key" ? t("brief.gistsFailedKey")
  : reason === "rate_limited" ? t("brief.gistsFailedRate") : t("brief.gistsFailed");

/**
 * AI 簡介 over an inbox article (docs/superpowers/specs/2026-12-03-inbox-ai-brief-design.md): the brief kept (its model
 * and when, 複製, 重新產生), one being written (as far as it got, 停止), or why one was not.
 */
export function ArticleBrief({ article, progress, problem, onStart, onStartSections, onCancel, onDismiss }: {
  article: ArticleRecord;
  progress: BriefProgress | null;
  /** why the last AI 簡介 did not start */
  problem: Exclude<BriefStartResult, "started"> | null;
  onStart(): void;
  /** only 逐段大意 again (after they failed) */
  onStartSections(): void;
  onCancel(): void;
  onDismiss(): void;
}) {
  const [copied, setCopied] = useState(false);
  if (problem) {
    return (
      <div className="notice warn brief-problem" role="alert">
        {problem === "no_api_key"
          ? <span>{t("brief.noKey")}</span>
          : problem === "site_updated" ? <span>{SITE_UPDATED}</span>
          : <span>{t("brief.startFailed")}</span>}
        {problem === "no_api_key" && <Link href="/settings/ai" className="button-link sm">{t("reader.toSettings")}</Link>}
        {problem === "site_updated" && <button type="button" className="sm" onClick={reloadPage}>{t("reader.refresh")}</button>}
        <button type="button" className="sm ghost" onClick={onDismiss}>{t("ui.close")}</button>
      </div>
    );
  }
  // only 逐段大意 being written again: the brief kept is shown, with a line saying so
  const gistsOnly = !!progress && progress.state !== "idle" && !!progress.sections;
  if (!gistsOnly && (progress?.state === "queued" || progress?.state === "running")) {
    const text = progress.state === "running" ? progress.text : "";
    return (
      <section className="brief writing" aria-label={t("brief.name")} aria-busy="true">
        <div className="brief-head">
          <SparkleIcon />{t("brief.name")}
          <span className="brief-who" role="status">{progress.state === "queued" ? t("brief.queued") : t("brief.writing")}</span>
          <span className="brief-tools"><button type="button" className="sm ghost" onClick={onCancel}>{t("ai.stop")}</button></span>
        </div>
        {text.trim() ? <BriefText text={text} /> : <div className="brief-text" aria-hidden="true"><div className="brief-wait" /><div className="brief-wait short" /></div>}
      </section>
    );
  }
  const failed = progress?.state === "failed" && !progress.sections ? progress : null;
  const gistsFailed = progress?.state === "failed" && progress.sections ? progress : null;
  const gists = article.briefSections;
  const brief = article.summary && article.brief ? article.brief : null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(article.summary ?? "");
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* not copied: nothing to say it was */ }
  };
  return (
    <>
      {failed && (
        <div className="notice warn brief-problem" role="alert">
          <span>{briefFailureText(failed.reason)}</span>
          {failed.reason === "invalid_key" && <Link href="/settings/ai" className="button-link sm">{t("reader.toSettings")}</Link>}
          <button type="button" className="sm" onClick={onStart}>{t("reader.retry")}</button>
        </div>
      )}
      {brief && (
        <section className="brief" aria-label={t("brief.name")}>
          <div className="brief-head">
            <SparkleIcon />{t("brief.name")}
            <span className="brief-who">{t("brief.who", { model: aiModelName(brief.model), time: whenOf(brief.at) })}</span>
            <span className="brief-tools">
              {gists && <GistToggle />}
              <button type="button" className="sm ghost" onClick={() => void copy()}>{copied ? t("brief.copied") : t("brief.copy")}</button>
              <button type="button" className="sm ghost" onClick={onStart}>{t("brief.again")}</button>
            </span>
          </div>
          <BriefText text={article.summary!} />
          {brief.notesOnly && <p className="brief-note">{t("brief.notesOnly")}</p>}
          {article.updatedAt > brief.at && <p className="brief-note">{t("brief.stale")}</p>}
          {gistsOnly && (progress?.state === "running" || progress?.state === "queued") && (
            <p className="brief-note" role="status">{t("brief.gistsWriting")}
              <button type="button" className="sm ghost" onClick={onCancel}>{t("ai.stop")}</button></p>
          )}
          {gistsFailed && (
            <p className="brief-note gist-failed" role="alert">{gistFailure(gistsFailed.reason)}
              {gistsFailed.reason === "invalid_key" && <Link href="/settings/ai" className="button-link sm">{t("reader.toSettings")}</Link>}
              <button type="button" className="sm" onClick={onStartSections}>{t("reader.retry")}</button></p>
          )}
          {gists && <GistList sections={gists} open />}
        </section>
      )}
      {!brief && (article.summary || gists) && <ArticleSummary article={article} />}
    </>
  );
}

/**
 * An article's summary (摘要) over it in 文件: the one AI 簡介 wrote while it was in the inbox (labelled so, with the
 * day), or the owner's own (⋯「發佈日期與摘要…」).
 */
export function ArticleSummary({ article }: { article: ArticleRecord }) {
  const gists = article.briefSections;
  if (!article.summary && !gists) return null;
  const label = !article.summary ? t("brief.gists") : article.brief
    ? t("brief.summaryByAi", { day: formatTime(article.brief.at, { month: "numeric", day: "numeric" }) })
    : t("reader.summary");
  return (
    <section className="article-summary" aria-label={t("reader.summary")}>
      <div className="article-summary-head">
        <span className="article-summary-label">{label}</span>
        {gists && <GistToggle />}
      </div>
      {article.summary && <BriefText text={article.summary} />}
      {gists && <GistList sections={gists} />}
    </section>
  );
}
