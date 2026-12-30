import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { markKeyboardOpen } from "./keyboard-open";
import { Link } from "wouter";
import { INBOX_DAYS, INBOX_LIMIT, type FeedGroupRecord, type FeedListItem, type InboxItem, type InboxSourceCount, type TranslationProgress } from "@think/shared";
import { api, ApiError } from "../api/client";
import { InfoTip } from "../ui/InfoTip";
import { SITE_UPDATED } from "../api/site-updated";
import { offersTranslation } from "./translation-offer";
import { beforeTranslating } from "./use-translation";
import { readFailure } from "./read-failure";
import { FeedsDialog } from "./FeedsDialog";
import { FeedMark } from "./FeedMark";
import { daysLeft, EntryBody, EntryPicture, keepInboxEntry, readInboxEntry, saveFailure, SOON_DAYS } from "./inbox-entry";
import { DaysRing, FoldLeftIcon, NoteIcon, TranslateIcon, TreeIcon } from "./icons";
import { KeepMenu, refreshKeepFolders } from "./KeepMenu";
import { InboxHandled, type InboxShow } from "./InboxHandled";
import { inboxSections, UNGROUPED, type InboxSection } from "./inbox-sections";
import { Loading } from "../ui/Loading";
import { translationFailureText } from "./failure-text";
import { t } from "../i18n";
import { useShortcuts } from "../shell/shortcuts";
import { useMedia } from "../ui/use-media";
import { keptOf, useKeep, useKept } from "../ui/kept";
import { onArticleLeft } from "./inbox-left";
import { readAhead } from "./read-ahead";
import { useSlidingMark } from "../ui/sliding-mark";
import { showSiteOnly } from "../trial/site-only";
import { confirmFirst } from "../ui/confirm";
import { leaving } from "../ui/leaving";
import { TodosView, todosHref } from "./TodosView";
import { useTodos } from "./use-todos";
import { MakeRoom } from "../ui/MakeRoom";

/** the key of 全部's list among the subscriptions' lists: every entry, newest first */
const ALL = "";
/** the key of what was sent in under a name (存網址: none) */
const sourceKey = (source: string | null) => `saved:${source ?? ""}`;
/** the list an item is in besides 全部 */
const listOf = (item: InboxItem) => (item.origin === "feed" ? item.feedId : sourceKey(item.source ?? null));
type Lists = Record<string, InboxItem[] | "loading" | "failed">;
const LISTS = "inbox.lists";
/** the lists read, for the next time the inbox is opened (one still loading, or failed, is asked for again then) */
const listsToKeep = (lists: Lists) => Object.fromEntries(Object.entries(lists).filter(([, l]) => Array.isArray(l)));
/** how long a skip can be undone from its word */
const UNDO_MS = 6000;
/** how often translations under way are asked about */
const TRANSLATING_POLL_MS = 2000;
/** why 翻譯 did not start, as a card says it */
const TRANSLATE_REFUSED: Record<string, string> = {
  no_api_key: t("reader.noKey"),
  too_long: t("reader.tooLong"),
  html_article: t("reader.htmlNoTranslate"),
};

const COLLAPSED_KEY = "think.inbox.collapsed";
/** a phone: the subscriptions are a drawer over the page, opened from the button beside the heading */
const PHONE = "(max-width: 799.98px), (max-height: 479.98px)";
/** marks a drag as a subscription from the side column, so dragging links or files over a group is not a drop */
const DRAG_TYPE = "application/x-think-feed";

/** which groups this browser keeps folded; storage may be unavailable, and then everything is open */
function readCollapsed(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}
function writeCollapsed(keys: Set<string>) {
  try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...keys])); } catch { /* only a convenience */ }
}

/** the subscription in another group (null: in none), as the server will have it */
const inGroup = (feed: FeedListItem, groupId: string | null): FeedListItem => {
  const { groupId: _, ...rest } = feed;
  return groupId ? { ...rest, groupId } : rest;
};

/**
 * A group in the side column: its title folds it away (with how many wait in it), and a subscription dragged onto it
 * moves in. On a phone the column is a drawer over the page, its groups as cards (2026-12-15).
 */
