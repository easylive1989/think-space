import { describe, it, expect, vi } from "vitest";
import { takeOver, type Page, type Worker } from "../src/trial/take-over";

function memory() {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), kept };
}

function worker(over: Partial<Worker> & { controlledAfter?: "now" | "change" | "never" } = {}): Worker {
  let controlled = over.controlledAfter === "now";
  return {
    supported: true,
    register: async () => {},
    controlled: () => controlled,
    controllerChange: () => over.controlledAfter === "change" ? Promise.resolve().then(() => { controlled = true; }) : new Promise(() => {}),
    ...over,
  };
}

describe("the trial waits for its Service Worker before drawing", () => {
  it("is ready when the page is already controlled", async () => {
    const page: Page = { storage: () => memory(), reload: vi.fn() };
    expect(await takeOver(worker({ controlledAfter: "now" }), page)).toBe("ready");
    expect(page.reload).not.toHaveBeenCalled();
  });

  it("is ready once the worker takes the page (the first visit)", async () => {
    expect(await takeOver(worker({ controlledAfter: "change" }), { storage: () => memory(), reload: vi.fn() })).toBe("ready");
  });

  it("reloads once when the page stays uncontrolled (a forced reload), then gives up", async () => {
    const store = memory();
    const page: Page = { storage: () => store, reload: vi.fn() };
    expect(await takeOver(worker({ controlledAfter: "never" }), page, 5)).toBe("reloading");
    expect(page.reload).toHaveBeenCalledTimes(1);
    expect(await takeOver(worker({ controlledAfter: "never" }), page, 5)).toBe("unsupported");
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it("forgets the reload once it worked, so a later forced reload gets its one again", async () => {
    const store = memory();
    const page: Page = { storage: () => store, reload: vi.fn() };
    await takeOver(worker({ controlledAfter: "never" }), page, 5);
    await takeOver(worker({ controlledAfter: "now" }), page);
    expect(await takeOver(worker({ controlledAfter: "never" }), page, 5)).toBe("reloading");
  });

  it("cannot work without Service Workers, a failed registration, or nowhere to remember the reload", async () => {
    const page: Page = { storage: () => memory(), reload: vi.fn() };
    expect(await takeOver({ ...worker(), supported: false }, page)).toBe("unsupported");
    expect(await takeOver(worker({ register: () => Promise.reject(new Error("no")) }), page)).toBe("unsupported");
    const noStorage: Page = { storage: () => { throw new Error("private"); }, reload: vi.fn() };
    expect(await takeOver(worker({ controlledAfter: "never" }), noStorage, 5)).toBe("unsupported");
    expect(noStorage.reload).not.toHaveBeenCalled();
  });
});

describe("the trial's 設定", () => {
  it("has every part, 試用資料 too, those needing the server marked; the site never has 試用資料", async () => {
    const { settingsParts, SITE_ONLY_PARTS } = await import("../src/pages/SettingsPage");
    expect(settingsParts(true).map((p) => p.key)).toEqual(["account", "backup", "reading", "ai", "speech", "connections", "trash", "trial"]);
    expect(SITE_ONLY_PARTS).toEqual(["account", "ai", "speech", "connections"]);
    expect(settingsParts(false).map((p) => p.key)).toEqual(["account", "backup", "reading", "ai", "speech", "connections", "trash"]);
  });
});

describe("what the trial's canvas says about saving", () => {
  it("says nothing while all is kept, and why a change is not", async () => {
    const { trialSaveNote } = await import("../src/trial/save-note");
    expect(trialSaveNote({ status: "saved", lastSavedAt: 1 })).toBeNull();
    expect(trialSaveNote({ status: "saving", dirty: 1 })).toBeNull();
    expect(trialSaveNote({ status: "saved", lastSavedAt: 1, warning: "卡片「甲」沒有存：試用空間滿了" })).toBe("卡片「甲」沒有存：試用空間滿了");
    expect(trialSaveNote({ status: "blocked", dirty: 1, message: "x", gone: true })).toBe("找不到這個白板（試用資料可能清空重來過），變更沒有存");
    expect(trialSaveNote({ status: "error", dirty: 1, message: "503", retryInMs: 2000 })).toBe("變更還沒存好，2 秒後再試");
  });
});

describe("a new release of the trial", () => {
  it("is nothing while the page and its Service Worker are the same release", async () => {
    const { updateTrial } = await import("../src/trial/update");
    const reloads: string[] = [];
    expect(await updateTrial({ build: async () => "r1", waiting: async () => null, takeOver: async () => {}, reload: () => reloads.push("reload") }, "r1")).toBe("current");
    expect(reloads).toEqual([]);
  });

  it("lets the new Service Worker take over, then reloads; reloads alone when the page is the old one", async () => {
    const { updateTrial } = await import("../src/trial/update");
    const did: string[] = [];
    const deps = (waiting: boolean) => ({
      build: async () => "r1",
      waiting: async () => (waiting ? { postMessage: (m: unknown) => did.push(`post ${m}`) } : null),
      takeOver: () => Promise.resolve().then(() => { did.push("taken"); }),
      reload: () => did.push("reload"),
    });
    expect(await updateTrial(deps(true), "r2", true)).toBe("updated");
    expect(did).toEqual(["post skip-waiting", "taken", "reload"]);
    did.length = 0;
    expect(await updateTrial(deps(false), "r2", true)).toBe("updated");
    expect(did).toEqual(["reload"]);
  });

  it("waits for a new Service Worker still being installed, and gives up on one that does not finish", async () => {
    const { waitingWorker } = await import("../src/trial/update");
    const fake = () => {
      const listeners: (() => void)[] = [];
      const worker = { state: "installing", postMessage: () => {}, addEventListener: (_: string, f: () => void) => listeners.push(f) };
      const registration = { waiting: null as typeof worker | null, installing: worker as typeof worker | null };
      const install = (state: string) => {
        worker.state = state;
        if (state === "installed") { registration.waiting = worker; registration.installing = null; }
        for (const f of listeners) f();
      };
      return { worker, registration, install };
    };
    const a = fake();
    const found = waitingWorker(a.registration, 1000);
    a.install("installed");
    expect(await found).toBe(a.worker);
    const b = fake();
    const gone = waitingWorker(b.registration, 1000);
    b.install("redundant");
    expect(await gone).toBeNull();
    expect(await waitingWorker(fake().registration, 10)).toBeNull();
    expect(await waitingWorker(undefined, 10)).toBeNull();
  });

  it("only says so until asked to", async () => {
    const { updateTrial } = await import("../src/trial/update");
    expect(await updateTrial({ build: async () => "r1", waiting: async () => null, takeOver: async () => {}, reload: () => {} }, "r2")).toBe("outdated");
    expect(await updateTrial({ build: async () => { throw new Error("offline"); }, waiting: async () => null, takeOver: async () => {}, reload: () => {} }, "r2")).toBe("current");
  });
});
