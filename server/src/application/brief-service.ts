import { DEFAULT_BRIEF_PROMPT, hideKeys, wantsGists, type BriefSection, type AiProvider, type BriefFailure, type BriefProgress, type BriefSettingsInput, type BriefSettingsView, type RequestKeys } from "@think/shared";
import { inInbox } from "../domain/article";
import { BRIEF_SYSTEM, briefAsk, briefMaterial, briefText } from "../domain/brief";
import { GIST_MAX_TOKENS, SECTIONS_SCHEMA, fewestParts, gistBlocks, sectionsSystem, gistWindows, joinSections, readSections, sectionsAsk } from "../domain/brief-sections";
import { DomainError } from "../domain/errors";
import type { AnyArticleRepository } from "../domain/repositories";
import type { AiChoiceService, AiConfig } from "./ai-settings";
import { BriefError, type BriefWriter } from "./brief-writer";
import { createTurns } from "./turns";

/** AI 簡介's prompt, kept on the server (not a secret); undefined: the default */
export interface BriefPromptStore {
  read(): string | undefined;
  /** null: back to the default */
  write(prompt: string | null): void;
  /** whether 逐段大意 is written with a brief (on unless turned off) */
  sectionsOn(): boolean;
  setSections(on: boolean): void;
}

/** AI 簡介's model and prompt (設定 › AI, owner only) */
export interface BriefSettingsService {
  view(): BriefSettingsView;
  /** throws DomainError "invalid_model", or "invalid_prompt" for an empty one */
  update(input: BriefSettingsInput): BriefSettingsView;
  /** who writes, with the key the request brought, and the prompt; throws DomainError("no_api_key") */
  forRunning(keys: RequestKeys): BriefRunConfig;
}

/** who writes a brief, with the key the request brought, the prompt, and whether 逐段大意 is written with it */
type BriefRunConfig = AiConfig & { prompt: string; sections: boolean };

export function createBriefSettingsService(deps: { choice: AiChoiceService; prompts: BriefPromptStore }): BriefSettingsService {
  const { choice, prompts } = deps;
  const prompt = () => prompts.read() ?? DEFAULT_BRIEF_PROMPT;
  const view = (): BriefSettingsView => ({ ...choice.view(), prompt: prompt(), defaultPrompt: DEFAULT_BRIEF_PROMPT, sections: prompts.sectionsOn() });
  return {
    view,
    update(input) {
      const text = input.prompt.replace(/\r\n?/g, "\n").trim();
      if (!text) throw new DomainError("invalid_prompt");
      choice.update(input);
      // the default is not written down: a better one later reaches whoever never changed it
      prompts.write(text === DEFAULT_BRIEF_PROMPT ? null : text);
      if (input.sections !== undefined) prompts.setSections(input.sections);
      return view();
    },
    forRunning: (keys) => ({ ...choice.forRunning(keys), prompt: prompt(), sections: prompts.sectionsOn() }),
  };
}

/**
 * AI 簡介 (docs/superpowers/specs/2026-12-03-inbox-ai-brief-design.md): a brief of an article still in the inbox,
 * written in the background when the owner asks (one an article, three at once: the others wait their turn). What is
 * written so far lives in memory; a finished brief becomes the article's summary (not an edit: its version, its text
 * and its thirty days stay). A failure, a cancel or a restart leaves the summary as it was. The key the request
 * brought is held only while it runs.
 */
export interface BriefService {
  /**
   * starts writing (or returns the run already going). Throws DomainError "article_not_found", "not_in_inbox" (an
   * article of 文件) or "no_api_key". opts.sections: only the gists of its parts again (逐段大意), the brief left as
   * it is; throws "too_short" when the article has no parts worth them
   */
  start(articleId: string, keys: RequestKeys, opts?: { sections?: boolean }): BriefProgress;
  progress(articleId: string): BriefProgress;
  /** false when nothing was running */
  cancel(articleId: string): boolean;
  /** resolves when the article's run (if any) has ended; for tests */
  settled(articleId: string): Promise<void>;
  /** stops every run going (多帳號: the account was disabled) */
  cancelAll(): void;
}

