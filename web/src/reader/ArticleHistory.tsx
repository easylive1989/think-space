import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ArticleRecord, ArticleVersion, ArticleVersionItem } from "@think/shared";
import { api, ApiError } from "../api/client";
import { mentionIds, renderMarkdown } from "../cards/markdown";
import { summaryView } from "../cards/mention-view";
import { mentionResolver, useMentionSummaries } from "../cards/mention-resolver";
import { changedWords, reviewOf, type ReviewPlace } from "../ai/proposal-review";
import { rangesOf } from "../ai/diff-ranges";
import { formatTime } from "../i18n/format";
import { t } from "../i18n";
import { useMedia } from "../ui/use-media";
import { Loading } from "../ui/Loading";
import { READER_PHONE } from "./ArticleTop";
import { OldMediaTools } from "./OldMediaTools";
import { Segmented } from "../ui/Segmented";
import { useLeaving } from "../ui/leaving";

const DEL_LAYER = "think-diff-del";
const INS_LAYER = "think-diff-ins";
const DAY = 24 * 3600_000;

const startOfDay = (at: number) => { const d = new Date(at); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** 今天, 昨天, or the date */
function dayName(at: number, now: number): string {
  const today = startOfDay(now);
  if (at >= today) return t("history.today");
  if (at >= today - DAY) return t("history.yesterday");
  return formatTime(at, { month: "long", day: "numeric", ...(new Date(at).getFullYear() !== new Date(now).getFullYear() ? { year: "numeric" } : {}) });
}
/** when a version's words were written: 今天 14:03, 12月1日 09:05 */
function versionTime(at: number, now = Date.now()): string {
  return `${dayName(at, now)} ${formatTime(at, { hour: "2-digit", minute: "2-digit", hour12: false })}`;
}

const CAUSE = { ai: "history.causeAi", restore: "history.causeRestore", other: "history.causeOther" } as const;

/**
 * 文章的版本歷史 (docs/superpowers/specs/2026-12-05-article-history-design.md): the article's past versions beside the
 * one picked, drawn against the article now as AI 生成's proposals are (from that version to now: what went away is
 * struck through, what came since is marked), or as it read then; and one restored, asked first in a modal <dialog>.
 * On a phone the list is a page of its own, and a version another.
 */
export default function ArticleHistory({ article, hasDraft, onClose, onRestored }: {
  article: ArticleRecord;
  /** words not saved to the server yet: said before a restore */
  hasDraft: boolean;
  onClose(): void;
  onRestored(article: ArticleRecord, label: string): void;
}) {
  const phone = useMedia(READER_PHONE);
  const [versions, setVersions] = useState<ArticleVersionItem[] | null | "error">(null);
  const [picked, setPicked] = useState<string | null>(null);
  /** a phone shows the list, or one version */
  const [onList, setOnList] = useState(true);
  const [version, setVersion] = useState<ArticleVersion | null>(null);
  const [plain, setPlain] = useState(false);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api.articleVersions(article.id).then((list) => {
      if (!live) return;
      setVersions(list);
      setPicked((p) => p ?? list[0]?.id ?? "now");
    }, () => live && setVersions("error"));
    return () => { live = false; };
  }, [article.id, article.version]);

  useEffect(() => {
    setVersion(null);
    if (!picked || picked === "now") return;
    let live = true;
    api.articleVersion(article.id, picked).then((v) => live && setVersion(v), () => live && setProblem(t("history.loadFailed")));
    return () => { live = false; };
  }, [article.id, picked]);

  const pick = (id: string) => { setPicked(id); setOnList(false); setProblem(null); };
  const list = Array.isArray(versions) ? versions : [];
  const item = list.find((v) => v.id === picked);
  const first = list.at(-1)?.id;

  const restore = async () => {
    if (!version) return;
    setBusy(true);
    try {
      const saved = await api.restoreArticleVersion(article.id, version.id, article.version);
      setAsking(false);
      onRestored(saved, versionTime(version.at));
    } catch (err) {
      setAsking(false);
      setProblem(err instanceof ApiError && err.status === 409 ? t("history.changedSince") : t("history.failed"));
    } finally {
      setBusy(false);
    }
  };

  const showList = !phone || onList;
  const showVersion = !phone || !onList;
  const now = Date.now();

  return (
    <div className="article-history" data-at={phone ? (onList ? "list" : "version") : "both"}>
      {showVersion && (
        <section className="history-main" aria-label={item ? versionTime(item.at, now) : t("history.current")}>
          <div className="history-bar">
            {phone && (
              <button type="button" className="icon-only" aria-label={t("history.backToList")} title={t("history.backToList")} onClick={() => setOnList(true)}>‹</button>
            )}
            <h2 className="history-name">
              {item ? versionTime(item.at, now) : t("history.current")}
              {item && <span className="muted"> {item.title}</span>}
            </h2>
            {item && (
              <Segmented role="tablist" aria-label={t("history.howToSee")}>
                <button type="button" role="tab" aria-selected={!plain} onClick={() => setPlain(false)}>{t("history.compare")}</button>
                <button type="button" role="tab" aria-selected={plain} onClick={() => setPlain(true)}>{t("history.plain")}</button>
              </Segmented>
            )}
            {item && !phone && <button type="button" className="sm primary" disabled={!version || busy} onClick={() => setAsking(true)}>{t("history.restore")}</button>}
          </div>
          {problem && <p className="notice danger" role="alert">{problem}</p>}
          {picked === "now" || (versions !== null && !item) ? (
            <CurrentView article={article} />
          ) : !version ? <Loading /> : plain ? (
            <PlainView version={version} />
          ) : (
            <DiffView version={version} article={article} />
          )}
          {item && phone && (
            <div className="history-phone-foot">
              <button type="button" className="lg primary" disabled={!version || busy} onClick={() => setAsking(true)}>{t("history.restore")}</button>
            </div>
          )}
        </section>
      )}
      {showList && (
        <aside className="history-list" aria-label={t("history.title")}>
          <div className="history-list-head">
            <h2>{t("history.title")}</h2>
            <button type="button" className="icon-only" aria-label={t("history.close")} title={t("history.close")} onClick={onClose}>✕</button>
          </div>
          {versions === null ? <Loading /> : versions === "error" ? <p className="error">{t("history.loadFailed")}</p> : (
            <nav className="history-items" aria-label={t("history.list")}>
              <button type="button" className="history-item" aria-current={picked === "now" && (!phone || !onList) ? "true" : undefined} onClick={() => pick("now")}>
                <strong>{t("history.current")}</strong>
                <span className="history-sub">{t("history.currentSub", { time: versionTime(article.updatedAt, now) })}</span>
              </button>
              {list.map((v, i) => {
                const day = dayName(v.at, now);
                const head = i === 0 || dayName(list[i - 1]!.at, now) !== day;
                const cause = v.cause === "edit" ? null : CAUSE[v.cause];
                return (
                  <div key={v.id} className="history-group">
                    {head && <div className="history-day">{day}</div>}
                    <button type="button" className="history-item" aria-current={picked === v.id && (!phone || !onList) ? "true" : undefined} onClick={() => pick(v.id)}>
                      <strong>{versionTime(v.at, now)}</strong>
                      <span className="history-sub">
                        {cause ? <span className="badge">{t(cause)}</span> : v.id === first ? <span className="badge">{t("history.first")}</span> : null}
                        <span className="history-title">{v.title}</span>
                      </span>
                    </button>
                  </div>
                );
              })}
              {!list.length && <p className="empty-note">{t("history.empty")}</p>}
            </nav>
          )}
          <p className="history-foot muted">{t("history.keepNote")}</p>
        </aside>
      )}
      {asking && version && (
        <RestoreDialog label={versionTime(version.at)} title={version.title} hasDraft={hasDraft} busy={busy}
          onConfirm={() => void restore()} onClose={() => setAsking(false)} />
      )}
    </div>
  );
}

