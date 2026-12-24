import { Hono, type Context } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { withinQuota } from "./quota";
import { DomainError } from "../domain/errors";
import { EbookError } from "../application/ebook-files";
import { parseRange } from "./range";
import { BookTextError } from "../application/book-texts";
import { findInBook, readBook } from "../application/book-reading";
import { BOOK_FIND_MAX, BOOK_READ_DEFAULT } from "../domain/book-text";
import {
  bookTextQuery, ebookProgressBody, bookUploadFields, bookUploadLimit, coverBodyLimit, parseBody, editEbookBody, smallBodyLimit,
} from "./validation";

const notFound = { error: "not_found" } as const;

/** a book's words that cannot be given, as HTTP; anything else is rethrown */
export function bookTextRefusal(c: Context, err: unknown) {
  if (err instanceof DomainError && err.code === "doc_not_found") return c.json(notFound, 404);
  if (err instanceof DomainError && err.code === "no_book_file") return c.json({ error: "no_book_file" }, 404);
  if (err instanceof BookTextError) return c.json({ error: err.code }, err.code === "busy" ? 503 : 422);
  throw err;
}

/** a refused upload or rule as HTTP; anything else is rethrown */
function refusal(err: unknown) {
  if (err instanceof EbookError) {
    if (err.code === "too_large") return { body: { error: "payload_too_large" }, status: 413 as const };
    return { body: { error: err.code }, status: 415 as const };
  }
  if (err instanceof DomainError && err.code === "locator_mismatch") return { body: { error: "invalid_body" }, status: 400 as const };
  throw err;
}

/** a file field of a form, as bytes; undefined when the field is missing or not a file */
async function fileField(value: unknown): Promise<Uint8Array | undefined> {
  if (typeof value !== "object" || value === null || typeof (value as Blob).arrayBuffer !== "function") return undefined;
  return new Uint8Array(await (value as Blob).arrayBuffer());
}

/**
 * The 書庫: books and their files, the owner's alone, so everyone else gets the same 401 whatever exists. Nothing
 * here parses a book: the browser reads it (title, author, cover) and the server only checks its first bytes.
 */
