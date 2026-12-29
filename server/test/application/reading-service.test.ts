import { describe, it, expect, beforeEach } from "vitest";
import { openDb } from "../../src/db/open";
import { createServices, type Services } from "../../src/services";
import { ImportError, type PageClipper, type PageReader, type ReadPage } from "../../src/application/page-reader";

let t: number; let n: number; let db: ReturnType<typeof openDb>; let services: Services;
const links = (from: string) => db.prepare("SELECT to_id FROM element_links WHERE from_id = ? ORDER BY to_id").pluck().all(from);
const indexed = (id: string) => db.prepare("SELECT norm FROM search_docs WHERE element_id = ?").pluck().get(id);
beforeEach(() => {
  t = 1000; n = 0;
  db = openDb(":memory:");
  services = createServices(db, { now: () => t, newId: () => `a${++n}` });
});

describe("ReadingService: where an article came from", () => {
  it("is set and removed without a version, without its #", () => {
    const a = services.reading.createArticle({ title: "筆記", body: "搬來的" });
    t = 2000;
    const set = services.reading.updateArticle(a.id, { sourceUrl: "https://example.com/p#top" });
    expect(set).toMatchObject({ ok: true, article: { sourceUrl: "https://example.com/p", version: 1, updatedAt: 1000 } });
    expect(services.reading.getArticle(a.id)!.sourceUrl).toBe("https://example.com/p");
    services.reading.updateArticle(a.id, { sourceUrl: null });
    expect(services.reading.getArticle(a.id)!.sourceUrl).toBeUndefined();
  });

  it("is refused when another article came from the same address, changing nothing", () => {
    const other = services.reading.createArticle({ title: "原本的", body: "x", sourceUrl: "https://example.com/p" });
    const a = services.reading.createArticle({ title: "筆記", body: "y" });
    expect(() => services.reading.updateArticle(a.id, { sourceUrl: "https://example.com/p#x", folderId: null }))
      .toThrow(expect.objectContaining({ code: "already_saved", elementId: other.id }));
    expect(services.reading.getArticle(a.id)!.sourceUrl).toBeUndefined();
    // its own address again is not a clash
    expect(services.reading.updateArticle(other.id, { sourceUrl: "https://example.com/p" })).toMatchObject({ ok: true });
  });

  it("is saved the way an import finds it, so the address is not saved twice", async () => {
    const a = services.reading.createArticle({ title: "筆記", body: "y" });
    services.reading.updateArticle(a.id, { sourceUrl: "https://example.com/p" });
    expect(await services.reading.importArticle("https://example.com/p#again")).toMatchObject({ existing: true, article: { id: a.id } });
  });
});

describe("ReadingService: an article's audio", () => {
  it("is set and removed without a version", () => {
    const a = services.reading.createArticle({ title: "一集", body: "逐字稿" });
    t = 2000;
    const set = services.reading.updateArticle(a.id, { audioUrl: "https://cdn.example/a.mp3" });
    expect(set).toMatchObject({ ok: true, article: { audioUrl: "https://cdn.example/a.mp3", version: 1, updatedAt: 1000, body: "逐字稿" } });
    expect(services.reading.getArticle(a.id)!.audioUrl).toBe("https://cdn.example/a.mp3");
    services.reading.updateArticle(a.id, { audioUrl: null });
    expect(services.reading.getArticle(a.id)!.audioUrl).toBeUndefined();
  });

  it("survives an edit, which still needs the right version", () => {
    const a = services.reading.createArticle({ title: "一集", body: "舊" });
    services.reading.updateArticle(a.id, { audioUrl: "https://cdn.example/a.mp3" });
    expect(services.reading.updateArticle(a.id, { base: 9, body: "新" })).toMatchObject({ ok: false });
    expect(services.reading.updateArticle(a.id, { base: 1, body: "新" })).toMatchObject({
      ok: true, article: { body: "新", version: 2, audioUrl: "https://cdn.example/a.mp3" },
    });
  });
});

