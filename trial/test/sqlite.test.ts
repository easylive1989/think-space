import { describe, it, expect, beforeAll } from "vitest";
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { createSqlite, SqliteError, type Sqlite, type TrialDatabase } from "../src/sqlite";

let sqlite: Sqlite;
beforeAll(async () => { sqlite = createSqlite(await sqlite3InitModule()); });

const people = (): TrialDatabase => {
  const db = sqlite.open();
  db.exec("CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, age INTEGER); INSERT INTO people (name, age) VALUES ('ann', 30), ('bob', 40)");
  return db;
};

describe("a better-sqlite3-shaped database over SQLite WASM", () => {
  it("runs statements with positional, named and spread parameters", () => {
    const db = people();
    expect(db.prepare("SELECT name FROM people WHERE age > ?").all(35)).toEqual([{ name: "bob" }]);
    expect(db.prepare("SELECT name FROM people WHERE age = @age").get({ age: 30 })).toEqual({ name: "ann" });
    expect(db.prepare("SELECT COUNT(*) FROM people WHERE name IN (?, ?)").pluck().get(...["ann", "bob"])).toBe(2);
    expect(db.prepare("SELECT name FROM people WHERE id = ?").get(99)).toBeUndefined();
  });

  it("says how many rows a write changed", () => {
    const db = people();
    expect(db.prepare("UPDATE people SET age = age + 1").run().changes).toBe(2);
    expect(db.prepare("DELETE FROM people WHERE name = ?").run("nobody").changes).toBe(0);
  });

  it("keeps pluck to the statement it was asked on, though statements are cached by their SQL", () => {
    const db = people();
    const sql = "SELECT name FROM people ORDER BY id";
    expect(db.prepare(sql).pluck().all()).toEqual(["ann", "bob"]);
    expect(db.prepare(sql).all()).toEqual([{ name: "ann" }, { name: "bob" }]);
  });

  it("refuses what better-sqlite3 refuses", () => {
    const db = people();
    expect(() => db.prepare("SELECT ?").get(undefined)).toThrow(TypeError);
    expect(() => db.prepare("SELECT ?").get(true)).toThrow(TypeError);
    expect(() => db.prepare("SELECT ?").get(1, 2)).toThrow(RangeError);
    expect(() => db.prepare("SELECT ?, ?").get(1)).toThrow(RangeError);
    expect(() => db.prepare("SELECT 1; SELECT 2")).toThrow(RangeError);
  });

  it("throws SqliteError with the extended code", () => {
    const db = people();
    try {
      db.prepare("INSERT INTO people (name) VALUES (?)").run("ann");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(SqliteError);
      expect((err as SqliteError).code).toBe("SQLITE_CONSTRAINT_UNIQUE");
    }
  });

  it("enforces foreign keys, as better-sqlite3 does", () => {
    const db = sqlite.open();
    db.exec("CREATE TABLE a (id TEXT PRIMARY KEY); CREATE TABLE b (a_id TEXT REFERENCES a(id))");
    expect(() => db.prepare("INSERT INTO b VALUES ('x')").run()).toThrow(SqliteError);
  });

  it("commits, rolls back, and nests transactions as savepoints", () => {
    const db = people();
    const add = db.prepare("INSERT INTO people (name) VALUES (?)");
    db.transaction(() => { add.run("cy"); })();
    expect(() => db.transaction(() => { add.run("di"); throw new Error("no"); })()).toThrow("no");
    db.transaction(() => {
      add.run("ed");
      expect(() => db.transaction(() => { add.run("fa"); throw new Error("inner"); })()).toThrow("inner");
    })();
    expect(db.prepare("SELECT name FROM people ORDER BY id").pluck().all()).toEqual(["ann", "bob", "cy", "ed"]);
    expect(db.inTransaction).toBe(false);
  });

  it("reads pragmas, simple or not", () => {
    const db = people();
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    db.pragma("user_version = 7");
    expect(db.pragma("user_version")).toEqual([{ user_version: 7 }]);
  });

  it("exports and opens again, and counts changes and the bytes in use", () => {
    const db = people();
    const before = db.totalChanges();
    db.prepare("INSERT INTO people (name) VALUES ('gu')").run();
    expect(db.totalChanges()).toBe(before + 1);
    db.exec(`CREATE TABLE big (t TEXT); INSERT INTO big SELECT hex(randomblob(4000)) FROM (WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200) SELECT i FROM n)`);
    const full = db.usedBytes();
    expect(full).toBeGreaterThan(1_000_000);
    db.exec("DELETE FROM big");
    expect(db.usedBytes()).toBeLessThan(full / 4);
    const again = sqlite.open(db.export());
    expect(again.prepare("SELECT name FROM people ORDER BY id").pluck().all()).toEqual(["ann", "bob", "gu"]);
    expect(again.pragma("foreign_keys", { simple: true })).toBe(1);
  });

  it("has FTS5 with the trigram tokenizer (search)", () => {
    const db = sqlite.open();
    db.exec("CREATE VIRTUAL TABLE docs USING fts5(body, tokenize='trigram'); INSERT INTO docs VALUES ('損失規避：失去的痛苦大於獲得的快樂')");
    expect(db.prepare("SELECT COUNT(*) FROM docs WHERE docs MATCH ?").pluck().get('"失去的痛苦"')).toBe(1);
  });
});
