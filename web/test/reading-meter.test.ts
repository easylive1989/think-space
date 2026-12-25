import { describe, expect, it } from "vitest";
import { createReadingMeter, type Said } from "../src/shell/reading-meter";

function setup() {
  let t = 0;
  let visible = true;
  let fails = false;
  const sent: (Said & { keepalive?: true })[] = [];
  const meter = createReadingMeter({
    now: () => t,
    visible: () => visible,
    send: async (said, keepalive) => {
      if (fails) throw new Error("offline");
      sent.push({ ...said, ...(keepalive ? { keepalive: true as const } : {}) });
    },
  });
  /** so many seconds go by, ticking once a second */
  const wait = async (seconds: number, each?: () => void) => {
    for (let i = 0; i < seconds; i++) { t += 1000; each?.(); meter.tick(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }
  };
  const total = () => sent.reduce((sum, s) => sum + s.seconds, 0);
  return { meter, sent, wait, total, hide: () => { visible = false; }, show: () => { visible = true; }, fail: (on: boolean) => { fails = on; }, skip: (ms: number) => { t += ms; } };
}

describe("createReadingMeter", () => {
  it("says nothing of a page passed through", async () => {
    const m = setup();
    await m.wait(1);
    m.meter.edited();
    m.meter.flush(true);
    expect(m.sent).toEqual([]);
  });

  it("says it was opened, then every half minute what was added, and the rest as it goes away", async () => {
    const m = setup();
    m.meter.reached(0.2);
    await m.wait(2);
    expect(m.sent).toEqual([{ seconds: 2, reach: 0.2 }]);
    m.meter.reached(0.8);
    m.meter.reached(0.5);
    await m.wait(30);
    expect(m.sent[1]).toEqual({ seconds: 30, reach: 0.8 });
    await m.wait(5);
    expect(m.sent).toHaveLength(2);
    m.meter.flush(true);
    expect(m.sent[2]).toEqual({ seconds: 5, reach: 0.8, keepalive: true });
    m.meter.flush(true);
    expect(m.sent).toHaveLength(3);
  });

  it("counts no time while hidden, nor once nothing is done for two minutes, until something is", async () => {
    const m = setup();
    await m.wait(10);
    m.hide();
    await m.wait(60);
    m.show();
    m.meter.touch();
    await m.wait(300);
    m.meter.flush();
    expect(m.total()).toBe(130);
    m.meter.touch();
    await m.wait(10);
    m.meter.flush();
    expect(m.total()).toBe(140);
  });

  it("counts what plays, hidden and untouched, and how far it played", async () => {
    const m = setup();
    m.hide();
    let at = 0;
    await m.wait(200, () => m.meter.played(++at / 400));
    m.meter.flush();
    expect(m.total()).toBe(200);
    expect(m.sent.at(-1)!.reach).toBe(0.5);
  });

  it("does not count the time the computer slept", async () => {
    const m = setup();
    await m.wait(2);
    m.skip(3600_000);
    m.meter.touch();
    m.meter.flush();
    expect(m.total()).toBe(7);
  });

  it("says again what could not be said, no more at once than the server takes", async () => {
    const m = setup();
    m.fail(true);
    await m.wait(100, () => m.meter.touch());
    m.meter.edited();
    await m.wait(60, () => m.meter.touch());
    m.fail(false);
    await m.wait(35, () => m.meter.touch());
    m.meter.flush();
    await m.wait(1);
    m.meter.flush();
    expect(m.sent[0]).toMatchObject({ seconds: 120, edited: true });
    expect(m.sent.filter((s) => s.edited)).toHaveLength(1);
    expect(m.total()).toBe(196);
  });
});