describe("ReadingService: folders", () => {
  it("creates nested folders and lists them by name", () => {
    const top = services.reading.createFolder("讀書");
    const child = services.reading.createFolder("心理學", top.id);
    services.reading.createFolder("工作");
    expect(child).toEqual({ id: "a2", name: "心理學", parentId: "a1", createdAt: 1000, updatedAt: 1000 });
    expect(services.reading.folders().map((f) => f.name)).toEqual(["工作", "心理學", "讀書"]);
  });

  it("refuses a parent that does not exist", () => {
    expect(() => services.reading.createFolder("x", "nope")).toThrow(expect.objectContaining({ code: "folder_not_found" }));
    expect(services.reading.folders()).toEqual([]);
  });

  it("renames and moves, refusing loops", () => {
    const a = services.reading.createFolder("A");
    const b = services.reading.createFolder("B", a.id);
    t = 2000;
    expect(services.reading.updateFolder(a.id, { name: "AA" })).toMatchObject({ name: "AA", updatedAt: 2000 });
    expect(() => services.reading.updateFolder(a.id, { parentId: b.id })).toThrow(expect.objectContaining({ code: "folder_cycle" }));
    expect(services.reading.updateFolder(b.id, { parentId: null })).not.toHaveProperty("parentId");
    expect(services.reading.updateFolder("nope", { name: "x" })).toBeUndefined();
  });

  it("deletes only empty folders", () => {
    const a = services.reading.createFolder("A");
    const b = services.reading.createFolder("B", a.id);
    expect(() => services.reading.deleteFolder(a.id)).toThrow(expect.objectContaining({ code: "folder_not_empty" }));
    const art = services.reading.createArticle({ body: "x", folderId: b.id });
    expect(() => services.reading.deleteFolder(b.id)).toThrow(expect.objectContaining({ code: "folder_not_empty" }));
    services.reading.deleteArticle(art.id);
    expect(services.reading.deleteFolder(b.id)).toBe(true);
    expect(services.reading.deleteFolder(a.id)).toBe(true);
    expect(services.reading.deleteFolder(a.id)).toBe(false);
    expect(services.reading.folders()).toEqual([]);
  });

  it("deletes a folder with its folders and articles, the articles to the trash", () => {
    const a = services.reading.createFolder("A");
    const b = services.reading.createFolder("B", a.id);
    const c = services.reading.createFolder("C", b.id);
    const other = services.reading.createFolder("Other");
    const inA = services.reading.createArticle({ body: "a", folderId: a.id });
    const inC = services.reading.createArticle({ body: "c", folderId: c.id });
    const kept = services.reading.createArticle({ body: "o", folderId: other.id });
    t = 3000;
    expect(services.reading.deleteFolder(a.id, true)).toBe(true);
    expect(services.reading.folders().map((f) => f.id)).toEqual([other.id]);
    expect(services.reading.listArticles().map((x) => x.id)).toEqual([kept.id]);
    expect(services.trash.list().items.map((x) => x.id).sort()).toEqual([inA.id, inC.id].sort());
    expect(services.reading.deleteFolder(a.id, true)).toBe(false);
  });
});

