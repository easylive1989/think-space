import { describe, it, expect, beforeEach } from "vitest";
import Database from "better-sqlite3";
import type { ElementInput } from "@think/shared";
import { openDb } from "../src/db/open";
import { migrate, MIGRATIONS } from "../src/db/schema";
import { createServices } from "../src/services";
import type { Services } from "../src/services";

const sticky = (id: string, text: string): ElementInput => ({ id, kind: "sticky", text, data: { type: "embeddable" } });
const shape = (id: string, text: string): ElementInput => ({ id, kind: "shape", text, data: { type: "rectangle" } });
const docsOf = (d: Database.Database) => d.prepare("SELECT element_id, norm FROM search_docs ORDER BY element_id").all();
const ftsOf = (d: Database.Database, q: string) => d.prepare(`
  SELECT d.element_id FROM search_fts f JOIN search_docs d ON d.rowid = f.rowid
  WHERE search_fts MATCH ? ORDER BY d.element_id`).pluck().all(q);

let db: Database.Database; let services: Services;
const docs = () => docsOf(db);
const fts = (q: string) => ftsOf(db, q);

beforeEach(() => {
  let n = 0;
  db = openDb(":memory:");
  services = createServices(db, { now: () => 1000, newId: () => `s${++n}` });
  services.spaces.create("A");
});

describe("search index", () => {
  it("indexes saved text and keeps FTS in sync on update and delete", () => {
    services.canvas.save("s1", { upserts: [sticky("a", "認知偏誤"), sticky("b", "系統一")], deletes: [] });
    expect(docs()).toEqual([{ element_id: "a", norm: "认知偏误" }, { element_id: "b", norm: "系统一" }]);
    expect(fts('"知偏误"')).toEqual(["a"]);
    services.canvas.save("s1", { upserts: [sticky("a", "定錨效應")], deletes: ["b"] });
    expect(fts('"知偏误"')).toEqual([]);
    expect(fts('"锚效应"')).toEqual(["a"]);
    expect(docs().map((d: any) => d.element_id)).toEqual(["a"]);
  });

  it("does not index mention labels or empty shapes", () => {
    services.canvas.save("s1", { upserts: [sticky("m", "看 [[h1|秘密卡]]"), shape("x", "")], deletes: [] });
    expect(docs()).toEqual([{ element_id: "m", norm: "看 " }]);
  });

  it("drops a deleted space's elements from the index", () => {
    services.canvas.save("s1", { upserts: [sticky("a", "認知偏誤")], deletes: [] });
    services.spaces.delete("s1");
    expect(docs()).toEqual([]);
    expect(fts('"知偏误"')).toEqual([]);
  });

  it("backfills when migrating a v4 database", () => {
    const old = new Database(":memory:");
    for (const m of MIGRATIONS.slice(0, 4)) {
      if (typeof m === "string") old.exec(m);
      else m(old);
    }
    old.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '4')").run();
    old.prepare("INSERT INTO spaces (id, name, created_at, updated_at) VALUES ('s1', 'A', 1, 1)").run();
    old.prepare("INSERT INTO elements (id, space_id, kind, text, data, version, updated_at) VALUES ('a', 's1', 'sticky', '認知偏誤', '{}', 1, 1)").run();
    old.prepare("INSERT INTO elements (id, space_id, kind, text, data, version, updated_at, deleted) VALUES ('b', 's1', 'sticky', '舊的', '{}', 1, 1, 1)").run();
    migrate(old);
    expect(docsOf(old)).toEqual([{ element_id: "a", norm: "认知偏误" }]);
    expect(ftsOf(old, '"知偏误"')).toEqual(["a"]);
  });

  it("re-indexes existing documents when the normalization changes (v6)", () => {
    const old = new Database(":memory:");
    for (const m of MIGRATIONS.slice(0, 5)) {
      if (typeof m === "string") old.exec(m);
      else m(old);
    }
    old.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '5')").run();
    old.prepare("INSERT INTO spaces (id, name, created_at, updated_at) VALUES ('s1', 'A', 1, 1)").run();
    old.prepare("INSERT INTO elements (id, space_id, kind, text, data, version, updated_at) VALUES ('a', 's1', 'sticky', '認知**偏誤**', '{}', 1, 1)").run();
    old.prepare("INSERT INTO search_docs (element_id, norm) VALUES ('a', 'stale')").run();
    migrate(old);
    expect(docsOf(old)).toEqual([{ element_id: "a", norm: "认知偏误" }]);
    expect(ftsOf(old, '"知偏误"')).toEqual(["a"]);
  });
});
