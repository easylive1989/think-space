import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWebAudioSource } from "../src/infrastructure/audio/web-audio-source";

// 2000 frames of MPEG-1 Layer III at 128kbps, 44.1kHz: 417 bytes and 1152 samples each
const frame = () => { const f = Buffer.alloc(417); f.set([0xff, 0xfb, 0x90, 0x00]); return f; };
const mp3 = Buffer.concat(Array.from({ length: 2000 }, frame));
const m4a = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypM4A "), Buffer.alloc(5000)]);

let server: Server;
let base = "";
let dir = "";
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "audio-src-"));
  server = createServer((req, res) => {
    if (req.url === "/ep.mp3") { res.writeHead(200, { "content-type": "audio/mpeg" }); return res.end(mp3); }
    if (req.url === "/ep.m4a") { res.writeHead(200, { "content-type": "audio/x-m4a" }); return res.end(m4a); }
    res.writeHead(404);
    res.end();
  });
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  rmSync(dir, { recursive: true, force: true });
});

const signal = () => new AbortController().signal;

describe("an episode's audio from the web", () => {
  it("downloads it, cuts an MP3 where frames meet, and removes the file when closed", async () => {
    const source = createWebAudioSource({ dir, allowPrivate: true, pieceBytes: 417 * 700 });
    const audio = await source.open(`${base}/ep.mp3`, signal());
    expect(audio.pieces.map((p) => Math.round(p.start * 1000) / 1000)).toEqual([0, 18.286, 36.571]);
    const pieces = await Promise.all(audio.pieces.map((p) => p.read()));
    expect(pieces.map((p) => [p.name, p.type, p.bytes.length])).toEqual([
      ["part-1.mp3", "audio/mpeg", 417 * 700], ["part-2.mp3", "audio/mpeg", 417 * 700], ["part-3.mp3", "audio/mpeg", 417 * 600],
    ]);
    expect(Buffer.from(pieces[1]!.bytes).equals(mp3.subarray(417 * 700, 417 * 1400))).toBe(true);
    expect(readdirSync(dir)).toHaveLength(1);
    await audio.close();
    expect(readdirSync(dir)).toEqual([]);
  });

  it("sends other audio whole when it fits, named by its type, and refuses it when it does not", async () => {
    const small = await createWebAudioSource({ dir, allowPrivate: true, pieceBytes: 10_000 }).open(`${base}/ep.m4a`, signal());
    expect((await small.pieces[0]!.read()).name).toBe("part-1.m4a");
    expect(small.pieces).toHaveLength(1);
    await small.close();
    await expect(createWebAudioSource({ dir, allowPrivate: true, pieceBytes: 1000 }).open(`${base}/ep.m4a`, signal()))
      .rejects.toMatchObject({ reason: "unsupported_audio" });
    expect(readdirSync(dir)).toEqual([]);
  });

  it("says when the audio cannot be had, from this machine's network too", async () => {
    await expect(createWebAudioSource({ dir, allowPrivate: true }).open(`${base}/gone.mp3`, signal())).rejects.toMatchObject({ reason: "audio_unavailable" });
    await expect(createWebAudioSource({ dir }).open(`${base}/ep.mp3`, signal())).rejects.toMatchObject({ reason: "audio_unavailable" });
    expect(readdirSync(dir)).toEqual([]);
  });

  it("says the audio could not be cut when that takes too long or the worker stops", async () => {
    await expect(createWebAudioSource({ dir, allowPrivate: true, planDeadlineMs: 1 }).open(`${base}/ep.mp3`, signal()))
      .rejects.toMatchObject({ reason: "audio_unreadable", message: expect.stringContaining("parsing took too long") });
    expect(readdirSync(dir)).toEqual([]);
  });

  it("clears what a crash left behind as it starts", () => {
    writeFileSync(join(dir, "left.audio"), "x");
    createWebAudioSource({ dir });
    expect(readdirSync(dir)).toEqual([]);
  });
});
