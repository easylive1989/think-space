import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createWebPageReader } from "../src/infrastructure/web/page-reader";
import { clipPage } from "../src/infrastructure/web/clip";

const paragraphs = Array.from({ length: 6 }, (_, i) =>
  `<p>這是第 ${i + 1} 段，內容夠長，讓擷取程式認得這是正文。閱讀思考工作區會把它存成 markdown。</p>`).join("");
// the site is named after its author: Obsidian Web Clipper (Defuddle) names them once
const article = `<!doctype html><html><head><title>好文章</title><meta name="author" content="王小明">
  <meta property="og:site_name" content="王小明"></head><body><nav><a href="/">首頁</a></nav><article>${paragraphs}
  <p><img data-src="/lazy.jpg" src="data:image/gif;base64,R0lGOD" alt="懶" width="400" height="300"></p></article></body></html>`;

let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/post") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(article); }
    res.writeHead(404);
    res.end();
  });
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("createWebPageReader", () => {
  it("saves a fetched page just as the web clipper saves it", async () => {
    const read = await createWebPageReader({ allowPrivate: true }).read(`${base}/post`);
    const clipped = await clipPage(article, `${base}/post`);
    expect(read).toEqual({ url: `${base}/post`, ...clipped });
    expect(read.markdown.split("\n")[0]).toBe("*王小明*");
    expect(read.markdown).toContain(`![懶](${base}/lazy.jpg)`);
  });
});
