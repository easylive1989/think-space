import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ArticleRecord } from "@think/shared";
import type { DocHighlights } from "../src/highlights/use-doc-highlights";

const mocks = vi.hoisted(() => ({ lookup: vi.fn(async () => []), recordPlayed: vi.fn(async () => {}) }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, lookup: mocks.lookup, recordPlayed: mocks.recordPlayed } };
});
import { ArticleView } from "../src/reader/ArticleView";
import { articleVideo, followBy, lineAt, transcriptLines, withoutVideoImage } from "../src/reader/article-video";

Range.prototype.getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const docHighlights = (): DocHighlights => ({
  items: [], notice: null, dismiss: vi.fn(), say: vi.fn(), create: vi.fn(), add: vi.fn(), recolor: vi.fn(), remove: vi.fn(), refresh: vi.fn(),
});

// a YouTube video as the web clipper saves it (Defuddle): the video as an image, the description, the transcript
const VIDEO = "https://www.youtube.com/watch?v=vid12345678";
const body = `*頻道 · YouTube*

![](${VIDEO})

影片說明，**0:99** 不是時間。

## Transcript

**0:00** · 大家好。

**0:12** · 第二段。

**1:02:03** · 最後一段。
`;
const video: ArticleRecord = { id: "a1", title: "好影片", body, version: 1, createdAt: 1, updatedAt: 1, sourceUrl: VIDEO };

afterEach(() => cleanup());

describe("articleVideo and the transcript", () => {
  it("knows a YouTube article's video, and nothing of other articles", () => {
    expect(articleVideo(VIDEO)).toEqual({ videoId: "vid12345678" });
    expect(articleVideo("https://youtu.be/vid12345678")).toEqual({ videoId: "vid12345678" });
    expect(articleVideo("https://example.com/watch?v=vid12345678")).toBeNull();
    expect(articleVideo(undefined)).toBeNull();
  });

  it("takes the video's own image out of the page, and no other", () => {
    const html = `<p><img src="${VIDEO}" alt=""></p><p>字 <img src="https://i.example/a.png" alt="圖"></p>`
      + `<p><img src="https://www.youtube.com/watch?v=otherVideo1" alt=""></p>`;
    const out = withoutVideoImage(html, "vid12345678");
    expect(out).not.toContain(VIDEO);
    expect(out).toContain("a.png");
    expect(out).toContain("otherVideo1");
  });

  it("finds the transcript's lines and their times, after its heading only", () => {
    const root = document.createElement("div");
    root.innerHTML = `<p><strong>0:05</strong> · 說明裡的</p><h2>Transcript</h2><p><strong>0:00</strong> · 一</p>
      <p><strong>1:05</strong> · 二</p><p><strong>重點</strong> · 不是時間</p><p><strong>1:02:03</strong> · 三</p>`;
    const lines = transcriptLines(root);
    expect(lines.map((l) => [l.start, l.line.textContent])).toEqual([[0, "0:00 · 一"], [65, "1:05 · 二"], [3723, "1:02:03 · 三"]]);
    expect(lineAt(lines, 0)).toBe(0);
    expect(lineAt(lines, 64.9)).toBe(0);
    expect(lineAt(lines, 65)).toBe(1);
    expect(lineAt(lines, 9999)).toBe(2);
    expect(lineAt([], 3)).toBe(-1);
  });
});

/** what YouTube's player says to the page, as it does to its own iframe API */
const fromPlayer = (frame: HTMLIFrameElement, data: object, origin = "https://www.youtube-nocookie.com") =>
  act(() => { window.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data), origin, source: frame.contentWindow })); });

describe("followBy: the transcript keeping up with the video", () => {
  const view = { top: 400, bottom: 800 }; // under the video, to the bottom of the page

  it("brings the line being spoken a quarter of the way into what the video leaves of the page", () => {
    expect(followBy({ top: 900 }, view)).toBe(400);
    expect(followBy({ top: 100 }, view)).toBe(-400);
  });

  it("leaves a line that is already there", () => {
    expect(followBy({ top: 502 }, view)).toBe(0);
  });
});

