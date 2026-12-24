import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createWebFeedReader } from "../src/infrastructure/web/feed-reader";
import { ImportError } from "../src/application/page-reader";

let server: Server;
let base = "";
let lastHeaders: Record<string, unknown> = {};
const rss = (title: string) => `<?xml version="1.0"?><rss><channel><title>${title}</title><link>${base}/</link>
  <item><title>一</title><link>${base}/p/1</link><guid>1</guid></item></channel></rss>`;

beforeAll(async () => {
  server = createServer((req, res) => {
    lastHeaders = req.headers;
    const send = (type: string, body: string, headers: Record<string, string> = {}) => { res.writeHead(200, { "content-type": type, ...headers }); res.end(body); };
    if (req.url === "/feed.xml") {
      if (req.headers["if-none-match"] === '"v1"') { res.writeHead(304); return res.end(); }
      return send("application/rss+xml; charset=utf-8", rss("部落格"), { etag: '"v1"', "last-modified": "Wed, 01 Jan 2025 00:00:00 GMT" });
    }
    if (req.url === "/") return send("text/html", `<html><head><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head><body>首頁</body></html>`);
    if (req.url === "/plain") return send("text/html", "<html><body>沒有 feed</body></html>");
    if (req.url === "/pdf") return send("application/pdf", "%PDF");
    if (req.url === "/t.vtt") return send("text/vtt; charset=utf-8", "WEBVTT\n\n00:00.000 --> 00:01.000\n嗨");
    if (req.url === "/t.json") return send("application/json", `{"segments":[]}`);
    res.writeHead(404);
    res.end();
  });
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

const reader = createWebFeedReader({ allowPrivate: true });
const code = async (p: Promise<unknown>) => {
  try { await p; } catch (err) { return err instanceof ImportError ? err.code : String(err); }
  return "ok";
};

describe("web feed reader", () => {
  it("reads the transcripts podcasts link to, and nothing else", async () => {
    expect(await reader.readTranscript(`${base}/t.vtt`, "text/vtt")).toBe("## Transcript\n\n**0:00** · 嗨\n");
    expect(await reader.readTranscript(`${base}/t.json`, "application/json")).toBe("");
    expect(await code(reader.readTranscript(`${base}/pdf`, "text/vtt"))).toBe("not_html");
    expect(await code(createWebFeedReader().readTranscript(`${base}/t.vtt`, "text/vtt"))).toBe("blocked_address");
  });

  it("reads a feed at its address, with its version", async () => {
    const found = await reader.discover(`${base}/feed.xml`);
    expect(found).toMatchObject({ url: `${base}/feed.xml`, etag: '"v1"', lastModified: "Wed, 01 Jan 2025 00:00:00 GMT", feed: { title: "部落格" } });
    expect(found.feed.items.map((i) => i.url)).toEqual([`${base}/p/1`]);
  });

  it("finds the feed a web page announces", async () => {
    expect((await reader.discover(`${base}/`)).url).toBe(`${base}/feed.xml`);
    expect(await code(reader.discover(`${base}/plain`))).toBe("no_feed");
    expect(await code(reader.discover(`${base}/pdf`))).toBe("no_feed");
    expect(await code(reader.discover(`${base}/nope`))).toBe("fetch_failed");
    expect(await code(reader.discover("ftp://x.example/"))).toBe("invalid_url");
    expect(await code(createWebFeedReader().discover(`${base}/feed.xml`))).toBe("blocked_address");
  });

  it("asks only for something newer than it has", async () => {
    expect(await reader.fetch(`${base}/feed.xml`, { etag: '"v1"' })).toEqual({ status: "unchanged" });
    expect(lastHeaders["if-none-match"]).toBe('"v1"');
    const fresh = await reader.fetch(`${base}/feed.xml`, { etag: '"old"', lastModified: "Mon, 01 Jan 2024 00:00:00 GMT" });
    expect(fresh).toMatchObject({ status: "changed", etag: '"v1"', feed: { title: "部落格" } });
    expect(lastHeaders["if-modified-since"]).toBe("Mon, 01 Jan 2024 00:00:00 GMT");
    expect(await code(reader.fetch(`${base}/plain`, {}))).toBe("no_feed");
  });
});
