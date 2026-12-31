import type { DrawnHighlight } from "../highlights/draw";
import { deviceStorage } from "../ui/device-storage";

/**
 * The articles this device keeps to be read with no network (離線閱讀, docs/adr/0141-offline-articles.md), in
 * IndexedDB. Only where the owner turned it on, on this device; written by the page as an article is read, and read
 * only when the server cannot be reached. Cleared as the owner signs out, as the server says there is no session, as
 * it is turned off, and after KEEP_DAYS without the server.
 *
 * Part of every page's first download, so that clearing it never waits for (nor fails with) another file.
 */
const KEY = "think.offline";
/** it is to be cleared, and has not been yet: nothing in it is shown or added to until it is */
const CLEAR = "think.offline.clear";
const DB_NAME = "think-offline";
/** about each article: what the list shows */
const LIST = "articles";
/** each article's words, read only to read it */
const TEXTS = "texts";
/** `round`: which clearing it is after; `reached`: when the server last answered the owner */
const META = "meta";

/** how many of the articles read last are kept */
export const KEPT_MAX = 50;
/** as long as a session lasts (server: SESSION_TTL) */
export const KEEP_DAYS = 30;
const KEEP_MS = KEEP_DAYS * 86_400_000;

/** an article as the list has it */
export interface KeptArticle {
  id: string;
  place: "docs" | "inbox";
  title: string;
  sourceUrl?: string;
  version: number;
  /** when the server had it so */
  savedAt: number;
  readAt: number;
  /** an article of the inbox: when it leaves the inbox, and this device */
  until?: number;
  bytes: number;
}
/** what of it is kept to be read: the page as it was drawn (cards/markdown.ts cleaned it) */
interface KeptWords {
  html: string;
  /** "html": a page of its own, shown in a frame (reader/HtmlArticleView.tsx) */
  format?: "html";
  highlights: DrawnHighlight[];
  summary?: string;
}
export type ArticleToKeep = Pick<KeptArticle, "id" | "place" | "title" | "version" | "savedAt" | "sourceUrl" | "until"> & KeptWords;
export type KeptWhole = KeptArticle & KeptWords;

/** the owner turned 離線閱讀 on, on this device; never in the trial, which has a Service Worker of its own */
export const offlineOn = (): boolean => {
  if (__TRIAL__) return false;
  try { return deviceStorage()?.getItem(KEY) === "on"; } catch { return false; }
};

const asPromise = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error);
});

let opened: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no IndexedDB here"));
    let request: IDBOpenDBRequest;
    try { request = indexedDB.open(DB_NAME, 1); } catch (err) { return reject(err); }
    request.onupgradeneeded = () => {
      request.result.createObjectStore(LIST, { keyPath: "id" });
      request.result.createObjectStore(TEXTS);
      request.result.createObjectStore(META);
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); opened = null; };
      request.result.onclose = () => { opened = null; };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("the shelf is blocked"));
  });
  opened.catch(() => { opened = null; });
  return opened;
}
type Stores = Record<typeof LIST | typeof TEXTS | typeof META, IDBObjectStore>;
/** one transaction over all of it: what is checked in it holds for what is written */
async function within<T>(mode: IDBTransactionMode, work: (s: Stores) => Promise<T>): Promise<T> {
  if (mustClear()) await clear();
  return transaction(mode, work);
}
async function transaction<T>(mode: IDBTransactionMode, work: (s: Stores) => Promise<T>): Promise<T> {
  const begin = async () => (await open()).transaction([LIST, TEXTS, META], mode);
  // a connection the browser dropped (an app put away on a phone) says so only when it is used: a new one, once
  const tx = await begin().catch(() => { opened = null; return begin(); });
  const finished = done(tx);
  finished.catch(() => {});
  const result = await work({ [LIST]: tx.objectStore(LIST), [TEXTS]: tx.objectStore(TEXTS), [META]: tx.objectStore(META) } as Stores);
  await finished;
  return result;
}
const list = (s: Stores) => asPromise<KeptArticle[]>(s.articles.getAll());
const drop = (s: Stores, id: string) => { s.articles.delete(id); s.texts.delete(id); };
const empty = (s: Stores) => { s.articles.clear(); s.texts.clear(); s.meta.clear(); };

const mustClear = () => { try { return deviceStorage()?.getItem(CLEAR) === "1"; } catch { return false; } };
/** empties it, remembered until it is done: one that fails is done before anything else the next time */
async function clear(): Promise<void> {
  const storage = deviceStorage();
  try { storage?.setItem(CLEAR, "1"); } catch { /* cleared all the same */ }
  await transaction("readwrite", async (s) => empty(s));
  storage?.removeItem(CLEAR);
}

/**
 * Which clearing this page writes after. A page still open from before another one signed out has an old one, and what
 * it has on it is no longer kept.
 */
let round: Promise<string | undefined> = Promise.resolve(undefined);
const join = () => within("readwrite", async (s) => {
  s.meta.put(Date.now(), "reached");
  const now = await asPromise<string | undefined>(s.meta.get("round"));
  if (now) return now;
  // (not crypto.randomUUID: missing outside https)
  const made = `${Date.now()}-${Math.random()}`;
  s.meta.put(made, "round");
  return made;
});

