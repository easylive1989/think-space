import { describe, it, expect, beforeEach } from "vitest";
import { migrate } from "../../server/src/db/schema";
import { createTrialApp } from "../src/app";
import { fillTemplate, TEMPLATE } from "../src/template";
import type { TrialDatabase } from "../src/sqlite";
import { wasmSqlite, ORIGIN } from "./helpers";

let app: ReturnType<typeof createTrialApp>;
const get = async (path: string) => (await app.request(`${ORIGIN}${path}`)).json();

beforeEach(async () => {
  const db: TrialDatabase = (await wasmSqlite()).open();
  migrate(db as never);
  app = createTrialApp(db);
});

describe("the trial's template: what a first visit finds", () => {
  it("has the welcome board, a reading board, and a note in a folder, linked to each other", async () => {
    await fillTemplate(app);
    const spaces = await get("/api/spaces");
    expect(spaces.map((s: { name: string }) => s.name).sort()).toEqual([TEMPLATE.welcome, TEMPLATE.reading].sort());
    const welcome = spaces.find((s: { name: string }) => s.name === TEMPLATE.welcome);
    const { elements } = await get(`/api/spaces/${welcome.id}/elements`);
    expect(elements.filter((e: { kind: string }) => e.kind === "sticky").length).toBeGreaterThanOrEqual(4);
    expect(elements.some((e: { data: { type: string } }) => e.data.type === "arrow")).toBe(true);

    const folders = await get("/api/folders");
    expect(folders.map((f: { name: string }) => f.name)).toEqual([TEMPLATE.folder]);
    const articles = await get("/api/articles");
    expect(articles).toHaveLength(1);
    expect(articles[0].folderId).toBe(folders[0].id);
    // the note mentions the welcome board, and a card on it mentions the note
    expect(JSON.stringify(await get(`/api/spaces/${welcome.id}/mentioned-by`))).toContain(articles[0].id);
  });

  it("shows what came after the first trial: an article card on the welcome board, a colored quote, the inbox and the card page", async () => {
    await fillTemplate(app);
    const spaces = await get("/api/spaces");
    const welcome = spaces.find((s: { name: string }) => s.name === TEMPLATE.welcome);
    const [article] = await get("/api/articles");
    const { elements } = await get(`/api/spaces/${welcome.id}/elements`);
    const cards = elements.filter((e: { kind: string }) => e.kind === "reading");
    expect(cards.map((e: { data: { customData: unknown } }) => e.data.customData)).toEqual([{ kind: "reading", article: article.id }]);
    // the card is drawn from the article's title and a line of it
    const looked = await get(`/api/elements/lookup?ids=${article.id}`);
    expect(JSON.stringify(looked)).toContain(TEMPLATE.note);
    expect(JSON.stringify(looked)).toContain("excerpt");

    const { body } = await get(`/api/articles/${article.id}`);
    expect(body).toMatch(/^> \[!TIP\]$/m);
    for (const words of ["## 收件匣", "放到文件", "30 天", "## 卡片", "編輯", "刪除", "加到這個白板"]) expect(body).toContain(words);
  });

  it("is found by search, in Chinese", async () => {
    await fillTemplate(app);
    expect(JSON.stringify(await get(`/api/search?q=${encodeURIComponent("損失規避")}`))).toContain("損失規避");
  });
});
