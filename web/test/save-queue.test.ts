import { describe, it, expect, beforeEach, vi } from "vitest";
import type { SaveBatch, SaveResult } from "@think/shared";
import { createSaveQueue, type SaveQueue } from "../src/canvas/save-queue";
import { toInput } from "../src/canvas/element-mapping";
import { ApiError } from "../src/api/client";

const el = (id: string, version: number) => ({ id, type: "rectangle", version, isDeleted: false, index: "a0" }) as any;
const flush = () => new Promise((r) => setTimeout(r, 0));

let saves: SaveBatch[]; let saveOpts: { keepalive: boolean }[]; let failures: unknown[];
/** the base each save was sent with, kept apart so batch comparisons stay readable */
let bases: (Record<string, number> | undefined)[];
/** what the fake server answers; by default every element saves with version 1 */
let answer: (batch: SaveBatch) => Partial<SaveResult>;
let gate: Promise<void> | null;
let rejectIds: Set<string>; let failedAttempts: Set<number>;
const card = (id: string, text: string, version = 1) => ({
  id, type: "embeddable", version, isDeleted: false, index: "a0", link: `thinkspace://card/${id}`, customData: { kind: "sticky", text },
}) as any;
let timers: {
  pending: { fn: () => void; ms: number; handle: number }[];
  runAll(opts?: { maxRuns?: number }): Promise<void>;
};

beforeEach(() => {
  saves = []; saveOpts = []; failures = []; gate = null; rejectIds = new Set(); failedAttempts = new Set();
  bases = []; answer = () => ({});
  let next = 1;
  const pending: { fn: () => void; ms: number; handle: number }[] = [];
  timers = {
    pending,
    async runAll({ maxRuns = 50 } = {}) {
      await flush();
      for (let i = 0; i < maxRuns && pending.length; i++) {
        pending.sort((a, b) => a.ms - b.ms);
        const t = pending.shift()!;
        t.fn();
        await flush(); await flush();
      }
    },
  };
  (timers as any).set = (fn: () => void, ms: number) => { const handle = next++; pending.push({ fn, ms, handle }); return handle; };
  (timers as any).clear = (h: unknown) => { const i = pending.findIndex((t) => t.handle === h); if (i >= 0) pending.splice(i, 1); };
});

function failNext(times: number, err: unknown) { for (let i = 0; i < times; i++) failures.push(err); }

function makeQueue(initial: any[], extra: Partial<Parameters<typeof createSaveQueue>[0]> = {}): SaveQueue {
  return createSaveQueue({
    initial,
    save: async (batch, opts): Promise<SaveResult> => {
      const { base, ...rest } = batch;
      saves.push(rest); saveOpts.push(opts); bases.push(base);
      if (gate) await gate;
      const err = failures.shift();
      if (err) { failedAttempts.add(saves.length - 1); throw err; }
      if (batch.upserts.some((u) => rejectIds.has(u.id))) {
        failedAttempts.add(saves.length - 1);
        throw new ApiError(400, "invalid_body", { error: "invalid_body" });
      }
      return { savedAt: 1, versions: {}, conflicts: [], revision: 0, ...answer(batch) };
    },
    now: () => 0,
    setTimer: (timers as any).set,
    clearTimer: (timers as any).clear,
    ...extra,
  });
}

