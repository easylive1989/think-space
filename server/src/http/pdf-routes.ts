import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { withinQuota } from "./quota";
import { DomainError } from "../domain/errors";
import { PdfError } from "../application/pdf-service";
import { parseRange } from "./range";
import { pdfUploadFields, pdfUploadLimit } from "./validation";

const notFound = { error: "not_found" } as const;

/** a file field of a form, as bytes; undefined when the field is missing or not a file */
async function fileField(value: unknown): Promise<Uint8Array | undefined> {
  if (typeof value !== "object" || value === null || typeof (value as Blob).arrayBuffer !== "function") return undefined;
  return new Uint8Array(await (value as Blob).arrayBuffer());
}

/**
 * 文件裡上傳 PDF (2026-12-05, docs/superpowers/specs/2026-12-05-docs-upload-design.md): a PDF uploaded to 文件 is an
 * article whose file is kept here. The owner uploads and reads them; to anyone else every file answers exactly like
 * one that does not exist (404), and an upload is the same 401 as any owner's API.
 */
export function pdfRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();

  // multipart/form-data: file, and what the browser read in it: title (its own, else its file's name) and words (form
  // feeds between pages); folderId, the folder it goes into (none: 未分類)
  routes.post("/", requireOwner, withinQuota(deps), pdfUploadLimit, async (c) => {
    let form: Record<string, unknown>;
    try {
      if (!(c.req.header("content-type") ?? "").startsWith("multipart/form-data")) return c.json({ error: "invalid_body" }, 400);
      form = await c.req.parseBody();
    } catch {
      return c.json({ error: "invalid_body" }, 400);
    }
    const data = await fileField(form.file);
    const fields = pdfUploadFields.safeParse({ title: form.title, words: form.words, folderId: form.folderId || undefined });
    if (!data || !fields.success) return c.json({ error: "invalid_body" }, 400);
    try {
      const { article, existing } = await deps.services.pdfs.upload({ data, ...fields.data });
      return c.json({ article, existing }, existing ? 200 : 201);
    } catch (err) {
      if (err instanceof PdfError) {
        if (err.code === "not_pdf") return c.json({ error: "not_pdf" }, 415);
        return c.json({ error: err.code === "too_large" ? "payload_too_large" : err.code }, 413);
      }
      if (err instanceof DomainError && err.code === "folder_not_found") return c.json({ error: "folder_not_found" }, 400);
      throw err;
    }
  });

  /**
   * The file: never changed, so it is cached for good (its sha256 is the ETag) and pdf.js may ask for ranges. Sent as
   * a download with nosniff (?name= its name), so opening the address never shows it on the site's origin. A file
   * missing from disk is fetched again from R2, when R2 is set up.
   */
  routes.get("/:id", async (c) => {
    const { pdfs } = deps.services;
    const file = pdfs.get(c.req.param("id"));
    if (!file || !c.get("owner")) return c.json(notFound, 404);
    let size = await pdfs.fileSize(file);
    const { recoverPdfFile } = deps;
    if (size === undefined && recoverPdfFile && (await recoverPdfFile(file.id))) size = await pdfs.fileSize(file);
    if (size === undefined) return c.json(notFound, 404);

    const name = (c.req.query("name") ?? "").replace(/[\u0000-\u001f\u007f"\\/]/g, "").trim().slice(0, 200).replace(/\p{Cs}/gu, "");
    const etag = `"${file.sha256}"`;
    const headers: Record<string, string> = {
      "Cache-Control": "private, max-age=31536000, immutable",
      ETag: etag,
      "Accept-Ranges": "bytes",
      "Content-Disposition": name ? `attachment; filename="document.pdf"; filename*=UTF-8''${encodeURIComponent(name.endsWith(".pdf") ? name : `${name}.pdf`)}` : "attachment",
      "X-Content-Type-Options": "nosniff",
    };
    if (c.req.header("if-none-match") === etag) return c.body(null, 304, headers);
    const ifRange = c.req.header("if-range");
    const range = !ifRange || ifRange === etag ? parseRange(c.req.header("range"), size) : undefined;
    if (range === "unsatisfiable") return c.body(null, 416, { ...headers, "Content-Range": `bytes */${size}` });
    const body = pdfs.readFile(file, range);
    const type = { "Content-Type": "application/pdf" };
    if (!range) return c.body(body, 200, { ...headers, ...type, "Content-Length": String(size) });
    return c.body(body, 206, {
      ...headers, ...type, "Content-Length": String(range.end - range.start + 1), "Content-Range": `bytes ${range.start}-${range.end}/${size}`,
    });
  });

  return routes;
}
