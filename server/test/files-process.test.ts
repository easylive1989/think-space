import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { DISPLAY_MAX_BYTES, processImage, UnsupportedImageError } from "../src/files/process";

const noise = (width: number, height: number) =>
  sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } });
const solid = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } } });
const longest = async (buf: Buffer) => { const m = await sharp(buf).metadata(); return Math.max(m.width!, m.height!); };

describe("processImage", () => {
  it("shrinks a large photo into a webp under the display limit, keeping orientation", async () => {
    const input = await noise(4000, 3000).blur(1.5).jpeg({ quality: 95 }).withMetadata({ orientation: 6 }).toBuffer();
    expect(input.length).toBeGreaterThan(3_000_000);
    const out = await processImage(input);
    expect(out.display.length).toBeLessThanOrEqual(DISPLAY_MAX_BYTES);
    expect([out.width, out.height]).toEqual([1536, 2048]);
    expect((await sharp(out.display).metadata()).format).toBe("webp");
    expect(await longest(out.thumb)).toBe(400);
  }, 30_000);

  it("keeps even incompressible images under the limit", async () => {
    const out = await processImage(await noise(2048, 2048).png().toBuffer());
    expect(out.display.length).toBeLessThanOrEqual(DISPLAY_MAX_BYTES);
  }, 30_000);

  it("does not enlarge small images", async () => {
    const out = await processImage(await solid(300, 200).png().toBuffer());
    expect([out.width, out.height]).toEqual([300, 200]);
    expect(await longest(out.thumb)).toBe(300);
  });

  it("rasterizes SVG so no script survives", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script><rect width="10" height="10"/></svg>');
    const out = await processImage(svg);
    expect((await sharp(out.display).metadata()).format).toBe("webp");
    expect(out.display.includes(Buffer.from("script"))).toBe(false);
  });

  it("rejects files that are not images", async () => {
    await expect(processImage(Buffer.from("not an image"))).rejects.toBeInstanceOf(UnsupportedImageError);
  });

  it("keeps an animated GIF moving, with a still thumbnail", async () => {
    const frames = await sharp(Buffer.concat([
      await solid(40, 30).raw().toBuffer(),
      await sharp({ create: { width: 40, height: 30, channels: 3, background: "#123456" } }).raw().toBuffer(),
      await sharp({ create: { width: 40, height: 30, channels: 3, background: "#abcdef" } }).raw().toBuffer(),
    ]), { raw: { width: 40, height: 90, channels: 3, pageHeight: 30 } }).gif({ delay: [100, 100, 100] }).toBuffer();
    const out = await processImage(frames);
    const meta = await sharp(out.display, { pages: -1 }).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.pages).toBe(3);
    expect([out.width, out.height]).toEqual([40, 30]);
    expect((await sharp(out.thumb, { pages: -1 }).metadata()).pages ?? 1).toBe(1);
  });

  it("hashes the display file", async () => {
    const out = await processImage(await solid(10, 10).png().toBuffer());
    expect(out.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("processImage hardening", () => {
  it("rejects truncated images instead of failing later", async () => {
    const full = await noise(400, 300).jpeg().toBuffer();
    await expect(processImage(full.subarray(0, Math.floor(full.length / 2)))).rejects.toBeInstanceOf(UnsupportedImageError);
  });

  it("rejects decompression bombs", async () => {
    const bomb = await sharp({ create: { width: 10000, height: 10000, channels: 3, background: "#fff" } }).png().toBuffer();
    await expect(processImage(bomb)).rejects.toBeInstanceOf(UnsupportedImageError);
  }, 30_000);
});
