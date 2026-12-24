import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync, mkdtempSync, writeFileSync, readFileSync, statSync } from "node:fs";
import { insecureUrl } from "../src/config";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { startTestServer, think, TOKEN } from "./helpers";
import { COMMANDS } from "../src/commands";

let url: string;
let stop: () => Promise<void>;
const files = mkdtempSync(join(tmpdir(), "think-cli-files-"));
const file = (name: string, content: string | Buffer) => { const p = join(files, name); writeFileSync(p, content); return p; };
const auth = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };

beforeAll(async () => {
  const s = await startTestServer();
  url = s.url;
  stop = () => s.server.shutdown();
});
afterAll(async () => { await stop(); });

async function newSpace(name: string) {
  const r = await think(url, ["space", "create", name]);
  expect(r.code, r.stderr).toBe(0);
  return r.json.space.id as string;
}

describe("think", () => {
  it("creates a hidden space; text cards are gone, so it adds none", async () => {
    const r = await think(url, ["space", "create", "讀書筆記"]);
    expect(r.code).toBe(0);
    expect(r.json.space).toMatchObject({ name: "讀書筆記" });
    expect(r.json.space).not.toHaveProperty("isPublic");
    expect(r.json.url).toBe(`${url}/s/${r.json.space.id}`);
    const add = await think(url, ["add", "card", r.json.space.id, "--text", "# 第一章", "--x", "0", "--y", "0"]);
    expect(add.code).toBe(1);
    const plan = JSON.stringify([{ op: "add", type: "card", text: "# 乙", x: 0, y: 0 }]);
    const apply = await think(url, ["apply", r.json.space.id, "-"], { stdin: plan });
    expect(apply.code).toBe(1);
    expect(apply.stderr).toContain("文字卡已經拿掉了");
    expect((await think(url, ["read", r.json.space.id])).json.elements).toEqual([]);
  });

  it("adds sticky notes with colored words, and no rectangle, ellipse or plain text cards", async () => {
    const id = await newSpace("便利貼");
    const add = await think(url, ["add", "sticky", id, "--text", "{{red|股票市場}}表現", "--x", "0", "--y", "0"]);
    expect(add.code, add.stderr).toBe(0);
    await think(url, ["update", id, add.json.ids[0], "--color", "#caffbf"]);
    const filled = (await think(url, ["read", id, "--full"])).json.elements[0];
    expect(filled).toMatchObject({ kind: "sticky", color: "#caffbf", text: "{{red|股票市場}}表現" });
    expect(filled).not.toHaveProperty("shape");
    // --shape is gone: what asks for an ellipse gets a sticky note
    await think(url, ["add", "sticky", id, "--text", "x", "--shape", "ellipse", "--x", "400", "--y", "0"]);
    for (const e of (await think(url, ["read", id, "--full"])).json.elements) expect(e).not.toHaveProperty("shape");
  });

  it("reads a space with positions, frames, arrows and mentions", async () => {
    const id = await newSpace("結構");
    const frame = await think(url, ["add", "frame", id, "--name", "分類甲", "--x", "0", "--y", "0", "--width", "900", "--height", "400"]);
    const a = await think(url, ["add", "sticky", id, "--text", "甲", "--x", "20", "--y", "40", "--frame", frame.json.ids[0]]);
    const b = await think(url, ["add", "sticky", id, "--text", `乙，提到 [[${a.json.ids[0]}|甲]]`, "--x", "500", "--y", "40", "--frame", frame.json.ids[0]]);
    const arrow = await think(url, ["add", "arrow", id, "--from", a.json.ids[0], "--to", b.json.ids[0]]);
    expect(arrow.code, arrow.stderr).toBe(0);
    const read = await think(url, ["read", id]);
    expect(read.json.space.name).toBe("結構");
    expect(read.json.revision).toEqual(expect.any(Number));
    expect(read.json.bounds).toMatchObject({ x: 0, y: 0 });
    const byId = new Map(read.json.elements.map((e: any) => [e.id, e]));
    expect(byId.get(frame.json.ids[0])).toMatchObject({ kind: "frame", text: "分類甲" });
    expect(byId.get(a.json.ids[0])).toMatchObject({ kind: "sticky", frameId: frame.json.ids[0], text: "甲" });
    expect(byId.get(b.json.ids[0])).toMatchObject({ mentions: [a.json.ids[0]] });
    expect(byId.get(arrow.json.ids[0])).toMatchObject({ kind: "arrow", from: a.json.ids[0], to: b.json.ids[0] });
  });

  it("adds an svg as an image with a title", async () => {
    const id = await newSpace("圖");
    const svg = file("flow.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320"><rect width="640" height="320" fill="#fff"/><text x="20" y="160" font-size="40">流程</text></svg>');
    const r = await think(url, ["add", "image", id, "--file", svg, "--title", "流程圖", "--x", "0", "--y", "0"]);
    expect(r.code, r.stderr).toBe(0);
    const img = (await think(url, ["read", id])).json.elements[0];
    expect(img).toMatchObject({ kind: "image", title: "流程圖", width: 640, height: 320 });
    const big = file("big.png", await sharp({ create: { width: 2400, height: 1200, channels: 3, background: "#48c" } }).png().toBuffer());
    await think(url, ["add", "image", id, "--file", big, "--x", "0", "--y", "400"]);
    const sized = (await think(url, ["read", id])).json.elements[1];
    expect(Math.max(sized.width, sized.height)).toBe(800);
  });

  it("embeds a video and a web page, and retitles them", async () => {
    const id = await newSpace("嵌入");
    const v = await think(url, ["add", "embed", id, "--url", "https://youtu.be/dQw4w9WgXcQ", "--title", "作者訪談", "--x", "0", "--y", "0"]);
    expect(v.code, v.stderr).toBe(0);
    const w = await think(url, ["apply", id, "-"], { stdin: JSON.stringify([{ op: "add", type: "embed", url: "https://example.org/review", x: 600, y: 0 }]) });
    expect(w.code, w.stderr).toBe(0);
    const els = (await think(url, ["read", id])).json.elements;
    expect(els[0]).toMatchObject({ kind: "embed", url: "https://youtu.be/dQw4w9WgXcQ", title: "作者訪談", width: 480, height: 320 });
    expect(els[1]).toMatchObject({ kind: "embed", url: "https://example.org/review", title: "", x: 600 });
    const up = await think(url, ["update", id, els[1].id, "--title", "一篇書評"]);
    expect(up.code, up.stderr).toBe(0);
    expect((await think(url, ["read", id])).json.elements[1]).toMatchObject({ title: "一篇書評" });
    const search = await think(url, ["search", "書評"]);
    expect(JSON.stringify(search.json)).toContain(els[1].id);
    const bad = await think(url, ["add", "embed", id, "--url", "javascript:alert(1)", "--x", "0", "--y", "0"]);
    expect(bad.code).not.toBe(0);
    expect(bad.stderr).toContain("http");
  });

  it("binds an arrow between two cards", async () => {
    const id = await newSpace("箭頭");
    const a = await think(url, ["add", "sticky", id, "--text", "甲", "--x", "0", "--y", "0"]);
    const b = await think(url, ["add", "sticky", id, "--text", "乙", "--x", "600", "--y", "0"]);
    const arrow = await think(url, ["add", "arrow", id, "--from", a.json.ids[0], "--to", b.json.ids[0]]);
    const els = (await (await fetch(`${url}/api/spaces/${id}/elements`, { headers: auth })).json()).elements;
    const byId = new Map(els.map((e: any) => [e.id, e.data]));
    const ar = byId.get(arrow.json.ids[0]) as any;
    expect(ar.startBinding.elementId).toBe(a.json.ids[0]);
    expect((byId.get(a.json.ids[0]) as any).boundElements).toEqual([{ id: arrow.json.ids[0], type: "arrow" }]);
    expect((byId.get(b.json.ids[0]) as any).boundElements).toEqual([{ id: arrow.json.ids[0], type: "arrow" }]);
    // moving a card brings the arrow along
    await think(url, ["update", id, b.json.ids[0], "--y", "300"]);
    const moved = (await (await fetch(`${url}/api/spaces/${id}/elements`, { headers: auth })).json()).elements
      .find((e: any) => e.id === arrow.json.ids[0]).data;
    expect(moved.y + moved.points[1][1]).toBeGreaterThan(200);
  });

  it("moves, retitles and deletes elements", async () => {
    const id = await newSpace("改");
    const card = await think(url, ["add", "sticky", id, "--text", "舊", "--x", "0", "--y", "0"]);
    const cid = card.json.ids[0];
    const up = await think(url, ["update", id, cid, "--x", "100", "--text", "新", "--color", "#caffbf"]);
    expect(up.code, up.stderr).toBe(0);
    expect((await think(url, ["read", id])).json.elements[0]).toMatchObject({ x: 100, text: "新", color: "#caffbf" });
    const del = await think(url, ["delete", id, cid]);
    expect(del.code).toBe(0);
    expect((await think(url, ["read", id])).json.elements).toEqual([]);
  });

  it("reports a conflict when the element changed after it was read", async () => {
    const id = await newSpace("衝突");
    const card = await think(url, ["add", "sticky", id, "--text", "原本", "--x", "0", "--y", "0"]);
    const cid = card.json.ids[0];
    // someone else edits the card between the CLI's read and its write
    const racing: typeof fetch = async (input, init) => {
      const res = await fetch(input, init);
      if (String(input).endsWith(`/api/spaces/${id}/elements`) && (!init?.method || init.method === "GET")) {
        const els = (await res.clone().json()).elements;
        const el = els.find((e: any) => e.id === cid);
        await fetch(`${url}/api/spaces/${id}/elements`, {
          method: "PUT", headers: auth,
          body: JSON.stringify({ upserts: [{ id: cid, kind: "sticky", text: "別人改的", data: el.data }], deletes: [], base: { [cid]: el.version } }),
        });
      }
      return res;
    };
    const r = await think(url, ["update", id, cid, "--text", "CLI 改的"], { fetch: racing });
    expect(r.code).toBe(3);
    expect(r.json).toMatchObject({ error: "conflict", conflicts: [{ id: cid }] });
    expect(r.stderr).toContain("think read");
    expect((await think(url, ["read", id])).json.elements[0].text).toBe("別人改的");
  });

  it("adds nothing when one end of a new arrow changed after it was read", async () => {
    const id = await newSpace("半套");
    const a = (await think(url, ["add", "sticky", id, "--text", "甲", "--x", "0", "--y", "0"])).json.ids[0];
    const b = (await think(url, ["add", "sticky", id, "--text", "乙", "--x", "600", "--y", "0"])).json.ids[0];
    const racing: typeof fetch = async (input, init) => {
      const res = await fetch(input, init);
      if (String(input).endsWith(`/api/spaces/${id}/elements`) && (!init?.method || init.method === "GET")) {
        const el = (await res.clone().json()).elements.find((e: any) => e.id === a);
        await fetch(`${url}/api/spaces/${id}/elements`, {
          method: "PUT", headers: auth,
          body: JSON.stringify({ upserts: [{ id: a, kind: "sticky", text: "甲", data: { ...el.data, x: 50 } }], deletes: [], base: { [a]: el.version } }),
        });
      }
      return res;
    };
    const r = await think(url, ["add", "arrow", id, "--from", a, "--to", b], { fetch: racing });
    expect(r.code).toBe(3);
    const els = (await (await fetch(`${url}/api/spaces/${id}/elements`, { headers: auth })).json()).elements;
    expect(els.filter((e: any) => e.data.type === "arrow")).toEqual([]);
    expect(els.find((e: any) => e.id === b).data.boundElements ?? []).toEqual([]);
  });

  it("accepts element ids that start with a dash, as option values and as arguments", async () => {
    const id = await newSpace("破折號");
    const sticky = (eid: string, x: number) => ({
      id: eid, kind: "sticky", text: eid,
      data: { id: eid, type: "embeddable", x, y: 0, width: 200, height: 200, index: x === 0 ? "a0" : "a1", link: `thinkspace://card/${eid}`, customData: { kind: "sticky" } },
    });
    await fetch(`${url}/api/spaces/${id}/elements`, {
      method: "PUT", headers: auth, body: JSON.stringify({ upserts: [sticky("-dashA", 0), sticky("--dashb", 600)], deletes: [], base: { "-dashA": 0, "--dashb": 0 } }),
    });
    const arrow = await think(url, ["add", "arrow", id, "--from", "-dashA", "--to", "--dashb"]);
    expect(arrow.code, arrow.stderr).toBe(0);
    const moved = await think(url, ["update", id, "-dashA", "--x", "40"]);
    expect(moved.code, moved.stderr).toBe(0);
    const del = await think(url, ["delete", id, "--dashb"]);
    expect(del.code, del.stderr).toBe(0);
    const left = (await think(url, ["read", id])).json.elements.map((e: any) => e.id);
    expect(left).toEqual(["-dashA"]);
  });

  it("still reports a mistyped option", async () => {
    const id = await newSpace("打錯");
    const r = await think(url, ["read", id, "--ful"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("--ful");
  });

  it("applies a batch in one save", async () => {
    const id = await newSpace("批次");
    const before = (await think(url, ["read", id])).json.revision;
    const plan = JSON.stringify([
      { op: "add", type: "frame", ref: "f", name: "分類", x: 0, y: 0, width: 900, height: 400 },
      { op: "add", type: "sticky", ref: "a", text: "甲", x: 20, y: 40, frame: "f" },
      { op: "add", type: "sticky", ref: "b", text: "乙", x: 300, y: 40, frame: "f" },
      { op: "add", type: "arrow", from: "a", to: "b" },
    ]);
    const r = await think(url, ["apply", id, "-"], { stdin: plan });
    expect(r.code, r.stderr).toBe(0);
    expect(r.json.ids).toHaveLength(4);
    expect(r.json.revision).toBe(before + 1);
    const els = (await think(url, ["read", id])).json.elements;
    expect(els.filter((e: any) => e.frameId === r.json.ids[0])).toHaveLength(2);
  });

  it("finds a space by name and refuses an ambiguous name", async () => {
    const id = await newSpace("唯一的書");
    expect((await think(url, ["read", "唯一的書"])).json.space.id).toBe(id);
    await newSpace("同名");
    await newSpace("同名");
    const r = await think(url, ["read", "同名"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("同名");
    expect(r.stderr.match(/[A-Za-z0-9-]{36}/g)?.length).toBe(2);
  });

  it("creates, renames and deletes groups, and moves spaces in and out of them", async () => {
    const id = await newSpace("分組的書");
    const g = await think(url, ["group", "create", "投資理財"]);
    expect(g.code, g.stderr).toBe(0);
    expect(g.json.group).toMatchObject({ name: "投資理財" });
    const set = await think(url, ["space", "group", "分組的書", "投資理財"]);
    expect(set.code, set.stderr).toBe(0);
    expect(set.json.space).toMatchObject({ id, groupId: g.json.group.id });
    expect((await think(url, ["spaces"])).json.find((s: any) => s.id === id)).toMatchObject({ groupId: g.json.group.id, group: "投資理財" });
    const renamed = await think(url, ["group", "rename", "投資理財", "理財"]);
    expect(renamed.json.group).toMatchObject({ id: g.json.group.id, name: "理財" });
    expect((await think(url, ["groups"])).json).toContainEqual({ id: g.json.group.id, name: "理財", spaces: 1 });
    const out = await think(url, ["space", "group", id, "--none"]);
    expect(out.json.space.groupId).toBeUndefined();
    expect((await think(url, ["spaces"])).json.find((s: any) => s.id === id).group).toBeNull();
    await think(url, ["space", "group", id, g.json.group.id]);
    const del = await think(url, ["group", "delete", "理財"]);
    expect(del.json).toEqual({ deleted: g.json.group.id, name: "理財" });
    expect((await think(url, ["spaces"])).json.find((s: any) => s.id === id).group).toBeNull();
    const missing = await think(url, ["space", "group", id, "不存在"]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("think groups");
    const neither = await think(url, ["space", "group", id]);
    expect(neither.code).toBe(1);
  });

  it("never prints the token", async () => {
    const who = await think(url, ["whoami"]);
    expect(who.code).toBe(0);
    expect(who.json).toMatchObject({ url, owner: true });
    const cfg = join(mkdtempSync(join(tmpdir(), "think-login-")), "config.json");
    const login = await think(url, ["login", "--url", url, "--token", TOKEN], { env: { THINK_CONFIG: cfg, THINK_TOKEN: "", THINK_URL: "" } });
    expect(login.code, login.stderr).toBe(0);
    expect(statSync(cfg).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(cfg, "utf8"))).toEqual({ url, token: TOKEN });
    for (const r of [who, login]) expect(r.stdout + r.stderr).not.toContain(TOKEN);
  });

  it("refuses a token that is not the owner's, saving nothing", async () => {
    const cfg = join(mkdtempSync(join(tmpdir(), "think-login-")), "config.json");
    const wrong = "w".repeat(40);
    const who = await think(url, ["whoami"], { env: { THINK_TOKEN: wrong } });
    expect(who.code).toBe(1);
    expect(who.stderr).toContain("token 錯誤");
    const login = await think(url, ["login", "--url", url, "--token-stdin"], { stdin: wrong, env: { THINK_CONFIG: cfg, THINK_TOKEN: "", THINK_URL: "" } });
    expect(login.code).toBe(1);
    expect(existsSync(cfg)).toBe(false);
  });

  it("refuses an address that answers but is not a Think Space server, saving nothing", async () => {
    const cfg = join(mkdtempSync(join(tmpdir(), "think-login-")), "config.json");
    const page = (async () => new Response("<html>hello</html>", { status: 200, headers: { "content-type": "text/html" } })) as typeof fetch;
    const login = await think(url, ["login", "--url", url, "--token-stdin"], { stdin: TOKEN, fetch: page, env: { THINK_CONFIG: cfg, THINK_TOKEN: "", THINK_URL: "" } });
    expect(login.code).toBe(1);
    expect(login.stderr).toContain("token 錯誤");
    expect(existsSync(cfg)).toBe(false);
  });

  it("has no address of its own: without one it says how to set it, and sends the token nowhere", async () => {
    let sent = 0;
    const count = (async () => { sent++; return new Response("[]"); }) as typeof fetch;
    for (const command of [["whoami"], ["spaces"]]) {
      const r = await think(url, command, { fetch: count, env: { THINK_URL: "" } });
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("還沒有設定 Think Space 的網址");
      expect(r.stderr).toContain("think login --url");
    }
    expect(sent).toBe(0);
  });

  it("takes the token from standard input, so it stays out of shell history", async () => {
    const cfg = join(mkdtempSync(join(tmpdir(), "think-login-")), "config.json");
    const r = await think(url, ["login", "--url", url, "--token-stdin"], { stdin: `${TOKEN}\n`, env: { THINK_CONFIG: cfg, THINK_TOKEN: "", THINK_URL: "" } });
    expect(r.code, r.stderr).toBe(0);
    expect(JSON.parse(readFileSync(cfg, "utf8"))).toEqual({ url, token: TOKEN });
    expect(r.stdout + r.stderr).not.toContain(TOKEN);
    const both = await think(url, ["login", "--url", url, "--token", TOKEN, "--token-stdin"], { stdin: TOKEN, env: { THINK_CONFIG: cfg } });
    expect(both.code).toBe(1);
  });

  it("refuses to send the token in the clear: http:// only to this machine", async () => {
    const cfg = join(mkdtempSync(join(tmpdir(), "think-login-")), "config.json");
    const env = { THINK_CONFIG: cfg, THINK_TOKEN: "", THINK_URL: "" };
    const remote = await think(url, ["login", "--url", "http://think.example.com", "--token-stdin"], { stdin: TOKEN, env });
    expect(remote.code).toBe(1);
    expect(remote.stderr).toContain("https://");
    expect(existsSync(cfg)).toBe(false);
    const viaEnv = await think(url, ["whoami"], { env: { THINK_URL: "http://think.example.com:8787" } });
    expect(viaEnv.code).toBe(1);
    expect(viaEnv.stderr).toContain("https://");
    for (const local of ["http://localhost:1", "http://127.0.0.1:1", "http://[::1]:1", "http://127.0.0.2:1", "http://host.docker.internal:1", "http://192.168.1.10:8787", "http://10.0.0.5:1", "http://172.20.0.3:1", "http://dev.localhost:1"]) {
      expect(insecureUrl(local), local).toBeUndefined();
    }
    for (const remote of ["http://172.32.0.1", "http://11.0.0.1", "http://localhost.evil.example", "ftp://localhost", "nonsense"]) {
      expect(insecureUrl(remote), remote).toBeDefined();
    }
    expect(insecureUrl("https://think.example.com")).toBeUndefined();
  });

  it("explains a wrong token", async () => {
    const r = await think(url, ["spaces"], { token: "w".repeat(48) });
    // a wrong token reads like a visitor; writing shows the problem
    const w = await think(url, ["space", "create", "x"], { token: "w".repeat(48) });
    expect(w.code).toBe(1);
    expect(w.stderr).toContain("token 錯誤或未設定");
    expect(r.stdout + r.stderr + w.stdout + w.stderr).not.toContain("w".repeat(48));
  });

  it("has help for every command", async () => {
    const top = await think(url, ["--help"]);
    expect(top.code).toBe(0);
    for (const c of COMMANDS) {
      expect(top.stdout).toContain(c.name);
      const h = await think(url, [...c.name.split(" "), "--help"]);
      expect(h.code, c.name).toBe(0);
      expect(h.stdout, c.name).toContain("範例");
    }
  });
});
