import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
// the Chrome extension (extension/) is plain JavaScript without a build; its logic is tested here, where jsdom is
// @ts-expect-error plain JavaScript, no types
import { grabPage } from "../../extension/clip.js";
// @ts-expect-error plain JavaScript, no types
import { sendClip, serverOrigin, videoAddress } from "../../extension/api.js";

describe("grabPage", () => {
  beforeEach(() => {
    document.head.innerHTML = `<title>分頁標題</title><style>.ad { display: none }</style>`;
    document.body.innerHTML = `<article><h1>標題</h1><p id="p">畫面上的內文</p><div class="ad">隱藏的廣告</div>
      <p style="visibility: hidden">看不見的字</p><script>window.x = 1</script></article>
      <script type="application/ld+json">{"author":"林作者"}</script>`;
    getSelection()!.removeAllRanges();
  });

  it("sends the page as drawn, less what is hidden on screen, without touching the page itself", async () => {
    const page = await grabPage();
    expect(page.url).toBe(location.href);
    expect(page.title).toBe("分頁標題");
    expect(page.html).toContain("畫面上的內文");
    expect(page.html).not.toContain("隱藏的廣告");
    expect(page.html).not.toContain("看不見的字");
    expect(page.html).not.toContain("window.x");
    // structured data names the author: the server reads it, as Obsidian Web Clipper does
    expect(page.html).toContain('{"author":"林作者"}');
    expect(page.selection).toBeNull();
    expect(document.body.textContent).toContain("隱藏的廣告");
  });

  it("also sends what is selected", async () => {
    const range = document.createRange();
    range.selectNodeContents(document.getElementById("p")!);
    getSelection()!.addRange(range);
    expect((await grabPage()).selection).toBe("畫面上的內文");
  });
});

describe("sendClip", () => {
  const page = { url: "https://example.com/a", title: "分頁", html: "<html>整頁</html>", selection: "<p>選取</p>" };
  const answering = (status: number, body: unknown, seen: { url: string; init: RequestInit }[] = []) =>
    async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    };

  it("posts the page, or the selection, with the login cookie, and links the article", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const saved = await sendClip("https://think.example", page, { fetch: answering(201, { existing: false, article: { id: "a1", title: "文", inboxSince: 5 } }, seen) });
    // a clip goes into the inbox: read there
    expect(saved).toEqual({ kind: "saved", articleUrl: "https://think.example/inbox/read/a1", title: "文" });
    expect(seen[0]!.url).toBe("https://think.example/api/articles/clip");
    expect(seen[0]!.init.credentials).toBe("include");
    expect(JSON.parse(String(seen[0]!.init.body))).toEqual({ url: page.url, title: "分頁", html: page.html, selection: false });
    await sendClip("https://think.example", page, { selection: true, fetch: answering(201, { article: { id: "a2" } }, seen) });
    expect(JSON.parse(String(seen[1]!.init.body))).toMatchObject({ html: "<p>選取</p>", selection: true });
  });

  it("says when the address was saved before, when to log in, and what went wrong", async () => {
    expect(await sendClip("https://t.example", page, { fetch: answering(200, { existing: true, article: { id: "a1", title: "舊" } }) }))
      .toMatchObject({ kind: "existing", articleUrl: "https://t.example/read/a1" });
    expect(await sendClip("https://t.example", page, { fetch: answering(401, { error: "unauthorized" }) }))
      .toEqual({ kind: "login", loginUrl: "https://t.example/login" });
    expect(await sendClip("https://t.example", page, { fetch: answering(422, { error: "no_content" }) }))
      .toEqual({ kind: "error", message: expect.stringContaining("找不到正文") });
    expect(await sendClip("https://t.example", page, { fetch: async () => { throw new TypeError("offline"); } }))
      .toEqual({ kind: "error", message: expect.stringContaining("連不到") });
  });

  it("does not send a page bigger than the server takes", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const big = { ...page, html: "字".repeat(2 * 1024 * 1024) };
    expect(await sendClip("https://t.example", big, { fetch: answering(201, {}, seen) })).toMatchObject({ kind: "error" });
    // counted as sent: quotes and line breaks take two bytes in JSON
    const quoted = { ...page, html: '"'.repeat(2.6 * 1024 * 1024) };
    expect(await sendClip("https://t.example", quoted, { fetch: answering(201, {}, seen) })).toMatchObject({ kind: "error" });
    expect(seen).toEqual([]);
  });
});

describe("serverOrigin", () => {
  it("has no site when none was saved", () => {
    expect(serverOrigin(undefined)).toBeUndefined();
  });

  it("keeps the origin of an http(s) address only", () => {
    expect(serverOrigin(" https://think.example/read/x ")).toBe("https://think.example");
    expect(serverOrigin("http://localhost:5173")).toBe("http://localhost:5173");
    expect(serverOrigin("ftp://x.example")).toBeUndefined();
    expect(serverOrigin("think")).toBeUndefined();
  });
});