export function ebookRoutes(deps: AppDeps) {
  const { services: { books, listedBooks, bookReading }, relations } = deps;
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  routes.get("/", (c) => c.json(books.list()));

  // multipart/form-data: file, and what the browser read in it: title, author, cover (an image it drew); and
  // listedBookId, the book's info it is for (an e-book is never on the shelf alone)
  routes.post("/", withinQuota(deps), bookUploadLimit, async (c) => {
    let form: Record<string, unknown>;
    try {
      if (!(c.req.header("content-type") ?? "").startsWith("multipart/form-data")) return c.json({ error: "invalid_body" }, 400);
      form = await c.req.parseBody();
    } catch {
      return c.json({ error: "invalid_body" }, 400);
    }
    const data = await fileField(form.file);
    const fields = bookUploadFields.safeParse({ title: form.title, author: form.author, listedBookId: form.listedBookId });
    if (!data || !fields.success) return c.json({ error: "invalid_body" }, 400);
    const { listedBookId, ...read } = fields.data;
    try {
      const result = await listedBooks.uploadEbook(listedBookId, { data, ...read, ...(form.cover ? { cover: await fileField(form.cover) } : {}) });
      if (!result) return c.json({ error: "no_such_listed_book" }, 400);
      if (!result.ok) return c.json(result.error === "book_linked" ? { error: result.error, listedBook: result.listedBook } : { error: result.error }, 409);
      return c.json({ existing: result.existing, book: result.book, listed: result.listed }, result.existing ? 200 : 201);
    } catch (err) {
      const r = refusal(err);
      return c.json(r.body, r.status);
    }
  });

  routes.get("/:id", (c) => {
    const book = books.get(c.req.param("id"));
    if (!book) return c.json(notFound, 404);
    return c.json(book);
  });

  routes.get("/:id/relations", (c) => {
    const found = relations.ebookRelations(c.req.param("id"));
    return found ? c.json(found) : c.json(notFound, 404);
  });

  routes.patch("/:id", smallBodyLimit, async (c) => {
    const body = await parseBody(c, editEbookBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    const { base, ...edit } = body;
    const result = books.edit(c.req.param("id"), edit, base);
    if (!result) return c.json(notFound, 404);
    return result.ok ? c.json(result.book) : c.json({ error: "conflict", version: result.conflict.version }, 409);
  });

  routes.delete("/:id", (c) => (books.delete(c.req.param("id")) ? c.body(null, 204) : c.json(notFound, 404)));

  routes.put("/:id/progress", smallBodyLimit, async (c) => {
    const body = await parseBody(c, ebookProgressBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      return books.recordProgress(c.req.param("id"), body) ? c.body(null, 204) : c.json(notFound, 404);
    } catch (err) {
      const r = refusal(err);
      return c.json(r.body, r.status);
    }
  });

  // the image itself, like an upload to /api/files
  routes.put("/:id/cover", withinQuota(deps), coverBodyLimit, async (c) => {
    if (!(c.req.header("content-type") ?? "").startsWith("image/")) return c.json({ error: "unsupported_image" }, 415);
    try {
      const book = await books.setCover(c.req.param("id"), new Uint8Array(await c.req.arrayBuffer()));
      return book ? c.json(book) : c.json(notFound, 404);
    } catch (err) {
      const r = refusal(err);
      return c.json(r.body, r.status);
    }
  });

  routes.get("/:id/file", (c) => serveFile(c, deps, c.req.param("id")));

  // a book's words, for the CLI (docs/superpowers/specs/2026-12-05-books-highlights-cli-mcp-design.md): ?from= a page
  // or chapter (1-based), ?at= characters into it, ?max= characters; or ?find= words, and where they are
  routes.get("/:id/text", async (c) => {
    const q = bookTextQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: "invalid_body" }, 400);
    try {
      const { book, text } = await bookReading.text(c.req.param("id"));
      if (q.data.find !== undefined) return c.json(findInBook(book, text, q.data.find, BOOK_FIND_MAX));
      return c.json(readBook(book, text, { from: q.data.from, at: q.data.at, max: q.data.max ?? BOOK_READ_DEFAULT }));
    } catch (err) {
      return bookTextRefusal(c, err);
    }
  });

  return routes;
}

/**
 * A book's file: never changed once uploaded, so it is cached for good (its sha256 is the ETag) and pdf.js can ask
 * for just the ranges it needs. Sent as a download with nosniff, so opening the address never has the browser show
 * the file on the site's origin. A file missing from disk is fetched again from R2, when R2 is set up.
 */
async function serveFile(c: Context<AppEnv>, deps: AppDeps, id: string) {
  const { books } = deps.services;
  const book = books.get(id);
  if (!book) return c.json(notFound, 404);
  let size = await books.fileSize(book);
  const { recoverBookFile } = deps;
  if (size === undefined && recoverBookFile && (await recoverBookFile(book.id))) size = await books.fileSize(book);
  if (size === undefined) return c.json(notFound, 404);

  const etag = `"${book.sha256}"`;
  const headers: Record<string, string> = {
    "Cache-Control": "private, max-age=31536000, immutable",
    ETag: etag,
    "Accept-Ranges": "bytes",
    "Content-Disposition": "attachment",
    "X-Content-Type-Options": "nosniff",
  };
  if (c.req.header("if-none-match") === etag) return c.body(null, 304, headers);

  // a range of another version of the file (If-Range names a different one) is not a range of this one
  const ifRange = c.req.header("if-range");
  const range = !ifRange || ifRange === etag ? parseRange(c.req.header("range"), size) : undefined;
  if (range === "unsatisfiable") return c.body(null, 416, { ...headers, "Content-Range": `bytes */${size}` });
  const body = books.readFile(book, range);
  const type = { "Content-Type": "application/octet-stream" };
  if (!range) return c.body(body, 200, { ...headers, ...type, "Content-Length": String(size) });
  return c.body(body, 206, {
    ...headers, ...type, "Content-Length": String(range.end - range.start + 1), "Content-Range": `bytes ${range.start}-${range.end}/${size}`,
  });
}
