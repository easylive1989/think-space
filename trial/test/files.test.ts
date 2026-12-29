import { describe, it, expect, beforeAll, vi } from "vitest";
import { createTrialDb, StaleGeneration, type Saved, type TrialStore } from "../src/trial-db";
import { memoryFiles } from "../src/trial-files";
import { UnreadableImage, type ImageMaker } from "../src/images";
import type { Sqlite } from "../src/sqlite";
import { wasmSqlite, ORIGIN } from "./helpers";

let sqlite: Sqlite;
beforeAll(async () => { sqlite = await wasmSqlite(); });

function memoryStore(): TrialStore {
  let saved: Saved | undefined;
  return {
    load: async () => saved && { bytes: saved.bytes.slice(), generation: saved.generation },
    async save(bytes, generation) {
      if (generation !== (saved?.generation ?? 0)) throw new StaleGeneration();
      saved = { bytes: bytes.slice(), generation: generation + 1 };
      return generation + 1;
    },
    keepPrevious: async () => {},
    async clear() {
      const generation = (saved?.generation ?? 0) + 1;
      saved = { bytes: new Uint8Array(0), generation };
      return generation;
    },
  };
}

/** what the browser would draw: the upload's own bytes as the display file, its first four as the thumbnail */
const fakeMaker: ImageMaker = async (upload) => {
  const bytes = new Uint8Array(await upload.arrayBuffer());
  if (new TextDecoder().decode(bytes).startsWith("not")) throw new UnreadableImage("not an image");
  return { display: bytes, thumb: bytes.slice(0, 4), type: "image/webp", width: 640, height: 480, sha256: "ab".repeat(32) };
};

const req = (path: string, init?: RequestInit) => new Request(`${ORIGIN}${path}`, init);
const upload = (body: string | Uint8Array, type = "image/png") => req("/api/files", { method: "POST", headers: { "content-type": type }, body: body as BodyInit });

