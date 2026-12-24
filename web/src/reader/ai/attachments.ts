import {
  WRITE_ATTACH_MAX_BYTES, WRITE_ATTACHMENT_NAME_MAX, WRITE_MAX_ATTACHMENTS, WRITE_PDF_MAX_BYTES, WRITE_TEXT_FILE_MAX,
  type WriteAttachment,
} from "@think/shared";
import { shrinkImage } from "../../ai/images";
import { t } from "../../i18n";

/**
 * Files the owner attaches to an AI 生成 message (from 文章 AI's, docs/superpowers/specs/2026-11-20-article-ai-writing-design.md):
 * read here, in the browser, and only sent along with the ask. An image is made small (shrinkImage); a PDF goes as
 * it is; a text file as its words.
 */

/** a file ready to go: what is sent, how many bytes it counts for, and a picture of it (images) */
export interface Attached { attachment: WriteAttachment; bytes: number; preview?: string }
export type ReadResult = { ok: true; file: Attached } | { ok: false; why: string };

const TEXT_NAMES = /\.(md|markdown|txt|csv|tsv|json)$/i;
const MB = 1_000_000;

function readAs<T extends "dataUrl" | "buffer">(blob: Blob, as: T): Promise<T extends "dataUrl" ? string : ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as never);
    reader.onerror = () => reject(reader.error);
    if (as === "dataUrl") reader.readAsDataURL(blob);
    else reader.readAsArrayBuffer(blob);
  });
}

const nameOf = (file: File) => (file.name || t("reader.untitled")).slice(0, WRITE_ATTACHMENT_NAME_MAX);
const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);
const isText = (file: File) => file.type.startsWith("text/") || file.type === "application/json" || TEXT_NAMES.test(file.name);

/** one file, read to be sent; or why it is not taken */
export async function readAttachment(file: File): Promise<ReadResult> {
  const name = nameOf(file);
  if (file.type.startsWith("image/")) {
    try {
      const made = await shrinkImage(file, name);
      return { ok: true, file: { attachment: { kind: "image", name, ...made.image }, bytes: made.blob.size, preview: made.preview } };
    } catch {
      return { ok: false, why: t("reader.cantOpen", { name }) };
    }
  }
  if (isPdf(file)) {
    if (file.size > WRITE_PDF_MAX_BYTES) return { ok: false, why: t("reader.pdfTooBig", { name, mb: WRITE_PDF_MAX_BYTES / MB }) };
    try {
      const head = new Uint8Array(await readAs(file.slice(0, 5), "buffer"));
      if (String.fromCharCode(...head).slice(0, 4) !== "%PDF") return { ok: false, why: t("reader.cantOpen", { name }) };
      const base64 = (await readAs(file, "dataUrl")).replace(/^data:[^,]*,/, "");
      return { ok: true, file: { attachment: { kind: "pdf", name, base64 }, bytes: file.size } };
    } catch {
      return { ok: false, why: t("reader.cantOpen", { name }) };
    }
  }
  if (isText(file)) {
    const tooLong = { ok: false as const, why: t("reader.textTooLong", { name, chars: WRITE_TEXT_FILE_MAX.toLocaleString("en-US") }) };
    // a character is at most four bytes: one bigger than that is too long without reading it
    if (file.size > WRITE_TEXT_FILE_MAX * 4) return tooLong;
    let text: string;
    try {
      text = new TextDecoder().decode(await readAs(file, "buffer"));
    } catch {
      return { ok: false, why: t("reader.cantOpen", { name }) };
    }
    if (text.includes("\u0000")) return { ok: false, why: t("reader.notText", { name }) };
    if (text.length > WRITE_TEXT_FILE_MAX) return tooLong;
    return { ok: true, file: { attachment: { kind: "text", name, text }, bytes: new TextEncoder().encode(text).length } };
  }
  return { ok: false, why: t("reader.cantAttach", { name }) };
}

/**
 * the files after these are added: at most WRITE_MAX_ATTACHMENTS, all of them within WRITE_ATTACH_MAX_BYTES; what
 * was not taken, and why
 */
export async function attachFiles(had: Attached[], adding: Iterable<File>, read: (file: File) => Promise<ReadResult> = readAttachment): Promise<{ files: Attached[]; notices: string[] }> {
  const files = [...had];
  const notices: string[] = [];
  let total = had.reduce((n, f) => n + f.bytes, 0);
  for (const file of adding) {
    if (files.length >= WRITE_MAX_ATTACHMENTS) {
      notices.push(t("reader.tooManyFiles", { n: WRITE_MAX_ATTACHMENTS }));
      break;
    }
    const r = await read(file);
    if (!r.ok) { notices.push(r.why); continue; }
    if (total + r.file.bytes > WRITE_ATTACH_MAX_BYTES) {
      if (r.file.preview) URL.revokeObjectURL(r.file.preview);
      notices.push(t("reader.attachmentsFull", { name: r.file.attachment.name, mb: WRITE_ATTACH_MAX_BYTES / MB }));
      continue;
    }
    total += r.file.bytes;
    files.push(r.file);
  }
  return { files, notices };
}

/** lets go of the pictures of these files */
export function dropPreviews(files: Attached[]) {
  for (const f of files) if (f.preview) URL.revokeObjectURL(f.preview);
}
