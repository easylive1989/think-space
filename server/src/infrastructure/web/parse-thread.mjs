// Takes pages and feeds apart in a worker thread, so one that takes long never holds up the server.
// Plain JavaScript: a worker starts without the TypeScript loader, so it registers it before loading the parsers.
// Each task loads only its own parsers: a worker runs one task, and Defuddle (clip.ts) is slow to load.
import { parentPort, workerData } from "node:worker_threads";
import { register } from "tsx/esm/api";

register();
const feeds = () => import("./feed-parse.ts");
const clips = () => import("./clip.ts");
const html = () => import("./html-clean.ts");
const previews = () => import("./page-preview.ts");
const audio = () => import("../audio/audio-pieces.ts");
const transcripts = () => import("../../domain/transcript.ts");
const epubs = () => import("../books/epub-text.ts");
const pdfs = () => import("../books/pdf-text.ts");
const bookBytes = async (path) => new Uint8Array(await (await import("node:fs/promises")).readFile(path));
const TASKS = {
  cleanHtml: async (raw) => (await html()).cleanHtml(raw),
  clipPage: async (...a) => (await clips()).clipPage(...a),
  clipSelection: async (...a) => (await clips()).clipSelection(...a),
  pagePreview: async (...a) => (await previews()).pagePreview(...a),
  feed: async (xml, url) => (await feeds()).parseFeed(xml, url) ?? null,
  feedLinks: async (...a) => (await feeds()).findFeedLinks(...a),
  opml: async (...a) => (await feeds()).parseOpml(...a),
  audioPlan: async (...a) => (await audio()).planAudioFile(...a),
  bookText: async (path, format) => format === "pdf" ? (await pdfs()).pdfText(await bookBytes(path)) : (await epubs()).epubText(await bookBytes(path)),
  epubCfi: async (path, ...a) => (await epubs()).epubCfi(await bookBytes(path), ...a) ?? null,
  transcript: async (text, type) => {
    const t = await transcripts();
    return t.transcriptMarkdown(t.paragraphsOf(t.cuesOf(text, type)));
  },
};
try {
  parentPort.postMessage({ ok: true, value: await TASKS[workerData.task](...workerData.args) });
} catch (err) {
  parentPort.postMessage({ ok: false, code: err?.code, message: String(err?.message ?? err) });
}
