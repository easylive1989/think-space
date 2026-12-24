/**
 * A better-sqlite3-shaped database over SQLite WASM (@sqlite.org/sqlite-wasm), so the server's repositories, search
 * and migrations run in the trial's Service Worker unchanged (docs/superpowers/specs/2026-11-19-trial-design.md).
 *
 * Only what the server uses: prepare / get / all / run (changes) / pluck / exec / pragma / transaction, and it keeps
 * better-sqlite3's guards — foreign keys on, no binding of undefined or booleans, one statement per prepare,
 * SqliteError with the extended code — so the trial cannot drift from the site without a test noticing.
 * Synchronous throughout, with no top-level await: a Service Worker has neither async imports nor TLA.
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- sqlite-wasm's oo1 API is untyped where we use it */
type Sqlite3 = any;

export class SqliteError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = "SqliteError";
  }
}

interface TrialStatement {
  readonly source: string;
  readonly reader: boolean;
  pluck(on?: boolean): TrialStatement;
  get(...params: unknown[]): any;
  all(...params: unknown[]): any[];
  run(...params: unknown[]): { changes: number; lastInsertRowid: number };
}

export interface TrialDatabase {
  readonly inTransaction: boolean;
  prepare(sql: string): TrialStatement;
  exec(sql: string): TrialDatabase;
  pragma(text: string, options?: { simple?: boolean }): any;
  transaction<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R;
  /** every row any statement has changed since the database was opened (sqlite3_total_changes) */
  totalChanges(): number;
  /** the bytes the data takes: pages in use, not the free list a delete leaves behind */
  usedBytes(): number;
  /** the whole database as a file */
  export(): Uint8Array;
  close(): void;
}

export interface Sqlite {
  /** an in-memory database: empty, or the file `bytes` */
  open(bytes?: Uint8Array): TrialDatabase;
}

const MANY_STATEMENTS = "The supplied SQL string contains more than one statement";
/** comments and blanks: what may follow the one statement a prepare takes */
const NOTHING_LEFT = /^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*$/;

