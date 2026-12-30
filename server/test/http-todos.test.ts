import { describe, expect, it } from "vitest";
import type { TodoRecord } from "@think/shared";
import { login, makeApp } from "./helpers";

async function setup() {
  const m = makeApp();
  const cookie = await login(m.app);
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = { cookie }) =>
    m.app.request(path, {
      method, headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const add = async (text: string) => {
    const res = await call("POST", "/api/todos", { text });
    expect(res.status).toBe(201);
    m.clock.t += 1000;
    return (await res.json()) as TodoRecord;
  };
  const list = async (query = "") => ((await (await call("GET", `/api/todos${query}`)).json()) as TodoRecord[]);
  return { ...m, call, add, list };
}

describe("待辦", () => {
  it("are added and listed, the newest first", async () => {
    const m = await setup();
    await m.add("第一件");
    await m.add("第二件");
    expect((await m.list()).map((t) => [t.text, t.state, t.version])).toEqual([["第二件", "open", 1], ["第一件", "open", 1]]);
    expect(await m.list("?state=ended")).toEqual([]);
  });

  it("end and come back, the last ended first", async () => {
    const m = await setup();
    const [a, b] = [await m.add("甲"), await m.add("乙")];
    const done = await (await m.call("PATCH", `/api/todos/${a.id}`, { base: 1, state: "done", result: "好了" })).json();
    expect(done).toMatchObject({ state: "done", result: "好了", version: 2 });
    m.clock.t += 1000;
    expect((await m.call("PATCH", `/api/todos/${b.id}`, { base: 1, state: "dropped" })).status).toBe(200);
    expect(await m.list()).toEqual([]);
    expect((await m.list("?state=ended")).map((t) => t.text)).toEqual(["乙", "甲"]);
    const back = await (await m.call("PATCH", `/api/todos/${a.id}`, { base: 2, state: "open" })).json();
    expect(back).toMatchObject({ state: "open", version: 3 });
    expect(back).not.toHaveProperty("endedAt");
    expect((await m.list()).map((t) => t.text)).toEqual(["甲"]);
  });

  it("changes nothing when it was changed since, and answers with what is there", async () => {
    const m = await setup();
    const a = await m.add("甲");
    await m.call("PATCH", `/api/todos/${a.id}`, { base: 1, state: "done" });
    const late = await m.call("PATCH", `/api/todos/${a.id}`, { base: 1, state: "dropped" });
    expect(late.status).toBe(409);
    expect(await late.json()).toMatchObject({ error: "conflict", current: { id: a.id, state: "done", version: 2 } });
    expect((await m.list("?state=ended"))[0]).toMatchObject({ state: "done", version: 2 });
  });

  it("refuses what is not a todo or a change to one", async () => {
    const m = await setup();
    const a = await m.add("甲");
    for (const body of [{}, { text: "" }, { text: " \n " }, { text: "字".repeat(301) }, { text: 1 }]) {
      expect((await m.call("POST", "/api/todos", body)).status, JSON.stringify(body)).toBe(400);
    }
    for (const body of [{}, { base: 1 }, { state: "done" }, { base: 1, state: "later" }, { base: 1, state: "done", result: "字".repeat(301) }]) {
      const res = await m.call("PATCH", `/api/todos/${a.id}`, body);
      expect([res.status, (await res.json()).error], JSON.stringify(body)).toEqual([400, "invalid_body"]);
    }
    const early = await m.call("PATCH", `/api/todos/${a.id}`, { base: 1, result: "還沒做完" });
    expect([early.status, (await early.json()).error]).toEqual([400, "invalid_change"]);
    expect((await m.call("PATCH", "/api/todos/nope", { base: 1, state: "done" })).status).toBe(404);
    expect((await m.call("GET", "/api/todos?state=later")).status).toBe(400);
  });

  it("is the owner's alone, and a read-only token only reads", async () => {
    const m = await setup();
    const a = await m.add("甲");
    expect((await m.call("GET", "/api/todos", undefined, {})).status).toBe(401);
    expect((await m.call("POST", "/api/todos", { text: "x" }, {})).status).toBe(401);
    expect((await m.call("PATCH", `/api/todos/${a.id}`, { base: 1, state: "done" }, {})).status).toBe(401);
    const auth = { authorization: `Bearer ${m.services.apiTokens.create("唯讀", { readOnly: true }).token}` };
    expect((await m.call("GET", "/api/todos", undefined, auth)).status).toBe(200);
    expect((await m.call("PATCH", `/api/todos/${a.id}`, { base: 1, state: "done" }, auth)).status).toBe(403);
    expect((await m.list())).toHaveLength(1);
  });
});
