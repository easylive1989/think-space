import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";

const PLAYER_ORIGIN = "https://www.youtube-nocookie.com";
const thumbnailSrc = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
/** a privacy-enhanced player (no cookies until played) that answers postMessage, as for YouTube's iframe API */
const playerSrc = (videoId: string, start: number) => {
  const q = new URLSearchParams({ autoplay: "1", enablejsapi: "1", origin: location.origin });
  if (start >= 1) q.set("start", String(Math.floor(start)));
  return `${PLAYER_ORIGIN}/embed/${videoId}?${q}`;
};

/** what the article asks of its video or audio */
export interface MediaControl {
  /** plays from `seconds`, loading the player there if it is not yet */
  seek(seconds: number): void;
}

const PlayIcon = () => (
  <svg width="68" height="48" viewBox="0 0 56 40" aria-hidden>
    <rect width="56" height="40" rx="10" fill="rgba(31,42,68,.82)" />
    <path d="M23 13v14l12-7z" fill="#fff" />
  </svg>
);

/**
 * The video of an article saved from YouTube. Its thumbnail until played (nothing of YouTube's loads before), then
 * YouTube's player, spoken to the way YouTube's own iframe API speaks to it (postMessage): the site's CSP lets no
 * script of YouTube's onto the page. It says where the video is as it plays.
 */
export function ArticleVideo({ videoId, title, control, resumeAt = 0, onTime, onStop }: {
  videoId: string;
  title: string;
  control: { current: MediaControl | null };
  /** where it was stopped last time: its thumbnail plays it from there */
  resumeAt?: number;
  /** where the video is, in seconds: as it plays, and at once when sent somewhere; with its length once known */
  onTime(seconds: number, duration?: number): void;
  /** paused, or played to the end */
  onStop?(): void;
}) {
  const [start, setStart] = useState<number | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const said = useRef<number | undefined>(undefined);
  const onTimeNow = useRef(onTime);
  onTimeNow.current = onTime;
  const onStopNow = useRef(onStop);
  onStopNow.current = onStop;
  const duration = useRef<number | undefined>(undefined);

  const post = (message: object) =>
    frame.current?.contentWindow?.postMessage(JSON.stringify({ ...message, id: 1, channel: "widget" }), PLAYER_ORIGIN);

  control.current = {
    seek(seconds) {
      onTimeNow.current(seconds);
      if (start === null) return setStart(seconds);
      post({ event: "command", func: "seekTo", args: [seconds, true] });
      post({ event: "command", func: "playVideo", args: [] });
    },
  };

  useEffect(() => {
    if (start === null) return;
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || (e.origin !== PLAYER_ORIGIN && e.origin !== "https://www.youtube.com")) return;
      let data: { event?: string; info?: { currentTime?: unknown; duration?: unknown; playerState?: unknown } } | null = null;
      try { data = typeof e.data === "string" ? JSON.parse(e.data) : null; } catch { return; }
      // it answers: no need to keep asking
      clearInterval(said.current);
      if (data?.event !== "infoDelivery" || !data.info) return;
      const { currentTime: at, duration: length, playerState } = data.info;
      if (typeof length === "number" && length > 0) duration.current = length;
      if (typeof at === "number" && Number.isFinite(at)) onTimeNow.current(at, duration.current);
      // 2: paused, 0: ended (as YouTube's iframe API numbers them)
      if (playerState === 2 || playerState === 0) onStopNow.current?.();
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      clearInterval(said.current);
    };
  }, [start === null]);

  // the player listens once it has loaded; asked again until it answers, as YouTube's iframe API does
  const onLoad = () => {
    clearInterval(said.current);
    let tries = 0;
    post({ event: "listening" });
    said.current = window.setInterval(() => {
      if (++tries > 20) clearInterval(said.current);
      else post({ event: "listening" });
    }, 250);
  };

  const name = title.trim() || t("reader.youtube");
  return (
    <div className="article-video">
      {start === null
        ? <button type="button" className="article-video-poster" aria-label={t("reader.playVideo")} title={t("reader.playVideo")} onClick={() => control.current?.seek(resumeAt)}>
            <img src={thumbnailSrc(videoId)} alt="" decoding="async" referrerPolicy="no-referrer" />
            <PlayIcon />
          </button>
        // the site sends no Referer off its own pages (Referrer-Policy: same-origin); without one YouTube refuses to play
        : <iframe ref={frame} src={playerSrc(videoId, start)} title={name} onLoad={onLoad} referrerPolicy="strict-origin-when-cross-origin"
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />}
    </div>
  );
}
