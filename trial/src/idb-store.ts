/**
 * The trial's database, kept in the browser's IndexedDB: the whole file under "db" with its generation, and the one
 * before the last upgrade under "previous". Saves are checked and written in one transaction, durable ("strict": the
 * browser flushes before it says done).
 */
import { StaleGeneration, type Saved, type TrialStore } from "./trial-db";

const DB_NAME = "think-trial";
const KV = "kv";

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export function createIdbStore(idb: IDBFactory = indexedDB): TrialStore & { previous(): Promise<Saved | undefined> } {
  let opened: Promise<IDBDatabase> | undefined;
  const database = () => (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = idb.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(KV);
    req.onsuccess = () => {
      const db = req.result;
      // another version asks for the database (a newer trial): let it go, and open it again on the next request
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

  async function transaction<T>(mode: IDBTransactionMode, work: (kv: IDBObjectStore, tx: IDBTransaction) => Promise<T>): Promise<T> {
    const db = await database();
    const tx = db.transaction(KV, mode, { durability: "strict" });
    const finished = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("aborted"));
    });
    // should `work` fail first, the transaction's own failure is not left unhandled
    finished.catch(() => {});
    const result = await work(tx.objectStore(KV), tx);
    await finished;
    return result;
  }

  const read = (key: string) => transaction("readonly", (kv) => done(kv.get(key) as IDBRequest<Saved | undefined>));

  return {
    load: () => read("db"),
    previous: () => read("previous"),
    async save(bytes, generation) {
      let stale = false;
      const next = await transaction("readwrite", (kv, tx) => new Promise<number>((resolve, reject) => {
        const get = kv.get("db") as IDBRequest<Saved | undefined>;
        get.onerror = () => reject(get.error);
        get.onsuccess = () => {
          if ((get.result?.generation ?? 0) !== generation) {
            stale = true;
            tx.abort();
            resolve(generation);
            return;
          }
          const put = kv.put({ bytes, generation: generation + 1 } satisfies Saved, "db");
          put.onerror = () => reject(put.error);
          put.onsuccess = () => resolve(generation + 1);
        };
      })).catch((err) => {
        if (stale) throw new StaleGeneration();
        throw err;
      });
      return next;
    },
    async keepPrevious() {
      await transaction("readwrite", async (kv) => {
        const current = await done(kv.get("db") as IDBRequest<Saved | undefined>);
        if (current) await done(kv.put(current, "previous"));
      });
    },
    async clear() {
      // an empty database at the next generation: a worker that read before can never save over what follows
      return transaction("readwrite", async (kv) => {
        const current = await done(kv.get("db") as IDBRequest<Saved | undefined>);
        const next = (current?.generation ?? 0) + 1;
        await done(kv.put({ bytes: new Uint8Array(0), generation: next } satisfies Saved, "db"));
        // the copy from before an upgrade is the visitor's words too
        await done(kv.delete("previous"));
        return next;
      });
    },
  };
}