describe("ReadingService: articles", () => {
  it("creates notes, lists them newest first by folder, and reads one with its body", () => {
    const f = services.reading.createFolder("F");
    const a = services.reading.createArticle({ title: "第一篇", body: "內容一" });
    t = 2000;
    const b = services.reading.createArticle({ body: "# 第二篇\n內容二", folderId: f.id });
    expect(b).toMatchObject({ title: "第二篇", folderId: f.id, version: 1 });
    expect(services.reading.listArticles().map((x) => x.id)).toEqual([b.id, a.id]);
    expect(services.reading.listArticles(null).map((x) => x.id)).toEqual([a.id]);
    expect(services.reading.listArticles(f.id).map((x) => x.id)).toEqual([b.id]);
    expect(services.reading.listArticles()[0]).not.toHaveProperty("body");
    expect(services.reading.getArticle(a.id)).toEqual({ ...a });
    expect(() => services.reading.createArticle({ body: "x", folderId: "nope" })).toThrow(expect.objectContaining({ code: "folder_not_found" }));
  });

  it("edits from the stored version and reports a conflict otherwise, writing nothing", () => {
    const a = services.reading.createArticle({ body: "v1" });
    t = 2000;
    const saved = services.reading.updateArticle(a.id, { base: 1, body: "v2" });
    expect(saved).toEqual({ ok: true, article: { ...a, body: "v2", version: 2, updatedAt: 2000 } });
    const f = services.reading.createFolder("F");
    expect(services.reading.updateArticle(a.id, { base: 1, body: "stale", folderId: f.id })).toEqual({ ok: false, conflict: { version: 2 } });
    expect(services.reading.getArticle(a.id)).toMatchObject({ body: "v2", version: 2 });
    expect(services.reading.getArticle(a.id)).not.toHaveProperty("folderId");
    expect(services.reading.updateArticle("nope", { base: 1, body: "x" })).toBeUndefined();
  });

  it("moves between folders without a version check", () => {
    const f = services.reading.createFolder("F");
    const a = services.reading.createArticle({ body: "x" });
    expect(services.reading.updateArticle(a.id, { folderId: f.id })).toMatchObject({ ok: true, article: { folderId: f.id, version: 1 } });
    expect(services.reading.updateArticle(a.id, { folderId: null })).toMatchObject({ ok: true, article: { version: 1 } });
    expect(() => services.reading.updateArticle(a.id, { folderId: "nope" })).toThrow(expect.objectContaining({ code: "folder_not_found" }));
  });

  it("keeps mention links and the search index in step with the body, and drops them on delete", () => {
    const a = services.reading.createArticle({ title: "閱讀心得", body: "提到 [[s9|某個 space]] 與 [[e1|卡]]" });
    expect(links(a.id)).toEqual(["e1", "s9"]);
    expect(indexed(a.id)).toContain("心得");
    services.reading.updateArticle(a.id, { base: 1, body: "只剩 [[e1|卡]]" });
    expect(links(a.id)).toEqual(["e1"]);
    expect(services.reading.deleteArticle(a.id)).toBe(true);
    expect(links(a.id)).toEqual([]);
    expect(indexed(a.id)).toBeUndefined();
    expect(services.reading.getArticle(a.id)).toBeUndefined();
    expect(services.reading.deleteArticle(a.id)).toBe(false);
  });
});

describe("ReadingService: saving a web page", () => {
  const pages: Record<string, ReadPage> = {
    "https://example.com/post": { url: "https://example.com/post", title: "好文章", markdown: "內文 [[a9|x]]\n" },
    "https://example.com/unnamed": { url: "https://example.com/unnamed", title: "", markdown: "內文\n" },
    "https://example.com/old": { url: "https://example.com/post", title: "好文章", markdown: "內文\n" },
  };
  let reads: string[];
  const reader: PageReader = {
    async read(url) {
      reads.push(url);
      const page = pages[url];
      if (!page) throw new ImportError("fetch_failed");
      return page;
    },
  };
  beforeEach(() => {
    reads = [];
    services = createServices(db, { now: () => t, newId: () => `a${++n}`, pageReader: reader });
  });

  it("saves the page as an article in a folder, linked and searchable", async () => {
    const folder = services.reading.createFolder("讀書");
    const saved = await services.reading.importArticle("https://example.com/post#part-2", folder.id);
    expect(saved).toEqual({
      existing: false,
      article: {
        id: "a2", title: "好文章", folderId: "a1", body: "內文 [[a9|x]]\n", sourceUrl: "https://example.com/post",
        version: 1, createdAt: 1000, updatedAt: 1000,
      },
    });
    expect(reads).toEqual(["https://example.com/post"]);
    expect(links("a2")).toEqual(["a9"]);
    expect(indexed("a2")).toContain("好文章");
  });

  it("names a page that names none by its address", async () => {
    expect((await services.reading.importArticle("https://example.com/unnamed")).article.title).toBe("https://example.com/unnamed");
  });

  it("opens the article already saved from the same address, also after a redirect, without fetching again", async () => {
    const first = await services.reading.importArticle("https://example.com/post");
    expect(await services.reading.importArticle("https://example.com/post#x")).toEqual({ existing: true, article: first.article });
    expect(await services.reading.importArticle("https://example.com/old")).toEqual({ existing: true, article: first.article });
    expect(reads).toEqual(["https://example.com/post", "https://example.com/old"]);
    services.reading.deleteArticle(first.article.id);
    expect((await services.reading.importArticle("https://example.com/post")).existing).toBe(false);
  });

  it("refuses a bad address or a missing folder before fetching anything", async () => {
    await expect(services.reading.importArticle("ftp://example.com/x")).rejects.toMatchObject({ code: "invalid_url" });
    await expect(services.reading.importArticle(`https://example.com/${"x".repeat(2000)}`)).rejects.toMatchObject({ code: "invalid_url" });
    await expect(services.reading.importArticle("https://example.com/post", "nope")).rejects.toMatchObject({ code: "folder_not_found" });
    await expect(services.reading.importArticle("https://example.com/gone")).rejects.toMatchObject({ code: "fetch_failed" });
    expect(reads).toEqual(["https://example.com/gone"]);
    expect(services.reading.listArticles()).toEqual([]);
  });

  it("refuses a page longer than an article may be", async () => {
    pages["https://example.com/huge"] = { url: "https://example.com/huge", title: "長", markdown: "字".repeat(1_400_000) };
    await expect(services.reading.importArticle("https://example.com/huge")).rejects.toMatchObject({ code: "too_large" });
    expect(services.reading.listArticles()).toEqual([]);
  });
});

