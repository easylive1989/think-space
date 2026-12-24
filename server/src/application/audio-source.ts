import type { AudioPiece } from "./speech-to-text";

/** audio_unreadable: cutting it into pieces took too long, or the worker doing it stopped */
export type AudioErrorReason = "audio_unavailable" | "unsupported_audio" | "audio_unreadable";

export class AudioError extends Error {
  constructor(public reason: AudioErrorReason, message: string) {
    super(message);
  }
}

/** a piece of an episode's audio: when it starts, and its bytes, read when it is sent */
interface AudioPieceRef { start: number; read(): Promise<AudioPiece> }

interface OpenedAudio {
  pieces: AudioPieceRef[];
  /** removes what was downloaded; always called, whatever happened */
  close(): Promise<void>;
}

/**
 * An episode's audio, fetched off the internet (public addresses only) into a temporary file and cut into pieces the
 * speech-to-text service takes; the use cases only know this (tests give a fake). Throws AudioError, or the signal's
 * reason once aborted.
 */
export interface AudioSource {
  open(url: string, signal: AbortSignal): Promise<OpenedAudio>;
}
