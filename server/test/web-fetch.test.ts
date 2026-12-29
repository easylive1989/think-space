import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "node:http";
import { gzipSync, brotliCompressSync } from "node:zlib";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchPage, fetchToFile } from "../src/infrastructure/web/safe-fetch";
import { ImportError } from "../src/application/page-reader";

let server: Server;
let base = "";
/** the endless answers whose connection was closed */
const closed: string[] = [];
// 「中文」 in Big5
const big5 = Buffer.concat([Buffer.from("<html><head><meta charset=big5></head><body>"), Buffer.from([0xa4, 0xa4, 0xa4, 0xe5]), Buffer.from("</body></html>")]);

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? "/";
    const html = (body: string | Buffer, headers: Record<string, string> = {}) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...headers });
      res.end(body);
    };
    if (path === "/page") return html(`<p>hello ${/ThinkSpace/.test(req.headers["user-agent"] ?? "") && !/https?:/.test(req.headers["user-agent"]!) ? "bot" : "?"}</p>`);
    if (path.startsWith("/hop/")) {
      const n = Number(path.slice(5));
      res.writeHead(302, { location: n > 0 ? `/hop/${n - 1}` : "/page" });
      return res.end();
    }
    if (path === "/json") { res.writeHead(200, { "content-type": "application/json" }); return res.end("{}"); }
    if (path === "/big") return html("x".repeat(2000));
    if (path === "/slow") return setTimeout(() => html("late"), 2000);
    if (path === "/gzip") return html(gzipSync("<p>zipped</p>"), { "content-encoding": "gzip" });
    if (path === "/twice") return html(gzipSync(gzipSync("<p>twice</p>")), { "content-encoding": "gzip, gzip" });
    if (path === "/as-is") return html(gzipSync("<p>as is</p>"), { "content-encoding": "identity, gzip, identity" });
    if (path === "/br") return html(brotliCompressSync("<p>brotli</p>"), { "content-encoding": "br" });
    if (path === "/bad-hop") { res.writeHead(302, { location: "http://[" }); return res.end(); }
    if (path === "/twice-broken") return html("not packed at all", { "content-encoding": "gzip, gzip" });
    if (path === "/many-times") return html("x", { "content-encoding": Array(50).fill("gzip").join(", ") });
    if (path === "/gzip-cut" || path === "/gzip-stalls") {
      res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" });
      const packed = gzipSync(randomBytes(200_000));
      res.write(packed.subarray(0, packed.length / 2));
      return void (path === "/gzip-cut" && setTimeout(() => res.socket?.destroy(), 20));
    }
    if (path === "/endless-hop" || path === "/endless-missing") {
      res.writeHead(path === "/endless-hop" ? 302 : 404, { location: "/page" });
      const more = setInterval(() => res.write("x".repeat(1000)), 5);
      return void res.on("close", () => { clearInterval(more); closed.push(path); });
    }
    if (path === "/switches") { res.writeHead(101, { upgrade: "x", connection: "upgrade" }); return res.end(); }
    if (path === "/unchanged") { res.writeHead(304); return res.end(); }
    if (path === "/audio") {
      res.writeHead(200, { "content-type": "audio/mpeg", "x-encoding-asked": String(req.headers["accept-encoding"]) });
      return res.end(Buffer.alloc(300_000, 7));
    }
    if (path === "/to-audio") { res.writeHead(302, { location: "/audio" }); return res.end(); }
    if (path === "/cut-short") {
      res.writeHead(200, { "content-type": "audio/mpeg", "content-length": "1000" });
      res.write(Buffer.alloc(10));
      return void setTimeout(() => res.socket?.destroy(), 20);
    }
    if (path === "/hops-8") { res.writeHead(302, { location: "/hops-7" }); return res.end(); }
    for (let n = 7; n >= 1; n--) if (path === `/hops-${n}`) { res.writeHead(302, { location: n === 1 ? "/audio" : `/hops-${n - 1}` }); return res.end(); }
    if (path === "/dribble") { res.writeHead(200, { "content-type": "audio/mpeg" }); res.write(Buffer.alloc(10)); return; }
    if (path === "/big5") { res.writeHead(200, { "content-type": "text/html" }); return res.end(big5); }
    if (path === "/big5-header") { res.writeHead(200, { "content-type": "text/html; charset=big5" }); return res.end(big5); }
    res.writeHead(404);
    res.end("missing");
  });
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => { server.close(r); server.closeAllConnections(); }));

const code = async (p: Promise<unknown>) => {
  try { await p; } catch (err) { return err instanceof ImportError ? err.code : String(err); }
  return "ok";
};
const open = { allowPrivate: true };

