import { hasTranscript, parseEmbedUrl, type ArticleRecord } from "@think/shared";

/**
 * A YouTube video saved as an article (the web clipper, as Obsidian Web Clipper does it): the video as an image of its
 * address, its description and its transcript, a "Transcript" heading over lines that start with their time in bold
 * (**1:05** · …). The reader plays the video in place of the image and follows the transcript as it plays; what is
 * stored stays as it was.
 */

/** the video an article was saved from, or null for any other article */
export function articleVideo(sourceUrl: string | undefined): { videoId: string } | null {
  const target = sourceUrl ? parseEmbedUrl(sourceUrl) : null;
  return target?.kind === "youtube" ? { videoId: target.videoId } : null;
}

/** reading it is scrolling down it: any article but a video or an audio without its transcript, which is played */
export const readByScrolling = (a: Pick<ArticleRecord, "body" | "sourceUrl" | "audioUrl">): boolean =>
  (!a.audioUrl && !articleVideo(a.sourceUrl)) || hasTranscript(a.body);

/** the page without the video's image (an image of its address, which no browser can draw); other images stay */
export function withoutVideoImage(html: string, videoId: string): string {
  const box = document.createElement("template");
  box.innerHTML = html;
  let changed = false;
  for (const img of box.content.querySelectorAll("img[src]")) {
    const target = parseEmbedUrl(img.getAttribute("src")!);
    if (target?.kind !== "youtube" || target.videoId !== videoId) continue;
    const parent = img.parentElement;
    img.remove();
    if (parent?.tagName === "P" && !parent.textContent?.trim() && !parent.children.length) parent.remove();
    changed = true;
  }
  return changed ? box.innerHTML : html;
}

/** one line of the transcript: its paragraph, the time in bold that starts it, and that time in seconds */
export interface TranscriptLine { line: HTMLElement; time: HTMLElement; start: number }

const CLOCK = /^(\d+):(\d{2})(?::(\d{2}))?$/;

function seconds(clock: string): number | null {
  const m = CLOCK.exec(clock.trim());
  if (!m) return null;
  return m[3] === undefined ? Number(m[1]) * 60 + Number(m[2]) : Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** the transcript's lines, in order: paragraphs after the "Transcript" heading that start with a time in bold */
export function transcriptLines(root: HTMLElement): TranscriptLine[] {
  const heading = [...root.querySelectorAll("h1, h2, h3, h4, h5, h6")].find((h) => h.textContent?.trim() === "Transcript");
  if (!heading) return [];
  const lines: TranscriptLine[] = [];
  for (const p of root.querySelectorAll("p")) {
    if (!(heading.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
    const first = p.firstElementChild;
    if (!first || first.tagName !== "STRONG" || p.firstChild !== first) continue;
    const start = seconds(first.textContent ?? "");
    if (start !== null) lines.push({ line: p, time: first as HTMLElement, start });
  }
  return lines;
}

/** which line is being spoken at `at` seconds: the last to have started, or -1 before the first */
export function lineAt(lines: readonly { start: number }[], at: number): number {
  let found = -1;
  for (let i = 0; i < lines.length && lines[i]!.start <= at; i++) found = i;
  return found;
}

/**
 * how far to scroll so the line being spoken sits a quarter of the way into the page the video leaves (`view`: from
 * under the video to the bottom), where what was just said is still in sight; 0 when it nearly does already
 */
export function followBy(line: { top: number }, view: { top: number; bottom: number }): number {
  const by = line.top - (view.top + (view.bottom - view.top) / 4);
  return Math.abs(by) < 4 ? 0 : by;
}
