import { isQuotaFull } from "../api/quota";
import type { Editor } from "@tiptap/core";

/** where an uploaded image is shown from; the markdown keeps this path, so it works on any host of the site */
const fileImageSrc = (id: string) => `/api/files/${id}/display`;
/** where an uploaded video plays from (cards/markdown's isVideoSrc shows it as a player) */
const videoSrc = (id: string) => `/api/videos/${id}`;

const isVideo = (f: File) => f.type.startsWith("video/");

/** the images and videos among pasted, dropped or chosen files, in their order */
export function imagesOf(files: Iterable<File> | ArrayLike<File> | null | undefined): File[] {
  return files ? Array.from(files as ArrayLike<File>).filter((f) => f.type.startsWith("image/") || isVideo(f)) : [];
}

export interface MediaUpload {
  image(file: File): Promise<{ id: string }>;
  video(file: File): Promise<{ id: string }>;
}

/**
 * Uploads the images and videos one after another and puts each where it was dropped or pasted (`at`; the selection
 * when absent), the next one after the last. That place follows what is typed or deleted while an upload runs. A
 * failed upload is skipped and counted; the others still go in. Once the editor has closed, what is uploaded is handed
 * to `closed` instead (TipTap destroys an editor a little after its page is gone, so the page says when it is).
 */
export async function insertImages(
  editor: Editor, files: File[], upload: MediaUpload | ((file: File) => Promise<{ id: string }>), at?: number,
  closed?: { is(): boolean; put(src: string): void },
): Promise<{ inserted: number; failed: number; full: boolean }> {
  const send: MediaUpload = typeof upload === "function" ? { image: upload, video: upload } : upload;
  let pos = at;
  const follow = ({ transaction }: { transaction: { mapping: { map(pos: number): number } } }) => {
    if (pos !== undefined) pos = transaction.mapping.map(pos);
  };
  editor.on("transaction", follow);
  let inserted = 0;
  let failed = 0;
  /** an upload was refused for the account's disk quota (多帳號 Task 6) */
  let full = false;
  try {
    for (const [i, file] of files.entries()) {
      if (editor.isDestroyed && !closed) { failed += files.length - i; break; }
      let src: string;
      try {
        src = isVideo(file) ? videoSrc((await send.video(file)).id) : fileImageSrc((await send.image(file)).id);
      } catch (err) {
        failed++;
        if (isQuotaFull(err)) full = true;
        continue;
      }
      if (closed?.is()) { closed.put(src); continue; }
      if (editor.isDestroyed) { failed += files.length - i; break; }
      const node = { type: "image", attrs: { src, alt: "" } };
      const where = Math.min(pos ?? editor.state.selection.to, editor.state.doc.content.size);
      if (!editor.chain().insertContentAt(where, node).run()) { failed++; continue; }
      pos = editor.state.selection.to;
      inserted++;
    }
  } finally {
    if (!editor.isDestroyed) editor.off("transaction", follow);
  }
  return { inserted, failed, full };
}
