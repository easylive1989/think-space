import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planAudio, planAudioFile, type ByteSource } from "../src/infrastructure/audio/audio-pieces";

/** an MPEG frame with the given header bytes, its length filled with zeros (enough for planning) */
const frame = (b1: number, b2: number, length: number) => {
  const f = new Uint8Array(length);
  f.set([0xff, b1, b2, 0x00]);
  return f;
};
// MPEG-1 Layer III, 44.1kHz: 128kbps (417 bytes, 418 padded) and 64kbps (208 bytes); 1152 samples each
const cbr = () => frame(0xfb, 0x90, 417);
const padded = () => frame(0xfb, 0x92, 418);
const slow = () => frame(0xfb, 0x50, 208);
// MPEG-2 Layer III, 22.05kHz, 64kbps: 208 bytes, 576 samples
const v2 = () => frame(0xf3, 0x80, 208);
const FRAME_S = 1152 / 44100;

const join_ = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const source = (bytes: Uint8Array): ByteSource => ({ size: bytes.length, read: (o, l) => bytes.subarray(o, o + l) });
/** an ID3v2 tag of `size` bytes after its header (syncsafe) */
const id3 = (size: number) => join_([new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, (size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f]), new Uint8Array(size)]);

describe("planAudio: MP3 cut where frames meet", () => {
  it("leaves out a Xing/Info or VBRI header frame: it counts the whole file's frames, and a service would bill a piece for all of it", () => {
    for (const [tag, at] of [["Info", 4 + 32], ["Xing", 4 + 32], ["VBRI", 4 + 32]] as const) {
      const header = cbr();
      header.set([...tag].map((c) => c.charCodeAt(0)), at);
      const bytes = join_([id3(100), header, ...Array.from({ length: 50 }, cbr)]);
      const plan = planAudio(source(bytes), 417 * 20);
      expect(plan.pieces[0]!.offset).toBe(110 + 417);
      expect(plan.pieces[0]!.start).toBe(0);
      expect(plan.pieces.reduce((n, p) => n + p.length, 0)).toBe(417 * 50);
      expect(plan.durationSec).toBeCloseTo(50 * FRAME_S, 6);
    }
    // a mono MPEG-1 frame keeps its tag after 17 bytes of side information
    const mono = frame(0xfb, 0x90, 417);
    mono[3] = 0xc0;
    mono.set([..."Info"].map((c) => c.charCodeAt(0)), 4 + 17);
    expect(planAudio(source(join_([mono, ...Array.from({ length: 5 }, cbr)])), 10_000).pieces[0]!.offset).toBe(417);
    // an ordinary first frame is kept
    expect(planAudio(source(join_(Array.from({ length: 5 }, cbr))), 10_000).pieces[0]!.offset).toBe(0);
  });

  it("cuts a piece at twenty minutes too, however small: a free plan takes 1800 seconds of audio an hour", () => {
    // 64kbps: 20MB would run over 40 minutes
    const frames = Math.ceil(50 * 60 / FRAME_S);
    const bytes = join_(Array.from({ length: frames }, slow));
    const plan = planAudio(source(bytes), 20 * 1024 * 1024);
    expect(plan.pieces.length).toBe(3);
    for (const [i, p] of plan.pieces.entries()) {
      const next = plan.pieces[i + 1]?.start ?? plan.durationSec!;
      expect(next - p.start).toBeLessThanOrEqual(20 * 60);
    }
    expect(plan.pieces[1]!.start).toBeGreaterThan(20 * 60 - 1);
  });

  it("cuts a constant bit rate file after its tag into pieces no bigger than asked, each knowing when it starts", () => {
    const bytes = join_([id3(1000), ...Array.from({ length: 100 }, (_, i) => (i % 3 === 0 ? padded() : cbr()))]);
    const plan = planAudio(source(bytes), 4200);
    expect(plan.format).toBe("mp3");
    expect(plan.pieces[0]!.offset).toBe(1010);
    // every cut falls on a frame, and the pieces follow each other to the end
    let at = 1010;
    let frames = 0;
    for (const p of plan.pieces) {
      expect(p.offset).toBe(at);
      expect(p.length).toBeLessThanOrEqual(4200);
      expect(p.start).toBeCloseTo(frames * FRAME_S, 6);
      // count the frames in it
      let o = p.offset;
      while (o < p.offset + p.length) { o += bytes[o + 2] === 0x92 ? 418 : 417; frames++; }
      expect(o).toBe(p.offset + p.length);
      at += p.length;
    }
    expect(at).toBe(bytes.length);
    expect(frames).toBe(100);
    expect(plan.pieces.length).toBeGreaterThan(9);
    expect(plan.durationSec).toBeCloseTo(100 * FRAME_S, 6);
  });

  it("adds up the time frame by frame when the bit rate varies, and for MPEG-2 frames", () => {
    const frames = [...Array.from({ length: 30 }, slow), ...Array.from({ length: 30 }, cbr)];
    const plan = planAudio(source(join_(frames)), 208 * 30);
    expect(plan.pieces.map((p) => [p.offset, p.length])).toEqual([[0, 208 * 30], [208 * 30, 417 * 14], [208 * 30 + 417 * 14, 417 * 14], [208 * 30 + 417 * 28, 417 * 2]]);
    expect(plan.pieces[1]!.start).toBeCloseTo(30 * FRAME_S, 6);
    expect(plan.pieces[3]!.start).toBeCloseTo(58 * FRAME_S, 6);
    const two = planAudio(source(join_(Array.from({ length: 10 }, v2))), 1000);
    expect(two.durationSec).toBeCloseTo(10 * 576 / 22050, 6);
    expect(two.pieces.every((p) => p.length % 208 === 0)).toBe(true);
  });

  it("steps over bytes that are no frame (an ad's tag, a trailing ID3v1) without losing time", () => {
    const junk = new Uint8Array(57).fill(0x41);
    const bytes = join_([cbr(), cbr(), new Uint8Array([0xff, 0x00, 0x12]), junk, new Uint8Array([0xff, 0xfb]), junk, cbr(), cbr(), new TextEncoder().encode("TAG"), new Uint8Array(125)]);
    const plan = planAudio(source(bytes), 1 << 20);
    // up to the end of the last frame
    expect(plan.pieces).toEqual([{ offset: 0, length: bytes.length - 128, start: 0 }]);
    expect(plan.durationSec).toBeCloseTo(4 * FRAME_S, 6);
  });

  it("sends any other audio whole when it fits, and refuses it when it does not", () => {
    const m4a = join_([new Uint8Array([0, 0, 0, 0x20]), new TextEncoder().encode("ftypM4A "), new Uint8Array(3000)]);
    expect(planAudio(source(m4a), 5000)).toEqual({ format: "other", pieces: [{ offset: 0, length: m4a.length, start: 0 }] });
    expect(planAudio(source(new Uint8Array(0)), 5000)).toEqual({ format: "other", pieces: [] });
    expect(() => planAudio(source(m4a), 1000)).toThrowError(expect.objectContaining({ code: "unsupported_audio" }));
  });

  it("reads a file on disk in blocks", () => {
    const dir = mkdtempSync(join(tmpdir(), "audio-"));
    try {
      const bytes = join_([id3(20), ...Array.from({ length: 3000 }, cbr)]);
      writeFileSync(join(dir, "a.mp3"), bytes);
      const plan = planAudioFile(join(dir, "a.mp3"), 300_000);
      expect(plan.pieces.map((p) => p.length).reduce((a, b) => a + b)).toBe(3000 * 417);
      expect(plan.pieces.every((p) => p.length <= 300_000 && p.length % 417 === 0)).toBe(true);
      expect(plan.durationSec).toBeCloseTo(3000 * FRAME_S, 4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
