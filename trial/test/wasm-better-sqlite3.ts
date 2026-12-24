// better-sqlite3, as the server's tests import it, answered by the trial's SQLite WASM adapter (vitest.server.config.ts)
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { createSqlite, SqliteError } from "../src/sqlite";

const sqlite = createSqlite(await (sqlite3InitModule as (options?: object) => ReturnType<typeof sqlite3InitModule>)({ print: () => {}, printErr: () => {} }));

export default class Database {
  static SqliteError = SqliteError;
  constructor(path = ":memory:") {
    // the trial has no files: only the in-memory databases the tests open
    if (path !== ":memory:" && path !== "") throw new SqliteError(`the trial opens no files (${path})`, "SQLITE_CANTOPEN");
    return sqlite.open() as unknown as Database;
  }
}
export { SqliteError };
