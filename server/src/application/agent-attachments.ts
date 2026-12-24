import type { WriteAttachment } from "@think/shared";

/** an attachment an owner's message kept (its file is elsewhere: read it when it goes to the model again) */
export interface KeptAttachment {
  id: string;
  jobId: string;
  kind: WriteAttachment["kind"];
  name: string;
  /** an image's */
  mediaType?: string;
  bytes: number;
}

/**
 * What the owner attached to an AI 生成 or 問 AI message, kept for the rest of its thread (2026-12-02): a later message
 * sends it to the model again. It goes when its message goes (the thread deleted, or pushed out by newer ones).
 */
export interface AgentAttachments {
  /** keeps a message's files, in the order attached */
  keep(jobId: string, files: readonly WriteAttachment[], now: number): Promise<void>;
  /** the files these messages kept, each message's in the order attached */
  of(jobIds: readonly string[]): KeptAttachment[];
  /** a kept file as it was attached; undefined when it is gone (not on disk, nor in the backup) */
  read(file: KeptAttachment): Promise<WriteAttachment | undefined>;
  /** removes from disk the files of messages that went */
  sweep(): Promise<void>;
}
