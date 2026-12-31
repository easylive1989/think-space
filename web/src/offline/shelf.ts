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
/** the site's pictures in them, each once: how big, and (apart, read only to draw it) the picture */
const IMAGES = "images";
const IMAGE_DATA = "imageData";
const ALL = [LIST, TEXTS, IMAGES, IMAGE_DATA, "meta"] as const;
/** `round`: which clearing it is after; `reached`: when the server last answered the owner */
const META = "meta";

/** how many of the articles read last are kept */
export const KEPT_MAX = 50;
/** how much their pictures may take; past it, those of the article read longest ago go first */
export const IMAGES_MAX = 200 * 1024 * 1024;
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
  /** 留在這台裝置: put here by the owner, and never let go for others */
  held?: true;
  /** the site's pictures in it (absent: kept before pictures were) */
  images?: string[];
}
interface KeptImage { id: string; bytes: number }
/** what of it is kept to be read: the page as it was drawn (cards/markdown.ts cleaned it) */
interface KeptWords {
  html: string;
  /** "html": a page of its own, shown in a frame (reader/HtmlArticleView.tsx) */
  format?: "html";
  highlights: DrawnHighlight[];
  summary?: string;
}
export type ArticleToKeep = Pick<KeptArticle, "id" | "place" | "title" | "version" | "savedAt" | "sourceUrl" | "until"> & Omit<KeptWords, "highlights"> & {
  /** absent: not known (now): those kept before stay */
  highlights?: DrawnHighlight[];
};
export type KeptWhole = KeptArticle & KeptWords & {
  /** its pictures that are here, by id */
  pictures: ReadonlyMap<string, Blob>;
};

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
    try { request = indexedDB.open(DB_NAME, 2); } catch (err) { return reject(err); }
    request.onupgradeneeded = () => {
      const there = request.result.objectStoreNames;
      for (const name of ALL) if (!there.contains(name)) request.result.createObjectStore(name, name === LIST || name === IMAGES ? { keyPath: "id" } : undefined);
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
type Stores = Record<(typeof ALL)[number], IDBObjectStore>;
/** one transaction over all of it: what is checked in it holds for what is written */
async function within<T>(mode: IDBTransactionMode, work: (s: Stores) => Promise<T>): Promise<T> {
  if (mustClear()) await clear();
  return transaction(mode, work);
}
async function transaction<T>(mode: IDBTransactionMode, work: (s: Stores) => Promise<T>): Promise<T> {
  const begin = async () => (await open()).transaction([...ALL], mode);
  // a connection the browser dropped (an app put away on a phone) says so only when it is used: a new one, once
  const tx = await begin().catch(() => { opened = null; return begin(); });
  const finished = done(tx);
  finished.catch(() => {});
  const result = await work(Object.fromEntries(ALL.map((name) => [name, tx.objectStore(name)])) as Stores);
  await finished;
  return result;
}
const list = (s: Stores) => asPromise<KeptArticle[]>(s.articles.getAll());
const drop = (s: Stores, id: string) => { s.articles.delete(id); s.texts.delete(id); };
const empty = (s: Stores) => { for (const name of ALL) s[name].clear(); };
const images = (s: Stores) => asPromise<KeptImage[]>(s.images.getAll());
const dropImage = (s: Stores, id: string) => { s.images.delete(id); s.imageData.delete(id); };
/** the pictures no article here has any more go */
async function sweepImages(s: Stores, articles: readonly KeptArticle[]): Promise<KeptImage[]> {
  const used = new Set(articles.flatMap((a) => a.images ?? []));
  const all = await images(s);
  for (const i of all) if (!used.has(i.id)) dropImage(s, i.id);
  return all.filter((i) => used.has(i.id));
}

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
/** being put here with 留在這台裝置 */
const holding = new Set<string>();

/** forgets everything kept here, whatever happens to the request that says so to the server */
export async function forgetShelf(): Promise<void> {
  round = Promise.resolve(undefined);
  holding.clear();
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
  holding.clear();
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
async function trim(s: Stores, all: KeptArticle[]): Promise<KeptArticle[]> {
  const now = Date.now();
  const inTime = all.filter((a) => a.held || a.until === undefined || a.until > now).sort((a, b) => b.readAt - a.readAt);
  const recent = new Set(inTime.filter((a) => !a.held).slice(0, KEPT_MAX));
  const stays = inTime.filter((a) => a.held || recent.has(a));
  const ids = new Set(stays.map((a) => a.id));
  for (const a of all) if (!ids.has(a.id)) drop(s, a.id);
  if (stays.length < all.length) await sweepImages(s, stays);
  return stays;
}

/** the address of one of the site's own pictures (server: file-routes.ts) */
export const SITE_IMAGE = /\/api\/files\/([A-Za-z0-9_-]{1,64})\/display/g;
const siteImages = (html: string) => [...new Set([...html.matchAll(SITE_IMAGE)].map((m) => m[1]!))];

/**
 * Keeps an article's pictures, one after another (the browser mostly has them, having drawn them). One there is no
 * room for, with only pictures of articles read since beside it, is left out.
 */
async function keepImages(article: string, wanted: readonly string[], mine: string): Promise<void> {
  if (!wanted.length) return;
  const here = new Set((await within("readonly", images)).map((i) => i.id));
  for (const id of wanted) {
    if (here.has(id)) continue;
    let data: ArrayBuffer, type: string;
    try {
      const res = await fetch(`/api/files/${id}/display`, { credentials: "same-origin" });
      type = res.headers.get("content-type") ?? "";
      if (!res.ok || !type.startsWith("image/")) continue;
      data = await res.arrayBuffer();
    } catch { return; /* the network went: the next time it is read */ }
    const bytes = data.byteLength;
    const goesOn = await within("readwrite", async (s) => {
      const all = await list(s);
      const owner = all.find((a) => a.id === article);
      if (await asPromise(s.meta.get("round")) !== mine || !owner?.images?.includes(id)) return false;
      if (!(await makeRoom(s, all, owner, bytes))) return true;
      s.images.put({ id, bytes } satisfies KeptImage);
      s.imageData.put({ type, data }, id);
      return true;
    });
    if (!goesOn) return;
  }
}
/** lets pictures go until `bytes` more fit, those of the articles read longest ago first; false when they do not */
async function makeRoom(s: Stores, all: readonly KeptArticle[], owner: KeptArticle, bytes: number): Promise<boolean> {
  const here = new Map((await sweepImages(s, all)).map((i) => [i.id, i.bytes]));
  let total = bytes + [...here.values()].reduce((n, b) => n + b, 0);
  const newestFirst = all.filter((a) => a.id !== owner.id && !a.held).sort((a, b) => b.readAt - a.readAt);
  while (total > IMAGES_MAX && newestFirst.length) {
    const oldest = newestFirst.pop()!;
    const stillUsed = new Set([owner, ...newestFirst, ...all.filter((a) => a.held)].flatMap((a) => a.images ?? []));
    for (const id of oldest.images ?? []) {
      if (stillUsed.has(id) || !here.has(id)) continue;
      dropImage(s, id);
      total -= here.get(id)!;
      here.delete(id);
    }
  }
  return total <= IMAGES_MAX;
}

/** makes room on a device that has none left: the pictures of the article read longest ago go; false when there are none to let go */
const freeSome = () => within("readwrite", async (s) => {
  const all = (await list(s)).sort((a, b) => a.readAt - b.readAt);
  const here = new Set((await images(s)).map((i) => i.id));
  for (const a of all) {
    const others = new Set(all.filter((o) => o !== a).flatMap((o) => o.images ?? []));
    const its = a.held ? [] : (a.images ?? []).filter((id) => here.has(id) && !others.has(id));
    for (const id of its) dropImage(s, id);
    if (its.length) return true;
  }
  return false;
}).catch(() => false);

/** keeps an article just read (again: as it is now); done once its words are here, its pictures too unless `picturesLater` */
export async function keepArticle({ html, format, highlights, summary, ...about }: ArticleToKeep, picturesLater = false): Promise<void> {
  if (!offlineOn()) return;
  const mine = await round;
  if (!mine) outOfRound = true;
  if (!mine || gone.has(about.id)) return;
  const now = Date.now();
  const wanted = siteImages(html);
  const put = () => within("readwrite", async (s) => {
    if (await asPromise(s.meta.get("round")) !== mine) { outOfRound = true; return; }
    // (a page open since before it was changed elsewhere has an older one)
    const had = await asPromise<KeptArticle | undefined>(s.articles.get(about.id));
    if (had && had.version > about.version) return;
    const drawnOver = highlights ?? (await asPromise<KeptWords | undefined>(s.texts.get(about.id)))?.highlights ?? [];
    const words: KeptWords = { html, highlights: drawnOver, ...(format && { format }), ...(summary && { summary }) };
    const bytes = new Blob([JSON.stringify(words)]).size;
    s.meta.put(now, "reached");
    s.articles.put({ ...about, readAt: now, bytes, images: wanted, ...((had?.held || holding.has(about.id)) && { held: true as const }) } satisfies KeptArticle);
    s.texts.put(words, about.id);
    const left = await trim(s, await list(s));
    if (had?.images?.some((id) => !wanted.includes(id))) await sweepImages(s, left);
  });
  for (let tries = 0; ; tries++) {
    try { await put(); break; } catch { if (tries === KEPT_MAX || !(await freeSome())) return; /* the article is read all the same */ }
  }
  const pictures = keepImages(about.id, wanted, mine).catch(() => {});
  if (!picturesLater) await pictures;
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
  return within("readonly", async (s) => {
    const words = await asPromise<KeptWords | undefined>(s.texts.get(id));
    if (!words) return undefined;
    const pictures = new Map<string, Blob>();
    for (const image of about.images ?? []) {
      const kept = await asPromise<{ type: string; data: ArrayBuffer } | undefined>(s.imageData.get(image));
      if (kept) pictures.set(image, new Blob([kept.data], { type: kept.type }));
    }
    return { ...about, ...words, pictures };
  }).catch(() => undefined);
}
export async function shelfUse(): Promise<{ count: number; held: number; bytes: number }> {
  const all = await keptArticles();
  const pictures = all.length ? await within("readonly", images).catch(() => []) : [];
  return { count: all.length, held: all.filter((a) => a.held).length, bytes: [...all, ...pictures].reduce((n, a) => n + a.bytes, 0) };
}

/** one kept here is read, with no network */
export async function readOffline(id: string): Promise<void> {
  await within("readwrite", async (s) => {
    const about = await asPromise<KeptArticle | undefined>(s.articles.get(id));
    if (about) s.articles.put({ ...about, readAt: Date.now() });
  }).catch(() => {});
}
/** deleted, skipped or taken off here, and not read from the server since: a page still showing one does not put it back */
const gone = new Set<string>();
/** the server gave the owner this article */
export function articleRead(id: string): void {
  gone.delete(id);
  if (!outOfRound || !offlineOn()) return;
  outOfRound = false;
  round = rejoin().catch(() => undefined);
}
/** the article is gone (deleted, skipped), or taken off this device by the owner: opened again, it is one of those read last */
export async function dropArticle(id: string): Promise<boolean> {
  gone.add(id);
  holding.delete(id);
  if (!offlineOn()) return true;
  return within("readwrite", async (s) => { drop(s, id); await sweepImages(s, await list(s)); return true; }).catch(() => false);
}
/** 文件 as the server listed it, asked at `askedAt`: those deleted elsewhere go */
export async function stillInDocs(ids: readonly string[], askedAt: number): Promise<void> {
  if (!offlineOn()) return;
  const there = new Set(ids);
  await within("readwrite", async (s) => {
    const all = await list(s);
    const left = all.filter((a) => a.place !== "docs" || a.savedAt >= askedAt || there.has(a.id));
    if (left.length === all.length) return;
    for (const a of all) if (!left.includes(a)) drop(s, a.id);
    await sweepImages(s, left);
  }).catch(() => {});
}

/** the articles drawn on this page, each putting itself here again when asked (use-keep-offline.ts) */
const drawn = new Set<(id: string) => Promise<void>>();
export function onHold(keep: (id: string) => Promise<void>): () => void {
  drawn.add(keep);
  return () => { drawn.delete(keep); };
}
export const isHeld = async (id: string): Promise<boolean> => (await keptArticles()).some((a) => a.id === id && a.held);
/** 留在這台裝置: whether it is here now (its pictures may still be on their way) */
export async function holdArticle(id: string): Promise<boolean> {
  holding.add(id);
  gone.delete(id);
  await Promise.all([...drawn].map((keep) => keep(id)));
  // (one being edited is not drawn: as it was kept last)
  await within("readwrite", async (s) => {
    const about = await asPromise<KeptArticle | undefined>(s.articles.get(id));
    if (about && !about.held) s.articles.put({ ...about, held: true });
  }).catch(() => {});
  // (from now on what is kept says so itself)
  holding.delete(id);
  return isHeld(id);
}
