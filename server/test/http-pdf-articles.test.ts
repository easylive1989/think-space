import { describe, it, expect } from "vitest";
import { makeApp, login } from "./helpers";

const MISSING = "00000000-0000-4000-8000-000000000000";
/** enough of a PDF for the server, which only looks at its first bytes */
const pdfBytes = (marker: string) => new TextEncoder().encode(`%PDF-1.7\n% ${marker}\n%%EOF\n`);
const WORDS = ["第一頁：氣候變遷的研究摘要 [[abc|不是提及]]", "第二頁 Results"].join("\f");

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  const upload = (o: { data?: Uint8Array; title?: string; words?: string; folderId?: string; cookie?: string | null } = {}) => {
    const form = new FormData();
    form.set("file", new Blob([(o.data ?? pdfBytes("a")) as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), "論文.pdf");
    if (o.title !== undefined) form.set("title", o.title);
    form.set("words", o.words ?? WORDS);
    if (o.folderId) form.set("folderId", o.folderId);
    const who: Record<string, string> = o.cookie === null ? {} : { cookie: o.cookie ?? cookie };
    return ctx.app.request("/api/pdfs", { method: "POST", headers: who, body: form });
  };
  return { ...ctx, cookie, upload };
}

describe("PDF articles (文件裡上傳 PDF)", () => {
  it("keeps the file and makes an article of its words, found by search but mentioning nothing", async () => {
    const { app, cookie, upload, services } = await setup();
    const folder = services.reading.createFolder("研究");
    const res = await upload({ title: "氣候論文", folderId: folder.id });
    expect(res.status).toBe(201);
    const { article, existing } = await res.json();
    expect(existing).toBe(false);
    expect(article).toMatchObject({ title: "氣候論文", format: "pdf", folderId: folder.id, body: WORDS });
    expect(article.pdfId).toEqual(expect.any(String));

    const file = await app.request(`/api/pdfs/${article.pdfId}`, { headers: { cookie } });
    expect(file.status).toBe(200);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(pdfBytes("a"));
    expect(file.headers.get("content-type")).toBe("application/pdf");
    expect(file.headers.get("content-disposition")).toBe("attachment");
    expect(file.headers.get("x-content-type-options")).toBe("nosniff");
    const part = await app.request(`/api/pdfs/${article.pdfId}`, { headers: { cookie, range: "bytes=0-3" } });
    expect([part.status, await part.text()]).toEqual([206, "%PDF"]);
    const named = await app.request(`/api/pdfs/${article.pdfId}?name=${encodeURIComponent("氣候論文")}`, { headers: { cookie } });
    expect(named.headers.get("content-disposition")).toContain(`filename*=UTF-8''${encodeURIComponent("氣候論文.pdf")}`);
    // a long name whose 200th character is half an emoji
    const cut = await app.request(`/api/pdfs/${article.pdfId}?name=${encodeURIComponent(`${"氣".repeat(199)}😀`)}`, { headers: { cookie } });
    expect([cut.status, cut.headers.get("content-disposition")]).toEqual([200, expect.stringContaining(`${encodeURIComponent("氣")}.pdf`)]);

    const found = await (await app.request(`/api/search?q=${encodeURIComponent("研究摘要")}`, { headers: { cookie } })).json();
    expect(found.articles.map((a: { article: { id: string } }) => a.article.id)).toEqual([article.id]);
    const relations = await (await app.request(`/api/articles/${article.id}/relations`, { headers: { cookie } })).json();
    expect(relations.mentions).toEqual([]);
  });

  it("names a PDF untitled when nothing names it, and goes into 未分類", async () => {
    const { upload } = await setup();
    const { article } = await (await upload({ title: "" })).json();
    expect(article.title).toBe("未命名");
    expect(article.folderId).toBeUndefined();
  });

  it("gives back the article already showing the same PDF, and makes none", async () => {
    const { app, cookie, upload } = await setup();
    const first = (await (await upload({ title: "一" })).json()).article;
    const again = await upload({ title: "二" });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ existing: true, article: { id: first.id, title: "一" } });
    const list = await (await app.request("/api/articles", { headers: { cookie } })).json();
    expect(list.filter((a: { format?: string }) => a.format === "pdf")).toHaveLength(1);
  });

  it("only takes its title as an edit, never new words", async () => {
    const { app, cookie, upload } = await setup();
    const { article } = await (await upload({ title: "舊名" })).json();
    const send = (patch: object) => app.request(`/api/articles/${article.id}`, {
      method: "PATCH", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(patch),
    });
    const words = await send({ base: article.version, body: "改了" });
    expect([words.status, await words.json()]).toEqual([409, { error: "pdf_article" }]);
    const renamed = await send({ base: article.version, title: "新名" });
    expect((await renamed.json()).title).toBe("新名");
  });

  it("remembers where the owner left it, for any device", async () => {
    const { app, cookie, upload, services } = await setup();
    const { article } = await (await upload()).json();
    const put = (id: string, body: object) => app.request(`/api/articles/${id}/place`, {
      method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    expect((await put(article.id, { page: 3, offset: 0.25 })).status).toBe(204);
    expect((await (await app.request(`/api/articles/${article.id}`, { headers: { cookie } })).json()).pdfPlace).toEqual({ page: 3, offset: 0.25 });
    const note = services.reading.createArticle({ title: "筆記", body: "x" });
    expect((await put(note.id, { page: 1 })).status).toBe(404);
    expect((await put(article.id, { page: 0 })).status).toBe(400);
  });

  it("refuses what is not a PDF, a folder that is not there, and visitors; a visitor gets no file at all", async () => {
    const { app, cookie, upload } = await setup();
    const text = await upload({ data: new TextEncoder().encode("hello") });
    expect([text.status, await text.json()]).toEqual([415, { error: "not_pdf" }]);
    expect((await upload({ folderId: "nope" })).status).toBe(400);
    expect((await upload({ cookie: null })).status).toBe(401);
    const { article } = await (await upload()).json();
    const asVisitor = async (id: string) => { const r = await app.request(`/api/pdfs/${id}`); return `${r.status} ${await r.text()}`; };
    expect((await asVisitor(MISSING)).startsWith("404")).toBe(true);
    expect(await asVisitor(article.pdfId)).toBe(await asVisitor(MISSING));
    expect((await app.request(`/api/pdfs/${MISSING}`, { headers: { cookie } })).status).toBe(404);
  });

  it("goes to the trash and back; gone for good, its file goes with it unless another article shows it", async () => {
    const { app, cookie, upload } = await setup();
    const { article } = await (await upload({ title: "要刪的" })).json();
    const del = (path: string) => app.request(path, { method: "DELETE", headers: { cookie } });
    expect((await del(`/api/articles/${article.id}`)).status).toBe(204);
    // in the trash: uploading it again makes a new article (the one in the trash keeps its own)
    const again = await (await upload({ title: "又傳一次" })).json();
    expect(again.existing).toBe(false);
    expect(again.article.pdfId).toBe(article.pdfId);
    expect((await del(`/api/trash/${article.id}`)).status).toBe(200);
    expect((await app.request(`/api/pdfs/${article.pdfId}`, { headers: { cookie } })).status).toBe(200);
    expect((await del(`/api/articles/${again.article.id}`)).status).toBe(204);
    expect((await del(`/api/trash/${again.article.id}`)).status).toBe(200);
    expect((await app.request(`/api/pdfs/${article.pdfId}`, { headers: { cookie } })).status).toBe(404);
  });
});
