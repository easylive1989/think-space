import { closeSync, fstatSync, openSync, readSync } from "node:fs";

/**
 * Audio cut into pieces a speech-to-text service takes in one request (Groq: 25MB on its free plan). An MP3 is a run
 * of frames, each starting with a header that says how long it is and how many samples it holds: it is cut where one
 * frame ends and the next begins, and each piece knows when it starts (the frames before it added up, so a variable
 * bit rate is right too). No decoding, no ffmpeg: only the four bytes of each header are read. Any other audio is
 * sent whole when it fits.
 */

export interface ByteSource { size: number; read(offset: number, length: number): Uint8Array }
export interface PlannedPiece { offset: number; length: number; /** seconds from the start of the audio */ start: number }
export interface AudioPlan { format: "mp3" | "other"; pieces: PlannedPiece[]; /** MP3 only: how long it runs */ durationSec?: number }

export class UnsupportedAudio extends Error {
  code = "unsupported_audio" as const;
}

// kbps by [version 1 | 2 and 2.5][layer I, II, III][bitrate index]
const BITRATES = [
  [
    [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
    [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  ],
  [
    [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
    [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  ],
];
// Hz by version bits (0: 2.5, 2: 2, 3: 1) and sample rate index
const RATES: Record<number, number[]> = { 0: [11025, 12000, 8000], 2: [22050, 24000, 16000], 3: [44100, 48000, 32000] };

/** the frame a header starts: its length in bytes and seconds; undefined when the four bytes are no MPEG audio header */
export function mpegFrame(b0: number, b1: number, b2: number): { length: number; seconds: number } | undefined {
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return undefined;
  const version = (b1 >> 3) & 3;
  const layerBits = (b1 >> 1) & 3;
  const bitrateIndex = b2 >> 4;
  const rateIndex = (b2 >> 2) & 3;
  if (version === 1 || layerBits === 0 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return undefined;
  const layer = 4 - layerBits; // 1, 2, 3
  const v1 = version === 3;
  const kbps = BITRATES[v1 ? 0 : 1]![layer - 1]![bitrateIndex]!;
  const rate = RATES[version]![rateIndex]!;
  const padding = (b2 >> 1) & 1;
  if (layer === 1) return { length: (Math.floor((12 * kbps * 1000) / rate) + padding) * 4, seconds: 384 / rate };
  const samples = layer === 3 && !v1 ? 576 : 1152;
  return { length: Math.floor(((samples / 8) * kbps * 1000) / rate) + padding, seconds: samples / rate };
}

/** reads a source in blocks, so a frame's header costs no read of its own */
function blocks(src: ByteSource, size = 1 << 20) {
  let start = 0;
  let block: Uint8Array = new Uint8Array(0);
  return (at: number): number => {
    if (at >= src.size) return -1;
    if (at < start || at >= start + block.length) {
      start = at;
      block = src.read(at, Math.min(size, src.size - at));
    }
    return block[at - start]!;
  };
}

/** the end of an ID3v2 tag at the start, or 0 */
function id3End(byte: (at: number) => number): number {
  if (byte(0) !== 0x49 || byte(1) !== 0x44 || byte(2) !== 0x33) return 0;
  const size = ((byte(6) & 0x7f) << 21) | ((byte(7) & 0x7f) << 14) | ((byte(8) & 0x7f) << 7) | (byte(9) & 0x7f);
  return 10 + size + ((byte(5) & 0x10) ? 10 : 0);
}

/** how far into the start to look for a first frame before taking it for something else */
const LOOK_FOR_MP3 = 64 * 1024;

/**
 * the longest a piece runs: Groq's free plan takes 1800 seconds of audio an hour and refuses (413) a request longer
 * than that, which no waiting fixes; a 64kbps episode runs 40 minutes in 20MB
 */
export const PIECE_SECONDS = 20 * 60;

/**
 * whether the frame at `at` is a Xing/Info or VBRI header: a frame of no sound that counts the whole file's frames.
 * Sent at the start of the first piece, it makes the service take that piece for the whole episode (and bill it so).
 * Its tag follows the side information: 32 bytes for MPEG-1 stereo, 17 mono; 17 and 9 for MPEG-2 and 2.5; VBRI at 32.
 */
function isInfoFrame(byte: (at: number) => number, at: number): boolean {
  const tagAt = (o: number) => String.fromCharCode(byte(at + 4 + o), byte(at + 5 + o), byte(at + 6 + o), byte(at + 7 + o));
  const v1 = ((byte(at + 1) >> 3) & 3) === 3;
  const mono = byte(at + 3) >> 6 === 3;
  const side = v1 ? (mono ? 17 : 32) : (mono ? 9 : 17);
  const tag = tagAt(side);
  return tag === "Xing" || tag === "Info" || tagAt(32) === "VBRI";
}

export function planAudio(src: ByteSource, maxBytes: number, maxSeconds = PIECE_SECONDS): AudioPlan {
  const byte = blocks(src);
  const frameAt = (at: number) => (at + 3 < src.size ? mpegFrame(byte(at), byte(at + 1), byte(at + 2)) : undefined);
  /** a frame found by searching is only taken when another follows it (or the file ends): 0xFF bytes are common */
  const trusted = (at: number) => {
    const f = frameAt(at);
    if (!f || at + f.length > src.size) return undefined;
    return at + f.length >= src.size - 128 || frameAt(at + f.length) ? f : undefined;
  };
  const search = (from: number, limit: number) => {
    for (let at = from; at < limit && at < src.size; at++) if (byte(at) === 0xff && trusted(at)) return at;
    return -1;
  };

  const first = search(id3End(byte), id3End(byte) + LOOK_FOR_MP3);
  if (first < 0) {
    if (src.size > maxBytes) throw new UnsupportedAudio(`${src.size} bytes`);
    return { format: "other", pieces: src.size ? [{ offset: 0, length: src.size, start: 0 }] : [] };
  }

  const pieces: PlannedPiece[] = [];
  // the header frame, if any, is left out: the first piece starts after it
  const infoFrame = frameAt(first);
  const start = infoFrame && isInfoFrame(byte, first) ? first + infoFrame.length : first;
  let pieceStart = start;
  let pieceTime = 0;
  let time = 0;
  let end = start; // where the last frame read ends
  let at = start;
  while (at < src.size) {
    let f = frameAt(at);
    if (!f || at + f.length > src.size) {
      const next = search(at + 1, src.size);
      if (next < 0) break;
      at = next;
      f = frameAt(at)!;
    }
    if ((at + f.length - pieceStart > maxBytes || time + f.seconds - pieceTime > maxSeconds) && end > pieceStart) {
      pieces.push({ offset: pieceStart, length: end - pieceStart, start: pieceTime });
      // any bytes between the last frame and this one go with the next piece
      pieceStart = end;
      pieceTime = time;
    }
    time += f.seconds;
    at += f.length;
    end = at;
  }
  if (end > pieceStart) pieces.push({ offset: pieceStart, length: end - pieceStart, start: pieceTime });
  return { format: "mp3", pieces, durationSec: time };
}

/** planAudio on a file, read synchronously in blocks (run it off the main thread: audio-plan in the parse worker) */
export function planAudioFile(path: string, maxBytes: number): AudioPlan {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    return planAudio({
      size,
      read(offset, length) {
        const buf = new Uint8Array(length);
        let got = 0;
        while (got < length) {
          const n = readSync(fd, buf, got, length - got, offset + got);
          if (n === 0) break;
          got += n;
        }
        return buf.subarray(0, got);
      },
    }, maxBytes);
  } finally {
    closeSync(fd);
  }
}