describe("ArticleView of a YouTube video", () => {
  const view = () => render(<ArticleView article={video} highlights={docHighlights()} onMention={() => {}} onShowBacklinks={() => {}} />);

  it("shows the video, not a broken image, and loads the player only when asked", () => {
    view();
    expect(document.querySelector(`.article-body img[src="${VIDEO}"]`)).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
    expect(document.querySelector<HTMLImageElement>(".article-video img")!.src).toBe("https://i.ytimg.com/vi/vid12345678/hqdefault.jpg");
    fireEvent.click(screen.getByRole("button", { name: "播放影片" }));
    const src = new URL(document.querySelector("iframe")!.src);
    expect(src.origin + src.pathname).toBe("https://www.youtube-nocookie.com/embed/vid12345678");
    expect(src.searchParams.get("enablejsapi")).toBe("1");
    expect(src.searchParams.get("autoplay")).toBe("1");
    // YouTube refuses to play (error 153) without knowing the site it is on; the site's own policy sends none
    expect(document.querySelector("iframe")!.getAttribute("referrerpolicy")).toBe("strict-origin-when-cross-origin");
  });

  it("marks the line being spoken as the video plays, and goes to a line's time when it is clicked", () => {
    view();
    fireEvent.click(screen.getByRole("button", { name: "播放影片" }));
    const frame = document.querySelector("iframe")!;
    const sent: unknown[] = [];
    vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation((m: unknown) => { sent.push(JSON.parse(String(m))); });
    fireEvent.load(frame);
    expect(sent).toContainEqual(expect.objectContaining({ event: "listening" }));
    const now = () => [...document.querySelectorAll(".transcript-now")].map((p) => p.textContent);

    fromPlayer(frame, { event: "infoDelivery", info: { currentTime: 13.5 } });
    expect(now()).toEqual(["0:12 · 第二段。"]);
    // another page's messages, or a page pretending to be the player, change nothing
    fromPlayer(frame, { event: "infoDelivery", info: { currentTime: 0 } }, "https://evil.example");
    expect(now()).toEqual(["0:12 · 第二段。"]);
    fromPlayer(frame, { event: "infoDelivery", info: { currentTime: 4000 } });
    expect(now()).toEqual(["1:02:03 · 最後一段。"]);

    sent.length = 0;
    fireEvent.click(screen.getByText("0:12"));
    expect(sent).toContainEqual(expect.objectContaining({ event: "command", func: "seekTo", args: [12, true] }));
    expect(sent).toContainEqual(expect.objectContaining({ event: "command", func: "playVideo" }));
    expect(now()).toEqual(["0:12 · 第二段。"]);
    // a time in the description is not the transcript's
    expect(screen.getByText("0:99").classList.contains("transcript-time")).toBe(false);
  });

  it("plays on from where it was stopped last time, and says where it is stopped now", () => {
    mocks.recordPlayed.mockClear();
    const { unmount } = render(<ArticleView article={{ ...video, playedTo: 754 }} highlights={docHighlights()} onMention={() => {}} onShowBacklinks={() => {}} />);
    expect(document.querySelector(".article-media-resume")!.textContent).toContain("上次播到 12:34");
    fireEvent.click(screen.getByRole("button", { name: "播放影片" }));
    const frame = document.querySelector("iframe")!;
    expect(new URL(frame.src).searchParams.get("start")).toBe("754");
    expect(document.querySelector(".article-media-resume")).toBeNull();
    vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => {});
    fromPlayer(frame, { event: "infoDelivery", info: { currentTime: 800, duration: 3600 } });
    // paused: said at once
    fromPlayer(frame, { event: "infoDelivery", info: { currentTime: 801.24, playerState: 2 } });
    expect(mocks.recordPlayed).toHaveBeenLastCalledWith("a1", 801.2, { keepalive: false });
    // played to the end: the next time starts over
    fromPlayer(frame, { event: "infoDelivery", info: { currentTime: 3600, playerState: 0 } });
    expect(mocks.recordPlayed).toHaveBeenLastCalledWith("a1", 0, { keepalive: false });
    unmount();
  });

  it("can start over instead", () => {
    render(<ArticleView article={{ ...video, playedTo: 754 }} highlights={docHighlights()} onMention={() => {}} onShowBacklinks={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "從頭播" }));
    expect(new URL(document.querySelector("iframe")!.src).searchParams.get("start")).toBeNull();
  });

  it("keeps the video on the page and scrolls the transcript along as it plays, unless the reader is scrolling", () => {
    render(<main className="reader-main"><ArticleView article={video} highlights={docHighlights()} onMention={() => {}} onShowBacklinks={() => {}} /></main>);
    const main = document.querySelector<HTMLElement>(".reader-main")!;
    const dock = document.querySelector<HTMLElement>(".article-video-dock")!;
    expect(dock.contains(document.querySelector(".article-video"))).toBe(true);
    const box = (el: Element, top: number, bottom: number) =>
      vi.spyOn(el, "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, 700, bottom - top));
    box(main, 0, 800);
    box(dock, 0, 400);
    const [, second, last] = [...document.querySelectorAll(".article-body p")].filter((p) => p.querySelector(".transcript-time"));
    box(second!, 900, 950);
    box(last!, 1200, 1250);
    const scrollBy = vi.fn();
    main.scrollBy = scrollBy;

    fireEvent.click(screen.getByRole("button", { name: "播放影片" }));
    const frame = document.querySelector("iframe")!;
    fromPlayer(frame, { event: "infoDelivery", info: { currentTime: 13 } });
    expect(scrollBy).toHaveBeenLastCalledWith({ top: 400, behavior: "smooth" });
    // the same line again: no need to move
    scrollBy.mockClear();
    fromPlayer(frame, { event: "infoDelivery", info: { currentTime: 14 } });
    expect(scrollBy).not.toHaveBeenCalled();

    // the reader scrolls away to read on: the transcript stays where they put it, for a while
    vi.useFakeTimers();
    try {
      fireEvent.wheel(main);
      fromPlayer(frame, { event: "infoDelivery", info: { currentTime: 4000 } });
      expect(scrollBy).not.toHaveBeenCalled();
      expect(last!.classList.contains("transcript-now")).toBe(true);
      vi.advanceTimersByTime(6000);
      fromPlayer(frame, { event: "infoDelivery", info: { currentTime: 13 } });
      expect(scrollBy).toHaveBeenLastCalledWith({ top: 400, behavior: "smooth" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts the video at a line's time when one is clicked before it plays", () => {
    view();
    fireEvent.click(screen.getByText("1:02:03"));
    expect(new URL(document.querySelector("iframe")!.src).searchParams.get("start")).toBe("3723");
  });

  it("leaves other articles as they were", () => {
    render(<ArticleView article={{ ...video, sourceUrl: "https://a.test/x" }} highlights={docHighlights()} onMention={() => {}} onShowBacklinks={() => {}} />);
    expect(document.querySelector(".article-video")).toBeNull();
    expect(document.querySelector(".transcript-time")).toBeNull();
  });
});

describe("ArticleView of a podcast episode", () => {
  const AUDIO = "https://cdn.example/ep1.mp3";
  const episode: ArticleRecord = {
    id: "a2", title: "Ep. 1", version: 1, createdAt: 1, updatedAt: 1, sourceUrl: "https://pod.example/ep/1", audioUrl: AUDIO,
    body: "節目說明，**0:99** 不是時間。\n\n## Transcript\n\n**0:00** · **Dave**：大家好。\n\n**0:12** · **Pat**：第二段。\n",
  };
  const view = (article = episode) =>
    render(<ArticleView article={article} highlights={docHighlights()} onMention={() => {}} onShowBacklinks={() => {}} />);
  const player = () => document.querySelector<HTMLAudioElement>(".article-audio audio")!;

  it("plays the episode's audio from where the podcast keeps it, loading nothing before it is played", () => {
    view();
    const audio = player();
    expect(audio.getAttribute("src")).toBe(AUDIO);
    expect(audio.getAttribute("preload")).toBe("none");
    expect(audio.controls).toBe(true);
    expect(document.querySelector(".article-video-dock")!.contains(audio)).toBe(true);
    expect(document.querySelector(".article-video")).toBeNull();
    expect(document.querySelector(".article-meta")!.textContent).toContain("Podcast · pod.example");
  });

  it("marks the line being spoken as it plays, and goes to a line's time when it is clicked", () => {
    view();
    const audio = player();
    const play = vi.spyOn(audio, "play").mockResolvedValue(undefined);
    const now = () => [...document.querySelectorAll(".transcript-now")].map((p) => p.textContent);
    audio.currentTime = 13;
    fireEvent.timeUpdate(audio);
    expect(now()).toEqual(["0:12 · Pat：第二段。"]);
    fireEvent.click(screen.getByText("0:00"));
    expect(audio.currentTime).toBe(0);
    expect(play).toHaveBeenCalled();
    expect(now()).toEqual(["0:00 · Dave：大家好。"]);
    expect(screen.getByText("0:99").classList.contains("transcript-time")).toBe(false);
  });

  it("plays faster or slower", () => {
    view();
    const audio = player();
    fireEvent.click(screen.getByRole("button", { name: "播放速度 1.5×" }));
    expect(audio.playbackRate).toBe(1.5);
    expect(screen.getByRole("button", { name: "播放速度 1.5×" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "播放速度 1×" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("has its player even with nothing written yet", () => {
    view({ ...episode, body: "" });
    expect(player()).toBeTruthy();
  });
});

describe("ArticleView of a podcast episode, on the lock screen", () => {
  const AUDIO = "https://cdn.example/ep1.mp3";
  const episode: ArticleRecord = {
    id: "a3", title: "Ep. 2", version: 1, createdAt: 1, updatedAt: 1, sourceUrl: "https://www.pod.example/ep/2", audioUrl: AUDIO, body: "說明\n",
  };
  type Handler = (details: { seekTime?: number; seekOffset?: number }) => void;
  let session: { metadata: unknown; handlers: Map<string, Handler | null>; setActionHandler: ReturnType<typeof vi.fn>; setPositionState: ReturnType<typeof vi.fn> };
  const install = () => {
    const handlers = new Map<string, Handler | null>();
    session = {
      metadata: null, handlers,
      setActionHandler: vi.fn((action: string, h: Handler | null) => { handlers.set(action, h); }),
      setPositionState: vi.fn(),
    };
    vi.stubGlobal("MediaMetadata", class { constructor(init: object) { Object.assign(this, init); } });
    Object.defineProperty(navigator, "mediaSession", { value: session, configurable: true });
  };
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    delete (navigator as { mediaSession?: unknown }).mediaSession;
  });
  const view = () => render(<ArticleView article={episode} highlights={docHighlights()} onMention={() => {}} onShowBacklinks={() => {}} />);
  const player = () => document.querySelector<HTMLAudioElement>(".article-audio audio")!;

  it("names the episode and its podcast, with the site's icon, once it plays", () => {
    install();
    view();
    expect(session.metadata).toBeNull();
    fireEvent.play(player());
    const meta = session.metadata as { title: string; artist: string; artwork: { src: string; sizes: string }[] };
    expect(meta.title).toBe("Ep. 2");
    expect(meta.artist).toBe("pod.example");
    expect(meta.artwork).toEqual([expect.objectContaining({ sizes: "180x180", type: "image/png" })]);
  });

  it("goes back 15 seconds, forward 30, or anywhere, from the lock screen", () => {
    install();
    view();
    const audio = player();
    vi.spyOn(audio, "play").mockResolvedValue(undefined);
    const pause = vi.spyOn(audio, "pause").mockImplementation(() => {});
    fireEvent.play(audio);
    audio.currentTime = 100;
    session.handlers.get("seekbackward")!({});
    expect(audio.currentTime).toBe(85);
    session.handlers.get("seekforward")!({});
    expect(audio.currentTime).toBe(115);
    session.handlers.get("seekbackward")!({ seekOffset: 5 });
    expect(audio.currentTime).toBe(110);
    session.handlers.get("seekto")!({ seekTime: 42 });
    expect(audio.currentTime).toBe(42);
    session.handlers.get("pause")!({});
    expect(pause).toHaveBeenCalled();
  });

  it("says where it is and how long it is, for the lock screen's bar", () => {
    install();
    view();
    const audio = player();
    Object.defineProperty(audio, "duration", { value: 600, configurable: true });
    audio.currentTime = 30;
    fireEvent.play(audio);
    fireEvent.timeUpdate(audio);
    expect(session.setPositionState).toHaveBeenLastCalledWith({ duration: 600, position: 30, playbackRate: 1 });
  });

  it("lets go of the lock screen when the episode is left", () => {
    install();
    const { unmount } = view();
    fireEvent.play(player());
    unmount();
    expect(session.metadata).toBeNull();
    for (const action of ["play", "pause", "seekbackward", "seekforward", "seekto"]) expect(session.handlers.get(action)).toBeNull();
  });

  it("plays as before in a browser without lock-screen controls", () => {
    view();
    expect(() => fireEvent.play(player())).not.toThrow();
  });
});
