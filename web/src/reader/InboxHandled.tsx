import { useEffect, useState, type ReactNode } from "react";
import type { HandledInboxState, InboxItem } from "@think/shared";
import { api, ApiError } from "../api/client";
import { readFailure } from "./read-failure";
import { day, EntryBody, EntryPicture, keepInboxEntry, saveFailure } from "./inbox-entry";
import { KeepMenu } from "./KeepMenu";
import { Loading } from "../ui/Loading";
import { t } from "../i18n";

/** besides what waits (待處理, the inbox itself): 全部, everything of the last thirty days (?show=all) */
export type InboxShow = "all";

const DONE_AT: Record<HandledInboxState, (at: string) => string> = { skipped: (at) => t("reader.skippedAt", { at }), saved: (at) => t("reader.keptAt", { at }) };
const STATE_WORD: Record<HandledInboxState, string> = { skipped: t("reader.skipped"), saved: t("reader.kept") };

type Row = { item: InboxItem; state: "new" | HandledInboxState };
/** newest first, as the inbox lists them: an entry by when it was published (else seen), what was sent in by when it came */
const when = (item: InboxItem) => (item.origin === "feed" ? item.publishedAt ?? item.fetchedAt : item.fetchedAt);

/**
 * 全部: what waits, what was skipped and what was put in 文件, one list, the latest first. What waits is the inbox's own
 * card (`pending`, drawn by the inbox); a skipped one goes back to the inbox (thirty days again) or is put in 文件 after
 * all; one put in 文件 opens its article. Each card says where it stands. The dealt with are kept until thirty days
 * after the feed stops listing them.
 */
export function InboxHandled(props: {
  /** one subscription's; all of them when absent */
  feedId?: string;
  /** what was sent in under this name (null: 存網址) instead, called sourceName */
  source?: string | null;
  sourceName?: string;
  /** what waits (the inbox's list), drawn by `pendingCard` */
  pending: InboxItem[];
  pendingCard(item: InboxItem): ReactNode;
  /** read the dealt with again (a card of the inbox was skipped or put in 文件) */
  revision: number;
  /** put in 文件 after all */
  onKept(article: { id: string; title: string }): void;
  /** a skipped entry went back to the inbox */
  onRestored(): void;
  onOpenArticle(id: string): void;
}) {
  const { feedId, source, revision } = props;
  const [handled, setHandled] = useState<Row[] | "loading" | "failed">("loading");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [mine, setMine] = useState(0);

  useEffect(() => {
    let live = true;
    setHandled((h) => (Array.isArray(h) ? h : "loading"));
    Promise.all((["skipped", "saved"] as const).map((state) =>
      api.handledInbox(state, { ...(feedId ? { feedId } : {}), ...(source !== undefined ? { source } : {}) }).then((list) => list.map((item): Row => ({ item, state })))))
      .then((lists) => { if (live) setHandled(lists.flat()); }, () => { if (live) setHandled("failed"); });
    return () => { live = false; };
  }, [feedId, source, revision, mine]);

  async function act(item: InboxItem, run: () => Promise<void>, failure: (err: unknown) => string) {
    setBusy(item.id);
    setError(null);
    try {
      await run();
      setMine((n) => n + 1);
    } catch (err) {
      setError({ id: item.id, text: failure(err) });
    } finally {
      setBusy(null);
    }
  }
  const keep = (item: InboxItem, folderId: string | null) => act(item, async () => {
    props.onKept((await keepInboxEntry(item, folderId)).article);
  }, saveFailure);
  const restore = (item: InboxItem) => act(item, async () => {
    try {
      await api.restoreInboxItem(item.id);
    } catch (err) {
      // already back in the inbox (another tab) or gone: either way not skipped any more
      if (!(err instanceof ApiError && (err.status === 409 || err.status === 404))) throw err;
    }
    props.onRestored();
  }, readFailure);

  if (handled === "loading") return <Loading />;
  if (handled === "failed") return <p className="error">{t("reader.loadFailed")}</p>;
  // an entry both waiting and dealt with (read again in another tab) is listed once, as dealt with
  const dealt = new Set(handled.map((r) => r.item.id));
  const rows: Row[] = [...props.pending.filter((i) => !dealt.has(i.id)).map((item): Row => ({ item, state: "new" })), ...handled]
    .sort((a, b) => when(b.item) - when(a.item));
  if (rows.length === 0) {
    return <p className="muted">{feedId ? t("reader.feedEmpty30")
      : source !== undefined ? t("reader.sourceEmpty30", { name: props.sourceName ?? "" }) : t("reader.inboxEmpty30")}</p>;
  }
  return (
    <ul className="inbox-list">
      {rows.map(({ item, state }) => state === "new" ? props.pendingCard(item) : (
        <li key={item.id} className="inbox-item" data-state={state}>
          <EntryBody item={item} {...(item.handledAt ? { extra: DONE_AT[state](day.format(item.handledAt)) } : {})}
            {...(error?.id === item.id ? { error: error.text } : {})} />
          <div className="inbox-actions">
            {state === "skipped" ? (
              <>
                <KeepMenu plain disabled={busy === item.id} label={busy === item.id ? t("reader.working") : t("reader.keep")}
                  onKeep={(folderId) => void keep(item, folderId)} />
                <button type="button" disabled={busy === item.id} aria-describedby={`inbox-title-${item.id}`}
                  onClick={() => void restore(item)}>{t("reader.restore")}</button>
              </>
            ) : item.articleId && (
              <button type="button" aria-describedby={`inbox-title-${item.id}`}
                onClick={() => props.onOpenArticle(item.articleId!)}>{t("reader.openArticle")}</button>
            )}
            <span className="inbox-status muted">{item.articleGone
              ? <span className="inbox-state gone">{t("reader.articleGone")}</span>
              : <span className={`inbox-state ${state}`}>{STATE_WORD[state]}</span>}</span>
          </div>
          <EntryPicture item={item} />
        </li>
      ))}
    </ul>
  );
}
