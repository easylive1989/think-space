import { describe, it, expect, beforeEach } from "vitest";
import type Database from "better-sqlite3";
import { buildEmbed, type ElementInput } from "@think/shared";
import { openDb } from "../src/db/open";
import { migrate } from "../src/db/schema";
import { createServices, type Services } from "../src/services";

/** Embeds are not cards (2026-12-10, Paul): a board's embed is its own, never shared with another board. */
const embedIn = (id: string, title: string): ElementInput => {
  const e = buildEmbed({ url: "https://example.org/talk", title, x: 0, y: 0, index: "a5" });
  return { ...e, id, data: { ...(e.data as object), id } };
};
const textOf = (services: Services, space: string, id: string) =>
  services.canvas.open("owner", space)!.elements.find((e) => e.id === id)!.text;

let db: Database.Database; let services: Services;
beforeEach(() => {
  const ids = ["s1", "s2"];
  db = openDb(":memory:");
  services = createServices(db, { now: () => 1000, newId: () => ids.shift() ?? `id${Math.random()}` });
  services.spaces.create("A"); services.spaces.create("B");
  services.canvas.save("s1", { upserts: [embedIn("e1", "演講")], deletes: [] });
});

describe("embeds are not cards", () => {
  it("cannot be put into another board", () => {
    expect(() => services.canvas.place("s2", "e1")).toThrow("card_not_found");
    expect(services.canvas.open("owner", "s2")!.elements).toEqual([]);
  });

  it("splits an embed shared before 2026-12-10 when the database opens: each board's changes stay its own", () => {
    services.canvas.save("s2", { upserts: [embedIn("e2", "演講")], deletes: [] });
    db.prepare("UPDATE elements SET card_id = 'old-card' WHERE id IN ('e1', 'e2')").run();
    migrate(db);
    expect(db.prepare("SELECT card_id FROM elements WHERE id IN ('e1', 'e2')").pluck().all()).toEqual([null, null]);
    expect(services.canvas.open("owner", "s1")!.sharedCards).toEqual({});
    const edited = embedIn("e1", "改過的標題");
    const saved = services.canvas.save("s1", { upserts: [{ ...edited, base: 1 } as ElementInput], deletes: [] });
    expect(saved.conflicts).toEqual([]);
    expect(textOf(services, "s1", "e1")).toContain("改過的標題");
    expect(textOf(services, "s2", "e2")).toContain("演講");
    expect(textOf(services, "s2", "e2")).not.toContain("改過的標題");
  });

  it("leaves a shared sticky note shared", () => {
    services.canvas.save("s1", { upserts: [{ id: "n1", kind: "sticky", text: "想法", data: { type: "embeddable" } }], deletes: [] });
    services.canvas.place("s2", "n1");
    migrate(db);
    expect(Object.keys(services.canvas.open("owner", "s1")!.sharedCards)).toEqual(["n1"]);
  });
});
