import { describe, expect, it } from "vitest";
import { changeTodo, newTodo } from "../../src/domain/todo";
import { DomainError } from "../../src/domain/errors";

const made = () => newTodo("t1", "  把筆記\n 整理成一張圖 ", 100);
const code = (run: () => unknown) => {
  try { run(); } catch (err) { return (err as DomainError).code; }
  return undefined;
};

describe("a todo", () => {
  it("is one line, waiting to be done", () => {
    expect(made()).toEqual({ id: "t1", text: "把筆記 整理成一張圖", state: "open", version: 1, createdAt: 100, updatedAt: 100 });
  });

  it("ends as done or dropped, once, and says when", () => {
    const done = changeTodo(made(), { state: "done", result: " 三張圖\n就夠了 " }, 200);
    expect(done).toMatchObject({ state: "done", endedAt: 200, result: "三張圖 就夠了", version: 2, updatedAt: 200 });
    // a word added later does not change when it ended
    expect(changeTodo(done, { result: "兩張" }, 300)).toMatchObject({ endedAt: 200, result: "兩張", version: 3 });
    expect(changeTodo(done, { state: "dropped" }, 300)).toMatchObject({ state: "dropped", endedAt: 300 });
  });

  it("goes back to what is to be done, and keeps what was written of it", () => {
    const back = changeTodo(changeTodo(made(), { state: "done", result: "好了" }, 200), { state: "open" }, 300);
    expect(back).toEqual({ id: "t1", text: "把筆記 整理成一張圖", state: "open", result: "好了", version: 3, createdAt: 100, updatedAt: 300 });
    expect(changeTodo(back, { state: "done" }, 400).result).toBe("好了");
  });

  it("has a result only once done, and an empty one is none", () => {
    expect(code(() => changeTodo(made(), { result: "早了" }, 200))).toBe("invalid_change");
    expect(code(() => changeTodo(made(), { state: "dropped", result: "不做" }, 200))).toBe("invalid_change");
    expect(changeTodo(changeTodo(made(), { state: "done", result: "好了" }, 200), { result: "  " }, 300)).not.toHaveProperty("result");
  });
});