function SideGroup({ section, collapsed, onToggle, accepts, onDrop, children }: {
  section: InboxSection; collapsed: boolean; onToggle(): void;
  /** a subscription from another group is being dragged */
  accepts: boolean; onDrop(): void; children: ReactNode;
}) {
  const name = section.group?.name ?? t("reader.ungrouped");
  const listId = `inbox-group-${section.key}`;
  const [over, setOver] = useState(false);
  // a drag can end without a dragleave here (Safari often gives no relatedTarget); never carry the highlight over
  useEffect(() => { if (!accepts) setOver(false); }, [accepts]);
  return (
    <li className="inbox-group-item">
    <div role="group" aria-label={name} className={`inbox-group${collapsed ? " collapsed" : ""}${accepts && over ? " drop-target" : ""}`}
      onDragOver={(e) => {
        if (!accepts || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => {
        setOver(false);
        if (!accepts) return;
        e.preventDefault();
        onDrop();
      }}>
      <button type="button" className="inbox-group-head" aria-expanded={!collapsed} aria-controls={listId} onClick={onToggle}>
        <span className="inbox-group-chevron" aria-hidden="true">▾</span>
        <span className="inbox-side-name">{name}</span>
        {section.unread > 0 && <Count n={section.unread} />}
      </button>
      <ul id={listId} className="inbox-group-feeds" hidden={collapsed}>{children}</ul>
    </div>
    </li>
  );
}
export const inboxHref = (feedId?: string, show?: InboxShow) =>
  `${feedId ? `/inbox/${encodeURIComponent(feedId)}` : "/inbox"}${show ? `?show=${show}` : ""}`;
/** what was sent in: 存網址 (null) or under a name; with 全部 (?show=all) as a subscription's */
export const sourceHref = (source: string | null, show?: InboxShow) =>
  `${source === null ? "/inbox/saved" : `/inbox/saved/${encodeURIComponent(source)}`}${show ? `?show=${show}` : ""}`;
/** an article of the inbox, read there */
export const inboxArticleHref = (id: string) => `/inbox/read/${encodeURIComponent(id)}`;
/** what the inbox shows besides what waits, as the address says (?show=all; the old ?show=skipped|saved too) */
export const inboxShowOf = (search: string): InboxShow | undefined => {
  const show = new URLSearchParams(search).get("show");
  return show === "all" || show === "skipped" || show === "saved" ? "all" : undefined;
};
/** how many wait, read out as such (a name ending in a number would otherwise run into it) */
const Count = ({ n }: { n: number }) => (
  <><span className="inbox-side-count" aria-hidden="true">{n}</span><span className="visually-hidden">{t("reader.unreadHidden", { n })}</span></>
);

/**
 * What waits: what the RSS subscriptions brought in and what was sent in (存網址: the web clipper, save_url, think
 * article save; or under a name of its own: think inbox add --source). 全部 is all of it in one list, newest first.
 * One subscription (/inbox/<id>) has its entries alone and 全部略過 at the top; 存網址 and each name have theirs.
 * 閱讀 (or the title) fetches the full text once and reads it here; 放到文件 keeps it in a folder (then it is an
 * article like any other); 略過 can be undone for a moment. What is not kept leaves after thirty days, read or not.
 * 全部 (?show=all) lists what waits with what was skipped or put in 文件 in the last thirty days: see InboxHandled.
 */
export function InboxView(props: {
  /** the subscription shown alone; all of them when absent */
  feedId?: string;
  /** what was sent in under this name (null: 存網址) shown alone */
  source?: string | null;
  /** 全部: what waits with what was skipped or kept */
  show?: InboxShow;
  /** 待辦 in place of what waits: what is to be done, or what ended */
  todos?: "open" | "ended";
  /** a subscription or 全部 was picked in the side column (a narrower screen closes it) */
  onPicked?(): void;
  /** the side column over the page (a phone): whether it is open, and the buttons that open and close it */
  side?: { open: boolean; toggle(): void; dismiss(): void };
  /** an article of 文件 */
  onOpenArticle(id: string): void;
  /** an article still in the inbox, read there */
  onRead(id: string): void;
  /** the inbox or the subscriptions changed (the ribbon shows how many wait) */
  onChanged(): void;
  /** an article read in the inbox, shown beside the side column in place of the list */
  reading?: ReactNode;
}) {
  const [feeds, setFeeds] = useKept<FeedListItem[] | null>("inbox.feeds", null);
  const [sources, setSources] = useKept<InboxSourceCount[]>("inbox.sources", []);
  const [open, setOpen] = useState<Lists>(() => keptOf<Lists>(LISTS) ?? {});
  const keepList = useKeep();
  useEffect(() => keepList(LISTS, listsToKeep(open)), [open, keepList]);
  /** the entries (and subscriptions) with something under way */
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const hold = (id: string) => setBusy((b) => new Set(b).add(id));
  const release = (id: string) => setBusy((b) => { const next = new Set(b); next.delete(id); return next; });
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  /** the word after a keep or a read that found it in 文件: its article opens */
  const [kept, setKept] = useState<{ text: string; articleId: string } | null>(null);
  /** the word after a skip, with 復原 for a few seconds */
  const [skipped, setSkipped] = useState<InboxItem | null>(null);
  const [failed, setFailed] = useState(false);
  const [managing, setManaging] = useState(false);
  const [groups, setGroups] = useKept<FeedGroupRecord[]>("inbox.groups", []);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [dragging, setDragging] = useState<FeedListItem | null>(null);
  const [sideError, setSideError] = useState<string | null>(null);
  /** the translations under way, by the item they were started from (its article's id beside) */
  const [translating, setTranslating] = useState<Record<string, { articleId: string; progress: TranslationProgress }>>({});
  /** 有全文: only what was read (or sent in) */
  const [fullOnly, setFullOnly] = useState(false);
  const todos = useTodos();
  const loadTodos = todos.load;
  const [now, setNow] = useState(() => Date.now());
  /** 全部 reads what was dealt with again when this changes (a card was skipped, kept, or brought back) */
  const [handledRev, setHandledRev] = useState(0);

  const { feedId, show } = props;
  const source = feedId ? undefined : props.source;
  const key = feedId ?? (source !== undefined ? sourceKey(source) : ALL);

  // only a list's latest request counts: an answer from before 全部略過 or a reload must not bring entries back
  const asked = useRef(new Map<string, number>());
  const forget = (k: string) => asked.current.set(k, (asked.current.get(k) ?? 0) + 1);
  /** the skips still on their way to the server: a list read meanwhile may still have them */
  const skipping = useRef(new Map<string, Promise<unknown>>());
  /** goes up as an item leaves the inbox or comes back: counts asked for before that are not the counts now */
  const counted = useRef(0);
  const readCounts = useCallback(function read<T>(ask: () => Promise<T>): Promise<T> {
    return Promise.allSettled(skipping.current.values()).then(() => {
      const n = counted.current;
      return ask().then((got) => (counted.current === n ? got : read(ask)));
    });
  }, []);
  const loadList = useCallback((k: string) => {
    const n = (asked.current.get(k) ?? 0) + 1;
    asked.current.set(k, n);
    const latest = () => asked.current.get(k) === n;
    // a list already shown stays while it is read again (a tab coming back does not blank the page)
    setOpen((o) => (Array.isArray(o[k]) ? o : { ...o, [k]: "loading" }));
    const query = k === ALL ? {} : k.startsWith("saved:") ? { source: k.slice(6) || null } : { feedId: k };
    const under = [...skipping.current.values()];
    (under.length ? Promise.allSettled(under).then(() => api.inbox(query)) : api.inbox(query)).then(
      (read) => {
        const items = read.filter((i) => !skipping.current.has(i.id));
        if (!latest()) return;
        setNow(Date.now());
        setOpen((o) => (k in o ? { ...o, [k]: items } : o));
        // nothing waits in an empty list, whatever was counted before (or it would be asked for again and again)
        if (!items.length) setSources((list) => list.map((c) => (k === ALL || (k.startsWith("saved:") && c.source === (k.slice(6) || null)) ? { ...c, unread: 0 } : c)));
        // a whole list is the count: the server may have brought more since the counts were read
        if (items.length >= INBOX_LIMIT || k.startsWith("saved:")) return;
        const counts = new Map<string, number>();
        for (const i of items) if (i.origin === "feed") counts.set(i.feedId, (counts.get(i.feedId) ?? 0) + 1);
        if (k === ALL) setFeeds((list) => list?.map((f) => ({ ...f, unread: counts.get(f.id) ?? 0 })) ?? null);
        else setFeeds((list) => list?.map((f) => (f.id === k ? { ...f, unread: items.length } : f)) ?? null);
      },
      () => { if (latest()) setOpen((o) => (k in o ? { ...o, [k]: "failed" } : o)); },
    );
  }, []);

  const opened = useRef(open);
  opened.current = open;
  const load = useCallback(() => {
    // without its groups the column is one list, as before there were any
    api.listFeedGroups().then(setGroups, () => {});
    readCounts(api.inboxSources).then(setSources, () => {});
    refreshKeepFolders();
    readCounts(api.listFeeds).then((f) => {
      setFeeds(f);
      setFailed(false);
      // lists already read are read again (全部's, what was sent in, or a subscription's that still has something waiting)
      const keep = Object.keys(opened.current)
        .filter((id) => id === ALL || id.startsWith("saved:") || f.some((x) => x.id === id && x.unread > 0));
      setOpen((o) => Object.fromEntries(keep.filter((id) => id in o).map((id) => [id, o[id]!])));
      for (const id of keep) loadList(id);
    }, (err) => {
      setFailed(true);
      // the session is over: what was kept from before is not shown
      if (err instanceof ApiError && err.status === 401) { setFeeds(null); setSources([]); setGroups([]); setOpen({}); }
    });
  }, [loadList, readCounts]);
  useEffect(load, [load]);
  // back from an article: the lists are here still, and read again for what changed meanwhile
  const reading = !!props.reading;
  const wasReading = useRef(reading);
  useEffect(() => {
    if (wasReading.current && !reading) load();
    wasReading.current = reading;
  }, [reading, load]);
  // what came in while the tab was elsewhere (the ribbon's count is read again too)
  useEffect(() => {
    const onShow = () => { if (document.visibilityState !== "hidden") { load(); loadTodos(); } };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [load, loadTodos]);

  // the list shown: at once, and again after 全部略過 or a change of subscriptions emptied it
  useEffect(() => {
    if (!feeds || key in open) return;
    if (feedId && !feeds.some((f) => f.id === feedId)) return;
    loadList(key);
  }, [key, feedId, feeds, open, loadList]);
  // another list, or an article opened or closed: a word about the last one does not follow; one that failed to load is asked again
  useEffect(() => {
    setError(null);
    setKept(null);
    if (opened.current[key] === "failed") loadList(key);
  }, [key, show, reading, loadList]);
  // the list worked through while more wait (beyond what one list holds): the next ones
  const shown = open[key];
  const sentWaiting = (s: string | null | undefined) => sources.filter((c) => s === undefined || c.source === s).reduce((n, c) => n + c.unread, 0);
  const waitingHere = feedId ? feeds?.find((f) => f.id === feedId)?.unread ?? 0
    : source !== undefined ? sentWaiting(source) : (feeds?.reduce((n, f) => n + f.unread, 0) ?? 0) + sentWaiting(undefined);
  useEffect(() => {
    if (!show && Array.isArray(shown) && shown.length === 0 && waitingHere > 0) loadList(key);
  }, [key, show, shown, waitingHere, loadList]);
  // the word after a skip goes after a few seconds
  useEffect(() => {
    if (!skipped) return;
    const timer = window.setTimeout(() => setSkipped(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [skipped]);
  useEffect(() => {
    if (!kept) return;
    const timer = window.setTimeout(() => setKept(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [kept]);

  /** the items out of the lists they are in (their own and 全部's) */
  const drop = (lists: string[], gone: (i: InboxItem) => boolean) => setOpen((o) => {
    const next = { ...o };
    for (const k of [...lists, ALL]) {
      const list = o[k];
      if (Array.isArray(list)) next[k] = list.filter((i) => !gone(i));
    }
    return next;
  });
  /** one fewer (or more) waiting where it is from */
  const count = (item: InboxItem, by: number) => {
    counted.current++;
    if (item.origin === "feed") {
      setFeeds((list) => list?.map((f) => (f.id === item.feedId ? { ...f, unread: Math.max(0, f.unread + by) } : f)) ?? null);
    } else {
      const s = item.source ?? null;
      setSources((list) => list.map((c) => (c.source === s ? { ...c, unread: Math.max(0, c.unread + by) } : c)));
    }
  };
  /** the item in the lists it was in, where it was */
  const putBack = (item: InboxItem, before: typeof open) => {
    setOpen((o) => {
      const next = { ...o };
      for (const k of [listOf(item), ALL]) {
        const [list, was] = [o[k], before[k]];
        const at = Array.isArray(was) ? was.findIndex((i) => i.id === item.id) : -1;
        if (Array.isArray(list) && at >= 0 && !list.some((i) => i.id === item.id)) next[k] = [...list.slice(0, at), item, ...list.slice(at)];
      }
      return next;
    });
    count(item, 1);
    props.onChanged();
  };
  /** the item left the inbox: out of its lists, one fewer waiting */
  const done = (item: InboxItem) => {
    drop([listOf(item)], (i) => i.id === item.id);
    count(item, -1);
    setHandledRev((n) => n + 1);
    props.onChanged();
  };
  // 略過 or 放到文件 on the article read: out of the lists it is in. Kept at once, as 放到文件 leaves the inbox with it
  const left = useRef((_articleId: string, _how: "skipped" | "kept") => {});
  left.current = (articleId, how) => {
    const item = Object.values(opened.current).flatMap((l) => (Array.isArray(l) ? l : [])).find((i) => i.article?.id === articleId);
    if (!item) return;
    keepList(LISTS, Object.fromEntries(Object.entries(listsToKeep(opened.current)).map(([k, l]) => [k, (l as InboxItem[]).filter((i) => i.id !== item.id)])));
    done(item);
    if (how === "skipped") setSkipped(item);
  };
  useEffect(() => onArticleLeft((id, how) => left.current(id, how)), []);
  /** the item as it is now, in every list it is in */
  const update = (item: InboxItem) => setOpen((o) => {
    const next = { ...o };
    for (const k of [listOf(item), ALL]) {
      const list = o[k];
      if (Array.isArray(list)) next[k] = list.map((i) => (i.id === item.id ? item : i));
    }
    return next;
  });

  // the list stays until the article is read (at most AHEAD_MS): only the last one pressed opens, and none once the
  // owner went elsewhere meanwhile
  const pressed = useRef(0);
  useEffect(() => () => { pressed.current++; }, [key, show, reading]);
  async function openArticle(id: string) {
    const mine = ++pressed.current;
    const forget = await readAhead(id);
    if (mine === pressed.current) props.onRead(id);
    else forget();
  }
  /**
   * 閱讀: what has its full text opens; what has not is fetched and stays in the list, its card saying so. The title
   * (`open`) opens it once fetched
   */
  async function read(item: InboxItem, open = false) {
    if (item.article) return openArticle(item.article.id);
    hold(item.id);
    setError(null);
    try {
      const got = await readInboxEntry(item);
      if (got.inDocs) {
        setKept({ text: t("reader.alreadyKept", { title: got.article.title }), articleId: got.article.id });
        done(item);
        return;
      }
      update({ ...item, article: { id: got.article.id, title: got.article.title, inboxSince: Date.now() } });
      if (open) await openArticle(got.article.id);
    } catch (err) {
      setError({ id: item.id, text: saveFailure(err) });
    } finally {
      release(item.id);
    }
  }
  async function keep(item: InboxItem, folderId: string | null, name: string) {
    if (keyedKeep.current?.gone === item.id) focusNext.current = keyedKeep.current;
    keyedKeep.current = null;
    hold(item.id);
    setError(null);
    try {
      const got = await keepInboxEntry(item, folderId);
      setKept({ text: got.existing ? t("reader.alreadyKept", { title: got.article.title }) : t("reader.keptIn", { folder: name, title: got.article.title }), articleId: got.article.id });
      done(item);
    } catch (err) {
      setError({ id: item.id, text: saveFailure(err) });
    } finally {
      release(item.id);
    }
  }
  async function skip(item: InboxItem) {
    hold(item.id);
    setError(null);
    // out of the list at once; back where it was if the server says no
    const before = opened.current;
    done(item);
    setSkipped(item);
    try {
      const sent = api.skipInboxItem(item.id);
      skipping.current.set(item.id, sent);
      await sent;
      skipping.current.delete(item.id);
      setHandledRev((n) => n + 1);
      props.onChanged();
    } catch (err) {
      skipping.current.delete(item.id);
      setSkipped((s) => (s?.id === item.id ? null : s));
      putBack(item, before);
      setError({ id: item.id, text: readFailure(err) });
    } finally {
      release(item.id);
    }
  }
  async function undoSkip(item: InboxItem) {
    setSkipped(null);
    try {
      // (skipped first, as the server hears of it)
      await skipping.current.get(item.id);
      await api.unskipInboxItem(item.id);
    } catch (err) {
      setError({ id: item.id, text: readFailure(err) });
      return;
    }
    // back where it was: read again, in its place
    count(item, 1);
    setHandledRev((n) => n + 1);
    loadList(key);
    if (key !== ALL && ALL in opened.current) loadList(ALL);
    props.onChanged();
  }
  /**
   * 翻譯: the full text fetched first if need be (it stays in the inbox either way), a long one asked about, then
   * translated on the server; the card says how far, and shows the Chinese once it is done
   */
  async function translate(item: InboxItem) {
    hold(item.id);
    setError(null);
    try {
      let articleId = item.article?.id;
      if (!articleId) {
        const got = await readInboxEntry(item);
        if (got.inDocs) {
          setKept({ text: t("reader.alreadyKept", { title: got.article.title }), articleId: got.article.id });
          done(item);
          return;
        }
        articleId = got.article.id;
        update({ ...item, article: { id: articleId, title: got.article.title, inboxSince: Date.now() } });
      }
      const body = item.article?.format === "html" ? "" : (await api.inboxArticle(articleId)).body;
      const asked = await beforeTranslating(body.length);
      if (asked === "cancelled") return;
      if (asked !== "go") {
        setError({ id: item.id, text: asked === "site_updated" ? SITE_UPDATED : TRANSLATE_REFUSED.no_api_key! });
        return;
      }
      const progress = await api.translateArticle(articleId);
      setTranslating((prev) => ({ ...prev, [item.id]: { articleId: articleId!, progress } }));
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setError({ id: item.id, text: code === "site_updated" ? SITE_UPDATED : TRANSLATE_REFUSED[code] ?? saveFailure(err) });
    } finally {
      release(item.id);
    }
  }
  async function cancelTranslation(itemId: string) {
    const run = translating[itemId];
    if (!run) return;
    await api.cancelTranslation(run.articleId).catch(() => {});
    setTranslating(({ [itemId]: _, ...rest }) => rest);
  }
  // what is being translated is asked about every two seconds; a finished one is shown as it is now (its Chinese)
  const under = Object.keys(translating).filter((k) => {
    const s = translating[k]!.progress.state;
    return s === "running" || s === "queued";
  }).join(",");
  useEffect(() => {
    if (!under) return;
    let alive = true;
    const timer = window.setInterval(() => {
      for (const itemId of under.split(",")) {
        const run = translating[itemId];
        if (!run) continue;
        api.translationProgress(run.articleId).then((progress) => {
          if (!alive) return;
          if (progress.state === "idle") {
            setTranslating(({ [itemId]: _, ...rest }) => rest);
            loadList(key);
            if (key !== ALL && ALL in opened.current) loadList(ALL);
          } else {
            setTranslating((prev) => (prev[itemId] ? { ...prev, [itemId]: { ...prev[itemId]!, progress } } : prev));
          }
        }, () => {});
      }
    }, TRANSLATING_POLL_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [under, key, loadList]);

  async function skipAll(feed: FeedListItem) {
    if (!(await confirmFirst(t("reader.skipAllConfirm", { title: feed.title, n: feed.unread }), t("reader.skip")))) return;
    hold(feed.id);
    setError(null);
    try {
      await api.skipFeed(feed.id);
      forget(feed.id);
      setOpen(({ [feed.id]: _, ...rest }) => rest);
      if (ALL in opened.current) loadList(ALL);
      load();
      props.onChanged();
    } catch (err) {
      setError({ id: feed.id, text: readFailure(err) });
    } finally {
      release(feed.id);
    }
  }

  function toggle(k: string) {
    const next = new Set(collapsed);
    if (!next.delete(k)) next.add(k);
    setCollapsed(next);
    writeCollapsed(next);
  }
  async function moveTo(feed: FeedListItem, groupId: string | null) {
    setSideError(null);
    setFeeds((list) => list?.map((f) => (f.id === feed.id ? inGroup(f, groupId) : f)) ?? null);
    try {
      await api.updateFeed(feed.id, { groupId });
    } catch (err) {
      setSideError(t("reader.notMoved", { why: readFailure(err) }));
      load();
    }
  }

  const selected = feedId ? feeds?.find((f) => f.id === feedId) : undefined;
  const total = (feeds?.reduce((n, f) => n + f.unread, 0) ?? 0) + sentWaiting(undefined);
  const sourceName = (s: string | null) => s ?? t("reader.savedUrls");
  const phone = useMedia(PHONE, false);

  // 全站快捷鍵: j and k move the focus between the cards (the card with the focus is the one the keys act on), the
  // others press that card's buttons; after a skip or a keep the focus goes on to the next card
  const listEl = useRef<HTMLUListElement>(null);
  const focusNext = useRef<{ gone: string; to: string | null } | null>(null);
  /** the card e opened 放到文件 on, and the next one */
  const keyedKeep = useRef<{ gone: string; to: string | null } | null>(null);
  const cards = () => [...(listEl.current?.querySelectorAll<HTMLElement>(":scope > .inbox-item") ?? [])];
  const current = () => {
    const at = document.activeElement?.closest<HTMLElement>(".inbox-item");
    return at && listEl.current?.contains(at) ? at : null;
  };
  const focusCard = (li: HTMLElement | undefined) => {
    if (!li) return;
    li.querySelector<HTMLElement>(".inbox-title")?.focus({ preventScroll: true });
    li.scrollIntoView({ block: "nearest" });
  };
  const move = (by: number) => {
    const all = cards();
    const at = current();
    focusCard(at ? all[Math.min(all.length - 1, Math.max(0, all.indexOf(at) + by))] : all[0]);
  };
  /** the focused card's button `key` pressed; the focus goes on to the next card once this one has gone */
  const press = (key: "o" | "t" | "s", leaves = false) => () => {
    const at = current();
    const button = at?.querySelector<HTMLButtonElement>(`[data-key="${key}"]`);
    if (!at || !button || button.disabled) return;
    // o on one without its full text fetches it and stays: only one that opens takes the focus to its page
    const opens = key === "o" && Array.isArray(shownItems) && !!shownItems.find((i) => i.id === at.dataset.id)?.article;
    if (opens) { lastRead = at.dataset.id ?? null; markKeyboardOpen(); }
    if (leaves) {
      const next = (at.nextElementSibling ?? at.previousElementSibling) as HTMLElement | null;
      focusNext.current = { gone: at.dataset.id!, to: next?.dataset.id ?? null };
    }
    button.click();
  };
  const shownItems = open[key];
  useEffect(() => {
    const f = focusNext.current;
    if (!f || !listEl.current) return;
    if (cards().some((c) => c.dataset.id === f.gone)) return;
    focusNext.current = null;
    focusCard(cards().find((c) => c.dataset.id === f.to));
  }, [shownItems]);
  const listing = !props.reading && !props.todos && !show && Array.isArray(shownItems) && shownItems.length > 0;
  // back from reading one with o: focus goes to that card again, so j and k go on from there
  useEffect(() => {
    if (!listing || !lastRead) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const card = cards().find((c) => c.dataset.id === lastRead);
    lastRead = null;
    focusCard(card);
  }, [listing]);
  useShortcuts("help.inbox", [
    { key: "j", label: "help.inboxNext", when: listing, run: () => move(1) },
    { key: "k", label: "help.inboxPrev", when: listing, run: () => move(-1) },
    { key: "o", label: "help.inboxRead", when: listing, run: press("o") },
    { key: "v", label: "help.inboxOriginal", when: listing, run: () => current()?.querySelector<HTMLAnchorElement>(".inbox-original")?.click() },
    { key: "t", label: "help.inboxTranslate", when: listing && !__TRIAL__, run: press("t") },
    { key: "e", label: "help.inboxKeep", when: listing, run: () => {
      const at = current();
      const next = (at?.nextElementSibling ?? at?.previousElementSibling) as HTMLElement | null | undefined;
      // the focus goes on only once a folder is picked (keep), not when the menu is closed
      keyedKeep.current = at ? { gone: at.dataset.id!, to: next?.dataset.id ?? null } : null;
      at?.querySelector<HTMLButtonElement>(".keep-menu .menu-button:not(:disabled)")?.click();
    } },
    { key: "s", label: "help.inboxSkip", when: listing, run: press("s", true) },
    { key: "z", label: "help.inboxUndo", when: !props.reading && !props.todos && !!skipped, run: () => { if (skipped) void undoSkip(skipped); } },
  ]);

  /**
   * what matters less on a waiting card, as icons at the right end of the line under its title, their words on hover,
   * focus or a tap (2026-12-12): its full text fetched or translated, how long it has left as a ring
   */
  const statusIcons = (item: InboxItem, left: number, running: boolean) => (
    <span className="inbox-icons">
      {!running && item.article && (item.article.translatedAt !== undefined
        ? <InfoTip className="inbox-icon inbox-full" label={t("reader.translated")} icon={<TranslateIcon size={16} />}>{t("reader.translated")}</InfoTip>
        : <InfoTip className="inbox-icon inbox-full" label={t("reader.fetched")} icon={<NoteIcon />}>{t("reader.fetched")}</InfoTip>)}
      <InfoTip className={left <= SOON_DAYS ? "inbox-icon inbox-left soon" : "inbox-icon inbox-left"} label={t("reader.daysLeft", { n: left })}
        icon={<DaysRing left={left} total={INBOX_DAYS} />}>{t("reader.daysLeft", { n: left })}</InfoTip>
    </span>
  );
  /** one card of what waits: read it, translate it, put it in 文件 or skip it */
  const pendingCard = (item: InboxItem) => {
    const left = daysLeft(item, now);
    const run = translating[item.id]?.progress;
    const running = run?.state === "running" || run?.state === "queued";
    // the trial has no AI; an HTML article is only read
    const translatable = !__TRIAL__ && item.article?.format !== "html";
    return (
      <li key={item.id} className="inbox-item" data-id={item.id}
        data-grows={item.article && `/inbox/read/${encodeURIComponent(item.article.id)}`}>
        <EntryBody item={item} icons={statusIcons(item, left, running)} onRead={() => void read(item, true)} {...(error?.id === item.id ? { error: error.text } : {})} />
        <div className="inbox-actions">
          <button type="button" className="primary" data-key="o" disabled={busy.has(item.id)} aria-describedby={`inbox-title-${item.id}`}
            onClick={() => void read(item)}>{busy.has(item.id) ? t("reader.working") : t("reader.read")}</button>
          {/* an episode: once its transcript is in (made where it is read); translated already: again only once its
              text changed (a failed run again still offers 再翻一次) */}
          {translatable && !running && offersTranslation({
            audio: !!item.audio || !!item.article?.audio, transcript: !!item.article?.transcript,
            translatedAt: item.article?.translatedAt, updatedAt: item.article?.updatedAt, failed: run?.state === "failed",
          }) && (
            <button type="button" data-key="t" disabled={busy.has(item.id)} aria-describedby={`inbox-title-${item.id}`}
              onClick={() => void translate(item)}>{run?.state === "failed" ? t("reader.retranslate") : t("reader.translate")}</button>
          )}
          <KeepMenu plain disabled={busy.has(item.id)} onKeep={(folderId, name) => void keep(item, folderId, name)} />
          <button type="button" data-key="s" disabled={busy.has(item.id)} aria-describedby={`inbox-title-${item.id}`}
            onClick={() => void skip(item)}>{t("reader.skip")}</button>
          <span className="inbox-status muted">
            {running && (
              <span className="inbox-translating" role="status">
                {run.state === "queued" ? t("reader.queued") : t("reader.translating", { done: run.done, total: run.total })}
                <button type="button" className="link" onClick={() => void cancelTranslation(item.id)}>{t("ui.cancel")}</button>
              </span>
            )}
            {run?.state === "failed" && <span className="inbox-translate-failed" role="alert">{translationFailureText(run.reason)}</span>}
          </span>
        </div>
        <EntryPicture item={item} />
      </li>
    );
  };
  const entryList = (entries: InboxItem[]) => {
    const list = fullOnly ? entries.filter((i) => i.article) : entries;
    if (list.length === 0 && fullOnly) return <p className="muted">{t("reader.noFull")}</p>;
    return (
      <>
        <ul className="inbox-list" ref={listEl}>
          {list.map(pendingCard)}
        </ul>
        <MakeRoom key={key} items=".inbox-list > li" of={list.map((i) => i.id).join()} />
      </>
    );
  };
  const loading = (entries: (typeof open)[string] | undefined) => (
    <>
      {entries === "loading" && <Loading />}
      {entries === "failed" && <p className="error">{t("reader.loadFailed")}</p>}
    </>
  );

  const sections = feeds ? inboxSections(feeds, groups) : [];
  // a subscription is moved by dragging it onto another group (on a desktop; 管理訂閱 has the same choice for everyone)
  const grouped = groups.length > 0;
  const feedItem = (f: FeedListItem) => (
    <li key={f.id}>
      <Link href={inboxHref(f.id, show)} aria-current={f.id === feedId ? "page" : undefined} onClick={props.onPicked}
        {...(grouped ? {
          draggable: true,
          onDragStart: (e: DragEvent) => {
            e.dataTransfer.setData(DRAG_TYPE, f.id);
            e.dataTransfer.effectAllowed = "move";
            setDragging(f);
          },
          onDragEnd: () => setDragging(null),
        } : {})}>
        <FeedMark feed={f} />
        <span className="inbox-side-name">{f.title}</span>
        {f.unread > 0 && <Count n={f.unread} />}
      </Link>
    </li>
  );
  // what was sent in: as a subscription, in 待處理 or 全部 as the inbox is now
  const sourceItem = (c: InboxSourceCount) => (
    <li key={sourceKey(c.source)}>
      <Link href={sourceHref(c.source, show)} aria-current={!feedId && source === c.source ? "page" : undefined} onClick={props.onPicked}>
        <span className="inbox-side-name">{sourceName(c.source)}</span>
        {c.unread > 0 && <Count n={c.unread} />}
      </Link>
    </li>
  );
  // on a phone the header already says 收件匣: the heading says what is shown of it
  const heading = feedId ? selected?.title ?? t("reader.inbox") : source !== undefined ? sourceName(source) : phone ? t("reader.all") : t("reader.inbox");
  const headCount = feedId ? selected?.unread : source !== undefined ? sentWaiting(source) : total;

  const sideBox = useRef<HTMLElement>(null);
  useSlidingMark(sideBox, 'a[aria-current="page"]');
  const viewsBox = useRef<HTMLElement>(null);
  useSlidingMark(viewsBox, '[aria-current="page"]', "::after");

  const manage = () => (__TRIAL__ ? showSiteOnly("feeds") : setManaging(true));
  return (
    <>
      {feeds && <MakeRoom items=".inbox-side li" of={sections.map((s) => `${s.key}:${collapsed.has(s.key) ? "" : s.feeds.map((f) => f.id).join()}`).join(";")} />}
      <nav ref={sideBox} className="inbox-side area-side" aria-label={t("reader.feeds")}>
        {/* the drawer's top on a phone: 管理訂閱, and closing it (as the reading area's tree has 新增 and 收合) */}
        {props.side && (
          <div className="inbox-side-head">
            <button type="button" className="sm" onClick={manage}>{t("reader.manageFeeds")}</button>
            <button type="button" className="icon-button inbox-side-close" aria-label={t("reader.hideFeeds")} title={t("reader.hideFeeds")}
              onClick={props.side.dismiss}><FoldLeftIcon /></button>
          </div>
        )}
        <ul>
          {/* 待辦, 全部 and what was sent in (and the subscriptions, when there are no groups): one card on a phone */}
          <li className="inbox-side-top">
            <ul>
              <li>
                <Link href={todosHref()} aria-current={props.todos ? "page" : undefined} onClick={props.onPicked}>
                  <span className="inbox-side-name">{t("todos.title")}</span>
                  {!!todos.open?.length && (
                    <><span className="inbox-side-count" aria-hidden="true">{todos.open.length}</span><span className="visually-hidden">{t("todos.nHidden", { n: todos.open.length })}</span></>
                  )}
                </Link>
              </li>
              <li>
                <Link href={inboxHref(undefined, show)} aria-current={!feedId && source === undefined && !props.reading && !props.todos ? "page" : undefined} onClick={props.onPicked}>
                  <span className="inbox-side-name">{t("reader.all")}</span>
                  {total > 0 && <Count n={total} />}
                </Link>
              </li>
              {sources.map(sourceItem)}
              {!grouped && sections[0]?.feeds.map(feedItem)}
            </ul>
          </li>
          {grouped && sections.map((sec) => (
            <SideGroup key={sec.key} section={sec} collapsed={collapsed.has(sec.key)} onToggle={() => toggle(sec.key)}
              accepts={!!dragging && (dragging.groupId ?? UNGROUPED) !== sec.key}
              onDrop={() => { if (dragging) void moveTo(dragging, sec.group?.id ?? null); setDragging(null); }}>
              {sec.feeds.map(feedItem)}
            </SideGroup>
          ))}
        </ul>
        {sideError && <p className="error" role="alert">{sideError}</p>}
        {/* the trial's subscriptions are fixed: its 管理訂閱 says it is the site's */}
        <div className="inbox-side-actions">
          <button type="button" onClick={manage}>{t("reader.manageFeeds")}</button>
        </div>
      </nav>
      {props.reading ?? (props.todos ? (
        <TodosView todos={todos} ended={props.todos === "ended"} {...(props.side ? { side: props.side } : {})} />
      ) : (
      <div className="inbox">
        <div className="inbox-head">
          {props.side && (
            <button type="button" className="layout-toggle inbox-side-open" aria-label={t("reader.showFeeds")} title={t("reader.showFeeds")}
              aria-expanded={props.side.open} onClick={props.side.toggle}><TreeIcon /></button>
          )}
          <h1 tabIndex={-1}>{heading}</h1>
          {!show && headCount !== undefined && headCount > 0 && <span className="inbox-head-count muted">{t("reader.articlesN", { n: headCount })}</span>}
          <InfoTip label={t("reader.inboxInfo")}>
            {show
              ? t("reader.inboxRecent", { days: INBOX_DAYS })
              : <>
                {t("reader.inboxExpire", { days: INBOX_DAYS })}
                <br />{t("reader.fullNote")}</>}
          </InfoTip>
          <span className="inbox-head-actions">
            {selected && !show && (
              <button type="button" disabled={busy.has(selected.id) || selected.unread === 0} aria-label={t("reader.skipAllOf", { title: selected.title })}
                onClick={() => void skipAll(selected)}>{t("reader.skipAll")}</button>
            )}
            <button type="button" className="inbox-manage" onClick={manage}>{t("reader.manageFeeds")}</button>
          </span>
        </div>
        <nav ref={viewsBox} className="tabs inbox-views" aria-label={t("reader.inboxView")}>
          {([[undefined, t("reader.pending")], ["all", t("reader.all")]] as const).map(([v, label]) => (
            <Link key={label} href={source !== undefined ? sourceHref(source, v) : inboxHref(feedId, v)}
              aria-current={show === v ? "page" : undefined}>{label}</Link>
          ))}
        </nav>
        {!show && (
          <div className="inbox-filter" role="group" aria-label={t("reader.filter")}>
            <button type="button" className="chip" aria-pressed={!fullOnly} onClick={() => setFullOnly(false)}>{t("reader.all")}</button>
            <button type="button" className="chip" aria-pressed={fullOnly} onClick={() => setFullOnly(true)}>{t("reader.withFull")}</button>
          </div>
        )}
        {kept && (
          <p ref={leaving} className="toast inbox-saved" role="status">
            {kept.text}{" "}
            <button type="button" className="link" onClick={() => props.onOpenArticle(kept.articleId)}>{t("reader.open")}</button>
          </p>
        )}
        {/* a toast, not a line at the top of the list: after skipping a card far down, the line would be off the screen */}
        {skipped && (
          <p ref={leaving} className="toast inbox-skipped" role="status">
            {t("reader.skippedTitle", { title: skipped.article?.title ?? skipped.title })}{" "}
            <button type="button" className="link" onClick={() => void undoSkip(skipped)}>{t("reader.undo")}</button>
          </p>
        )}
        {failed && <p className="error">{t("reader.inboxLoadFailed")}</p>}
        {feeds === null && !failed && <Loading size="sm" />}
        {show ? (
          feeds && (!feedId || selected ? (
            <>
              {loading(open[key])}
              {Array.isArray(open[key]) && (
                <InboxHandled key={key} {...(feedId ? { feedId } : {})} {...(source !== undefined ? { source, sourceName: sourceName(source) } : {})}
                  pending={open[key] as InboxItem[]}
                  pendingCard={pendingCard} revision={handledRev} onOpenArticle={props.onOpenArticle}
              onKept={(article) => setKept({ text: t("reader.keptTitle", { title: article.title }), articleId: article.id })}
                  onRestored={() => { load(); props.onChanged(); }} />
              )}
            </>
          ) : (
            <p className="muted">{t("reader.feedMissing")}<Link href={inboxHref(undefined, show)} className="button-link sm">{t("reader.backToAll")}</Link></p>
          ))
        ) : feedId ? (
          feeds && (selected ? (
            <>
              {error?.id === selected.id && <p className="error" role="alert">{error.text}</p>}
              {loading(open[selected.id])}
              {Array.isArray(open[selected.id]) && (open[selected.id] as InboxItem[]).length === 0
                ? selected.unread === 0 && <p className="muted">{t("reader.feedNothing")}</p>
                : Array.isArray(open[selected.id]) && entryList(open[selected.id] as InboxItem[])}
            </>
          ) : (
            <p className="muted">{t("reader.feedMissing")}<Link href={inboxHref()} className="button-link sm">{t("reader.backToAll")}</Link></p>
          ))
        ) : (
          <>
            {feeds !== null && Array.isArray(open[key]) && (open[key] as InboxItem[]).length === 0 && (
              <p className="muted">
                {source !== undefined ? t("reader.sourceNothing", { name: sourceName(source) })
                  : feeds.length === 0 && sentWaiting(undefined) === 0
                    ? __TRIAL__ ? t("reader.feedsNotRead") : t("reader.noFeedsYet")
                    : t("reader.inboxEmpty")}
              </p>
            )}
            {loading(open[key])}
            {Array.isArray(open[key]) && (open[key] as InboxItem[]).length > 0 && entryList(open[key] as InboxItem[])}
          </>
        )}
      </div>
      ))}
      {managing && !__TRIAL__ && <FeedsDialog onClose={() => setManaging(false)} onChanged={() => { load(); props.onChanged(); }} />}
    </>
  );
}

/** the card read last with the o key, for putting focus back on it when the list comes back */
let lastRead: string | null = null;
