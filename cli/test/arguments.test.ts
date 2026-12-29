import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COMMANDS } from "../src/commands";
import { wordsTaken } from "../src/main";
import { startTestServer, think } from "./helpers";

let url: string;
let stop: () => Promise<void>;
beforeAll(async () => {
  const s = await startTestServer();
  url = s.url;
  stop = () => s.server.shutdown();
});
afterAll(async () => { await stop(); });
const spaces = async () => ((await think(url, ["spaces"])).json as { id: string; name: string }[]);

describe("think: what it was not asked for", () => {
  it("refuses words a command has no use for, doing nothing", async () => {
    const two = await think(url, ["space", "create", "讀書", "筆記"]);
    expect([two.code, two.stderr.split("\n")[0]]).toEqual([1, "多出來的參數：筆記（有空白的名稱要用引號包起來）。什麼都沒有做。"]);
    expect(await spaces()).toEqual([]);

    const made = (await think(url, ["space", "create", "讀書"])).json.space.id as string;
    // no such option: never a delete that goes through as if it were not there
    const dry = await think(url, ["space", "delete", made, "--dry-run"]);
    expect([dry.code, dry.stderr]).toEqual([1, expect.stringContaining("--dry-run")]);
    expect((await spaces()).map((s) => s.id)).toEqual([made]);
  });

  it("reads what follows a bare -- as words", async () => {
    const r = await think(url, ["space", "create", "--", "--名稱"]);
    expect(r.json.space.name).toBe("--名稱");
  });

  it("knows from its usage how many words each command takes", () => {
    const taken = (name: string) => wordsTaken(COMMANDS.find((c) => c.name === name)!);
    expect(["spaces", "space create", "space rename", "space group", "article translate", "add arrow", "update", "feed refresh", "highlight add", "apply"].map(taken))
      .toEqual([0, 1, 2, 2, 1, 1, 2, 1, 1, 2]);
    expect([taken("search"), taken("delete")]).toEqual([Infinity, Infinity]);
  });

  it("never hands the terminal a control character out of what the server says", async () => {
    const title = "標題\u001b]0;壞\u0007\u009b2J";
    const answer: typeof fetch = async () => new Response(JSON.stringify([{ id: "x", name: title }]), { headers: { "content-type": "application/json" } });
    const r = await think(url, ["spaces"], { fetch: answer });
    expect(r.stdout + r.stderr).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
    expect(r.stdout).toContain("\\u009b2J");
  });
});
