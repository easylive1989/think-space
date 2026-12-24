import { describe, it, expect, beforeEach } from "vitest";
import Database from "better-sqlite3";
import type { ElementInput } from "@think/shared";
import { openDb } from "../src/db/open";
import { migrate, MIGRATIONS } from "../src/db/schema";
import { createServices } from "../src/services";
import type { Services } from "../src/services";

const md = (id: string, text: string): ElementInput => ({ id, kind: "sticky", text, data: { type: "embeddable" } });
const arrow = (id: string, from: string, to: string): ElementInput => ({
  id, kind: "shape", text: "", data: { type: "arrow", startBinding: { elementId: from }, endBinding: { elementId: to } },
});
const linksOf = (db: Database.Database) =>
  db.prepare("SELECT from_id, to_id, type FROM element_links ORDER BY from_id, to_id, type").all();

let db: Database.Database; let services: Services;
beforeEach(() => {
  let n = 0;
  db = openDb(":memory:");
  services = createServices(db, { now: () => 1000, newId: () => `s${++n}` });
  services.spaces.create("A");
});

describe("element links", () => {
  it("records mentions and arrow ends on save and replaces them on update", () => {
    services.canvas.save("s1", { upserts: [md("m1", "看 [[c1|甲]]"), arrow("a1", "c1", "c2")], deletes: [] });
    expect(linksOf(db)).toEqual([
      { from_id: "a1", to_id: "c1", type: "arrow" }, { from_id: "a1", to_id: "c2", type: "arrow" },
      { from_id: "m1", to_id: "c1", type: "mention" }]);
    services.canvas.save("s1", { upserts: [md("m1", "改看 [[c2|乙]]")], deletes: [] });
    expect(linksOf(db).filter((l: any) => l.from_id === "m1")).toEqual([{ from_id: "m1", to_id: "c2", type: "mention" }]);
  });

  it("drops an element's own links when it is deleted, also through a space delete", () => {
    services.canvas.save("s1", { upserts: [md("m1", "[[c1|甲]]")], deletes: [] });
    services.canvas.save("s1", { upserts: [], deletes: ["m1"] });
    expect(linksOf(db)).toEqual([]);
    services.canvas.save("s1", { upserts: [md("m2", "[[c1|甲]]")], deletes: [] });
    services.spaces.delete("s1");
    expect(linksOf(db)).toEqual([]);
  });

  it("backfills links when migrating a v3 database", () => {
    const old = new Database(":memory:");
    for (const m of MIGRATIONS.slice(0, 3)) {
      if (typeof m === "string") old.exec(m);
      else m(old);
    }
    old.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '3')").run();
    old.prepare("INSERT INTO spaces (id, name, created_at, updated_at) VALUES ('s1', 'A', 1, 1)").run();
    old.prepare("INSERT INTO elements (id, space_id, kind, text, data, version, updated_at) VALUES ('m1', 's1', 'markdown', '[[c9|丙]]', '{}', 1, 1)").run();
    old.prepare("INSERT INTO elements (id, space_id, kind, text, data, version, updated_at, deleted) VALUES ('m2', 's1', 'markdown', '[[c8|丁]]', '{}', 1, 1, 1)").run();
    migrate(old);
    expect(linksOf(old)).toEqual([{ from_id: "m1", to_id: "c9", type: "mention" }]);
  });
});
