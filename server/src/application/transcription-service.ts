import { hideKeys, speechProviderOf, type AiProvider, type RequestKeys, type SpeechProvider, type TranscriptionFailure, type TranscriptionProgress, type TranscriptionStep } from "@think/shared";
import { editArticle, fitsArticleBody } from "../domain/article";
import { DomainError } from "../domain/errors";
import type { AnyArticleRepository } from "../domain/repositories";
import {
  hasTranscript, heardChunks, heardLines, heardParagraphs, organizedParagraphs, transcriptMarkdown, type Heard, type Paragraph,
} from "../domain/transcript";
import type { AiSettingsService } from "./ai-settings";
import { AudioError, type AudioSource } from "./audio-source";
import type { SpeechSettingsService } from "./speech-settings";
import { SpeechError, type SpeechSettings, type SpeechToText } from "./speech-to-text";
import type { EpisodeContext, TranscriptOrganizer } from "./transcript-organizer";
import type { TranslatorSettings } from "./translator";
import type { UnitOfWork } from "./unit-of-work";

/**
 * Making a podcast episode's transcript from its audio (owner only): the audio is downloaded and cut into pieces,
 * Groq or OpenAI (by the chosen model) hears each, Claude (when there is a key for it) tells who speaks and makes paragraphs, and the transcript is
 * written after the article's body, as a Transcript section the reader follows. One episode at a time on the server
 * (the download is big); others wait their turn. Progress lives in memory; only a finished transcript is written, so a
 * failure, a cancel or a restart leaves the article as it was.
 */
export interface TranscriptionService {
  /**
   * starts (or returns the run already waiting or going) with the keys the request brought: the one that hears, and
   * AI 翻譯's provider's, which tidies (without it the transcript is kept as heard). The run holds them in memory until
   * it ends (waiting its turn and the service's quota too); what was heard is kept for trying again, never a key.
   * Throws DomainError "article_not_found", "no_audio", "has_transcript", "no_groq_key" or "no_openai_key"
   */
  start(articleId: string, keys: RequestKeys): TranscriptionProgress;
  progress(articleId: string): TranscriptionProgress;
  /** false when nothing was waiting or running */
  cancel(articleId: string): boolean;
  /** resolves when the article's run (if any) has ended; for tests and shutting down */
  settled(articleId: string): Promise<void>;
  /** stops every run waiting or going (多帳號: the account was disabled, and its episodes would hold the site's line) */
  cancelAll(): void;
}

const MESSAGES: Record<TranscriptionFailure, string> = {
  invalid_key: "Groq API key 不能用，請到設定檢查。",
  rate_limited: "Groq 今天的免費額度用完了（每天約 8 小時音檔）。已經轉好的部分會留著，晚一點按「再試一次」只會送剩下的。",
  no_quota: "額度用完了。已經轉好的部分會留著，之後按「再試一次」只會送剩下的。",
  audio_unavailable: "抓不到音檔（主機可能刪掉了，或暫時連不上）。",
  unsupported_audio: "這個音檔太大，又不是 MP3，目前沒辦法切開來轉。",
  audio_unreadable: "切音檔時花太久或出了錯（檔案可能太大或壞掉）。可以再試一次。",
  too_long: "逐字稿太長，放不進這篇文章。",
  error: "產生逐字稿失敗，請再試一次。",
};
/** what OpenAI's failures say instead (its key is the AI section's, and it is paid for, not a free quota) */
const OPENAI_MESSAGES: Partial<Record<TranscriptionFailure, string>> = {
  invalid_key: "OpenAI API key 不能用，請到設定的「AI」檢查。",
  rate_limited: "OpenAI 一直說太忙。已經轉好的部分會留著，晚一點按「再試一次」只會送剩下的。",
  no_quota: "OpenAI 帳戶的額度用完了，請到 OpenAI 加值。已經轉好的部分會留著，之後按「再試一次」只會送剩下的。",
};
const messageOf = (reason: TranscriptionFailure, provider: SpeechProvider) =>
  (provider === "openai" ? OPENAI_MESSAGES[reason] : undefined) ?? MESSAGES[reason];
const FAILURE_SHOWN_MS = 10 * 60_000;
/** how many times a piece is sent again when Groq is busy (an hour's quota may take a few waits) */
const BUSY_RETRIES = 8;
/** when Groq does not say how long: a minute, then twice as long each time, up to half an hour */
const BUSY_WAIT_MS = 60_000;
const BUSY_WAIT_MAX_MS = 30 * 60_000;
/**
 * up to this the wait is for the hour's quota (on the free plan 1800 seconds of audio in any hour; it frees as the
 * hour rolls on, so a 20 minute piece may wait most of an hour), waited out in the background; past it the day's quota is
 * spent, and waiting would hold every episode behind this one for hours
 */
