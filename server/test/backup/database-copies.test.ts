import { describe, it, expect } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openDb } from "../../src/db/open";
import { createDatabaseCopies, restoreAccountDatabase } from "../../src/infrastructure/backup/database-copies";

function setup(script?: string) {
  const dir = mkdtempSync(join(tmpdir(), "db-copies-"));
  const dbPath = join(dir, "think.db");
  const db = openDb(dbPath);
  db.prepare("INSERT INTO meta (key, value) VALUES ('backup.probe', '42')").run();
  const tmpDir = join(dir, "tmp");
  let bin: string | undefined;
  if (script) {
    bin = join(dir, "fake-litestream");
    writeFileSync(bin, `#!/bin/sh\n${script}\n`);
    chmodSync(bin, 0o755);
  }
  const copies = createDatabaseCopies({ db, dbPath, tmpDir, litestreamConfig: "/etc/litestream/r2.yml", litestreamBin: bin });
  return { dir, db, dbPath, tmpDir, copies };
}

// what Litestream is asked: restore -config <c> -integrity-check full -o <path> <db>; this one copies the live database
const COPY = 'out=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2"; last="$1"; shift; done; cp "$last" "$out"';

describe("database copies", () => {
  it("snapshots the whole database while it is open, and leaves no temporary file", async () => {
    const { copies, tmpDir } = setup();
    const data = await copies.snapshot();
    const dir = mkdtempSync(join(tmpdir(), "snap-"));
    writeFileSync(join(dir, "s.db"), data);
    const copy = new Database(join(dir, "s.db"), { readonly: true });
    expect(copy.prepare("SELECT value FROM meta WHERE key = 'backup.probe'").pluck().get()).toBe("42");
    copy.close();
    expect(readdirSync(tmpDir)).toEqual([]);
  });

  it("removes the copies a crash left behind", () => {
    const { db, dbPath, tmpDir } = setup();
    mkdirSync(tmpDir, { recursive: true });
    for (const f of ["snapshot-0123456789ab.db", "verify-0123456789ab.db-wal", "verify-0123456789ab.db.tmp", "keep.audio"]) writeFileSync(join(tmpDir, f), "x");
    createDatabaseCopies({ db, dbPath, tmpDir, litestreamConfig: null });
    expect(readdirSync(tmpDir)).toEqual(["keep.audio"]);
  });

  it("restores with Litestream and reads the probe from the copy", async () => {
    const { copies, tmpDir, db } = setup(COPY);
    db.pragma("wal_checkpoint(TRUNCATE)");
    expect(await copies.restoreLatest()).toEqual({ probe: "42" });
    expect(readdirSync(tmpDir)).toEqual([]);
  });

  it("says what Litestream said when the restore fails, and when it is not running", async () => {
    const { copies } = setup('echo "no generations found" >&2; exit 1');
    await expect(copies.restoreLatest()).rejects.toThrow(/litestream restore: .*no generations found/);
    const off = createDatabaseCopies({ db: openDb(":memory:"), dbPath: "x", tmpDir: tmpdir(), litestreamConfig: null });
    await expect(off.restoreLatest()).rejects.toThrow(/Litestream 沒有在跑/);
  });
});

describe("restoreAccountDatabase (多帳號)", () => {
  const fake = (dir: string, script: string) => {
    const bin = join(dir, "fake-litestream");
    writeFileSync(bin, `#!/bin/sh\n${script}\n`);
    chmodSync(bin, 0o755);
    return bin;
  };

  it("restores an account's missing database with the account's config, told which account it is", async () => {
    const dir = mkdtempSync(join(tmpdir(), "restore-"));
    const dbPath = join(dir, "accounts", "bob", "think.db");
    // the fake writes what it was told where the database goes
    const bin = fake(dir, `mkdir -p "$(dirname "$ACCOUNT_DB_PATH")"; echo "$ACCOUNT_ID $* " > "$ACCOUNT_DB_PATH"`);
    expect(await restoreAccountDatabase({ accountId: "bob", dbPath, litestreamConfig: "/etc/litestream/r2-account.yml", litestreamBin: bin })).toBe("restored");
    expect(readFileSync(dbPath, "utf8").trim()).toBe(`bob restore -config /etc/litestream/r2-account.yml -if-db-not-exists -if-replica-exists ${dbPath}`);
  });

  it("leaves a database on disk alone, and a new account (no backup) empty", async () => {
    const dir = mkdtempSync(join(tmpdir(), "restore-"));
    const bin = fake(dir, `echo called >> "${join(dir, "calls")}"`);
    const there = join(dir, "there.db");
    writeFileSync(there, "x");
    expect(await restoreAccountDatabase({ accountId: "a", dbPath: there, litestreamConfig: "c", litestreamBin: bin })).toBe("on_disk");
    expect(await restoreAccountDatabase({ accountId: "b", dbPath: join(dir, "new.db"), litestreamConfig: "c", litestreamBin: bin })).toBe("none");
    expect(readFileSync(join(dir, "calls"), "utf8")).toBe("called\n");
  });

  it("rejects when the restore fails, so the account is not opened empty", async () => {
    const dir = mkdtempSync(join(tmpdir(), "restore-"));
    const bin = fake(dir, `echo "R2: 503 Service Unavailable" >&2; exit 1`);
    await expect(restoreAccountDatabase({ accountId: "bob", dbPath: join(dir, "x.db"), litestreamConfig: "c", litestreamBin: bin }))
      .rejects.toThrow(/account bob: R2: 503/);
  });

  it("does not hold the server up while it runs, and gives up after its time", async () => {
    const dir = mkdtempSync(join(tmpdir(), "restore-"));
    const bin = fake(dir, "sleep 5");
    let ticks = 0;
    const timer = setInterval(() => ticks++, 10);
    try {
      await expect(restoreAccountDatabase({ accountId: "bob", dbPath: join(dir, "x.db"), litestreamConfig: "c", litestreamBin: bin, timeoutMs: 300 }))
        .rejects.toThrow(/account bob/);
    } finally {
      clearInterval(timer);
    }
    expect(ticks).toBeGreaterThan(10);
  });
});
