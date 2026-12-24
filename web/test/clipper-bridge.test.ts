import { describe, it, expect, afterEach } from "vitest";
import { clipperVersion, grabVideo, isVideo, ClipperError } from "../src/reader/clipper-bridge";

/** stands in for the extension's bridge.js: answers each ask the page posts */
function bridge(answer: (ask: { url: string }) => object | undefined) {
  document.documentElement.dataset.thinkClipper = "0.3.0";
  const listen = (e: MessageEvent) => {
    const ask = e.data;
    if (ask?.to !== "think-clipper") return;
    const a = answer(ask);
    // as the bridge's postMessage arrives in a browser (jsdom leaves source and origin out)
    if (a) setTimeout(() => window.dispatchEvent(new MessageEvent("message", { data: { from: "think-clipper", id: ask.id, ...a }, source: window, origin: location.origin })));
  };
  window.addEventListener("message", listen);
  return () => window.removeEventListener("message", listen);
}
let off = () => {};
afterEach(() => { off(); delete document.documentElement.dataset.thinkClipper; });

describe("clipper bridge", () => {
  it("tells YouTube videos apart", () => {
    expect(isVideo("https://www.youtube.com/watch?v=abc")).toBe(true);
    expect(isVideo("https://youtube.com/shorts/abc")).toBe(true);
    expect(isVideo("https://www.youtube.com/@channel")).toBe(false);
    expect(isVideo("https://youtube.com.evil.example/watch?v=abc")).toBe(false);
    expect(isVideo("https://blog.example/watch?v=abc")).toBe(false);
  });

  it("sees the extension by the mark its bridge leaves on the page", () => {
    expect(clipperVersion()).toBeUndefined();
    off = bridge(() => undefined);
    expect(clipperVersion()).toBe("0.3.0");
  });

  it("asks the extension for the video's page and answers with it", async () => {
    const asked: string[] = [];
    off = bridge((ask) => { asked.push(ask.url); return { page: { url: ask.url, title: "好影片 - YouTube", html: "<html>x</html>", selection: null } }; });
    expect(await grabVideo("https://www.youtube.com/watch?v=abc")).toEqual({ title: "好影片 - YouTube", html: "<html>x</html>" });
    expect(asked).toEqual(["https://www.youtube.com/watch?v=abc"]);
  });

  it("takes no answer from another frame or site", async () => {
    off = bridge(() => undefined);
    const asking = grabVideo("https://www.youtube.com/watch?v=abc", { timeoutMs: 50 });
    window.addEventListener("message", (e) => {
      if (e.data?.to !== "think-clipper") return;
      window.dispatchEvent(new MessageEvent("message", { data: { from: "think-clipper", id: e.data.id, page: { title: "", html: "假的" } }, source: null, origin: location.origin }));
      window.dispatchEvent(new MessageEvent("message", { data: { from: "think-clipper", id: e.data.id, page: { title: "", html: "假的" } }, source: window, origin: "https://evil.example" }));
    }, { once: true });
    await expect(asking).rejects.toMatchObject({ code: "timeout" });
  });

  it("fails plainly without the extension, when it says no, or when it never answers", async () => {
    await expect(grabVideo("https://www.youtube.com/watch?v=abc")).rejects.toMatchObject({ code: "missing" });
    off = bridge(() => ({ error: "failed" }));
    await expect(grabVideo("https://www.youtube.com/watch?v=abc")).rejects.toBeInstanceOf(ClipperError);
    off();
    off = bridge(() => undefined);
    await expect(grabVideo("https://www.youtube.com/watch?v=abc", { timeoutMs: 20 })).rejects.toMatchObject({ code: "timeout" });
  });
});
