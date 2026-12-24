import { existsSync } from "node:fs";
import Database from "better-sqlite3";
import { dropStoredAiKeys } from "./stored-keys";

/**
 * The same for a database file nothing has open as a workspace (a disabled account's, as the server starts): only
 * the keys are touched, nothing is migrated or made. False when there is no such file, or it could not be done (the
 * reason goes to `log`, never a key).
 */
export function dropStoredAiKeysAt(path: string, log: (message: string) => void = () => {}): boolean {
  if (!existsSync(path)) return false;
  let db: Database.Database | undefined;
  try {
    db = new Database(path, { fileMustExist: true, timeout: 5000 });
    dropStoredAiKeys(db);
    return true;
  } catch (err) {
    log(`could not delete the AI keys kept in ${path}: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  } finally {
    db?.close();
  }
}
