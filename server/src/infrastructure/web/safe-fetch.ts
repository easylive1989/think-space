import { once } from "node:events";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { isIP } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { Transform, Writable, type Duplex } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream, type WriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { ImportError, pageAddress } from "../../application/page-reader";
import { isPublicAddress } from "./address";

export interface FetchOptions {
  /** reach loopback and private addresses too: tests and e2e only, never production */
  allowPrivate?: boolean;
  timeoutMs?: number;
  /** of the page after it is unpacked */
  maxBytes?: number;
  maxRedirects?: number;
  /** what the answer may be: parts of its content type (an answer without one is taken too); null: anything */
  types?: string[] | null;
  accept?: string;
  /** e.g. If-None-Match: a 304 answer is then not a failure */
  headers?: Record<string, string>;
}

export interface FetchedPage {
  /** the address the page was read from, after redirects */
  url: string;
  html: string;
}

export interface FetchedBytes {
  /** after redirects */
  url: string;
  /** 304: unchanged since the conditional headers' version; the body is then empty */
  status: 200 | 304;
  bytes: Buffer;
  contentType?: string;
  etag?: string;
  lastModified?: string;
  /** fetchToFile: how many bytes were written */
  size?: number;
}

/** an answer written to a file (fetchToFile) */
export interface FetchedFile { url: string; size: number; contentType?: string }

export interface FetchedText extends Omit<FetchedBytes, "bytes"> {
  text: string;
}

/** says what is asking, not whose: every site that runs Think Space sends the same one, without its address */
const USER_AGENT = "Mozilla/5.0 (compatible; ThinkSpace/1.0)";
const HTML_TYPES = ["text/html", "application/xhtml+xml"];
const HTML_ACCEPT = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5";
const DEFAULTS = { allowPrivate: false, timeoutMs: 10_000, maxBytes: 2 * 1024 * 1024, maxRedirects: 5, headers: {} };

/** DNS answers are checked as the connection is made, so a name that later points elsewhere (rebinding) is caught too */
const checkedLookup = (allowPrivate: boolean) =>
  (hostname: string, options: { all?: boolean; family?: number | string }, cb: (...args: any[]) => void) => {
    dnsLookup(hostname, { ...options, all: true } as { all: true }, (err, addresses: LookupAddress[]) => {
      if (err) return cb(err);
      if (!allowPrivate && addresses.some((a) => !isPublicAddress(a.address))) {
        return cb(new ImportError("blocked_address", hostname));
      }
      if (options.all) cb(null, addresses);
      else cb(null, addresses[0]!.address, addresses[0]!.family);
    });
  };

function decoderFor(contentType: string | undefined, head: Buffer): TextDecoder {
  const label = /charset=["']?([\w-]+)/i.exec(contentType ?? "")?.[1]
    ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head.toString("latin1"))?.[1];
  try { return new TextDecoder(label ?? "utf-8"); } catch { return new TextDecoder("utf-8"); }
}

/** more layers than any site packs a page in: a list as long as the headers allow would cost memory for each */
const MAX_ENCODINGS = 2;

/** what undoes each content encoding, last applied first */
function unpackers(res: IncomingMessage): Duplex[] {
  const encodings = (res.headers["content-encoding"] ?? "").split(",").map((e) => e.trim().toLowerCase()).filter((e) => e && e !== "identity");
  if (encodings.length > MAX_ENCODINGS) throw new ImportError("fetch_failed", "packed too many times");
  return encodings.reverse().flatMap((encoding) => {
    if (encoding === "gzip" || encoding === "x-gzip") return [createGunzip()];
    if (encoding === "deflate") return [createInflate()];
    if (encoding === "br") return [createBrotliDecompress()];
    return [];
  });
}

/** what an answer says: a redirect's next address, or its body (written to sink, if there is one). Throws when it is of no use */
async function readAnswer(res: IncomingMessage, url: URL, opts: Resolved, signal: AbortSignal, sink?: WriteStream): Promise<{ next: string } | FetchedBytes> {
  const status = res.statusCode ?? 0;
  if (status >= 300 && status < 400 && res.headers.location) return { next: new URL(res.headers.location, url).href };
  const header = (name: string) => {
    const v = res.headers[name];
    return typeof v === "string" && v ? v : undefined;
  };
  const meta = { contentType: header("content-type"), etag: header("etag"), lastModified: header("last-modified") };
  if (status === 304 && !sink && Object.keys(opts.headers).length > 0) return { url: url.href, status: 304, bytes: Buffer.alloc(0), ...defined(meta) };
  if (status < 200 || status >= 300) throw new ImportError("fetch_failed", `HTTP ${status}`);
  const type = res.headers["content-type"];
  if (opts.types && type && !opts.types.some((t) => type.toLowerCase().includes(t))) throw new ImportError("not_html", type);
  const packed = !!res.headers["content-encoding"];
  const said = packed ? NaN : Number(res.headers["content-length"]);
  if (said > opts.maxBytes) throw new ImportError("too_large");

  const chunks: Buffer[] = [];
  let size = 0;
  const limited = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      if (size > opts.maxBytes) done(new ImportError("too_large"));
      else done(null, chunk);
    },
  });
  const kept = new Writable({ write(chunk: Buffer, _encoding, done) { chunks.push(chunk); done(); } });
  // a pipeline, not pipe(): an error or an early end at any step (a layer that does not unpack, a connection cut off)
  // ends them all and is thrown here, and so does the signal
  await pipeline([res, ...unpackers(res), limited, sink ?? kept], { signal });
  // a connection closed early is not the whole file
  if (Number.isFinite(said) && size !== said) throw new ImportError("fetch_failed", "cut short");
  return { url: url.href, status: 200, bytes: Buffer.concat(chunks), ...(sink ? { size } : {}), ...defined(meta) };
}

