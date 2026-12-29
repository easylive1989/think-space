import { createHash } from "node:crypto";
import { VIDEO_MAX_BYTES, videoFormatOf, type VideoFormat } from "../domain/video";
import type { ByteRange } from "./ebook-files";

export interface Video { id: string; format: VideoFormat; bytes: number; sha256: string; createdAt: number }

/** the videos table */
export interface VideoStore {
  get(id: string): Video | undefined;
  bySha(sha256: string): Video | undefined;
  insert(video: Video): void;
}

/** where videos' files are kept (infrastructure/files/video-files on disk); written once, never changed */
export interface VideoFiles {
  save(id: string, format: VideoFormat, data: Uint8Array): Promise<void>;
  /** undefined when the file is not on disk */
  size(id: string, format: VideoFormat): Promise<number | undefined>;
  read(id: string, format: VideoFormat, range?: ByteRange): ReadableStream<Uint8Array>;
}

export type VideoErrorCode = "unsupported_video" | "too_large";
export class VideoError extends Error {
  constructor(public code: VideoErrorCode) {
    super(code);
  }
}

/** videos in articles: the owner uploads and plays them */
export interface VideoService {
  /** the same file uploaded before comes back as that video; throws VideoError before anything is written */
  upload(data: Uint8Array): Promise<{ video: Video; existing: boolean }>;
  get(id: string): Video | undefined;
  fileSize(video: Video): Promise<number | undefined>;
  readFile(video: Video, range?: ByteRange): ReadableStream<Uint8Array>;
}

export function createVideoService(deps: { store: VideoStore; files: VideoFiles; now: () => number; newId: () => string }): VideoService {
  const { store, files } = deps;
  return {
    async upload(data) {
      if (data.length > VIDEO_MAX_BYTES) throw new VideoError("too_large");
      const format = videoFormatOf(data);
      if (!format) throw new VideoError("unsupported_video");
      const sha256 = createHash("sha256").update(data).digest("hex");
      const known = store.bySha(sha256);
      if (known && (await files.size(known.id, known.format)) === known.bytes) return { video: known, existing: true };
      const video: Video = known ?? { id: deps.newId(), format, bytes: data.length, sha256, createdAt: deps.now() };
      // the file first: a row never points at nothing
      await files.save(video.id, video.format, data);
      if (!known) store.insert(video);
      return { video, existing: false };
    },
    get: (id) => store.get(id),
    fileSize: (video) => files.size(video.id, video.format),
    readFile: (video, range) => files.read(video.id, video.format, range),
  };
}