describe("save queue", () => {
  it("debounces bursts into one save with only changed elements", async () => {
    const q = makeQueue([el("a", 1), el("b", 1)]);
    q.observe([el("a", 2), el("b", 1)]);
    q.observe([el("a", 3), el("b", 1)]);
    expect(saves).toHaveLength(0);
    expect(timers.pending.map((t) => t.ms)).toEqual([800]);
    await timers.runAll();
    expect(saves).toEqual([{ upserts: [toInput(el("a", 3))], deletes: [] }]);
    expect(q.state()).toMatchObject({ status: "saved" });
  });

  it("ignores changes that do not touch elements, like panning", async () => {
    const q = makeQueue([el("a", 1)]);
    q.observe([el("a", 1)]);
    expect(timers.pending).toHaveLength(0);
    expect(q.state()).toMatchObject({ status: "saved" });
  });

  it("waits for an image's upload before saving it", async () => {
    const q = makeQueue([]);
    const img = (fileId: string | null, version: number) => ({ id: "i", type: "image", version, isDeleted: false, index: "a0", fileId, customData: {} }) as any;
    q.observe([img(null, 1)]);
    await timers.runAll();
    expect(saves).toHaveLength(0);
    q.observe([img("fileIdfileIdfileId0000", 2)]);
    await timers.runAll();
    expect(saves[0]!.upserts.map((u) => u.id)).toEqual(["i"]);
  });

  it("waits for an embed's link before saving it", async () => {
    const q = makeQueue([]);
    const embed = (link: string | null, version: number) => ({ id: "e", type: "embeddable", version, isDeleted: false, index: "a0", link }) as any;
    q.observe([embed(null, 1)]);
    await timers.runAll();
    expect(saves).toHaveLength(0);
    q.observe([embed("https://example.com/", 2)]);
    await timers.runAll();
    expect(saves[0]!.upserts.map((u) => [u.id, u.kind])).toEqual([["e", "embed"]]);
    // a link it cannot show (typed without a scheme) is kept as a plain shape rather than left unsaved
    q.observe([embed("example.com", 3)]);
    await timers.runAll();
    expect(saves[1]!.upserts.map((u) => [u.id, u.kind, (u.data as any).link])).toEqual([["e", "shape", "example.com"]]);
  });

  it("sends deletes only for elements the server has", async () => {
    const q = makeQueue([el("a", 1)]);
    q.observe([{ ...el("a", 2), isDeleted: true }, { ...el("new", 1), isDeleted: true }]);
    await timers.runAll();
    expect(saves[0]).toEqual({ upserts: [], deletes: ["a"] });
  });

  it("restores an element deleted and undone before saving", async () => {
    const q = makeQueue([el("a", 1)]);
    q.observe([{ ...el("a", 2), isDeleted: true }]);
    q.observe([el("a", 3)]);
    await timers.runAll();
    expect(saves[0]).toEqual({ upserts: [toInput(el("a", 3))], deletes: [] });
  });

  it("retries with backoff after failures and loses nothing", async () => {
    failNext(2, new ApiError(0, "network", null));
    const q = makeQueue([el("a", 1)]);
    q.observe([el("a", 2)]);
    await timers.runAll({ maxRuns: 1 });
    expect(q.state()).toMatchObject({ status: "error", dirty: 1, retryInMs: 1000 });
    q.observe([el("a", 3)]);
    await timers.runAll();
    expect(saves.at(-1)).toEqual({ upserts: [toInput(el("a", 3))], deletes: [] });
    expect(q.hasUnsaved()).toBe(false);
    expect(q.state()).toMatchObject({ status: "saved" });
  });

  it("retries a 503 like any other failure (the server never goes read-only now that Notion is gone)", async () => {
    failNext(1, new ApiError(503, "rebuilding", { error: "rebuilding" }));
    const q = makeQueue([el("a", 1)]);
    q.observe([el("a", 2)]);
    await timers.runAll({ maxRuns: 1 });
    expect(q.state()).toMatchObject({ status: "error", dirty: 1, retryInMs: 1000 });
  });

  it("skips an element the server says belongs to another space and says so", async () => {
    failNext(1, new ApiError(409, "element_in_other_space", { error: "element_in_other_space", id: "x" }));
    const q = makeQueue([]);
    q.observe([el("x", 1), el("y", 1)]);
    await timers.runAll();
    expect(saves.at(-1)).toEqual({ upserts: [toInput(el("y", 1))], deletes: [] });
    expect(q.hasUnsaved()).toBe(false);
    expect(q.state()).toMatchObject({ status: "saved", warning: "有 1 個元素無法儲存" });
  });

  it("isolates an element the server rejects and keeps saving the rest", async () => {
    rejectIds.add("bad");
    const q = makeQueue([]);
    q.observe([card("bad", "超長的便利貼內容"), el("ok1", 1), el("ok2", 1)]);
    await timers.runAll();
    const savedIds = saves.filter((_, i) => !failedAttempts.has(i)).flatMap((s) => s.upserts.map((u) => u.id)).sort();
    expect(savedIds).toEqual(["ok1", "ok2"]);
    expect(q.hasUnsaved()).toBe(false);
    expect(q.state()).toMatchObject({ status: "saved", warning: "卡片「超長的便利貼內容」無法儲存（內容太大或格式錯誤）" });
    q.observe([card("bad", "超長的便利貼內容", 2), el("ok1", 2), el("ok2", 1)]);
    await timers.runAll();
    expect(saves.at(-1)!.upserts.map((u) => u.id)).toEqual(["ok1"]);
  });

  it("says the session has expired, and saves again once the owner has logged in again", async () => {
    failNext(1, new ApiError(401, "unauthorized", { error: "unauthorized" }));
    const q = makeQueue([el("a", 1)]);
    q.observe([el("a", 2)]);
    await timers.runAll({ maxRuns: 1 });
    expect(q.state()).toEqual({ status: "blocked", dirty: 1, message: "登入已過期，請重新登入" });
    q.observe([el("a", 3)]);
    expect(q.state()).toMatchObject({ status: "blocked", dirty: 1 });
    await timers.runAll();
    expect(saves).toHaveLength(2);
    expect(q.state()).toMatchObject({ status: "saved" });
  });

  it("asks now and then while the session is expired, without a change", async () => {
    failNext(1, new ApiError(401, "unauthorized", { error: "unauthorized" }));
    const q = makeQueue([el("a", 1)]);
    q.observe([el("a", 2)]);
    await flush(); timers.pending.shift()!.fn(); await flush(); await flush();
    expect(q.state().status).toBe("blocked");
    expect(timers.pending.map((t) => t.ms)).toEqual([15_000]);
    timers.pending.shift()!.fn(); await flush(); await flush();
    expect(q.state().status).toBe("saved");
  });

  it("sends changes that keep coming every few seconds, not only once they stop", async () => {
    let now = 0;
    const q = makeQueue([el("a", 1)], { now: () => now });
    for (let i = 0; i < 49; i++) { now = i * 100; q.observe([el("a", 2 + i)]); }
    expect(timers.pending.map((t) => t.ms)).toEqual([200]);
  });

  /** a server that keeps what it is sent; the answers to the saves in `lose` never come */
  function serverOf(lose: number[]) {
    const has = new Map<string, any>([["a", { id: "a", kind: "sticky", text: "0", data: {}, version: 1 }]]);
    let n = 0;
    return {
      has,
      readBack: async (ids: string[]) => ids.flatMap((id) => (has.has(id) ? [structuredClone(has.get(id))] : [])),
      save: async (batch: SaveBatch): Promise<SaveResult> => {
        const result: SaveResult = { savedAt: 1, versions: {}, conflicts: [], revision: 0 };
        for (const u of batch.upserts) {
          const there = has.get(u.id);
          if (there && batch.base?.[u.id] !== there.version) { result.conflicts.push({ id: u.id, version: there.version, deleted: false }); continue; }
          // the fields of its data come back in another order
          const data = Object.fromEntries(Object.entries(u.data as object).reverse());
          has.set(u.id, { ...u, data, version: (there?.version ?? 0) + 1 });
          result.versions[u.id] = has.get(u.id).version;
        }
        if (lose.includes(++n)) throw new ApiError(0, "network", null);
        return result;
      },
    };
  }

  it("knows its own save again when only the answer was lost, and goes on saving", async () => {
    const server = serverOf([1]);
    const conflicts: string[][] = [];
    const q = makeQueue([card("a", "0", 1)], { serverVersions: { a: 1 }, onConflict: (ids) => conflicts.push(ids), save: server.save, readBack: server.readBack });
    q.observe([card("a", "hel", 2)]); await q.flushNow();
    q.observe([card("a", "hello", 3)]); await timers.runAll();
    expect(server.has.get("a").text).toBe("hello");
    q.observe([card("a", "hello world", 4)]); await timers.runAll();
    expect(server.has.get("a").text).toBe("hello world");
    expect([conflicts, q.lostChanges(), q.hasUnsaved()]).toEqual([[], 0, false]);
  });

  it("does not take someone else's change for its own after a lost answer", async () => {
    const server = serverOf([1]);
    const q = makeQueue([card("a", "0", 1)], { serverVersions: { a: 1 }, save: server.save, readBack: server.readBack });
    q.observe([card("a", "我的", 2)]); await q.flushNow();
    server.has.set("a", { ...server.has.get("a"), text: "別人的", version: 3 });
    await timers.runAll();
    expect([server.has.get("a").text, q.lostChanges()]).toEqual(["別人的", 1]);
  });

  it("knows its own save in a read of the board made before it tried again", async () => {
    const server = serverOf([1]);
    const q = makeQueue([card("a", "0", 1)], { serverVersions: { a: 1 }, save: server.save });
    q.observe([card("a", "hel", 2)]); await q.flushNow();
    q.observe([card("a", "hello", 3)]);
    q.recognise([...server.has.values()]);
    expect([q.knownVersion("a"), q.isUnsaved("a")]).toEqual([2, true]);
    await timers.runAll();
    expect(server.has.get("a").text).toBe("hello");
  });

  it("sends what was typed after a lost answer in the same flush", async () => {
    const server = serverOf([1]);
    const onRecognised = vi.fn();
    const q = makeQueue([card("a", "0", 1)], { serverVersions: { a: 1 }, save: server.save, readBack: server.readBack, onRecognised });
    q.observe([card("a", "hel", 2)]); await q.flushNow();
    q.observe([card("a", "hello", 3)]); await q.flushNow({ keepalive: true });
    expect([server.has.get("a").text, q.hasUnsaved()]).toEqual(["hello", false]);
    expect(onRecognised).toHaveBeenCalledOnce();
  });

  it("keeps an element put back after a delete whose answer was lost", async () => {
    const { mergeRemote } = await import("../src/diagram/remote");
    let lose = true;
    const q = makeQueue([card("a", "甲", 1)], { serverVersions: { a: 1 }, save: async () => {
      if (lose) throw new ApiError(0, "network", null);
      return { savedAt: 1, versions: { a: 3 }, conflicts: [], revision: 3 };
    } });
    q.observe([{ ...card("a", "甲", 2), isDeleted: true }]); await q.flushNow();
    q.observe([card("a", "甲", 3)]);
    lose = false;
    // the board read before it is sent again: the delete was written
    q.recognise([]);
    const local = [{ id: "a", kind: "node", text: "甲", data: {} }] as any;
    expect(mergeRemote({ local, server: [], knownVersion: q.knownVersion, isUnsaved: q.isUnsaved, holds: q.holds, plain: (e: any) => e }))
      .toEqual({ changes: [], adopt: [], conflicts: 0 });
    await timers.runAll();
    expect([q.holds("a"), q.hasUnsaved()]).toEqual([true, false]);
  });

  it("tries again later when what the server has cannot be read back", async () => {
    const server = serverOf([1]);
    let reads = 0;
    const q = makeQueue([card("a", "0", 1)], { serverVersions: { a: 1 }, save: server.save, readBack: async (ids) => {
      if (++reads === 1) throw new TypeError("Failed to fetch");
      return server.readBack(ids);
    } });
    q.observe([card("a", "hel", 2)]); await q.flushNow();
    q.observe([card("a", "hello", 3)]); await timers.runAll();
    expect([server.has.get("a").text, q.lostChanges()]).toEqual(["hello", 0]);
  });

  it("deletes an element whose first save may have been written", async () => {
    const server = serverOf([1]);
    const onRecognised = vi.fn();
    const q = makeQueue([], { save: async (b) => {
      const there = b.deletes.map((id) => server.has.get(id)).find((e) => e && b.base![e.id] !== e.version);
      if (there) return { savedAt: 1, versions: {}, conflicts: [{ id: there.id, version: there.version, deleted: false }], revision: 0 };
      for (const id of b.deletes) server.has.delete(id);
      return server.save(b);
    }, readBack: server.readBack, onRecognised });
    q.observe([card("new", "剛貼的", 1)]); await q.flushNow();
    expect([server.has.has("new"), q.awaitsAnswer()]).toEqual([true, true]);
    q.observe([{ ...card("new", "剛貼的", 2), isDeleted: true }]);
    await timers.runAll();
    expect([server.has.has("new"), q.awaitsAnswer(), q.hasUnsaved()]).toEqual([false, false, false]);
    expect(onRecognised).toHaveBeenCalledOnce();
  });

  it("counts what the server refused apart, until it changes or goes", async () => {
    rejectIds = new Set(["a"]);
    const q = makeQueue([]);
    q.observe([el("a", 1)]);
    await timers.runAll();
    expect([q.refusedChanges(), q.lostChanges()]).toEqual([1, 0]);
    q.observe([{ ...el("a", 2), isDeleted: true }]);
    expect(q.refusedChanges()).toBe(0);
  });

  it("is let go in the background once what was left unsaved is saved", async () => {
    const { drainInBackground } = await import("../src/save/drain");
    failNext(1, new TypeError("Failed to fetch"));
    const q = makeQueue([el("a", 1)]);
    const dispose = vi.spyOn(q, "dispose");
    q.observe([el("a", 2)]); await q.flushNow();
    drainInBackground(q);
    await timers.runAll();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("is let go in the background when its board was deleted: it can never be saved", async () => {
    const { drainInBackground } = await import("../src/save/drain");
    failNext(1, new TypeError("Failed to fetch"));
    const q = makeQueue([el("a", 1)]);
    const dispose = vi.spyOn(q, "dispose");
    q.observe([el("a", 2)]); await q.flushNow();
    drainInBackground(q);
    failNext(1, new ApiError(404, "not_found", { error: "not_found" }));
    await timers.runAll();
    expect(dispose).toHaveBeenCalledOnce();
    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(false);
  });

  it("stops retrying when the space no longer exists", async () => {
    failNext(1, new ApiError(404, "not_found", { error: "not_found" }));
    const q = makeQueue([el("a", 1)]);
    q.observe([el("a", 2)]);
    await timers.runAll();
    expect(q.state()).toEqual({ status: "blocked", dirty: 1, message: "這個白板已被刪除，變更無法儲存", gone: true });
  });

  it("says the trial is full when its database refuses the change (413 quota_exceeded)", async () => {
    failNext(1, new ApiError(413, "quota_exceeded", { error: "quota_exceeded" }));
    const q = makeQueue([]);
    q.observe([card("big", "很長的便利貼")]);
    await timers.runAll();
    expect(q.state()).toMatchObject({ status: "saved", warning: "卡片「很長的便利貼」沒有存：試用空間滿了" });
  });

  it("sends small requests with keepalive so a closing tab cannot cut them off", async () => {
    const q = makeQueue([]);
    q.observe([el("a", 1)]);
    await timers.runAll();
    expect(saveOpts[0]).toEqual({ keepalive: true });
    q.observe([el("a", 1), { ...el("big", 1), type: "text", text: "x".repeat(70_000) }]);
    await timers.runAll();
    expect(saveOpts.at(-1)).toEqual({ keepalive: false });
  });

  it("keeps every keepalive flush under 60KB", async () => {
    const q = makeQueue([]);
    q.observe(Array.from({ length: 200 }, (_, i) => ({ ...el(`t${i}`, 1), type: "text", text: "字".repeat(300) })));
    await q.flushNow({ keepalive: true });
    expect(saves.length).toBeGreaterThan(1);
    for (const s of saves) expect(new TextEncoder().encode(JSON.stringify(s)).length).toBeLessThan(60_000);
    expect(saveOpts.every((o) => o.keepalive)).toBe(true);
    expect(q.hasUnsaved()).toBe(false);
  });

  it("flushNow sends immediately with keepalive", async () => {
    const q = makeQueue([el("a", 1)]);
    q.observe([el("a", 2)]);
    await q.flushNow({ keepalive: true });
    expect(saveOpts[0]).toEqual({ keepalive: true });
    expect(q.hasUnsaved()).toBe(false);
    expect(timers.pending).toHaveLength(0);
  });

  it("splits large changes into batches of 500", async () => {
    const q = makeQueue([]);
    q.observe(Array.from({ length: 1200 }, (_, i) => el(`e${i}`, 1)));
    await timers.runAll();
    expect(saves.map((s) => s.upserts.length)).toEqual([500, 500, 200]);
  });

  it("never runs two saves at once", async () => {
    let release!: () => void;
    gate = new Promise((r) => { release = r; });
    const q = makeQueue([el("a", 1)]);
    q.observe([el("a", 2)]);
    await timers.runAll({ maxRuns: 1 });
    expect(saves).toHaveLength(1);
    q.observe([el("a", 3)]);
    await timers.runAll({ maxRuns: 1 });
    expect(saves).toHaveLength(1);
    expect(q.state()).toMatchObject({ status: "saving" });
    gate = null; release();
    await timers.runAll();
    expect(saves).toHaveLength(2);
    expect(saves[1]).toEqual({ upserts: [toInput(el("a", 3))], deletes: [] });
  });

  it("notifies subscribers of state changes", async () => {
    const q = makeQueue([el("a", 1)]);
    const seen: string[] = [];
    q.subscribe((s) => seen.push(s.status));
    q.observe([el("a", 2)]);
    await timers.runAll();
    expect(seen).toEqual(["pending", "saving", "saved"]);
  });

  it("sends the server version each change is based on", async () => {
    const q = makeQueue([el("a", 1), el("gone", 1)], { serverVersions: { a: 5, gone: 2 } });
    q.observe([el("a", 2), { ...el("gone", 2), isDeleted: true }, el("new", 1)]);
    await timers.runAll();
    expect(bases[0]).toEqual({ a: 5, gone: 2, new: 0 });
  });

  it("uses the versions the server returns for the next save", async () => {
    const q = makeQueue([el("a", 1)], { serverVersions: { a: 5 } });
    answer = () => ({ versions: { a: 6 } });
    q.observe([el("a", 2)]);
    await timers.runAll();
    q.observe([el("a", 3)]);
    await timers.runAll();
    expect(bases[1]).toEqual({ a: 6 });
  });

  it("stops sending elements the server reports in conflict and says so", async () => {
    const conflicted: string[][] = [];
    const q = makeQueue([el("a", 1)], { serverVersions: { a: 5 }, onConflict: (ids) => conflicted.push(ids) });
    answer = () => ({ conflicts: [{ id: "a", version: 7, deleted: false }] });
    q.observe([el("a", 2)]);
    await timers.runAll();
    expect(conflicted).toEqual([["a"]]);
    expect(q.state()).toMatchObject({ status: "saved", warning: "有 1 個元素已在其他地方更新，這裡的修改沒有儲存，請重新整理" });
    q.observe([el("a", 3)]);
    await timers.runAll();
    expect(saves).toHaveLength(1);
    expect(q.hasUnsaved()).toBe(false);
  });

  it("counts the changes a conflict kept from being saved", async () => {
    const q = makeQueue([el("a", 1), el("b", 1)], { serverVersions: { a: 5, b: 5 } });
    expect(q.lostChanges()).toBe(0);
    answer = () => ({ conflicts: [{ id: "a", version: 7, deleted: false }], versions: { b: 6 } });
    q.observe([el("a", 2), el("b", 2)]);
    await timers.runAll();
    expect(q.lostChanges()).toBe(1);
    // nothing is retried, so leaving the canvas must not keep it draining in the background
    expect(q.hasUnsaved()).toBe(false);
  });

  it("keeps saving the other elements of a batch with conflicts", async () => {
    const q = makeQueue([el("a", 1), el("b", 1)], { serverVersions: { a: 5, b: 5 } });
    answer = () => ({ conflicts: [{ id: "a", version: 7, deleted: false }], versions: { b: 6 } });
    q.observe([el("a", 2), el("b", 2)]);
    await timers.runAll();
    answer = () => ({});
    q.observe([el("a", 2), el("b", 3)]);
    await timers.runAll();
    expect(saves[1]!.upserts.map((u) => u.id)).toEqual(["b"]);
    expect(bases[1]).toEqual({ b: 6 });
  });

  it("tells the page about each save's result", async () => {
    const results: SaveResult[] = [];
    const q = makeQueue([el("a", 1)], { serverVersions: { a: 1 }, onSaved: (r) => results.push(r) });
    answer = () => ({ revision: 9 });
    q.observe([el("a", 2)]);
    await timers.runAll();
    expect(results.map((r) => r.revision)).toEqual([9]);
  });

  it("tells the page when a save starts and when one fails", async () => {
    const events: string[] = [];
    const q = makeQueue([el("a", 1)], {
      serverVersions: { a: 1 },
      onSaveStart: () => events.push("start"), onSaved: () => events.push("saved"), onSaveFailed: () => events.push("failed"),
    });
    failNext(1, new Error("offline"));
    q.observe([el("a", 2)]);
    await timers.runAll({ maxRuns: 3 });
    expect(events.slice(0, 4)).toEqual(["start", "failed", "start", "saved"]);
  });
});


describe("adopt", () => {
  it("counts an element the server already has as saved, and bases later edits on its version", async () => {
    const q = makeQueue([]);
    const placed = card("p", "從別的白板來的", 1);
    q.adopt([{ el: placed, serverVersion: 1 }]);
    q.observe([placed]);
    await timers.runAll();
    expect(saves).toEqual([]);
    expect(q.hasUnsaved()).toBe(false);
    q.observe([card("p", "改過", 2)]);
    await timers.runAll();
    expect(saves).toHaveLength(1);
    expect(bases[0]).toEqual({ p: 1 });
  });

  it("knows the server's version of each element, and never goes back to an older one", () => {
    const q = makeQueue([card("p", "原本的", 1)], { serverVersions: { p: 4 } });
    expect(q.knownVersion("p")).toBe(4);
    q.adopt([{ el: card("p", "比較舊的", 2), serverVersion: 3 }]);
    expect(q.knownVersion("p")).toBe(4);
    expect(q.knownVersion("nope")).toBeUndefined();
  });

  it("takes the server's copy of an element changed elsewhere: no longer in conflict, later edits save again", async () => {
    const q = makeQueue([el("a", 1)], { serverVersions: { a: 5 } });
    answer = () => ({ conflicts: [{ id: "a", version: 7, deleted: false }] });
    q.observe([el("a", 2)]);
    await timers.runAll();
    expect(q.lostChanges()).toBe(1);
    q.adopt([{ el: el("a", 3), serverVersion: 7 }]);
    expect(q.lostChanges()).toBe(0);
    expect(q.isStuck("a")).toBe(false);
    answer = () => ({ versions: { a: 8 } });
    q.observe([el("a", 4)]);
    await timers.runAll();
    expect(saves).toHaveLength(2);
    expect(bases[1]).toEqual({ a: 7 });
  });

  it("takes an element the server deleted itself as deleted there: nothing to send", async () => {
    const q = makeQueue([card("p", "畫線卡", 1)], { serverVersions: { p: 1 } });
    const gone = { ...card("p", "畫線卡", 2), isDeleted: true };
    q.adopt([{ el: gone, serverVersion: 2 }]);
    q.observe([gone]);
    await timers.runAll();
    expect(saves).toEqual([]);
    expect(q.hasUnsaved()).toBe(false);
    expect(q.knownVersion("p")).toBe(2);
  });
});

describe("isUnsaved", () => {
  it("is true from an edit until the server has it", async () => {
    const q = makeQueue([card("p", "原本的", 1)], { serverVersions: { p: 1 } });
    expect(q.isUnsaved("p")).toBe(false);
    q.observe([card("p", "改過", 2)]);
    expect([q.isUnsaved("p"), q.isStuck("p")]).toEqual([true, false]);
    await timers.runAll();
    expect(q.isUnsaved("p")).toBe(false);
  });

  it("is true for a delete until the server has it, and false for one it has", async () => {
    const q = makeQueue([card("p", "原本的", 1)], { serverVersions: { p: 1 } });
    q.observe([{ ...card("p", "原本的", 2), isDeleted: true }]);
    expect(q.isUnsaved("p")).toBe(true);
    await timers.runAll();
    expect(q.isUnsaved("p")).toBe(false);
  });

  it("stays true, and stuck, for a change the server refused", async () => {
    const q = makeQueue([card("p", "原本的", 1)], { serverVersions: { p: 1 } });
    rejectIds.add("p");
    q.observe([card("p", "壞掉的", 2)]);
    await timers.runAll();
    expect([q.isUnsaved("p"), q.isStuck("p")]).toEqual([true, true]);
  });

  it("stays true, and stuck, for a change the server kept out as a conflict", async () => {
    const q = makeQueue([card("p", "原本的", 1)], { serverVersions: { p: 1 } });
    answer = () => ({ conflicts: [{ id: "p", version: 7, deleted: false }] });
    q.observe([card("p", "別處也改了", 2)]);
    await timers.runAll();
    expect([q.isUnsaved("p"), q.isStuck("p")]).toEqual([true, true]);
  });
});
