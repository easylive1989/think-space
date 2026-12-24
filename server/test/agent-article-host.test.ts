import { describe, expect, it } from "vitest";
import { makeApp } from "./helpers";
import { createArticleAgentHost } from "../src/application/agent-tools/article-agent";
import type { AgentContext } from "../src/application/agent-job-service";
import type { AgentProposalRecord } from "../src/domain/repositories";
import { createSqliteArticleStores } from "../src/infrastructure/sqlite/article-repository";
import { createSqliteUnitOfWork } from "../src/infrastructure/sqlite/unit-of-work";

type Kept = { base: number; content: unknown; places: number };

function setup(body: string, kept?: (version: number) => Kept) {
  const { services, db } = makeApp();
  const a = services.reading.createArticle({ title: "筆記", body });
  const host = createArticleAgentHost({ uow: createSqliteUnitOfWork(db), articles: createSqliteArticleStores(db).articles, reading: services.reading, mentionable: () => new Set() });
  const recorded: unknown[] = [];
  const state = { pending: kept?.(a.version) as Kept | undefined, outdated: 0, withdrawn: 0 };
  const context: AgentContext = {
    jobId: "j", keys: {}, record: (c) => recorded.push(c),
    proposals: {
      pending: () => state.pending,
      put: (p) => { state.pending = p; },
      outdate: () => { state.outdated++; state.pending = undefined; },
      withdraw: () => { state.withdrawn++; state.pending = undefined; },
    },
  };
  const { tools, preface } = host.prepare(a.id, { text: "x", files: [], cursor: { before: "前面", after: "後面" } }, context);
  const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
  const never = new AbortController().signal;
  const proposal = (): AgentProposalRecord => ({
    id: "p", scope: "article", scopeId: a.id, jobId: "j", status: "pending", createdAt: 1, updatedAt: 1, ...state.pending!,
  });
  return { services, a, host, recorded, preface, state, proposal, run: (name: string, input: unknown) => tool(name).run(input, never) };
}