/** another page began a new round (cleared, or signed in again): this one goes on in it. None: signed out */
const rejoin = () => within("readonly", (s) => asPromise<string | undefined>(s.meta.get("round")));
let outOfRound = false;

/** forgets everything kept here, whatever happens to the request that says so to the server */
export async function forgetShelf(): Promise<void> {
  round = Promise.resolve(undefined);
  if (!offlineOn()) return;
  try { await clear(); } catch { /* a device that keeps nothing; else done the next time (mustClear) */ }
}

/** the server answered who is looking: the owner, whose articles are kept from now on, or nobody, and nothing stays */
export function serverSaid(owner: boolean): void {
  if (!offlineOn()) return;
  if (owner) round = join().catch(() => undefined);
  else void forgetShelf();
}

/** turns it on or off on this device; off, nothing stays. Throws (and stays as it was) when it cannot be done */
export async function turnOffline(on: boolean): Promise<void> {
  round = Promise.resolve(undefined);
  await clear();
  const storage = deviceStorage();
  if (!on) { storage?.removeItem(KEY); return; }
  if (!storage) throw new Error("no storage here");
  storage.setItem(KEY, "on");
  round = join();
  await round;
  // Safari clears what a site keeps after 7 days without a visit, unless it is persistent (or on the home screen)
  try { await navigator.storage?.persist?.(); } catch { /* the browser's to grant */ }
}

/** what is over the limits goes: out of the inbox by now, or read longest ago */
function trim(s: Stores, all: KeptArticle[]): KeptArticle[] {
  const now = Date.now();
  const stays = all.filter((a) => a.until === undefined || a.until > now).sort((a, b) => b.readAt - a.readAt).slice(0, KEPT_MAX);
  const ids = new Set(stays.map((a) => a.id));
  for (const a of all) if (!ids.has(a.id)) drop(s, a.id);
  return stays;
}

/** keeps an article just read (again: as it is now) */
export async function keepArticle({ html, format, highlights, summary, ...about }: ArticleToKeep): Promise<void> {
  if (!offlineOn()) return;
  const mine = await round;
  if (!mine || gone.has(about.id)) return;
  const now = Date.now();
  const words: KeptWords = { html, highlights, ...(format && { format }), ...(summary && { summary }) };
  const bytes = new Blob([JSON.stringify(words)]).size;
  try {
    await within("readwrite", async (s) => {
      if (await asPromise(s.meta.get("round")) !== mine) { outOfRound = true; return; }
      // (a page open since before it was changed elsewhere has an older one)
      const had = await asPromise<KeptArticle | undefined>(s.articles.get(about.id));
      if (had && had.version > about.version) return;
      s.meta.put(now, "reached");
      s.articles.put({ ...about, readAt: now, bytes } satisfies KeptArticle);
      s.texts.put(words, about.id);
      trim(s, await list(s));
    });
  } catch { /* no room, or a device that keeps nothing: the article is read all the same */ }
}

/** the articles kept, the last read first */
export async function keptArticles(): Promise<KeptArticle[]> {
  if (!offlineOn()) return [];
  try {
    return await within("readwrite", async (s) => {
      const reached = await asPromise<number | undefined>(s.meta.get("reached"));
      if (reached === undefined || Date.now() - reached > KEEP_MS) { empty(s); return []; }
      return trim(s, await list(s));
    });
  } catch { return []; }
}
export async function keptArticle(id: string): Promise<KeptWhole | undefined> {
  const about = (await keptArticles()).find((a) => a.id === id);
  if (!about) return undefined;
  const words = await within("readonly", (s) => asPromise<KeptWords | undefined>(s.texts.get(id))).catch(() => undefined);
  return words && { ...about, ...words };
}
export async function shelfUse(): Promise<{ count: number; bytes: number }> {
  const all = await keptArticles();
  return { count: all.length, bytes: all.reduce((n, a) => n + a.bytes, 0) };
}

/** one kept here is read, with no network */
export async function readOffline(id: string): Promise<void> {
  await within("readwrite", async (s) => {
    const about = await asPromise<KeptArticle | undefined>(s.articles.get(id));
    if (about) s.articles.put({ ...about, readAt: Date.now() });
  }).catch(() => {});
}
/** deleted or skipped here, and not read from the server since: a page still showing one does not put it back */
const gone = new Set<string>();
/** the server gave the owner this article */
export function articleRead(id: string): void {
  gone.delete(id);
  if (!outOfRound || !offlineOn()) return;
  outOfRound = false;
  round = rejoin().catch(() => undefined);
}
/** the article is gone (deleted, skipped) */
export async function dropArticle(id: string): Promise<void> {
  gone.add(id);
  if (offlineOn()) await within("readwrite", async (s) => drop(s, id)).catch(() => {});
}
/** 文件 as the server listed it, asked at `askedAt`: those deleted elsewhere go */
export async function stillInDocs(ids: readonly string[], askedAt: number): Promise<void> {
  if (!offlineOn()) return;
  const there = new Set(ids);
  await within("readwrite", async (s) => {
    for (const a of await list(s)) if (a.place === "docs" && a.savedAt < askedAt && !there.has(a.id)) drop(s, a.id);
  }).catch(() => {});
}
