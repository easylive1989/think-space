import { createHash } from "node:crypto";
import { fitsArticleBody, type Article } from "../domain/article";
import { checkPdf, type PdfProblem } from "../domain/pdf";
import { DomainError } from "../domain/errors";
import { pdfBody, pdfPages } from "@think/shared";
import type { ByteRange } from "./ebook-files";

/** a PDF article's file (文件裡上傳 PDF): kept as it was uploaded, once per sha256 */
export interface PdfFile { id: string; bytes: number; sha256: string; createdAt: number }

/** the pdf_files table */
export interface PdfFileStore {
  get(id: string): PdfFile | undefined;
  bySha(sha256: string): PdfFile | undefined;
  insert(file: PdfFile): void;
  /** the live article of 文件 showing this file (not one in the trash); undefined when none */
  articleOf(fileId: string): string | undefined;
}

/** where PDFs' files are kept (infrastructure/files/pdf-files on disk); written once, never changed */
export interface PdfFiles {
  save(id: string, data: Uint8Array): Promise<void>;
  /** undefined when the file is not on disk */
  size(id: string): Promise<number | undefined>;
  /** the file, or the range of it; call size first, which says it is there */
  read(id: string, range?: ByteRange): ReadableStream<Uint8Array>;
}

export type PdfErrorCode = PdfProblem | "words_too_long";

export class PdfError extends Error {
  constructor(public code: PdfErrorCode) {
    super(code);
  }
}

/** what the browser read in a PDF and sends with it: its name, and its words page by page (form feeds between) */
export interface PdfUpload { data: Uint8Array; title?: string; words: string; folderId?: string }

export interface PdfService {
  /**
   * a new PDF article in 文件 (folderId absent: 未分類). A PDF already shown by a live article comes back as that
   * article (existing), nothing new made. Throws PdfError before anything is written, DomainError "folder_not_found"
   */
  upload(input: PdfUpload): Promise<{ article: Article; existing: boolean }>;
  get(id: string): PdfFile | undefined;
  fileSize(file: PdfFile): Promise<number | undefined>;
  readFile(file: PdfFile, range?: ByteRange): ReadableStream<Uint8Array>;
}

export function createPdfService(deps: {
  store: PdfFileStore; files: PdfFiles; now: () => number; newId: () => string;
  /** the article (ReadingService.createArticle: its folder checked, it indexed) */
  createArticle(input: { title?: string; body: string; pdf: { id: string }; folderId?: string }): Article;
  getArticle(id: string): Article | undefined;
  folderExists(id: string): boolean;
}): PdfService {
  const { store, files } = deps;
  return {
    async upload({ data, title, words, folderId }) {
      const problem = checkPdf(data);
      if (problem) throw new PdfError(problem);
      const body = pdfBody(pdfPages(words));
      if (!fitsArticleBody(body)) throw new PdfError("words_too_long");
      const sha256 = createHash("sha256").update(data).digest("hex");
      const known = store.bySha(sha256);
      const shown = known && store.articleOf(known.id);
      const existing = shown ? deps.getArticle(shown) : undefined;
      if (existing) return { article: existing, existing: true };
      // the folder before the file: nothing is kept for an upload that is turned away
      if (folderId && !deps.folderExists(folderId)) throw new DomainError("folder_not_found");
      const file: PdfFile = known ?? { id: deps.newId(), bytes: data.length, sha256, createdAt: deps.now() };
      // the file first: a row never points at nothing (one in the trash kept its file: it is written again, the same)
      if ((await files.size(file.id)) === undefined) await files.save(file.id, data);
      if (!known) store.insert(file);
      const article = deps.createArticle({ ...(title ? { title } : {}), body, pdf: { id: file.id }, ...(folderId ? { folderId } : {}) });
      return { article, existing: false };
    },
    get: (id) => store.get(id),
    fileSize: (file) => files.size(file.id),
    readFile: (file, range) => files.read(file.id, range),
  };
}
