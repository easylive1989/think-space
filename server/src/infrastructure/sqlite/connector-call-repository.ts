import type Database from "better-sqlite3";
import type { ConnectorCallRepository } from "../../domain/repositories";

/** the calls to the connector's tools in SQLite: connector_calls (schema v68) */
export function createSqliteConnectorCallRepository(db: Database.Database): ConnectorCallRepository {
  return {
    // (prepared as it is used: a call is answered whatever becomes of its record)
    add: (c) => void db.prepare("INSERT INTO connector_calls (at, app, tool, ok, ms) VALUES (?, ?, ?, ?, ?)").run(c.at, c.app, c.tool, c.ok ? 1 : 0, c.ms),
    forgetBefore: (at) => void db.prepare("DELETE FROM connector_calls WHERE at < ?").run(at),
  };
}