describe("AI 生成's tools on an article", () => {
  it("proposes its changes and never writes the article; it reads and edits what it proposed so far", async () => {
    const s = setup("第一段。\n\n舊的一句。\n");
    await s.run("read_article", {});
    const first = await s.run("edit_article", { edits: [{ old: "舊的一句。", new: "新的一句。" }] });
    expect(first).toMatchObject({ summary: "提議改文章 1 處" });
    expect(JSON.parse(first.content)).toEqual({ ok: true, proposed: true, places: 1 });
    expect(s.services.reading.readArticle(s.a.id)).toMatchObject({ body: "第一段。\n\n舊的一句。\n", version: s.a.version });
    expect(s.recorded).toEqual([]);
    expect(s.state.pending).toEqual({
      base: s.a.version, places: 1,
      content: { before: { title: "筆記", body: "第一段。\n\n舊的一句。\n" }, after: { title: "筆記", body: "第一段。\n\n新的一句。\n" } },
    });
    // it reads the article with what it proposed, and goes on from there
    expect(JSON.parse((await s.run("read_article", {})).content)).toMatchObject({ body: "第一段。\n\n新的一句。\n", version: s.a.version, proposed: true });
    expect(await s.run("insert_in_article", { text: "加的一段。", after: "新的一句。" })).toMatchObject({ summary: "提議在文章加一段" });
    expect(await s.run("set_article_title", { title: "新標題" })).toMatchObject({ summary: "提議改標題" });
    expect(s.state.pending).toMatchObject({
      base: s.a.version, places: 2,
      content: { before: { title: "筆記", body: "第一段。\n\n舊的一句。\n" }, after: { title: "新標題", body: "第一段。\n\n新的一句。\n\n加的一段。\n" } },
    });
    expect(s.services.reading.readArticle(s.a.id)).toMatchObject({ title: "筆記", body: "第一段。\n\n舊的一句。\n" });
  });

  it("never proposes on an edit made after it read: it is told to read again", async () => {
    const s = setup("甲\n");
    await s.run("read_article", {});
    s.services.reading.updateArticle(s.a.id, { base: s.a.version, body: "甲乙\n" });
    const late = await s.run("edit_article", { edits: [{ old: "甲", new: "丙" }] });
    expect(late).toMatchObject({ isError: true, content: expect.stringContaining("被改過") });
    expect(s.state.pending).toBeUndefined();
    const read = JSON.parse((await s.run("read_article", {})).content);
    expect(read).toMatchObject({ body: "甲乙\n", version: s.a.version + 1 });
    expect(await s.run("edit_article", { edits: [{ old: "乙", new: "丙" }] })).toMatchObject({ summary: "提議改文章 1 處" });
    expect(s.services.reading.readArticle(s.a.id)!.body).toBe("甲乙\n");
    expect(s.state.pending).toMatchObject({ base: s.a.version + 1, content: { before: { body: "甲乙\n" }, after: { body: "甲丙\n" } } });
  });

  it("goes on from a proposal kept before; one made on an older version is outdated and it starts from the article", async () => {
    const kept = setup("甲\n", (version) => ({ base: version, places: 1, content: { before: { title: "筆記", body: "甲\n" }, after: { title: "筆記", body: "甲\n\n乙\n" } } }));
    expect(kept.preface).toContain("還沒套用");
    expect(JSON.parse((await kept.run("read_article", {})).content)).toMatchObject({ body: "甲\n\n乙\n", proposed: true });
    await kept.run("edit_article", { edits: [{ old: "乙", new: "丙" }] });
    expect(kept.state).toMatchObject({ outdated: 0, pending: { content: { before: { body: "甲\n" }, after: { body: "甲\n\n丙\n" } } } });

    const old = setup("甲\n", (version) => ({ base: version - 1, places: 1, content: { before: { title: "筆記", body: "舊\n" }, after: { title: "筆記", body: "舊的提議\n" } } }));
    expect(JSON.parse((await old.run("read_article", {})).content)).toEqual({ id: old.a.id, title: "筆記", version: old.a.version, body: "甲\n" });
    await old.run("edit_article", { edits: [{ old: "甲", new: "丙" }] });
    expect(old.state).toMatchObject({ outdated: 1, pending: { base: old.a.version, content: { before: { body: "甲\n" }, after: { body: "丙\n" } } } });
  });

  it("a proposal that came back to the article as it is, is withdrawn", async () => {
    const s = setup("甲\n");
    await s.run("read_article", {});
    await s.run("edit_article", { edits: [{ old: "甲", new: "乙" }] });
    const back = await s.run("edit_article", { edits: [{ old: "乙", new: "甲" }] });
    expect(JSON.parse(back.content)).toEqual({ ok: true, proposed: false, places: 0 });
    expect(s.state).toMatchObject({ pending: undefined, withdrawn: 1 });
  });

  it("a change the blocks do not show (a hard break's spaces) is proposed all the same", async () => {
    const s = setup("甲\n乙\n");
    await s.run("read_article", {});
    expect(JSON.parse((await s.run("edit_article", { edits: [{ old: "甲\n", new: "甲  \n" }] })).content)).toEqual({ ok: true, proposed: true, places: 1 });
    expect(s.state.pending).toMatchObject({ places: 1, content: { after: { body: "甲  \n乙\n" } } });
  });

  it("applies a proposal as one write that can be undone, and never over a change made after it", async () => {
    const s = setup("甲\n");
    await s.run("read_article", {});
    await s.run("edit_article", { edits: [{ old: "甲", new: "乙" }] });
    await s.run("set_article_title", { title: "新標題" });
    const wrote: unknown[] = [];
    s.host.apply!(s.a.id, s.proposal(), (c) => wrote.push(c));
    expect(s.services.reading.readArticle(s.a.id)).toMatchObject({ title: "新標題", body: "乙\n", version: s.a.version + 1 });
    expect(wrote).toEqual([{ kind: "article", targetId: s.a.id, before: { title: "筆記", body: "甲\n" }, version: s.a.version + 1 }]);
    // the article is another version now: the same proposal is not written again
    expect(() => s.host.apply!(s.a.id, s.proposal(), (c) => wrote.push(c))).toThrowError(expect.objectContaining({ code: "changed_since" }));
    expect(wrote).toHaveLength(1);
  });

  it("reads a long article a part at a time, and says where the cursor is", async () => {
    const lines = Array.from({ length: 3000 }, (_, i) => `第 ${i + 1} 行，一些字一些字一些字。`);
    const s = setup(`${lines.join("\n")}\n`);
    const first = JSON.parse((await s.run("read_article", {})).content);
    expect(first).toMatchObject({ from: 1, lines: 3001 });
    expect(first.body.length).toBeLessThanOrEqual(24_000);
    const next = JSON.parse((await s.run("read_article", { from: first.to + 1 })).content);
    expect(next.from).toBe(first.to + 1);
    expect(next.body.startsWith(`第 ${first.to + 1} 行`)).toBe(true);
    expect(s.preface).toBe("<cursor>\n…前面⟨游標在這裡⟩後面…\n</cursor>");
  });

  it("checks what the model sends", async () => {
    const s = setup("甲\n");
    expect(await s.run("edit_article", { edits: "甲" })).toMatchObject({ isError: true });
    expect(await s.run("set_article_title", { title: " " })).toMatchObject({ isError: true });
    expect(await s.run("insert_in_article", { text: 3 })).toMatchObject({ isError: true });
    expect(s.recorded).toEqual([]);
    expect(s.state.pending).toBeUndefined();
  });
});
