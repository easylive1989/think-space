import type { TranscriptType } from "./feed";

/**
 * A podcast episode's transcript, as the reader follows it: under a "Transcript" heading, one paragraph per stretch of
 * speech, each starting with its time in bold (as a YouTube video's, web/src/reader/article-video.ts), the speaker
 * after it when known:
 *
 *   **1:05** · **Dave Farley**：Hello and welcome…
 *
 * Read here from the transcripts podcast feeds link to (WebVTT, SRT, the podcast namespace's JSON).
 */

/** one timed piece of what is said, in seconds */
export interface Cue { start: number; end?: number; speaker?: string; text: string }
/** what the article shows: a speaker's stretch of speech from its start */
export interface Paragraph { start: number; speaker?: string; text: string }

const TAG = /<[^>]*>/g;
const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
const clean = (text: string) => text.replace(TAG, "").replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITIES[e]!).replace(/\s+/g, " ").trim();

/** hh:mm:ss.ttt, mm:ss.ttt (WebVTT) or hh:mm:ss,ttt (SRT), in seconds */
function timeOf(value: string): number | undefined {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/.exec(value.trim());
  if (!m) return undefined;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + (m[4] ? Number(m[4].padEnd(3, "0")) / 1000 : 0);
}

const TIMING = /^\s*(\S+)\s+-->\s+(\S+)/;

/** WebVTT and SRT alike: blocks apart by blank lines, each with a timing line and the text under it */
function timedText(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of text.replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const lines = block.split("\n");
    const at = lines.findIndex((l) => TIMING.test(l));
    if (at < 0) continue;
    const [, from, to] = TIMING.exec(lines[at]!)!;
    const start = timeOf(from!);
    if (start === undefined) continue;
    const end = timeOf(to!);
    const raw = lines.slice(at + 1).join("\n");
    const voice = /<v(?:\.[^\s>]*)?\s+([^>]+)>/.exec(raw);
    const said = clean(raw);
    if (!said) continue;
    cues.push({ start, ...(end !== undefined ? { end } : {}), ...(voice ? { speaker: clean(voice[1]!) } : {}), text: said });
  }
  return cues;
}

/** the podcast namespace's JSON: { segments: [{ speaker?, startTime, endTime?, body }] } */
function jsonCues(text: string): Cue[] {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return []; }
  const segments = (doc as { segments?: unknown })?.segments;
  if (!Array.isArray(segments)) return [];
  const cues: Cue[] = [];
  for (const s of segments as Record<string, unknown>[]) {
    const start = s?.startTime;
    const said = typeof s?.body === "string" ? clean(s.body) : "";
    if (typeof start !== "number" || !Number.isFinite(start) || !said) continue;
    const end = typeof s.endTime === "number" && Number.isFinite(s.endTime) ? s.endTime : undefined;
    const speaker = typeof s.speaker === "string" ? clean(s.speaker) : "";
    cues.push({ start, ...(end !== undefined ? { end } : {}), ...(speaker ? { speaker } : {}), text: said });
  }
  return cues;
}

/** a transcript as the feed gave it, in order of time; nothing when it cannot be read */
export function cuesOf(text: string, type: TranscriptType): Cue[] {
  const cues = type === "application/json" ? jsonCues(text) : timedText(text);
  return cues.sort((a, b) => a.start - b.start);
}

const SENTENCE_END = /[.!?。！？…]["'」』”’)]*$/;
const CJK = /[⺀-鿿가-힯豈-﫿＀-￯　-〿]/;
const join = (a: string, b: string) => (CJK.test(a.at(-1) ?? "") || CJK.test(b[0] ?? "") ? `${a}${b}` : `${a} ${b}`);

/**
 * cues as paragraphs: a speaker's lines run on until someone else speaks (a cue naming no one goes on with whoever
 * spoke), or the paragraph has run `seconds` and a sentence ends, or it has run twice that, or half of it goes by unsaid
 */
export function paragraphsOf(cues: readonly Cue[], opts: { seconds?: number } = {}): Paragraph[] {
  const seconds = opts.seconds ?? 60;
  const out: Paragraph[] = [];
  let open: (Paragraph & { end: number }) | undefined;
  for (const cue of cues) {
    const end = cue.end ?? cue.start;
    // a long silence (an ad left out, a piece's end) starts a paragraph of its own: its time is where the words are
    const quietFor = open ? cue.start - open.end : 0;
    if (open && quietFor < seconds / 2 && (cue.speaker === undefined || cue.speaker === open.speaker)) {
      open.text = join(open.text, cue.text);
      open.end = Math.max(open.end, end);
    } else {
      open = { start: cue.start, ...(cue.speaker ? { speaker: cue.speaker } : {}), text: cue.text, end };
      out.push(open);
    }
    const ran = open.end - open.start;
    if ((ran >= seconds && SENTENCE_END.test(open.text)) || ran >= seconds * 2) open = undefined;
  }
  return out.map(({ start, speaker, text }) => ({ start, ...(speaker ? { speaker } : {}), text }));
}

/** a time as the reader reads it: m:ss, or h:mm:ss from an hour on */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(mm).padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}

