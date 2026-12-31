import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { keepShell } from "../src/shell/service-worker";
import { shellFiles } from "../vite-service-worker";

const SHELL = { build: "b2", entry: "/assets/index-2.js", files: ["/assets/index-2.css", "/assets/index-2.js"] };
const PAGE = `<script src="${SHELL.entry}"></script>`;

/** sw/site.js run with a network (what each address answers; absent: out of reach) and the caches a device has */
function worker(network: Record<string, string>, had: string[] = []) {
  const on: Record<string, (event: any) => void> = {};
  const caches = new Map<string, Map<string, Response>>(had.map((name) => [name, new Map()]));
  const fetched = async (what: string | { url: string }) => {
    const path = typeof what === "string" ? what : new URL(what.url).pathname;
    if (network[path] === undefined) throw new TypeError("Failed to fetch");
    return new Response(network[path]);
  };
  const open = async (name: string) => {
    if (made.broken) throw new Error("storage");
    const kept = caches.get(name) ?? caches.set(name, new Map()).get(name)!;
    return {
      put: async (path: string, res: Response) => { kept.set(path, res); },
      addAll: async (paths: string[]) => { const got = await Promise.all(paths.map(fetched)); paths.forEach((p, i) => kept.set(p, got[i]!)); },
      match: async (path: string) => kept.get(path)?.clone(),
    };
  };
  const self = {
    location: { origin: "https://site.example" }, registration: {}, skipWaiting: vi.fn(async () => {}),
    addEventListener: (type: string, listener: (event: any) => void) => { on[type] = listener; },
  };
  const source = readFileSync(join(import.meta.dirname, "../sw/site.js"), "utf8").replace("__SHELL__", JSON.stringify(SHELL));
  runInNewContext(source, { self, URL, URLPattern: class { constructor(public pattern: object) {} }, fetch: fetched, caches: { open, keys: async () => [...caches.keys()], delete: async (name: string) => caches.delete(name) } });
  const wait = async (type: string) => { let work: Promise<unknown> = Promise.resolve(); on[type]!({ ...(made.routes && { addRoutes: async (rules: object[]) => { made.routes!.push(...rules); } }), waitUntil: (w: Promise<unknown>) => { work = w; } }); await work; };
  const made = {
    broken: false, routes: [] as object[] | null, caches, network, skipWaiting: self.skipWaiting,
    install: () => wait("install"), activate: () => wait("activate"),
    /** what it answers, or "left" when it leaves the request to the browser */
    async ask(path: string, request: { mode?: string; destination?: string; method?: string } = {}): Promise<string> {
      let answer: Promise<Response> | undefined;
      on.fetch!({
        request: { url: new URL(path, "https://site.example").href, method: "GET", mode: "navigate", destination: "document", ...request },
        respondWith: (a: Promise<Response>) => { answer = a; },
      });
      return answer ? (await answer).text() : "left";
    },
  };
  return made;
}
const site = () => ({ "/": PAGE, "/assets/index-2.js": "js", "/assets/index-2.css": "css" });

