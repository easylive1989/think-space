import { describe, it, expect } from "vitest";
import type { ElementSummary } from "@think/shared";
import { createMentionResolver } from "../src/cards/mention-resolver";

const flush = () => new Promise((r) => setTimeout(r, 5));
const deletedAll = (calls: string[][]) => async (ids: string[]): Promise<ElementSummary[]> => {
  calls.push(ids);
  return ids.map((id) => ({ status: "deleted", id }));
};

describe("mention resolver", () => {
  it("batches unknown ids into one lookup and caches the answers", async () => {
    const calls: string[][] = [];
    const r = createMentionResolver({ lookup: deletedAll(calls), setTimer: (fn) => setTimeout(fn, 0) });
    expect(r.get("a")).toBeUndefined(); r.get("b"); r.get("a");
    await flush();
    expect(calls).toEqual([["a", "b"]]);
    expect(r.get("a")).toEqual({ status: "deleted", id: "a" });
    r.get("a"); await flush();
    expect(calls).toHaveLength(1);
  });

  it("splits more than 200 ids into several lookups", async () => {
    const calls: string[][] = [];
    const r = createMentionResolver({ lookup: deletedAll(calls), setTimer: (fn) => setTimeout(fn, 0) });
    for (let i = 0; i < 450; i++) r.get(`e${i}`);
    await flush();
    expect(calls.map((c) => c.length)).toEqual([200, 200, 50]);
  });

  it("refetches after invalidate, keeps showing the old answer meanwhile, and notifies", async () => {
    const calls: string[][] = [];
    let label = "舊名";
    const r = createMentionResolver({
      lookup: async (ids) => { calls.push(ids); return ids.map((id) => ({ status: "ok", id, spaceId: "s", spaceName: "書", kind: "sticky", label })); },
      setTimer: (fn) => setTimeout(fn, 0),
    });
    r.get("a"); await flush();
    let notified = 0;
    r.subscribe(() => { notified++; });
    label = "新名";
    r.invalidate();
    expect(r.get("a")).toMatchObject({ label: "舊名" });
    await flush();
    expect(calls).toHaveLength(2);
    expect(r.get("a")).toMatchObject({ label: "新名" });
    expect(notified).toBeGreaterThan(0);
  });

  it("keeps working after a failed lookup", async () => {
    let fail = true;
    const r = createMentionResolver({
      lookup: async (ids) => { if (fail) throw new Error("down"); return ids.map((id) => ({ status: "deleted", id })); },
      setTimer: (fn) => setTimeout(fn, 0),
    });
    r.get("a"); await flush();
    expect(r.get("a")).toBeUndefined();
    fail = false;
    await flush();
    expect(r.get("a")).toEqual({ status: "deleted", id: "a" });
  });
});
