import { describe, it, expect } from "vitest";
import { openDb } from "../src/db/open";
import { createSessionEpochs } from "../src/infrastructure/sqlite/session-epoch";

describe("session epochs", () => {
  it("start at the clock, go up by one, and are kept in the database", () => {
    const db = openDb(":memory:");
    const epochs = createSessionEpochs(db, () => 1_700_000_000_000);
    expect(epochs.current()).toBe(1_700_000_000_000);
    expect(epochs.next()).toBe(1_700_000_000_001);
    expect(epochs.current()).toBe(1_700_000_000_001);
    expect(createSessionEpochs(db, () => 9).current()).toBe(1_700_000_000_001);
    expect(createSessionEpochs(db, () => 9).next()).toBe(1_700_000_000_002);
  });

  it("leave an earlier database's sessions behind: a replaced database starts past every epoch it could have given out", () => {
    const old = createSessionEpochs(openDb(":memory:"), () => 1_700_000_000_000);
    old.next();
    const replaced = createSessionEpochs(openDb(":memory:"), () => 1_700_000_500_000);
    expect(replaced.current()).toBeGreaterThan(old.current());
  });

  it("keep memory and the database together when the write fails", () => {
    const db = openDb(":memory:");
    const epochs = createSessionEpochs(db, () => 100);
    expect(epochs.current()).toBe(100);
    db.exec("DROP TABLE meta; CREATE VIEW meta AS SELECT 'session.epoch' AS key, '100' AS value");
    expect(() => epochs.next()).toThrow();
    expect(epochs.current()).toBe(100);
  });
});