describe("the trial's pictures", () => {
  it("keeps an upload apart from the database, and answers it as the site does", async () => {
    const files = memoryFiles();
    const t = createTrialDb({ sqlite, store: memoryStore(), files, images: fakeMaker });
    const res = await t.handle(upload("一張圖的內容"));
    expect(res.status).toBe(201);
    const made = await res.json();
    expect(made).toMatchObject({ width: 640, height: 480 });
    expect(made.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect([...files.map.keys()].sort()).toEqual([`${made.id}.display`, `${made.id}.thumb`]);
    const shown = await t.handle(req(`/api/files/${made.id}/display`));
    expect(shown.status).toBe(200);
    expect(shown.headers.get("content-type")).toBe("image/webp");
    expect(new TextDecoder().decode(await shown.arrayBuffer())).toBe("一張圖的內容");
    expect((await t.handle(req(`/api/files/${made.id}/thumb`))).status).toBe(200);
    expect((await t.handle(req(`/api/files/${made.id}/other`))).status).toBe(404);
    expect((await t.handle(req("/api/files/AAAAAAAAAAAAAAAAAAAAAA/display"))).status).toBe(404);
  });

  it("refuses what is not a picture", async () => {
    const t = createTrialDb({ sqlite, store: memoryStore(), files: memoryFiles(), images: fakeMaker });
    expect((await t.handle(upload("x", "text/plain"))).status).toBe(415);
    expect((await t.handle(upload("not a picture"))).status).toBe(415);
  });

  it("keeps the pictures under their own limit", async () => {
    const files = memoryFiles();
    const t = createTrialDb({ sqlite, store: memoryStore(), files, images: fakeMaker, filesLimitBytes: 30 });
    expect((await t.handle(upload("第一張"))).status).toBe(201);
    const over = await t.handle(upload("第二張比較大的圖"));
    expect(over.status).toBe(413);
    expect(await over.json()).toEqual({ error: "quota_exceeded" });
    expect(files.map.size).toBe(2);
  });

  it("lets go of bytes the database does not know of, and of all of them on 清空重來", async () => {
    const files = memoryFiles();
    const store = memoryStore();
    const t = createTrialDb({ sqlite, store, files, images: fakeMaker });
    const made = await (await t.handle(upload("留著的"))).json();
    await files.put("BBBBBBBBBBBBBBBBBBBBBB.display", { bytes: new Uint8Array(3), type: "image/webp" });
    // the next worker to open the database
    const again = createTrialDb({ sqlite, store, files, images: fakeMaker });
    expect((await again.handle(req(`/api/files/${made.id}/display`))).status).toBe(200);
    expect([...files.map.keys()].sort()).toEqual([`${made.id}.display`, `${made.id}.thumb`]);
    expect((await again.handle(req("/api/trial/reset", { method: "POST" }))).status).toBe(204);
    expect(files.map.size).toBe(0);
  });
});

describe("the trial's books", () => {
  const pdf = new TextEncoder().encode("%PDF-1.4\n" + "一本書的內容".repeat(20));
  async function shelve(t: ReturnType<typeof createTrialDb>) {
    const listed = await (await t.handle(req("/api/listed-books", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "快思慢想" }),
    }))).json();
    const form = new FormData();
    form.set("file", new Blob([pdf], { type: "application/pdf" }), "book.pdf");
    form.set("title", "快思慢想");
    form.set("listedBookId", listed.id);
    return t.handle(req("/api/books", { method: "POST", body: form }));
  }

  it("keeps a book's file beside the pictures, and reads it back by ranges as the site does", async () => {
    const files = memoryFiles();
    const t = createTrialDb({ sqlite, store: memoryStore(), files, images: fakeMaker });
    const res = await shelve(t);
    expect(res.status).toBe(201);
    const { book } = await res.json();
    expect([...files.map.keys()]).toEqual([`book/${book.id}.pdf`]);
    const whole = await t.handle(req(`/api/books/${book.id}/file`));
    expect(whole.status).toBe(200);
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(pdf);
    const part = await t.handle(req(`/api/books/${book.id}/file`, { headers: { range: "bytes=0-7" } }));
    expect(part.status).toBe(206);
    expect(new TextDecoder().decode(await part.arrayBuffer())).toBe("%PDF-1.4");
  });

  it("refuses a book over the files' limit, and lets go of a book's file the database does not know of", async () => {
    const full = createTrialDb({ sqlite, store: memoryStore(), files: memoryFiles(), images: fakeMaker, filesLimitBytes: 30 });
    const over = await shelve(full);
    expect(over.status).toBe(413);
    expect(await over.json()).toEqual({ error: "quota_exceeded" });

    const files = memoryFiles();
    const store = memoryStore();
    const t = createTrialDb({ sqlite, store, files, images: fakeMaker });
    const { book } = await (await shelve(t)).json();
    await files.put("book/stray.epub", { bytes: new Uint8Array(3), type: "application/epub+zip" });
    const again = createTrialDb({ sqlite, store, files, images: fakeMaker });
    expect((await again.handle(req(`/api/books/${book.id}`))).status).toBe(200);
    expect([...files.map.keys()]).toEqual([`book/${book.id}.pdf`]);
  });

  it("lets go of a deleted book's file once thirty days have passed, not before", async () => {
    const files = memoryFiles();
    const store = memoryStore();
    const t = createTrialDb({ sqlite, store, files, images: fakeMaker });
    const { book } = await (await shelve(t)).json();
    expect((await t.handle(req(`/api/books/${book.id}`, { method: "DELETE" }))).status).toBe(204);
    const open = async () => (await createTrialDb({ sqlite, store, files, images: fakeMaker }).handle(req("/api/spaces"))).status;
    expect(await open()).toBe(200);
    expect([...files.map.keys()]).toEqual([`book/${book.id}.pdf`]);
    const days = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31 * 24 * 3600_000);
    expect(await open()).toBe(200);
    days.mockRestore();
    expect([...files.map.keys()]).toEqual([]);
  });
});
