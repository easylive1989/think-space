import { createHash } from "node:crypto";
import { checkHtmlPage, htmlPageTitle, type HtmlPageProblem } from "../domain/html-page";

/** 互動頁 (docs/superpowers/specs/2026-11-21-interactive-pages-design.md) */
export interface HtmlPage { id: string; title: string; bytes: number; sha256: string; createdAt: number }

/** the html_pages table */
export interface HtmlPageStore {
  get(id: string): HtmlPage | undefined;
  bySha(sha256: string): HtmlPage | undefined;
  insert(page: HtmlPage): void;
}

/** where pages' files are kept (infrastructure/files/html-page-files on disk); written once, never changed */
export interface HtmlPageFiles {
  save(id: string, data: Uint8Array): Promise<void>;
  /** undefined when the file is not on disk */
  read(id: string): Promise<Uint8Array | undefined>;
}

export class HtmlPageError extends Error {
  constructor(public code: HtmlPageProblem) {
    super(code);
  }
}

/** the owner uploads pages (the CLI, the Claude connector) and sees them; nobody else does */
export interface HtmlPageService {
  /** the same file uploaded before comes back as that page (its name kept); throws HtmlPageError before anything is written */
  upload(data: Uint8Array, title?: string): Promise<{ page: HtmlPage; existing: boolean }>;
  get(id: string): HtmlPage | undefined;
  readFile(page: HtmlPage): Promise<Uint8Array | undefined>;
}

export function createHtmlPageService(deps: { store: HtmlPageStore; files: HtmlPageFiles; now: () => number; newId: () => string }): HtmlPageService {
  const { store, files } = deps;
  return {
    async upload(data, title) {
      const problem = checkHtmlPage(data);
      if (problem) throw new HtmlPageError(problem);
      const sha256 = createHash("sha256").update(data).digest("hex");
      const known = store.bySha(sha256);
      if (known && (await files.read(known.id))?.length === known.bytes) return { page: known, existing: true };
      const page: HtmlPage = known ?? { id: deps.newId(), title: htmlPageTitle(data, title), bytes: data.length, sha256, createdAt: deps.now() };
      // the file first: a row never points at nothing
      await files.save(page.id, data);
      if (!known) store.insert(page);
      return { page, existing: false };
    },
    get: (id) => store.get(id),
    readFile: (page) => files.read(page.id),
  };
}
