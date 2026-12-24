import type { ArticleRecord } from "@think/shared";
import { api, ApiError } from "../api/client";
import { isQuotaFull } from "../api/quota";
import { fileStem, htmlNamesItself, uploadKind, uploadProblem } from "./doc-upload";
import { t } from "../i18n";

/** what came of one file */
export type UploadOutcome =
  | { file: string; ok: true; article: ArticleRecord; existing?: boolean }
  | { file: string; ok: false; reason: string };

/** an HTML page: read here, posted as an HTML article (the server cleans it: nothing in it runs), named by its file when it names itself nothing */
async function uploadHtml(file: File, folderId: string | null): Promise<ArticleRecord> {
  const html = await file.text();
  return api.createArticle({
    format: "html", body: html,
    ...(htmlNamesItself(html) ? {} : { title: fileStem(file.name) }),
    ...(folderId ? { folderId } : {}),
  });
}

/** a PDF: read here (its words, with pdf.js, loaded for this alone), then sent with its file */
async function uploadPdf(file: File, folderId: string | null): Promise<{ article: ArticleRecord; existing: boolean }> {
  const { uploadPdfArticle } = await import("./pdf-upload");
  return uploadPdfArticle(file, folderId);
}

const reasonOf = (err: unknown): string => {
  if (isQuotaFull(err)) return t("api.full");
  if (err instanceof ApiError) {
    if (err.code === "too_large" || err.code === "payload_too_large" || err.code === "words_too_long") return t("reader.uploadTooLarge");
    if (err.code === "unsupported_pdf" || err.code === "not_pdf") return t("reader.uploadNotPdf");
    if (err.code === "unreadable_pdf") return t("reader.uploadUnreadablePdf");
    if (err.code === "folder_not_found") return t("reader.uploadNoFolder");
  }
  if (err instanceof Error && err.message === "unreadable_pdf") return t("reader.uploadUnreadablePdf");
  if (err instanceof ApiError && err.code === "network") return t("reader.uploadOffline");
  return t("reader.uploadFailed");
};

/** each file in turn (one at a time: a PDF is read here, and a quota is checked per file) */
export async function uploadFiles(files: File[], folderId: string | null, onFile?: (name: string, index: number) => void): Promise<UploadOutcome[]> {
  const outcomes: UploadOutcome[] = [];
  for (const [i, file] of files.entries()) {
    onFile?.(file.name, i);
    const problem = uploadProblem(file);
    if (problem) {
      outcomes.push({
        file: file.name, ok: false,
        reason: problem === "unsupported" ? t("reader.uploadUnsupported") : problem === "empty" ? t("reader.uploadEmpty") : t("reader.uploadTooLarge"),
      });
      continue;
    }
    try {
      if (uploadKind(file) === "html") outcomes.push({ file: file.name, ok: true, article: await uploadHtml(file, folderId) });
      else {
        const { article, existing } = await uploadPdf(file, folderId);
        outcomes.push({ file: file.name, ok: true, article, ...(existing ? { existing } : {}) });
      }
    } catch (err) {
      outcomes.push({ file: file.name, ok: false, reason: reasonOf(err) });
    }
  }
  return outcomes;
}
