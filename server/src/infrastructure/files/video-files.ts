import { join } from "node:path";
import { sizeOf, streamOf, writeWhole } from "./disk";
import type { VideoFiles } from "../../application/video-service";
import type { VideoFormat } from "../../domain/video";
import { isVideoId } from "../sqlite/video-store";

/** videos' files in one directory (FILES_DIR/videos), named by the video's id and format */
export function createDiskVideoFiles(dir: string): VideoFiles {
  const path = (id: string, format: VideoFormat) => {
    if (!isVideoId(id) || (format !== "mp4" && format !== "webm")) throw new Error(`invalid video file ${JSON.stringify(id)}`);
    return join(dir, `${id}.${format}`);
  };
  return {
    save: async (id, format, data) => writeWhole(path(id, format), data),
    size: async (id, format) => (isVideoId(id) ? sizeOf(path(id, format)) : undefined),
    read: (id, format, range) => streamOf(path(id, format), range),
  };
}