/** said words never read as markdown, a mention ([[…]]) or a colour ({{…}}) */
export const literalSpeech = (text: string) => text.replace(/[\\*_`<[\]]/g, "\\$&").replace(/\{(?=\{)/g, "{\\");

/** the Transcript section of an article, or "" for none */
export function transcriptMarkdown(paragraphs: readonly Paragraph[]): string {
  if (paragraphs.length === 0) return "";
  const lines = paragraphs.map((p) =>
    `**${clock(p.start)}** · ${p.speaker ? `**${literalSpeech(p.speaker)}**：` : ""}${literalSpeech(p.text)}`);
  return `## Transcript\n\n${lines.join("\n\n")}\n`;
}

/** what speech to text heard: a stretch of words from `start` seconds (into the whole episode) */
export interface Heard { start: number; end: number; text: string }

/** the heard segments in runs of about `size` characters, a run never splitting a segment */
export function heardChunks(heard: readonly Heard[], size = 6000): Heard[][] {
  const chunks: Heard[][] = [];
  let open: Heard[] = [];
  let length = 0;
  for (const h of heard) {
    if (open.length > 0 && length + h.text.length > size) {
      chunks.push(open);
      open = [];
      length = 0;
    }
    open.push(h);
    length += h.text.length + 1;
  }
  if (open.length > 0) chunks.push(open);
  return chunks;
}

/** a run of heard segments as Claude is given them: one per line, after its time in seconds */
export const heardLines = (heard: readonly Heard[]) => heard.map((h) => `[${h.start.toFixed(1)}] ${h.text}`).join("\n");

const ORGANIZED_LINE = /^\[(\d+(?:\.\d+)?)\]\s*(.*)$/;
/** the letters and digits of a text, which tidying (punctuation, joined sentences) leaves as they were */
const wordsOf = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * Claude's paragraphs of a run of heard segments ("[12.0] words", a paragraph a line), checked: each starts at a
 * time heard in the run, in order, the first at the run's start, and together they say what was heard (85%–115% of
 * its letters). null when they do not: the run is shown as heard instead. Who speaks is never told.
 */
export function organizedParagraphs(answer: string, heard: readonly Heard[]): Paragraph[] | null {
  if (heard.length === 0) return [];
  const times = heard.map((h) => h.start);
  const out: Paragraph[] = [];
  for (const line of answer.split("\n")) {
    if (!line.trim()) continue;
    const m = ORGANIZED_LINE.exec(line.trim());
    if (!m) return null;
    const at = Number(m[1]);
    const start = times.find((t) => Math.abs(t - at) < 0.051);
    if (start === undefined || (out.length > 0 && start <= out.at(-1)!.start)) return null;
    const text = m[2]!.trim();
    if (!text) return null;
    out.push({ start, text });
  }
  if (out.length === 0 || out[0]!.start !== times[0]) return null;
  const said = wordsOf(heard.map((h) => h.text).join(" ")).length;
  const kept = wordsOf(out.map((p) => p.text).join(" ")).length;
  return kept >= said * 0.85 && kept <= said * 1.15 ? out : null;
}

/** heard segments as they are, in paragraphs of about half a minute: when there is no Claude to tidy them */
export const heardParagraphs = (heard: readonly Heard[]) => paragraphsOf(heard, { seconds: 30 });

export { hasTranscript } from "@think/shared";
