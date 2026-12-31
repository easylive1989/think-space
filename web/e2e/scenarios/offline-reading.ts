import { readFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** another deploy: which file an address is, and what is said there (null: nothing there) */
interface Deploy { from?(path: string): string; change(path: string, body: string): string | null }

/** the site behind a door of its own: shut, it is out of reach */
async function siteDoor(h: Harness) {
  const to = new URL(h.baseUrl);
  let now: Deploy = { change: (_path, body) => body };
  let server: Server;
  const asked: string[] = [];
  const start = (port: number) => new Promise<number>((done) => {
    server = createServer((req, res) => {
      asked.push(`${req.method} ${req.url}`);
      const path = req.url!.split("?")[0]!;
      const up = request({ host: to.hostname, port: to.port, path: now.from?.(path) ?? req.url, method: req.method, headers: { ...req.headers, "accept-encoding": "identity" } }, (from) => {
        const parts: Buffer[] = [];
        from.on("data", (d) => parts.push(d));
        from.on("end", () => {
          const { "content-length": _length, "transfer-encoding": _chunks, etag: _etag, ...headers } = from.headers;
          const text = /html|javascript/.test(String(headers["content-type"]));
          const body = text ? now.change(path, Buffer.concat(parts).toString("utf8")) : Buffer.concat(parts);
          res.writeHead(body === null ? 404 : from.statusCode!, headers);
          res.end(body ?? "not found");
        });
      });
      up.on("error", () => res.destroy());
      req.pipe(up);
    }).listen(port, () => done((server.address() as AddressInfo).port));
  });
  const port = await start(0);
  return {
    url: `http://localhost:${port}`,
    /** every request that reached it */
    asked,
    deploy(next: Deploy) { now = next; },
    shut: () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); }),
    open: () => start(port),
  };
}

const kept = (page: Page) => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith("think-shell-")).sort());
const workers = (page: Page) => page.evaluate(() => navigator.serviceWorker.getRegistrations().then((r) => r.length));
/** the site has been here once: its worker is at work, with everything it keeps */
const settled = (page: Page) => eventually(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state ?? "none"), "activated", "its worker at work");
/** its picture, once the launch screen has faded */
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForFunction(() => !document.getElementById("splash"));
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const offline = (page: Page) => page.getByRole("heading", { name: "現在離線" });

