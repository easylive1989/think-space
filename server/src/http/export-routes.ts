import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireSession } from "./space-routes";
import { ZipWriter } from "../infrastructure/export/zip-writer";
import type { ExportFiles } from "../application/export";
import { siteOrigin } from "./oauth-routes";

/** a download nobody reads from for this long (paused, or a client that never reads) is let go */
const IDLE_MS = 10 * 60_000;

/** the browser stopped reading (closed the tab, cancelled the download): the export stops with it */
class Cancelled extends Error {}

/**
 * 匯出所有資料: the whole account as one zip, streamed as it is packed. Only the owner signed in in a browser: an API
 * token (or the Claude connector) taking everything at once is what a leaked token must not do. Others: the same 401.
 */
/** the account's files as the export reads them: from disk, else brought back from R2 as the other routes do */
function exportFiles(deps: AppDeps): ExportFiles {
  const { files, services: { videos, books, htmlPages, pdfs }, recoverFile, recoverVideoFile, recoverBookFile, recoverPageFile, recoverPdfFile } = deps;
  return {
    async image(id) {
      return (await files.read(id, "display")) ?? (recoverFile && (await recoverFile(id)) ? await files.read(id, "display") : undefined);
    },
    videoExt: (id) => videos.get(id)?.format,
    async video(id) {
      const video = videos.get(id);
      if (!video) return undefined;
      const there = (await videos.fileSize(video)) !== undefined || (!!recoverVideoFile && (await recoverVideoFile(id)) && (await videos.fileSize(video)) !== undefined);
      return there ? videos.readFile(video) : undefined;
    },
    pageInfo: (id) => (page => page && { title: page.title, bytes: page.bytes })(htmlPages.get(id)),
    async page(id) {
      const page = htmlPages.get(id);
      if (!page) return undefined;
      return (await htmlPages.readFile(page)) ?? (recoverPageFile && (await recoverPageFile(id)) ? await htmlPages.readFile(page) : undefined);
    },
    async pdf(id) {
      const file = pdfs.get(id);
      if (!file) return undefined;
      const there = (await pdfs.fileSize(file)) !== undefined || (!!recoverPdfFile && (await recoverPdfFile(id)) && (await pdfs.fileSize(file)) !== undefined);
      return there ? pdfs.readFile(file) : undefined;
    },
    async ebook(id) {
      const book = books.get(id);
      if (!book) return undefined;
      const there = (await books.fileSize(book)) !== undefined || (!!recoverBookFile && (await recoverBookFile(id)) && (await books.fileSize(book)) !== undefined);
      return there ? books.readFile(book) : undefined;
    },
  };
}

export function exportRoutes(deps: AppDeps) {
  const { services: { exports }, now, config } = deps;
  const routes = new Hono<AppEnv>();
  routes.use("*", requireSession);

  routes.get("/status", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ busy: exports.busy() });
  });

  routes.get("/", (c) => {
    // another account's page (*.thinkspace.page is one site to the browser, so the cookie goes along) must not set
    // an export off, say with an image pointing here: only this site's own pages, or the address typed in
    const from = c.req.header("sec-fetch-site");
    if (from && from !== "same-origin" && from !== "none") return c.json({ error: "bad_origin" }, 403);
    if (exports.busy()) return c.json({ error: "export_busy" }, 409);
    const at = now();
    const headers = {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${exports.fileName(at)}"`,
      "Cache-Control": "no-store",
    };
    // HEAD runs this handler and drops the body unread: nothing is packed for it
    if (c.req.method === "HEAD") return new Response(null, { headers });
    let cancelled = false;
    let wake: (() => void) | undefined;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const resume = () => {
      clearTimeout(idle);
      const w = wake;
      wake = undefined;
      w?.();
    };
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const zip = new ZipWriter({
          // packing waits while the browser reads slower than it is packed
          write: (chunk) => {
            if (cancelled) throw new Cancelled();
            controller.enqueue(chunk);
            if ((controller.desiredSize ?? 1) > 0) return;
            return new Promise<void>((resolve) => {
              wake = resolve;
              idle = setTimeout(() => { cancelled = true; resume(); }, IDLE_MS);
            }).then(() => { if (cancelled) throw new Cancelled(); });
          },
        }, at);
        void exports.write(zip, exportFiles(deps), { at, site: siteOrigin(c, config.cookieSecure) }).then(() => controller.close(), (err: unknown) => {
          if (err instanceof Cancelled) {
            controller.error(err);
            return;
          }
          console.error("export failed", err);
          controller.error(err);
        });
      },
      pull: resume,
      cancel() { cancelled = true; resume(); },
    }, { highWaterMark: 1 << 20, size: (chunk) => chunk.byteLength });
    return new Response(stream, { headers });
  });

  return routes;
}
