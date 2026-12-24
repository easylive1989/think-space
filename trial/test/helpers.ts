import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { createSqlite, type Sqlite } from "../src/sqlite";

let made: Promise<Sqlite> | undefined;
/** SQLite WASM, quiet (it logs every failed step), once per test file */
export const wasmSqlite = () => (made ??= (sqlite3InitModule as (options?: object) => ReturnType<typeof sqlite3InitModule>)({ print: () => {}, printErr: () => {} }).then(createSqlite));

export const ORIGIN = "https://try.thinkspace.page";
export const json = (method: string, body?: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method, headers: { "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export function sticky(id: string, text: string) {
  return {
    id, kind: "sticky", text,
    data: {
      id, type: "embeddable", x: 0, y: 0, width: 280, height: 200, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "#fff3bf",
      fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, index: "a0",
      roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1,
      link: `thinkspace://card/${id}`, locked: false, customData: { kind: "sticky" },
    },
  };
}
