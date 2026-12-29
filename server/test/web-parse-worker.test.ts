import { describe, it, expect, vi } from "vitest";
import { createSlots, inWorker, PARSER_SLOTS } from "../src/infrastructure/web/parse-worker";

const paragraphs = Array.from({ length: 6 }, (_, i) =>
  `<p>這是第 ${i + 1} 段，內容夠長，讓擷取程式認得這是正文。閱讀思考工作區會把它存成 markdown。</p>`).join("");
const html = `<html><head><title>好文章</title></head><body><article>${paragraphs}</article></body></html>`;

describe("inWorker: a page", () => {
  it("extracts off the main thread", async () => {
    const out = await inWorker("clipPage", [html, "https://example.com/a"]);
    expect(out.title).toBe("好文章");
    expect(out.markdown).toContain("第 3 段");
  });

  it("passes on what the extraction refused", async () => {
    await expect(inWorker("clipPage", ["<html><body></body></html>", "https://example.com/"])).rejects.toMatchObject({ code: "no_content" });
  });

  it("gives up on a page that takes too long, leaving the server free", async () => {
    await expect(inWorker("clipPage", [html, "https://example.com/a"], { deadlineMs: 1 })).rejects.toMatchObject({ code: "too_large" });
  });

  it("refuses one of more elements than there is memory for, however short", async () => {
    await expect(inWorker("cleanHtml", ["<i>".repeat(500_001)])).rejects.toMatchObject({ code: "too_large", message: "too_large: too many elements" });
  });
});

describe("inWorker", () => {
  it("reads feeds, the feeds a page announces, and OPML off the main thread", async () => {
    const feed = await inWorker("feed", ["<rss><channel><title>T</title><item><link>https://x.example/1</link></item></channel></rss>", "https://x.example/rss"]);
    expect(feed?.items.map((i) => i.url)).toEqual(["https://x.example/1"]);
    expect(await inWorker("feed", ["<html></html>", "https://x.example/"])).toBeNull();
    expect(await inWorker("feedLinks", [`<link rel="alternate" type="application/rss+xml" href="/f">`, "https://x.example/"])).toEqual(["https://x.example/f"]);
    expect((await inWorker("clipPage", [html, "https://example.com/a"])).markdown).toContain("第 3 段");
    expect(await inWorker("clipSelection", ["<p>選取的一段</p>", "https://x.example/"])).toContain("選取的一段");
    expect(await inWorker("opml", [`<opml><body><outline xmlUrl="https://x.example/f"/></body></opml>`])).toEqual([{ url: "https://x.example/f", title: "" }]);
  });
});

describe("createSlots: parsers at a time", () => {
  const later = () => { let done!: (v: string) => void; const p = new Promise<string>((r) => { done = r; }); return { p, done }; };

  it("runs at most so many at once, the rest in turn as slots free up", async () => {
    const slots = createSlots({ max: 2, maxWaiting: 5, maxWaitMs: 60_000 });
    const jobs = [later(), later(), later()];
    const started: number[] = [];
    const runs = jobs.map((j, i) => slots.run(() => { started.push(i); return j.p; }));
    await Promise.resolve();
    expect(started).toEqual([0, 1]);
    expect([slots.running, slots.waiting]).toEqual([2, 1]);
    jobs[0]!.done("a");
    expect(await runs[0]).toBe("a");
    await new Promise((r) => setTimeout(r, 0));
    expect(started).toEqual([0, 1, 2]);
    jobs[1]!.done("b"); jobs[2]!.done("c");
    expect(await Promise.all(runs)).toEqual(["a", "b", "c"]);
    expect([slots.running, slots.waiting]).toEqual([0, 0]);
  });

  it("frees the slot of a job that failed", async () => {
    const slots = createSlots({ max: 1, maxWaiting: 5, maxWaitMs: 60_000 });
    await expect(slots.run(() => Promise.reject(new Error("no")))).rejects.toThrow("no");
    await expect(slots.run(() => { throw new Error("sync"); })).rejects.toThrow("sync");
    expect(await slots.run(async () => "fine")).toBe("fine");
  });

  it("refuses as busy past so many waiting, without running it", async () => {
    const slots = createSlots({ max: 1, maxWaiting: 1, maxWaitMs: 60_000 });
    const first = later();
    const running = slots.run(() => first.p);
    const waiting = slots.run(async () => "second");
    let ran = false;
    await expect(slots.run(async () => { ran = true; return "third"; })).rejects.toMatchObject({ code: "busy" });
    expect(ran).toBe(false);
    first.done("first");
    expect([await running, await waiting]).toEqual(["first", "second"]);
  });

  it("refuses as busy one that waited too long, and never runs it", async () => {
    vi.useFakeTimers();
    try {
      const slots = createSlots({ max: 1, maxWaiting: 5, maxWaitMs: 1000 });
      const first = later();
      const running = slots.run(() => first.p);
      let ran = false;
      const waiting = slots.run(async () => { ran = true; return "late"; });
      const refused = expect(waiting).rejects.toMatchObject({ code: "busy" });
      await vi.advanceTimersByTimeAsync(1001);
      await refused;
      expect(slots.waiting).toBe(0);
      first.done("first");
      expect(await running).toBe("first");
      expect(ran).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the server's parsers: at least two, at most four, a few dozen waiting", () => {
    expect(PARSER_SLOTS.max).toBeGreaterThanOrEqual(2);
    expect(PARSER_SLOTS.max).toBeLessThanOrEqual(4);
    expect(PARSER_SLOTS.maxWaiting).toBe(32);
  });
});

describe("inWorker: many pages at once", () => {
  // eight real workers, two at a time on CI's two cores, each starting up and loading Defuddle while the other test
  // files run beside it: about 2s alone on four cores, past vitest's 5s on CI (it checks all get read, not how fast)
  it("all get read, PARSER_SLOTS at a time", async () => {
    const out = await Promise.all(Array.from({ length: 8 }, () => inWorker("clipPage", [html, "https://example.com/a"])));
    expect(out.every((o) => o.markdown.includes("第 3 段"))).toBe(true);
  }, 30_000);
});
