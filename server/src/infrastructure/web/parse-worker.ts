import { Worker } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { ImportError, type ImportErrorCode } from "../../application/page-reader";
import type { FeedContent } from "../../application/feed-reader";
import type { ExtractedArticle } from "./clip";
import type { AudioPlan } from "../audio/audio-pieces";
import type { TranscriptType } from "../../domain/feed";
import type { HtmlCleaner } from "../../application/html-cleaner";
import type { CleanHtml } from "../../domain/article";
import type { PagePreview } from "../../application/bookmark-service";
import type { BookText } from "../../domain/book-text";
import type { EbookFormat } from "@think/shared";
import { tooManyTags } from "./element-count";

const THREAD = new URL("./parse-thread.mjs", import.meta.url);

interface Tasks {
  /** an HTML article's body, as it is kept */
  cleanHtml: { args: [html: string]; value: CleanHtml };
  clipPage: { args: [html: string, url: string]; value: ExtractedArticle };
  clipSelection: { args: [html: string, url: string]; value: string };
  /** what a bookmark shows of a page (page-preview.ts) */
  pagePreview: { args: [html: string, url: string]; value: PagePreview };
  feed: { args: [xml: string, url: string]; value: FeedContent | null };
  feedLinks: { args: [html: string, url: string]; value: string[] };
  opml: { args: [xml: string]; value: { url: string; title: string }[] };
  /** an episode's audio on disk, cut into pieces of at most this many bytes */
  audioPlan: { args: [path: string, maxBytes: number]; value: AudioPlan };
  /** a book's words (infrastructure/books), read from its file on disk */
  bookText: { args: [path: string, format: EbookFormat]; value: BookText };
  /** the EPUB CFI of words in a chapter (0-based), by their characters that are not spaces */
  epubCfi: { args: [path: string, chapter: number, start: number, end: number]; value: string | null };
  /** a transcript a podcast feed links to, as the article keeps it */
  transcript: { args: [text: string, type: TranscriptType]; value: string };
}

type Answer<T> = { ok: true; value: T } | { ok: false; code?: ImportErrorCode | "unsupported_audio" | "book_unreadable" | "no_text"; message: string };

/** a few jobs at a time, the rest waiting their turn (at most so many, so long) */
export interface Slots {
  /** runs the job when a slot is free; refused with ImportError("busy") when too many wait, or one waited too long */
  run<T>(job: () => Promise<T>): Promise<T>;
  readonly running: number;
  readonly waiting: number;
}

export function createSlots(opts: { max: number; maxWaiting: number; maxWaitMs: number }): Slots {
  let running = 0;
  const queue: { start: () => void; timer: ReturnType<typeof setTimeout> }[] = [];
  const next = () => {
    while (running < opts.max && queue.length > 0) {
      const waiter = queue.shift()!;
      clearTimeout(waiter.timer);
      waiter.start();
    }
  };
  return {
    get running() { return running; },
    get waiting() { return queue.length; },
    run<T>(job: () => Promise<T>) {
      return new Promise<T>((resolve, reject) => {
        const start = () => {
          running++;
          Promise.resolve().then(job).then(resolve, reject).finally(() => { running--; next(); });
        };
        if (running < opts.max) return start();
        if (queue.length >= opts.maxWaiting) return reject(new ImportError("busy", "too many pages waiting to be read"));
        const waiter = {
          start,
          timer: setTimeout(() => {
            queue.splice(queue.indexOf(waiter), 1);
            reject(new ImportError("busy", "waited too long to be read"));
          }, opts.maxWaitMs),
        };
        waiter.timer.unref?.();
        queue.push(waiter);
      });
    },
  };
}

/**
 * Parsers at a time, for every account together (they share the server's CPU and memory): a burst of big pages waits
 * its turn instead of starting a worker each. At least two, so one podcast's long audio plan never holds up the rest;
 * past 32 waiting, or a minute's wait, a page is refused as busy.
 */
export const PARSER_SLOTS = { max: Math.max(2, Math.min(4, availableParallelism() - 1)), maxWaiting: 32, maxWaitMs: 60_000 };
const parsers = createSlots(PARSER_SLOTS);

/**
 * Runs a parser of parse-thread.mjs in a worker thread: taking a big page apart can take seconds of CPU, which on the
 * main thread would stall every request, visitors' too. Past the deadline the worker is stopped and the input refused
 * as too large; markup with more tags than a parser has room for (element-count.ts) is refused before one starts. It
 * waits for one of PARSER_SLOTS first.
 */
export function inWorker<K extends keyof Tasks>(
  task: K, args: Tasks[K]["args"], opts: { deadlineMs?: number } = {},
): Promise<Tasks[K]["value"]> {
  if (typeof args[0] === "string" && tooManyTags(args[0])) return Promise.reject(new ImportError("too_large", "too many elements"));
  // the deadline counts from when the worker starts, not from when the page began waiting
  return parsers.run(() => new Promise((resolve, reject) => {
    const worker = new Worker(THREAD, { workerData: { task, args } });
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new ImportError("too_large", "parsing took too long"))), opts.deadlineMs ?? 15_000);
    worker.once("message", (answer: Answer<Tasks[K]["value"]>) => finish(() => {
      if (answer.ok) resolve(answer.value);
      else if (answer.code === "unsupported_audio" || answer.code === "book_unreadable" || answer.code === "no_text") reject(Object.assign(new Error(answer.message), { code: answer.code }));
      else reject(answer.code ? new ImportError(answer.code) : new Error(answer.message));
    }));
    worker.once("error", (err) => finish(() => reject(err)));
    worker.once("exit", (code) => finish(() => reject(new Error(`parsing stopped (${code})`))));
  }));
}

/** cleans HTML articles in the worker: a big page takes a while to take apart */
export const workerHtmlCleaner: HtmlCleaner = { clean: (html) => inWorker("cleanHtml", [html]) };
