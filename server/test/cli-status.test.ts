import { describe, it, expect } from "vitest";
import { openDb } from "../src/db/open";
import { createServices } from "../src/services";
import { readStatus } from "../src/cli/status";

describe("readStatus", () => {
  it("counts live data", () => {
    const db = openDb(":memory:");
    let n = 0;
    const services = createServices(db, { now: () => 1, newId: () => `s${++n}` });
    const a = services.spaces.create("A");
    services.spaces.create("B");
    services.canvas.save(a.id, { upserts: [{ id: "e1", kind: "sticky", text: "x", data: {} }, { id: "e2", kind: "sticky", text: "y", data: {} }], deletes: [] });
    services.canvas.save(a.id, { upserts: [], deletes: ["e2"] });
    expect(readStatus(db)).toEqual({ spaces: 2, elements: 1, backup: expect.objectContaining({ enabled: false }) });
  });

  it("shows how the backup to R2 is doing", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO files (id, width, height, bytes, sha256, created_at) VALUES ('f', 1, 1, 1, 's', 1)").run();
    db.prepare("INSERT INTO meta (key, value) VALUES ('backup.snapshotError', 'R2 PUT 403')").run();
    expect(readStatus(db, { backupEnabled: true, now: 5 }).backup).toMatchObject({
      enabled: true, snapshotError: "R2 PUT 403", filesPending: 1, problems: ["snapshot_failed"],
    });
  });
});
