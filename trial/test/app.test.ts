import { describe, it, expect, beforeEach } from "vitest";
import { migrate } from "../../server/src/db/schema";
import { createTrialApp } from "../src/app";
import type { TrialDatabase } from "../src/sqlite";
import { wasmSqlite, ORIGIN, json, sticky } from "./helpers";

let db: TrialDatabase;
let app: ReturnType<typeof createTrialApp>;
const call = (path: string, init?: RequestInit) => app.request(`${ORIGIN}${path}`, init);

beforeEach(async () => {
  db = (await wasmSqlite()).open();
  migrate(db as never);
  app = createTrialApp(db);
});

describe("the trial's app", () => {
  it("has the visitor as its owner, and says it is the trial", async () => {
    const res = await call("/api/auth/me");
    expect(await res.json()).toEqual({ owner: true, admin: false, trial: true });
  });

  it("runs the core: boards, cards, notes, mentions, search, and the card wall", async () => {
    const space = await (await call("/api/spaces", json("POST", { name: "白板" }))).json();
    const put = await call(`/api/spaces/${space.id}/elements`, json("PUT", { upserts: [sticky("e1234567890abcdefghij", "損失規避：失去的痛苦大於獲得的快樂")], deletes: [] }));
    expect(put.status).toBe(200);
    const note = await (await call("/api/articles", json("POST", { title: "筆記", body: "提到 [[e1234567890abcdefghij|那張]]" }))).json();
    expect((await (await call(`/api/spaces/${space.id}/elements`)).json()).elements).toHaveLength(1);
    expect(JSON.stringify(await (await call(`/api/search?q=${encodeURIComponent("失去的痛苦")}`)).json())).toContain("e1234567890abcdefghij");
    expect(JSON.stringify(await (await call("/api/elements/e1234567890abcdefghij/relations")).json())).toContain(note.id);
    expect(JSON.stringify(await (await call("/api/cards")).json())).toContain("e1234567890abcdefghij");
  });

  it("has 待辦, as the site does", async () => {
    const made = await (await call("/api/todos", json("POST", { text: "畫一張圖" }))).json();
    expect((await call(`/api/todos/${made.id}`, json("PATCH", { base: 1, state: "done" }))).status).toBe(200);
    expect((await call(`/api/todos/${made.id}`, json("PATCH", { base: 1, state: "open" }))).status).toBe(409);
    expect((await (await call("/api/todos?state=ended")).json()).map((t: { text: string }) => t.text)).toEqual(["畫一張圖"]);
  });

  it("keeps the version check: a write from an old version is a conflict", async () => {
    const space = await (await call("/api/spaces", json("POST", { name: "白板" }))).json();
    const first = await (await call(`/api/spaces/${space.id}/elements`, json("PUT", { upserts: [sticky("e1234567890abcdefghij", "一")], deletes: [] }))).json();
    const v = first.versions.e1234567890abcdefghij;
    await call(`/api/spaces/${space.id}/elements`, json("PUT", { upserts: [sticky("e1234567890abcdefghij", "二")], deletes: [], base: { e1234567890abcdefghij: v } }));
    const late = await (await call(`/api/spaces/${space.id}/elements`, json("PUT", { upserts: [sticky("e1234567890abcdefghij", "三")], deletes: [], base: { e1234567890abcdefghij: v } }))).json();
    expect(late.conflicts).toHaveLength(1);
  });

  it("answers what the trial does not have with the same 404", async () => {
    const space = await (await call("/api/spaces", json("POST", { name: "白板" }))).json();
    const note = await (await call("/api/articles", json("POST", { title: "筆記", body: "字" }))).json();
    for (const [path, init] of [
      ["/api/articles/import", json("POST", { url: "https://example.com" })],
      ["/api/articles/clip", json("POST", { url: "https://example.com", html: "<p>x</p>" })],
      ["/api/articles", json("POST", { title: "新聞", body: "<p>x</p>", format: "html" })],
      [`/api/articles/${note.id}/translate`, json("POST")],
      [`/api/articles/${note.id}/translation`, {}],
      [`/api/articles/${note.id}/transcribe`, json("POST")],
      [`/api/articles/${note.id}/ai`, json("POST", { text: "改", files: [] })],
      ["/api/settings/agent", {}],
      ["/api/settings/image", {}],
      [`/api/spaces/${space.id}/ai`, json("POST", { text: "畫" })],
      ["/api/files", json("POST")],
      ["/api/books", {}],
      ["/api/listed-books", {}],
      ["/api/videos/x", {}],
      ["/api/feeds", json("POST", { url: "https://example.com/feed" })],
      ["/api/feeds/opml", json("POST", { xml: "<opml/>" })],
      ["/api/feeds/refresh", json("POST")],
      ["/api/feeds/x", json("PATCH", { url: "https://example.com/feed" })],
      ["/api/feeds/x", json("DELETE")],
      ["/api/feeds/x/refresh", json("POST")],
      ["/api/feed-groups", json("POST", { name: "組" })],
      ["/api/inbox/x/clip", json("POST", { html: "<p>x</p>" })],
      ["/api/inbox/articles", json("POST", { body: "x" })],
      ["/api/settings/ai", {}],
      ["/api/settings/backup", {}],
      ["/api/tokens", {}],
      ["/api/admin/accounts", {}],
      ["/api/auth/login", json("POST", { password: "x" })],
      ["/api/public/articles", {}],
      ["/mcp", json("POST", {})],
      // spelled with %-escapes, as the router decodes them
      ["/api/articles/%69mport", json("POST", { url: "https://example.com" })],
      [`/api/articles/${note.id}/%74ranslate`, json("POST")],
      [`/api/articles/${note.id}/%74ranslation`, {}],
    ] as const) {
      const res = await call(path, init);
      expect(res.status, path).toBe(404);
      expect(await res.json(), path).toEqual({ error: "not_found" });
    }
    expect((await (await call("/api/articles")).json()).map((a: { title: string }) => a.title)).toEqual(["筆記"]);
  });

  it("exports everything as one zip (匯出所有資料), as the site does", async () => {
    await call("/api/articles", json("POST", { title: "要匯出的筆記", body: "內文" }));
    expect(await (await call("/api/export/status")).json()).toEqual({ busy: false });
    const res = await call("/api/export");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename=".+\.zip"$/);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(new TextDecoder().decode(bytes)).toContain("要匯出的筆記.md");
  });

  it("refuses a write another site's page sends", async () => {
    const res = await call("/api/spaces", json("POST", { name: "別的網站塞的" }, { origin: "https://evil.example" }));
    expect(res.status).toBe(403);
    expect((await call("/api/spaces", json("POST", { name: "自己的" }, { origin: ORIGIN }))).status).toBe(201);
    expect((await (await call("/api/spaces")).json()).map((s: { name: string }) => s.name)).toEqual(["自己的"]);
  });

  it("says nosniff on every answer", async () => {
    for (const path of ["/api/spaces", "/api/nothing", "/api/auth/me"]) expect((await call(path)).headers.get("x-content-type-options")).toBe("nosniff");
  });
});
