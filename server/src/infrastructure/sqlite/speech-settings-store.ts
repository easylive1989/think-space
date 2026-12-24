import type Database from "better-sqlite3";
import { isSpeechModel } from "@think/shared";
import { defaultSpeechSettings, type SpeechSettingsStore } from "../../application/speech-settings";

const MODEL = "groq.model";

/** the chosen model in meta (its name is from when Groq was the only one). No key: those are in the owner's browser */
export function createSqliteSpeechSettingsStore(db: Database.Database): SpeechSettingsStore {
  const get = db.prepare<[string], { value: string }>("SELECT value FROM meta WHERE key = ?");
  const set = db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)");
  return {
    read() {
      const model = get.get(MODEL)?.value;
      return { model: isSpeechModel(model) ? model : defaultSpeechSettings().model };
    },
    write(s) {
      set.run(MODEL, s.model);
    },
  };
}