/** one request, no redirects followed: the response, or a redirect's next address */
function getOnce(url: URL, opts: Resolved, signal: AbortSignal, sink?: WriteStream): Promise<{ next: string } | FetchedBytes> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !opts.allowPrivate && !isPublicAddress(host)) {
    return Promise.reject(new ImportError("blocked_address", host));
  }
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: "GET",
      signal,
      lookup: checkedLookup(opts.allowPrivate) as never,
      headers: {
        "user-agent": USER_AGENT,
        accept: opts.accept,
        "accept-encoding": "gzip, deflate, br",
        "accept-language": "zh-TW,zh;q=0.9,en;q=0.8",
        ...opts.headers,
      },
    }, (res) => {
      // whatever goes wrong with an answer fails this fetch: thrown in this callback, it would end the server's process
      readAnswer(res, url, opts, signal, sink).then(resolve, reject)
        // a body nobody reads (a redirect's, an error page's) is not downloaded to its end
        .finally(() => res.destroy());
    });
    req.on("error", reject);
    // a protocol switch nobody asked for: without this Node drops the connection and says nothing
    req.on("upgrade", (_res, socket) => { socket.destroy(); reject(new ImportError("fetch_failed", "HTTP 101")); });
    // and whatever else a connection does, the deadline ends the wait
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    req.end();
  });
}

type Resolved = Required<FetchOptions>;

const defined = <T extends object>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

/** any answer `types` allows, as bytes, guarded like fetchText */
export async function fetchBytes(url: string, options: FetchOptions = {}): Promise<FetchedBytes> {
  return fetchGuarded(url, { ...DEFAULTS, types: null, accept: "*/*", ...defined(options) });
}

/** a web page (HTML only); see fetchText */
export async function fetchPage(url: string, options: FetchOptions = {}): Promise<FetchedPage> {
  const page = await fetchText(url, options);
  return { url: page.url, html: page.text };
}

/**
 * A text answer (HTML unless `types` says otherwise), decoded by its declared character set. Reads a url for the owner
 * without letting the server be pointed at itself or its network: only http(s), every address checked as it is
 * connected to (each redirect again), a deadline, and a size limit. Throws ImportError.
 */
export async function fetchText(url: string, options: FetchOptions = {}): Promise<FetchedText> {
  const { bytes, ...got } = await fetchGuarded(url, { ...DEFAULTS, types: HTML_TYPES, accept: HTML_ACCEPT, ...defined(options) });
  return { ...got, text: decoderFor(got.contentType, bytes.subarray(0, 2048)).decode(bytes) };
}

/**
 * Any content type, guarded like fetchText, written to a file instead of memory (big ones: a podcast episode's audio), up to maxBytes
 * (default 500MB) and timeoutMs (default 10 minutes). Throws ImportError, or the signal's reason once aborted; the file
 * is removed when it fails.
 */
export async function fetchToFile(url: string, path: string, options: FetchOptions & { signal?: AbortSignal } = {}): Promise<FetchedFile> {
  const { signal, ...rest } = options;
  const sink = createWriteStream(path, { flags: "wx" });
  // opened before anything can fail: an error opening it is this call's, and no empty file turns up after a refusal
  try {
    await once(sink, "open");
  } catch (err) {
    throw new ImportError("fetch_failed", err instanceof Error ? err.message : String(err));
  }
  try {
    const got = await fetchGuarded(url, {
      // podcast hosts send audio through a chain of trackers (each hop's address still checked)
      ...DEFAULTS, maxBytes: 500 * 1024 * 1024, timeoutMs: 10 * 60_000, maxRedirects: 10, types: null, accept: "*/*", ...defined(rest),
      // audio is sent as it is: asking for it packed only costs CPU
      headers: { "accept-encoding": "identity", ...(rest.headers ?? {}) },
    }, sink, signal);
    return { url: got.url, size: got.size ?? 0, ...(got.contentType ? { contentType: got.contentType } : {}) };
  } catch (err) {
    sink.destroy();
    await rm(path, { force: true });
    throw err;
  }
}

async function fetchGuarded(url: string, opts: Resolved, sink?: WriteStream, outer?: AbortSignal): Promise<FetchedBytes> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  const signal = outer ? AbortSignal.any([controller.signal, outer]) : controller.signal;
  try {
    let current = url;
    for (let hop = 0; hop <= opts.maxRedirects; hop++) {
      const address = pageAddress(current);
      if (!address) throw new ImportError("invalid_url");
      const answer = await getOnce(new URL(address), opts, signal, sink);
      if ("status" in answer) return answer;
      current = answer.next;
    }
    throw new ImportError("fetch_failed", "too many redirects");
  } catch (err) {
    if (outer?.aborted) throw outer.reason;
    if (err instanceof ImportError) throw err;
    if (controller.signal.aborted) throw new ImportError("timeout");
    throw new ImportError("fetch_failed", err instanceof Error ? err.message : String(err));
  } finally {
    clearTimeout(timer);
  }
}