/** markdown drawn as the article draws it, mentions named */
function useMarkdown(texts: string) {
  const ids = useMemo(() => mentionIds(texts), [texts]);
  const summaries = useMentionSummaries(ids, mentionResolver);
  return useMemo(() => {
    const view = summaryView(summaries, "");
    const made = new Map<string, string>();
    return (md: string) => made.get(md) ?? (made.set(md, renderMarkdown(md, view)), made.get(md)!);
  }, [summaries]);
}

function CurrentView({ article }: { article: ArticleRecord }) {
  const html = useMarkdown(article.body);
  return (
    <article className="article-read history-view">
      <p className="history-summary muted">{t("history.currentNote")}</p>
      <h1 className="article-title">{article.title}</h1>
      <div className="article-body" dangerouslySetInnerHTML={{ __html: html(article.body) }} />
    </article>
  );
}

function PlainView({ version }: { version: ArticleVersion }) {
  const html = useMarkdown(version.body);
  const root = useRef<HTMLElement>(null);
  return (
    <article className="article-read history-view" ref={root}>
      <OldMediaTools root={root} html={html(version.body)} />
      <p className="history-summary muted">{t("history.asThen", { time: versionTime(version.at) })}</p>
      <h1 className="article-title">{version.title}</h1>
      <div className="article-body" dangerouslySetInnerHTML={{ __html: html(version.body) }} />
    </article>
  );
}