describe("ReadingService: clipping a page the browser has drawn", () => {
  let clips: { url: string; selection: boolean }[];
  const clipper: PageClipper = {
    async clip({ url, html, selection }) {
      clips.push({ url, selection });
      if (!html.trim()) throw new ImportError("no_content");
      if (html === "huge") return { title: "長", markdown: "字".repeat(1_400_000) };
      if (html === "untitled") return { title: "", markdown: "內文\n" };
      return selection ? { title: "", markdown: "選取的一段\n" } : { title: "擷取的標題", markdown: "內文 [[a9|x]]\n" };
    },
  };
  beforeEach(() => {
    clips = [];
    services = createServices(db, { now: () => t, newId: () => `a${++n}`, pageClipper: clipper });
  });
  const clip = (o: { url?: string; title?: string; html?: string; selection?: boolean } = {}) =>
    services.reading.clipArticle({ url: "https://example.com/post#part-2", title: "分頁標題", html: "<p>x</p>", ...o });

  it("saves the page to 未分類 under the address it is known by, linked and searchable", async () => {
    expect(await clip()).toEqual({
      existing: false,
      article: {
        id: "a1", title: "擷取的標題", body: "內文 [[a9|x]]\n", sourceUrl: "https://example.com/post",
        version: 1, createdAt: 1000, updatedAt: 1000,
      },
    });
    expect(clips).toEqual([{ url: "https://example.com/post", selection: false }]);
    expect(links("a1")).toEqual(["a9"]);
    expect(indexed("a1")).toBeTruthy();
  });

  it("names a selection, or a page without a title of its own, after the tab, else its address", async () => {
    expect((await clip({ selection: true })).article).toMatchObject({ title: "分頁標題", body: "選取的一段\n" });
    expect((await clip({ url: "https://example.com/b", html: "untitled" })).article.title).toBe("分頁標題");
    expect((await clip({ url: "https://example.com/c", html: "untitled", title: "  " })).article.title).toBe("https://example.com/c");
  });

  it("opens the article already saved from the address, whichever way it was saved, without clipping again", async () => {
    const first = await clip();
    expect(await clip({ url: "https://example.com/post#x", selection: true })).toEqual({ existing: true, article: first.article });
    expect(clips).toHaveLength(1);
  });

  it("refuses a bad address before clipping, and passes on what the clipping refused", async () => {
    await expect(clip({ url: "chrome://extensions" })).rejects.toMatchObject({ code: "invalid_url" });
    await expect(clip({ url: `https://example.com/${"x".repeat(2000)}` })).rejects.toMatchObject({ code: "invalid_url" });
    expect(clips).toEqual([]);
    await expect(clip({ html: " " })).rejects.toMatchObject({ code: "no_content" });
    await expect(clip({ html: "huge" })).rejects.toMatchObject({ code: "too_large" });
    expect(services.reading.listArticles()).toEqual([]);
  });
});
