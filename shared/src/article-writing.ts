import type { AssistantImageType } from "./assistant";

/** the files the owner attaches to an AI 生成 message (from 文章 AI, 2026-11-20), and the quick instructions the panel offers */

/**
 * a file the owner attached for the model to read (Task 4): an image (made small by the browser), a PDF as it is, or
 * a text file's words. Only sent along: the server keeps none of them.
 */
export type WriteAttachment =
  | { kind: "image"; name: string; mediaType: AssistantImageType; base64: string }
  | { kind: "pdf"; name: string; base64: string }
  | { kind: "text"; name: string; text: string };
/** at most this many files with one ask */
export const WRITE_MAX_ATTACHMENTS = 5;
/** a PDF, at most */
export const WRITE_PDF_MAX_BYTES = 10_000_000;
/** a text file's words, at most */
export const WRITE_TEXT_FILE_MAX = 100_000;
/** all of an ask's files together, at most (images and PDFs as bytes, text as UTF-8) */
export const WRITE_ATTACH_MAX_BYTES = 20_000_000;
/** an attachment's name, at most */
export const WRITE_ATTACHMENT_NAME_MAX = 200;

/** how many bytes a base64 string stands for */
export function base64Bytes(base64: string): number {
  const pad = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - pad;
}

/** how many bytes an attachment is (what WRITE_ATTACH_MAX_BYTES counts) */
export function attachmentBytes(a: WriteAttachment): number {
  return a.kind === "text" ? new TextEncoder().encode(a.text).length : base64Bytes(a.base64);
}

/** the quick instructions the panel offers for a selection */
export const REWRITE_PRESETS: readonly { label: string; instruction: string }[] = [
  { label: "改寫", instruction: "用不同的說法改寫，意思不變。" },
  { label: "精簡", instruction: "改得更精簡，保留重點。" },
  { label: "擴寫", instruction: "寫得更詳細，補上說明或例子，不要加入不確定的事實。" },
  { label: "修正文法與錯字", instruction: "只修正錯字、文法與標點，其他不改。" },
  { label: "正式語氣", instruction: "改成較正式的書面語氣。" },
  { label: "口語", instruction: "改成輕鬆的口語語氣。" },
];

