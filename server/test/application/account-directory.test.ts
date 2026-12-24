import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAccountsDb } from "../../src/db/accounts-schema";
import { createSqliteAccountRepository } from "../../src/infrastructure/sqlite/account-repository";
import { createAccountDirectory } from "../../src/application/account-directory";
import { PRIMARY_ACCOUNT_ID } from "../../src/domain/account";

const directory = (path = ":memory:") => {
  const db = openAccountsDb(path);
  return { db, dir: createAccountDirectory({ accounts: createSqliteAccountRepository(db), now: () => 1000 }) };
};

describe("AccountDirectory", () => {
  it("makes the primary account from the configuration: its database and files stay where they were", () => {
    const { dir } = directory();
    const primary = dir.ensurePrimary({ dbPath: "/data/think.db", filesDir: "/data/files", hosts: ["paul.thinkspace.page", "localhost:8787"] });
    expect(primary).toMatchObject({
      id: PRIMARY_ACCOUNT_ID, isAdmin: true, status: "active", dbPath: "/data/think.db", filesDir: "/data/files",
      hosts: ["localhost", "paul.thinkspace.page"], createdAt: 1000,
    });
    expect(dir.active().map((a) => a.id)).toEqual([PRIMARY_ACCOUNT_ID]);
    expect(dir.forHost("paul.thinkspace.page")?.id).toBe(PRIMARY_ACCOUNT_ID);
    expect(dir.forHost("other.example")).toBeUndefined();
  });

  it("follows the configuration every start: paths and hosts are replaced, the account is kept", () => {
    const path = join(mkdtempSync(join(tmpdir(), "think-accounts-")), "accounts.db");
    const first = directory(path);
    first.dir.ensurePrimary({ dbPath: "/old/think.db", filesDir: "/old/files", hosts: ["old.example"] });
    first.db.close();

    const again = directory(path);
    const primary = again.dir.ensurePrimary({ dbPath: "/data/think.db", filesDir: "/data/files", hosts: [] });
    expect(primary).toMatchObject({ dbPath: "/data/think.db", filesDir: "/data/files", hosts: [], createdAt: 1000 });
    // no hosts of its own: the primary account answers every host, as before accounts
    expect(again.dir.forHost("old.example")?.id).toBe(PRIMARY_ACCOUNT_ID);
    expect(again.dir.forHost("anything")?.id).toBe(PRIMARY_ACCOUNT_ID);
  });

  it("refuses a host name that is not one", () => {
    const { dir } = directory();
    expect(() => dir.ensurePrimary({ dbPath: "/d.db", filesDir: "/f", hosts: ["not a host"] })).toThrow(/host/);
  });

  it("answers each host with its own account", () => {
    const { db, dir } = directory();
    dir.ensurePrimary({ dbPath: "/data/think.db", filesDir: "/data/files", hosts: ["paul.thinkspace.page"] });
    const repo = createSqliteAccountRepository(db);
    repo.save({ id: "bob", name: "Bob", isAdmin: false, status: "active", dbPath: "/data/accounts/bob/think.db", filesDir: "/data/accounts/bob/files", createdAt: 2000 });
    repo.setHosts("bob", ["bob.thinkspace.page"]);
    dir.reload();
    expect(dir.forHost("bob.thinkspace.page")?.id).toBe("bob");
    expect(dir.forHost("paul.thinkspace.page")?.id).toBe(PRIMARY_ACCOUNT_ID);
    expect(dir.active().map((a) => a.id)).toEqual([PRIMARY_ACCOUNT_ID, "bob"]);
    expect(dir.get("bob")?.hosts).toEqual(["bob.thinkspace.page"]);
  });

  it("does not let two accounts have the same host", () => {
    const { db, dir } = directory();
    dir.ensurePrimary({ dbPath: "/data/think.db", filesDir: "/data/files", hosts: ["paul.thinkspace.page"] });
    const repo = createSqliteAccountRepository(db);
    repo.save({ id: "bob", name: "Bob", isAdmin: false, status: "active", dbPath: "/b.db", filesDir: "/b", createdAt: 2000 });
    expect(() => repo.setHosts("bob", ["paul.thinkspace.page"])).toThrow();
  });

  it("leaves a disabled account out", () => {
    const { db, dir } = directory();
    dir.ensurePrimary({ dbPath: "/data/think.db", filesDir: "/data/files", hosts: ["paul.thinkspace.page"] });
    const repo = createSqliteAccountRepository(db);
    repo.save({ id: "bob", name: "Bob", isAdmin: false, status: "disabled", dbPath: "/b.db", filesDir: "/b", createdAt: 2000 });
    repo.setHosts("bob", ["bob.thinkspace.page"]);
    dir.reload();
    expect(dir.forHost("bob.thinkspace.page")).toBeUndefined();
    expect(dir.active().map((a) => a.id)).toEqual([PRIMARY_ACCOUNT_ID]);
  });

  it("finds an account by its Google account, and keeps one Google account to one account", () => {
    const { db, dir } = directory();
    dir.ensurePrimary({ dbPath: "/data/think.db", filesDir: "/data/files", hosts: ["paul.thinkspace.page"] });
    const repo = createSqliteAccountRepository(db);
    repo.save({ id: "bob", name: "Bob", isAdmin: false, status: "active", dbPath: "/b.db", filesDir: "/b", createdAt: 2000 });
    dir.reload();
    dir.setGoogle(PRIMARY_ACCOUNT_ID, { sub: "g-paul", email: "paul@example.com" });
    expect(dir.forGoogle("g-paul")).toMatchObject({ id: PRIMARY_ACCOUNT_ID, email: "paul@example.com", googleSub: "g-paul" });
    expect(dir.forGoogle("g-other")).toBeUndefined();
    expect(() => dir.setGoogle("bob", { sub: "g-paul", email: "paul@example.com" })).toThrow();
    // the primary account follows the configuration every start, and keeps its Google account
    dir.ensurePrimary({ dbPath: "/data/think.db", filesDir: "/data/files", hosts: ["paul.thinkspace.page"] });
    expect(dir.get(PRIMARY_ACCOUNT_ID)?.googleSub).toBe("g-paul");
    dir.setGoogle(PRIMARY_ACCOUNT_ID, null);
    expect(dir.forGoogle("g-paul")).toBeUndefined();
    expect(dir.get(PRIMARY_ACCOUNT_ID)).toMatchObject({ googleSub: null, email: null });
  });

  it("signs in on the primary account's first host (Google's callback is there), or wherever it is while it has none", () => {
    const { dir } = directory();
    dir.ensurePrimary({ dbPath: "/d.db", filesDir: "/f", hosts: ["paul.thinkspace.page", "localhost"] });
    expect(dir.loginHost("bob.thinkspace.page")).toBe("paul.thinkspace.page");
    dir.ensurePrimary({ dbPath: "/d.db", filesDir: "/f", hosts: [] });
    expect(dir.loginHost("Anything.Example:8080")).toBe("anything.example");
  });
});