const LONGEST_WAIT_MS = 65 * 60_000;
/** waits before a piece is sent again after a passing trouble (Groq's 5xx, no answer): about three minutes in all */
const TROUBLE_WAITS_MS = [2_000, 15_000, 60_000, 120_000];
/** what was heard of an episode whose run failed, kept so that trying again sends Groq only the rest */
const KEPT_MS = 24 * 3_600_000;

interface Run {
  controller: AbortController;
  stopped: boolean;
  started: boolean;
  step: TranscriptionStep;
  done: number;
  total: number;
  /** pieces waiting out Groq's quota, and until when */
  waiting: number;
  waitingUntil?: number;
  promise: Promise<void>;
  /** gives the line back (while it has it) */
  release?: () => void;
  /** standing in the line again after a wait: once, however many pieces wait for it */
  returning?: Promise<void>;
}

class Failed extends Error {
  constructor(public reason: TranscriptionFailure, message: string = reason) { super(message); }
}

const sleeping = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

/** runs `work` over items, `limit` at a time, in order of starting; the first failure stops the rest */
async function eachLimited<T>(items: readonly T[], limit: number, signal: AbortSignal, work: (item: T, i: number) => Promise<void>) {
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (next < items.length && !signal.aborted && !failed) {
      const i = next++;
      try {
        await work(items[i]!, i);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (signal.aborted) throw signal.reason;
}

/**
 * where episodes wait their turn: one at a time. 多帳號 Task 6: every account's service shares the site's one, since a
 * download takes up to 500 MB of disk and the pieces CPU, whoever's episode it is. An episode waiting out its own
 * account's Groq quota gives its turn back meanwhile (another account's key is no worse for it)
 */
export interface TranscriptionLine {
  /** resolves with the turn, to give back once (first come, first served); rejects as the signal aborts */
  take(signal: AbortSignal): Promise<() => void>;
}

export function createTranscriptionLine(): TranscriptionLine {
  let busy = false;
  const waiting: (() => void)[] = [];
  const turn = () => {
    let given = false;
    return () => {
      if (given) return;
      given = true;
      const next = waiting.shift();
      if (next) next(); else busy = false;
    };
  };
  return {
    take(signal) {
      if (signal.aborted) return Promise.reject(signal.reason);
      if (!busy) {
        busy = true;
        return Promise.resolve(turn());
      }
      return new Promise((resolve, reject) => {
        const go = () => {
          signal.removeEventListener("abort", leave);
          resolve(turn());
        };
        const leave = () => {
          const at = waiting.indexOf(go);
          if (at >= 0) waiting.splice(at, 1);
          reject(signal.reason);
        };
        waiting.push(go);
        signal.addEventListener("abort", leave, { once: true });
      });
    },
  };
}

export function createTranscriptionService(deps: {
  uow: UnitOfWork;
  articles: AnyArticleRepository;
  speechSettings: SpeechSettingsService;
  aiSettings: AiSettingsService;
  speech: SpeechToText;
  audio: AudioSource;
  /** one a provider: the one AI 翻譯 uses tidies */
  organizers: Partial<Record<AiProvider, TranscriptOrganizer>>;
  now: () => number;
  /** waiting before a piece is sent again (tests skip it) */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** pieces heard at once, runs tidied at once */
  pieceConcurrency?: number;
  organizeConcurrency?: number;
  /** characters of a run Claude tidies at once */
  runSize?: number;
  /** the line episodes wait in (shared by every account's service); a line of its own when not given */
  line?: TranscriptionLine;
}): TranscriptionService {
  const { uow, articles, speechSettings, aiSettings, speech, audio, organizers, now } = deps;
  const sleep = deps.sleep ?? sleeping;
  const organizerFor = (ai: TranslatorSettings): TranscriptOrganizer => {
    const o = organizers[ai.provider];
    if (!o) throw new Error(`no organizer for ${ai.provider}`);
    return o;
  };
  const runs = new Map<string, Run>();
  const failures = new Map<string, { at: number; progress: Extract<TranscriptionProgress, { state: "failed" }> }>();
  /** by article: the pieces of its audio heard so far (by where each starts), until it is written or a day goes by */
  const kept = new Map<string, { audioUrl: string; at: number; pieces: Map<number, Heard[]> }>();
  const keptFor = (id: string, audioUrl: string) => {
    for (const [other, k] of kept) if (now() - k.at > KEPT_MS) kept.delete(other);
    let k = kept.get(id);
    if (!k || k.audioUrl !== audioUrl) {
      k = { audioUrl, at: now(), pieces: new Map() };
      kept.set(id, k);
    }
    return k;
  };
  /** one episode at a time: each run waits for the one before */
  const line = deps.line ?? createTranscriptionLine();

  const progressOf = (id: string): TranscriptionProgress => {
    const run = runs.get(id);
    if (run) {
      if (!run.started) return { state: "queued" };
      return { state: "running", step: run.step, done: run.done, total: run.total, ...(run.waitingUntil ? { waitingUntil: run.waitingUntil } : {}) };
    }
    const failed = failures.get(id);
    if (failed && now() - failed.at < FAILURE_SHOWN_MS) return failed.progress;
    failures.delete(id);
    return { state: "idle" };
  };

  /** waits as Groq asks, showing until when; the line is someone else's meanwhile, and back in it after */
  async function waitOut(ms: number, run: Run) {
    if (run.waiting++ === 0) {
      run.release?.();
      run.release = undefined;
    }
    run.waitingUntil = Math.max(run.waitingUntil ?? 0, now() + ms);
    try {
      await sleep(ms, run.controller.signal);
    } finally {
      if (--run.waiting === 0) {
        delete run.waitingUntil;
      }
    }
    await backInLine(run);
  }

  /**
   * Another piece may be told to wait while this one stands in the line, and be done waiting before its turn comes: a
   * run that stood there twice would wait for itself, and everyone behind it too
   */
  function backInLine(run: Run): Promise<void> | undefined {
    if (run.waiting > 0 || run.release) return undefined;
    const { signal } = run.controller;
    return run.returning ??= line.take(signal).then((release) => {
      run.returning = undefined;
      // stopped as the turn came, or others wait again: the last of them takes it
      if (signal.aborted || run.waiting > 0) release();
      else run.release = release;
    }, (err: unknown) => {
      run.returning = undefined;
      throw err;
    });
  }

  async function hear(piece: Awaited<ReturnType<AudioSource["open"]>>["pieces"][number], s: SpeechSettings, run: Run): Promise<Heard[]> {
    const { signal } = run.controller;
    const bytes = await piece.read();
    for (let failed = 0, busy = 0; ;) {
      try {
        const said = await speech.transcribe(bytes, s, signal);
        return said.map((h) => ({ start: h.start + piece.start, end: h.end + piece.start, text: h.text }));
      } catch (err) {
        if (signal.aborted) throw signal.reason;
        if (err instanceof SpeechError && err.reason === "rate_limited" && busy < BUSY_RETRIES && (err.retryAfterMs ?? 0) <= LONGEST_WAIT_MS) {
          await waitOut(err.retryAfterMs ?? Math.min(BUSY_WAIT_MS * 2 ** busy, BUSY_WAIT_MAX_MS), run);
          busy++;
          continue;
        }
        // a passing trouble is sent again a few times, longer apart; any other error once (it will likely answer the same)
        if (err instanceof SpeechError && err.reason === "error" && failed < (err.transient ? TROUBLE_WAITS_MS.length : 1)) {
          await sleep(TROUBLE_WAITS_MS[failed++]!, signal);
          continue;
        }
        throw err;
      }
    }
  }

  /** Claude's paragraphs of the heard text, each run tried twice and else kept as heard; null without a Claude key */
  async function tidy(heard: Heard[], episode: EpisodeContext, ai: TranslatorSettings, run: Run): Promise<Paragraph[]> {
    const { signal } = run.controller;
    const chunks = heardChunks(heard, deps.runSize ?? 6000);
    run.step = "organize";
    run.total = chunks.length;
    run.done = 0;
    const parts: Paragraph[][] = chunks.map(() => []);
    await eachLimited(chunks, deps.organizeConcurrency ?? 3, signal, async (chunk, i) => {
      let tidied: Paragraph[] | null = null;
      for (let attempt = 0; attempt < 2 && !tidied; attempt++) {
        try {
          tidied = organizedParagraphs(await organizerFor(ai).organize(episode, heardLines(chunk), ai, signal), chunk);
        } catch {
          if (signal.aborted) throw signal.reason;
        }
      }
      parts[i] = tidied ?? heardParagraphs(chunk);
      run.done++;
    });
    return parts.flat();
  }

  async function transcribe(id: string, s: SpeechSettings, ai: TranslatorSettings | null, run: Run): Promise<void> {
    const { signal } = run.controller;
    const article = articles.get(id);
    if (!article?.audioUrl) return;
    const episode: EpisodeContext = { title: article.title, notes: article.body };
    run.started = true;
    run.step = "download";
    const opened = await audio.open(article.audioUrl, signal);
    let heard: Heard[] = [];
    try {
      run.step = "transcribe";
      run.total = opened.pieces.length;
      const parts: Heard[][] = opened.pieces.map(() => []);
      const keep = keptFor(id, article.audioUrl);
      await eachLimited(opened.pieces, deps.pieceConcurrency ?? 2, signal, async (piece, i) => {
        // heard before, by a run that failed: never paid for twice
        const before = keep.pieces.get(piece.start);
        parts[i] = before ?? await hear(piece, s, run);
        keep.pieces.set(piece.start, parts[i]);
        run.done++;
      });
      heard = parts.flat().sort((a, b) => a.start - b.start);
    } catch (err) {
      // the other pieces stop now, not after the audio is gone (nor sent on with a key just refused)
      run.controller.abort(err);
      throw err;
    } finally {
      await opened.close();
    }
    if (heard.length === 0) throw new Failed("error", "nothing was heard");
    const paragraphs = ai ? await tidy(heard, episode, ai, run) : heardParagraphs(heard);
    const markdown = transcriptMarkdown(paragraphs);
    uow.run(() => {
      const current = articles.get(id);
      if (run.stopped || !current || hasTranscript(current.body)) return; // cancelled, deleted, or given one meanwhile
      const body = current.body.trim() ? `${current.body.trimEnd()}\n\n${markdown}` : markdown;
      if (!fitsArticleBody(body)) throw new Failed("too_long");
      const saved = editArticle(current, { body }, current.version, now());
      if (saved.ok) articles.save(saved.article);
      kept.delete(id);
    });
  }

  const reasonOf = (err: unknown): TranscriptionFailure => {
    if (err instanceof Failed) return err.reason;
    if (err instanceof SpeechError) return err.reason;
    if (err instanceof AudioError) return err.reason;
    return "error";
  };

  return {
    start(id, keys) {
      if (runs.has(id)) return progressOf(id);
      const article = articles.get(id);
      if (!article) throw new DomainError("article_not_found");
      if (!article.audioUrl) throw new DomainError("no_audio");
      if (hasTranscript(article.body)) throw new DomainError("has_transcript");
      const s = speechSettings.forTranscribing(keys);
      // who tidies is settled now too, with the key that came: nothing is read again when the hearing is done
      let ai: TranslatorSettings | null = null;
      try { ai = aiSettings.forRunning(keys); } catch { /* no key for AI 翻譯's provider: kept as heard */ }
      failures.delete(id);
      const run: Run = { controller: new AbortController(), stopped: false, started: false, step: "download", done: 0, total: 1, waiting: 0, promise: Promise.resolve() };
      const end = () => { if (runs.get(id) === run) runs.delete(id); };
      run.promise = (async () => {
        run.release = await line.take(run.controller.signal);
        try {
          if (!run.stopped) await transcribe(id, s, ai, run);
        } finally {
          run.release?.();
          run.release = undefined;
        }
      })().then(
        end,
        (err: unknown) => {
          end();
          run.controller.abort();
          if (run.stopped) return;
          const reason = reasonOf(err);
          // the reader only sees the reason; why it really failed (Groq's answer, a stopped worker) is kept here
          const why = hideKeys(err instanceof Error ? err.message : String(err), keys);
          const where = run.step === "download" ? "download" : `${run.step}, ${run.done}/${run.total} done`;
          console.error(`逐字稿 failed: article ${id}, ${s.model}, ${where}: ${reason}: ${why}`);
          failures.set(id, { at: now(), progress: { state: "failed", reason, provider: speechProviderOf(s.model), message: messageOf(reason, speechProviderOf(s.model)) } });
        },
      );
      runs.set(id, run);
      return progressOf(id);
    },

    progress: progressOf,

    cancel(id) {
      const run = runs.get(id);
      if (!run) return false;
      run.stopped = true;
      run.controller.abort(new Error("cancelled"));
      runs.delete(id);
      return true;
    },

    async settled(id) {
      await runs.get(id)?.promise;
    },

    cancelAll() {
      for (const id of [...runs.keys()]) this.cancel(id);
    },
  };
}
