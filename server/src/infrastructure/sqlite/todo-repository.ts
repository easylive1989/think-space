import type Database from "better-sqlite3";
import type { TodoState } from "@think/shared";
import type { TodoRepository } from "../../domain/repositories";
import type { Todo } from "../../domain/todo";

interface TodoRow {
  id: string; text: string; state: TodoState; result: string | null; ended_at: number | null;
  day: string | null; source_id: string | null; thread: string | null; notes: string | null; version: number; created_at: number; updated_at: number;
}
const toTodo = (r: TodoRow): Todo => ({
  id: r.id, text: r.text, state: r.state, ...(r.result === null ? {} : { result: r.result }), ...(r.ended_at === null ? {} : { endedAt: r.ended_at }),
  ...(r.day === null ? {} : { day: r.day }), ...(r.source_id === null ? {} : { sourceId: r.source_id }), ...(r.thread === null ? {} : { threadId: r.thread }),
  ...(r.notes === null ? {} : { noteIds: JSON.parse(r.notes) as string[] }), version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
});

/** its conversation only while that is there: one deleted leaves nothing to go back to */
const SELECT = "SELECT todos.*, (SELECT t.id FROM agent_threads t WHERE t.id = todos.thread_id) AS thread FROM todos";

/** 待辦 in SQLite: todos (schema v69 to v72) */
export function createSqliteTodoRepository(db: Database.Database): TodoRepository {
  const all = db.prepare<[], TodoRow>(`${SELECT} ORDER BY created_at ASC, rowid ASC`);
  const open = db.prepare<[], TodoRow>(`${SELECT} WHERE state = 'open' ORDER BY created_at DESC, rowid DESC`);
  const ended = db.prepare<[number], TodoRow>(`${SELECT} WHERE state <> 'open' ORDER BY ended_at DESC, rowid DESC LIMIT ?`);
  const one = db.prepare<[string], TodoRow>(`${SELECT} WHERE id = ?`);
  const insert = db.prepare("INSERT INTO todos (id, text, state, result, ended_at, day, source_id, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const update = db.prepare("UPDATE todos SET text = ?, state = ?, result = ?, ended_at = ?, version = ?, updated_at = ? WHERE id = ?");
  const toAsk = db.prepare<[number, number, number], TodoRow>(`${SELECT}
    WHERE state = 'open' AND created_at <= ? AND (asked_at IS NULL OR asked_at <= ?) ORDER BY COALESCE(asked_at, 0) ASC, created_at ASC, rowid ASC LIMIT ?`);
  const asked = db.prepare("UPDATE todos SET asked_at = ? WHERE id = ?");
  const ofThread = db.prepare<[string], TodoRow>(`${SELECT} WHERE thread_id = ?`);
  const threads = db.prepare<[], { threadId: string; text: string }>("SELECT thread_id AS threadId, text FROM todos WHERE thread_id IS NOT NULL");
  const setThread = db.prepare("UPDATE todos SET thread_id = ? WHERE id = ?");
  const setNotes = db.prepare("UPDATE todos SET notes = ? WHERE id = ?");
  return {
    all: () => all.all().map(toTodo),
    open: () => open.all().map(toTodo),
    ended: (limit) => ended.all(limit).map(toTodo),
    get(id) {
      const row = one.get(id);
      return row && toTodo(row);
    },
    add: (t) => void insert.run(t.id, t.text, t.state, t.result ?? null, t.endedAt ?? null, t.day ?? null, t.sourceId ?? null, t.version, t.createdAt, t.updatedAt),
    save: (t) => void update.run(t.text, t.state, t.result ?? null, t.endedAt ?? null, t.version, t.updatedAt, t.id),
    toAsk: ({ most, addedBy, askedBy }) => toAsk.all(addedBy, askedBy, most).map(toTodo),
    markAsked(ids, now) { for (const id of ids) asked.run(now, id); },
    ofThread(threadId) {
      const row = ofThread.get(threadId);
      return row && toTodo(row);
    },
    threads: () => threads.all(),
    setThread: (id, threadId) => void setThread.run(threadId, id),
    setNotes: (id, noteIds) => void setNotes.run(JSON.stringify(noteIds), id),
  };
}
