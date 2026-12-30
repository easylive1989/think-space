import { describe, expect, it } from "vitest";
import { askedTodosJob, offeredTodosJob, reviewProgress, savedNoteJob, shortDay } from "../src/ask/review";

const jobs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `j${i}`, status: "done" as const, steps: [] }));

describe("和 AI 一起回顧's progress", () => {
  it("counts the question asked now, and about how many of the planned are left", () => {
    expect(reviewProgress([], 4, false)).toEqual({ kind: "none" });
    expect(reviewProgress(jobs(1), 4, false)).toEqual({ kind: "asking", n: 1, left: 3 });
    expect(reviewProgress(jobs(2), 4, false)).toEqual({ kind: "asking", n: 2, left: 2 });
    // past the plan: the last one, none left
    expect(reviewProgress(jobs(6), 4, false)).toEqual({ kind: "asking", n: 4, left: 0 });
    expect(reviewProgress(jobs(2), undefined, false)).toEqual({ kind: "asking", n: 2 });
    expect(reviewProgress(jobs(3), 4, true)).toEqual({ kind: "done" });
  });

  it("counts no question for a message that failed or was stopped", () => {
    const ended = (status: "failed" | "stopped" | "running") => ({ id: status, status, steps: [] });
    expect(reviewProgress([ended("failed")], undefined, false)).toEqual({ kind: "none" });
    expect(reviewProgress([...jobs(1), ended("stopped"), ended("failed")], 4, false)).toEqual({ kind: "asking", n: 1, left: 3 });
    expect(reviewProgress([...jobs(1), ended("running")], 4, false)).toEqual({ kind: "asking", n: 2, left: 2 });
  });

  it("puts the todos asked about under the first message that was answered", () => {
    expect(askedTodosJob([{ id: "f", status: "failed" }, ...jobs(2)])).toBe("j0");
    expect(askedTodosJob([{ id: "r", status: "running" }])).toBeUndefined();
  });

  it("finds the message the todos stand under", () => {
    const offered = (id: string, status: "done" | "running" = "done") => ({ id, status, steps: [{ tool: "propose_todos", summary: "", ok: true }] });
    expect(offeredTodosJob([offered("a"), ...jobs(1)], true)).toBe("a");
    // they stay where they are while another message is answered
    expect(offeredTodosJob([offered("a"), offered("b", "running")], true)).toBe("a");
    expect(offeredTodosJob([offered("a"), offered("b")], true)).toBe("b");
    // its steps were lost: under the last one while they wait, nowhere once answered
    expect(offeredTodosJob(jobs(2), true)).toBe("j1");
    expect(offeredTodosJob(jobs(2), false)).toBeUndefined();
  });

  it("finds the message that saved the note, the newest", () => {
    const saved = (id: string, ok: boolean) => ({ id, steps: [{ tool: "save_review_note", summary: "", ok }] });
    expect(savedNoteJob([...jobs(2), saved("a", true), saved("b", false)])).toBe("a");
    expect(savedNoteJob([saved("a", true), saved("b", true)])).toBe("b");
    expect(savedNoteJob(jobs(2))).toBeUndefined();
  });

  it("says a day short", () => {
    expect(shortDay("2026-12-22")).toBe("12/22");
    expect(shortDay("2027-01-05")).toBe("1/5");
  });
});
