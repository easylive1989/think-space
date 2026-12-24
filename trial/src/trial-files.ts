/**
 * The trial's files (2026-12-19): the pictures put on its boards and in its notes, kept in the browser's IndexedDB
 * beside its database (in a database of their own, "think-trial-files"). What a file is (its size, its sha256) is in
 * SQLite's `files` table, as on the server; its bytes are here, under `<id>.<variant>`. They have a limit of their own,
 * apart from the database's 16 MB.
 */

/** what the files may take, all of them together */
export const FILES_LIMIT_BYTES = 100 * 1024 * 1024;

export interface StoredFile { bytes: Uint8Array; type: string }

export interface TrialFiles {
  put(key: string, file: StoredFile): Promise<void>;
  get(key: string): Promise<StoredFile | undefined>;
  delete(keys: string[]): Promise<void>;
  /** every key kept */
  keys(): Promise<string[]>;
  /** what they take, all together */
  usedBytes(): Promise<number>;
  /** 清空重來 */
  clear(): Promise<void>;
}

const DB_NAME = "think-trial-files";
const FILES = "files";
const SIZES = "sizes";

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export function createIdbFiles(idb: IDBFactory = indexedDB): TrialFiles {
  let opened: Promise<IDBDatabase> | undefined;
  const database = () => (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = idb.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(FILES);
      // each file's size alone, so adding them up never reads the files
      req.result.createObjectStore(SIZES);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        opened = undefined;
      };
      resolve(db);
    };
    req.onerror = () => {
      opened = undefined;
      reject(req.error);
    };
  }));

  async function transaction<T>(mode: IDBTransactionMode, work: (files: IDBObjectStore, sizes: IDBObjectStore) => Promise<T>): Promise<T> {
    const db = await database();
    const tx = db.transaction([FILES, SIZES], mode, { durability: "strict" });
    const finished = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("aborted"));
    });
    finished.catch(() => {});
    const result = await work(tx.objectStore(FILES), tx.objectStore(SIZES));
    await finished;
    return result;
  }

  return {
    put: (key, file) => transaction("readwrite", async (files, sizes) => {
      await Promise.all([done(files.put(file, key)), done(sizes.put(file.bytes.byteLength, key))]);
    }),
    get: (key) => transaction("readonly", (files) => done(files.get(key) as IDBRequest<StoredFile | undefined>)),
    delete: (keys) => transaction("readwrite", async (files, sizes) => {
      await Promise.all(keys.flatMap((key) => [done(files.delete(key)), done(sizes.delete(key))]));
    }),
    keys: () => transaction("readonly", async (_, sizes) => (await done(sizes.getAllKeys())).map(String)),
    usedBytes: () => transaction("readonly", async (_, sizes) => (await done(sizes.getAll() as IDBRequest<number[]>)).reduce((a, b) => a + b, 0)),
    clear: () => transaction("readwrite", async (files, sizes) => {
      await Promise.all([done(files.clear()), done(sizes.clear())]);
    }),
  };
}

/** the same in memory (the tests) */
export function memoryFiles(): TrialFiles & { map: Map<string, StoredFile> } {
  const map = new Map<string, StoredFile>();
  return {
    map,
    put: async (key, file) => { map.set(key, file); },
    get: async (key) => map.get(key),
    delete: async (keys) => { for (const k of keys) map.delete(k); },
    keys: async () => [...map.keys()],
    usedBytes: async () => [...map.values()].reduce((n, f) => n + f.bytes.byteLength, 0),
    clear: async () => { map.clear(); },
  };
}
