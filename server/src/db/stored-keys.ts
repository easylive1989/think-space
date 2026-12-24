import type Database from "better-sqlite3";

/**
 * Where the owner's AI keys were kept before 2026-11-18 (docs/superpowers/specs/2026-11-18-browser-ai-keys-design.md):
 * Claude's, OpenAI's, Gemini's and Groq's, in meta. They live in the owner's browser now, and nothing reads these.
 */
const STORED_AI_KEYS = ["ai.apiKey", "openai.apiKey", "google.apiKey", "groq.apiKey"] as const;

/**
 * Deletes the keys a database still keeps, overwriting where they were (secure_delete), and says how many there were.
 * Run every time a database opens: a release from before, put back by a rollback, would keep a key again. What this
 * cannot reach (old frames in the WAL, Litestream's day, the daily snapshots' 7) runs out by itself; the real
 * remedy is a new key at the provider.
 */
export function dropStoredAiKeys(db: Database.Database): number {
  const marks = STORED_AI_KEYS.map(() => "?").join(", ");
  const kept = db.prepare<string[], number>(`SELECT COUNT(*) FROM meta WHERE key IN (${marks})`).pluck().get(...STORED_AI_KEYS) ?? 0;
  if (kept === 0) return 0;
  const before = db.pragma("secure_delete", { simple: true });
  db.pragma("secure_delete = ON");
  try {
    db.prepare(`DELETE FROM meta WHERE key IN (${marks})`).run(...STORED_AI_KEYS);
  } finally {
    db.pragma(`secure_delete = ${before === 2 ? "FAST" : before ? "ON" : "OFF"}`);
  }
  // only that there were some, and when: the settings page tells the owner once to make new keys at the providers
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(REMOVED_AT, String(Date.now()));
  return kept;
}

const REMOVED_AT = "ai.keysRemovedAt";

/** when keys this database kept were last deleted (epoch ms); null when it never kept one */
export function storedKeysRemovedAt(db: Database.Database): number | null {
  const at = Number(db.prepare<[string], string>("SELECT value FROM meta WHERE key = ?").pluck().get(REMOVED_AT));
  return Number.isFinite(at) && at > 0 ? at : null;
}