/** from the version to the article now: what went away since (−) and what came since (+), place by place */
function DiffView({ version, article }: { version: ArticleVersion; article: ArticleRecord }) {
  const review = useMemo(() => reviewOf(version, article), [version, article]);
  const html = useMarkdown(`${version.body}\n\n${article.body}`);
  const root = useRef<HTMLElement>(null);
  const at = useRef(-1);

  // the words that changed inside a changed place, drawn stronger where the browser can (CSS Custom Highlight API)
  useLayoutEffect(() => {
    const registry = typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight === "function" ? CSS.highlights : null;
    if (!registry || !root.current) return;
    const del = new Highlight();
    const ins = new Highlight();
    for (const place of root.current.querySelectorAll("[data-place]")) {
      const was = place.querySelector(".proposal-old");
      const now = place.querySelector(".proposal-new");
      if (!was || !now) continue;
      const words = changedWords(was.textContent ?? "", now.textContent ?? "");
      for (const r of rangesOf(was, words.removed)) del.add(r);
      for (const r of rangesOf(now, words.added)) ins.add(r);
    }
    registry.set(DEL_LAYER, del);
    registry.set(INS_LAYER, ins);
    return () => { registry.delete(DEL_LAYER); registry.delete(INS_LAYER); };
  }, [review, html]);
  useEffect(() => { at.current = -1; }, [version.id]);

  const go = (by: 1 | -1) => {
    const all = [...(root.current?.querySelectorAll<HTMLElement>("[data-place]") ?? [])];
    if (!all.length) return;
    at.current = at.current < 0 ? (by > 0 ? 0 : all.length - 1) : (at.current + by + all.length) % all.length;
    const next = all[at.current]!;
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const n = review.places.length;
  const number = (place: ReviewPlace) => review.places.indexOf(place) + 1;
  const sides = (place: ReviewPlace, old: () => ReactNode, now: () => ReactNode, name?: string) => (
    <section key={place.key} className={`proposal-place is-${place.kind}`} data-place={place.key} tabIndex={-1}
      aria-label={name ?? t("history.placeN", { n: number(place) })}>
      {name && <div className="proposal-place-head"><span className="proposal-place-name">{name}</span></div>}
      {place.old && <del className="proposal-old">{old()}</del>}
      {place.new && <ins className="proposal-new">{now()}</ins>}
    </section>
  );
  const md = (text: string) => <div className="article-body" dangerouslySetInnerHTML={{ __html: html(text) }} />;

  return (
    <article className="article-read proposal-review history-view" ref={root}>
      <OldMediaTools root={root} html={html} />
      <div className="history-summary" role="status">
        <span>{n ? t("history.placesN", { n }) : t("history.same")}</span>
        {n > 0 && (
          <>
            <span className="history-legend" aria-hidden="true">
              <del>{t("history.removedSince")}</del><ins>{t("history.addedSince")}</ins>
            </span>
            <span className="history-steps">
              <button type="button" className="icon-only sm bordered" aria-label={t("history.prev")} title={t("history.prev")} onClick={() => go(-1)}>↑</button>
              <button type="button" className="icon-only sm bordered" aria-label={t("history.next")} title={t("history.next")} onClick={() => go(1)}>↓</button>
            </span>
          </>
        )}
      </div>
      {review.title
        ? sides(review.title, () => <h1 className="article-title">{review.title!.old}</h1>, () => <h1 className="article-title">{review.title!.new}</h1>, t("history.titleChanged"))
        : <h1 className="article-title">{article.title}</h1>}
      <p className="history-from muted">{t("history.fromTo", { time: versionTime(version.at) })}</p>
      {review.parts.map((part, i) => ("same" in part
        ? <div key={`s${i}`} className="article-body" dangerouslySetInnerHTML={{ __html: html(part.same) }} />
        : sides(part.place, () => md(part.place.old), () => md(part.place.new))))}
    </article>
  );
}

/** asks before the article's words are replaced: 取消 has the focus, so Enter does not restore */
function RestoreDialog({ label, title, hasDraft, busy, onConfirm, onClose }: {
  label: string; title: string; hasDraft: boolean; busy: boolean; onConfirm(): void; onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogLeaves = useLeaving(dialog);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const before = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    return () => { if (el.open) el.close(); before?.focus?.(); };
  }, []);
  return (
    <dialog ref={dialogLeaves} className="modal history-confirm" aria-labelledby="history-confirm-title" aria-describedby="history-confirm-body"
      {...{ closedby: "any" }} onClose={onClose}>
      <div className="history-confirm-body">
        <h2 id="history-confirm-title">{t("history.restoreTitle")}</h2>
        <div id="history-confirm-body">
          <p>{t("history.restoreWhat", { time: label, title })}</p>
          <p className="muted">{t("history.restoreKeeps")}</p>
          {hasDraft && <p className="notice warn">{t("history.restoreDraft")}</p>}
        </div>
        <div className="modal-actions">
          <button type="button" autoFocus onClick={() => dialog.current?.close()}>{t("ui.cancel")}</button>
          <button type="button" className="primary" disabled={busy} onClick={onConfirm}>{t("history.restoreOk")}</button>
        </div>
      </div>
    </dialog>
  );
}
