import { hideKeys, type ArticleSaveResult, type RequestKeys, type TranslationFailure, type TranslationProgress } from "@think/shared";
import { editArticle, fitsArticleBody, inInbox, isFixedArticle, fixedArticleError, type Article } from "../domain/article";
import { DomainError } from "../domain/errors";
import type { AnyArticleRepository } from "../domain/repositories";
import { joinTranslated, mentionIdsMissing, protect, restore, splitForTranslation, type Part } from "../domain/translation";
import type { AiProvider } from "@think/shared";
import type { AiSettingsService } from "./ai-settings";
import type { UnitOfWork } from "./unit-of-work";
import { TranslateError, type Translator, type TranslatorSettings } from "./translator";
import { createTurns } from "./turns";

/** a translation made elsewhere (a model on the owner's computer) and uploaded with the CLI */
interface UploadedTranslation {
  /** absent: the article's own title */
  title?: string;
  body: string;
  /** the article's version it was translated from; not the article's: a conflict, nothing written */
  base: number;
  /** saves it even when it lost mentions of the original */
  force?: boolean;
}

/**
 * Translating articles into Traditional Chinese (owner only). Only an article still in the inbox is translated
 * (2026-11-24: 文件 has no translation). A translation runs in the background, on the server, one per article and
 * two at once (the others wait their turn); its progress lives in memory, and only a finished translation is saved: it
 * replaces the article's title and body (an edit, bumping its version; the original is not kept, 2026-11-17) and gives
 * it thirty days in the inbox again, so a failure or a restart leaves the article as it was. An article edited while it
 * was translated is left be (the run fails); one put in 文件 meanwhile gets its translation there.
 */
export interface TranslationService {
  /**
   * starts translating (or returns the run already going) with the key the request brought, which the run holds in
   * memory until it ends and nothing keeps after. Throws DomainError "article_not_found", "not_in_inbox" (an article of
   * 文件), "html_article" or "no_api_key"
   */
  start(articleId: string, keys: RequestKeys): TranslationProgress;
  progress(articleId: string): TranslationProgress;
  /** false when nothing was running */
  cancel(articleId: string): boolean;
  /**
   * puts an uploaded translation in place of the article (a conflict when made from another version), stopping a run
   * of the article. Throws DomainError "article_not_found", "too_long", or "mentions_changed" (elementId: the first id
   * it lost) unless forced
   */
  upload(articleId: string, t: UploadedTranslation): ArticleSaveResult;
  /** resolves when the article's run (if any) has ended; for tests and shutting down */
  settled(articleId: string): Promise<void>;
  /** stops every run going (多帳號: the account was disabled); their keys go with them */
  cancelAll(): void;
}


interface Run {
  controller: AbortController;
  /** waiting for a turn */
  queued: boolean;
  /** cancelled, or replaced by an upload: nothing is saved or reported */
  stopped: boolean;
  total: number;
  done: number;
  title?: string;
  pieces: Part[];
  parts: (string | undefined)[];
  promise: Promise<void>;
}

/** how long a failure is shown (to the reader, to the CLI waiting on it) before the article shows as it was */
const FAILURE_SHOWN_MS = 10 * 60_000;

const MESSAGES: Record<TranslationFailure, string> = {
  invalid_key: "Claude API key 不能用，請到設定檢查。",
  rate_limited: "Claude API 的用量到上限了，請稍後再試（或用 CLI 上傳在本機翻好的譯文）。",
  refused: "Claude 拒絕翻譯這篇文章的一部分。",
  too_long: "這篇太長，沒辦法翻譯。",
  edited: "翻譯時文章被改過了，請再翻譯一次。",
  bad_result: "翻譯結果格式不對，請再試一次。",
  error: "翻譯失敗，請再試一次。",
};

