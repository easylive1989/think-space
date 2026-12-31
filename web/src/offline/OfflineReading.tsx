import { useEffect, useState, type CSSProperties } from "react";
import { Link, useLocation } from "wouter";
import { t } from "../i18n";
import { readArticleSize } from "../reader/article-look";
import { deviceStorage } from "../ui/device-storage";
import { useTitle } from "../ui/title";
import { OfflineArticle, savedTime } from "./OfflineArticle";
import { keptArticle, keptArticles, readOffline, type KeptArticle, type KeptWhole } from "./shelf";

const ASKED = /^\/(?:inbox\/)?read\/([^/]+)$/;
const hrefOf = (a: KeptArticle) => `${a.place === "inbox" ? "/inbox" : ""}/read/${encodeURIComponent(a.id)}`;
const siteOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };

/**
 * The site with the server out of reach, where this device keeps articles (離線閱讀): the list of them at any address,
 * or the one the address asks for. `latest`: the server can be reached again; an article being read stays until asked.
 */
export default function OfflineReading({ trying, onTry, latest, onReading }: {
  trying: boolean;
  onTry(): void;
  latest?(): void;
  /** an article is open (or no longer) */
  onReading(on: boolean): void;
}) {
  const [path] = useLocation();
  const asked = ASKED.exec(path)?.[1];
  const id = asked && decodeURIComponent(asked);
  const [all, setAll] = useState<KeptArticle[] | null>(null);
  // whose it is: null while it is looked up, or for an address of no article
  const [open, setOpen] = useState<{ id: string; article: KeptWhole | undefined } | null>(null);
  useEffect(() => { void keptArticles().then(setAll); }, [id]);
  useEffect(() => {
    let live = true;
    if (id) void keptArticle(id).then((article) => {
      if (!live) return;
      setOpen({ id, article });
      if (article) void readOffline(id);
    });
    return () => { live = false; };
  }, [id]);
  const [textSize] = useState(() => readArticleSize(deviceStorage()));
  const shown = id && open?.id === id ? open : null;
  const article = shown?.article;
  useEffect(() => onReading(!!article), [!!article]);
  useTitle(article ? `${article.title} · Think Space` : t("offline.listTitle"));

  if (!all || (id && !shown)) return null;
  if (article) {
    return (
      <div className="reader-page inbox-article">
        <div className="reader-paper">
          <main key={article.id} className="reader-main" style={{ "--article-scale": String(textSize / 100) } as CSSProperties}>
            <div className="inbox-article-top"><Link href="/" className="inbox-article-back">{t("offline.toList")}</Link></div>
            <OfflineArticle article={article} onLatest={latest} />
          </main>
        </div>
      </div>
    );
  }
  return (
    <main className="page offline-list">
      {/* (not PageHead: a phone hides its title, which the site's header says there) */}
      <div className="offline-head">
        <h1>{t("pages.offline")}</h1>
        <button type="button" disabled={trying} onClick={onTry}>{trying ? t("pages.offlineTrying") : t("pages.offlineRetry")}</button>
      </div>
      {id ? <p className="notice warn" role="status">{t("offline.notHere")}</p> : <p className="muted">{t("pages.offlineNote")}</p>}
      {all.length === 0
        ? <div className="empty-state"><p>{t("offline.none")}</p><p>{t("offline.noneHint")}</p></div>
        : (
          <>
            <Articles name="held" title={t("offline.held")} articles={all.filter((a) => a.held)} />
            <Articles name="recent" title={t("offline.recent")} articles={all.filter((a) => !a.held)} />
          </>
        )}
    </main>
  );
}

function Articles({ name, title, articles }: { name: string; title: string; articles: readonly KeptArticle[] }) {
  if (articles.length === 0) return null;
  return (
    <section aria-labelledby={`offline-${name}`}>
      <h2 id={`offline-${name}`}>{title}<span className="count">{t("offline.count", { n: articles.length })}</span></h2>
      <ul>
        {articles.map((a) => (
          <li key={a.id}>
            <Link href={hrefOf(a)}>
              <b>{a.title}</b>
              <small>{[a.sourceUrl && siteOf(a.sourceUrl), t("offline.savedAt", { time: savedTime(a.savedAt) })].filter(Boolean).join(" · ")}</small>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
