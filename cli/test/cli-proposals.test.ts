import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestServer, think, PASSWORD } from "./helpers";

/**
 * Without --yes, what `think` changes of an article or a board that is there is a proposal the owner applies on the
 * site (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 7); what it makes new is made at once.
 */

let url: string;
let stop: () => Promise<void>;
let cookie = "";
beforeAll(async () => {
  const s = await startTestServer();
  url = s.url;
  stop = () => s.server.shutdown();
  const res = await fetch(`${url}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) });
  cookie = res.headers.get("set-cookie")!.split(";")[0]!;
});
afterAll(async () => { await stop(); });

/** as a person runs it: no THINK_YES */
const run = (args: string[], opts: { stdin?: string } = {}) => think(url, args, { ...opts, env: { THINK_YES: "" } });
const owner = async (method: string, path: string) => (await fetch(`${url}${path}`, { method, headers: { cookie } }));
const waiting = async () => ((await (await owner("GET", "/api/proposals")).json()) as { waiting: { id: string; scope: string; scopeId: string; places: number; source?: string }[] }).waiting;

describe("think without --yes", () => {
  it("proposes an article's new words, reads them back as proposed, and writes them once the owner applies", async () => {
    const made = await run(["article", "create", "筆記", "--text", "原本的內容"]);
    expect(made.json.proposed).toBeUndefined();
    const id = made.json.article.id as string;

    const updated = await run(["article", "update", id, "--base", "1", "--text", "CLI 改的內容"]);
    expect(updated.code).toBe(0);
    expect(updated.json).toMatchObject({ proposed: { places: 1, url: `${url}/read/${id}` }, article: { body: "CLI 改的內容", version: 1 } });
    expect(updated.stderr).toContain("還沒有寫入");
    expect(updated.stderr).toContain("--yes");
    // not written; the CLI reads it as proposed
    expect((await (await owner("GET", `/api/articles/${id}`)).json()).body).toBe("原本的內容");
    expect((await run(["article", "read", id])).json.article).toMatchObject({ body: "CLI 改的內容", version: 1 });

    const [p] = await waiting();
    expect(p).toMatchObject({ scope: "article", scopeId: id, places: 1, source: "CLI" });
    expect((await owner("POST", `/api/articles/${id}/ai/proposals/${p!.id}/apply`)).status).toBe(200);
    expect((await (await owner("GET", `/api/articles/${id}`)).json()).body).toBe("CLI 改的內容");
  });

  it("writes at once with --yes, wherever it is put", async () => {
    const id = (await run(["article", "create", "直接", "--text", "一"])).json.article.id as string;
    const updated = await run(["--yes", "article", "update", id, "--base", "1", "--text", "二"]);
    expect(updated.json.proposed).toBeUndefined();
    expect(updated.json.article).toMatchObject({ body: "二", version: 2 });
    expect(updated.stderr).toBe("");
    const again = await run(["article", "update", id, "--base", "2", "--text", "三", "--yes"]);
    expect(again.json.article).toMatchObject({ body: "三", version: 3 });
  });

  it("proposes what it adds to and changes on a board, one proposal for the lot", async () => {
    const space = (await run(["space", "create", "提議的白板"])).json.space;
    expect((await run(["space", "create", "另一個"])).json.proposed).toBeUndefined();
    const added = await run(["add", "sticky", space.id, "--text", "第一張", "--x", "0", "--y", "0"]);
    expect(added.json).toMatchObject({ proposed: { places: 1, url: `${url}/s/${space.id}` } });
    expect(added.stderr).toContain("還沒有寫入");
    expect((await (await owner("GET", `/api/spaces/${space.id}/elements`)).json()).elements).toEqual([]);
    // read as proposed, and changed on from there
    const read = await run(["read", space.id]);
    expect(read.json.elements.map((e: { text: string }) => e.text)).toEqual(["第一張"]);
    const changed = await run(["update", space.id, read.json.elements[0].id, "--text", "改過的第一張"]);
    expect(changed.json.proposed).toMatchObject({ places: 1 });
    expect((await waiting()).filter((p) => p.scopeId === space.id)).toMatchObject([{ places: 1, source: "CLI" }]);

    const [p] = (await waiting()).filter((w) => w.scopeId === space.id);
    expect((await owner("POST", `/api/spaces/${space.id}/ai/proposals/${p!.id}/apply`)).status).toBe(200);
    const live = (await (await owner("GET", `/api/spaces/${space.id}/elements`)).json()).elements as { text: string }[];
    expect(live.map((e) => e.text)).toEqual(["改過的第一張"]);
  });
});