interface Run {
  controller: AbortController;
  queued: boolean;
  stopped: boolean;
  /** only the gists of its parts */
  sections: boolean;
  text: string;
  promise: Promise<void>;
}

/** how long a failure is shown before the article shows as it was */
const FAILURE_SHOWN_MS = 10 * 60_000;

const BRIEF_MESSAGES: Record<BriefFailure, string> = {
  invalid_key: "AI 的 API key 不能用，請到設定檢查。",
  rate_limited: "AI 的用量到上限了，請稍後再試。",
  refused: "AI 拒絕寫這篇的簡介。",
  empty: "AI 沒有寫出任何內容，請再試一次。",
  error: "簡介沒有寫好，請再試一次。",
};

/** the brief was kept; only the gists of its parts (逐段大意) were not written */
class SectionsFailed extends Error {
  constructor(public why: unknown) {
    super("sections failed");
  }
}

/** windows of a long article asked about at once */
const WINDOWS_AT_ONCE = 3;

export function createBriefService(deps: {
  articles: AnyArticleRepository;
  settings: BriefSettingsService;
  /** one a provider */
  writers: Partial<Record<AiProvider, BriefWriter>>;
  now: () => number;
  /** briefs written at once; the others wait */
  atOnce?: number;
}): BriefService {
  const { articles, settings, writers, now } = deps;
  const runs = new Map<string, Run>();
  const failures = new Map<string, { at: number; progress: Extract<BriefProgress, { state: "failed" }> }>();
  const turns = createTurns(deps.atOnce ?? 3);
  const turn = (run: Run) => turns.turn(() => { run.queued = false; });
  const done = turns.done;

  const progressOf = (id: string): BriefProgress => {
    const run = runs.get(id);
    if (run?.queued) return { state: "queued", ...(run.sections ? { sections: true as const } : {}) };
    if (run) return { state: "running", text: run.text, ...(run.sections ? { sections: true as const } : {}) };
    const failed = failures.get(id);
    if (failed && now() - failed.at < FAILURE_SHOWN_MS) return failed.progress;
    failures.delete(id);
    return { state: "idle" };
  };

  async function write(id: string, s: BriefRunConfig, run: Run): Promise<void> {
    await turn(run);
    try {
      if (run.stopped) return;
      // what it is when its turn comes (it may have waited, or been deleted)
      const article = articles.get(id);
      if (!article) return;
      const writer = writers[s.provider];
      if (!writer) throw new BriefError("error", `no brief writer for ${s.provider}`);
      const signal = run.controller.signal;
      // 逐段大意: the article's windows (a long one's several, three at once), each split into parts. Its own budget of
      // tokens (a model thinks long over a long transcript), and JSON where the provider can hold the model to it
      const writeSections = async (): Promise<BriefSection[]> => {
        const blocks = gistBlocks(article.body);
        const windows = gistWindows(blocks);
        const structured = writer.structured === true;
        const system = sectionsSystem(structured);
        const parts: BriefSection[][] = [];
        for (let i = 0; i < windows.length; i += WINDOWS_AT_ONCE) {
          parts.push(...await Promise.all(windows.slice(i, i + WINDOWS_AT_ONCE).map(async (w, j) => {
            const ask = () => writer.write({
              system, text: sectionsAsk(s.prompt, article, w, windows.length), maxTokens: GIST_MAX_TOKENS,
              ...(structured ? { schema: SECTIONS_SCHEMA } : {}),
            }, s, signal, () => {});
            // an answer of too few parts for the window (none of its lines read, or parts that could not be placed) is
            // asked for once more and the one of more parts kept; what was dropped is logged, so a failure says why
            const fewest = fewestParts(w, blocks);
            const where = () => `逐段大意: ${s.provider} ${s.model}, window ${i + j + 1}/${windows.length} (blocks ${w.from}–${w.to})`;
            const read = async (attempt: number) => {
              const answer = await ask();
              const dropped: string[] = [];
              const got = readSections(answer, w, blocks, dropped);
              if (signal.aborted) return got;
              if (got.length === 0) {
                console.error(`${where()}, try ${attempt}: none of the answer could be read (${answer.length} characters): ${JSON.stringify(answer.slice(0, 160))}`);
              } else if (dropped.length > 0 || got.length < fewest) {
                console.error(`${where()}, try ${attempt}: kept ${got.length} parts (at least ${fewest} wanted), dropped ${dropped.length}${dropped.length ? `: ${dropped.slice(0, 5).join("; ")}` : ""}`);
              }
              return got;
            };
            const first = await read(1);
            if (first.length >= fewest || signal.aborted) return first;
            const second = await read(2);
            return second.length > first.length ? second : first;
          })));
        }
        const sections = joinSections(parts);
        if (sections.length === 0) throw new BriefError("empty", BRIEF_MESSAGES.empty);
        return sections;
      };
      const keepSections = (sections: BriefSection[] | null) =>
        articles.setBriefSections(id, sections && { model: s.model, at: now(), sections });
      if (run.sections) {
        const sections = await writeSections();
        if (!run.stopped) keepSections(sections);
        return;
      }
      const material = briefMaterial(article);
      const gists = s.sections && wantsGists(article.body, article.format);
      const [brief, sections] = await Promise.allSettled([
        writer.write({ system: BRIEF_SYSTEM, text: briefAsk(s.prompt, material) }, s, signal, (delta) => { run.text += delta; }),
        gists ? writeSections() : Promise.resolve(null),
      ]);
      if (run.stopped) return;
      if (brief.status === "rejected") throw brief.reason;
      const text = briefText(brief.value);
      if (!text) throw new BriefError("empty", BRIEF_MESSAGES.empty);
      articles.setBrief(id, text, { model: s.model, at: now(), ...(material.notesOnly ? { notesOnly: true } : {}) });
      // written again: the parts are this brief's (none, when the article is short or they are turned off)
      keepSections(sections.status === "fulfilled" ? sections.value : null);
      if (sections.status === "rejected") throw new SectionsFailed(sections.reason);
    } finally {
      done();
    }
  }

  return {
    start(id, keys, opts = {}) {
      if (runs.has(id)) return progressOf(id);
      const article = articles.get(id);
      if (!article) throw new DomainError("article_not_found");
      if (!inInbox(article)) throw new DomainError("not_in_inbox");
      const only = opts.sections === true;
      if (only && !wantsGists(article.body, article.format)) throw new DomainError("too_short");
      const s = settings.forRunning(keys);
      failures.delete(id);
      const run: Run = { controller: new AbortController(), queued: true, stopped: false, sections: only, text: "", promise: Promise.resolve() };
      const end = () => { if (runs.get(id) === run) runs.delete(id); };
      run.promise = write(id, s, run).then(end, (err: unknown) => {
        end();
        run.controller.abort();
        if (run.stopped) return;
        const partly = err instanceof SectionsFailed || run.sections;
        const why = err instanceof SectionsFailed ? err.why : err;
        const reason: BriefFailure = why instanceof BriefError ? why.reason : "error";
        // why, in the server's log (the page says only "try again")
        console.error(`AI 簡介${partly ? " (逐段大意)" : ""} failed: ${reason}: ${hideKeys(why instanceof Error ? why.message : String(why), keys)}`);
        // a provider's words could hold a key: none the request brought is ever shown
        const message = why instanceof BriefError && reason === "error" ? hideKeys(why.message, keys) : BRIEF_MESSAGES[reason];
        failures.set(id, { at: now(), progress: { state: "failed", reason, message, ...(partly ? { sections: true as const } : {}) } });
      });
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

    async settled(id) {
      await runs.get(id)?.promise;
    },

    cancelAll() {
      for (const id of [...runs.keys()]) this.cancel(id);
    },
  };
}
