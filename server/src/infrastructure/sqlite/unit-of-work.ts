import type Database from "better-sqlite3";
import type { UnitOfWork } from "../../application/unit-of-work";

/** one better-sqlite3 transaction; it rolls back when the work throws (nested runs become savepoints) */
export const createSqliteUnitOfWork = (db: Database.Database): UnitOfWork => ({
  run: (work) => db.transaction(work)(),
});
