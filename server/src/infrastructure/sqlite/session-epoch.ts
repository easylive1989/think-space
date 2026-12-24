import type Database from "better-sqlite3";
import type { SessionEpochs } from "../../auth/session";

const KEY = "session.epoch";

/**
 * The session epoch, in the meta table. A database that does not have one yet (a fresh one) starts at the clock, which
 * is past any epoch an earlier database gave out: a session ended by 登出所有裝置 does not come back when the database
 * is replaced.
 */
export function createSessionEpochs(db: Database.Database, now: () => number = Date.now): SessionEpochs {
  const read = db.prepare<[string], string>("SELECT value FROM meta WHERE key = ?").pluck();
  const write = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  let epoch: number | undefined;
  const current = () => {
    if (epoch !== undefined) return epoch;
    const stored = read.get(KEY);
    if (stored !== undefined) return (epoch = Number(stored));
    const seeded = now();
    write.run(KEY, String(seeded));
    return (epoch = seeded);
  };
  return {
    current,
    next() {
      const following = current() + 1;
      write.run(KEY, String(following));
      return (epoch = following);
    },
  };
}
