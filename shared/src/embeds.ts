/**
 * Web pages and videos placed on a canvas. The link is all we store: nothing here or on the server fetches it,
 * so a hidden space's links never leave the browser that shows them.
 */

export type EmbedTarget =
  | { kind: "youtube"; url: string; host: string; videoId: string; start?: number }
  | { kind: "web"; url: string; host: string };

export const EMBED_SIZE: Record<EmbedTarget["kind"], { width: number; height: number }> = {
  youtube: { width: 480, height: 320 },
  web: { width: 480, height: 360 },
};

const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"]);
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** "90", "90s", "1m30s", "1h2m3s" → seconds */
function seconds(value: string | null): number | undefined {
  const m = value?.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  if (!m || (!m[1] && !m[2] && !m[3])) return undefined;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

function youtubeId(url: URL): string | undefined {
  if (url.hostname === "youtu.be") return url.pathname.split("/")[1];
  if (!YOUTUBE_HOSTS.has(url.hostname)) return undefined;
  if (url.pathname === "/watch") return url.searchParams.get("v") ?? undefined;
  const m = url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/);
  return m?.[1];
}

/** what a pasted or typed link shows as; null for anything but an http(s) link */
export function parseEmbedUrl(raw: string): EmbedTarget | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const videoId = youtubeId(url);
  if (videoId && VIDEO_ID.test(videoId)) {
    const start = seconds(url.searchParams.get("t") ?? url.searchParams.get("start"));
    return { kind: "youtube", url: url.href, host: url.hostname, videoId, ...(start !== undefined ? { start } : {}) };
  }
  return { kind: "web", url: url.href, host: url.hostname };
}

/** an embed's searchable text: the title first, so it is the mention label, then the link */
export function embedText(title: string, url: string): string {
  return title.trim() ? `${title.trim()}\n${url}` : url;
}

/** a video's still, as YouTube serves it (only ever loaded by the browser that shows it) */
export const youtubeThumbnail = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