describe("videoAddress", () => {
  it("takes YouTube videos only, which the site may have the extension open and clip", () => {
    expect(videoAddress("https://www.youtube.com/watch?v=abc123")).toBe("https://www.youtube.com/watch?v=abc123");
    expect(videoAddress("https://m.youtube.com/shorts/abc123")).toBe("https://m.youtube.com/shorts/abc123");
    expect(videoAddress("https://youtube.com/watch?v=abc#t=5")).toBe("https://youtube.com/watch?v=abc#t=5");
    for (const no of ["https://www.youtube.com/", "https://www.youtube.com/watch", "https://www.youtube.com/@channel",
      "https://evil.example/watch?v=abc", "https://youtube.com.evil.example/watch?v=abc", "javascript:alert(1)",
      "chrome://settings", "file:///watch?v=abc", "not a url", undefined, 42]) {
      expect(videoAddress(no), String(no)).toBeUndefined();
    }
  });
});

describe("the extension names nobody's site", () => {
  const dir = resolve(import.meta.dirname, "../../extension");

  it("asks for YouTube alone when installed; the owner's site is asked for in the options", () => {
    const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as { host_permissions: string[] };
    expect(manifest.host_permissions.filter((p) => !/^https:\/\/(www\.|m\.)?youtube\.com\/\*$/.test(p))).toEqual([]);
  });

  it("has no one's address in its files", () => {
    const naming = readdirSync(dir).filter((f) => /\.(js|json|html|css)$/.test(f))
      .filter((f) => /thinkspace\.page|paul/i.test(readFileSync(join(dir, f), "utf8")));
    expect(naming).toEqual([]);
  });
});

describe("the site's bridge (background.js)", () => {
  type Listener = (...args: never[]) => unknown;
  const event = () => {
    const heard: Listener[] = [];
    return { addListener: (f: Listener) => { heard.push(f); }, fire: (...args: unknown[]) => heard.map((f) => (f as (...a: unknown[]) => unknown)(...args)) };
  };
  let stored: { server?: string };
  /** what the next reads of the setting answer, in order, before `stored` */
  let reads: (() => Promise<{ server?: string }>)[];
  let registered: { id: string; matches: string[] }[];
  let allowed: boolean;
  const on = { installed: event(), startup: event(), changed: event(), added: event(), message: event() };
  const create = vi.fn();

  beforeEach(async () => {
    stored = {};
    reads = [];
    registered = [];
    allowed = true;
    Object.assign(on, { installed: event(), startup: event(), changed: event(), added: event(), message: event() });
    create.mockReset();
    vi.stubGlobal("chrome", {
      storage: { sync: { get: async () => reads.shift()?.() ?? { ...stored } }, onChanged: on.changed },
      permissions: { onAdded: on.added },
      runtime: { id: "ext", onInstalled: on.installed, onStartup: on.startup, onMessage: on.message },
      tabs: { create },
      scripting: {
        unregisterContentScripts: async () => { registered = []; },
        registerContentScripts: async (scripts: typeof registered) => {
          if (!allowed) throw new Error("no permission");
          if (registered.length) throw new Error("duplicate id");
          registered = scripts;
        },
      },
    });
    vi.resetModules();
    // @ts-expect-error plain JavaScript, no types
    await import("../../extension/background.js");
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  const settle = () => new Promise((r) => setTimeout(r, 0));
  const ask = (from: string) => new Promise((reply) => {
    on.message.fire({ type: "grab", url: "https://www.youtube.com/watch?v=abc" }, { id: "ext", url: from, tab: { id: 1 } }, reply);
  });

  it("is on no site, and opens no video for one, until the options name a site", async () => {
    on.installed.fire();
    await settle();
    expect(registered).toEqual([]);
    expect(await ask("https://think.example/read/inbox")).toEqual({ error: "not_allowed" });
    expect(create).not.toHaveBeenCalled();
  });

  it("is on the site the options name, and moves when it changes", async () => {
    stored = { server: "https://think.example" };
    on.changed.fire({ server: {} });
    await settle();
    expect(registered.map((r) => r.matches)).toEqual([["https://think.example/*"]]);
    expect(await ask("https://other.example/")).toEqual({ error: "not_allowed" });
    stored = { server: "https://new.example" };
    on.changed.fire({ server: {} });
    await settle();
    expect(registered.map((r) => r.matches)).toEqual([["https://new.example/*"]]);
  });

  it("ends on the new site when its permission and the setting arrive together, the first still reading the old site", async () => {
    // both at once would clear the bridge first, then the old site's would go in and the new one's be refused (same id)
    reads = [
      async () => ({ server: "https://old.example" }),
      async () => { await settle(); return { server: "https://new.example" }; },
    ];
    on.added.fire({});
    on.changed.fire({ server: {} });
    for (let i = 0; i < 4; i++) await settle();
    expect(registered.map((r) => r.matches)).toEqual([["https://new.example/*"]]);
  });

  it("comes back when the permission for the saved site is given again, the setting unchanged", async () => {
    stored = { server: "https://think.example" };
    allowed = false;
    on.installed.fire();
    await settle();
    expect(registered).toEqual([]);
    allowed = true;
    on.added.fire({});
    await settle();
    expect(registered.map((r) => r.matches)).toEqual([["https://think.example/*"]]);
  });
});
