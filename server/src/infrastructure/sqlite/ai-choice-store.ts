import type Database from "better-sqlite3";
import type { BriefPromptStore } from "../../application/brief-service";
import type { AiChoiceStore } from "../../application/ai-settings";

/**
 * A feature's provider, model and effort in meta. prefix:
 * "ai" (AI 翻譯; before other providers there was no ai.provider, which reads as Claude), "assistant" (白板 AI) or
 * "writer" (文章 AI, before AI 生成), "agent" (AI 生成, 2026-11-25: 白板 AI and 文章 AI as one), or "brief" (AI 簡介,
 * 2026-12-03).
 * fallback: whose choice is read while this one was never written (AI 生成 carries on 白板 AI's).
 * The service checks what it reads.
 */
export function createSqliteAiChoiceStore(db: Database.Database, prefix: "ai" | "assistant" | "writer" | "agent" | "brief", fallback?: "assistant"): AiChoiceStore {
  const get = db.prepare<[string], string>("SELECT value FROM meta WHERE key = ?").pluck();
  const set = db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)");
  return {
    read() {
      const from = fallback && !get.get(`${prefix}.provider`) ? fallback : prefix;
      const out: Partial<Record<"provider" | "model" | "effort", string>> = {};
      for (const k of ["provider", "model", "effort"] as const) {
        const v = get.get(`${from}.${k}`);
        if (v) out[k] = v;
      }
      return out;
    },
    write(s) {
      db.transaction(() => {
        set.run(`${prefix}.provider`, s.provider);
        set.run(`${prefix}.model`, s.model);
        set.run(`${prefix}.effort`, s.effort);
      })();
    },
  };
}

/**
 * AI 簡介's prompt in meta (brief.prompt); absent: the default one. And whether 逐段大意 is written with it
 * (brief.sections "off"; absent: on)
 */
export function createSqliteBriefPromptStore(db: Database.Database): BriefPromptStore {
  const get = db.prepare<[], string>("SELECT value FROM meta WHERE key = 'brief.prompt'").pluck();
  const sectionsOff = db.prepare<[], string>("SELECT value FROM meta WHERE key = 'brief.sections'").pluck();
  const setOff = db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('brief.sections', 'off')");
  const setOn = db.prepare("DELETE FROM meta WHERE key = 'brief.sections'");
  const set = db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('brief.prompt', ?)");
  const drop = db.prepare("DELETE FROM meta WHERE key = 'brief.prompt'");
  return {
    read: () => get.get() || undefined,
    write(prompt) {
      if (prompt === null) drop.run();
      else set.run(prompt);
    },
    sectionsOn: () => sectionsOff.get() !== "off",
    setSections(on) {
      if (on) setOn.run();
      else setOff.run();
    },
  };
}
