import { KEY_OWNERS, isKeyOwner, keyHint, type KeyOwner, type RequestKeys } from "@think/shared";

/**
 * The owner's AI keys, kept in this browser alone (docs/superpowers/specs/2026-11-18-browser-ai-keys-design.md): the
 * server keeps none, and gets one only with the request that needs it. Each key is encrypted with AES-GCM under a key
 * WebCrypto made that cannot be exported, kept beside it in IndexedDB. That keeps a key out of sight of someone
 * leafing through the browser's files; it does not stop a copy of the whole browser profile, nor a script running on
 * this site: both can ask the browser to decrypt. Storage is per origin, so every address of the site has its own.
 *
 * Only the settings page and the moment a job is sent load this module (dynamic import): never the canvas, never a
 * visitor's page.
 */
const DB_NAME = "think-ai-keys";
const STORE = "vault";
const WRAPPING = "wrapping-key";
const recordOf = (owner: KeyOwner) => `key:${owner}`;

interface Sealed { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }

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
    if (typeof indexedDB === "undefined" || !globalThis.crypto?.subtle) return reject(new Error("no IndexedDB or WebCrypto here"));
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, 1);
    } catch (err) {
      return reject(err);
    }
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
    request.onsuccess = () => {
      // another tab upgrading or deleting it: let go, and open again when next asked
      request.result.onversionchange = () => { request.result.close(); opened = null; };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("the vault is blocked"));
  });
  opened.catch(() => { opened = null; });
  return opened;
}

const read = async <T>(db: IDBDatabase, key: string) => asPromise<T | undefined>(db.transaction(STORE).objectStore(STORE).get(key));

/** the key every AI key is sealed with: made the first time one is, and never able to leave WebCrypto */
async function wrappingKey(db: IDBDatabase, make: boolean): Promise<CryptoKey | undefined> {
  const kept = await read<CryptoKey>(db, WRAPPING);
  if (kept || !make) return kept;
  const made = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const tx = db.transaction(STORE, "readwrite");
  // add, not put: when another tab made one in the meantime, that one stands
  tx.objectStore(STORE).add(made, WRAPPING).onerror = (e) => { e.preventDefault(); e.stopPropagation(); };
  await done(tx);
  return read<CryptoKey>(db, WRAPPING);
}

const listeners = new Set<() => void>();
const changed = () => { for (const l of [...listeners]) l(); };
/** hears every change made from this page (a key saved, removed, all cleared); returns how to stop listening */
export function onKeysChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** false where this browser cannot keep a key (no IndexedDB: some private windows) */
export async function vaultAvailable(): Promise<boolean> {
  try {
    await open();
    return true;
  } catch {
    return false;
  }
}

/** every key this browser has; none where it cannot keep any. One it can no longer read is left out */
export async function getKeys(): Promise<RequestKeys> {
  const keys: RequestKeys = {};
  let db: IDBDatabase;
  try {
    db = await open();
  } catch {
    return keys;
  }
  const wrapping = await wrappingKey(db, false);
  if (!wrapping) return keys;
  await dropRetired(db);
  for (const owner of KEY_OWNERS) {
    const sealed = await read<Sealed>(db, recordOf(owner));
    if (!sealed) continue;
    try {
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: sealed.iv }, wrapping, sealed.data);
      const key = new TextDecoder().decode(plain);
      if (key) keys[owner] = key;
    } catch {
      // sealed with a key that is gone: as good as not there (saving it again puts it right)
    }
  }
  return keys;
}

/** whose keys are no longer used: Gemini's (taken out of the site 2026-11-25), forgotten the next time the keys are read */
const RETIRED = ["google"];
async function dropRetired(db: IDBDatabase): Promise<void> {
  const there = await Promise.all(RETIRED.map((owner) => read(db, `key:${owner}`)));
  if (!there.some(Boolean)) return;
  const tx = db.transaction(STORE, "readwrite");
  for (const owner of RETIRED) tx.objectStore(STORE).delete(`key:${owner}`);
  await done(tx);
}

/** a key's start and last four characters, for the settings page; undefined when there is none */
export async function hintOf(owner: KeyOwner): Promise<string | undefined> {
  return (await hints())[owner];
}

export async function hints(): Promise<Partial<Record<KeyOwner, string>>> {
  const out: Partial<Record<KeyOwner, string>> = {};
  for (const [owner, key] of Object.entries(await getKeys())) if (isKeyOwner(owner) && key) out[owner] = keyHint(key);
  return out;
}

/** keeps a key (tried with the server first, by the settings page). Throws where this browser cannot keep one */
export async function setKey(owner: KeyOwner, key: string): Promise<void> {
  const db = await open();
  const wrapping = await wrappingKey(db, true);
  if (!wrapping) throw new Error("no key to seal with");
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrapping, new TextEncoder().encode(key.trim()));
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).put({ iv, data } satisfies Sealed, recordOf(owner));
  await done(tx);
  // Safari clears a site's IndexedDB after 7 days without a visit unless the storage is persistent
  try { await globalThis.navigator?.storage?.persist?.(); } catch { /* the browser's to grant */ }
  changed();
}

export async function removeKey(owner: KeyOwner): Promise<void> {
  const db = await open();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).delete(recordOf(owner));
  await done(tx);
  changed();
}

/** forgets every key and the key they were sealed with (signing out); nothing to do where none can be kept */
export async function clearKeys(): Promise<void> {
  let db: IDBDatabase;
  try {
    db = await open();
  } catch {
    return;
  }
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).clear();
  await done(tx);
  changed();
}