describe("fetchPage", () => {
  it("fetches a page and says who is asking", async () => {
    expect(await fetchPage(`${base}/page`, open)).toEqual({ url: `${base}/page`, html: "<p>hello bot</p>" });
  });

  it("follows up to five redirects and reports where it ended", async () => {
    expect((await fetchPage(`${base}/hop/4`, open)).url).toBe(`${base}/page`);
    expect(await code(fetchPage(`${base}/hop/5`, open))).toBe("fetch_failed");
  });

  it("refuses this machine and the private network", async () => {
    expect(await code(fetchPage(`${base}/page`))).toBe("blocked_address");
    expect(await code(fetchPage("http://localhost:9/"))).toBe("blocked_address");
    expect(await code(fetchPage("http://[::1]:9/"))).toBe("blocked_address");
    expect(await code(fetchPage("http://169.254.169.254/latest/meta-data/"))).toBe("blocked_address");
    expect(await code(fetchPage("http://10.0.0.1/"))).toBe("blocked_address");
  });

  it("refuses what is not an http(s) page", async () => {
    for (const url of ["ftp://example.com/", "file:///etc/passwd", "javascript:alert(1)", "http://user:pw@example.com/", "nonsense"]) {
      expect(await code(fetchPage(url, open)), url).toBe("invalid_url");
    }
    expect(await code(fetchPage(`${base}/json`, open))).toBe("not_html");
    expect(await code(fetchPage(`${base}/nope`, open))).toBe("fetch_failed");
  });

  it("stops at the size limit and the deadline", async () => {
    expect(await code(fetchPage(`${base}/big`, { ...open, maxBytes: 1000 }))).toBe("too_large");
    expect(await code(fetchPage(`${base}/slow`, { ...open, timeoutMs: 200 }))).toBe("timeout");
  });

  it("unpacks compressed pages and reads their character set", async () => {
    expect((await fetchPage(`${base}/gzip`, open)).html).toBe("<p>zipped</p>");
    expect((await fetchPage(`${base}/br`, open)).html).toBe("<p>brotli</p>");
    expect((await fetchPage(`${base}/twice`, open)).html).toBe("<p>twice</p>");
    expect((await fetchPage(`${base}/as-is`, open)).html).toBe("<p>as is</p>");
    expect((await fetchPage(`${base}/big5`, open)).html).toContain("中文");
    expect((await fetchPage(`${base}/big5-header`, open)).html).toContain("中文");
  });

  // each of these once ended the server's process, or was waited for forever
  it("fails, and nothing more, on a redirect to no address", async () => {
    expect(await code(fetchPage(`${base}/bad-hop`, open))).toBe("fetch_failed");
  });

  it("fails, and nothing more, on an answer that is not packed as it says, in any of its layers", async () => {
    expect(await code(fetchPage(`${base}/twice-broken`, open))).toBe("fetch_failed");
    expect(await code(fetchPage(`${base}/many-times`, open))).toBe("fetch_failed");
  });

  it("does not wait for the rest of a compressed answer that was cut off or stalls", async () => {
    expect(await code(fetchPage(`${base}/gzip-cut`, open))).toBe("fetch_failed");
    expect(await code(fetchPage(`${base}/gzip-stalls`, { ...open, timeoutMs: 200 }))).toBe("timeout");
  });

  it("fails at once on an answer that switches to another protocol", async () => {
    expect(await code(fetchPage(`${base}/switches`, open))).toBe("fetch_failed");
  });

  it("does not go on downloading an answer it has no use for", async () => {
    expect((await fetchPage(`${base}/endless-hop`, open)).url).toBe(`${base}/page`);
    expect(await code(fetchPage(`${base}/endless-missing`, open))).toBe("fetch_failed");
    await expect.poll(() => closed).toEqual(["/endless-hop", "/endless-missing"]);
  });
});

describe("fetchToFile", () => {
  const dir = mkdtempSync(join(tmpdir(), "fetch-file-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("writes a big answer to a file, after redirects, unpacked as sent", async () => {
    const path = join(dir, "a.mp3");
    expect(await fetchToFile(`${base}/to-audio`, path, open)).toEqual({ url: `${base}/audio`, size: 300_000, contentType: "audio/mpeg" });
    expect(readFileSync(path)).toEqual(Buffer.alloc(300_000, 7));
  });

  it("keeps the same guards, removing what it wrote when it fails", async () => {
    expect(await code(fetchToFile(`${base}/audio`, join(dir, "b.mp3")))).toBe("blocked_address");
    await new Promise((r) => setTimeout(r, 50));
    expect(existsSync(join(dir, "b.mp3"))).toBe(false);
    expect(await code(fetchToFile(`${base}/audio`, join(dir, "no-such-dir", "x.mp3"), open))).toBe("fetch_failed");
    expect(await code(fetchToFile(`${base}/audio`, join(dir, "c.mp3"), { ...open, maxBytes: 1000 }))).toBe("too_large");
    expect(existsSync(join(dir, "c.mp3"))).toBe(false);
    expect(await code(fetchToFile(`${base}/missing`, join(dir, "d.mp3"), open))).toBe("fetch_failed");
    expect(await code(fetchToFile(`${base}/dribble`, join(dir, "e.mp3"), { ...open, timeoutMs: 300 }))).toBe("timeout");
    expect(existsSync(join(dir, "e.mp3"))).toBe(false);
    const stop = new AbortController();
    const going = fetchToFile(`${base}/dribble`, join(dir, "f.mp3"), { ...open, signal: stop.signal });
    stop.abort(new Error("cancelled"));
    await expect(going).rejects.toThrow("cancelled");
    expect(existsSync(join(dir, "f.mp3"))).toBe(false);
    expect(await code(fetchToFile(`${base}/cut-short`, join(dir, "g.mp3"), open))).toBe("fetch_failed");
    expect(existsSync(join(dir, "g.mp3"))).toBe(false);
    expect(await code(fetchToFile(`${base}/gzip-cut`, join(dir, "i.mp3"), open))).toBe("fetch_failed");
    expect(existsSync(join(dir, "i.mp3"))).toBe(false);
    // nothing asked whether it changed: there is no file to keep
    expect(await code(fetchToFile(`${base}/unchanged`, join(dir, "j.mp3"), open))).toBe("fetch_failed");
    expect(existsSync(join(dir, "j.mp3"))).toBe(false);
  });

  it("follows the longer redirect chains podcast trackers make", async () => {
    expect((await fetchToFile(`${base}/hops-8`, join(dir, "h.mp3"), open)).size).toBe(300_000);
  });
});
