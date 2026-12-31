import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "playwright-core";
import { eventually } from "./assert";
import type { Harness } from "./harness";

const SHOTS = process.env.E2E_SHOTS;

/** another deploy: which file an address is, and what is said there (null: nothing there) */
export interface Deploy { from?(path: string): string; change(path: string, body: string): string | null }

/** the site behind a door of its own: shut, it is out of reach */
export async function siteDoor(h: Harness) {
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

/** the site has been here once: its worker is at work, with everything it keeps */
export const settled = (page: Page) => eventually(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state ?? "none"), "activated", "its worker at work");
/** its picture, once the launch screen has faded */
export const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForFunction(() => !document.getElementById("splash"));
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
export const offline = (page: Page) => page.getByRole("heading", { name: "現在離線" });

