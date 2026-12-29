import { describe, it, expect } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { createIdbStore } from "../src/idb-store";
import { StaleGeneration } from "../src/trial-db";

const bytes = (...b: number[]) => new Uint8Array(b);

describe("the trial's database kept in IndexedDB", () => {
  it("has nothing at first, then what was saved, with its generation", async () => {
    const store = createIdbStore(new IDBFactory());
    expect(await store.load()).toBeUndefined();
    expect(await store.save(bytes(1, 2), 0)).toBe(1);
    expect(await store.save(bytes(3), 1)).toBe(2);
    expect(await store.load()).toEqual({ bytes: bytes(3), generation: 2 });
  });

  it("refuses a save over a generation that is no longer the kept one", async () => {
    const idb = new IDBFactory();
    const a = createIdbStore(idb);
    const b = createIdbStore(idb);
    await a.save(bytes(1), 0);
    await b.save(bytes(2), 1);
    await expect(a.save(bytes(3), 1)).rejects.toBeInstanceOf(StaleGeneration);
    expect(await a.load()).toEqual({ bytes: bytes(2), generation: 2 });
  });

  it("keeps the one before an upgrade, and clears", async () => {
    const idb = new IDBFactory();
    const store = createIdbStore(idb);
    await store.save(bytes(7), 0);
    await store.keepPrevious();
    await store.save(bytes(8), 1);
    expect(await store.previous()).toEqual({ bytes: bytes(7), generation: 1 });
    // 清空重來 leaves an empty one, and the generation goes on
    expect(await store.clear()).toBe(3);
    expect(await store.load()).toEqual({ bytes: bytes(), generation: 3 });
    expect(await store.previous()).toBeUndefined();
    await expect(store.save(bytes(9), 2)).rejects.toBeInstanceOf(StaleGeneration);
    expect(await store.save(bytes(9), 3)).toBe(4);
  });
});