describe("the site's Service Worker", () => {
  it("answers a page out of reach with the site's own, whatever its address", async () => {
    const w = worker({ ...site(), "/read/a": "from the server" });
    await w.install();
    expect(await w.ask("/read/a")).toBe("from the server");
    delete (w.network as Record<string, string>)["/read/a"];
    expect(await w.ask("/read/a")).toBe(PAGE);
    expect(await w.ask("/assets/index-2.js", { mode: "cors", destination: "script" })).toBe("js");
  });

  it("leaves everything else to the browser: the server's addresses, a frame, a write, another site", async () => {
    const w = worker(site());
    await w.install();
    for (const path of ["/api/auth/me", "/api/files/x/display", "/api", "/mcp", "/.well-known/oauth-authorization-server", "https://example.com/"]) expect(await w.ask(path)).toBe("left");
    expect(await w.ask("/api/articles", { mode: "cors", destination: "" })).toBe("left");
    expect(await w.ask("/embed/x", { destination: "iframe" })).toBe("left");
    expect(await w.ask("/login", { method: "POST" })).toBe("left");
    expect(await w.ask("/assets/other-1.js", { mode: "cors", destination: "script" })).toBe("left");
  });

  it("has the browser keep the API from it, and is not installed where the browser cannot", async () => {
    const w = worker(site());
    await w.install();
    expect(w.routes).toEqual([{ condition: { urlPattern: { pattern: { pathname: "/api/*" } } }, source: "network" }]);
    const old = worker(site());
    old.routes = null;
    await expect(old.install()).rejects.toThrow(/no static routes/);
    expect([...old.caches.keys()]).toEqual([]);
  });

  it("asks the server when what is kept cannot be read", async () => {
    const w = worker(site());
    await w.install();
    w.broken = true;
    expect(await w.ask("/assets/index-2.js", { mode: "cors", destination: "script" })).toBe("js");
  });

  it("takes a build whole or not at all", async () => {
    // the server has another build's page by now
    const newer = worker({ ...site(), "/": '<script src="/assets/index-3.js"></script>' }, ["think-shell-b1"]);
    await expect(newer.install()).rejects.toThrow(/not of this build/);
    // one of its files is gone
    const { "/assets/index-2.css": _gone, ...rest } = site();
    const missing = worker(rest, ["think-shell-b1"]);
    await expect(missing.install()).rejects.toThrow();
    for (const w of [newer, missing]) {
      expect(w.skipWaiting).not.toHaveBeenCalled();
      expect(w.caches.has("think-shell-b1")).toBe(true);
    }
  });

  it("drops the build before it, and nothing that is not its own", async () => {
    const w = worker(site(), ["think-shell-b1", "other"]);
    await w.install();
    await w.activate();
    expect([...w.caches.keys()].sort()).toEqual(["other", "think-shell-b2"]);
  });
});

describe("the files it keeps", () => {
  it("are the entry, what it imports and their styles, and offline reading, not what else is loaded lazily", () => {
    const chunk = (fileName: string, imports: string[], css: string[], more: object = {}) =>
      ({ type: "chunk", fileName, imports, dynamicImports: ["lazy.js"], viteMetadata: { importedCss: new Set(css) }, modules: {}, ...more });
    const bundle = {
      "index.js": chunk("index.js", ["react.js"], ["index.css"], { isEntry: true, facadeModuleId: "/web/index.html" }),
      "react.js": chunk("react.js", ["index.js"], []),
      "lazy.js": chunk("lazy.js", [], ["lazy.css"]),
      "offline.js": chunk("offline.js", ["index.js", "drawing.js"], [], { modules: { "/web/src/offline/OfflineReading.tsx": {} } }),
      "drawing.js": chunk("drawing.js", [], []),
    };
    expect(shellFiles(bundle as never)).toEqual({ entry: "/index.js", files: ["/drawing.js", "/index.css", "/index.js", "/offline.js", "/react.js"] });
  });
});

describe("keepShell", () => {
  const register = vi.fn(async () => ({}));
  const page = (more: object = {}) => {
    const w = { document, navigator: { serviceWorker: { register } }, setTimeout: (f: () => void) => f(), addEventListener: vi.fn(), ...more } as any;
    w.parent ??= w;
    return w as Window;
  };
  beforeEach(() => { document.head.innerHTML = '<meta name="think-service-worker" content="/sw.js">'; });
  afterEach(() => { document.head.innerHTML = ""; register.mockClear(); });

  it("registers the worker the build names", () => {
    keepShell(page());
    expect(register).toHaveBeenCalledWith("/sw.js");
  });

  it("does nothing when the build has none, in a frame, or where there are no workers", () => {
    keepShell(page({ parent: {} }));
    keepShell(page({ navigator: {} }));
    document.head.innerHTML = "";
    keepShell(page());
    expect(register).not.toHaveBeenCalled();
  });
});
