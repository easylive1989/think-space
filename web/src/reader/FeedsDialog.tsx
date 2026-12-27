import { useCallback, useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import type { FeedGroupRecord, FeedListItem } from "@think/shared";
import { api } from "../api/client";
import { Menu } from "../ui/Menu";
import { TimeAgo } from "../ui/TimeAgo";
import { inboxSections } from "./inbox-sections";
import { FAILURE, readFailure } from "./read-failure";
import { FeedMark } from "./FeedMark";
import { Loading } from "../ui/Loading";
import { compareNames } from "../i18n/format";
import { t } from "../i18n";
import { useModalFocus } from "../ui/modal-focus";
import { confirmFirst } from "../ui/confirm";
import { leaving } from "../ui/leaving";

const hostOf = (url: string | undefined) => { try { return url ? new URL(url).hostname : ""; } catch { return ""; } };

/**
 * The RSS subscriptions: the list (by group) on the left, the chosen one on the right to rename, read from another
 * address, put in a group, refresh or unsubscribe; adding one by an address, an OPML file and the groups go with the
 * list. On a phone the list and the chosen one are a screen each.
 */
export function FeedsDialog(props: { onClose(): void; onChanged(): void }) {
  const modalRef = useModalFocus<HTMLDivElement>();
  const [feeds, setFeeds] = useState<FeedListItem[] | null>(null);
  const [groups, setGroups] = useState<FeedGroupRecord[]>([]);
  const [url, setUrl] = useState("");
  const [chosenId, setChosenId] = useState<string | null>(null);
  // on a phone: the chosen one fills the screen
  const [onChosen, setOnChosen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<string | null>(null);
  // what had the focus before this took it (autoFocus focuses before any effect runs), to hand it back
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => opener?.focus?.(), [opener]);

  const load = useCallback(() => {
    api.listFeeds().then(setFeeds, () => setError(t("reader.feedsLoadFailed")));
    api.listFeedGroups().then(setGroups, () => setError(t("reader.groupsLoadFailed")));
  }, []);
  useEffect(load, [load]);
  const changed = () => { load(); props.onChanged(); };

  const sections = feeds ? inboxSections(feeds, groups) : [];
  const ordered = sections.flatMap((s) => s.feeds);
  const chosen = ordered.find((f) => f.id === chosenId) ?? ordered[0];
  const byName = [...groups].sort((a, b) => compareNames(a.name, b.name));

  async function run(work: () => Promise<string | void>): Promise<boolean> {
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      const said = await work();
      if (said) setReport(said);
      changed();
      return true;
    } catch (err) {
      setError(readFailure(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function subscribe(e: FormEvent) {
    e.preventDefault();
    const address = url.trim();
    if (!address || busy) return;
    if (!/^https?:\/\/\S+$/i.test(address)) { setError(FAILURE.invalid_url!); return; }
    void run(async () => {
      const { existing, feed } = await api.subscribeFeed(address);
      setUrl("");
      setChosenId(feed.id);
      return existing ? t("reader.alreadySubscribed", { title: feed.title }) : t("reader.subscribed", { title: feed.title });
    });
  }

  function importFile(file: File | undefined) {
    if (!file) return;
    void run(async () => {
      const rows = await api.importOpml(await file.text());
      const count = (s: string) => rows.filter((r) => r.status === s).length;
      if (rows.length === 0) return t("reader.opmlEmpty");
      const parts = [t("reader.opmlAdded", { n: count("added") })];
      if (count("existing")) parts.push(t("reader.opmlExisting", { n: count("existing") }));
      if (count("failed")) parts.push(t("reader.opmlFailed", { n: count("failed") }));
      return parts.join(t("ui.comma"));
    });
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !busy) { e.preventDefault(); props.onClose(); }
  };

  return (
    <div ref={leaving} className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) props.onClose(); }}>
      <div ref={modalRef} className={`modal feeds-dialog${onChosen && chosen ? " on-chosen" : ""}`} role="dialog" aria-modal="true"
        aria-labelledby="feeds-title" onKeyDown={onKeyDown}>
        <header className="feeds-head">
          {onChosen && chosen && <button type="button" className="ghost sm feeds-back" onClick={() => setOnChosen(false)}>{t("reader.backToFeeds")}</button>}
          <h2 id="feeds-title">{t("reader.manageFeeds")}</h2>
          {feeds && feeds.length > 0 && <button type="button" className="sm" disabled={busy} onClick={() => void run(async () => {
            const results = await api.refreshFeeds();
            const added = results.reduce((n, r) => n + r.added, 0);
            const failed = results.filter((r) => r.error).length;
            return failed ? t("reader.refreshedFailed", { added, failed }) : t("reader.refreshed", { added });
          })}>{t("reader.refreshAll")}</button>}
          <button type="button" className="ghost sm feeds-close" aria-label={t("ui.close")} disabled={busy} onClick={props.onClose}>✕</button>
        </header>
        {(error || report || busy) && (
          <div className="feeds-notes">
            {error && <p className="error" role="alert">{error}</p>}
            {report && <p className="modal-note" role="status">{report}</p>}
            {busy && <p className="muted">{t("reader.feedsWorking")}</p>}
          </div>
        )}
        <div className="feeds-body">
          <div className="feeds-side">
            <form className="feeds-add" onSubmit={subscribe}>
              <input autoFocus inputMode="url" aria-label={t("reader.feedUrl")} placeholder={t("reader.feedUrlPlaceholder")} value={url} disabled={busy}
                onChange={(e) => { setUrl(e.target.value); setError(null); }} />
              <button type="submit" className="primary" disabled={!url.trim() || busy}>{t("reader.subscribe")}</button>
            </form>
            <nav className="feeds-list" aria-label={t("reader.feedList")}>
              {feeds?.length === 0 && <p className="muted feeds-empty">{t("reader.noFeeds")}</p>}
              {groups.length === 0 && feeds && feeds.length > 0 && (
                <p className="muted feeds-empty">{t("reader.groupNote")}</p>
              )}
              {sections.map((s) => (
                <section key={s.key} className="feeds-section" aria-label={s.group?.name ?? t("reader.ungrouped")}>
                  {groups.length > 0 && (
                    <div className="feeds-section-head">
                      <span className="feeds-group-name">{s.group?.name ?? t("reader.ungrouped")}</span>
                      {s.group && (() => {
                        const g = s.group;
                        return (
                          <Menu label={t("reader.groupOptions", { name: g.name })} className="feeds-group-menu" items={[
                            { label: t("reader.rename"), run: () => {
                              const name = window.prompt(t("reader.groupNewName"), g.name)?.trim();
                              if (name && name !== g.name) void run(async () => { await api.renameFeedGroup(g.id, name); });
                            } },
                            { label: t("reader.deleteGroup"), danger: true, run: async () => {
                              if (await confirmFirst(t("reader.deleteGroupConfirm", { name: g.name }), t("reader.deleteGroup"))) void run(async () => { await api.deleteFeedGroup(g.id); });
                            } },
                          ]}>⋯</Menu>
                        );
                      })()}
                    </div>
                  )}
                  {s.group && s.feeds.length === 0 && <p className="muted feeds-section-empty">{t("reader.noFeedsInGroup")}</p>}
                  {s.feeds.map((f) => (
                    <button key={f.id} type="button" className="feeds-item" aria-current={f.id === chosen?.id ? "true" : undefined}
                      onClick={() => { setChosenId(f.id); setOnChosen(true); }}>
                      <FeedMark feed={f} />
                      <span className="feeds-item-name">{f.title}</span>
                      {f.lastError
                        ? <span className="feeds-badge failed" title={t("reader.lastFailed")}>!</span>
                        : f.unread > 0 && <span className="feeds-badge" aria-label={t("reader.unreadN", { n: f.unread })}>{f.unread}</span>}
                    </button>
                  ))}
                </section>
              ))}
            </nav>
            <div className="feeds-side-foot">
              <button type="button" className="sm" disabled={busy} onClick={() => {
                const name = window.prompt(t("reader.groupName"))?.trim();
                if (name) void run(async () => { await api.createFeedGroup(name); });
              }}>{t("reader.addGroup")}</button>
              <label className={`feeds-opml${busy ? " disabled" : ""}`}>{t("reader.importOpml")}<input type="file" accept=".opml,.xml,text/xml,application/xml" disabled={busy}
                  onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
            </div>
          </div>
          {chosen
            ? <FeedDetail key={chosen.id} feed={chosen} groups={byName} busy={busy} run={run}
                onGone={() => { setChosenId(null); setOnChosen(false); }} />
            : <div className="feeds-detail feeds-detail-empty muted">{feeds ? t(feeds.length ? "reader.pickFeed" : "reader.pickFeedNone") : <Loading size="sm" />}</div>}
        </div>
      </div>
    </div>
  );
}