/** 離線閱讀 Task 1 (docs/adr/0140-offline-shell.md): with no network the site still opens, and says so */
export async function run(h: Harness) {
  const door = await siteDoor(h);
  try {
    const { id } = await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "機密文章", body: "機密的內文" }) })).json() as { id: string };

    // 1. opened once, then the network goes: the address opens the site's own page, not the browser's error
    const page = await h.newPage({ loggedIn: true });
    await page.goto(`${door.url}/read/${id}`);
    await visible(page.getByText("機密的內文"));
    await settled(page);
    // what is kept is the site's code: nothing of the owner's, no answer of the API
    const all = await page.evaluate(async () => {
      const out: { path: string; body: string }[] = [];
      for (const name of await caches.keys()) for (const req of await (await caches.open(name)).keys()) {
        out.push({ path: new URL(req.url).pathname, body: await (await (await caches.open(name)).match(req))!.text() });
      }
      return out;
    });
    equal(all.filter((f) => f.path !== "/" && !f.path.startsWith("/assets/")).map((f) => f.path), [], "only the page and its files are kept");
    equal(all.some((f) => f.body.includes("機密")), false, "nothing of the owner's is kept");

    // the server's own addresses are asked for once, as without a worker: a one-time code of signing in with Google
    // asked for twice is used up before the browser gets its answer
    const signIn = await page.context().newPage();
    await signIn.goto(`${door.url}/login`);
    equal(await signIn.evaluate(() => !!navigator.serviceWorker.controller), true, "the worker sees this page's requests");
    await signIn.goto(`${door.url}/api/auth/handoff?code=made-up`);
    equal(door.asked.filter((a) => a.includes("/api/auth/handoff")), ["GET /api/auth/handoff?code=made-up"], "asked for once");
    await signIn.close();

    // what a page saves as it goes away gets there with the worker at work too, just started or not
    const leaving = await page.context().newPage();
    const cdp = await page.context().newCDPSession(leaving);
    await cdp.send("ServiceWorker.enable");
    for (let i = 0; i < 6; i++) {
      await leaving.goto(`${door.url}/read/${id}`);
      equal(await leaving.evaluate(() => !!navigator.serviceWorker.controller), true, "the worker has this page");
      await leaving.evaluate((n) => window.addEventListener("pagehide", () => {
        void fetch(`/api/articles/leaving-${n}`, { method: "PATCH", keepalive: true, headers: { "content-type": "application/json" }, body: "{}" });
      }), i);
      if (i % 2) await cdp.send("ServiceWorker.stopAllWorkers");
      await leaving.reload();
    }
    await eventually(async () => door.asked.filter((a) => a.startsWith("PATCH /api/articles/leaving-")).length, 6, "every save on the way out");
    await leaving.close();

    // the page that is open stays, with what is on it
    await door.shut();
    // (also when something of it is not here yet: 問 AI says so in a notice, over the article)
    await page.getByRole("button", { name: "問 AI" }).click();
    const notice = page.getByRole("alert").filter({ hasText: "載入失敗，請檢查網路後重新載入" });
    await visible(notice);
    equal(await page.getByText("機密的內文").isVisible(), true, "the open page stays as it was");
    await shot(page, "offline-notice");
    await notice.getByRole("button", { name: "關閉" }).click();
    await gone(notice);
    await page.reload();
    await visible(offline(page));
    equal(await page.locator("body").innerText().then((t) => t.includes("機密")), false, "nothing of the owner's on it");
    await shot(page, "offline-desktop");
    await page.getByRole("button", { name: "再試一次" }).click();
    await visible(page.getByRole("button", { name: "再試一次" }));
    await visible(offline(page));
    // back: the address it was opened at opens by itself
    await door.open();
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await visible(page.getByText("機密的內文"));
    equal(new URL(page.url()).pathname, `/read/${id}`, "at the same address");

    // a visitor sees the same page, on a phone too
    const visitor = await h.newPage({ device: "phone" });
    await visitor.goto(`${door.url}/`);
    await settled(visitor);
    await door.shut();
    await visitor.reload();
    await visible(offline(visitor));
    await shot(visitor, "offline-phone");
    await door.open();
    await visitor.getByRole("button", { name: "再試一次" }).click();
    await gone(offline(visitor));

    // 2. another deploy: the page is the new one at once, and offline it is the new one whole, with no file of the old
    const before = await kept(visitor);
    equal(before.length, 1, "one build is kept");
    const entry = /src="(\/assets\/index-[^"]+\.js)"/.exec(readFileSync(join(import.meta.dirname, "../../dist/index.html"), "utf8"))![1]!;
    const next = entry.replace(".js", "-next.js");
    door.deploy({
      from: (path) => (path === next ? entry : path),
      change: (path, body) => path === entry ? null
        : path === next ? `window.nextBuild = true;\n${body}`
        : path === "/sw.js" ? body.replaceAll(entry, next).replace(before[0]!.slice("think-shell-".length), "nextbuild")
        : body.replaceAll(entry, next),
    });
    const isNext = () => visitor.evaluate(() => (window as { nextBuild?: boolean }).nextBuild === true);
    await visitor.reload();
    equal(await isNext(), true, "the new page at once");
    await eventually(() => kept(visitor), ["think-shell-nextbuild"], "the new build kept, the old one dropped");
    await door.shut();
    await visitor.reload();
    await visible(offline(visitor));
    equal(await isNext(), true, "offline it is the new build");
    await door.open();

    // 3. turned off (vite-service-worker.ts's ON): the worker and what it kept go, and the site is as without one
    const off = readFileSync(join(import.meta.dirname, "../../sw/let-go.js"), "utf8");
    door.deploy({ change: (path, body) => (path === "/sw.js" ? off : body.replace(/<meta name="think-service-worker"[^>]*>/, "")) });
    await visitor.goto(`${door.url}/`);
    // (the page is loaded again as the worker goes)
    await eventually(() => workers(visitor).catch(() => -1), 0, "no Service Worker");
    await eventually(() => kept(visitor).catch(() => ["the page is loading"]), [], "nothing kept");
    await visible(visitor.getByText("這裡的內容只有擁有者看得到"));
    await visitor.reload();
    await visible(visitor.getByText("這裡的內容只有擁有者看得到"));
    equal(await workers(visitor), 0, "still none");
    await page.goto(`${door.url}/read/${id}`);
    await visible(page.getByText("機密的內文"));
  } finally {
    await door.shut().catch(() => {});
  }
}
