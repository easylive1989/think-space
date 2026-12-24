import type Database from "better-sqlite3";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { writeWhole } from "./disk";
import { ASSISTANT_IMAGE_TYPES, attachmentBytes, type AssistantImageType, type WriteAttachment } from "@think/shared";
import type { AgentAttachments, KeptAttachment } from "../../application/agent-attachments";
import type { ObjectStore } from "../../application/backup";
import { fileObjectKeys } from "../../domain/backup";

interface Row { id: string; job_id: string; kind: KeptAttachment["kind"]; name: string; media_type: string | null; bytes: number }

const ID = /^[0-9a-f-]{36}$/;
const isImageType = (t: string): t is AssistantImageType => (ASSISTANT_IMAGE_TYPES as readonly string[]).includes(t);

/**
 * What the owner attached to an AI message, kept in SQLite (agent_files, schema v52) and FILES_DIR/attachments/<id>:
 * an image's or a PDF's bytes, a text file's UTF-8. The rows go with their message (a trigger); file_drops says which
 * files to remove after. objects: R2, a file missing from disk comes back from it; with R2 its rows in file_drops
 * stay for the backup to remove the copy there too.
 */
export function createAgentAttachments(db: Database.Database, dir: string, objects: ObjectStore | null): AgentAttachments {
  const insert = db.prepare("INSERT INTO agent_files (id, job_id, seq, kind, name, media_type, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const jobExists = db.prepare<[string], number>("SELECT 1 FROM agent_jobs WHERE id = ?").pluck();
  const drops = db.prepare<[], string>("SELECT id FROM file_drops WHERE kind = 'attachment' AND on_disk = 1 LIMIT 500").pluck();
  const offDisk = db.prepare("UPDATE file_drops SET on_disk = 0 WHERE kind = 'attachment' AND id = ?");
  const forget = db.prepare("DELETE FROM file_drops WHERE kind = 'attachment' AND id = ?");
  const path = (id: string) => {
    if (!ID.test(id)) throw new Error(`invalid attachment ${JSON.stringify(id)}`);
    return join(dir, id);
  };
  const bytesOf = (f: WriteAttachment) => (f.kind === "text" ? Buffer.from(f.text, "utf8") : Buffer.from(f.base64, "base64"));

  return {
    async keep(jobId, files, now) {
      if (!files.length) return;
      await mkdir(dir, { recursive: true });
      const kept: { id: string; f: WriteAttachment }[] = [];
      for (const f of files) {
        const id = randomUUID();
        await writeWhole(path(id), bytesOf(f));
        kept.push({ id, f });
      }
      // the message went meanwhile (its thread deleted): its files go too
      if (!jobExists.get(jobId)) {
        await Promise.all(kept.map(({ id }) => unlink(path(id)).catch(() => undefined)));
        return;
      }
      db.transaction(() => {
        kept.forEach(({ id, f }, seq) => insert.run(id, jobId, seq, f.kind, f.name, f.kind === "image" ? f.mediaType : null, attachmentBytes(f), now));
      })();
    },

    of(jobIds) {
      if (!jobIds.length) return [];
      const rows = db.prepare<string[], Row>(`SELECT id, job_id, kind, name, media_type, bytes FROM agent_files
        WHERE job_id IN (${jobIds.map(() => "?").join(", ")}) ORDER BY seq`).all(...jobIds);
      const order = new Map(jobIds.map((id, i) => [id, i]));
      return rows
        .map((r, i) => ({ r, i }))
        .sort((a, b) => order.get(a.r.job_id)! - order.get(b.r.job_id)! || a.i - b.i)
        .map(({ r }): KeptAttachment => ({
          id: r.id, jobId: r.job_id, kind: r.kind, name: r.name, bytes: r.bytes, ...(r.media_type ? { mediaType: r.media_type } : {}),
        }));
    },

    async read(file) {
      if (!ID.test(file.id)) return undefined;
      let data: Uint8Array | undefined;
      try {
        data = new Uint8Array(await readFile(path(file.id)));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
        data = await objects?.get(fileObjectKeys({ kind: "attachment", id: file.id })[0]!).catch(() => undefined);
        if (!data) return undefined;
        await mkdir(dir, { recursive: true });
        await writeFile(path(file.id), data).catch(() => undefined);
      }
      if (file.kind === "text") return { kind: "text", name: file.name, text: Buffer.from(data).toString("utf8") };
      const base64 = Buffer.from(data).toString("base64");
      if (file.kind === "pdf") return { kind: "pdf", name: file.name, base64 };
      return file.mediaType && isImageType(file.mediaType) ? { kind: "image", name: file.name, mediaType: file.mediaType, base64 } : undefined;
    },

    async sweep() {
      for (const id of drops.all()) {
        if (ID.test(id)) await unlink(path(id)).catch((err: NodeJS.ErrnoException) => { if (err.code !== "ENOENT") throw err; });
        // with R2, the backup removes its copy there and then the row
        if (objects) offDisk.run(id);
        else forget.run(id);
      }
    },
  };
}