export function createSqlite(sqlite3: Sqlite3): Sqlite {
  const { capi } = sqlite3;

  const asSqliteError = (err: unknown, db?: any): unknown => {
    if (!(err instanceof Error) || err.name !== "SQLite3Error" || typeof (err as any).resultCode !== "number") return err;
    const rc: number = db ? capi.sqlite3_extended_errcode(db.pointer) : (err as any).resultCode;
    const code: string = capi.sqlite3_js_rc_str(rc) ?? capi.sqlite3_js_rc_str((err as any).resultCode) ?? "SQLITE_ERROR";
    const message = db ? capi.sqlite3_errmsg(db.pointer) : (err as Error).message;
    return new SqliteError(String(message).replace(/^SQLITE_\w+: sqlite3 result code \d+: /, ""), code);
  };

  const checked = (value: unknown): unknown => {
    if (value === null || typeof value === "number" || typeof value === "string" || typeof value === "bigint" || value instanceof Uint8Array) return value;
    throw new TypeError("SQLite3 can only bind numbers, strings, bigints, buffers, and null");
  };

  class Prepared {
    readonly stmt: any;
    readonly names: (string | null)[] = [];
    readonly reader: boolean;
    constructor(readonly db: any, readonly source: string) {
      try {
        this.stmt = db.prepare(source);
      } catch (err) {
        throw asSqliteError(err, db);
      }
      const used: string = capi.sqlite3_sql(this.stmt.pointer) ?? "";
      const at = source.indexOf(used);
      if (at < 0 || !NOTHING_LEFT.test(source.slice(at + used.length))) {
        this.stmt.finalize();
        throw new RangeError(MANY_STATEMENTS);
      }
      this.reader = this.stmt.columnCount > 0;
      for (let i = 1; i <= this.stmt.parameterCount; i++) this.names.push(capi.sqlite3_bind_parameter_name(this.stmt.pointer, i));
    }
    bind(params: unknown[]) {
      const positional: unknown[] = [];
      let named: Record<string, unknown> | undefined;
      for (const p of params) {
        if (Array.isArray(p)) positional.push(...p);
        else if (p !== null && typeof p === "object" && !(p instanceof Uint8Array)) named = p as Record<string, unknown>;
        else positional.push(p);
      }
      let next = 0;
      this.stmt.clearBindings();
      this.names.forEach((name, i) => {
        const key = name?.slice(1);
        if (key !== undefined && named && Object.prototype.hasOwnProperty.call(named, key)) this.stmt.bind(i + 1, checked(named[key]));
        else if (next < positional.length) this.stmt.bind(i + 1, checked(positional[next++]));
        else throw new RangeError("Too few parameter values were provided");
      });
      if (next < positional.length) throw new RangeError("Too many parameter values were provided");
    }
    /** binds, runs `body`, and always resets: a statement left mid-step would hold the database */
    with<T>(params: unknown[], body: () => T): T {
      try {
        this.bind(params);
        return body();
      } catch (err) {
        throw asSqliteError(err, this.db);
      } finally {
        // sqlite3_reset repeats the step's error: that one was already thrown, as a SqliteError
        try { this.stmt.reset(true); } catch { /* the error above stands */ }
      }
    }
  }

  const statement = (prepared: Prepared, plucked: boolean): TrialStatement => {
    const row = () => (plucked ? prepared.stmt.get(0) : { ...prepared.stmt.get({}) });
    return {
      source: prepared.source,
      reader: prepared.reader,
      pluck: (on = true) => statement(prepared, on),
      get: (...params) => prepared.with(params, () => (prepared.stmt.step() ? row() : undefined)),
      all: (...params) => prepared.with(params, () => {
        const rows: unknown[] = [];
        while (prepared.stmt.step()) rows.push(row());
        return rows;
      }),
      run: (...params) => prepared.with(params, () => {
        prepared.stmt.step();
        return { changes: capi.sqlite3_changes(prepared.db.pointer), lastInsertRowid: Number(capi.sqlite3_last_insert_rowid(prepared.db.pointer)) };
      }),
    };
  };

  function open(bytes?: Uint8Array): TrialDatabase {
    const raw = new sqlite3.oo1.DB(":memory:", "c");
    capi.sqlite3_extended_result_codes(raw.pointer, 1);
    if (bytes && bytes.byteLength > 0) {
      const p = sqlite3.wasm.allocFromTypedArray(bytes);
      const rc = capi.sqlite3_deserialize(raw.pointer, "main", p, bytes.byteLength, bytes.byteLength, capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE);
      if (rc !== 0) {
        raw.close();
        throw new SqliteError("not a database the trial can open", capi.sqlite3_js_rc_str(rc) ?? "SQLITE_ERROR");
      }
    } else {
      // better-sqlite3's page size: the same database takes about the same room
      raw.exec("PRAGMA page_size = 4096");
    }
    raw.exec("PRAGMA foreign_keys = ON");
    // statements live as long as the database: WebAssembly memory is not collected, so one per SQL text
    const cache = new Map<string, Prepared>();
    let savepoints = 0;

    const db: TrialDatabase = {
      get inTransaction() { return capi.sqlite3_get_autocommit(raw.pointer) === 0; },
      prepare(sql) {
        let prepared = cache.get(sql);
        if (!prepared) {
          prepared = new Prepared(raw, sql);
          cache.set(sql, prepared);
        }
        return statement(prepared, false);
      },
      exec(sql) {
        try {
          raw.exec(sql);
        } catch (err) {
          throw asSqliteError(err, raw);
        }
        return db;
      },
      pragma(text, options = {}) {
        let rows: Record<string, unknown>[];
        try {
          rows = raw.selectObjects(`PRAGMA ${text}`).map((r: Record<string, unknown>) => ({ ...r }));
        } catch (err) {
          throw asSqliteError(err, raw);
        }
        return options.simple ? (rows[0] ? Object.values(rows[0])[0] : undefined) : rows;
      },
      transaction(fn) {
        return (...args) => {
          if (!db.inTransaction) {
            db.exec("BEGIN");
            try {
              const result = fn(...args);
              db.exec("COMMIT");
              return result;
            } catch (err) {
              if (db.inTransaction) db.exec("ROLLBACK");
              throw err;
            }
          }
          const name = `trial_sp_${++savepoints}`;
          db.exec(`SAVEPOINT ${name}`);
          try {
            const result = fn(...args);
            db.exec(`RELEASE ${name}`);
            return result;
          } catch (err) {
            if (db.inTransaction) db.exec(`ROLLBACK TO ${name}`).exec(`RELEASE ${name}`);
            throw err;
          }
        };
      },
      totalChanges: () => capi.sqlite3_total_changes(raw.pointer),
      usedBytes() {
        const pages = Number(db.pragma("page_count", { simple: true })) - Number(db.pragma("freelist_count", { simple: true }));
        return pages * Number(db.pragma("page_size", { simple: true }));
      },
      export: () => capi.sqlite3_js_db_export(raw.pointer),
      close() {
        for (const prepared of cache.values()) prepared.stmt.finalize();
        cache.clear();
        raw.close();
      },
    };
    return db;
  }

  return { open };
}
