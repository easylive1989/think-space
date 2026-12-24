import type { ObjectStore } from "../../application/backup";
import { accountPrefix, accountSnapshotPrefix } from "../../domain/backup";

/**
 * 多帳號: one account's part of the bucket, laid out as the primary account's is at the top of the bucket: its keys
 * are put, read and listed under accounts/<id>/ (the prefix taken off again). Its daily snapshots are the exception:
 * they go under snapshots/accounts/<id>/, where the bucket's lifecycle rule for snapshots/ deletes them after 7 days
 */
export function accountObjectStore(objects: ObjectStore, accountId: string): ObjectStore {
  const prefix = accountPrefix(accountId);
  const snapshots = accountSnapshotPrefix(accountId);
  const keyOf = (key: string) => (key.startsWith("snapshots/") ? `${snapshots}${key.slice("snapshots/".length)}` : `${prefix}${key}`);
  return {
    put: (key, body, signal) => objects.put(keyOf(key), body, signal),
    get: (key, signal) => objects.get(keyOf(key), signal),
    delete: (key, signal) => objects.delete(keyOf(key), signal),
    async *list(signal) {
      for await (const o of objects.list(signal, prefix)) {
        if (o.key.startsWith(prefix)) yield { key: o.key.slice(prefix.length), size: o.size };
      }
      for await (const o of objects.list(signal, snapshots)) {
        if (o.key.startsWith(snapshots)) yield { key: `snapshots/${o.key.slice(snapshots.length)}`, size: o.size };
      }
    },
  };
}
