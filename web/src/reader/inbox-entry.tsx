import { useState, type ReactNode } from "react";
import { INBOX_DAYS, type InboxItem, type InboxReadResult } from "@think/shared";
import { api } from "../api/client";
import { readFailure } from "./read-failure";
import { ExternalIcon } from "./icons";
import { CLIPPER_MIN, ClipperError, grabVideo, isVideo } from "./clipper-bridge";
import { formatTime } from "../i18n/format";
import { t } from "../i18n";

/** a day as month and day, in the page's language */
export const day = { format: (at: number) => formatTime(at, { month: "numeric", day: "numeric" }) };
/** a podcast episode: how long it runs, in whole minutes */
const audioLabel = (audio: NonNullable<InboxItem["audio"]>) =>
  audio.durationSec ? t("reader.audioMinutes", { n: Math.max(1, Math.round(audio.durationSec / 60)) }) : t("reader.audioIcon");

/** where it came from: its subscription, else the name it was sent under, else 存網址 */
const inboxFrom = (item: InboxItem) => (item.origin === "feed" ? item.feedTitle : item.source ?? t("reader.savedUrls"));

const DAY_MS = 86_400_000;
/**
 * whole days until it leaves the inbox: an entry's thirty days count from when it was seen (or its full text was
 * fetched), an article's from when it came in or was translated
 */
export function daysLeft(item: InboxItem, now: number): number {
  const since = item.article?.inboxSince ?? item.fetchedAt;
  return Math.max(0, Math.ceil((since + INBOX_DAYS * DAY_MS - now) / DAY_MS));
}
/** three days or fewer: the ring turns orange */
export const SOON_DAYS = 3;

/**
 * an entry's picture, from where the feed keeps it: loaded as it scrolls near, telling that site nothing of this one,
 * and gone when it does not load (a missing picture, or one the site will not show elsewhere)
 */
function EntryImage({ src }: { src: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return null;
  return <img className="inbox-image" src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
    onError={() => setBroken(true)} />;
}

/** an entry's picture, if it has one: a thumbnail beside its words (the inbox's item lays it out) */
export function EntryPicture({ item }: { item: InboxItem }) {
  return item.image ? <EntryImage key={item.image} src={item.image} /> : null;
}

/**
 * one entry's words as the inbox shows them: its title (reading it in the inbox, when `onRead` is given) with ↗ to
 * the original, where and when, its summary; `extra` ends the line, `icons` (a waiting card's) stand at its right end
 */
export function EntryBody({ item, extra, error, onRead, icons }: {
  item: InboxItem; extra?: string; error?: string; onRead?(): void; icons?: ReactNode;
}) {
  const translated = item.article?.translatedAt !== undefined && item.article.title !== item.title;
  const title = translated ? item.article!.title : item.title;
  return (
    <div className="inbox-entry">
      <div className="inbox-title-row">
        {onRead ? (
          <a id={`inbox-title-${item.id}`} className="inbox-title" data-grows-part="" href={item.article ? `/inbox/read/${encodeURIComponent(item.article.id)}` : item.url || "#"}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              e.preventDefault();
              onRead();
            }}>{title}</a>
        ) : <span id={`inbox-title-${item.id}`} className="inbox-title">{title}</span>}
        {item.url && (
          <a className="inbox-original" href={item.url} target="_blank" rel="noreferrer noopener" title={t("reader.openOriginalTab")}
            aria-label={t("reader.openOriginalOf", { title: item.title })}><ExternalIcon /></a>
        )}
      </div>
      {translated && <div className="inbox-original-title muted">{item.title}</div>}
      <div className="inbox-meta muted">
        <span className="inbox-meta-text">
          {inboxFrom(item)} · {day.format(item.origin === "feed" ? item.publishedAt ?? item.fetchedAt : item.fetchedAt)}
          {item.audio && ` · ${audioLabel(item.audio)}`}
          {extra && ` · ${extra}`}
        </span>
        {icons}
      </div>
      {item.summary && <p className="inbox-summary">{item.summary}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

/** why the extension could not clip a video */
const CLIPPER_FAILURE: Record<ClipperError["code"], string> = {
  missing: t("reader.needClipper", { version: CLIPPER_MIN }),
  timeout: t("reader.youtubeTimeout"),
  failed: t("reader.clipperFailed"),
};

/**
 * 閱讀: the entry's full text, fetched once and kept in the inbox. A YouTube video is clipped in the owner's browser by
 * the extension, transcript and all (YouTube gives a server only "YouTube"); everything else the server reads.
 */
export async function readInboxEntry(item: InboxItem): Promise<InboxReadResult> {
  if (item.article) return { article: { id: item.article.id, title: item.article.title }, inDocs: false };
  if (item.origin === "feed" && isVideo(item.url)) return api.clipInboxItem(item.id, await grabVideo(item.url));
  return api.readInboxItem(item.id);
}

/**
 * 放到文件: kept in a folder (null: 未分類). A YouTube video not yet read is read through the extension first: the
 * server cannot read it itself
 */
export async function keepInboxEntry(item: InboxItem, folderId: string | null): Promise<{ article: { id: string; title: string }; existing: boolean }> {
  if (!item.article && item.origin === "feed" && isVideo(item.url)) {
    const read = await readInboxEntry(item);
    // the same video was kept in 文件 before: that one is the article
    if (read.inDocs) return { article: read.article, existing: true };
    return api.keepInboxItem(read.article.id, folderId);
  }
  return api.keepInboxItem(item.id, folderId);
}

export const saveFailure = (err: unknown) => (err instanceof ClipperError ? CLIPPER_FAILURE[err.code] : readFailure(err));
