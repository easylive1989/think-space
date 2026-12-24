import { describe, it, expect, beforeEach } from "vitest";
import { createRevisionWatch } from "../src/canvas/revision-watch";

let pending: { fn: () => void; ms: number }[];
let remote: number;
let hidden: boolean;
let stale: number;
const flush = () => new Promise((r) => setTimeout(r, 0));
async function tick() {
  const t = pending.shift();
  t?.fn();
  await flush(); await flush();
}
const watch = (initialRevision = 3) => createRevisionWatch({
  initialRevision,
  fetchRevision: async () => remote,
  setTimer: (fn, ms) => { pending.push({ fn, ms }); return pending.length; },
  clearTimer: () => { pending = []; },
  isHidden: () => hidden,
  onStale: () => { stale++; },
});

beforeEach(() => { pending = []; remote = 3; hidden = false; stale = 0; });

describe("revision watch", () => {
  it("flags a newer revision found by polling", async () => {
    watch();
    expect(pending[0]!.ms).toBe(10_000);
    await tick();
    expect(stale).toBe(0);
    remote = 4;
    await tick();
    expect(stale).toBe(1);
  });

  it("does not flag the tab's own saves", async () => {
    const w = watch();
    w.noteOwnSave(4);
    w.noteOwnSave(5);
    remote = 5;
    await tick();
    expect(stale).toBe(0);
  });

  it("does not flag a poll that sees the tab's own save still in flight", async () => {
    const w = watch();
    w.ownSaveStarted();
    remote = 4;
    await tick();
    expect(stale).toBe(0);
    w.noteOwnSave(4);
    await tick();
    expect(stale).toBe(0);
  });

  it("still flags a poll that sees more than the tab's own saves", async () => {
    const w = watch();
    w.ownSaveStarted();
    remote = 5;
    await tick();
    expect(stale).toBe(1);
  });

  it("does not flag what another writer wrote once it is shown here, but still flags what came after", async () => {
    const w = watch();
    remote = 6;
    w.adoptRevision(6);
    await tick();
    expect(stale).toBe(0);
    w.adoptRevision(4);
    remote = 7;
    await tick();
    expect(stale).toBe(1);
  });

  it("asks the page first: what it can show (AI 生成's writes) is not flagged, the rest is", async () => {
    const asked: number[] = [];
    let shows = true;
    const w = createRevisionWatch({
      initialRevision: 3, fetchRevision: async () => remote,
      setTimer: (fn, ms) => { pending.push({ fn, ms }); return pending.length; }, clearTimer: () => { pending = []; },
      isHidden: () => hidden, onStale: () => { stale++; },
      explain: async (revision) => { asked.push(revision); return shows; },
    });
    remote = 5;
    await tick();
    expect([asked, stale]).toEqual([[5], 0]);
    // its own save answered past a write of the agent's: asked too
    w.noteOwnSave(7);
    await flush(); await flush();
    expect([asked, stale]).toEqual([[5, 7], 0]);
    shows = false;
    remote = 8;
    await tick();
    expect([asked, stale]).toEqual([[5, 7, 8], 1]);
  });

  it("asks the page again next time when it could not look (\"later\"), and flags nothing meanwhile", async () => {
    const asked: number[] = [];
    let answer: boolean | "later" = "later";
    const w = createRevisionWatch({
      initialRevision: 3, fetchRevision: async () => remote,
      setTimer: (fn, ms) => { pending.push({ fn, ms }); return pending.length; }, clearTimer: () => { pending = []; },
      isHidden: () => hidden, onStale: () => { stale++; },
      explain: async (revision) => { asked.push(revision); return answer; },
    });
    remote = 5;
    await tick();
    expect([asked, stale, pending.length]).toEqual([[5], 0, 1]);
    // its own save's answer past someone else's write: not taken as known either
    w.noteOwnSave(6);
    await flush(); await flush();
    remote = 6;
    answer = true;
    await tick();
    expect([asked, stale, pending.length]).toEqual([[5, 6, 6], 0, 1]);
    // looked at now: the same revision is not asked about again
    await tick();
    expect(asked).toEqual([5, 6, 6]);
  });

  it("forgets a save that failed", async () => {
    const w = watch();
    w.ownSaveStarted();
    w.ownSaveFailed();
    remote = 4;
    await tick();
    expect(stale).toBe(1);
  });

  // renaming the space, or changing who can see it, from the canvas: the answer is the space, not its revision
  it("counts a save that moved the revision on by one without saying to what", async () => {
    const w = watch();
    w.ownSaveStarted();
    w.noteOwnBump();
    remote = 4;
    await tick();
    expect(stale).toBe(0);
    remote = 5;
    await tick();
    expect(stale).toBe(1);
  });

  it("flags a save that skipped a revision (someone wrote in between)", () => {
    const w = watch();
    w.noteOwnSave(5);
    expect(stale).toBe(1);
  });

  it("does not poll while the tab is hidden", async () => {
    let asked = 0;
    createRevisionWatch({
      initialRevision: 3, fetchRevision: async () => { asked++; return 9; },
      setTimer: (fn, ms) => { pending.push({ fn, ms }); return 1; }, clearTimer: () => {},
      isHidden: () => true, onStale: () => { stale++; },
    });
    await tick();
    expect(asked).toBe(0);
    expect(pending).toHaveLength(1);
  });

  it("flags only once and stops polling after that", async () => {
    watch();
    remote = 7;
    await tick();
    expect(stale).toBe(1);
    expect(pending).toHaveLength(0);
  });

  it("keeps polling through a failed request", async () => {
    createRevisionWatch({
      initialRevision: 3, fetchRevision: async () => { throw new Error("offline"); },
      setTimer: (fn, ms) => { pending.push({ fn, ms }); return 1; }, clearTimer: () => {},
      isHidden: () => false, onStale: () => { stale++; },
    });
    await tick();
    expect(stale).toBe(0);
    expect(pending).toHaveLength(1);
  });
});

describe("revision watch and shared cards", () => {
  let cards: number;
  let refreshed: number;
  let refreshWorks: boolean;
  const sharedWatch = () => createRevisionWatch({
    initialRevision: 3, initialCardRevision: 0,
    fetchRevision: async () => ({ revision: remote, cardRevision: cards }),
    setTimer: (fn, ms) => { pending.push({ fn, ms }); return pending.length; },
    clearTimer: () => { pending = []; },
    isHidden: () => hidden,
    onStale: () => { stale++; },
    onCardsChanged: async () => { refreshed++; return refreshWorks; },
  });
  beforeEach(() => { cards = 0; refreshed = 0; refreshWorks = true; });

  it("hears that another space rewrote this one's shared cards, without flagging it stale", async () => {
    sharedWatch();
    await tick();
    expect(refreshed).toBe(0);
    cards = 2;
    await tick();
    expect(refreshed).toBe(1);
    expect(stale).toBe(0);
    await tick();
    expect(refreshed).toBe(1);
    expect(pending).toHaveLength(1);
  });

  it("asks again next time when fetching the cards failed", async () => {
    sharedWatch();
    cards = 1;
    refreshWorks = false;
    await tick();
    refreshWorks = true;
    await tick();
    await tick();
    expect(refreshed).toBe(2);
  });

  it("still flags a newer revision first", async () => {
    sharedWatch();
    cards = 1;
    remote = 4;
    await tick();
    expect(stale).toBe(1);
    expect(refreshed).toBe(0);
  });
});
