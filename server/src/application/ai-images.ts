/** a picture kept as one of the site's images (/api/files/<id>/display) */
interface SavedImage { fileId: string; width: number; height: number }

/** where the pictures AI makes or is given are saved (the site's images); undefined when one cannot be */
export interface AiImages {
  save(bytes: Uint8Array): Promise<SavedImage | undefined>;
}

/** room on the account's disk for these bytes, until release (http/quota.ts's reserveUpload) */
export type Reserve = (bytes: number) => { release(): void } | "quota_exceeded" | "uploads_busy";