/** one subscription, to rename, read from another address, put in a group, refresh or unsubscribe */
function FeedDetail({ feed, groups, busy, run, onGone }: {
  feed: FeedListItem;
  groups: FeedGroupRecord[];
  busy: boolean;
  run(work: () => Promise<string | void>): Promise<boolean>;
  onGone(): void;
}) {
  const [title, setTitle] = useState(feed.title);
  const [address, setAddress] = useState(feed.url);
  const groupId = feed.groupId && groups.some((g) => g.id === feed.groupId) ? feed.groupId : null;
  // what was saved comes back from the server: start again from it
  useEffect(() => { setTitle(feed.title); setAddress(feed.url); }, [feed.title, feed.url]);

  const newTitle = title.trim() && title.trim() !== feed.title ? title.trim() : undefined;
  const newUrl = address.trim() && address.trim() !== feed.url ? address.trim() : undefined;
  const site = feed.siteUrl ?? "";

  function save(e: FormEvent) {
    e.preventDefault();
    if (busy || (!newTitle && !newUrl)) return;
    void run(async () => {
      const saved = await api.updateFeed(feed.id, { ...(newTitle ? { title: newTitle } : {}), ...(newUrl ? { url: newUrl } : {}) });
      return newUrl ? t("reader.urlChanged", { title: saved.title }) : t("reader.saved");
    });
  }

  return (
    <form className="feeds-detail" aria-label={t("reader.feedLabel", { title: feed.title })} onSubmit={save}>
      <div className="feeds-detail-head">
        <FeedMark feed={feed} size="lg" />
        <div>
          <h3>{feed.title}</h3>
          {site && <small className="muted">{hostOf(site)}</small>}
        </div>
      </div>
      <label className="modal-field">
        <span>{t("reader.name")}</span>
        <input value={title} disabled={busy} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <div className="modal-field">
        <label htmlFor={`feeds-url-${feed.id}`}>{t("reader.rssUrl")}</label>
        <input id={`feeds-url-${feed.id}`} inputMode="url" value={address} disabled={busy} aria-describedby={`feeds-url-hint-${feed.id}`}
          onChange={(e) => setAddress(e.target.value)} />
        <small id={`feeds-url-hint-${feed.id}`} className="feeds-hint">{t("reader.urlNote")}</small>
      </div>
      {groups.length > 0 && (
        <div className="modal-field">
          <span id={`feeds-group-${feed.id}`}>{t("reader.group")}</span>
          <div className="feeds-chips" role="radiogroup" aria-labelledby={`feeds-group-${feed.id}`}>
            {[{ id: null, name: t("reader.ungrouped") }, ...groups].map((g) => (
              <button key={g.id ?? ""} type="button" role="radio" className="chip" aria-checked={g.id === groupId} disabled={busy}
                onClick={() => { if (g.id !== groupId) void run(async () => { await api.updateFeed(feed.id, { groupId: g.id }); }); }}>
                {g.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <dl className="feeds-status">
        <dt>{t("reader.unread")}</dt><dd>{t("reader.articlesN", { n: feed.unread })}</dd>
        <dt>{t("reader.lastUpdate")}</dt>
        <dd>
          {feed.fetchedAt ? <TimeAgo at={feed.fetchedAt} /> : t("reader.never")}
          {feed.lastError
            ? <span className="error">{t("reader.failedWith", { why: FAILURE[feed.lastError] ?? feed.lastError })}</span>
            : feed.fetchedAt ? t("reader.succeeded") : ""}
        </dd>
        {site && <><dt>{t("reader.site")}</dt><dd className="feeds-site">{site}</dd></>}
      </dl>
      <div className="feeds-detail-actions">
        <button type="button" className="danger" disabled={busy} onClick={async () => {
          if (!(await confirmFirst(t("reader.unsubscribeConfirm", { title: feed.title }), t("reader.unsubscribe")))) return;
          void run(async () => { await api.unsubscribeFeed(feed.id); }).then((ok) => { if (ok) onGone(); });
        }}>{t("reader.unsubscribe")}</button>
        <span className="grow" />
        <button type="button" disabled={busy} onClick={() => void run(async () => {
          const r = await api.refreshFeed(feed.id);
          return r.error ? t("reader.refreshFailed", { why: FAILURE[r.error] ?? r.error }) : t("reader.refreshed", { added: r.added });
        })}>{t("reader.refreshThis")}</button>
        <button type="submit" className="primary" disabled={busy || (!newTitle && !newUrl)}>{t("ui.save")}</button>
      </div>
    </form>
  );
}
