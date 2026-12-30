import type Database from "better-sqlite3";
import type { TodoState } from "@think/shared";
import type { TodoRepository } from "../../domain/repositories";
import type { Todo } from "../../domain/todo";

interface TodoRow {
  id: string; text: string; state: TodoState; result: string | null; ended_at: number | null;
  version: number; created_at: number; updated_at: number;
}
const toTodo = (r: TodoRow): Todo => ({
  id: r.id, text: r.text, state: r.state, ...(r.result === null ? {} : { result: r.result }), ...(r.ended_at === null ? {} : { endedAt: r.ended_at }),
  version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
});

/** 待辦 in SQLite: todos (schema v69) */
export function createSqliteTodoRepository(db: Database.Database): TodoRepository {
  const all = db.prepare<[], TodoRow>("SELECT * FROM todos ORDER BY created_at ASC, rowid ASC");
  const open = db.prepare<[], TodoRow>("SELECT * FROM todos WHERE state = 'open' ORDER BY created_at DESC, rowid DESC");
  const ended = db.prepare<[number], TodoRow>("SELECT * FROM todos WHERE state <> 'open' ORDER BY ended_at DESC, rowid DESC LIMIT ?");
  const one = db.prepare<[string], TodoRow>("SELECT * FROM todos WHERE id = ?");
  const insert = db.prepare("INSERT INTO todos (id, text, state, result, ended_at, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const update = db.prepare("UPDATE todos SET text = ?, state = ?, result = ?, ended_at = ?, version = ?, updated_at = ? WHERE id = ?");
  return {
    all: () => all.all().map(toTodo),
    open: () => open.all().map(toTodo),
    ended: (limit) => ended.all(limit).map(toTodo),
    get(id) {
      const row = one.get(id);
      return row && toTodo(row);
    },
    add: (t) => void insert.run(t.id, t.text, t.state, t.result ?? null, t.endedAt ?? null, t.version, t.createdAt, t.updatedAt),
    save: (t) => void update.run(t.text, t.state, t.result ?? null, t.endedAt ?? null, t.version, t.updatedAt, t.id),
  };
}