export function createTranslationService(deps: {
  uow: UnitOfWork;
  articles: AnyArticleRepository;
  settings: AiSettingsService;
  /** one a provider */
  translators: Partial<Record<AiProvider, Translator>>;
  now: () => number;
  /** characters a part of the body runs to */
  partSize?: number;
  /** parts of one article translated at once */
  concurrency?: number;
  /** articles translated at once; the others wait */
  articlesAtOnce?: number;
}): TranslationService {
  const { uow, articles, settings, translators, now } = deps;
  const partSize = deps.partSize ?? 6000;
  const concurrency = deps.concurrency ?? 3;
  const translatorFor = (s: TranslatorSettings): Translator => {
    const t = translators[s.provider];
    if (!t) throw new TranslateError("error", `no translator for ${s.provider}`);
    return t;
  };
  const runs = new Map<string, Run>();
  // two articles at once: a translation waits for a turn, in the order they were asked for
  const turns = createTurns(deps.articlesAtOnce ?? 2);
  const turn = (run: Run) => turns.turn(() => { run.queued = false; });
  const done = turns.done;
  const failures = new Map<string, { at: number; progress: Extract<TranslationProgress, { state: "failed" }> }>();

  const progressOf = (id: string): TranslationProgress => {
    const run = runs.get(id);
    if (run?.queued) return { state: "queued" };
    if (run) {
      const from: string[] = [];
      for (const p of run.parts) { if (p === undefined) break; from.push(p); }
      return { state: "running", done: run.done, total: run.total, ...(run.title !== undefined ? { title: run.title } : {}), body: joinTranslated(from, run.pieces) };
    }
    const failed = failures.get(id);
    if (failed && now() - failed.at < FAILURE_SHOWN_MS) return failed.progress;
    failures.delete(id);
    return { state: "idle" };
  };

  /**
   * one protected piece in Chinese with its pieces put back: asked again once when it comes back wrong, then (a part of
   * the body) in halves, which carry fewer placeholders to keep; a part that ran out of room goes in halves at once
   */
  async function translatePiece(kind: "title" | "body", text: string, slots: string[], articleTitle: string, s: TranslatorSettings, signal: AbortSignal): Promise<string> {
    const inHalves = async (): Promise<string | undefined> => {
      if (kind !== "body") return undefined;
      const halves = splitForTranslation(text, Math.ceil(text.length / 2));
      if (halves.length < 2) return undefined;
      const done: string[] = [];
      for (const h of halves) done.push(await translatePiece(kind, h.text, slots, articleTitle, s, signal));
      return joinTranslated(done, halves);
    };
    for (let attempt = 0; ; attempt++) {
      let out: string;
      try {
        out = await translatorFor(s).translate({ kind, text, articleTitle }, s, signal);
      } catch (err) {
        if (err instanceof TranslateError && err.reason === "cut_off") {
          const halved = await inHalves();
          if (halved !== undefined) return halved;
        }
        if (err instanceof TranslateError && err.reason === "error" && attempt === 0 && !signal.aborted) continue;
        throw err;
      }
      const r = restore(out.trim(), slots, text);
      if (r.ok) return r.text;
      if (attempt >= 1) {
        const halved = await inHalves();
        if (halved !== undefined) return halved;
        throw new TranslateError("bad_result", MESSAGES.bad_result);
      }
    }
  }

  async function translate(id: string, s: TranslatorSettings, run: Run): Promise<void> {
    await turn(run);
    try {
      if (run.stopped) return;
      // what it is when its turn comes (it may have waited)
      const article = articles.get(id);
      if (!article) return;
      await translateNow(article, s, run);
    } finally {
      done();
    }
  }

  async function translateNow(article: Article, s: TranslatorSettings, run: Run): Promise<void> {
    const { signal } = run.controller;
    const title = protect(article.title);
    const body = protect(article.body);
    const pieces = splitForTranslation(body.text, partSize);
    run.total = pieces.length + 1;
    run.pieces = pieces;
    run.parts = pieces.map(() => undefined);
    run.title = await translatePiece("title", title.text, title.slots, article.title, s, signal);
    run.done++;
    let next = 0;
    const worker = async () => {
      try {
        while (next < pieces.length && !signal.aborted) {
          const i = next++;
          run.parts[i] = await translatePiece("body", pieces[i]!.text, body.slots, article.title, s, signal);
          run.done++;
        }
      } catch (err) {
        run.controller.abort(); // one part failed: the others stop rather than pay for a translation thrown away
        throw err;
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, pieces.length) }, worker));
    if (run.stopped) return;
    const translated = joinTranslated(run.parts as string[], pieces);
    if (!fitsArticleBody(translated)) throw new TranslateError("too_long", MESSAGES.too_long);
    uow.run(() => {
      const current = articles.get(article.id);
      if (run.stopped || !current) return; // cancelled, replaced, or deleted while it was translated
      const saved = editArticle(current, { title: run.title!, body: translated }, article.version, now());
      if (!saved.ok) throw new TranslateError("edited", MESSAGES.edited);
      // translated: thirty days in the inbox again (from now), unless it was put in 文件 meanwhile
      articles.save({ ...saved.article, translatedAt: now(), ...(inInbox(saved.article) ? { inboxSince: now() } : {}) });
    });
  }

  return {
    start(id, keys) {
      const running = runs.get(id);
      if (running) return progressOf(id);
      const article = articles.get(id);
      if (!article) throw new DomainError("article_not_found");
      // an HTML page is only read
      if (isFixedArticle(article)) throw fixedArticleError(article);
      if (!inInbox(article)) throw new DomainError("not_in_inbox");
      const s = settings.forRunning(keys);
      failures.delete(id);
      const run: Run = { controller: new AbortController(), queued: true, stopped: false, total: 1, done: 0, pieces: [], parts: [], promise: Promise.resolve() };
      const end = () => { if (runs.get(id) === run) runs.delete(id); };
      run.promise = translate(id, s, run).then(
        end,
        (err: unknown) => {
          end();
          run.controller.abort();
          if (run.stopped) return;
          const reason: TranslationFailure = err instanceof TranslateError && err.reason !== "cut_off" ? err.reason : "error";
          // a provider's words could hold a key (one echoing it back): none the request brought is ever shown
          const message = err instanceof TranslateError && err.reason === "error" ? hideKeys(err.message, keys) : MESSAGES[reason];
          failures.set(id, { at: now(), progress: { state: "failed", reason, message } });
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
      run.controller.abort();
      runs.delete(id);
      return true;
    },

    upload(id, t) {
      const article = articles.get(id);
      if (!article) throw new DomainError("article_not_found");
      if (isFixedArticle(article)) throw fixedArticleError(article);
      if (!fitsArticleBody(t.body)) throw new DomainError("too_long");
      if (!t.force) {
        const lost = mentionIdsMissing(article.body, t.body);
        if (lost.length > 0) throw new DomainError("mentions_changed", lost[0]);
      }
      const saved = uow.run(() => {
        const at = now();
        const r = editArticle(article, { title: t.title, body: t.body }, t.base, at);
        // translated like one translated here: still in the inbox, its thirty days start again
        if (r.ok) articles.save({ ...r.article, translatedAt: at, ...(inInbox(r.article) ? { inboxSince: at } : {}) });
        return r;
      });
      if (saved.ok) {
        const run = runs.get(id);
        if (run) { run.stopped = true; run.controller.abort(); runs.delete(id); }
        failures.delete(id);
      }
      return saved;
    },

    async settled(id) {
      await runs.get(id)?.promise;
    },

    cancelAll() {
      for (const id of [...runs.keys()]) this.cancel(id);
    },
  };
}
