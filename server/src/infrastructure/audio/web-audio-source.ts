import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { open as openFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { extname, join } from "node:path";
import { AudioError, type AudioSource } from "../../application/audio-source";
import { ImportError } from "../../application/page-reader";
import { fetchToFile } from "../web/safe-fetch";
import { inWorker } from "../web/parse-worker";

/** under Groq's 25MB a request on its free plan, with room for the form around it */
const PIECE_BYTES = 20 * 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
  "audio/mpeg": ".mp3", "audio/mp3": ".mp3", "audio/mp4": ".m4a", "audio/x-m4a": ".m4a", "audio/m4a": ".m4a", "audio/aac": ".m4a",
  "audio/ogg": ".ogg", "application/ogg": ".ogg", "audio/opus": ".opus", "audio/wav": ".wav", "audio/x-wav": ".wav",
  "audio/flac": ".flac", "audio/webm": ".webm", "video/mp4": ".mp4",
};
const KNOWN = new Set(Object.values(EXTENSIONS));

/** a name the service knows the format by: from the answer's type, else the address */
function nameOf(contentType: string | undefined, url: string): { ext: string; type: string } {
  const type = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
  const byType = EXTENSIONS[type];
  if (byType) return { ext: byType, type };
  const byUrl = extname(new URL(url).pathname).toLowerCase();
  return { ext: KNOWN.has(byUrl) ? byUrl : ".mp3", type: type || "application/octet-stream" };
}

/**
 * Downloads into dir (FILES_DIR/tmp), a file per episode removed when done; what a crash left behind is removed when
 * this is created (the server starting). Planning reads the whole file, so it runs in a worker thread.
 */
/** how long cutting an episode may take: reading 500MB in blocks is well under it */
const PLAN_MS = 120_000;

export function createWebAudioSource(opts: { dir: string; allowPrivate?: boolean; pieceBytes?: number; planDeadlineMs?: number }): AudioSource {
  mkdirSync(opts.dir, { recursive: true });
  for (const f of readdirSync(opts.dir)) if (f.endsWith(".audio")) rmSync(join(opts.dir, f), { force: true });
  const pieceBytes = opts.pieceBytes ?? PIECE_BYTES;
  return {
    async open(url, signal) {
      const path = join(opts.dir, `${randomUUID()}.audio`);
      const close = () => rm(path, { force: true });
      try {
        let got;
        try {
          got = await fetchToFile(url, path, { allowPrivate: opts.allowPrivate, signal });
        } catch (err) {
          if (signal.aborted || !(err instanceof ImportError)) throw err;
          throw new AudioError("audio_unavailable", `${err.code}${err.message && err.message !== err.code ? `: ${err.message}` : ""}`);
        }
        const plan = await inWorker("audioPlan", [path, pieceBytes], { deadlineMs: opts.planDeadlineMs ?? PLAN_MS })
          .catch((err: unknown) => {
            if (signal.aborted) throw signal.reason;
            if ((err as { code?: string })?.code === "unsupported_audio") throw new AudioError("unsupported_audio", "not MP3, and too big to send whole");
            // past the deadline, the worker stopped, or no worker free for a minute
            throw new AudioError("audio_unreadable", err instanceof Error ? err.message : String(err));
          });
        if (signal.aborted) throw signal.reason;
        if (plan.pieces.length === 0) throw new AudioError("audio_unavailable", "empty audio");
        const { ext, type } = plan.format === "mp3" ? { ext: ".mp3", type: "audio/mpeg" } : nameOf(got.contentType, got.url);
        return {
          pieces: plan.pieces.map((p, i) => ({
            start: p.start,
            async read() {
              const file = await openFile(path, "r");
              try {
                const bytes = new Uint8Array(p.length);
                await file.read(bytes, 0, p.length, p.offset);
                return { bytes, name: `part-${i + 1}${ext}`, type };
              } finally {
                await file.close();
              }
            },
          })),
          close,
        };
      } catch (err) {
        await close();
        throw err;
      }
    },
  };
}
