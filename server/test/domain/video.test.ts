import { describe, it, expect } from "vitest";
import { VIDEO_MAX_BYTES, videoFormatOf, videoType } from "../../src/domain/video";

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p)] : p)));

describe("video", () => {
  it("knows MP4 and QuickTime by their ftyp box, and WebM by its EBML header", () => {
    expect(videoFormatOf(bytes([0, 0, 0, 0x18], "ftypmp42", [0, 0, 0, 0]))).toBe("mp4");
    expect(videoFormatOf(bytes([0, 0, 0, 0x14], "ftypqt  ", [0, 0, 0, 0]))).toBe("mp4");
    expect(videoFormatOf(bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f]))).toBe("webm");
  });

  it("refuses anything else", () => {
    expect(videoFormatOf(bytes("<html><script>"))).toBeUndefined();
    expect(videoFormatOf(bytes("%PDF-1.7"))).toBeUndefined();
    expect(videoFormatOf(bytes([0, 0]))).toBeUndefined();
  });

  it("sends QuickTime as MP4, which browsers play", () => {
    expect(videoType("mp4")).toBe("video/mp4");
    expect(videoType("webm")).toBe("video/webm");
    expect(VIDEO_MAX_BYTES).toBe(100_000_000);
  });
});
